export type CaptionFormat = "srt" | "vtt" | "itt";

export type CaptionCue = { startMs: number; endMs: number; text: string };

function parseTimestamp(value: string): number {
  const normalized = value.trim().replace(/s$/i, "").replace(",", ".");
  const parts = normalized.split(":");
  if (parts.length !== 3) throw new Error(`Unsupported timecode: ${value}`);
  const [hours, minutes, seconds] = parts;
  const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  if (!Number.isFinite(total) || total < 0) throw new Error(`Invalid timecode: ${value}`);
  return Math.round(total * 1000);
}

function formatTimestamp(ms: number, separator: "." | ","): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${separator}${String(millis).padStart(3, "0")}`;
}

function decodeXml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .trim();
}

function parseTextCues(source: string, format: "srt" | "vtt"): CaptionCue[] {
  const normalized = source.replace(/^\uFEFF/, "").replace(/\r/g, "").trim();
  const body = format === "vtt" ? normalized.replace(/^WEBVTT[^\n]*\n+/i, "") : normalized;
  const blocks = body.split(/\n\s*\n/);
  const cues: CaptionCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    const timeIndex = lines.findIndex((line) => line.includes("-->"));
    if (timeIndex < 0) continue;
    const match = lines[timeIndex].match(/(\d{2}:\d{2}:\d{2}[.,]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[.,]\d{3})/);
    if (!match) throw new Error("A caption cue contains an unsupported or invalid time range.");
    const startMs = parseTimestamp(match[1]);
    const endMs = parseTimestamp(match[2]);
    if (endMs <= startMs) throw new Error("Every cue must end after it starts.");
    const text = lines.slice(timeIndex + 1).join("\n").trim();
    if (text) cues.push({ startMs, endMs, text });
  }
  if (!cues.length) throw new Error("No valid caption cues were found in this file.");
  return cues;
}

function parseItt(source: string): CaptionCue[] {
  const cues: CaptionCue[] = [];
  const pattern = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  for (const match of source.matchAll(pattern)) {
    const begin = match[1].match(/\bbegin=["']([^"']+)["']/i)?.[1];
    const end = match[1].match(/\bend=["']([^"']+)["']/i)?.[1];
    const text = decodeXml(match[2]);
    if (!begin || !end || !text) continue;
    const startMs = parseTimestamp(begin);
    const endMs = parseTimestamp(end);
    if (endMs > startMs) cues.push({ startMs, endMs, text });
  }
  if (!cues.length) throw new Error("No valid iTT/TTML paragraph cues were found.");
  return cues;
}

export function parseCaptions(source: string, format: CaptionFormat): CaptionCue[] {
  if (!source.trim()) throw new Error("Choose a subtitle file before converting.");
  return format === "itt" ? parseItt(source) : parseTextCues(source, format);
}

export function writeCaptions(cues: CaptionCue[], format: CaptionFormat): string {
  if (!cues.length) throw new Error("There are no cues to export.");
  if (format === "srt") {
    return cues.map((cue, index) =>
      `${index + 1}\n${formatTimestamp(cue.startMs, ",")} --> ${formatTimestamp(cue.endMs, ",")}\n${cue.text}`,
    ).join("\n\n") + "\n";
  }
  if (format === "vtt") {
    return "WEBVTT\n\n" + cues.map((cue) =>
      `${formatTimestamp(cue.startMs, ".")} --> ${formatTimestamp(cue.endMs, ".")}\n${cue.text}`,
    ).join("\n\n") + "\n";
  }
  const paragraphs = cues.map((cue) => {
    const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `      <p begin="${formatTimestamp(cue.startMs, ".")}s" end="${formatTimestamp(cue.endMs, ".")}s">${escape(cue.text).replace(/\n/g, "<br/>")}</p>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:timeBase="media">\n  <body><div>\n${paragraphs}\n  </div></body>\n</tt>\n`;
}

export function convertCaptions(source: string, from: CaptionFormat, to: CaptionFormat): string {
  return writeCaptions(parseCaptions(source, from), to);
}
