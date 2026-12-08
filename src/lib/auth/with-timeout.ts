export class RequestTimeoutError extends Error {
  readonly code = "REQUEST_TIMEOUT";

  constructor(message: string) {
    super(message);
    this.name = "RequestTimeoutError";
  }
}

/**
 * Bounds how long the caller waits without cancelling, signing out, or
 * otherwise mutating the underlying authentication request.
 */
export async function withTimeout<T>(
  request: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RequestTimeoutError(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
