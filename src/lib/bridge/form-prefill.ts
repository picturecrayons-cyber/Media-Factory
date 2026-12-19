// Known-user form prefill (pure logic; server loading lives in
// form-prefill-api.ts).
//
// Rule (Abijith, 2026-12-19): a signed-in user should never re-type what
// Bridge already knows — name, email, organisation, phone are prefilled
// from their own account/profile and stay editable. Guests see empty
// fields. Prefill is a convenience only: the server still validates every
// submitted field, and prefill data is only ever the caller's own.

export type FormPrefill = {
  contactName: string;
  email: string;
  companyName: string;
  phone: string;
  /** Contact-form "I am a" category derived from the account type. */
  category: "PRODUCER" | "STUDIO" | "BUYER" | "DISTRIBUTOR" | "OTHER" | null;
};

export type PrefillActor = {
  displayName?: string | null;
  email?: string | null;
  organizationName?: string | null;
  accountType?: string | null;
};

export type PrefillOrganization = {
  bannerName?: string | null;
  legalName?: string | null;
  phone?: string | null;
};

function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

export function categoryForAccountType(
  accountType: string | null | undefined,
): FormPrefill["category"] {
  switch (accountType) {
    case "studio":
      return "STUDIO";
    case "buyer":
      return "BUYER";
    case "independent_creator":
      return "PRODUCER";
    case "investor":
      return "OTHER";
    default:
      return null;
  }
}

/**
 * Build prefill from the signed-in actor plus their own organisation
 * profile (phone/banner live there, not on bridge_profiles). Returns null
 * when there is no signed-in identity at all (guest).
 */
export function buildFormPrefill(
  actor: PrefillActor | null | undefined,
  organization?: PrefillOrganization | null,
): FormPrefill | null {
  if (!actor) return null;
  const email = clean(actor.email);
  const contactName = clean(actor.displayName);
  if (!email && !contactName) return null;
  return {
    contactName,
    email,
    companyName:
      clean(actor.organizationName) ||
      clean(organization?.bannerName) ||
      clean(organization?.legalName),
    phone: clean(organization?.phone),
    category: categoryForAccountType(actor.accountType),
  };
}

export type PrefillableForm = {
  contactName: string;
  email: string;
  companyName: string;
  phone: string;
};

/**
 * Merge prefill into a form without clobbering anything the user already
 * typed: only still-empty fields are filled. Safe to call repeatedly
 * (instant client session first, richer server profile second).
 */
export function applyFormPrefill<T extends PrefillableForm>(
  current: T,
  prefill: FormPrefill | null | undefined,
): T {
  if (!prefill) return current;
  const next = { ...current };
  if (!next.contactName.trim() && prefill.contactName) next.contactName = prefill.contactName;
  if (!next.email.trim() && prefill.email) next.email = prefill.email;
  if (!next.companyName.trim() && prefill.companyName) next.companyName = prefill.companyName;
  if (!next.phone.trim() && prefill.phone) next.phone = prefill.phone;
  return next;
}

export function hasPrefillValues(prefill: FormPrefill | null | undefined): boolean {
  return Boolean(
    prefill && (prefill.contactName || prefill.email || prefill.companyName || prefill.phone),
  );
}
