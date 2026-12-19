import { createServerFn } from "@tanstack/react-start";
import { optionalAuthMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { loadActor } from "./session";
import { buildFormPrefill, type PrefillOrganization } from "./form-prefill";

// Signed-in form prefill: returns ONLY the caller's own known details
// (name / email / organisation / phone) so public-but-also-signed-in forms
// like /contact never ask a logged-in user to re-type them. Guests get
// { prefill: null } and see empty fields. Identity comes from the verified
// bearer token via optionalAuthMiddleware — never from client input — and
// the organisation row is keyed by the caller's own bridge user id, so no
// other user's data can be returned.
export const getOwnFormPrefill = createServerFn({ method: "GET" })
  .middleware([optionalAuthMiddleware])
  .handler(async ({ context }) => {
    if (!context.userId) return { prefill: null };

    const actor = await loadActor(context.userId).catch(() => null);
    if (!actor) {
      // Signed in but onboarding/profile not created yet: prefill what the
      // verified auth account itself knows (email + signup name).
      const metadata = context.userMetadata ?? {};
      const name =
        (typeof metadata.name === "string" && metadata.name) ||
        (typeof metadata.full_name === "string" && metadata.full_name) ||
        null;
      return {
        prefill: buildFormPrefill({ displayName: name, email: context.userEmail }),
      };
    }

    let organization: PrefillOrganization | null = null;
    try {
      const sql = await getSql();
      const rows = await sql<{
        banner_name: string | null;
        legal_name: string | null;
        phone: string | null;
      }>`
        select banner_name, legal_name, phone
        from bridge_organization_profiles
        where user_id = ${actor.userId}
        limit 1
      `;
      if (rows[0]) {
        organization = {
          bannerName: rows[0].banner_name,
          legalName: rows[0].legal_name,
          phone: rows[0].phone,
        };
      }
    } catch {
      // Organisation profile table not applied yet / unavailable: prefill
      // still works from the account profile alone (phone just stays blank).
      organization = null;
    }

    return { prefill: buildFormPrefill(actor, organization) };
  });
