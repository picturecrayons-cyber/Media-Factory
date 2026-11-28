import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { convertCaptions, writeCaptions, type CaptionFormat } from "@/lib/captions/converter";
import { decodeScenaristScc, type SccFrameRate } from "@/lib/captions/scc-decoder";
import { validateScenaristScc } from "@/lib/captions/scc";

export const Route = createFileRoute("/captions")({ component: Captions });

const formatLabels: Record<CaptionFormat, string> = {
  srt: "SubRip (.srt)",
  vtt: "WebVTT (.vtt)",
  itt: "iTT / TTML (.itt, .xml)",
};

function Captions() {
  return (
    <RequireBridge>
      {(actor) => (
        <BridgeShell actor={actor} title="Subtitle & Caption Tools">
          <CaptionConverter />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CaptionConverter() {
  const [sourceFormat, setSourceFormat] = useState<CaptionFormat>("srt");
  const [targetFormat, setTargetFormat] = useState<CaptionFormat>("vtt");
  const [source, setSource] = useState("");
  const [fileName, setFileName] = useState("");
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  const [sccFile, setSccFile] = useState(false);
  const [sccReport, setSccReport] = useState("");
  const [frameRate, setFrameRate] = useState<SccFrameRate>("29.97-drop");

  async function loadFile(file?: File) {
    setError("");
    setOutput("");
    setSccReport("");
    setSccFile(false);
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("Please choose a subtitle file smaller than 10 MB.");
      return;
    }
    try {
      const contents = await file.text();
      setSource(contents);
      setFileName(file.name);
      const extension = file.name.split(".").pop()?.toLowerCase();
      if (extension === "scc") {
        setSccFile(true);
        return;
      }
      if (extension === "vtt") setSourceFormat("vtt");
      else if (extension === "itt" || extension === "xml") setSourceFormat("itt");
      else setSourceFormat("srt");
    } catch {
      setError("The selected file could not be read as text.");
    }
  }

  function validateScc() {
    try {
      const result = validateScenaristScc(source);
      const decoded = decodeScenaristScc(source, frameRate);
      setOutput(writeCaptions(decoded.cues, targetFormat));
      setSccReport(`${result.eventCount} timed events · ${result.wordCount} CEA-608 words · ${result.printableByteCount} printable bytes · ${result.controlWordCount} control words. Decoded ${decoded.cues.length} caption cues at ${frameRate} fps. ${decoded.warnings.join(" ")}`);
      setError("");
    } catch (cause) {
      setSccReport("");
      setOutput("");
      setError(cause instanceof Error ? cause.message : "SCC decoding failed.");
    }
  }

  function convert() {
    try {
      setOutput(convertCaptions(source, sourceFormat, targetFormat));
      setError("");
    } catch (cause) {
      setOutput("");
      setError(cause instanceof Error ? cause.message : "Conversion failed.");
    }
  }

  function download() {
    if (!output) return;
    const extension = targetFormat === "itt" ? "itt" : targetFormat;
    const baseName = fileName.replace(/\.[^.]+$/, "") || "captions";
    const blob = new Blob([output], { type: targetFormat === "itt" ? "application/ttml+xml;charset=utf-8" : "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${baseName}.${extension}`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="max-w-4xl space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Creator tools · MVP</p>
        <h2 className="mt-2 font-display text-2xl font-semibold">Convert subtitle files</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Convert text-based SRT, WebVTT and iTT/TTML files in your browser. Files are processed locally and are not uploaded to Bridge.
        </p>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <label className="space-y-2 text-sm font-medium">
            Source format
            <select className="w-full rounded-xl border border-line bg-bg px-3 py-3" value={sourceFormat} onChange={(event) => setSourceFormat(event.target.value as CaptionFormat)}>
              {Object.entries(formatLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="space-y-2 text-sm font-medium">
            Convert to
            <select className="w-full rounded-xl border border-line bg-bg px-3 py-3" value={targetFormat} onChange={(event) => setTargetFormat(event.target.value as CaptionFormat)}>
              {Object.entries(formatLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>

        {sccFile ? (
          <label className="mt-5 block space-y-2 text-sm font-medium">
            SCC frame rate
            <select className="w-full rounded-xl border border-line bg-bg px-3 py-3" value={frameRate} onChange={(event) => setFrameRate(event.target.value as SccFrameRate)}>
              <option value="29.97-drop">29.97 fps · drop-frame</option>
              <option value="29.97">29.97 fps · non-drop</option>
              <option value="30">30 fps</option>
              <option value="25">25 fps</option>
              <option value="24">24 fps</option>
              <option value="23.976">23.976 fps</option>
            </select>
          </label>
        ) : null}

        <label className="mt-5 block space-y-2 text-sm font-medium">
          Subtitle file
          <input
            type="file"
            accept=".srt,.vtt,.itt,.xml,.scc,text/plain,application/xml"
            className="block w-full rounded-xl border border-line bg-bg p-3 text-sm"
            onChange={(event) => void loadFile(event.target.files?.[0])}
          />
          <span className="block text-xs font-normal text-muted">Maximum file size: 10 MB. SRT, WebVTT and iTT/TTML can be converted. SCC files support common CEA-608 text decoding and structural checks.</span>
        </label>

        {fileName ? <p className="mt-3 text-xs text-muted">Selected: {fileName}</p> : null}
        {error ? <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p> : null}

        <div className="mt-5 flex flex-wrap gap-3">
          {sccFile ? <Button type="button" onClick={validateScc} disabled={!source.trim()}>Decode SCC to captions</Button> : <Button type="button" onClick={convert} disabled={!source.trim()}>Convert captions</Button>}
          <Button type="button" variant="outline" onClick={() => { setSource(""); setOutput(""); setFileName(""); setError(""); setSccFile(false); setSccReport(""); }}>Clear</Button>
        </div>
      </section>

      {sccReport ? (
        <section role="status" className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
          <h3 className="font-semibold">SCC decode and structural report</h3>
          <p className="mt-2 text-sm leading-6 text-muted">{sccReport}</p>
        </section>
      ) : null}

      {output ? (
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">Converted output</h3>
              <p className="mt-1 text-xs text-muted">{formatLabels[targetFormat]}</p>
            </div>
            <Button type="button" onClick={download}>Download file</Button>
          </div>
          <textarea readOnly value={output} rows={14} className="mt-4 w-full rounded-xl border border-line bg-bg p-4 font-mono text-xs leading-6" aria-label="Converted caption output" />
        </section>
      ) : null}

      <section className="rounded-2xl border border-line bg-elevated p-5">
        <h3 className="text-sm font-semibold">Format support</h3>
        <ul className="mt-3 space-y-2 text-sm text-muted">
          <li><strong className="text-fg">Available now:</strong> SRT ↔ WebVTT ↔ iTT/TTML text conversion.</li>
          <li><strong className="text-fg">SCC:</strong> common CEA-608 text decoding, basic caption-mode controls, frame-rate selection and parity/timecode checks. PAC styling/positioning and full channel-specific or broadcaster-specific certification are not included.</li>
        </ul>
        <p className="mt-3 text-xs leading-5 text-muted">Always review converted subtitles in your target playback environment before delivery. This tool does not approve QC or replace a broadcaster's technical specification.</p>
      </section>
    </div>
  );
}
