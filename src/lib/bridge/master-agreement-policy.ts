export function assertIndependentAgreementReviewer(
  agreement: { created_by: string },
  actor: { userId: string },
) {
  if (agreement.created_by === actor.userId) {
    throw new Error("The agreement author cannot perform its independent Legal review");
  }
}
