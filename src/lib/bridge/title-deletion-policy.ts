export const PERMANENT_TITLE_DELETION_DISABLED_MESSAGE =
  "Permanent title deletion is prohibited. Use the audited, reversible archive and Super Admin restore workflow.";

export function rejectPermanentTitleDeletion(): never {
  throw new Error(PERMANENT_TITLE_DELETION_DISABLED_MESSAGE);
}
