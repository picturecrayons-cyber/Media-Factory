export type SccEvent = {
  timecode: string;
  wordCount: number;
  printableByteCount: number;
  controlWordCount: number;
};

export type SccValidation = {
  eventCount: number;
  wordCount: number;
  printableByteCount: number;
  controlWordCount: number;
  events: SccEvent[];
};

function hasOddParity(value: number): boolean {
  let bits = value;
  let count = 0;
  while (bits) {
    count += bits & 1;
    bits >>>= 1;
  }
  return count % 2 === 1;
}

function isTimecodeValid(value: string): boolean {
  const match = value.match(/^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return false;
  const [, hours, minutes, seconds, frames] = match.map(Number);
  return hours >= 0 && minutes < 60 && seconds < 60 && frames < 30;
}

/**
 * Performs structural validation of a Scenarist SCC text file.
 *
 * This deliberately does not claim CEA-608 semantic decoding, drop-frame
 * conversion, line positioning, channel certification, or broadcaster QC.
 */
export function validateScenaristScc(source: string): SccValidation {
  const normalized = source.replace(/^\uFEFF/, "").replace(/\r/g, "").trim();
  if (!normalized) throw new Error("Choose an SCC file before validation.");

  const lines = normalized.split("\n");
  if (lines[0]?.trim() !== "Scenarist_SCC V1.0") {
    throw new Error("Unsupported SCC header. Expected: Scenarist_SCC V1.0");
  }

  const events: SccEvent[] = [];
  let totalWords = 0;
  let previousTimecode = "";

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.trim();
    if (!line) continue;

    const match = line.match(/^(\d{2}:\d{2}:\d{2}:\d{2})\s+((?:[0-9a-fA-F]{4}\s*)+)$/);
    if (!match) throw new Error(`Invalid SCC event line: ${line.slice(0, 80)}`);

    const [, timecode, encodedWords] = match;
    if (!isTimecodeValid(timecode)) {
      throw new Error(`Invalid SCC timecode: ${timecode}`);
    }
    if (previousTimecode && timecode < previousTimecode) {
      throw new Error("SCC event timecodes must be in ascending order.");
    }
    previousTimecode = timecode;

    const words = encodedWords.trim().split(/\s+/);
    let printableByteCount = 0;
    let controlWordCount = 0;

    for (const word of words) {
      const first = Number.parseInt(word.slice(0, 2), 16);
      const second = Number.parseInt(word.slice(2, 4), 16);
      if (!hasOddParity(first) || !hasOddParity(second)) {
        throw new Error(`SCC word ${word.toUpperCase()} has an invalid CEA-608 parity bit.`);
      }

      const firstData = first & 0x7f;
      const secondData = second & 0x7f;
      if (firstData >= 0x20 && firstData <= 0x7f) printableByteCount += 1;
      if (secondData >= 0x20 && secondData <= 0x7f) printableByteCount += 1;
      if (firstData < 0x20 || secondData < 0x20) controlWordCount += 1;
    }

    totalWords += words.length;
    events.push({ timecode, wordCount: words.length, printableByteCount, controlWordCount });
  }

  if (!events.length) throw new Error("The SCC file contains no timed caption data.");
  return {
    eventCount: events.length,
    wordCount: totalWords,
    printableByteCount: events.reduce((sum, event) => sum + event.printableByteCount, 0),
    controlWordCount: events.reduce((sum, event) => sum + event.controlWordCount, 0),
    events,
  };
}
