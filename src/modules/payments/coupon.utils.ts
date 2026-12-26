import { getCollections } from "../../config/db.js";
import { AppError } from "../../middlewares/errorHandler.js";

export interface CouponRecord {
  code: string;
  discountType: "percent" | "fixed";
  discountValue: number;
  minOrderAmount: number;
  usageLimit: number;
  usedCount: number;
  usedBy: string[];
  expiresAt: string;
  isActive: boolean;
  createdAt: string;
}

export const COUPONS_DOC_SLUG = "__platform_coupons__";

export async function getCouponsList(): Promise<CouponRecord[]> {
  const { categories } = getCollections();
  const doc = await categories.findOne({ slug: COUPONS_DOC_SLUG });
  return Array.isArray(doc?.coupons) ? (doc.coupons as CouponRecord[]) : [];
}

export async function saveCouponsList(coupons: CouponRecord[]): Promise<void> {
  const { categories } = getCollections();
  const now = new Date();
  await categories.updateOne(
    { slug: COUPONS_DOC_SLUG },
    {
      $set: {
        name: "Platform Coupons Config",
        slug: COUPONS_DOC_SLUG,
        description: "Embedded coupon configuration",
        isActive: false,
        isSystemConfig: true,
        coupons,
        updatedAt: now,
      },
      $setOnInsert: {
        createdAt: now,
      },
    },
    { upsert: true },
  );
}

export async function validateCouponForBuyer(params: {
  code: string;
  amount: number;
  buyerId: string;
}) {
  const normalized = params.code.trim().toUpperCase();
  if (!normalized) {
    throw new AppError(400, "Please enter a coupon code.");
  }

  const coupons = await getCouponsList();
  const coupon = coupons.find((c) => c.code.toUpperCase() === normalized);
  if (!coupon || !coupon.isActive) {
    throw new AppError(400, "Invalid or inactive coupon code.");
  }

  if (new Date(coupon.expiresAt).getTime() <= Date.now()) {
    throw new AppError(400, "This coupon code has expired.");
  }

  if (coupon.usedCount >= coupon.usageLimit) {
    throw new AppError(400, "This coupon has reached its usage limit.");
  }

  if (Array.isArray(coupon.usedBy) && coupon.usedBy.includes(params.buyerId)) {
    throw new AppError(400, "You have already used this coupon code.");
  }

  if (params.amount < coupon.minOrderAmount) {
    throw new AppError(
      400,
      `Minimum order amount of $${coupon.minOrderAmount.toFixed(2)} is required for ${coupon.code}.`,
    );
  }

  const rawDiscount =
    coupon.discountType === "percent"
      ? (params.amount * coupon.discountValue) / 100
      : coupon.discountValue;

  const maxDiscount = Math.max(0, Number((params.amount - 1).toFixed(2)));
  const couponDiscount = Number(Math.min(rawDiscount, maxDiscount).toFixed(2));
  const finalAmount = Number((params.amount - couponDiscount).toFixed(2));

  return {
    code: coupon.code,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    couponDiscount,
    finalAmount,
  };
}

export async function markCouponUsed(code: string | null | undefined, buyerId: string): Promise<void> {
  if (!code) return;
  const coupons = await getCouponsList();
  const idx = coupons.findIndex((c) => c.code.toUpperCase() === code.toUpperCase());
  if (idx === -1) return;

  const target = coupons[idx];
  const usedBy = Array.isArray(target.usedBy) ? target.usedBy : [];
  if (usedBy.includes(buyerId)) return;

  coupons[idx] = {
    ...target,
    usedCount: Number(target.usedCount || 0) + 1,
    usedBy: [...usedBy, buyerId],
  };
  await saveCouponsList(coupons);
}
