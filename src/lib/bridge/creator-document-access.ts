import { canReadLegalReviewData, canReadTitle, type Actor } from "./rbac.ts";
import type { AccountType, TitleStatus } from "./types.ts";

export type CreatorDocumentTitleScope = {
  ownerUserId: string;
  ownerAccountType: AccountType;
  ownerOrganizationId: string | null;
  status: TitleStatus;
};

export type CreatorDocumentOwnerScope = {
  ownerUserId: string;
  ownerAccountType: "independent_creator" | "studio";
  ownerOrganizationId: string | null;
};

/** Fail-closed authorization for private title-linked legal evidence. */
export function canReadCreatorDocument(
  actor: Actor,
  title: CreatorDocumentTitleScope,
  document: CreatorDocumentOwnerScope,
): boolean {
  if (!canReadTitle(actor, title)) return false;

  if (actor.internalRole) {
    return canReadLegalReviewData(actor);
  }

  const isDocumentOwner = document.ownerUserId === actor.userId &&
    document.ownerUserId === title.ownerUserId;
  const isSameStudio = actor.accountType === "studio" &&
    Boolean(actor.organizationId) &&
    document.ownerAccountType === "studio" &&
    title.ownerAccountType === "studio" &&
    document.ownerOrganizationId === actor.organizationId &&
    title.ownerOrganizationId === actor.organizationId;

  return isDocumentOwner || isSameStudio;
}
