/**
 * Per-request Cloudflare Hyperdrive state.
 *
 * The WeakMap key is the exact Request handled by TanStack Start. Nothing is
 * stored on globalThis and concurrent requests cannot share a SQL client.
 */
export type BridgeCloudflareRequestState = {
  connectionString: string;
  sqlPromise?: Promise<unknown>;
  cleanup?: () => Promise<void>;
};

const requests = new WeakMap<Request, BridgeCloudflareRequestState>();

export async function withBridgeCloudflareRequest<T>(
  request: Request,
  connectionString: string,
  run: () => Promise<T>,
): Promise<T> {
  const state: BridgeCloudflareRequestState = { connectionString };
  requests.set(request, state);
  try {
    return await run();
  } finally {
    try {
      await state.cleanup?.();
    } finally {
      requests.delete(request);
    }
  }
}

export function getBridgeCloudflareRequestState(
  request: Request,
): BridgeCloudflareRequestState {
  const state = requests.get(request);
  if (!state) {
    throw new Error(
      "Cloudflare Bridge database access requires an active request-scoped Hyperdrive context.",
    );
  }
  return state;
}

export async function getOrCreateBridgeCloudflareSql<T>(
  request: Request,
  create: (connectionString: string) => Promise<{ sql: T; close: () => Promise<void> }>,
): Promise<T> {
  const state = getBridgeCloudflareRequestState(request);
  if (!state.sqlPromise) {
    state.sqlPromise = create(state.connectionString).then(({ sql, close }) => {
      state.cleanup = close;
      return sql;
    });
  }
  return (await state.sqlPromise) as T;
}
