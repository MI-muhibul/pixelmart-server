import assert from "node:assert/strict";
import test from "node:test";
import { canModifyAdminAccount, validateRejectionReason } from "../modules/admin/admin.guards.js";

test("canModifyAdminAccount prevents demoting or blocking the only active Admin", () => {
  assert.equal(
    canModifyAdminAccount({ targetRole: "admin", activeAdminCount: 1, nextRole: "buyer" }).allowed,
    false,
  );
  assert.equal(
    canModifyAdminAccount({ targetRole: "admin", activeAdminCount: 1, nextStatus: "blocked" }).allowed,
    false,
  );
  assert.equal(
    canModifyAdminAccount({ targetRole: "admin", activeAdminCount: 2, nextRole: "seller" }).allowed,
    true,
  );
  assert.equal(
    canModifyAdminAccount({ targetRole: "buyer", activeAdminCount: 1, nextStatus: "blocked" }).allowed,
    true,
  );
});

test("validateRejectionReason enforces non-empty reason of at least 5 characters", () => {
  assert.equal(validateRejectionReason("no"), null);
  assert.equal(validateRejectionReason(""), null);
  assert.equal(validateRejectionReason("Missing license file"), "Missing license file");
});
