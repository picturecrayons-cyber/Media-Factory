import assert from "node:assert/strict";
import test from "node:test";
import { sendWithHostingerMailApi } from "./hostinger-mail-api.ts";

const options = {
  to: "preview-test@example.com",
  subject: "Cloudflare Preview mail test",
  text: "This is a test message.",
  html: "<p>This is a test message.</p>",
};

test("sends through the Hostinger HTTPS API with scoped Bearer credentials", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const fetchMock: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(null, { status: 204 });
  };

  const result = await sendWithHostingerMailApi(options, {
    apiToken: "preview-secret",
    mailboxResourceId: "AC-preview-mailbox",
    displayName: "Crayons Bridge Preview",
  }, fetchMock);

  assert.deepEqual(result, { ok: true });
  assert.equal(
    capturedUrl,
    "https://api.mail.hostinger.com/api/v1/mailboxes/AC-preview-mailbox/send",
  );
  assert.equal(capturedInit?.method, "POST");
  const headers = new Headers(capturedInit?.headers);
  assert.equal(headers.get("authorization"), "Bearer preview-secret");
  assert.equal(headers.get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    to: ["preview-test@example.com"],
    displayName: "Crayons Bridge Preview",
    subject: options.subject,
    text: options.text,
    html: options.html,
  });
});

test("fails closed when the API token or mailbox binding is missing", async () => {
  let called = false;
  const fetchMock: typeof fetch = async () => {
    called = true;
    return new Response(null, { status: 204 });
  };

  await assert.rejects(
    () => sendWithHostingerMailApi(options, {
      apiToken: "",
      mailboxResourceId: "AC-preview-mailbox",
    }, fetchMock),
    /not configured for Cloudflare Workers/,
  );
  assert.equal(called, false);
});

test("does not expose the API token when Hostinger rejects a request", async () => {
  const fetchMock: typeof fetch = async () => new Response("unauthorized", { status: 401 });
  await assert.rejects(
    () => sendWithHostingerMailApi(options, {
      apiToken: "do-not-leak-this-token",
      mailboxResourceId: "AC-preview-mailbox",
    }, fetchMock),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /HTTP 401/);
      assert.equal(error.message.includes("do-not-leak-this-token"), false);
      return true;
    },
  );
});

test("normalizes network failures without exposing request credentials", async () => {
  const fetchMock: typeof fetch = async () => {
    throw new Error("network failed with do-not-leak-this-token");
  };
  await assert.rejects(
    () => sendWithHostingerMailApi(options, {
      apiToken: "do-not-leak-this-token",
      mailboxResourceId: "AC-preview-mailbox",
    }, fetchMock),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, "Hostinger Mail API request failed or timed out.");
      assert.equal(error.message.includes("do-not-leak-this-token"), false);
      return true;
    },
  );
});
