import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import { ModuleKind, transpileModule } from "typescript";
import { z } from "zod";

const ORGANIZATION_A = "11111111-1111-4111-8111-111111111111";
const ORGANIZATION_B = "22222222-2222-4222-8222-222222222222";

async function createHarness(userId = "studio-user") {
  const db = new PGlite();
  await db.exec(`
    create table bridge_titles (
      id text primary key,
      name text not null,
      owner_user_id text,
      owner_account_type text not null,
      owner_organization_id uuid,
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
      curation_status text not null,
      admin_notes text,
      introduced_to_buyers_at timestamptz,
      created_at timestamptz not null,
      updated_at timestamptz not null
    );
  `);

  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    let query = strings[0];
    values.forEach((_, index) => {
      query += `$${index + 1}${strings[index + 1]}`;
    });
    return (await db.query(query, values)).rows;
  };

  const titles = [
    { id: "own-test", name: "Own TEST", owner: userId, type: "independent_creator", org: null, classification: "TEST" },
    { id: "own-film", name: "Own Film", owner: userId, type: "independent_creator", org: null, classification: "FILM" },
    { id: "own-null", name: "Own NULL", owner: userId, type: "independent_creator", org: null, classification: null },
    { id: "same-org-test", name: "Same Org TEST", owner: "colleague-a", type: "studio", org: ORGANIZATION_A, classification: "TEST" },
    { id: "same-org-film", name: "Same Org Film", owner: "colleague-a", type: "studio", org: ORGANIZATION_A, classification: "FILM" },
    { id: "other-org-film", name: "Other Org Film", owner: "colleague-b", type: "studio", org: ORGANIZATION_B, classification: "FILM" },
    { id: "other-user-film", name: "Other User Film", owner: "unrelated-user", type: "independent_creator", org: null, classification: "FILM" },
  ];

  for (const title of titles) {
    await db.query(
      `insert into bridge_titles (id, name, owner_user_id, owner_account_type, owner_organization_id, record_classification)
       values ($1, $2, $3, $4, $5, $6)`,
      [title.id, title.name, title.owner, title.type, title.org, title.classification],
    );
    await db.query(
      `insert into bridge_story_concept_submissions
       (id, title_id, logline, synopsis, genre, target_platforms, curation_status, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, now(), now())`,
      [`concept-${title.id}`, title.id, `Logline for ${title.name}`, "A sufficiently detailed synopsis.", [], [], "PENDING"],
    );
  }

  const builder = () => {
    const chain = {
      middleware: () => chain,
      validator: () => chain,
      handler: (fn: unknown) => fn,
    };
    return chain;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: builder },
    zod: { z },
    "node:crypto": { randomBytes: () => ({ toString: () => "unused" }) },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./session": {
      requireVerifiedActor: async (actorUserId: string) => ({
        userId: actorUserId,
        organizationId: actorUserId.includes("'") ? null : ORGANIZATION_A,
        accountType: "studio",
        internalRole: null,
        emailVerified: true,
      }),
    },
    "./rbac": { assertPermission: () => {} },
    "./audit": { writeAudit: async () => {} },
    "./guards": { assertNotDevUser: () => {} },
    "./story-concept": {
      STORY_CONCEPT_ENABLED: true,
      CURATION_TRANSITIONS: {},
    },
  };

  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  const source = readFileSync(new URL("./story-concept-api.ts", import.meta.url), "utf8");
  const compiled = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS },
  }).outputText;
  runInNewContext(compiled, {
    exports,
    Date,
    require: (name: string) => {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
  });

  return {
    list: async (actorUserId = userId) =>
      (await exports.listMyStoryConcepts({ context: { userId: actorUserId } })) as {
        concepts: { id: string; titleName: string }[];
      },
    close: () => db.close(),
  };
}

test("Studio story concept list excludes TEST records and preserves NULL and ownership rules", async () => {
  const harness = await createHarness();
  try {
    const result = await harness.list();
    assert.deepEqual(
      result.concepts.map((concept) => concept.titleName).sort(),
      ["Own Film", "Own NULL", "Same Org Film"],
    );
    assert.equal(result.concepts.some((concept) => concept.titleName.includes("TEST")), false);
    assert.equal(result.concepts.some((concept) => concept.titleName === "Other Org Film"), false);
    assert.equal(result.concepts.some((concept) => concept.titleName === "Other User Film"), false);
  } finally {
    await harness.close();
  }
});

test("actor identity remains a bound SQL value rather than executable SQL", async () => {
  const harness = await createHarness();
  try {
    const result = await harness.list("studio-user' OR TRUE --");
    assert.deepEqual(result.concepts, []);
  } finally {
    await harness.close();
  }
});
