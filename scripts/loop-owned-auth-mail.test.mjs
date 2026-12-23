import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Bridge SMTP suppresses all explicitly Loop-owned authentication mail", () => {
  const source = read("../src/lib/bridge/mail.server.ts");
  for (const category of ["loop_auth", "loop_login", "loop_otp", "loop_otp_resend", "loop_profile"]) {
    assert.match(source, new RegExp(category));
  }
  assert.match(source, /mail skipped \/ suppressed - Loop-owned/);
  assert.match(source, /return \{ ok: true, suppressed: true \}/);
  assert.match(source, /if \(opts\.category && LOOP_OWNED_AUTH_CATEGORIES\.has/);\n  assert.ok(source.indexOf("LOOP_OWNED_AUTH_CATEGORIES.has") < source.indexOf("const host = bridgeEnv.smtpHost()"), "Loop-owned mail must be suppressed before SMTP configuration is read");
});

test("Bridge password login and Bridge transactional mail remain separate", () => {
  const auth = read("../src/lib/auth/client.ts");
  const mail = read("../src/lib/bridge/mail.server.ts");
  assert.match(auth, /signInWithPassword/);
  assert.match(auth, /resetPasswordForEmail/);
  assert.match(mail, /category: "welcome"/);
  assert.match(mail, /category: "security_sign_in"/);
  assert.match(mail, /category: "admin_update"/);
  assert.match(mail, /category: "distribution_authorized"/);
});

test("legacy Bridge magic links are rejected with the Loop-only login message", () => {
  const callback = read("../src/routes/auth/callback.tsx");
  assert.match(callback, /if \(type === "magiclink"\)/);
  assert.match(callback, /This login link is no longer valid\. Please login from Loop again/);
  assert.ok(callback.indexOf('if (type === "magiclink")') < callback.indexOf("supabase.auth.verifyOtp"));
});
