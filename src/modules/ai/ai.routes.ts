import { GoogleGenAI } from "@google/genai";
import { Router } from "express";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { env } from "../../config/env.js";
import { AppError } from "../../middlewares/errorHandler.js";

const recommendSchema = z.object({
  query: z.string().trim().min(3, "Please describe what you are looking for.").max(300),
});

interface AiMatch {
  productId: string;
  reason: string;
}

interface AiResponseShape {
  summary?: string;
  matches?: AiMatch[];
}

export const aiRouter = Router();

aiRouter.post("/recommend", async (req, res, next) => {
  try {
    const parsed = recommendSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Please enter a query between 3 and 300 characters.");
    }

    const { products } = getCollections();
    const catalog = await products
      .find(
        { status: "approved" },
        {
          projection: {
            storageKey: 0,
            fullDescription: 0,
          },
        },
      )
      .sort({ totalSales: -1, averageRating: -1 })
      .limit(40)
      .toArray();

    if (catalog.length === 0) {
      res.json({
        success: true,
        data: {
          summary: "No approved products are currently in the marketplace.",
          recommendations: [],
        },
      });
      return;
    }

    if (!env.GEMINI_API_KEY) {
      throw new AppError(
        503,
        "AI recommendation service is not configured. Set GEMINI_API_KEY in server environment variables.",
      );
    }

    const compactCatalog = catalog.map((p) => ({
      id: String(p._id),
      name: p.name,
      category: p.category,
      shortDescription: p.shortDescription,
      price: p.discountPrice ?? p.price,
      fileType: p.fileType,
      tags: p.tags ?? [],
      rating: p.averageRating ?? 0,
      sales: p.totalSales ?? 0,
    }));

    const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
    const prompt = [
      `You are PixelMart's product discovery assistant.`,
      `User query: "${parsed.data.query}"`,
      `Select up to 4 best matching products strictly from the JSON catalog below.`,
      `Return valid JSON only with this exact shape:`,
      `{"summary":"short helpful 1-sentence overview","matches":[{"productId":"exact id from catalog","reason":"short 1-sentence why it fits"}]}`,
      `Catalog: ${JSON.stringify(compactCatalog)}`,
    ].join("\n");

    let rawText = "";
    try {
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        },
      });
      rawText = response.text ?? "";
    } catch (aiErr) {
      console.error("[GeminiError]", aiErr);
      throw new AppError(
        502,
        "AI recommendation service is temporarily unavailable. Please try again shortly.",
      );
    }

    let parsedAi: AiResponseShape = {};
    try {
      parsedAi = JSON.parse(rawText) as AiResponseShape;
    } catch {
      throw new AppError(502, "Could not parse AI recommendation response.");
    }

    const catalogMap = new Map(catalog.map((p) => [String(p._id), p]));
    const recommendations = (parsedAi.matches ?? [])
      .map((match) => {
        const product = catalogMap.get(String(match.productId));
        if (!product) return null;
        return {
          product,
          reason: String(match.reason || "Recommended match for your query."),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .slice(0, 4);

    res.json({
      success: true,
      data: {
        summary:
          parsedAi.summary ||
          (recommendations.length > 0
            ? "Here are the closest matches from our catalog:"
            : "No exact matches found for that query."),
        recommendations,
      },
    });
  } catch (error) {
    next(error);
  }
});
