import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("../src/lib/bridge/delivery-jobs.ts", import.meta.url),
  "utf8",
);

const handlers = [
  "listBridgeDeliveryJobs",
  "requestBridgeDeliveryJob",
  "assignBridgeDeliveryJob",
  "completeBridgeDeliveryJob",
  "approveBridgeDeliveryJob",
];

test("all delivery-job operations are authenticated server functions", () => {
  for (const name of handlers) {
    const start = source.indexOf(`export const ${name} = createServerFn(`);
    assert.notEqual(start, -1, `missing server function: ${name}`);
    const next = source.indexOf("\nexport const ", start + 1);
    const block = source.slice(start, next === -1 ? source.length : next);
    assert.match(block, /\.middleware\(\[authMiddleware\]\)/, `${name} must require auth middleware`);
    assert.match(block, /\.handler\(/, `${name} must have a server handler`);
  }
});

test("every delivery-job operation resolves a verified, non-development actor", () => {
  assert.match(source, /function actorFor\(userId: string\)/);
  assert.match(source, /assertNotDevUser\(userId\)/);
  assert.match(source, /return requireVerifiedActor\(userId\)/);
  for (const name of handlers) {
    const start = source.indexOf(`export const ${name} = createServerFn(`);
    const next = source.indexOf("\nexport const ", start + 1);
    const block = source.slice(start, next === -1 ? source.length : next);
    assert.match(block, /await actorFor\(context\.userId\)/, `${name} must use the verified actor`);
  }
});

test("delivery mutations use server database access and write audit events", () => {
  for (const name of handlers.slice(1)) {
    const start = source.indexOf(`export const ${name} = createServerFn(`);
    const next = source.indexOf("\nexport const ", start + 1);
    const block = source.slice(start, next === -1 ? source.length : next);
    assert.match(block, /await getSql\(\)/, `${name} must use server database access`);
    assert.match(block, /writeAudit\(/, `${name} must emit an audit event`);
  }
});

test("delivery assignment, completion and approval enforce permission and state transitions", () => {
  const assign = source.slice(source.indexOf("export const assignBridgeDeliveryJob"), source.indexOf("export const completeBridgeDeliveryJob"));
  const complete = source.slice(source.indexOf("export const completeBridgeDeliveryJob"), source.indexOf("export const approveBridgeDeliveryJob"));
  const approve = source.slice(source.indexOf("export const approveBridgeDeliveryJob"));
  assert.match(assign, /assertPermission\(actor, "title\.deliver"\)/);
  assert.match(assign, /status='requested'/);
  assert.match(complete, /assertPermission\(actor, "title\.deliver"\)/);
  assert.match(complete, /url\.protocol !== "https:"/);
  assert.match(complete, /status='in_progress'/);
  assert.match(approve, /assertPermission\(actor, "loop\.publish"\)/);
  assert.match(approve, /status='completed' and delivery_receipt_url is not null/);
});
