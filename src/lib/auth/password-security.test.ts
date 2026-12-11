import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPasswordNotBreached,
  CompromisedPasswordError,
  PasswordSecurityCheckUnavailableError,
} from "./password-security.ts";

const PASSWORD_HASH_SUFFIX = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";

test("password lookup sends only the five-character SHA-1 prefix and uses response padding", async () => {
  let requestedUrl = "";
  let requestHeaders: HeadersInit | undefined;

  await assertPasswordNotBreached("password", {
    fetcher: async (input, init) => {
      requestedUrl = String(input);
      requestHeaders = init?.headers;
      return new Response(`00000000000000000000000000000000000:0\n${PASSWORD_HASH_SUFFIX}:0\n`, {
        status: 200,
      });
    },
  });

  assert.equal(requestedUrl, "https://api.pwnedpasswords.com/range/5BAA6");
  assert.equal(new Headers(requestHeaders).get("Add-Padding"), "true");
  const parsedUrl = new URL(requestedUrl);
  assert.equal(parsedUrl.pathname, "/range/5BAA6");
  assert.equal(parsedUrl.search, "");
  assert.equal(parsedUrl.hash, "");
  assert.equal(requestedUrl.includes(PASSWORD_HASH_SUFFIX), false);
});

test("a password present in the breach corpus is rejected", async () => {
  await assert.rejects(
    () => assertPasswordNotBreached("password", {
      fetcher: async () => new Response(`${PASSWORD_HASH_SUFFIX}:42\n`, { status: 200 }),
    }),
    (error: unknown) =>
      error instanceof CompromisedPasswordError &&
      error.occurrences === 42,
  );
});

test("a safe password is accepted when its hash suffix is absent", async () => {
  await assert.doesNotReject(() =>
    assertPasswordNotBreached("password", {
      fetcher: async () => new Response("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:7\n", { status: 200 }),
    }),
  );
});

test("lookup failures fail closed rather than silently accepting the password", async () => {
  await assert.rejects(
    () => assertPasswordNotBreached("password", {
      fetcher: async () => new Response("unavailable", { status: 503 }),
    }),
    PasswordSecurityCheckUnavailableError,
  );

  await assert.rejects(
    () => assertPasswordNotBreached("password", {
      fetcher: async () => { throw new Error("network unavailable"); },
    }),
    PasswordSecurityCheckUnavailableError,
  );
});
