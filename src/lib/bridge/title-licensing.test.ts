import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { webcrypto } from "node:crypto";
import { TextEncoder } from "node:util";
import { Buffer } from "node:buffer";
import { z } from "zod";

const AGREEMENT_ID = "agreement-doc-001";
const OWNERSHIP_ID = "ownership-doc-001";
const AGREEMENT_HASH = "a".repeat(64);
const OWNERSHIP_HASH = "b".repeat(64);
const VERSION = "bridge-digital-nonexclusive-tvod-v1";

function fixture() {
  const state: {
    acceptance: null | Record<string, unknown>;
    documents: Array<Record<string, unknown>>;
    writes: string[];
  } = {
    acceptance: null,
    documents: [
      {
        id: AGREEMENT_ID,
        document_type: "DISTRIBUTION_AGREEMENT",
        evidence_type: "DISTRIBUTION_AGREEMENT",
        checksum_sha256: AGREEMENT_HASH,
        verified_at: "2026-12-17T00:00:00.000Z",
        status: "VERIFIED",
        revoked_at: null,
      },
      {
        id: OWNERSHIP_ID,
        document_type: "OWNERSHIP_CHAIN_OF_TITLE",
        evidence_type: "OWNERSHIP_CHAIN_OF_TITLE",
        checksum_sha256: OWNERSHIP_HASH,
        verified_at: "2026-12-17T00:00:00.000Z",
        status: "VERIFIED",
        revoked_at: null,
      },
    ],
    writes: [],
  };
  const license = {
    id: "11111111-1111-4111-8111-111111111111",
    title_id: "title-001",
    owner_user_id: "owner-001",
    rights_grant_id: "grant-001",
    status: "PENDING_OWNER_ACCEPTANCE",
    agreement_version: VERSION,
    effective_at: "2026-12-01T00:00:00.000Z",
    expires_at: "2099-12-01T00:00:00.000Z",
    created_by: "studio-admin-001",
    title_status: "RIGHTS_REVIEW",
    title_name: "Test Film",
    scope: "DIGITAL_DISTRIBUTION",
    exclusivity: "NON_EXCLUSIVE",
    owner_account_type: "independent_creator",
    owner_organization_id: null,
    title_owner_user_id: "owner-001",
  };
  const snapshot = {
    revenue_share_percent: 80,
    scope: "DIGITAL_DISTRIBUTION",
    exclusivity: "NON_EXCLUSIVE",
    evidence: [
      { type: "EXECUTED_DISTRIBUTION_AGREEMENT", documentId: AGREEMENT_ID },
      { type: "OWNERSHIP_CHAIN_OF_TITLE", documentId: OWNERSHIP_ID },
      {
        commercialTerms: {
          rightsOwnerSharePct: 80,
          distributorSharePct: 20,
          exploitationModel: "TVOD",
          agreementVersion: VERSION,
        },
      },
    ],
    title_name: "Test Film",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    media: ["DIGITAL", "CRAYONS_LOOP", "TVOD"],
    effective_at: license.effective_at,
    expires_at: license.expires_at,
  };
  const grant = {
    status: "DRAFT",
    territories: snapshot.territories,
    languages: snapshot.languages,
    media: snapshot.media,
    evidence: snapshot.evidence,
  };
  const tx = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses"))
      return [license];
    if (query.includes("select l.revenue_share_percent"))
      return [snapshot];
    if (query.includes("from bridge_creator_documents"))
      return state.documents.filter((document) =>
        document.status === "VERIFIED" && document.revoked_at == null &&
        typeof document.checksum_sha256 === "string" &&
        /^[0-9a-f]{64}$/.test(document.checksum_sha256 as string) &&
        Boolean(document.verified_at));
    if (query.includes("insert into bridge_title_license_acceptances")) {
      state.acceptance = {
        id: "acceptance-001",
        agreement_version: values[3],
        owner_user_id: values[2],
        agreement_sha256: values[4],
        agreement_snapshot: JSON.parse(String(values[5])),
      };
      state.writes.push("acceptance");
      return [];
    }
    if (query.includes("update bridge_title_licenses set status='OWNER_ACCEPTED'")) {
      license.status = "OWNER_ACCEPTED";
      return [];
    }
    if (query.includes("update bridge_title_licenses set status='APPROVED'")) {
      license.status = "APPROVED";
      return [];
    }
    if (query.includes("update bridge_titles set status='LICENSING_READY'")) {
      license.title_status = "LICENSING_READY";
      return [];
    }
    if (query.includes("select owner_user_id from bridge_titles"))
      return [{ owner_user_id: "owner-001" }];
    if (query.includes("select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot"))
      return state.acceptance ? [state.acceptance] : [];
    if (query.includes("from bridge_title_licenses l join bridge_titles"))
      return [license];
    if (query.includes("from bridge_rights_grants"))
      return [grant];
    state.writes.push(query);
    return [];
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": {
      createServerFn: () => {
        const builder = {
          middleware: () => builder,
          validator: () => builder,
          handler: (handler: unknown) => handler,
        };
        return builder;
      },
    },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => tx },
    "./session": { requireVerifiedActor: async () => ({ userId: "owner-001", emailVerified: true }) },
    "./rbac": {
      assertPermission: () => {},
      canReadTitle: () => true,
      canOperateOnTitle: () => true,
      canReadLegalReviewData: () => true,
      canReadQcReviewData: () => true,
    },
    "./asset-roles": { hasVerifiedMasterAndArtwork: () => true },
    "./titles": { loadTitle: async () => null },
    "./workflow-policy": { loopLicenseInput: z.object({}) },
  };
  const source = readFileSync(new URL("./title-licensing.ts", import.meta.url), "utf8");
  const output = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  const testCrypto = {
    subtle: {
      digest: (algorithm: AlgorithmIdentifier, data: BufferSource) =>
        webcrypto.subtle.digest(algorithm, Buffer.from(data as Uint8Array)),
    },
  };
  runInNewContext(output, {
    exports,
    crypto: testCrypto,
    globalThis: { crypto: testCrypto },
    TextEncoder,
    Date,
    require: (name: string) => {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
  });
  return { state, exports, tx, license };
}

const owner = { userId: "owner-001", emailVerified: true, accountType: "independent_creator", internalRole: null };
const legal = { userId: "legal-001", emailVerified: true, accountType: "independent_creator", internalRole: "legal_reviewer" };

async function accept(f: ReturnType<typeof fixture>) {
  return f.exports.acceptDigitalLicense(f.tx, owner, {
    licenseId: "11111111-1111-4111-8111-111111111111",
    agreementVersion: VERSION,
    authorityConfirmed: true,
    agreementAccepted: true,
  });
}
async function approve(f: ReturnType<typeof fixture>) {
  return f.exports.approveDigitalLicense(f.tx, legal, {
    licenseId: "11111111-1111-4111-8111-111111111111",
    note: "Reviewed the exact title-linked agreement and ownership evidence",
  });
}

test("owner acceptance pins both verified evidence IDs and SHA-256 values; Legal approval rechecks them", async () => {
  const f = fixture();
  const accepted = await accept(f);
  assert.equal((accepted as { status: string }).status, "OWNER_ACCEPTED");
  const snapshot = (f.state.acceptance?.agreement_snapshot as {
    documents: { executedAgreement: { documentId: string; checksumSha256: string }; ownershipChain: { documentId: string; checksumSha256: string } };
  }).documents;
  assert.deepEqual(snapshot, {
    executedAgreement: { documentId: AGREEMENT_ID, checksumSha256: AGREEMENT_HASH },
    ownershipChain: { documentId: OWNERSHIP_ID, checksumSha256: OWNERSHIP_HASH },
  });
  const approved = await approve(f);
  assert.equal((approved as { status: string }).status, "APPROVED");
});

test("Legal approval fails if the executed agreement checksum changes after owner acceptance", async () => {
  const f = fixture();
  await accept(f);
  f.state.documents[0].checksum_sha256 = "c".repeat(64);
  await assert.rejects(approve(f), /Agreement terms or linked evidence changed after owner acceptance/);
});

test("Legal approval fails if the ownership evidence is substituted after owner acceptance", async () => {
  const f = fixture();
  await accept(f);
  f.state.documents[1].id = "substituted-ownership-document";
  await assert.rejects(approve(f), /Both ownership and executed agreement documents must remain verified/);
});

test("Legal approval fails if either accepted evidence document is revoked", async () => {
  const f = fixture();
  await accept(f);
  f.state.documents[0].status = "REVOKED";
  f.state.documents[0].revoked_at = "2026-12-18T00:00:00.000Z";
  await assert.rejects(approve(f), /Both ownership and executed agreement documents must remain verified/);
});
