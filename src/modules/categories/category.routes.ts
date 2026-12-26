import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errorHandler.js";

const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(60),
  slug: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(240).optional().default(""),
  isActive: z.boolean().optional().default(true),
});

const updateCategorySchema = createCategorySchema.partial();

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const categoryRouter = Router();

categoryRouter.get("/", async (req, res, next) => {
  try {
    const { categories } = getCollections();
    const includeAll = req.query.all === "true";
    const filter = includeAll
      ? { isSystemConfig: { $ne: true } }
      : { isActive: true, isSystemConfig: { $ne: true } };
    const list = await categories.find(filter).sort({ name: 1 }).toArray();
    res.json({ success: true, data: list });
  } catch (error) {
    next(error);
  }
});

categoryRouter.post("/", verifyToken, verifyAdmin, async (req, res, next) => {
  try {
    const parsed = createCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid category payload.", parsed.error.flatten());
    }

    const { categories } = getCollections();
    const slug = slugify(parsed.data.slug ?? parsed.data.name);
    if (!slug) {
      throw new AppError(400, "Category slug could not be generated.");
    }

    const existing = await categories.findOne({ slug });
    if (existing) {
      throw new AppError(409, "A category with this slug already exists.");
    }

    const doc = {
      name: parsed.data.name,
      slug,
      description: parsed.data.description,
      isActive: parsed.data.isActive,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await categories.insertOne(doc);
    res.status(201).json({ success: true, data: { _id: result.insertedId, ...doc } });
  } catch (error) {
    next(error);
  }
});

categoryRouter.patch("/:id", verifyToken, verifyAdmin, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid category ID.");
    }

    const parsed = updateCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid category update payload.", parsed.error.flatten());
    }

    const { categories } = getCollections();
    const updates: Record<string, unknown> = {
      ...parsed.data,
      updatedAt: new Date(),
    };
    if (parsed.data.slug) {
      updates.slug = slugify(parsed.data.slug);
    }

    const result = await categories.findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: updates },
      { returnDocument: "after" },
    );

    if (!result) {
      throw new AppError(404, "Category not found.");
    }

    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

categoryRouter.delete("/:id", verifyToken, verifyAdmin, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid category ID.");
    }

    const { categories } = getCollections();
    const result = await categories.deleteOne({ _id: new ObjectId(id) });
    if (result.deletedCount === 0) {
      throw new AppError(404, "Category not found.");
    }

    res.json({ success: true, message: "Category deleted." });
  } catch (error) {
    next(error);
  }
});
