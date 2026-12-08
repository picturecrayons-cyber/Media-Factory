import { inflateSync } from "node:zlib";

/**
 * Conservative text-layer extraction for ordinary PDFs. This intentionally does
 * not claim OCR: image-only/scanned PDFs return OCR_REQUIRED and remain pending
 * human review. The caller must authorize access before passing PDF bytes here.
 */
export function extractPdfText(bytes: Uint8Array, maxCharacters = 50_000) {
  if (bytes.byteLength < 8 || bytes.byteLength > 20 * 1024 * 1024) {
    throw new Error("PDF size is outside the supported review limit");
  }
  if (!Buffer.from(bytes.subarray(0, 8)).toString("latin1").startsWith("%PDF-")) {
    throw new Error("Stored evidence is not a valid PDF");
  }

  const source = Buffer.from(bytes).toString("latin1");
  const extracted: string[] = [];
  const streamPattern = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let match: RegExpExecArray | null;
  let scannedStreams = 0;
  let decodedBytes = 0;

  while ((match = streamPattern.exec(source)) && scannedStreams < 200) {
    scannedStreams += 1;
    const start = streamPattern.lastIndex;
    const end = source.indexOf("endstream", start);
    if (end < 0) break;
    const raw = Buffer.from(source.slice(start, end).replace(/\r?\n$/, ""), "latin1");
    let decoded: Buffer;
    try {
      decoded = /\/FlateDecode/.test(match[1]) ? inflateSync(raw, { maxOutputLength: 8 * 1024 * 1024 }) : raw;
    } catch {
      streamPattern.lastIndex = end + "endstream".length;
      continue;
    }
    decodedBytes += decoded.byteLength;
    if (decodedBytes > 24 * 1024 * 1024) break;
    const content = decoded.toString("latin1");
    if (!/\bBT\b/.test(content)) {
      streamPattern.lastIndex = end + "endstream".length;
      continue;
    }

    const operators = /\(((?:\\.|[^\\)])*)\)\s*Tj|<([0-9A-Fa-f\s]+)>\s*Tj|\[((?:.|\n|\r)*?)\]\s*TJ|\(((?:\\.|[^\\)])*)\)\s*['"]/g;
    let token: RegExpExecArray | null;
    while ((token = operators.exec(content))) {
      const literal = token[1] ?? token[4];
      if (literal !== undefined) {
        extracted.push(literal
          .replace(/\\([nrtbf()\\])/g, (_all, char: string) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" }[char] ?? char))
          .replace(/\\([0-7]{1,3})/g, (_all, octal: string) => String.fromCharCode(parseInt(octal, 8))));
      } else if (token[2] !== undefined) {
        const hex = token[2].replace(/\s/g, "");
        const data = Buffer.from(hex.length % 2 ? hex + "0" : hex, "hex");
        if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
          const chars: string[] = [];
          for (let i = 2; i + 1 < data.length; i += 2) chars.push(String.fromCharCode(data.readUInt16BE(i)));
          extracted.push(chars.join(""));
        } else {
          extracted.push(data.toString("latin1"));
        }
      } else if (token[3] !== undefined) {
        const parts = /\(((?:\\.|[^\\)])*)\)|<([0-9A-Fa-f\s]+)>/g;
        let part: RegExpExecArray | null;
        while ((part = parts.exec(token[3]))) {
          if (part[1] !== undefined) extracted.push(part[1]);
          else if (part[2] !== undefined) extracted.push(Buffer.from(part[2].replace(/\s/g, ""), "hex").toString("latin1"));
        }
      }
      if (extracted.join("").length >= maxCharacters) break;
    }
    streamPattern.lastIndex = end + "endstream".length;
    if (extracted.join("").length >= maxCharacters) break;
  }

  const text = extracted.join(" ")
    .split("")
    .filter((character) => {
      const code = character.charCodeAt(0);
      return !((code >= 0 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31));
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxCharacters);

  return {
    status: text.length >= 40 ? "TEXT_EXTRACTED" as const : "OCR_REQUIRED" as const,
    text,
    scannedStreams,
    characterCount: text.length,
  };
}
