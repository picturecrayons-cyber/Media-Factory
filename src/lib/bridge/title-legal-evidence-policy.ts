import type { Actor } from "./rbac.ts";
import { canOperateOnTitle, canReadTitle } from "./rbac.ts";

type TitleScope = {
  ownerUserId: string;
  ownerAccountType?: "independent_creator" | "studio" | "buyer" | "investor";
  ownerOrganizationId?: string | null;
  status: "DRAFT" | "UPLOADING" | "PREPARING" | "QC_REVIEW" | "RIGHTS_REVIEW" | "LICENSING_READY" | "LIVE_FOR_BUYERS" | "IN_NEGOTIATION" | "LICENSED" | "DELIVERED";
};

export function canManageTitleLegalEvidence(actor: Actor, title: TitleScope): boolean {
  if (!actor.emailVerified) return false;
  if (actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin") return true;
  return !actor.internalRole && canOperateOnTitle(actor, title, "title.update_own", null);
}

export function canReadTitleLegalEvidence(actor: Actor, title: TitleScope): boolean {
  if (!actor.emailVerified) return false;
  if (actor.internalRole) return actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin";
  if (actor.accountType !== "independent_creator" && actor.accountType !== "studio") return false;
  return canReadTitle(actor, title);
}

export function canReviewTitleLegalEvidence(actor: Actor): boolean {
  return actor.emailVerified &&
    (actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin");
}
