export const RELEASE_FILMS = [
  { id: "cb8c141dc72d727a53a4f35d8851e100", name: "Jananam", language: "Malayalam", slug: "jananam" },
  { id: "f15e0a5385aaf8365f6ad730de747da0", name: "Pranayam", language: "Telugu", slug: "pranayam" },
  { id: "858f0ec5a11bc9acd2e9c20266541a3a", name: "Malayalakkara", language: "Malayalam", slug: "malayalakkara" },
];

export function hasWorldwideTvodGrant(grant, language, now = new Date()) {
  if (!grant || String(grant.status).toUpperCase() !== "VALID") return false;
  const values = (value) => Array.isArray(value) ? value.map((v) => String(v).trim().toUpperCase()) : [];
  const territories = values(grant.territories);
  const languages = values(grant.languages);
  const media = values(grant.media);
  const start = grant.window_start ? new Date(grant.window_start) : null;
  const end = grant.window_end ? new Date(grant.window_end) : null;
  if (!territories.some((v) => ["WORLDWIDE", "GLOBAL", "ALL", "*"].includes(v))) return false;
  if (!languages.includes("*") && !languages.includes(language.toUpperCase()) && !languages.includes("ALL")) return false;
  if (!media.includes("TVOD") && !media.includes("OTT") && !media.includes("STREAMING") && !media.includes("DIGITAL") && !media.includes("ALL") && !media.includes("*")) return false;
  if (!start || !end || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return false;
  return start <= now && end > now;
}

export function ditCopiesMatch(session, copies) {
  if (!session || session.status !== "SIGNED_OFF" || !session.signed_off_by || !session.signed_off_at) return false;
  return ["PRIMARY", "RECOVERY"].every((type) => {
    const copy = copies.find((item) => item.copy_type === type && item.verified === true);
    return Boolean(copy &&
      copy.manifest_sha256 === session.source_manifest_sha256 &&
      Number(copy.file_count) === Number(session.source_file_count) &&
      String(copy.total_bytes) === String(session.source_total_bytes));
  });
}

export function gate(status, detail = "", evidence = null) {
  return { status, detail, evidence };
}
