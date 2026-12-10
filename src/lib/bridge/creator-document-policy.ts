const SUPPORTED_MIME_TYPES = new Set(["application/pdf"]);

export function isSupportedCreatorDocumentMimeType(value: string) {
  return SUPPORTED_MIME_TYPES.has(value);
}

export function sameOwner(
  actor: { userId: string; accountType: string; organizationId?: string | null },
  doc: { owner_user_id: string; owner_account_type: string; owner_organization_id: string | null },
) {
  if (doc.owner_account_type === "independent_creator") {
    return actor.accountType === "independent_creator" && actor.userId === doc.owner_user_id;
  }
  return actor.accountType === "studio" &&
    Boolean(actor.organizationId) &&
    actor.organizationId === doc.owner_organization_id;
}


/** Linked title evidence is private legal material, not ordinary title metadata. */
export function canReadLinkedTitleEvidence(actor: {
  emailVerified: boolean;
  internalRole: string | null;
}): boolean {
  return actor.emailVerified &&
    (actor.internalRole === "admin" || actor.internalRole === "super_admin" || actor.internalRole === "legal_reviewer");
}

/** Owners may download only their own uploads; internal access is reviewer-only. */
export function canDownloadCreatorDocument(
  actor: {
    emailVerified: boolean;
    userId: string;
    accountType: string;
    organizationId?: string | null;
    internalRole: string | null;
  },
  doc: {
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
  },
): boolean {
  if (!actor.emailVerified) return false;
  if (actor.internalRole) return false;
  return sameOwner(actor, doc);
}
