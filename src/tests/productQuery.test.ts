import assert from "node:assert/strict";
import test from "node:test";
import { buildProductCatalogQuery } from "../modules/products/product.query.js";

test("buildProductCatalogQuery enforces approved status and combines filters/sort/pagination", () => {
  const result = buildProductCatalogQuery({
    q: "next.js + ui",
    category: "UI Kits",
    minPrice: "10",
    maxPrice: "99",
    rating: "4",
    fileType: "ZIP",
    sort: "price_asc",
    page: "2",
    limit: "8",
  });

  assert.equal(result.filter.status, "approved");
  assert.equal(result.filter.category, "UI Kits");
  assert.deepEqual(result.filter.price, { $gte: 10, $lte: 99 });
  assert.deepEqual(result.filter.averageRating, { $gte: 4 });
  assert.ok(result.filter.fileType instanceof RegExp);
  assert.ok(Array.isArray(result.filter.$or));
  assert.deepEqual(result.sort, { price: 1, createdAt: -1 });
  assert.equal(result.page, 2);
  assert.equal(result.limit, 8);
  assert.equal(result.skip, 8);
});

test("buildProductCatalogQuery clamps invalid page/limit and ignores 'all' filters", () => {
  const result = buildProductCatalogQuery({
    category: "all",
    fileType: "all",
    sort: "popular",
    page: "-3",
    limit: "500",
  });

  assert.equal(result.filter.category, undefined);
  assert.equal(result.filter.fileType, undefined);
  assert.deepEqual(result.sort, { totalSales: -1, averageRating: -1, createdAt: -1 });
  assert.equal(result.page, 1);
  assert.equal(result.limit, 50);
  assert.equal(result.skip, 0);
});
