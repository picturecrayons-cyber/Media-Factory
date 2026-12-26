import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

const shelfSchema = z.object({
  id: z.string().trim().min(1).max(48).regex(/^[a-z0-9-]+$/),
  label: z.string().trim().min(1).max(64),
  kind: z.enum(["recent", "genre", "language", "title_ids"]),
  value: z.string().trim().max(64).optional(),
  titleIds: z.array(z.string().trim().min(1).max(160)).max(30).optional(),
  limit: z.number().int().min(1).max(30).default(20),
});
const editorialSchema = z.object({
  version: z.literal(1).default(1),
  hero: z.array(z.string().trim().min(1).max(160)).max(5).default([]),
  shelves: z.array(shelfSchema).max(20).default([]),
}).superRefine((value, ctx) => {
  const ids = value.shelves.map((s) => s.id);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Shelf IDs must be unique." });
  for (const shelf of value.shelves) {
    if (shelf.kind === "title_ids" && !shelf.titleIds?.length) {
      ctx.addIssue({ code: "custom", message: `Shelf ${shelf.id} requires at least one title ID.` });
    }
    if ((shelf.kind === "genre" || shelf.kind === "language") && !shelf.value) {
      ctx.addIssue({ code: "custom", message: `Shelf ${shelf.id} requires a filter value.` });
    }
  }
});

export type LoopHomeEditorialConfig = z.infer<typeof editorialSchema>;
const EMPTY: LoopHomeEditorialConfig = { version: 1, hero: [], shelves: [] };

async function currentPublicSlugs(): Promise<Set<string>> {
  const sql = await getSql();
  const rows = await sql<{ slug: string }>`select slug from public_loop_catalog() where slug is not null`;
  return new Set(rows.map((row) => String(row.slug)));
}

/** Public-safe config is intersected with Bridge's current public catalogue on every read. */
export async function loadPublicLoopHomeEditorial(): Promise<LoopHomeEditorialConfig> {
  const sql = await getSql();
  const rows = await sql<{ config: unknown }>`
    select config from bridge_loop_home_editorial where config_key = 'home' limit 1
  `;
  const parsed = editorialSchema.safeParse(rows[0]?.config ?? EMPTY);
  if (!parsed.success) return EMPTY;
  const allowed = await currentPublicSlugs();
  return {
    version: 1,
    hero: parsed.data.hero.filter((slug) => allowed.has(slug)),
    shelves: parsed.data.shelves.map((shelf) => ({
      ...shelf,
      ...(shelf.kind === "title_ids"
        ? { titleIds: (shelf.titleIds ?? []).filter((slug) => allowed.has(slug)) }
        : {}),
    })).filter((shelf) => shelf.kind !== "title_ids" || Boolean(shelf.titleIds?.length)),
  };
}

export const getLoopHomeEditorial = createServerFn({ method: "GET" })
  .handler(async () => loadPublicLoopHomeEditorial());

export const updateLoopHomeEditorial = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(editorialSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "admin" && actor.internalRole !== "super_admin") {
      throw new Error("Admin access required to curate Loop Home.");
    }
    const allowed = await currentPublicSlugs();
    const requested = [
      ...data.hero,
      ...data.shelves.flatMap((shelf) => shelf.kind === "title_ids" ? shelf.titleIds ?? [] : []),
    ];
    const invalid = [...new Set(requested.filter((slug) => !allowed.has(slug)))];
    if (invalid.length) throw new Error("One or more selected titles are not currently authorised for the public Loop catalogue.");

    const sql = await getSql();
    const rows = await sql<{ config: unknown }>`
      insert into bridge_loop_home_editorial (config_key, config, updated_by, updated_at)
      values ('home', ${JSON.stringify(data)}::jsonb, ${context.userId}::uuid, now())
      on conflict (config_key) do update set
        config = excluded.config, updated_by = excluded.updated_by, updated_at = now()
      returning config
    `;
    await writeAudit({
      actorUserId: context.userId,
      action: "loop.home_editorial_updated",
      entityType: "bridge_loop_home_editorial",
      entityId: "home",
      metadata: { heroCount: data.hero.length, shelfCount: data.shelves.length },
    });
    return editorialSchema.parse(rows[0]?.config ?? data);
  });
