/** Pure authorization predicate shared by ownership-claim server endpoints and role tests. */
export function assertLegalOwnershipReviewer(actor: { emailVerified: boolean; internalRole: string | null }): void {
  if (!actor.emailVerified || actor.internalRole !== "legal_reviewer") {
    throw new Error("Legal Reviewer access required");
  }
}
