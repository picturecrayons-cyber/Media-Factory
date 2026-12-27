import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { verifyLoopMediaSignature } from "./loop-media-auth.ts";

// Trailer gate (Abijith, 2026-12-20): no subscription, no trailer.
// Loop verifies the active plan, then signs `featured-trailer:<slug>`.
test("loop-signed featured-trailer request verifies for the exact slug", () => {
  const secret = "testing-only-secret";
  const timestamp = "1795910400";
  const body = "featured-trailer:malayalakkara-residency";
  const signature = createHmac("sha256", secret)
    .update(timestamp + "." + body)
    .digest("hex");
  assert.equal(
    verifyLoopMediaSignature(body, timestamp, signature, secret, 1795910400000),
    true,
  );
  assert.equal(
    verifyLoopMediaSignature(
      "featured-trailer:pranayam-1947",
      timestamp,
      signature,
      secret,
      1795910400000,
    ),
    false,
  );
});

test("featured-trailer endpoint refuses unsigned/public requests", () => {
  const route = readFileSync(
    new URL("../../routes/api/public/featured-trailer.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /verifyLoopMediaSignature/);
  assert.match(route, /SUBSCRIPTION_REQUIRED/);
  assert.match(route, /private, no-store/);
  assert.doesNotMatch(route, /Access-Control-Allow-Origin/);
  assert.doesNotMatch(route, /public, max-age/);
});

test("bridge homepage sends buyers to the buyer dashboard, never Loop", () => {
  const home = readFileSync(
    new URL("../../routes/index.tsx", import.meta.url),
    "utf8",
  );
  // Buyers arriving on Bridge go to the buyer dashboard (2026-12-27):
  // no Watch-on-Loop button, no Loop title link, no trailer/plans gate.
  assert.match(home, /Open in buyer dashboard/);
  assert.match(home, /href="\/buyer"/);
  assert.doesNotMatch(home, /Watch on Crayons Loop|crayonsloop\.in\/title\//);
  assert.doesNotMatch(home, /Watch trailer with plan|crayonsloop\.in\/plans/);
  assert.doesNotMatch(home, /featured-trailer\?slug=/);
});

test("featured-trailer maps screener-stored trailer uploads, never private screeners", () => {
  const route = readFileSync(
    new URL("../../routes/api/public/featured-trailer.ts", import.meta.url),
    "utf8",
  );
  // Trailer uploads are stored as screener assets; kind like '%trailer%'
  // alone 404'd Pranayam 1947's loaded trailer.
  assert.match(route, /lower\(a\.kind\) in \('trailer', 'screener'\)/);
  assert.match(route, /isPublicTrailerAsset/);
  assert.doesNotMatch(route, /lower\(a\.kind\) like/);
});

test("featured-trailer direct OCI delivery, proxy fallback, reason logs", () => {
  const route = readFileSync(
    new URL("../../routes/api/public/featured-trailer.ts", import.meta.url),
    "utf8",
  );
  // Direct PAR redirect only when Loop explicitly asks; plan signature
  // and public-trailer asset gates run before it either way.
  assert.match(route, /wantsParRedirect\(\s*"TRAILER"/);
  assert.match(route, /signDownload/);
  assert.match(route, /expiresIn: 15 \* 60/);
  assert.match(route, /status: 302/);
  assert.ok(
    route.indexOf("verifyLoopMediaSignature") <
      route.indexOf("wantsParRedirect"),
  );
  assert.ok(
    route.indexOf("rows.find") < route.indexOf("await signDownload"),
  );
  // Failure is never silent again: reason-only logs, no object key.
  assert.match(route, /no_public_trailer_asset/);
  assert.match(route, /featured trailer upstream failed/);
  assert.doesNotMatch(route, /console\.(warn|info|error)\([^)]*s3_key/);
});
