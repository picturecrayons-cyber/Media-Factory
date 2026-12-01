import assert from "node:assert/strict";
import test from "node:test";
import {
  getBridgeCloudflareRequestState,
  getOrCreateBridgeCloudflareSql,
  withBridgeCloudflareRequest,
} from "./cloudflare-request-context.ts";

test("keeps SQL clients isolated by Request and closes them at request completion", async () => {
  const first = new Request("https://bridge-preview.example/one");
  const second = new Request("https://bridge-preview.example/two");
  const closed: string[] = [];

  const firstSql = await withBridgeCloudflareRequest(first, "postgresql://testing-one", async () =>
    getOrCreateBridgeCloudflareSql(first, async (connectionString) => ({
      sql: { connectionString },
      close: async () => { closed.push("first"); },
    })),
  );
  const secondSql = await withBridgeCloudflareRequest(second, "postgresql://testing-two", async () =>
    getOrCreateBridgeCloudflareSql(second, async (connectionString) => ({
      sql: { connectionString },
      close: async () => { closed.push("second"); },
    })),
  );

  assert.notEqual(firstSql, secondSql);
  assert.equal(firstSql.connectionString, "postgresql://testing-one");
  assert.equal(secondSql.connectionString, "postgresql://testing-two");
  assert.deepEqual(closed, ["first", "second"]);
  assert.throws(() => getBridgeCloudflareRequestState(first), /active request-scoped Hyperdrive context/);
});

test("reuses one SQL client within a request", async () => {
  const request = new Request("https://bridge-preview.example/reuse");
  let created = 0;
  await withBridgeCloudflareRequest(request, "postgresql://testing", async () => {
    const factory = async (connectionString: string) => {
      created += 1;
      return { sql: { connectionString }, close: async () => undefined };
    };
    const a = await getOrCreateBridgeCloudflareSql(request, factory);
    const b = await getOrCreateBridgeCloudflareSql(request, factory);
    assert.equal(a, b);
  });
  assert.equal(created, 1);
});

test("fails closed when a request has no registered Hyperdrive context", async () => {
  const request = new Request("https://bridge-preview.example/missing");
  await assert.rejects(
    () => getOrCreateBridgeCloudflareSql(request, async () => ({
      sql: {},
      close: async () => undefined,
    })),
    /active request-scoped Hyperdrive context/,
  );
});


test("closes an initialized SQL client when the request handler rejects", async () => {
  const request = new Request("https://bridge-preview.example/error");
  let closed = false;
  await assert.rejects(
    () => withBridgeCloudflareRequest(request, "postgresql://testing", async () => {
      await getOrCreateBridgeCloudflareSql(request, async () => ({
        sql: {},
        close: async () => { closed = true; },
      }));
      throw new Error("handler failed");
    }),
    /handler failed/,
  );
  assert.equal(closed, true);
  assert.throws(() => getBridgeCloudflareRequestState(request), /active request-scoped Hyperdrive context/);
});

test("waits for in-flight client creation before request cleanup", async () => {
  const request = new Request("https://bridge-preview.example/in-flight");
  let releaseCreate!: (value: { sql: object; close: () => Promise<void> }) => void;
  let closed = false;
  const createPromise = new Promise<{ sql: object; close: () => Promise<void> }>((resolve) => {
    releaseCreate = resolve;
  });

  const requestPromise = withBridgeCloudflareRequest(request, "postgresql://testing", async () => {
    const sqlPromise = getOrCreateBridgeCloudflareSql(request, async () => createPromise);
    queueMicrotask(() => releaseCreate({ sql: {}, close: async () => { closed = true; } }));
    await sqlPromise;
  });

  await requestPromise;
  assert.equal(closed, true);
  assert.throws(() => getBridgeCloudflareRequestState(request), /active request-scoped Hyperdrive context/);
});


test("keeps Hostinger Mail API credentials inside the active request context", async () => {
  const request = new Request("https://bridge-preview.example/mail");
  const mailConfig = {
    apiToken: "preview-only-token",
    mailboxResourceId: "AC-preview-mailbox",
    displayName: "Crayons Bridge Preview",
  };

  await withBridgeCloudflareRequest(request, "postgresql://testing", async () => {
    assert.deepEqual(getBridgeCloudflareRequestState(request).hostingerMail, mailConfig);
  }, mailConfig);

  assert.throws(() => getBridgeCloudflareRequestState(request), /active request-scoped Hyperdrive context/);
});
