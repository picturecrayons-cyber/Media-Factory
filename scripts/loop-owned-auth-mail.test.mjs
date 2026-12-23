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
  assert.match(source, /if \(opts\.category && LOOP_OWNED_AUTH_CATEGORIES\.has/);
});

test("Bridge password login and Bridge transactional mail remain separate", () => {
  const auth = read("../src/lib/auth/client.ts");
  const mail = read("../src/lib/bridge/mail.server.ts");
  assert.match(auth, /signInWithPassword/);
  assert.match(auth, /resetPasswordForEmail/);
  assert.doesNotMatch(auth, /signInWithOtp|resend\s*\(/);
  assert.match(mail, /category: "welcome"/);
  assert.match(mail, /category: "security_sign_in"/);
  assert.match(mail, /category: "admin_update"/);
  assert.match(mail, /category: "distribution_authorized"/);
});
