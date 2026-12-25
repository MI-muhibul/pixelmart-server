import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { verifyBuyer, verifyToken } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errorHandler.js";

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(80).optional(),
    image: z.string().trim().url("Profile image must be a valid URL").or(z.literal("")).optional(),
    phone: z.string().trim().max(30).optional(),
    bio: z.string().trim().max(500).optional(),
  })
  .strict();

const sellerApplicationSchema = z.object({
  storeName: z.string().trim().min(2, "Store name must be at least 2 characters").max(80),
  storeDescription: z.string().trim().min(20, "Store description must be at least 20 characters").max(1000),
  portfolioUrl: z.string().trim().url("Portfolio URL must be valid").or(z.literal("")).optional().default(""),
  specialty: z.string().trim().min(2).max(80).optional().default("Digital Assets"),
});

export const userRouter = Router();

userRouter.get("/me", verifyToken, async (req, res, next) => {
  try {
    const { user } = getCollections();
    const userId = req.user!.id;

    const doc =
      (await user.findOne({ id: userId })) ??
      (ObjectId.isValid(userId) ? await user.findOne({ _id: new ObjectId(userId) }) : null);

    if (!doc) {
      throw new AppError(404, "User profile not found.");
    }

    res.json({
      success: true,
      data: {
        id: String(doc.id ?? doc._id),
        name: doc.name ?? "",
        email: doc.email ?? "",
        image: doc.image ?? null,
        phone: doc.phone ?? "",
        bio: doc.bio ?? "",
        role: doc.role ?? "buyer",
        status: doc.status ?? "active",
        sellerApplication: doc.sellerApplication ?? null,
        sellerVerification: doc.sellerVerification ?? null,
        wishlist: Array.isArray(doc.wishlist) ? doc.wishlist : [],
        createdAt: doc.createdAt ?? null,
      },
    });
  } catch (error) {
    next(error);
  }
});

userRouter.patch("/me", verifyToken, async (req, res, next) => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid profile update payload. Role and status cannot be modified.", parsed.error.flatten());
    }

    const updates = parsed.data;
    if (Object.keys(updates).length === 0) {
      throw new AppError(400, "No valid fields provided to update.");
    }

    const { user } = getCollections();
    const userId = req.user!.id;
    const filter = ObjectId.isValid(userId)
      ? { $or: [{ id: userId }, { _id: new ObjectId(userId) }] }
      : { id: userId };

    await user.updateOne(filter, {
      $set: {
        ...updates,
        updatedAt: new Date(),
      },
    });

    const updated = await user.findOne(filter);
    res.json({
      success: true,
      message: "Profile updated successfully.",
      data: {
        id: String(updated?.id ?? updated?._id ?? userId),
        name: updated?.name ?? "",
        email: updated?.email ?? "",
        image: updated?.image ?? null,
        phone: updated?.phone ?? "",
        bio: updated?.bio ?? "",
        role: updated?.role ?? req.user!.role,
        status: updated?.status ?? req.user!.status,
      },
    });
  } catch (error) {
    next(error);
  }
});

userRouter.get("/seller-application", verifyToken, async (req, res, next) => {
  try {
    const { user } = getCollections();
    const userId = req.user!.id;
    const doc =
      (await user.findOne({ id: userId })) ??
      (ObjectId.isValid(userId) ? await user.findOne({ _id: new ObjectId(userId) }) : null);

    res.json({
      success: true,
      data: {
        role: doc?.role ?? req.user!.role,
        sellerApplication: doc?.sellerApplication ?? null,
      },
    });
  } catch (error) {
    next(error);
  }
});

userRouter.post("/seller-application", verifyToken, verifyBuyer, async (req, res, next) => {
  try {
    const parsed = sellerApplicationSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid seller application payload.", parsed.error.flatten());
    }

    const { user } = getCollections();
    const userId = req.user!.id;
    const filter = ObjectId.isValid(userId)
      ? { $or: [{ id: userId }, { _id: new ObjectId(userId) }] }
      : { id: userId };

    const existing = await user.findOne(filter);
    const currentStatus = existing?.sellerApplication?.status;
    if (currentStatus === "pending") {
      throw new AppError(409, "Your seller application is already pending review.");
    }
    if (currentStatus === "approved") {
      throw new AppError(409, "Your seller application is already approved.");
    }

    const sellerApplication = {
      ...parsed.data,
      status: "pending",
      rejectionReason: null,
      submittedAt: new Date(),
      reviewedAt: null,
    };

    await user.updateOne(filter, {
      $set: { sellerApplication, updatedAt: new Date() },
    });

    res.status(201).json({
      success: true,
      message: "Seller application submitted for Admin review.",
      data: sellerApplication,
    });
  } catch (error) {
    next(error);
  }
});
