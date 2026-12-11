import { createHash } from "node:crypto";

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function ownershipPackageDigest(input: {
  titleId: string;
  packageVersion: number;
  payload: unknown;
  agreement: string;
  signedName: string;
  declarationVersion: string;
  signedAt: string | Date;
}): string {
  const signedAtIso = input.signedAt instanceof Date
    ? input.signedAt.toISOString()
    : new Date(input.signedAt).toISOString();
  return createHash("sha256").update(canonicalJson({
    titleId: input.titleId,
    packageVersion: input.packageVersion,
    payload: input.payload,
    generatedAgreement: input.agreement,
    signedName: input.signedName,
    declarationVersion: input.declarationVersion,
    signedAt: signedAtIso,
  }), "utf8").digest("hex");
}
