import assert from "node:assert/strict";
import test from "node:test";
import type { Sql } from "@/lib/db";
import { submitTitleForQc } from "./title-submission.ts";

function makeSql(intakeStatus: string, writes: string[]) {
  const assets = [
    { id: "master-asset", kind: "master", s3_key: "master-source.verified/master-asset" },
    { id: "poster-asset", kind: "poster", s3_key: "poster-source.verified/poster-asset" },
  ];
  const query = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.join("?");
    if (statement.includes("bridge_owner_submission_events")) {
      return Promise.resolve([{ status: intakeStatus }]);
    }
    if (statement.includes("from bridge_assets")) return Promise.resolve(assets);
    if (statement.includes("select status from bridge_titles")) return Promise.resolve([{ status: "PREPARING" }]);
    if (statement.includes("update bridge_titles") || statement.includes("insert into bridge_title_events") || statement.includes("insert into bridge_audit_logs")) {
      writes.push(statement);
    }
    return Promise.resolve([]);
  };
  Object.assign(query, {
    transaction: async (callback: (tx: typeof query) => Promise<unknown>) => callback(query),
  });
  return query as unknown as Sql;
}

const title = {
  id: "title-1",
  status: "PREPARING" as const,
  masterKey: "master-source.verified/master-asset",
  posterKey: "poster-source.verified/poster-asset",
};

test("QC submission is blocked until Super Admin owner intake is accepted", async () => {
  const writes: string[] = [];
  await assert.rejects(
    submitTitleForQc(makeSql("SUBMITTED", writes), title, "reviewer-1", undefined, true),
    /Super Admin owner intake must be accepted before QC submission/,
  );
  assert.equal(writes.length, 0);
});

test("accepted owner intake allows the existing verified-asset QC handoff", async () => {
  const writes: string[] = [];
  const result = await submitTitleForQc(
    makeSql("ACCEPTED_INTAKE", writes),
    title,
    "reviewer-1",
    "Evidence intake accepted",
    true,
  );
  assert.equal(result.title.status, "QC_REVIEW");
  assert.equal(writes.filter((statement) => statement.includes("update bridge_titles")).length, 1);
  assert.equal(writes.filter((statement) => statement.includes("insert into bridge_title_events")).length, 1);
  assert.equal(writes.filter((statement) => statement.includes("insert into bridge_audit_logs")).length, 1);
});
