export type WorkspaceQueryActor = {
  userId: string;
  accountType?: string;
  organizationId?: string | null;
};

export function workspaceTitlesQueryKey(actor: WorkspaceQueryActor) {
  return ["bridge-titles", actor.userId, actor.accountType ?? "creator", actor.organizationId ?? null] as const;
}

export function workspaceConceptsQueryKey(actor: WorkspaceQueryActor) {
  return ["my-story-concepts", actor.userId, actor.accountType, actor.organizationId ?? null] as const;
}

/**
 * Bound how long a dashboard section waits for its server function.
 * This does not cancel the server request; server-side auth and SQL timeouts
 * provide the corresponding execution bounds.
 */
export function withQueryTimeout<T>(
  request: Promise<T>,
  section: string,
  timeoutMs = 25_000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${section} request timed out after ${timeoutMs}ms. Retry when the connection is available.`));
    }, timeoutMs);

    request.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
