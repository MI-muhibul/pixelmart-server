import assert from "node:assert/strict";
import test from "node:test";
import { calculateOrderFinancials } from "../modules/orders/order.utils.js";

test("calculateOrderFinancials applies discounts and 10% / 90% commission split", () => {
  const result = calculateOrderFinancials([
    {
      _id: "p1",
      name: "SaaS UI Kit",
      price: 100,
      discountPrice: 80,
      sellerId: "s1",
      sellerName: "Studio A",
    },
    {
      _id: "p2",
      name: "Next.js Starter",
      price: 50,
      discountPrice: null,
      sellerId: "s2",
      sellerName: "Studio B",
    },
  ]);

  assert.equal(result.subtotal, 150);
  assert.equal(result.discountTotal, 20);
  assert.equal(result.finalAmount, 130);
  assert.equal(result.items[0].unitPrice, 80);
  assert.equal(result.items[0].commission, 8);
  assert.equal(result.items[0].netEarnings, 72);
  assert.equal(result.items[1].commission, 5);
  assert.equal(result.items[1].netEarnings, 45);
});
