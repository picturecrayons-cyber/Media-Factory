import { createMiddleware } from "@tanstack/react-start";

/**
 * Server function auth middleware.
 * Verifies the caller's Supabase bearer token and supplies the verified
 * userId, userEmail, and verified assurance level to the server function context.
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
    return next({ context: { userId: user.id, userEmail: user.email, emailConfirmedAt: user.email_confirmed_at, aal: user.aal } });
  });
