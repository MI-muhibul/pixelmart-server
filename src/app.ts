import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { globalErrorHandler, notFoundHandler } from "./middlewares/errorHandler.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { aiRouter } from "./modules/ai/ai.routes.js";
import { getAuth } from "./modules/auth/auth.config.js";
import { categoryRouter } from "./modules/categories/category.routes.js";
import { orderRouter } from "./modules/orders/order.routes.js";
import { paymentRouter, stripeWebhookHandler } from "./modules/payments/payment.routes.js";
import { productRouter } from "./modules/products/product.routes.js";
import { reviewRouter } from "./modules/reviews/review.routes.js";
import { statsRouter } from "./modules/stats/stats.routes.js";
import { userRouter } from "./modules/users/user.routes.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  const allowedOrigins = env.CLIENT_URL.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const gatewayOrigins = new Set([
    "null",
    "https://sandbox.sslcommerz.com",
    "https://securepay.sslcommerz.com",
  ]);

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin) || gatewayOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
    }),
  );

  app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));

  // Mount Better Auth before express.json() so its request stream stays intact.
  app.all("/api/auth/*splat", (req, res, next) => {
    if (!env.MONGODB_URI) {
      res.status(503).json({
        success: false,
        message: "Database not configured. Set MONGODB_URI to enable authentication.",
      });
      return;
    }
    const handler = toNodeHandler(getAuth());
    return handler(req, res).catch(next);
  });

  // Stripe webhook requires raw Buffer body before express.json().
  app.post(
    "/api/payments/webhook",
    express.raw({ type: "application/json" }),
    stripeWebhookHandler,
  );

  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true }));

  app.get("/", (_req, res) => {
    res.status(200).json({
      ok: true,
      service: "pixelmart-server",
      health: "/api/health",
    });
  });

  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      ok: true,
      service: "pixelmart-server",
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/users", userRouter);
  app.use("/api/categories", categoryRouter);
  app.use("/api/products", productRouter);
  app.use("/api/orders", orderRouter);
  app.use("/api/payments", paymentRouter);
  app.use("/api/reviews", reviewRouter);
  app.use("/api/stats", statsRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/ai", aiRouter);

  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}

export default createApp();
