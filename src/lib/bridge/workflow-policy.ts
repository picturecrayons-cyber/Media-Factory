export type StandardDigitalTvodSchedule = {
  territories: string[];
  languages: string[];
  media: string[];
  exclusivity: string;
  rights_holder_share_percent: number | string;
  loop_share_percent: number | string;
  effective_at: string | Date;
  expires_at: string | Date;
};

/** A new Loop TVOD proposal may be created only from an exact title-specific executed schedule. */
export function isStandardDigitalTvodSchedule(
  schedule: StandardDigitalTvodSchedule,
  titleLanguage: string | null | undefined,
): boolean {
  return Boolean(
    schedule.exclusivity === "NON_EXCLUSIVE" &&
    Number(schedule.rights_holder_share_percent) === 50 &&
    Number(schedule.loop_share_percent) === 50 &&
    schedule.territories.length === 1 &&
    schedule.territories[0] === "WORLDWIDE" &&
    isOriginalLanguageOnly(titleLanguage, schedule.languages) &&
    schedule.media.length === 3 &&
    ["DIGITAL", "CRAYONS_LOOP", "TVOD"].every((media) => schedule.media.includes(media)) &&
    new Date(schedule.expires_at).getTime() > Date.now() &&
    isExactFiveYearTerm(schedule.effective_at, schedule.expires_at)
  );
}

export function publicationIsActive(
  status: string | undefined,
  start: string | null,
  end: string | null,
  now = Date.now(),
  termType: "FIXED_TERM" | "PERPETUAL" = "FIXED_TERM",
) {
  if (!["authorized", "live"].includes((status ?? "").toLowerCase()) || !start) return false;
  const startTime = new Date(start).getTime();
  if (!Number.isFinite(startTime) || startTime > now) return false;
  if (termType === "PERPETUAL") return end === null;
  if (!end) return false;
  const endTime = new Date(end).getTime();
  return Number.isFinite(endTime) && endTime > now;
}

export function producerSharePaise(amount: number, sharePct: number) {
  if (
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    !Number.isInteger(sharePct) ||
    sharePct < 0 ||
    sharePct > 100
  )
    throw new Error("Invalid revenue calculation");
  return Number((BigInt(amount) * BigInt(sharePct)) / 100n);
}


/** Compare UTC instants using a calendar-year anniversary (leap days clamp to month end). */
export function isExactFiveYearTerm(start: string | Date, end: string | Date): boolean {
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime())) return false;
  const expected = new Date(startDate.getTime());
  const month = expected.getUTCMonth();
  expected.setUTCFullYear(expected.getUTCFullYear() + 5);
  if (expected.getUTCMonth() !== month) expected.setUTCDate(0);
  return expected.getTime() === endDate.getTime();
}

/** New proposal rights must be bound to exactly the title's recorded original language. */
export function isOriginalLanguageOnly(titleLanguage: string | null | undefined, languages: string[]): boolean {
  if (!titleLanguage || languages.length !== 1 || typeof languages[0] !== "string") return false;
  return languages[0].trim().toLocaleLowerCase("en") === titleLanguage.trim().toLocaleLowerCase("en");
}
