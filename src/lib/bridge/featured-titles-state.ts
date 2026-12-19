import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";
import {
  FEATURED_TITLES,
  UNKNOWN_FEATURED_STATE,
  type FeaturedTitleState,
} from "./featured-titles";

type FeaturedStateRow = {
  title_id: string;
  rights_valid: boolean;
  legal_approved: boolean;
  qc_passed: boolean;
};

/**
 * Public-safe gate state for homepage featured titles. Returns booleans only —
 * no owner, agreement, commercial, or media data ever leaves the server.
 * Fails honest: any database problem yields "enquiries open", never "cleared".
 */
export const getFeaturedTitleStates = createServerFn({ method: "GET" }).handler(
  async (): Promise<Record<string, FeaturedTitleState>> => {
    const fallback: Record<string, FeaturedTitleState> = Object.fromEntries(
      FEATURED_TITLES.map((t) => [t.titleId, UNKNOWN_FEATURED_STATE]),
    );
    try {
      const sql = await getSql();
      const ids = FEATURED_TITLES.map((t) => t.titleId);
      const rows = await sql<FeaturedStateRow>`
        select
          t.id as title_id,
          exists(
            select 1 from bridge_rights_grants g
            where g.title_id = t.id and g.status = 'VALID'
              and (g.window_start is null or g.window_start <= now())
              and (g.window_end is null or g.window_end > now())
          ) as rights_valid,
          exists(
            select 1 from bridge_legal_cases l
            where l.title_id = t.id and l.status = 'APPROVED'
          ) as legal_approved,
          coalesce((
            select q.status = 'PASSED'
              and q.reviewer_findings->0->>'masterKey' = bt.master_key
              and q.reviewer_findings->0->>'posterKey' = bt.poster_key
            from bridge_qc_cases q
            where q.title_id = t.id
            order by q.created_at desc
            limit 1
          ), false) as qc_passed
        from unnest(${ids}::text[]) as t(id)
        left join bridge_titles bt on bt.id = t.id
      `;
      const states = { ...fallback };
      for (const row of rows) {
        states[row.title_id] = {
          rightsValid: Boolean(row.rights_valid),
          legalApproved: Boolean(row.legal_approved),
          qcPassed: Boolean(row.qc_passed),
        };
      }
      return states;
    } catch {
      return fallback;
    }
  },
);
