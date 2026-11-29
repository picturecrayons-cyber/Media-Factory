export const DASHBOARD_QUERY_TIMEOUT_MS = 15_000;

export function dashboardQueryKey(
  resource: "titles" | "story-concepts",
  userId: string,
  organizationId?: string | null,
) {
  return resource === "titles"
    ? ["bridge-titles", userId, organizationId ?? null] as const
    : ["my-story-concepts", userId, organizationId ?? null] as const;
}

/**
 * Bounds how long a dashboard section remains pending. The underlying
 * transport is not cancellable through TanStack Start's generated RPC wrapper;
 * this timeout therefore bounds UI waiting, not server execution.
 */
export async function withDashboardTimeout<T>(
  operation: () => Promise<T>,
  label: string,
  timeoutMs = DASHBOARD_QUERY_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${timeoutMs}ms. Retry when the service is available.`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
