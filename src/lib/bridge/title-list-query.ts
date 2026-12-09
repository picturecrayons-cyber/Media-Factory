import type { Sql } from "@/lib/db";
import { TITLE_PAGE_SIZE, type TitleCursor } from "./title-pagination.ts";

export async function listOwnedTitleRows<
  T extends { id: string; created_at: string | Date; created_at_cursor?: string },
>(
  sql: Sql,
  userId: string,
  accountType: "independent_creator" | "studio",
  organizationId: string | null | undefined,
  cursor: TitleCursor | null,
): Promise<T[]> {
  const orgId = organizationId || null;
  const cursorAt = cursor?.createdAt ?? null;
  const cursorId = cursor?.id ?? null;
  const columns = await sql<{ exists: boolean }>`
    select exists (
      select 1 from information_schema.columns
      where table_schema = 'public'
        and table_name = 'bridge_titles'
        and column_name = 'merged_into_title_id'
    ) as exists
  `;
  const mergeColumnAvailable = Boolean(columns[0]?.exists);
  if (accountType === "studio") {
    return mergeColumnAvailable
      ? sql<T>`
          select *, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_cursor
          from bridge_titles
          where owner_account_type = 'studio'
            and (
              (owner_user_id = ${userId} and owner_organization_id is null)
              or (
                ${orgId}::text is not null
                and owner_organization_id = ${orgId}
                and exists (
                  select 1 from bridge_organization_memberships m
                  where m.organization_id = ${orgId}
                    and m.user_id = ${userId}
                    and m.status = 'active'
                )
              )
            )
            and merged_into_title_id is null
            and (${cursorAt}::timestamptz is null or (created_at, id) < (${cursorAt}::timestamptz, ${cursorId}::text))
          order by created_at desc, id desc limit ${TITLE_PAGE_SIZE + 1}
        `
      : sql<T>`
          select *, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_cursor
          from bridge_titles
          where owner_account_type = 'studio'
            and (
              owner_user_id = ${userId}
              or (
                ${orgId}::text is not null
                and owner_organization_id = ${orgId}
                and exists (
                  select 1 from bridge_organization_memberships m
                  where m.organization_id = ${orgId}
                    and m.user_id = ${userId}
                    and m.status = 'active'
                )
              )
            )
            and (${cursorAt}::timestamptz is null or (created_at, id) < (${cursorAt}::timestamptz, ${cursorId}::text))
          order by created_at desc, id desc limit ${TITLE_PAGE_SIZE + 1}
        `;
  }
  return mergeColumnAvailable
    ? sql<T>`
        select *, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_cursor
        from bridge_titles
        where owner_user_id = ${userId}
          and owner_account_type = 'independent_creator'
          and merged_into_title_id is null
          and (${cursorAt}::timestamptz is null or (created_at, id) < (${cursorAt}::timestamptz, ${cursorId}::text))
        order by created_at desc, id desc limit ${TITLE_PAGE_SIZE + 1}
      `
    : sql<T>`
        select *, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_cursor
        from bridge_titles
        where owner_user_id = ${userId}
          and owner_account_type = 'independent_creator'
          and (${cursorAt}::timestamptz is null or (created_at, id) < (${cursorAt}::timestamptz, ${cursorId}::text))
        order by created_at desc, id desc limit ${TITLE_PAGE_SIZE + 1}
      `;
}
