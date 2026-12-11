#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";

const required = [
  "BRIDGE_MEDIA_E2E_TARGET",
  "BRIDGE_MEDIA_E2E_BASE_URL",
  "BRIDGE_MEDIA_E2E_SHARED_SECRET",
  "BRIDGE_MEDIA_E2E_LOOP_TITLE_ID",
  "BRIDGE_MEDIA_E2E_BRIDGE_TITLE_ID",
  "BRIDGE_MEDIA_E2E_WRONG_BRIDGE_TITLE_ID",
  "BRIDGE_MEDIA_E2E_TERRITORY",
  "BRIDGE_MEDIA_E2E_WRONG_TERRITORY",
];
const missing = required.filter((key) => !String(process.env[key] ?? "").trim());
if (missing.length) {
  console.error(`LOOP_MEDIA_E2E_BLOCKED missing: ${missing.join(", ")}`);
  process.exit(2);
}
if (process.env.BRIDGE_MEDIA_E2E_TARGET !== "staging") {
  console.error("LOOP_MEDIA_E2E_BLOCKED: target must be exactly staging");
  process.exit(2);
}

const baseUrl = new URL(process.env.BRIDGE_MEDIA_E2E_BASE_URL);
if (baseUrl.protocol !== "https:" || !baseUrl.hostname.endsWith(".vercel.app")) {
  console.error("LOOP_MEDIA_E2E_BLOCKED: only an HTTPS Vercel Preview URL is allowed");
  process.exit(2);
}
const endpoint = new URL("/api/loop/media", baseUrl);
const secret = process.env.BRIDGE_MEDIA_E2E_SHARED_SECRET;
const loopTitleId = process.env.BRIDGE_MEDIA_E2E_LOOP_TITLE_ID;
const bridgeTitleId = process.env.BRIDGE_MEDIA_E2E_BRIDGE_TITLE_ID;
const wrongBridgeTitleId = process.env.BRIDGE_MEDIA_E2E_WRONG_BRIDGE_TITLE_ID;
const territory = process.env.BRIDGE_MEDIA_E2E_TERRITORY;
const wrongTerritory = process.env.BRIDGE_MEDIA_E2E_WRONG_TERRITORY;

function signedHeaders(body, options = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret)
    .update(timestamp + "." + body)
    .digest("hex");
  return {
    "content-type": "application/json",
    "x-bridge-timestamp": timestamp,
    "x-bridge-signature": options.invalidSignature ? "0".repeat(64) : signature,
  };
}

async function request(input, options = {}) {
  const body = JSON.stringify({
    loopTitleId,
    bridgeTitleId,
    role: "POSTER",
    userId: null,
    territory,
    ...input,
  });
  const headers = signedHeaders(body, options);
  if (options.range) headers.range = options.range;
  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  return response;
}

async function expectStatus(label, response, expected) {
  assert.equal(response.status, expected, `${label}: expected HTTP ${expected}, got ${response.status}`);
  console.log(`${label}: PASS (HTTP ${response.status})`);
}

try {
  // The fixture must be synthetic and pre-created in the isolated Testing DB.
  // The positive Poster path deliberately avoids creating or borrowing a user rental entitlement.
  console.log("1/7 valid HMAC + synthetic POSTER request: START");
  const poster = await request();
  if (poster.status !== 200) {
    const detail = (await poster.text()).slice(0, 300);
    throw new Error(`Valid synthetic fixture request did not stream (HTTP ${poster.status}): ${detail}`);
  }
  const contentType = poster.headers.get("content-type") || "";
  const contentLength = Number(poster.headers.get("content-length") || 0);
  assert.ok(contentType.startsWith("image/"), `Expected image content type, got ${contentType}`);
  assert.ok(Number.isSafeInteger(contentLength) && contentLength > 0, "Expected positive OCI content-length");
  const posterBytes = Buffer.from(await poster.arrayBuffer());
  assert.equal(posterBytes.byteLength, contentLength);
  console.log("1/7 valid HMAC + OCI POSTER stream: PASS");

  console.log("2/7 valid HMAC + byte-range streaming: START");
  const range = await request({}, { range: "bytes=0-31" });
  await expectStatus("2/7 byte-range response", range, 206);
  assert.equal(range.headers.get("content-range")?.startsWith("bytes 0-31/"), true);
  assert.equal((await range.arrayBuffer()).byteLength, 32);
  console.log("2/7 OCI byte-range body length: PASS");

  console.log("3/7 invalid HMAC denied: START");
  await expectStatus("3/7 invalid HMAC", await request({}, { invalidSignature: true }), 401);

  console.log("4/7 wrong Bridge title binding denied: START");
  await expectStatus(
    "4/7 wrong title",
    await request({ bridgeTitleId: wrongBridgeTitleId }),
    403,
  );

  console.log("5/7 territory mismatch denied: START");
  await expectStatus(
    "5/7 wrong territory",
    await request({ territory: wrongTerritory }),
    403,
  );

  console.log("6/7 unsupported role rejected: START");
  await expectStatus("6/7 unsupported role", await request({ role: "SUBTITLE" }), 400);

  console.log("7/7 multi-range rejected: START");
  await expectStatus(
    "7/7 multi-range",
    await request({}, { range: "bytes=0-5,10-15" }),
    416,
  );

  console.log(JSON.stringify({
    status: "PASS",
    target: "staging",
    fixture: "synthetic-only",
    bridgeTitleId,
    loopTitleId,
    posterBytes: posterBytes.byteLength,
    checks: [
      "valid_hmac",
      "oci_poster_stream",
      "oci_byte_range",
      "invalid_hmac_denied",
      "wrong_title_denied",
      "territory_mismatch_denied",
      "unsupported_role_rejected",
      "multi_range_rejected",
    ],
  }));
} catch (error) {
  console.error("LOOP_MEDIA_E2E_FAILED", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
