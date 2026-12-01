/**
 * Per-request Cloudflare Hyperdrive state.
 * The exact Request object is the isolation key; no client is stored globally.
 */
export type BridgeCloudflareMailConfig = {
  apiToken?: string;
  mailboxResourceId?: string;
  displayName?: string;
};

export type BridgeCloudflareRequestState = {
  connectionString: string;
  hostingerMail?: BridgeCloudflareMailConfig;
  sqlPromise?: Promise<unknown>;
  cleanup?: () => Promise<void>;
};

const requests = new WeakMap<Request, BridgeCloudflareRequestState>();

export async function withBridgeCloudflareRequest<T>(
  request: Request,
  connectionString: string,
  run: () => Promise<T>,
  hostingerMail?: BridgeCloudflareMailConfig,
): Promise<T> {
  const state: BridgeCloudflareRequestState = {
    connectionString,
    ...(hostingerMail ? { hostingerMail } : {}),
  };
  requests.set(request, state);
  try {
    return await run();
  } finally {
    try {
      await state.sqlPromise?.catch(() => undefined);
      await state.cleanup?.();
    } finally {
      requests.delete(request);
    }
  }
}

export function getBridgeCloudflareRequestState(request: Request): BridgeCloudflareRequestState {
  const state = requests.get(request);
  if (!state) {
    throw new Error("Cloudflare Bridge database access requires an active request-scoped Hyperdrive context.");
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
    }).catch((error) => {
      state.sqlPromise = undefined;
      throw error;
    });
  }
  return (await state.sqlPromise) as T;
}
