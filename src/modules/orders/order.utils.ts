export interface PricedProductInput {
  _id: unknown;
  name: string;
  price: number;
  discountPrice?: number | null;
  sellerId: string;
  sellerName?: string;
  thumbnail?: string;
  fileType?: string;
  fileSize?: string;
  storageKey?: string;
}

export interface CalculatedOrderItem {
  productId: string;
  productName: string;
  thumbnail: string;
  sellerId: string;
  sellerName: string;
  fileType: string;
  fileSize: string;
  regularPrice: number;
  unitPrice: number;
  commission: number;
  netEarnings: number;
}

export interface OrderFinancialSummary {
  items: CalculatedOrderItem[];
  subtotal: number;
  discountTotal: number;
  finalAmount: number;
}

function roundCurrency(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * Computes server-authoritative order totals, 10% platform commission,
 * and 90% seller net earnings per line item.
 */
export function calculateOrderFinancials(
  products: PricedProductInput[],
): OrderFinancialSummary {
  let subtotal = 0;
  let finalAmount = 0;

  const items: CalculatedOrderItem[] = products.map((product) => {
    const regularPrice = roundCurrency(Number(product.price));
    const hasValidDiscount =
      product.discountPrice !== null &&
      product.discountPrice !== undefined &&
      Number(product.discountPrice) >= 0 &&
      Number(product.discountPrice) < regularPrice;

    const unitPrice = hasValidDiscount
      ? roundCurrency(Number(product.discountPrice))
      : regularPrice;

    const commission = roundCurrency(unitPrice * 0.1);
    const netEarnings = roundCurrency(unitPrice - commission);

    subtotal += regularPrice;
    finalAmount += unitPrice;

    return {
      productId: String(product._id),
      productName: product.name,
      thumbnail: product.thumbnail ?? "",
      sellerId: String(product.sellerId),
      sellerName: product.sellerName ?? "Creator",
      fileType: product.fileType ?? "ZIP",
      fileSize: product.fileSize ?? "N/A",
      regularPrice,
      unitPrice,
      commission,
      netEarnings,
    };
  });

  const roundedSubtotal = roundCurrency(subtotal);
  const roundedFinal = roundCurrency(finalAmount);

  return {
    items,
    subtotal: roundedSubtotal,
    discountTotal: roundCurrency(roundedSubtotal - roundedFinal),
    finalAmount: roundedFinal,
  };
}
