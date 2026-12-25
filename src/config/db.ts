import { MongoClient, type Collection, type Db, type Document } from "mongodb";
import { env } from "./env.js";

let client: MongoClient | null = null;
let dbInstance: Db | null = null;

export interface DatabaseCollections {
  user: Collection<Document>;
  categories: Collection<Document>;
  products: Collection<Document>;
  orders: Collection<Document>;
  payments: Collection<Document>;
  reviews: Collection<Document>;
}

/** Connects to MongoDB once and ensures Challenge 3 indexes. */
export async function connectDB(): Promise<Db | null> {
  if (!env.MONGODB_URI) {
    console.warn("[DB] MONGODB_URI not set; running without database connection.");
    return null;
  }

  if (dbInstance) {
    return dbInstance;
  }

  client = new MongoClient(env.MONGODB_URI);
  await client.connect();
  dbInstance = client.db(env.MONGODB_DB_NAME);
  await ensureIndexes(dbInstance);
  console.log(`[DB] Connected to MongoDB (${env.MONGODB_DB_NAME}) and verified indexes.`);
  return dbInstance;
}

export function getDb(): Db {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return dbInstance;
}

export function getCollections(): DatabaseCollections {
  const db = getDb();
  return {
    user: db.collection("user"),
    categories: db.collection("categories"),
    products: db.collection("products"),
    orders: db.collection("orders"),
    payments: db.collection("payments"),
    reviews: db.collection("reviews"),
  };
}

/** Creates indexes on frequently queried, filtered, sorted, and aggregated fields. */
export async function ensureIndexes(db: Db): Promise<void> {
  await Promise.all([
    // Products: full-text search + catalog filter/sort/pagination + seller dashboard
    db.collection("products").createIndexes([
      {
        key: { name: "text", description: "text", tags: "text" },
        name: "products_text_search",
        weights: { name: 10, tags: 5, description: 2 },
      },
      { key: { status: 1, category: 1, price: 1 }, name: "products_status_category_price" },
      { key: { status: 1, totalSales: -1 }, name: "products_status_sales" },
      { key: { status: 1, createdAt: -1 }, name: "products_status_recent" },
      { key: { status: 1, averageRating: -1 }, name: "products_status_rating" },
      { key: { status: 1, fileType: 1 }, name: "products_status_filetype" },
      { key: { sellerId: 1, status: 1 }, name: "products_seller_status" },
    ]),

    // Categories
    db.collection("categories").createIndexes([
      { key: { slug: 1 }, name: "categories_slug_unique", unique: true },
      { key: { isActive: 1 }, name: "categories_active" },
    ]),

    // Users: Better Auth id lookup + Admin role/status filtering
    db.collection("user").createIndexes([
      { key: { id: 1 }, name: "user_id_idx" },
      { key: { role: 1, status: 1 }, name: "user_role_status_idx" },
    ]),

    // Orders: buyer purchases, seller sales aggregations, admin status filters
    db.collection("orders").createIndexes([
      { key: { buyerId: 1, createdAt: -1 }, name: "orders_buyer_recent" },
      { key: { buyerId: 1, createdAt: -1, paymentStatus: 1 }, name: "orders_buyer_paid_recent" },
      { key: { "items.sellerId": 1, paymentStatus: 1 }, name: "orders_seller_paid" },
      { key: { status: 1, createdAt: -1 }, name: "orders_status_recent" },
    ]),

    // Payments: transaction auditing & order lookup
    db.collection("payments").createIndexes([
      { key: { transactionId: 1 }, name: "payments_txid_unique", unique: true, sparse: true },
      { key: { orderId: 1 }, name: "payments_order" },
      { key: { status: 1, validatedAt: -1 }, name: "payments_status_date" },
    ]),

    // Reviews: enforce 1 review per buyer per product + buyer/recent history
    db.collection("reviews").createIndexes([
      { key: { productId: 1, buyerId: 1 }, name: "reviews_product_buyer_unique", unique: true },
      { key: { buyerId: 1, createdAt: -1 }, name: "reviews_buyer_recent" },
      { key: { createdAt: -1 }, name: "reviews_recent" },
    ]),
  ]);
}
