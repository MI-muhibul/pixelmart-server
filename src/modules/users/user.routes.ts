import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { verifyToken } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errorHandler.js";

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(80).optional(),
    image: z.string().trim().url("Profile image must be a valid URL").or(z.literal("")).optional(),
    phone: z.string().trim().max(30).optional(),
    bio: z.string().trim().max(500).optional(),
  })
  .strict();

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
