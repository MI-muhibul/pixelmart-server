import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { env } from "../../config/env.js";
import { verifyToken } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errorHandler.js";
import { calculateOrderFinancials, type PricedProductInput } from "../orders/order.utils.js";
import { markCouponUsed, validateCouponForBuyer } from "./coupon.utils.js";

const createCheckoutSchema = z.object({
  productIds: z.array(z.string().min(1)).min(1, "Select at least one product"),
  couponCode: z.string().trim().max(30).optional(),
});

const verifyPaymentSchema = z.object({
  sessionId: z.string().min(1, "Stripe session ID is required"),
});

function getStripeClient(): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new AppError(
      503,
      "Stripe is not configured on the server. Set STRIPE_SECRET_KEY in environment variables.",
    );
  }
  return new Stripe(env.STRIPE_SECRET_KEY);
}

/**
 * Idempotently marks an order paid, records the payment audit entry,
 * and increments totalSales on each purchased product.
 */
async function completePaidOrder(params: {
  orderId: string;
  transactionId: string;
  gateway: "stripe" | "sslcommerz";
  amount: number;
  gatewayDetails: Record<string, unknown>;
}) {
  const { orders, payments, products } = getCollections();
  const orderObjectId = new ObjectId(params.orderId);

  const existingOrder = await orders.findOne({ _id: orderObjectId });
  if (!existingOrder) {
    throw new AppError(404, "Order record not found.");
  }

  if (existingOrder.paymentStatus === "refund_required") {
    return { unavailable: true as const, order: existingOrder, payment: null };
  }

  if (existingOrder.paymentStatus !== "paid") {
    const items = Array.isArray(existingOrder.items) ? existingOrder.items : [];
    const rawIds = items.map((item) => String(item.productId));
    const uniqueRawIds = Array.from(new Set(rawIds));
    const validObjectIds = uniqueRawIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const approvedCount =
      validObjectIds.length > 0
        ? await products.countDocuments({
            _id: { $in: validObjectIds },
            status: "approved",
          })
        : 0;

    if (
      rawIds.length === 0 ||
      validObjectIds.length !== uniqueRawIds.length ||
      approvedCount !== validObjectIds.length
    ) {
      const cancelledOrder = await orders.findOneAndUpdate(
        { _id: orderObjectId, paymentStatus: { $ne: "paid" } },
        {
          $set: {
            paymentStatus: "refund_required",
            status: "cancelled",
            cancellationReason: "One or more products became unavailable during checkout.",
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" },
      );

      return {
        unavailable: true as const,
        order: cancelledOrder ?? existingOrder,
        payment: null,
      };
    }
  }

  const transitioned = await orders.findOneAndUpdate(
    { _id: orderObjectId, paymentStatus: { $ne: "paid" } },
    {
      $set: {
        paymentStatus: "paid",
        status: "completed",
        transactionId: params.transactionId,
        paidAt: new Date(),
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );

  const orderDoc = transitioned ?? (await orders.findOne({ _id: orderObjectId }));
  if (!orderDoc) {
    throw new AppError(404, "Order record not found.");
  }

  // Only increment sales and create payment record on the transition from unpaid -> paid
  if (transitioned) {
    const items = Array.isArray(orderDoc.items) ? orderDoc.items : [];
    const productIds = items
      .map((item) => String(item.productId))
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    if (productIds.length > 0) {
      await products.updateMany(
        { _id: { $in: productIds } },
        { $inc: { totalSales: 1 }, $set: { updatedAt: new Date() } },
      );
    }

    await markCouponUsed(
      typeof orderDoc.couponCode === "string" ? orderDoc.couponCode : null,
      String(orderDoc.buyerId),
    );

    await payments.updateOne(
      { transactionId: params.transactionId },
      {
        $setOnInsert: {
          transactionId: params.transactionId,
          orderId: orderObjectId,
          buyerId: orderDoc.buyerId,
          buyerEmail: orderDoc.buyerEmail,
          gateway: params.gateway,
          amount: params.amount,
          currency: "USD",
          status: "paid",
          gatewayDetails: params.gatewayDetails,
          validatedAt: new Date(),
          createdAt: new Date(),
        },
      },
      { upsert: true },
    );
  }

  const payment = await payments.findOne(
    { orderId: orderObjectId },
    { projection: { gatewayDetails: 0 } },
  );

  return { unavailable: false as const, order: orderDoc, payment };
}

export async function stripeWebhookHandler(req: Request, res: Response): Promise<void> {
  try {
    const stripe = getStripeClient();
    const signature = req.headers["stripe-signature"];
    if (!env.STRIPE_WEBHOOK_SECRET || typeof signature !== "string") {
      res.status(400).send("Missing Stripe webhook secret or signature");
      return;
    }

    const event = stripe.webhooks.constructEvent(
      req.body as Buffer,
      signature,
      env.STRIPE_WEBHOOK_SECRET,
    );

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = session.metadata?.orderId;
      if (orderId && ObjectId.isValid(orderId) && session.payment_status === "paid") {
        await completePaidOrder({
          orderId,
          transactionId: String(session.payment_intent ?? session.id),
          gateway: "stripe",
          amount: Number(((session.amount_total ?? 0) / 100).toFixed(2)),
          gatewayDetails: {
            sessionId: session.id,
            paymentStatus: session.payment_status,
            customerEmail: session.customer_details?.email ?? null,
          },
        });
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error("[StripeWebhookError]", err);
    res.status(400).send("Webhook signature verification failed");
  }
}

export const paymentRouter = Router();

paymentRouter.post("/create-checkout-session", verifyToken, async (req, res, next) => {
  try {
    const parsed = createCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid checkout payload.", parsed.error.flatten());
    }

    const uniqueIds = Array.from(new Set(parsed.data.productIds));
    const invalidIds = uniqueIds.filter((id) => !ObjectId.isValid(id));
    if (invalidIds.length > 0) {
      throw new AppError(400, "One or more product IDs are invalid.");
    }

    const { products, orders } = getCollections();
    const productDocs = await products
      .find({
        _id: { $in: uniqueIds.map((id) => new ObjectId(id)) },
        status: "approved",
      })
      .toArray();

    if (productDocs.length !== uniqueIds.length) {
      throw new AppError(400, "Some selected products are unavailable or not approved.");
    }

    if (productDocs.some((p) => String(p.sellerId) === req.user!.id)) {
      throw new AppError(400, "You cannot purchase your own product.");
    }

    const summary = calculateOrderFinancials(productDocs as unknown as PricedProductInput[]);
    let couponDiscount = 0;
    let appliedCouponCode: string | null = null;
    if (parsed.data.couponCode) {
      const coupon = await validateCouponForBuyer({
        code: parsed.data.couponCode,
        amount: summary.finalAmount,
        buyerId: req.user!.id,
      });
      couponDiscount = coupon.couponDiscount;
      appliedCouponCode = coupon.code;
    }

    const payableTotal = Number(Math.max(1, summary.finalAmount - couponDiscount).toFixed(2));
    const totalDiscount = Number((summary.discountTotal + couponDiscount).toFixed(2));
    const now = new Date();

    const orderDoc = {
      buyerId: req.user!.id,
      buyerName: req.user!.name,
      buyerEmail: req.user!.email,
      items: summary.items,
      subtotal: summary.subtotal,
      discountTotal: totalDiscount,
      couponCode: appliedCouponCode,
      couponDiscount,
      totalAmount: payableTotal,
      paymentStatus: "pending",
      status: "pending",
      gateway: "stripe",
      stripeSessionId: null as string | null,
      transactionId: null as string | null,
      createdAt: now,
      updatedAt: now,
    };

    const insertResult = await orders.insertOne(orderDoc);
    const orderId = String(insertResult.insertedId);

    const stripe = getStripeClient();
    const clientOrigin = env.CLIENT_URL.split(",")[0]?.trim() || "http://localhost:3000";

    const ratio = summary.finalAmount > 0 ? payableTotal / summary.finalAmount : 1;
    const targetCents = Math.round(payableTotal * 100);
    let allocatedCents = 0;

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: req.user!.email,
      managed_payments: { enabled: false },
      line_items: summary.items.map((item, idx) => {
        const isLast = idx === summary.items.length - 1;
        const unitCents = isLast
          ? Math.max(50, targetCents - allocatedCents)
          : Math.max(50, Math.round(item.unitPrice * 100 * ratio));
        allocatedCents += unitCents;
        return {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: unitCents,
            product_data: {
              name: item.productName,
              tax_code: "txcd_10000000",
              ...(item.thumbnail ? { images: [item.thumbnail] } : {}),
            },
          },
        };
      }),
      metadata: {
        orderId,
        buyerId: req.user!.id,
      },
      success_url: `${clientOrigin}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${clientOrigin}/payment/cancelled?orderId=${orderId}`,
    });

    await orders.updateOne(
      { _id: insertResult.insertedId },
      { $set: { stripeSessionId: session.id, updatedAt: new Date() } },
    );

    res.status(201).json({
      success: true,
      data: {
        orderId,
        sessionId: session.id,
        url: session.url,
      },
    });
  } catch (error) {
    next(error);
  }
});

paymentRouter.post("/verify", verifyToken, async (req, res, next) => {
  try {
    const parsed = verifyPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid payment verification request.", parsed.error.flatten());
    }

    const stripe = getStripeClient();
    const session = await stripe.checkout.sessions.retrieve(parsed.data.sessionId);

    if (session.metadata?.buyerId !== req.user!.id && req.user!.role !== "admin") {
      throw new AppError(403, "You are not authorized to verify this payment session.");
    }

    const orderId = session.metadata?.orderId;
    if (!orderId || !ObjectId.isValid(orderId)) {
      throw new AppError(400, "Payment session is missing a valid order reference.");
    }

    if (session.payment_status !== "paid") {
      throw new AppError(402, "Payment has not been completed yet.");
    }

    const verified = await completePaidOrder({
      orderId,
      transactionId: String(session.payment_intent ?? session.id),
      gateway: "stripe",
      amount: Number(((session.amount_total ?? 0) / 100).toFixed(2)),
      gatewayDetails: {
        sessionId: session.id,
        paymentStatus: session.payment_status,
        customerEmail: session.customer_details?.email ?? null,
      },
    });

    if (verified.unavailable) {
      throw new AppError(409, "One or more products became unavailable during checkout.");
    }

    res.json({
      success: true,
      message: "Payment verified successfully.",
      data: verified,
    });
  } catch (error) {
    next(error);
  }
});

paymentRouter.post("/validate-coupon", verifyToken, async (req, res, next) => {
  try {
    const parsed = z
      .object({
        code: z.string().trim().min(1),
        productIds: z.array(z.string().min(1)).min(1),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Coupon code and selected products are required.");
    }

    const uniqueIds = Array.from(new Set(parsed.data.productIds)).filter((id) =>
      ObjectId.isValid(id),
    );
    const { products } = getCollections();
    const productDocs = await products
      .find({ _id: { $in: uniqueIds.map((id) => new ObjectId(id)) }, status: "approved" })
      .toArray();
    if (productDocs.length === 0) {
      throw new AppError(400, "No eligible products in cart.");
    }

    const summary = calculateOrderFinancials(productDocs as unknown as PricedProductInput[]);
    const result = await validateCouponForBuyer({
      code: parsed.data.code,
      amount: summary.finalAmount,
      buyerId: req.user!.id,
    });

    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

// SSLCommerz Payment Gateway (Init, Validation, Success, Fail, Cancel, IPN)
function getSslCommerzBaseUrl(): string {
  return env.SSLCOMMERZ_IS_LIVE === "true"
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
}

async function validateSslCommerzTransaction(valId: string) {
  const baseUrl = getSslCommerzBaseUrl();
  const params = new URLSearchParams({
    val_id: valId,
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    format: "json",
  });
  const response = await fetch(`${baseUrl}/validator/api/validationserverAPI.php?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`SSLCommerz validation request failed (${response.status})`);
  }
  return response.json() as Promise<Record<string, unknown>>;
}

paymentRouter.post("/sslcommerz/init", verifyToken, async (req, res, next) => {
  try {
    if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
      throw new AppError(
        503,
        "SSLCommerz is not configured on the server. Set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWORD.",
      );
    }

    const parsed = createCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "Invalid checkout payload.", parsed.error.flatten());
    }

    const uniqueIds = Array.from(new Set(parsed.data.productIds));
    const invalidIds = uniqueIds.filter((id) => !ObjectId.isValid(id));
    if (invalidIds.length > 0) {
      throw new AppError(400, "One or more product IDs are invalid.");
    }

    const { products, orders } = getCollections();
    const productDocs = await products
      .find({
        _id: { $in: uniqueIds.map((id) => new ObjectId(id)) },
        status: "approved",
      })
      .toArray();

    if (productDocs.length !== uniqueIds.length) {
      throw new AppError(400, "Some selected products are unavailable or not approved.");
    }

    if (productDocs.some((p) => String(p.sellerId) === req.user!.id)) {
      throw new AppError(400, "You cannot purchase your own product.");
    }

    const summary = calculateOrderFinancials(productDocs as unknown as PricedProductInput[]);
    let couponDiscount = 0;
    let appliedCouponCode: string | null = null;
    if (parsed.data.couponCode) {
      const coupon = await validateCouponForBuyer({
        code: parsed.data.couponCode,
        amount: summary.finalAmount,
        buyerId: req.user!.id,
      });
      couponDiscount = coupon.couponDiscount;
      appliedCouponCode = coupon.code;
    }

    const payableTotal = Number(Math.max(1, summary.finalAmount - couponDiscount).toFixed(2));
    const totalDiscount = Number((summary.discountTotal + couponDiscount).toFixed(2));
    const now = new Date();
    const orderObjectId = new ObjectId();
    const orderId = String(orderObjectId);
    const tranId = `PM_SSL_${orderId.slice(-8)}_${Date.now()}`;

    await orders.insertOne({
      _id: orderObjectId,
      buyerId: req.user!.id,
      buyerName: req.user!.name,
      buyerEmail: req.user!.email,
      items: summary.items,
      subtotal: summary.subtotal,
      discountTotal: totalDiscount,
      couponCode: appliedCouponCode,
      couponDiscount,
      totalAmount: payableTotal,
      paymentStatus: "pending",
      status: "pending",
      gateway: "sslcommerz",
      stripeSessionId: null,
      transactionId: tranId,
      createdAt: now,
      updatedAt: now,
    });

    const serverBase = env.BETTER_AUTH_URL.replace(/\/$/, "");
    const formBody = new URLSearchParams({
      store_id: env.SSLCOMMERZ_STORE_ID,
      store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
      total_amount: String(payableTotal),
      currency: "USD",
      tran_id: tranId,
      success_url: `${serverBase}/api/payments/sslcommerz/success`,
      fail_url: `${serverBase}/api/payments/sslcommerz/fail`,
      cancel_url: `${serverBase}/api/payments/sslcommerz/cancel`,
      ipn_url: `${serverBase}/api/payments/sslcommerz/ipn`,
      shipping_method: "NO",
      product_name: summary.items.map((i) => i.productName).join(", ").slice(0, 200),
      product_category: "Digital Assets",
      product_profile: "non-physical-goods",
      cus_name: req.user!.name || "PixelMart Buyer",
      cus_email: req.user!.email,
      cus_add1: "Digital Delivery",
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: "01700000000",
      value_a: orderId,
    });

    const sslRes = await fetch(`${getSslCommerzBaseUrl()}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formBody.toString(),
    });

    const sslData = (await sslRes.json()) as {
      status?: string;
      GatewayPageURL?: string;
      failedreason?: string;
    };

    if (!sslRes.ok || sslData.status !== "SUCCESS" || !sslData.GatewayPageURL) {
      throw new AppError(
        502,
        sslData.failedreason || "Could not initialize SSLCommerz payment session.",
      );
    }

    res.status(201).json({
      success: true,
      data: {
        orderId,
        tranId,
        url: sslData.GatewayPageURL,
      },
    });
  } catch (error) {
    next(error);
  }
});

paymentRouter.all("/sslcommerz/success", async (req, res) => {
  const clientOrigin = env.CLIENT_URL.split(",")[0]?.trim() || "http://localhost:3000";
  try {
    const valId = String(req.body?.val_id ?? req.query?.val_id ?? "");
    const tranId = String(req.body?.tran_id ?? req.query?.tran_id ?? "");
    const orderId = String(req.body?.value_a ?? req.query?.value_a ?? "");

    if (!valId || !orderId || !ObjectId.isValid(orderId)) {
      res.redirect(303, `${clientOrigin}/payment/failed`);
      return;
    }

    const validation = await validateSslCommerzTransaction(valId);
    const status = String(validation.status ?? "");
    if (status !== "VALID" && status !== "VALIDATED") {
      res.redirect(303, `${clientOrigin}/payment/failed`);
      return;
    }

    const verified = await completePaidOrder({
      orderId,
      transactionId: tranId || String(validation.tran_id ?? valId),
      gateway: "sslcommerz",
      amount: Number(validation.amount ?? 0),
      gatewayDetails: {
        valId,
        status,
        cardType: validation.card_type ?? null,
        bankTranId: validation.bank_tran_id ?? null,
      },
    });

    if (verified.unavailable) {
      res.redirect(303, `${clientOrigin}/payment/failed?reason=product_unavailable`);
      return;
    }

    res.redirect(
      303,
      `${clientOrigin}/payment/success?gateway=sslcommerz&orderId=${encodeURIComponent(orderId)}`,
    );
  } catch (error) {
    console.error("[SSLCommerzSuccessError]", error);
    res.redirect(303, `${clientOrigin}/payment/failed`);
  }
});

paymentRouter.post("/sslcommerz/ipn", async (req, res) => {
  try {
    const valId = String(req.body?.val_id ?? "");
    const tranId = String(req.body?.tran_id ?? "");
    const orderId = String(req.body?.value_a ?? "");

    if (!valId || !orderId || !ObjectId.isValid(orderId)) {
      res.status(400).json({ received: false });
      return;
    }

    const validation = await validateSslCommerzTransaction(valId);
    const status = String(validation.status ?? "");
    if (status === "VALID" || status === "VALIDATED") {
      await completePaidOrder({
        orderId,
        transactionId: tranId || String(validation.tran_id ?? valId),
        gateway: "sslcommerz",
        amount: Number(validation.amount ?? 0),
        gatewayDetails: { valId, status },
      });
    }
    res.json({ received: true });
  } catch (error) {
    console.error("[SSLCommerzIpnError]", error);
    res.status(400).json({ received: false });
  }
});

paymentRouter.all("/sslcommerz/fail", async (req, res) => {
  const clientOrigin = env.CLIENT_URL.split(",")[0]?.trim() || "http://localhost:3000";
  const orderId = String(req.body?.value_a ?? req.query?.value_a ?? "");
  if (orderId && ObjectId.isValid(orderId)) {
    const { orders } = getCollections();
    await orders.updateOne(
      { _id: new ObjectId(orderId), paymentStatus: "pending" },
      { $set: { paymentStatus: "failed", status: "failed", updatedAt: new Date() } },
    );
  }
  res.redirect(303, `${clientOrigin}/payment/failed`);
});

paymentRouter.all("/sslcommerz/cancel", async (req, res) => {
  const clientOrigin = env.CLIENT_URL.split(",")[0]?.trim() || "http://localhost:3000";
  const orderId = String(req.body?.value_a ?? req.query?.value_a ?? "");
  if (orderId && ObjectId.isValid(orderId)) {
    const { orders } = getCollections();
    await orders.updateOne(
      { _id: new ObjectId(orderId), paymentStatus: "pending" },
      { $set: { paymentStatus: "cancelled", status: "cancelled", updatedAt: new Date() } },
    );
  }
  res.redirect(303, `${clientOrigin}/payment/cancelled`);
});
