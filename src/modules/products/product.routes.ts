import { Router } from "express";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { AppError } from "../../middlewares/errorHandler.js";
import { buildProductCatalogQuery } from "./product.query.js";

export const productRouter = Router();

const PUBLIC_PROJECTION = { storageKey: 0 };

productRouter.get("/", async (req, res, next) => {
  try {
    const { products } = getCollections();
    const { filter, sort, page, limit, skip } = buildProductCatalogQuery(
      req.query as Record<string, unknown>,
    );

    const [items, total] = await Promise.all([
      products
        .find(filter, { projection: PUBLIC_PROJECTION })
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .toArray(),
      products.countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    res.json({
      success: true,
      data: items,
      meta: {
        total,
        page,
        totalPages,
        limit,
      },
    });
  } catch (error) {
    next(error);
  }
});

productRouter.get("/featured", async (_req, res, next) => {
  try {
    const { products } = getCollections();
    const items = await products
      .find({ status: "approved" }, { projection: PUBLIC_PROJECTION })
      .sort({ isFeatured: -1, averageRating: -1, createdAt: -1 })
      .limit(6)
      .toArray();

    res.json({ success: true, data: items });
  } catch (error) {
    next(error);
  }
});

productRouter.get("/trending", async (_req, res, next) => {
  try {
    const { products } = getCollections();
    const items = await products
      .find({ status: "approved" }, { projection: PUBLIC_PROJECTION })
      .sort({ totalSales: -1, averageRating: -1, createdAt: -1 })
      .limit(6)
      .toArray();

    res.json({ success: true, data: items });
  } catch (error) {
    next(error);
  }
});

productRouter.get("/creators", async (_req, res, next) => {
  try {
    const { products, user } = getCollections();
    const grouped = await products
      .aggregate([
        { $match: { status: "approved" } },
        {
          $group: {
            _id: "$sellerId",
            publishedCount: { $sum: 1 },
            totalSales: { $sum: "$totalSales" },
            sellerName: { $first: "$sellerName" },
          },
        },
        { $sort: { publishedCount: -1, totalSales: -1 } },
        { $limit: 6 },
      ])
      .toArray();

    const sellerIds = grouped.map((g) => String(g._id));
    const objectIds = sellerIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const userDocs = await user
      .find({
        $or: [{ id: { $in: sellerIds } }, ...(objectIds.length ? [{ _id: { $in: objectIds } }] : [])],
      })
      .toArray();

    const userMap = new Map<string, (typeof userDocs)[number]>();
    for (const u of userDocs) {
      if (u.id) userMap.set(String(u.id), u);
      userMap.set(String(u._id), u);
    }

    const creators = grouped.map((g) => {
      const id = String(g._id);
      const u = userMap.get(id);
      return {
        id,
        name: u?.name ?? g.sellerName ?? "Independent Creator",
        image: u?.image ?? null,
        bio: u?.bio ?? "",
        isVerifiedSeller: u?.sellerVerification?.status === "approved",
        publishedCount: g.publishedCount,
        totalSales: g.totalSales,
      };
    });

    res.json({ success: true, data: creators });
  } catch (error) {
    next(error);
  }
});

productRouter.get("/reviews/highlights", async (_req, res, next) => {
  try {
    const { reviews } = getCollections();
    const items = await reviews
      .aggregate([
        { $sort: { createdAt: -1 } },
        { $limit: 6 },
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
            rating: 1,
            comment: 1,
            buyerName: 1,
            buyerImage: 1,
            createdAt: 1,
            productId: 1,
            productName: "$product.name",
            productThumbnail: "$product.thumbnail",
          },
        },
      ])
      .toArray();

    res.json({ success: true, data: items });
  } catch (error) {
    next(error);
  }
});

productRouter.get("/:id", async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid product ID.");
    }

    const { products, reviews, user } = getCollections();
    const product = await products.findOne(
      { _id: new ObjectId(id), status: "approved" },
      { projection: PUBLIC_PROJECTION },
    );

    if (!product) {
      throw new AppError(404, "Product not found or not yet approved.");
    }

    const sellerId = String(product.sellerId);
    const sellerDoc =
      (await user.findOne({ id: sellerId })) ??
      (ObjectId.isValid(sellerId) ? await user.findOne({ _id: new ObjectId(sellerId) }) : null);

    const productReviews = await reviews
      .find({ productId: product._id })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: {
        product,
        seller: sellerDoc
          ? {
              id: String(sellerDoc.id ?? sellerDoc._id),
              name: sellerDoc.name ?? product.sellerName,
              image: sellerDoc.image ?? null,
              bio: sellerDoc.bio ?? "",
              isVerifiedSeller: sellerDoc.sellerVerification?.status === "approved",
            }
          : {
              id: sellerId,
              name: product.sellerName ?? "PixelMart Creator",
              image: null,
              bio: "",
              isVerifiedSeller: false,
            },
        reviews: productReviews,
      },
    });
  } catch (error) {
    next(error);
  }
});
