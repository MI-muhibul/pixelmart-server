import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { assertOwnership, verifySeller, verifyToken } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errorHandler.js";

const createReviewSchema = z.object({
  productId: z.string().min(1),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(5, "Comment must be at least 5 characters").max(1000),
});

const updateReviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  comment: z.string().trim().min(5).max(1000).optional(),
});

export async function recalculateProductRating(productObjectId: ObjectId): Promise<void> {
  const { reviews, products } = getCollections();
  const stats = await reviews
    .aggregate([
      { $match: { productId: productObjectId } },
      {
        $group: {
          _id: "$productId",
          avgRating: { $avg: "$rating" },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const averageRating = stats[0] ? Number(Number(stats[0].avgRating).toFixed(2)) : 0;
  const reviewCount = stats[0] ? Number(stats[0].count) : 0;

  await products.updateOne(
    { _id: productObjectId },
    { $set: { averageRating, reviewCount, updatedAt: new Date() } },
  );
}

export const reviewRouter = Router();

reviewRouter.get("/mine", verifyToken, async (req, res, next) => {
  try {
    const { reviews } = getCollections();
    const list = await reviews
      .aggregate([
        { $match: { buyerId: req.user!.id } },
        { $sort: { createdAt: -1 } },
        {
          $lookup: {
            from: "products",
            localField: "productId",
            foreignField: "_id",
            as: "product",
          },
        },
        { $unwind: { path: "$product", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            productId: 1,
            rating: 1,
            comment: 1,
            createdAt: 1,
            updatedAt: 1,
            productName: "$product.name",
            productThumbnail: "$product.thumbnail",
          },
        },
      ])
      .toArray();

    res.json({ success: true, data: list });
  } catch (error) {
    next(error);
  }
});

reviewRouter.get("/seller/mine", verifyToken, verifySeller, async (req, res, next) => {
  try {
    const { products, reviews } = getCollections();
    const sellerProducts = await products
      .find({ sellerId: req.user!.id }, { projection: { _id: 1, name: 1, thumbnail: 1 } })
      .toArray();

    const productIds = sellerProducts.map((p) => p._id);
    if (productIds.length === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    const filter: Record<string, unknown> = { productId: { $in: productIds } };
    if (typeof req.query.productId === "string" && ObjectId.isValid(req.query.productId)) {
      const requestedId = new ObjectId(req.query.productId);
      if (productIds.some((id) => id.equals(requestedId))) {
        filter.productId = requestedId;
      }
    }
    if (typeof req.query.rating === "string" && req.query.rating !== "") {
      const ratingNum = Number(req.query.rating);
      if (!Number.isNaN(ratingNum) && ratingNum >= 1 && ratingNum <= 5) {
        filter.rating = ratingNum;
      }
    }

    const list = await reviews
      .aggregate([
        { $match: filter },
        { $sort: { createdAt: -1 } },
        {
          $lookup: {
            from: "products",
            localField: "productId",
            foreignField: "_id",
            as: "product",
          },
        },
        { $unwind: { path: "$product", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            productId: 1,
            buyerName: 1,
            rating: 1,
            comment: 1,
            createdAt: 1,
            productName: "$product.name",
          },
        },
      ])
      .toArray();

    res.json({ success: true, data: list });
  } catch (error) {
    next(error);
  }
});

reviewRouter.post("/", verifyToken, async (req, res, next) => {
  try {
    const parsed = createReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid review payload.", parsed.error.flatten());
    }

    const { productId, rating, comment } = parsed.data;
    if (!ObjectId.isValid(productId)) {
      throw new AppError(400, "Invalid product ID.");
    }

    const productObjectId = new ObjectId(productId);
    const { products, orders, reviews } = getCollections();

    const product = await products.findOne({ _id: productObjectId, status: "approved" });
    if (!product) {
      throw new AppError(404, "Product not found.");
    }

    if (String(product.sellerId) === req.user!.id) {
      throw new AppError(403, "Sellers cannot review their own products.");
    }

    const verifiedPurchase = await orders.findOne({
      buyerId: req.user!.id,
      paymentStatus: "paid",
      "items.productId": productId,
    });

    if (!verifiedPurchase) {
      throw new AppError(
        403,
        "Only buyers who have completed a purchase of this product can leave a review.",
      );
    }

    const existingReview = await reviews.findOne({
      productId: productObjectId,
      buyerId: req.user!.id,
    });
    if (existingReview) {
      throw new AppError(409, "You have already reviewed this product.");
    }

    const now = new Date();
    const doc = {
      productId: productObjectId,
      buyerId: req.user!.id,
      buyerName: req.user!.name,
      buyerImage: req.user!.image ?? null,
      rating,
      comment,
      createdAt: now,
      updatedAt: now,
    };

    const result = await reviews.insertOne(doc);
    await recalculateProductRating(productObjectId);

    res.status(201).json({
      success: true,
      message: "Review submitted successfully.",
      data: { _id: result.insertedId, ...doc },
    });
  } catch (error) {
    next(error);
  }
});

reviewRouter.patch("/:id", verifyToken, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid review ID.");
    }

    const parsed = updateReviewSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      throw new AppError(400, "Invalid review update payload.");
    }

    const { reviews } = getCollections();
    const existing = await reviews.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      throw new AppError(404, "Review not found.");
    }

    assertOwnership(req, String(existing.buyerId));

    const updated = await reviews.findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: { ...parsed.data, updatedAt: new Date() } },
      { returnDocument: "after" },
    );

    if (existing.productId instanceof ObjectId) {
      await recalculateProductRating(existing.productId);
    }

    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
});

reviewRouter.delete("/:id", verifyToken, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid review ID.");
    }

    const { reviews } = getCollections();
    const existing = await reviews.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      throw new AppError(404, "Review not found.");
    }

    assertOwnership(req, String(existing.buyerId));

    await reviews.deleteOne({ _id: new ObjectId(id) });
    if (existing.productId instanceof ObjectId) {
      await recalculateProductRating(existing.productId);
    }

    res.json({ success: true, message: "Review deleted." });
  } catch (error) {
    next(error);
  }
});
