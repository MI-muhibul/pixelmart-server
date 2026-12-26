import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errorHandler.js";
import { getCouponsList, saveCouponsList, type CouponRecord } from "../payments/coupon.utils.js";
import { recalculateProductRating } from "../reviews/review.routes.js";
import { canModifyAdminAccount, validateRejectionReason } from "./admin.guards.js";

export const adminRouter = Router();

adminRouter.use(verifyToken, verifyAdmin);

function parsePagination(query: Record<string, unknown>) {
  const pageNum = Number(query.page ?? 1);
  const limitNum = Number(query.limit ?? 10);
  const page = Number.isFinite(pageNum) && pageNum >= 1 ? Math.floor(pageNum) : 1;
  const limit = Number.isFinite(limitNum) && limitNum >= 1 ? Math.min(Math.floor(limitNum), 50) : 10;
  return { page, limit, skip: (page - 1) * limit };
}

function userIdFilter(id: string) {
  return ObjectId.isValid(id)
    ? { $or: [{ id }, { _id: new ObjectId(id) }] }
    : { id };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 1. User Management
adminRouter.get("/users", async (req, res, next) => {
  try {
    const { user } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter: Record<string, unknown> = {};

    const role = typeof req.query.role === "string" ? req.query.role.trim() : "";
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

    if (role && role !== "all") filter.role = role;
    if (status && status !== "all") filter.status = status;
    if (q) {
      const rx = new RegExp(escapeRegex(q), "i");
      filter.$or = [{ name: rx }, { email: rx }];
    }

    const [items, total] = await Promise.all([
      user
        .find(filter, { projection: { password: 0 } })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      user.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items.map((u) => ({
        ...u,
        id: String(u.id ?? u._id),
      })),
      meta: { total, page, totalPages: Math.max(1, Math.ceil(total / limit)), limit },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/users/:id/role", async (req, res, next) => {
  try {
    const parsed = z.object({ role: z.enum(["admin", "seller", "buyer"]) }).safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid role value.");
    }

    const { user } = getCollections();
    const target = await user.findOne(userIdFilter(String(req.params.id)));
    if (!target) {
      throw new AppError(404, "User not found.");
    }

    if (String(target.id ?? target._id) === String(req.user!.id)) {
      throw new AppError(400, "You cannot modify your own Admin role or block your own account.");
    }

    const activeAdminCount = await user.countDocuments({
      role: "admin",
      status: { $ne: "blocked" },
    });

    const check = canModifyAdminAccount({
      targetRole: String(target.role ?? "buyer"),
      activeAdminCount,
      nextRole: parsed.data.role,
    });
    if (!check.allowed) {
      throw new AppError(400, check.reason);
    }

    await user.updateOne(
      { _id: target._id },
      { $set: { role: parsed.data.role, updatedAt: new Date() } },
    );

    res.json({ success: true, message: "User role updated." });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/users/:id/status", async (req, res, next) => {
  try {
    const parsed = z.object({ status: z.enum(["active", "blocked"]) }).safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid account status.");
    }

    const { user } = getCollections();
    const target = await user.findOne(userIdFilter(String(req.params.id)));
    if (!target) {
      throw new AppError(404, "User not found.");
    }

    if (String(target.id ?? target._id) === String(req.user!.id)) {
      throw new AppError(400, "You cannot modify your own Admin role or block your own account.");
    }

    const activeAdminCount = await user.countDocuments({
      role: "admin",
      status: { $ne: "blocked" },
    });

    const check = canModifyAdminAccount({
      targetRole: String(target.role ?? "buyer"),
      activeAdminCount,
      nextStatus: parsed.data.status,
    });
    if (!check.allowed) {
      throw new AppError(400, check.reason);
    }

    await user.updateOne(
      { _id: target._id },
      { $set: { status: parsed.data.status, updatedAt: new Date() } },
    );

    res.json({ success: true, message: `User ${parsed.data.status}.` });
  } catch (error) {
    next(error);
  }
});

// 2. Seller Applications
adminRouter.get("/seller-applications", async (req, res, next) => {
  try {
    const { user } = getCollections();
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const filter: Record<string, unknown> = {
      sellerApplication: { $ne: null },
    };
    if (status && status !== "all") {
      filter["sellerApplication.status"] = status;
    }

    const applicants = await user
      .find(filter, {
        projection: {
          id: 1,
          name: 1,
          email: 1,
          image: 1,
          role: 1,
          sellerApplication: 1,
        },
      })
      .sort({ "sellerApplication.submittedAt": -1 })
      .toArray();

    res.json({
      success: true,
      data: applicants.map((u) => ({ ...u, id: String(u.id ?? u._id) })),
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/seller-applications/:id", async (req, res, next) => {
  try {
    const parsed = z
      .object({
        action: z.enum(["approve", "reject"]),
        reason: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid action.");
    }

    const { user } = getCollections();
    const target = await user.findOne(userIdFilter(String(req.params.id)));
    if (!target || !target.sellerApplication) {
      throw new AppError(404, "Seller application not found.");
    }

    if (parsed.data.action === "reject") {
      const reason = validateRejectionReason(parsed.data.reason);
      if (!reason) {
        throw new AppError(400, "A rejection reason (min 5 characters) is required.");
      }

      await user.updateOne(
        { _id: target._id },
        {
          $set: {
            "sellerApplication.status": "rejected",
            "sellerApplication.rejectionReason": reason,
            "sellerApplication.reviewedAt": new Date(),
            updatedAt: new Date(),
          },
        },
      );
      res.json({ success: true, message: "Seller application rejected." });
      return;
    }

    await user.updateOne(
      { _id: target._id },
      {
        $set: {
          role: "seller",
          "sellerApplication.status": "approved",
          "sellerApplication.rejectionReason": null,
          "sellerApplication.reviewedAt": new Date(),
          updatedAt: new Date(),
        },
      },
    );

    res.json({ success: true, message: "Seller application approved and role upgraded." });
  } catch (error) {
    next(error);
  }
});

// 3. Product Management
adminRouter.get("/products", async (req, res, next) => {
  try {
    const { products } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter: Record<string, unknown> = {};

    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (status && status !== "all") filter.status = status;
    if (q) filter.name = new RegExp(escapeRegex(q), "i");

    const [items, total] = await Promise.all([
      products
        .find(filter, { projection: { storageKey: 0 } })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      products.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      meta: { total, page, totalPages: Math.max(1, Math.ceil(total / limit)), limit },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/products/:id/status", async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid product ID.");
    }

    const parsed = z
      .object({
        status: z.enum(["approved", "rejected", "archived", "pending"]),
        rejectionReason: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid product status payload.");
    }

    let rejectionReason: string | null = null;
    if (parsed.data.status === "rejected") {
      rejectionReason = validateRejectionReason(parsed.data.rejectionReason);
      if (!rejectionReason) {
        throw new AppError(400, "A rejection reason (min 5 characters) is required.");
      }
    }

    const { products } = getCollections();
    const updated = await products.findOneAndUpdate(
      { _id: new ObjectId(id) },
      {
        $set: {
          status: parsed.data.status,
          rejectionReason,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after", projection: { storageKey: 0 } },
    );

    if (!updated) {
      throw new AppError(404, "Product not found.");
    }

    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/products/:id", async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid product ID.");
    }
    const { products } = getCollections();
    const result = await products.deleteOne({ _id: new ObjectId(id) });
    if (result.deletedCount === 0) {
      throw new AppError(404, "Product not found.");
    }
    res.json({ success: true, message: "Product deleted." });
  } catch (error) {
    next(error);
  }
});

// 4. Order Management (read/audit only — never manually mark unverified orders paid)
adminRouter.get("/orders", async (req, res, next) => {
  try {
    const { orders } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter: Record<string, unknown> = {};

    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (status && status !== "all") filter.status = status;

    if (q) {
      const orConds: Record<string, unknown>[] = [{ buyerEmail: new RegExp(escapeRegex(q), "i") }];
      if (ObjectId.isValid(q)) {
        orConds.push({ _id: new ObjectId(q) });
      } else if (/^[a-f0-9]{4,24}$/i.test(q)) {
        orConds.push({
          $expr: {
            $regexMatch: {
              input: { $toString: "$_id" },
              regex: escapeRegex(q),
              options: "i",
            },
          },
        });
      }
      filter.$or = orConds;
    }

    const [items, total] = await Promise.all([
      orders.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      orders.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      meta: { total, page, totalPages: Math.max(1, Math.ceil(total / limit)), limit },
    });
  } catch (error) {
    next(error);
  }
});

// 5. Payment Management
adminRouter.get("/payments", async (req, res, next) => {
  try {
    const { payments } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter: Record<string, unknown> = {};

    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (status && status !== "all") filter.status = status;
    if (q) filter.transactionId = new RegExp(escapeRegex(q), "i");

    const [items, total] = await Promise.all([
      payments
        .find(filter, { projection: { gatewayDetails: 0 } })
        .sort({ validatedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      payments.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      meta: { total, page, totalPages: Math.max(1, Math.ceil(total / limit)), limit },
    });
  } catch (error) {
    next(error);
  }
});

// 6. Review Moderation
adminRouter.get("/reviews", async (req, res, next) => {
  try {
    const { reviews } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);

    const [items, total] = await Promise.all([
      reviews
        .aggregate([
          { $sort: { createdAt: -1 } },
          { $skip: skip },
          { $limit: limit },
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
              buyerId: 1,
              buyerName: 1,
              rating: 1,
              comment: 1,
              createdAt: 1,
              productName: "$product.name",
            },
          },
        ])
        .toArray(),
      reviews.countDocuments({}),
    ]);

    res.json({
      success: true,
      data: items,
      meta: { total, page, totalPages: Math.max(1, Math.ceil(total / limit)), limit },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/reviews/:id", async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid review ID.");
    }

    const reason = validateRejectionReason(req.body?.reason ?? req.query.reason);
    if (!reason) {
      throw new AppError(400, "A moderation reason (min 5 characters) is required to remove a review.");
    }

    const { reviews } = getCollections();
    const existing = await reviews.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      throw new AppError(404, "Review not found.");
    }

    await reviews.deleteOne({ _id: new ObjectId(id) });
    if (existing.productId instanceof ObjectId) {
      await recalculateProductRating(existing.productId);
    }

    res.json({ success: true, message: "Review removed.", moderationReason: reason });
  } catch (error) {
    next(error);
  }
});

// 7. Seller Verification Moderation (Optional 4)
adminRouter.get("/seller-verifications", async (_req, res, next) => {
  try {
    const { user } = getCollections();
    const items = await user
      .find(
        { sellerVerification: { $ne: null } },
        { projection: { id: 1, name: 1, email: 1, sellerVerification: 1 } },
      )
      .sort({ "sellerVerification.submittedAt": -1 })
      .toArray();

    res.json({
      success: true,
      data: items.map((u) => ({ ...u, id: String(u.id ?? u._id) })),
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/seller-verifications/:id", async (req, res, next) => {
  try {
    const parsed = z
      .object({
        action: z.enum(["approve", "reject"]),
        reason: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid action.");
    }

    const { user } = getCollections();
    const target = await user.findOne(userIdFilter(String(req.params.id)));
    if (!target || !target.sellerVerification) {
      throw new AppError(404, "Verification request not found.");
    }

    if (parsed.data.action === "reject") {
      const reason = validateRejectionReason(parsed.data.reason);
      if (!reason) {
        throw new AppError(400, "A rejection reason (min 5 characters) is required.");
      }
      await user.updateOne(
        { _id: target._id },
        {
          $set: {
            "sellerVerification.status": "rejected",
            "sellerVerification.rejectionReason": reason,
            "sellerVerification.reviewedAt": new Date(),
            updatedAt: new Date(),
          },
        },
      );
      res.json({ success: true, message: "Seller verification rejected." });
      return;
    }

    await user.updateOne(
      { _id: target._id },
      {
        $set: {
          "sellerVerification.status": "approved",
          "sellerVerification.rejectionReason": null,
          "sellerVerification.reviewedAt": new Date(),
          updatedAt: new Date(),
        },
      },
    );
    res.json({ success: true, message: "Seller verification approved." });
  } catch (error) {
    next(error);
  }
});

// 8. Coupon Management (Optional 3 — embedded in categories system config doc)
const createCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, "Code may contain letters, numbers, - and _ only."),
  discountType: z.enum(["percent", "fixed"]),
  discountValue: z.coerce.number().positive(),
  minOrderAmount: z.coerce.number().nonnegative().optional().default(0),
  usageLimit: z.coerce.number().int().positive().optional().default(100),
  expiresAt: z.string().min(1),
});

adminRouter.get("/coupons", async (_req, res, next) => {
  try {
    const coupons = await getCouponsList();
    res.json({ success: true, data: coupons });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/coupons", async (req, res, next) => {
  try {
    const parsed = createCouponSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid coupon payload.", parsed.error.flatten());
    }

    const { discountType, discountValue, minOrderAmount, usageLimit, expiresAt } = parsed.data;
    if (discountType === "percent" && discountValue > 90) {
      throw new AppError(400, "Percentage discount cannot exceed 90%.");
    }
    const expDate = new Date(expiresAt);
    if (Number.isNaN(expDate.getTime()) || expDate.getTime() <= Date.now()) {
      throw new AppError(400, "Expiry date must be in the future.");
    }

    const code = parsed.data.code.toUpperCase();
    const coupons = await getCouponsList();
    if (coupons.some((c) => c.code.toUpperCase() === code)) {
      throw new AppError(409, `Coupon code ${code} already exists.`);
    }

    const newCoupon: CouponRecord = {
      code,
      discountType,
      discountValue,
      minOrderAmount,
      usageLimit,
      usedCount: 0,
      usedBy: [],
      expiresAt: expDate.toISOString(),
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    await saveCouponsList([newCoupon, ...coupons]);
    res.status(201).json({ success: true, data: newCoupon });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/coupons/:code", async (req, res, next) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const coupons = await getCouponsList();
    const nextCoupons = coupons.filter((c) => c.code.toUpperCase() !== code);
    if (nextCoupons.length === coupons.length) {
      throw new AppError(404, "Coupon not found.");
    }
    await saveCouponsList(nextCoupons);
    res.json({ success: true, message: `Coupon ${code} deleted.` });
  } catch (error) {
    next(error);
  }
});
