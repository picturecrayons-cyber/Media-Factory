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
