import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { assertOwnership, verifySeller, verifyToken } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errorHandler.js";
import { resolvePrivateFilePath } from "../products/product.storage.js";

export const orderRouter = Router();

orderRouter.get("/mine", verifyToken, async (req, res, next) => {
  try {
    const { orders, products } = getCollections();
    const list = await orders
      .find({ buyerId: req.user!.id })
      .sort({ createdAt: -1 })
      .toArray();

    const productIds = Array.from(
      new Set(
        list.flatMap((o) =>
          Array.isArray(o.items) ? o.items.map((i) => String(i.productId)) : [],
        ),
      ),
    ).filter((id) => ObjectId.isValid(id));

    const productUpdates = new Map<string, { note: string; updatedAt: Date }>();
    if (productIds.length > 0) {
      const prodDocs = await products
        .find(
          { _id: { $in: productIds.map((id) => new ObjectId(id)) }, latestUpdate: { $ne: null } },
          { projection: { latestUpdate: 1 } },
        )
        .toArray();
      for (const p of prodDocs) {
        if (p.latestUpdate?.updatedAt && p.latestUpdate?.note) {
          productUpdates.set(String(p._id), {
            note: String(p.latestUpdate.note),
            updatedAt: new Date(p.latestUpdate.updatedAt),
          });
        }
      }
    }

    const enriched = list.map((order) => {
      if (order.paymentStatus !== "paid" || !Array.isArray(order.items)) {
        return order;
      }
      const orderTime = new Date(order.createdAt).getTime();
      return {
        ...order,
        items: order.items.map((item) => {
          const upd = productUpdates.get(String(item.productId));
          if (upd && upd.updatedAt.getTime() > orderTime) {
            return { ...item, productUpdate: upd };
          }
          return item;
        }),
      };
    });

    res.json({ success: true, data: enriched });
  } catch (error) {
    next(error);
  }
});

orderRouter.get("/seller/sales", verifyToken, verifySeller, async (req, res, next) => {
  try {
    const { orders } = getCollections();
    const sales = await orders
      .aggregate([
        { $match: { paymentStatus: "paid" } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user!.id } },
        { $sort: { createdAt: -1 } },
        {
          $project: {
            _id: 1,
            orderId: "$_id",
            purchaseDate: "$createdAt",
            buyerName: "$buyerName",
            productId: "$items.productId",
            productName: "$items.productName",
            quantity: { $literal: 1 },
            grossSale: "$items.unitPrice",
            commission: "$items.commission",
            netEarnings: "$items.netEarnings",
          },
        },
      ])
      .toArray();

    res.json({ success: true, data: sales });
  } catch (error) {
    next(error);
  }
});

orderRouter.get("/:orderId/download/:productId", verifyToken, async (req, res, next) => {
  try {
    const orderId = String(req.params.orderId);
    const productId = String(req.params.productId);
    if (!ObjectId.isValid(orderId) || !ObjectId.isValid(productId)) {
      throw new AppError(400, "Invalid order or product ID.");
    }

    const { orders, products } = getCollections();
    const order = await orders.findOne({ _id: new ObjectId(orderId) });
    if (!order) {
      throw new AppError(404, "Order not found.");
    }

    assertOwnership(req, String(order.buyerId));

    if (order.paymentStatus !== "paid") {
      throw new AppError(403, "Download is available only for verified paid orders.");
    }

    const items = Array.isArray(order.items) ? order.items : [];
    const purchasedItem = items.find((item) => String(item.productId) === productId);
    if (!purchasedItem) {
      throw new AppError(403, "This product is not part of your order.");
    }

    const product = await products.findOne({ _id: new ObjectId(productId) });
    if (!product) {
      throw new AppError(404, "Product record no longer exists.");
    }

    await orders.updateOne(
      { _id: order._id },
      { $set: { lastDownloadedAt: new Date(), updatedAt: new Date() } },
    );

    const storageKey = typeof product.storageKey === "string" ? product.storageKey : "";
    if (storageKey) {
      const filePath = resolvePrivateFilePath(storageKey);
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath) || `.${String(product.fileType || "zip").toLowerCase()}`;
        const safeTitle = String(product.name || "pixelmart-asset")
          .replace(/[^a-z0-9-_]+/gi, "-")
          .toLowerCase();
        res.download(filePath, `${safeTitle}${ext}`);
        return;
      }
    }

    // Fallback manifest for seeded/demo products without a binary on local ephemeral disk
    const safeTitle = String(product.name || "pixelmart-asset")
      .replace(/[^a-z0-9-_]+/gi, "-")
      .toLowerCase();
    const manifest = [
      `PixelMart Verified Digital Asset License`,
      `======================================`,
      `Order ID: ${orderId}`,
      `Product: ${product.name}`,
      `Format: ${product.fileType} (${product.fileSize})`,
      `Licensed To: ${req.user!.name} (${req.user!.email})`,
      `Issued At: ${new Date().toISOString()}`,
    ].join("\n");

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeTitle}-license.txt"`);
    res.send(manifest);
  } catch (error) {
    next(error);
  }
});

orderRouter.get("/:id", verifyToken, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      throw new AppError(400, "Invalid order ID.");
    }

    const { orders, payments } = getCollections();
    const order = await orders.findOne({ _id: new ObjectId(id) });
    if (!order) {
      throw new AppError(404, "Order not found.");
    }

    assertOwnership(req, String(order.buyerId));

    const payment = await payments.findOne(
      { orderId: order._id },
      { projection: { rawGatewayPayload: 0 } },
    );

    res.json({
      success: true,
      data: {
        order,
        payment: payment ?? null,
      },
    });
  } catch (error) {
    next(error);
  }
});
