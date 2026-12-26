import type { Filter, Sort } from "mongodb";
import type { Document } from "mongodb";

export interface ProductCatalogQueryResult {
  filter: Filter<Document>;
  sort: Sort;
  page: number;
  limit: number;
  skip: number;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function firstString(val: unknown): string {
  if (typeof val === "string") return val.trim();
  if (Array.isArray(val) && typeof val[0] === "string") return val[0].trim();
  return "";
}

/**
 * Builds combined MongoDB filter, sort, and pagination parameters for public catalog queries.
 * Always restricts results to approved products.
 */
export function buildProductCatalogQuery(
  query: Record<string, unknown>,
): ProductCatalogQueryResult {
  const filter: Filter<Document> = {
    status: "approved",
  };

  const q = firstString(query.q);
  if (q) {
    const safeRegex = new RegExp(escapeRegex(q), "i");
    filter.$or = [
      { name: safeRegex },
      { description: safeRegex },
      { shortDescription: safeRegex },
      { fullDescription: safeRegex },
      { tags: safeRegex },
    ];
  }

  const category = firstString(query.category);
  if (category && category.toLowerCase() !== "all") {
    filter.category = category;
  }

  const minPriceRaw = firstString(query.minPrice);
  const maxPriceRaw = firstString(query.maxPrice);
  const minPrice = minPriceRaw !== "" ? Number(minPriceRaw) : NaN;
  const maxPrice = maxPriceRaw !== "" ? Number(maxPriceRaw) : NaN;

  if (!Number.isNaN(minPrice) || !Number.isNaN(maxPrice)) {
    const priceCond: Record<string, number> = {};
    if (!Number.isNaN(minPrice) && minPrice >= 0) priceCond.$gte = minPrice;
    if (!Number.isNaN(maxPrice) && maxPrice >= 0) priceCond.$lte = maxPrice;
    if (Object.keys(priceCond).length > 0) {
      const priceOr = [
        { $and: [{ discountPrice: { $ne: null } }, { discountPrice: priceCond }] },
        {
          $and: [
            { $or: [{ discountPrice: null }, { discountPrice: { $exists: false } }] },
            { price: priceCond },
          ],
        },
      ];
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: priceOr }];
        delete filter.$or;
      } else {
        filter.$or = priceOr;
      }
    }
  }

  const ratingRaw = firstString(query.rating);
  const rating = ratingRaw !== "" ? Number(ratingRaw) : NaN;
  if (!Number.isNaN(rating) && rating > 0) {
    filter.averageRating = { $gte: rating };
  }

  const fileType = firstString(query.fileType);
  if (fileType && fileType.toLowerCase() !== "all") {
    filter.fileType = new RegExp(`^${escapeRegex(fileType)}$`, "i");
  }

  const sellerId = firstString(query.sellerId);
  if (sellerId) {
    filter.sellerId = sellerId;
  }

  const sortParam = firstString(query.sort);
  let sort: Sort = { createdAt: -1 };
  if (sortParam === "price_asc") {
    sort = { price: 1, createdAt: -1 };
  } else if (sortParam === "price_desc") {
    sort = { price: -1, createdAt: -1 };
  } else if (sortParam === "popular") {
    sort = { totalSales: -1, averageRating: -1, createdAt: -1 };
  }

  const pageNum = Number(firstString(query.page));
  const limitNum = Number(firstString(query.limit));
  const page = Number.isFinite(pageNum) && pageNum >= 1 ? Math.floor(pageNum) : 1;
  const limit =
    Number.isFinite(limitNum) && limitNum >= 1 ? Math.min(Math.floor(limitNum), 50) : 20;
  const skip = (page - 1) * limit;

  return { filter, sort, page, limit, skip };
}
