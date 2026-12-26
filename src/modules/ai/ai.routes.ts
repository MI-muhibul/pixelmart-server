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

interface CatalogProductDoc {
  _id: unknown;
  name: string;
  category: string;
  shortDescription?: string;
  price: number;
  discountPrice?: number | null;
  fileType?: string;
  tags?: string[];
  averageRating?: number;
  totalSales?: number;
}

function buildLocalRecommendations(query: string, catalog: CatalogProductDoc[]) {
  const lower = query.toLowerCase();
  const maxPriceMatch = lower.match(/(?:under|below|less than|<)\s*\$?\s*(\d+)/);
  const maxPrice = maxPriceMatch ? Number(maxPriceMatch[1]) : null;
  const stopWords = new Set(["the", "and", "for", "with", "that", "this", "from", "under", "below", "best", "good", "need", "want", "find", "assets", "asset", "digital", "product", "products"]);
  const tokens = lower
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  const scored = catalog.map((p) => {
    const effectivePrice =
      p.discountPrice !== null && p.discountPrice !== undefined && p.discountPrice < p.price
        ? p.discountPrice
        : p.price;
    const haystack = [
      p.name,
      p.category,
      p.shortDescription ?? "",
      p.fileType ?? "",
      ...(p.tags ?? []),
    ]
      .join(" ")
      .toLowerCase();

    let score = 0;
    const matchedTokens: string[] = [];
    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += p.name.toLowerCase().includes(token) || p.category.toLowerCase().includes(token) ? 4 : 2;
        matchedTokens.push(token);
      }
    }
    if (maxPrice !== null) {
      score += effectivePrice <= maxPrice ? 3 : -4;
    }
    score += Number(p.averageRating ?? 0) * 0.3 + Math.min(Number(p.totalSales ?? 0), 50) * 0.05;

    const reasonParts: string[] = [];
    if (matchedTokens.length > 0) {
      reasonParts.push(`Matches "${matchedTokens.slice(0, 3).join(", ")}" in ${p.category}`);
    } else {
      reasonParts.push(`Top-rated ${p.category} asset (${Number(p.averageRating ?? 0).toFixed(1)}★)`);
    }
    if (maxPrice !== null && effectivePrice <= maxPrice) {
      reasonParts.push(`priced at $${effectivePrice.toFixed(0)} (within your $${maxPrice} budget)`);
    }

    return {
      product: p,
      score,
      reason: `${reasonParts.join(" and ")}.`,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 4).map(({ product, reason }) => ({ product, reason }));
  return {
    summary:
      top.length > 0
        ? `Top ${top.length} marketplace matches for "${query}":`
        : "No matching products found for that query.",
    recommendations: top,
  };
}

export const aiRouter = Router();

aiRouter.post("/recommend", async (req, res, next) => {
  try {
    const parsed = recommendSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Please enter a query between 3 and 300 characters.");
    }

    const { products } = getCollections();
    const catalog = (await products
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
      .limit(120)
      .toArray()) as unknown as CatalogProductDoc[];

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
      res.json({
        success: true,
        data: buildLocalRecommendations(parsed.data.query, catalog),
      });
      return;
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
      console.error("[GeminiError] Falling back to local catalog recommender:", aiErr);
      res.json({
        success: true,
        data: buildLocalRecommendations(parsed.data.query, catalog),
      });
      return;
    }

    let parsedAi: AiResponseShape = {};
    try {
      parsedAi = JSON.parse(rawText) as AiResponseShape;
    } catch {
      res.json({
        success: true,
        data: buildLocalRecommendations(parsed.data.query, catalog),
      });
      return;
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

    if (recommendations.length === 0) {
      res.json({
        success: true,
        data: buildLocalRecommendations(parsed.data.query, catalog),
      });
      return;
    }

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
