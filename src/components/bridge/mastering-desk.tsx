import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useProductionFilms } from "@/components/bridge/admin-desks";
import { listTitleAssets, requestAssetDownload } from "@/lib/bridge/assets";
import {
  MASTERING_PRESETS,
  estimatedOutputBytes,
  masterBitrateMbps,
  masteringPreset,
  masteringScript,
  masteringStatus,
  streamingCopyFileName,
  type MasteringPresetId,
} from "@/lib/bridge/mastering";
import type { BridgeTitle } from "@/lib/bridge/types";

/**
 * Super Admin mastering desk (Abijith, 2026-12-20): internal free tool.
 * Bridge owns presets/status/buttons; the encode runs 0-cost on the
 * Super Admin's own computer via the generated ffmpeg script — a
 * 39 GB master cannot transcode inside Vercel, and no paid service
 * ever touches the film. Output uploads into the Streaming copy slot;
 * Loop playback already prefers a suitable copy automatically.
 */

function gb(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

function downloadTextFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function MasteringDesk() {
  const { titles, titlesQ } = useProductionFilms();
  if (titlesQ.isPending) return <p className="text-sm text-muted">Loading films…</p>;
  if (titlesQ.isError) return <p role="alert" className="text-sm text-accent">Film data unavailable. Nothing is assumed.</p>;
  if (!titles.length) return <p className="text-sm text-muted">No production films returned.</p>;
  return (
    <div className="space-y-4">
      <section className="space-y-2 rounded-2xl border border-line bg-surface p-4">
        <h3 className="text-sm font-semibold">How mastering works here — 0 cost</h3>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li><strong className="text-fg">Download master</strong> (one click, signed, audited).</li>
          <li><strong className="text-fg">Download mastering script</strong>, put it in the same folder, double-click. It makes the smaller streaming copy on your computer with free ffmpeg.</li>
          <li><strong className="text-fg">Upload streaming copy</strong> in the title's Files. Loop then plays it first — smooth even on low internet. Master stays safe, untouched.</li>
        </ol>
        <p className="text-xs text-muted">
          Why not inside Bridge? A ~40 GB master cannot transcode inside Vercel (time/memory limits), and paid
          transcoding services are not used. This tool is internal only — public users never see it.
        </p>
      </section>
      {titles.map((title) => (
        <MasteringFilm key={title.id} title={title} />
      ))}
    </div>
  );
}

function MasteringFilm({ title }: { title: BridgeTitle }) {
  const queryClient = useQueryClient();
  const [presetId, setPresetId] = useState<MasteringPresetId>("loop-1080p-h265");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const preset = masteringPreset(presetId);

  const assetsQ = useQuery({
    queryKey: ["mastering-assets", title.id],
    queryFn: () => listTitleAssets({ data: { titleId: title.id } }),
    retry: false,
    staleTime: 30_000,
  });
  const assets = assetsQ.data?.assets ?? [];
  const masters = assets.filter((a) => a.kind === "master");
  // Current master = the one the title points at (master_key, sealed
  // variant included), never simply the largest old upload.
  const master =
    masters.find((a) => a.key && title.masterKey && (a.key === title.masterKey || title.masterKey.startsWith(`${a.key}.verified/`))) ??
    masters[0];
  const copies = assets.filter((a) => a.kind === "streaming_copy");
  // Loop prefers a suitable copy; report that one, not an old heavy one.
  const copy =
    copies.find(
      (a) =>
        masteringStatus({ masterByteSize: 1, streamingCopyByteSize: a.byteSize, runtimeMinutes: title.runtimeMinutes }) ===
        "copy-ready",
    ) ?? copies.sort((x, y) => (y.byteSize ?? 0) - (x.byteSize ?? 0))[0];
  const status = masteringStatus({
    masterByteSize: master?.byteSize ?? null,
    streamingCopyByteSize: copy?.byteSize ?? null,
    runtimeMinutes: title.runtimeMinutes,
  });
  const masterMbps = masterBitrateMbps(master?.byteSize ?? null, title.runtimeMinutes);
  const estimate = estimatedOutputBytes(preset, title.runtimeMinutes);

  async function downloadMaster() {
    if (!master) return;
    setBusy("master");
    setError(null);
    try {
      const signed = await requestAssetDownload({ data: { assetId: master.id } });
      window.open(signed.url, "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Master download failed");
    } finally {
      setBusy(null);
    }
  }

  const statusLine =
    status === "copy-ready"
      ? `✓ Streaming copy ready (${gb(copy?.byteSize)}) — Loop plays it first. Nothing to do.`
      : status === "copy-unsuitable"
        ? `⚠ Streaming copy is not suitable for Loop playback (${gb(copy?.byteSize)}). Master a correct one below.`
        : status === "needs-copy"
          ? "Streaming copy missing — this is why playback buffers. Master one below."
          : "No master uploaded yet — mastering starts after the master is Ready.";

  return (
    <section aria-label={`Mastering ${title.name}`} className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={`/title/${title.id}`} className="text-sm font-semibold hover:underline">{title.name}</a>
        <span className="text-xs text-muted">
          {title.language} · {title.runtimeMinutes ?? "—"} min · Master {gb(master?.byteSize)}
          {masterMbps ? ` · ~${masterMbps.toFixed(0)} Mbps` : ""}
        </span>
      </div>
      {assetsQ.isPending ? <p className="text-sm text-muted">Checking assets…</p> : null}
      {assetsQ.isError ? <p role="alert" className="text-sm text-accent">Asset status unavailable.</p> : null}
      {!assetsQ.isPending && !assetsQ.isError ? (
        <p className={status === "copy-ready" ? "text-sm text-muted" : "text-sm font-medium"}>{statusLine}</p>
      ) : null}

      {status !== "copy-ready" && status !== "no-master" ? (
        <div className="space-y-3">
          <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
            Streaming quality
            <select
              value={presetId}
              onChange={(e) => setPresetId(e.target.value as MasteringPresetId)}
              className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm normal-case tracking-normal text-fg"
            >
              {MASTERING_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
          <p className="text-xs text-muted">
            {preset.detail} Output ≈ {gb(estimate)} · file: {streamingCopyFileName(title.name, preset)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={downloadMaster} disabled={!master || busy !== null}>
              {busy === "master" ? "Signing…" : "1 · Download master"}
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                downloadTextFile(
                  `master-${streamingCopyFileName(title.name, preset).replace(/\.mp4$/, "")}.command`,
                  masteringScript({ titleName: title.name, preset, platform: "mac" }),
                )
              }
            >
              2 · Script (Mac)
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                downloadTextFile(
                  `master-${streamingCopyFileName(title.name, preset).replace(/\.mp4$/, "")}.bat`,
                  masteringScript({ titleName: title.name, preset, platform: "windows" }),
                )
              }
            >
              2 · Script (Windows)
            </Button>
            <a
              href={`/title/${title.id}`}
              className="inline-flex h-11 min-h-11 items-center justify-center rounded-full border border-line-strong bg-surface px-5 text-sm font-semibold text-fg hover:bg-accent-soft"
            >
              3 · Upload streaming copy →
            </a>
            <Button
              variant="ghost"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["mastering-assets", title.id] })}
            >
              Refresh status
            </Button>
          </div>
          <p className="text-xs text-muted">
            Mac: open Terminal, type <code>bash </code> then drag the downloaded .command file into Terminal and
            press Enter (downloaded scripts have no execute permission). If the master opens as video instead of
            downloading, right-click it → Save video as. ffmpeg free install:{" "}
            <code>brew install ffmpeg</code>. Script auto-finds the master in its folder — no typing.
          </p>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-accent">{error}</p> : null}
    </section>
  );
}
