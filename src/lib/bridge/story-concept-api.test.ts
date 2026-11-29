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
  emailVerified: boolean;
};

async function harness(actor: Actor) {
  const db = new PGlite();
  await db.exec(`
    create table bridge_titles (
      id text primary key,
      name text not null,
      owner_user_id text,
      owner_account_type text,
      owner_organization_id text,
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
    values.forEach((_, index) => {
      text += `$${index + 1}${strings[index + 1]}`;
    });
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
    "./rbac": { assertPermission: () => {} },
    "./audit": { writeAudit: async () => {} },
    "./guards": { assertNotDevUser: () => {} },
    "./story-concept": {
      STORY_CONCEPT_ENABLED: true,
      CURATION_TRANSITIONS: {},
    },
  };
  const source = readFileSync(new URL("./story-concept-api.ts", import.meta.url), "utf8");
  const output = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS },
  }).outputText;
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
      name: string,
      ownerUserId: string,
      ownerAccountType: string,
      organizationId: string | null,
      classification: string | null,
    ) {
      await db.query(
        `insert into bridge_titles
          (id, name, owner_user_id, owner_account_type, owner_organization_id, record_classification)
         values ($1, $2, $3, $4, $5, $6)`,
        [titleId, name, ownerUserId, ownerAccountType, organizationId, classification],
      );
      await db.query(
        `insert into bridge_story_concept_submissions
          (id, title_id, logline, synopsis, genre, target_platforms, curation_status, created_at, updated_at)
         values ($1, $2, 'A test logline', 'A test synopsis', '{}', '{}', 'PENDING', now(), now())`,
        [id, titleId],
      );
    },
  };
}

const studioOrg = "11111111-1111-4111-8111-111111111111";
const otherOrg = "22222222-2222-4222-8222-222222222222";

test("listMyStoryConcepts excludes TEST while retaining NULL and other classifications with owner isolation", async () => {
  const h = await harness({
    userId: "creator-a",
    organizationId: studioOrg,
    accountType: "studio",
    emailVerified: true,
  });
  try {
    await h.add("c-direct-test", "t-direct-test", "Direct TEST", "creator-a", "independent_creator", null, "TEST");
    await h.add("c-direct-live", "t-direct-live", "Direct live", "creator-a", "independent_creator", null, "LIVE");
    await h.add("c-direct-null", "t-direct-null", "Direct NULL", "creator-a", "independent_creator", null, null);
    await h.add("c-studio-live", "t-studio-live", "Studio live", "studio-owner", "studio", studioOrg, "LIVE");
    await h.add("c-studio-test", "t-studio-test", "Studio TEST", "studio-owner", "studio", studioOrg, "TEST");
    await h.add("c-other-org", "t-other-org", "Other org", "other-owner", "studio", otherOrg, "LIVE");
    await h.add("c-other-user", "t-other-user", "Other user", "unrelated-user", "independent_creator", null, "LIVE");

    const result = (await h.list({ context: { userId: "creator-a" } })) as {
      concepts: { id: string; titleName: string }[];
    };
    assert.deepEqual(
      result.concepts.map((concept) => concept.id).sort(),
      ["c-direct-live", "c-direct-null", "c-studio-live"],
    );
    assert.ok(result.concepts.some((concept) => concept.titleName === "Direct NULL"));
    assert.ok(!result.concepts.some((concept) => concept.id.includes("test")));
  } finally {
    await h.db.close();
  }
});

test("listMyStoryConcepts keeps actor identifiers parameterized", async () => {
  const injectedUserId = "creator' OR TRUE --";
  const h = await harness({
    userId: injectedUserId,
    organizationId: null,
    accountType: "independent_creator",
    emailVerified: true,
  });
  try {
    await h.add("c-owned", "t-owned", "Owned", injectedUserId, "independent_creator", null, "LIVE");
    await h.add("c-unrelated", "t-unrelated", "Unrelated", "another-user", "independent_creator", null, "LIVE");

    const result = (await h.list({ context: { userId: injectedUserId } })) as {
      concepts: { id: string }[];
    };
    assert.deepEqual(result.concepts.map((concept) => concept.id), ["c-owned"]);

    const query = h.statements.at(-1);
    assert.ok(query);
    assert.match(query.text, /owner_user_id = \$1/);
    assert.ok(!query.text.includes(injectedUserId));
    assert.ok(query.values.includes(injectedUserId));
  } finally {
    await h.db.close();
  }
});
