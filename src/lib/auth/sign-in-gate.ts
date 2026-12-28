export type SignInGateState = "pending" | "signed_in" | "signed_out";

export type SignInGateInput = {
  isPending: boolean;
  hasUser: boolean;
};

export function resolveSignInGateState(
  input: SignInGateInput,
): SignInGateState {
  if (input.isPending) return "pending";
  return input.hasUser ? "signed_in" : "signed_out";
}


export function resolvePostLoginDestination(input: {
  next: string | null;
  sessionHome: string | null | undefined;
}): string {
  const next = input.next;
  // A root-path next value sends an authenticated user back to the public
  // homepage instead of the server-resolved role workspace. Treat it as absent.
  const safeNext = Boolean(
    next && next !== "/" && next.startsWith("/") && !next.startsWith("//") && !next.includes("://"),
  );
  if (safeNext) return next!;
  return input.sessionHome || "/onboarding";
}
