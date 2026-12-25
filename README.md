# PixelMart Server — Digital Product Marketplace API

Express 5 + TypeScript + MongoDB modular backend for **PixelMart**, a multi-vendor digital product marketplace.

- **Live API URL:** https://pixelmart-server-cyan.vercel.app
- **Live Client URL:** https://pixelmart-client-umber.vercel.app
- **Client Repository:** https://github.com/MI-muhibul/pixelmart-client

## Key Features
- **Authentication & RBAC (Better Auth + JWT):** Email/password and Google OAuth mounted at `/api/auth/*splat` with MongoDB adapter, JWT plugin, `verifyToken`, `verifyAdmin`, `verifySeller`, `verifyBuyer`, ownership checks, and blocked-user enforcement.
- **Server-Side Search, Filter, Sort & Pagination:** `GET /api/products` combines keyword search (`name`, `description`, `tags`), `category`, `minPrice`/`maxPrice`, `rating`, `fileType`, sorting (`recent`, `popular`, `price_asc`, `price_desc`), and pagination metadata.
- **Private Digital Asset Storage & Delivery:** Seller uploads saved to `private_uploads/` with `storageKey` hidden from public projections; downloads unlocked only for verified paid orders (`GET /api/orders/:orderId/download/:productId`).
- **Stripe Checkout & 10%/90% Split:** Server-side order financial calculation, Stripe Checkout session creation, `/api/payments/verify`, and raw-body `/api/payments/webhook`.
- **MongoDB Aggregation Pipelines & Indexes:** Dedicated aggregation pipelines for Buyer, Seller, and Admin dashboard KPIs and charts (`/api/stats/*`), plus compound & text indexes.
- **Gemini AI Recommendations:** `POST /api/ai/recommend` grounds Gemini 2.5 Flash on the live approved MongoDB catalog.
- **Optional Differentiators:** Embedded Wishlist (`user.wishlist`) and Seller Verification (`user.sellerVerification`) without extra collections.

## Challenge 4: How Better Auth Authentication is Verified by Express
1. Better Auth is mounted on Express at `/api/auth/*splat` using `mongodbAdapter(getDb())` and the `jwt()` + `bearer()` plugins.
2. When a client authenticates, Better Auth issues an HTTP-only session cookie and can also issue a signed JWT (`/api/auth/token`, signed with keys published at `/api/auth/jwks`).
3. On protected Express routes, `verifyToken` (`src/middlewares/auth.ts`) checks:
   - `Authorization: Bearer <jwt>` -> verified cryptographically via `jose` (`jwtVerify` + `createRemoteJWKSet` pointing to `${BETTER_AUTH_URL}/api/auth/jwks`).
   - Otherwise falls back to `getAuth().api.getSession({ headers: fromNodeHeaders(req.headers) })`.
4. After token/session verification, `verifyToken` queries MongoDB's `user` collection for the authoritative `role` and `status`, rejecting missing/invalid tokens with `401` and `status === "blocked"` accounts with `403`. Client-supplied roles or user IDs are never trusted.

## NPM Packages Used
- `express`, `cors`, `helmet`, `morgan`, `dotenv`, `zod`
- `mongodb`, `better-auth`, `jose`
- `multer`, `stripe`, `@google/genai`
- Dev: `typescript`, `tsx`, `@types/*`

## Setup & Scripts
1. Copy `.env.example` to `.env` and fill in `MONGODB_URI`, `BETTER_AUTH_SECRET`, `CLIENT_URL`, `STRIPE_SECRET_KEY`, and `GEMINI_API_KEY`.
2. Install & run:
   ```bash
   npm install
   npm run seed      # seeds categories, demo users, products, orders & reviews
   npm run dev       # development server on port 5000
   npm run build     # compile TypeScript to dist/
   npm start         # run production build
   ```
