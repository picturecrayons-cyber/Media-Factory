import type { CaptionCue } from "./converter.ts";

export type SccFrameRate = "23.976" | "24" | "25" | "29.97-drop" | "29.97" | "30";
export type SccDecodeResult = { cues: CaptionCue[]; warnings: string[]; frameRate: SccFrameRate };

const SPECIAL: Record<number, string> = {
  0x30: "®", 0x31: "°", 0x32: "½", 0x33: "¿", 0x34: "™", 0x35: "¢", 0x36: "£", 0x37: "♪",
  0x38: "à", 0x39: " ", 0x3a: "è", 0x3b: "â", 0x3c: "ê", 0x3d: "î", 0x3e: "ô", 0x3f: "û",
};
const EXTENDED_1 = ["Á","É","Ó","Ú","Ü","ü","‘","¡","*","’","—","©","℠","•","“","”"];
const EXTENDED_2 = ["À","Â","Ç","È","Ê","Ë","ë","Î","Ï","ï","Ô","Ù","ù","Û","«","»"];
const ROWS = [11, 1, 3, 12, 14, 5, 7, 9];

function oddParityByte(hex: string): number {
  const byte = Number.parseInt(hex, 16);
  let ones = 0;
  for (let n = byte; n; n >>>= 1) ones += n & 1;
  if (ones % 2 !== 1) throw new Error(`CEA-608 byte ${hex} has invalid odd parity.`);
  return byte & 0x7f;
}

function timestampMs(tc: string, rate: SccFrameRate): number {
  const match = tc.match(/^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) throw new Error(`Invalid SCC timecode: ${tc}`);
  const h = Number(match[1]), m = Number(match[2]), s = Number(match[3]), f = Number(match[4]);
  const nominal = rate === "25" ? 25 : rate === "24" || rate === "23.976" ? 24 : 30;
  if (m > 59 || s > 59 || f >= nominal) throw new Error(`Timecode out of range: ${tc}`);
  let frames = ((h * 3600 + m * 60 + s) * nominal) + f;
  if (rate === "29.97-drop") {
    if (f >= 30 || (m % 10 !== 0 && s === 0 && f < 2)) throw new Error(`Invalid drop-frame timecode: ${tc}`);
    frames -= 2 * (h * 60 + m - Math.floor((h * 60 + m) / 10));
    return Math.round(frames * 1001 / 30);
  }
  const fps = rate === "23.976" ? 24000 / 1001 : rate === "29.97" ? 30000 / 1001 : nominal;
  return Math.round(frames * 1000 / fps);
}

function decodeBasic(byte: number): string {
  const overrides: Record<number, string> = { 0x2a:"á", 0x5c:"é", 0x5e:"í", 0x5f:"ó", 0x60:"ú", 0x7b:"ç", 0x7c:"÷", 0x7d:"Ñ", 0x7e:"ñ", 0x7f:"█" };
  return overrides[byte] ?? (byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : "");
}

function screenText(rows: string[]): string {
  return rows.map((row) => row.replace(/\s+$/g, "")).filter(Boolean).join("\n").trim();
}

/** Decode common CEA-608 pop-on, paint-on and roll-up text from Scenarist SCC.
 * PAC positioning, styling, channel certification and broadcaster-specific rules are not certified here.
 */
export function decodeScenaristScc(source: string, frameRate: SccFrameRate = "29.97-drop"): SccDecodeResult {
  const lines = source.replace(/^\uFEFF/, "").replace(/\r/g, "").trim().split("\n");
  if (lines[0]?.trim() !== "Scenarist_SCC V1.0") throw new Error("Unsupported SCC header. Expected: Scenarist_SCC V1.0");
  const events: Array<{ ms: number; a: number; b: number }> = [];
  for (const raw of lines.slice(1)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(\d{2}:\d{2}:\d{2}:\d{2})\s+((?:[\da-f]{4}\s*)+)$/i);
    if (!m) throw new Error(`Invalid SCC event line: ${line.slice(0, 80)}`);
    const ms = timestampMs(m[1], frameRate);
    const words = m[2].trim().split(/\s+/);
    for (const word of words) events.push({ ms, a: oddParityByte(word.slice(0,2)), b: oddParityByte(word.slice(2,4)) });
  }
  if (!events.length) throw new Error("The SCC file contains no timed caption data.");
  events.sort((x,y) => x.ms-y.ms);

  const blank = () => Array.from({ length: 15 }, () => " ".repeat(32));
  let displayed = blank(), nonDisplayed = blank(), target = "non";
  let row = 14, col = 0, rollUp = 2, mode: "pop" | "paint" | "roll" = "pop";
  let lastControl = "", lastSnapshot = "", cueStart: number | null = null;
  const cues: CaptionCue[] = [];
  const warnings = new Set<string>();

  const write = (value: string) => {
    const memory = mode === "pop" ? nonDisplayed : displayed;
    const chars = memory[row].split("");
    for (const char of value) { if (col < 32) chars[col++] = char; }
    memory[row] = chars.join("");
  };
  const snapshot = (at: number) => {
    const value = screenText(displayed);
    if (value === lastSnapshot) return;
    if (lastSnapshot && cueStart !== null && at > cueStart) cues.push({ startMs: cueStart, endMs: at, text: lastSnapshot });
    lastSnapshot = value;
    cueStart = value ? at : null;
  };
  const clear = (memory: string[]) => memory.fill(" ".repeat(32));
  const control = (a: number, b: number, at: number) => {
    const key = `${a}:${b}`;
    if (key === lastControl) { lastControl = ""; return; }
    lastControl = key;
    if ((a === 0x14 || a === 0x1c) && b === 0x20) mode = "pop";
    else if ((a === 0x14 || a === 0x1c) && b >= 0x25 && b <= 0x27) { mode = "roll"; rollUp = b - 0x23; target = "display"; }
    else if ((a === 0x14 || a === 0x1c) && b === 0x29) { mode = "paint"; target = "display"; }
    else if ((a === 0x14 || a === 0x1c) && b === 0x2c) { clear(displayed); snapshot(at); }
    else if ((a === 0x14 || a === 0x1c) && b === 0x2d) {
      if (mode === "roll") { displayed.shift(); displayed.push(" ".repeat(32)); row = 14; col = 0; snapshot(at); }
      else { row = Math.min(14, row + 1); col = 0; }
    }
    else if ((a === 0x14 || a === 0x1c) && b === 0x2e) clear(nonDisplayed);
    else if ((a === 0x14 || a === 0x1c) && b === 0x2f) {
      const old = displayed; displayed = nonDisplayed; nonDisplayed = old; clear(nonDisplayed); mode = "pop"; target = "non"; snapshot(at);
    }
    else if ((a === 0x14 || a === 0x1c) && b === 0x21) { col = Math.max(0, col - 1); }
    else if ((a === 0x11 || a === 0x19) && b >= 0x30 && b <= 0x3f) write(SPECIAL[b] ?? "");
    else if ((a === 0x12 || a === 0x1a) && b >= 0x20 && b <= 0x3f) {
      const ext = (a === 0x12 ? EXTENDED_1 : EXTENDED_2)[b - (a === 0x12 ? 0x20 : 0x20)];
      col = Math.max(0, col - 1); write(ext);
    }
    else if (a >= 0x10 && a <= 0x17 && b >= 0x40) {
      row = ROWS[a & 7] + ((b & 0x20) ? 1 : 0) - 1;
      col = b & 0x10 ? 4 : 0;
    }
    else if ((a === 0x17 || a === 0x1f) && b >= 0x21 && b <= 0x23) col = Math.min(31, col + (b - 0x20));
  };

  for (const event of events) {
    const { a, b, ms } = event;
    if ((a === 0x14 || a === 0x1c || a === 0x11 || a === 0x19 || a === 0x12 || a === 0x1a) && b >= 0x20 && b <= 0x3f) {
      control(a,b,ms); continue;
    }
    lastControl = "";
    const chars = [decodeBasic(a), decodeBasic(b)].join("");
    if (chars.trim()) {
      write(chars);
      if (mode !== "pop") snapshot(ms);
    }
  }
  const lastAt = events[events.length - 1].ms + 2000;
  if (lastSnapshot && cueStart !== null && lastAt > cueStart) cues.push({ startMs: cueStart, endMs: lastAt, text: lastSnapshot });
  if (!cues.length) warnings.add("No displayable text was decoded. The file may contain unsupported control sequences or no caption text.");
  warnings.add("Decoder supports common text and caption-mode controls. It does not certify PAC styling, positioning, channel selection, XDS data, or broadcaster-specific delivery rules.");
  return { cues, warnings: [...warnings], frameRate };
}
