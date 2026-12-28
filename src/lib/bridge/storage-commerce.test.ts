import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = process.cwd();
const checkout = readFileSync(`${root}/src/lib/bridge/storage-commerce.ts`, "utf8");
const payments = readFileSync(`${root}/src/lib/bridge/payments.ts`, "utf8");
const migration = readFileSync(
  `${root}/supabase/migrations/20261229123000_bridge_storage_razorpay_checkout.sql`,
  "utf8",
);

test("storage checkout is limited to verified Creator and Studio owners", () => {
  assert.match(checkout, /actor\.emailVerified/);
  assert.match(checkout, /actor\.accountType === "independent_creator"/);
  assert.match(checkout, /actor\.accountType === "studio" && actor\.organizationId/);
  assert.match(checkout, /Only an active Studio owner can purchase workspace storage/);
  assert.match(checkout, /membership_role = 'owner'/);
  assert.match(checkout, /set status = 'EXPIRED'/);
  assert.match(checkout, /plan\.account_type !== expectedAccountType/);
});

test("storage checkout requires active, economically verified plan", () => {
  assert.match(checkout, /plan\.status !== "ACTIVE"/);
  assert.match(checkout, /minimumMarginGatePassed !== true/);
  assert.match(checkout, /stressCaseVerified !== true/);
  assert.match(checkout, /contributionMarginPaise/);
  assert.match(migration, /bridge_storage_plans_active_economics_check/);
});

test("storage capacity grant only follows a Razorpay captured payment matching exact order and amount", () => {
  assert.match(checkout, /captured\.status !== "captured"/);
  assert.match(checkout, /captured\.order_id !== opts\.orderId/);
  assert.match(checkout, /captured\.amount !== Number\(payment\.amount_paise\)/);
  assert.match(checkout, /captured\.currency !== payment\.currency/);
  assert.match(checkout, /payment\.purpose !== "workspace_storage"/);
  assert.match(checkout, /payment\.provider !== "razorpay"/);
  assert.match(payments, /grantStorageEntitlementFromCapturedPayment/);
});

test("storage entitlement grant is idempotent and binds Creator/Studio owner scope", () => {
  assert.match(checkout, /grant_idempotency_key/);
  assert.match(checkout, /on conflict \(grant_idempotency_key\) do nothing/);
  assert.match(checkout, /membership_role = 'owner'/);
  assert.match(checkout, /purchase\.owner_user_id !== payment\.user_id/);
});

test("storage checkout tables remain server-only", () => {
  assert.match(migration, /alter table public\.bridge_storage_purchase_orders force row level security/);
  assert.match(migration, /revoke all privileges on table public\.bridge_storage_purchase_orders from public, anon, authenticated/);
  assert.match(migration, /grant select, insert, update on public\.bridge_storage_purchase_orders to service_role/);
});
