import assert from "node:assert/strict";
import test from "node:test";
import type { NextFunction, Request, Response } from "express";
import {
  assertOwnership,
  verifyAdmin,
  verifyBuyer,
  verifySeller,
} from "../middlewares/auth.js";
import { AppError } from "../middlewares/errorHandler.js";
import { updateProfileSchema } from "../modules/users/user.routes.js";

function runMiddleware(
  mw: (req: Request, res: Response, next: NextFunction) => void,
  req: Partial<Request>,
): Promise<unknown> {
  return new Promise((resolve) => {
    mw(req as Request, {} as Response, (err?: unknown) => resolve(err ?? null));
  });
}

test("verifyAdmin / verifySeller / verifyBuyer enforce role boundaries", async () => {
  const unauthErr = await runMiddleware(verifyAdmin, {});
  assert.ok(unauthErr instanceof AppError);
  assert.equal(unauthErr.statusCode, 401);

  const buyerOnAdmin = await runMiddleware(verifyAdmin, {
    user: { id: "u1", email: "b@x.com", name: "Buyer", role: "buyer", status: "active" },
  });
  assert.ok(buyerOnAdmin instanceof AppError);
  assert.equal(buyerOnAdmin.statusCode, 403);

  const sellerOnSeller = await runMiddleware(verifySeller, {
    user: { id: "u2", email: "s@x.com", name: "Seller", role: "seller", status: "active" },
  });
  assert.equal(sellerOnSeller, null);

  const buyerOnBuyer = await runMiddleware(verifyBuyer, {
    user: { id: "u1", email: "b@x.com", name: "Buyer", role: "buyer", status: "active" },
  });
  assert.equal(buyerOnBuyer, null);
});

test("assertOwnership permits owner and admin, rejects other users", () => {
  assert.doesNotThrow(() =>
    assertOwnership(
      { user: { id: "u1", email: "a@x.com", name: "A", role: "buyer", status: "active" } } as Request,
      "u1",
    ),
  );
  assert.doesNotThrow(() =>
    assertOwnership(
      { user: { id: "admin1", email: "ad@x.com", name: "Ad", role: "admin", status: "active" } } as Request,
      "u1",
    ),
  );
  assert.throws(
    () =>
      assertOwnership(
        { user: { id: "u2", email: "b@x.com", name: "B", role: "buyer", status: "active" } } as Request,
        "u1",
      ),
    (err: unknown) => err instanceof AppError && err.statusCode === 403,
  );
});

test("updateProfileSchema allows safe fields and rejects role/status tampering", () => {
  const valid = updateProfileSchema.safeParse({
    name: "Jane Creator",
    phone: "+15551234",
    bio: "UI kit designer",
  });
  assert.equal(valid.success, true);

  const roleTamper = updateProfileSchema.safeParse({
    name: "Hacker",
    role: "admin",
  });
  assert.equal(roleTamper.success, false);

  const statusTamper = updateProfileSchema.safeParse({
    status: "active",
  });
  assert.equal(statusTamper.success, false);
});
