import { createMiddleware } from "@tanstack/react-start";

/**
 * Server function auth middleware.
 * Verifies the caller's Supabase bearer token and supplies the verified
 * userId and userEmail to the server function context.
 */
export const authMiddleware = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    const { getBearerToken } = await import("./client");
    const bearerToken = await getBearerToken();
    return next({ sendContext: { bearerToken: bearerToken ?? undefined } });
  })
  .server(async ({ next, context }) => {
    const { assertSameSiteRequest } = await import("./isolation.server");
    const { requireUser } = await import("./verify.server");
    assertSameSiteRequest();
    const user = await requireUser(context.bearerToken);
    return next({ context: { userId: user.id, userEmail: user.email, emailConfirmedAt: user.email_confirmed_at } });
  });

/**
 * Optional-auth variant for public forms (e.g. /contact) that also serve
 * signed-in users: a valid bearer token supplies the verified identity so
 * the form can prefill/link the caller's own data; no token — or an
 * expired/invalid one — is treated as a guest instead of failing the
 * public form. Never use this to authorise anything: userId is null for
 * guests and every handler must still validate its input.
 */
export const optionalAuthMiddleware = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    const { getBearerToken } = await import("./client");
    const bearerToken = await getBearerToken();
    return next({ sendContext: { bearerToken: bearerToken ?? undefined } });
  })
  .server(async ({ next, context }) => {
    const { assertSameSiteRequest } = await import("./isolation.server");
    const { getSessionUser } = await import("./verify.server");
    assertSameSiteRequest();
    let user = null;
    try {
      user = await getSessionUser(context.bearerToken);
    } catch {
      // Expired/invalid session on a public form = guest, not an error.
      user = null;
    }
    return next({
      context: {
        userId: user?.id ?? null,
        userEmail: user?.email ?? null,
        emailConfirmedAt: user?.email_confirmed_at ?? null,
        userMetadata: user?.user_metadata ?? null,
      },
    });
  });
