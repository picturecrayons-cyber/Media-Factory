import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { z } from "zod";

type Actor = {
  userId: string;
  organizationId: string | null;
  accountType: "independent_creator" | "studio";
  internalRole: null;
  emailVerified: boolean;
};

async function harness(actor: Actor) {
  const db = new PGlite();
  await db.exec(`
    create table bridge_organizations (id uuid primary key, status text not null);
    create table bridge_organization_memberships (
      organization_id uuid not null,
      user_id text not null,
      status text not null
    );
    create table bridge_titles (
      id text primary key,
      name text not null,
      owner_user_id text,
      owner_account_type text,
      owner_organization_id uuid,
      submission_type text,
      record_classification text
    );
    create table bridge_story_concept_submissions (
      id text primary key,
      title_id text not null references bridge_titles(id),
      logline text,
      synopsis text,
      treatment_url text,
      screenplay_url text,
      genre text[],
      estimated_budget_range text,
      target_platforms text[],
      curation_status text,
      admin_notes text,
      introduced_to_buyers_at timestamptz,
      created_at timestamptz,
      updated_at timestamptz
    );
  `);

  const statements: { text: string; values: unknown[] }[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = strings[0];
    values.forEach((_, index) => { text += `$${index + 1}${strings[index + 1]}`; });
    statements.push({ text, values });
    return (await db.query(text, values)).rows;
  }) as ((strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>) & {
    query?: (text: string, values?: unknown[]) => Promise<unknown[]>;
  };
  sql.query = async (text, values = []) => {
    statements.push({ text, values });
    return (await db.query(text, values)).rows;
  };

  const builder = () => {
    const result = {
      middleware: () => result,
      validator: () => result,
      handler: (handler: unknown) => handler,
    };
    return result;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: builder },
    zod: { z },
    "node:crypto": { randomBytes: () => Buffer.alloc(16) },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./session": { requireVerifiedActor: async () => actor },
    "./rbac": {
      assertPermission: () => {},
      canReadOwnerWorkspace: (value: Actor) => value.emailVerified && !value.internalRole &&
        ["independent_creator", "studio"].includes(value.accountType),
    },
    "./audit": { writeAudit: async () => {} },
    "./guards": { assertNotDevUser: () => {} },
    "./story-concept": { STORY_CONCEPT_ENABLED: true, CURATION_TRANSITIONS: {} },
  };
  const source = readFileSync(new URL("./story-concept-api.ts", import.meta.url), "utf8");
  const output = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText;
  const exports: Record<string, (args: unknown) => Promise<unknown>> = {};
  runInNewContext(output, {
    exports,
    require: (name: string) => {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
  });

  return {
    db,
    statements,
    list: exports.listMyStoryConcepts,
    async add(
      id: string,
      titleId: string,
      titleName: string,
      ownerUserId: string,
      ownerAccountType: string,
      organizationId: string | null,
      classification: string | null,
    ) {
      await db.query(
        `insert into bridge_titles
          (id, name, owner_user_id, owner_account_type, owner_organization_id, submission_type, record_classification)
         values ($1, $2, $3, $4, $5, 'story_concept', $6)`,
        [titleId, titleName, ownerUserId, ownerAccountType, organizationId, classification],
      );
      await db.query(
        `insert into bridge_story_concept_submissions
          (id, title_id, logline, synopsis, genre, target_platforms, curation_status, admin_notes, created_at, updated_at)
         values ($1, $2, 'A test logline', 'A test synopsis', '{}', '{}', 'PENDING', 'PRIVATE ADMIN NOTE', now(), now())`,
        [id, titleId],
      );
    },
  };
}

const studioOrg = "11111111-1111-4111-8111-111111111111";
const otherOrg = "22222222-2222-4222-8222-222222222222";

test("Studio story concepts return only PRODUCTION records in the active organization", async () => {
  const actor: Actor = {
    userId: "studio-member",
    organizationId: studioOrg,
    accountType: "studio",
    internalRole: null,
    emailVerified: true,
  };
  const h = await harness(actor);
  try {
    await h.db.query("insert into bridge_organizations (id, status) values ($1, 'active'), ($2, 'active')", [studioOrg, otherOrg]);
    await h.db.query("insert into bridge_organization_memberships (organization_id, user_id, status) values ($1, $2, 'active')", [studioOrg, actor.userId]);
    await h.add("c-prod", "t-prod", "Studio Production", "studio-owner", "studio", studioOrg, "PRODUCTION");
    await h.add("c-test", "t-test", "Studio Test", "studio-owner", "studio", studioOrg, "TEST");
    await h.add("c-legacy", "t-legacy", "Studio Legacy", "studio-owner", "studio", studioOrg, "LEGACY");
    await h.add("c-unclassified", "t-unclassified", "Studio Unclassified", "studio-owner", "studio", studioOrg, "UNCLASSIFIED");
    await h.add("c-null", "t-null", "Studio Null", "studio-owner", "studio", studioOrg, null);
    await h.add("c-other-org", "t-other-org", "Other Organization", "other-owner", "studio", otherOrg, "PRODUCTION");
    await h.add("c-personal", "t-personal", "Personal Creator Record", actor.userId, "independent_creator", null, "PRODUCTION");

    const result = await h.list({ context: { userId: actor.userId } }) as {
      concepts: { id: string; titleName: string; admin_notes: string | null }[];
    };
    assert.deepEqual(result.concepts.map((item) => item.id), ["c-prod"]);
    assert.equal(result.concepts[0].titleName, "Studio Production");
    assert.equal(result.concepts[0].admin_notes, null);
    const query = h.statements.at(-1);
    assert.ok(query);
    assert.match(query.text, /record_classification = 'PRODUCTION'/);
    assert.match(query.text, /m\.status = 'active'/);
    assert.match(query.text, /o\.status = 'active'/);
  } finally {
    await h.db.close();
  }
});

test("Creator story concepts return only the authenticated Creator's PRODUCTION records", async () => {
  const actor: Actor = {
    userId: "creator-a",
    organizationId: null,
    accountType: "independent_creator",
    internalRole: null,
    emailVerified: true,
  };
  const h = await harness(actor);
  try {
    await h.add("c-own-prod", "t-own-prod", "Own Production", actor.userId, "independent_creator", null, "PRODUCTION");
    await h.add("c-own-test", "t-own-test", "Own Test", actor.userId, "independent_creator", null, "TEST");
    await h.add("c-own-legacy", "t-own-legacy", "Own Legacy", actor.userId, "independent_creator", null, "LEGACY");
    await h.add("c-other-prod", "t-other-prod", "Other Production", "creator-b", "independent_creator", null, "PRODUCTION");

    const result = await h.list({ context: { userId: actor.userId } }) as { concepts: { id: string }[] };
    assert.deepEqual(result.concepts.map((item) => item.id), ["c-own-prod"]);
  } finally {
    await h.db.close();
  }
});
