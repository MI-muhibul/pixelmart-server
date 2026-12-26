import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { assertOwnership, verifySeller, verifyToken } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errorHandler.js";
import { buildProductCatalogQuery } from "./product.query.js";
import { uploadProductFile } from "./product.storage.js";

export const productRouter = Router();

const PUBLIC_PROJECTION = { storageKey: 0 };

const createProductSchema = z.object({
  name: z.string().trim().min(3).max(120),
  category: z.string().trim().min(2).max(60),
  shortDescription: z.string().trim().min(10).max(240),
  fullDescription: z.string().trim().min(20).max(5000),
  thumbnail: z.string().trim().url("Thumbnail must be a valid URL"),
  previewImages: z.array(z.string().trim().url()).optional().default([]),
  price: z.coerce.number().positive("Regular price must be greater than 0"),
  discountPrice: z.coerce.number().nonnegative().optional().nullable(),
  tags: z.array(z.string().trim().min(1)).optional().default([]),
  fileType: z.string().trim().min(1).max(30),
  fileSize: z.string().trim().min(1).max(30),
  storageKey: z.string().trim().min(1).optional(),
});

const updateProductSchema = createProductSchema.partial().extend({
  updateNote: z.string().trim().max(300).optional(),
});

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((item) => String(item).trim()).filter(Boolean);
        }
      } catch {
        // Fallback to comma-separated parsing.
      }
    }
    return trimmed
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

productRouter.get("/", async (req, res, next) => {
  try {
    const { products } = getCollections();
    const { filter, sort, page, limit, skip } = buildProductCatalogQuery(
      req.query as Record<string, unknown>,
    );

    const sortParam = typeof req.query.sort === "string" ? req.query.sort.trim() : "";
    const isPriceSort = sortParam === "price_asc" || sortParam === "price_desc";

    const [items, total] = await Promise.all([
      isPriceSort
        ? products
            .aggregate([
              { $match: filter },
              {
                $addFields: {
                  effectivePrice: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ["$discountPrice", null] },
                          { $lt: ["$discountPrice", "$price"] },
                        ],
                      },
                      "$discountPrice",
                      "$price",
                    ],
                  },
                },
              },
              { $sort: { effectivePrice: sortParam === "price_asc" ? 1 : -1, createdAt: -1 } },
              { $skip: skip },
              { $limit: limit },
              { $project: { storageKey: 0, effectivePrice: 0 } },
            ])
            .toArray()
        : products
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

// Seller routes MUST be registered before /:id
productRouter.get("/seller/mine", verifyToken, verifySeller, async (req, res, next) => {
  try {
    const { products } = getCollections();
    const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const filter: Record<string, unknown> = { sellerId: req.user!.id };
    if (statusFilter && statusFilter !== "all") {
      filter.status = statusFilter;
    }

    const items = await products
      .find(filter, { projection: PUBLIC_PROJECTION })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ success: true, data: items });
  } catch (error) {
    next(error);
  }
});

productRouter.post(
  "/",
  verifyToken,
  verifySeller,
  uploadProductFile.single("productFile"),
  async (req, res, next) => {
    try {
      const normalizedBody = {
        ...req.body,
        previewImages: parseStringArray(req.body.previewImages),
        tags: parseStringArray(req.body.tags),
        discountPrice:
          req.body.discountPrice === "" || req.body.discountPrice === undefined
            ? null
            : req.body.discountPrice,
      };

      const parsed = createProductSchema.safeParse(normalizedBody);
      if (!parsed.success) {
        throw new AppError(400, "Invalid product payload.", parsed.error.flatten());
      }

      const data = parsed.data;
      if (data.discountPrice !== null && data.discountPrice !== undefined && data.discountPrice >= data.price) {
        throw new AppError(400, "Discount price must be lower than regular price.");
      }

      const storageKey = req.file?.filename ?? data.storageKey;
      if (!storageKey) {
        throw new AppError(400, "A digital product file upload is required.");
      }

      const { products } = getCollections();
      const now = new Date();
      const doc = {
        name: data.name,
        category: data.category,
        shortDescription: data.shortDescription,
        description: data.shortDescription,
        fullDescription: data.fullDescription,
        thumbnail: data.thumbnail,
        previewImages: data.previewImages,
        price: data.price,
        discountPrice: data.discountPrice ?? null,
        tags: data.tags,
        fileType: data.fileType.toUpperCase(),
        fileSize: data.fileSize,
        storageKey,
        sellerId: req.user!.id,
        sellerName: req.user!.name,
        status: "pending", // Sellers can never self-approve
        rejectionReason: null,
        totalSales: 0,
        averageRating: 0,
        reviewCount: 0,
        isFeatured: false,
        createdAt: now,
        updatedAt: now,
      };

      const result = await products.insertOne(doc);
      res.status(201).json({
        success: true,
        message: "Product submitted for Admin approval.",
        data: { _id: result.insertedId, ...doc, storageKey: undefined },
      });
    } catch (error) {
      next(error);
    }
  },
);

productRouter.patch("/:id", verifyToken, verifySeller, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid product ID.");
    }

    const { products } = getCollections();
    const existing = await products.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      throw new AppError(404, "Product not found.");
    }

    assertOwnership(req, String(existing.sellerId));

    const parsed = updateProductSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid product update payload.", parsed.error.flatten());
    }

    const effectivePrice = Number(parsed.data.price ?? existing.price);
    const effectiveDiscount =
      parsed.data.discountPrice !== undefined ? parsed.data.discountPrice : existing.discountPrice;

    if (effectiveDiscount !== null && effectiveDiscount !== undefined) {
      const discountNum = Number(effectiveDiscount);
      if (discountNum <= 0) {
        throw new AppError(400, "Discount price must be greater than 0.");
      }
      if (discountNum >= effectivePrice) {
        throw new AppError(400, "Discount price must be lower than regular price.");
      }
    }

    const { updateNote, ...productFields } = parsed.data;
    const now = new Date();
    const updates: Record<string, unknown> = {
      ...productFields,
      updatedAt: now,
    };
    if (productFields.shortDescription) {
      updates.description = productFields.shortDescription;
    }
    if (productFields.fileType) {
      updates.fileType = productFields.fileType.toUpperCase();
    }

    // Major edits on an approved product return it to pending for re-approval.
    const majorFields = ["name", "fullDescription", "price", "fileType", "storageKey"];
    const hasMajorChange = majorFields.some((field) => field in updates);
    if (hasMajorChange && existing.status === "approved") {
      updates.status = "pending";
      updates.rejectionReason = null;
    }

    // Optional 5: Track meaningful product updates for Buyer notifications
    const meaningfulUpdate =
      Boolean(updateNote) ||
      hasMajorChange ||
      "shortDescription" in productFields ||
      "discountPrice" in productFields;

    if (meaningfulUpdate) {
      updates.latestUpdate = {
        note: updateNote || "Product details or files updated by creator.",
        updatedAt: now,
      };
    }

    const updateDoc: Record<string, unknown> = { $set: updates };
    if (meaningfulUpdate) {
      updateDoc.$push = {
        updateHistory: {
          $each: [updates.latestUpdate],
          $slice: -10,
        },
      };
    }

    const updated = await products.findOneAndUpdate(
      { _id: new ObjectId(id) },
      updateDoc,
      { returnDocument: "after", projection: PUBLIC_PROJECTION },
    );

    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
});

productRouter.delete("/:id", verifyToken, verifySeller, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid product ID.");
    }

    const { products } = getCollections();
    const existing = await products.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      throw new AppError(404, "Product not found.");
    }

    assertOwnership(req, String(existing.sellerId));

    if (req.query.archive === "true") {
      await products.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status: "archived", updatedAt: new Date() } },
      );
      res.json({ success: true, message: "Product archived." });
      return;
    }

    await products.deleteOne({ _id: new ObjectId(id) });
    res.json({ success: true, message: "Product deleted." });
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
