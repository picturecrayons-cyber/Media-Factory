import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";

export const Route = createFileRoute("/admin/ott-delivery")({ component: Page });

const stages = [
  {
    title: "1. Source and asset integrity",
    checks: [
      "Approved master identity, checksum, byte size and OCI object verification",
      "Poster, landscape artwork and thumbnail integrity",
      "Optional trailer, subtitle and caption assets recorded accurately",
    ],
  },
  {
    title: "2. Picture and audio validation",
    checks: [
      "FFprobe report: codec, profile, resolution, frame rate, aspect ratio and duration",
      "Audio tracks, language, channels, sample rate and sync",
      "Loudness and peak measurements reviewed by an authorised technical reviewer",
    ],
  },
  {
    title: "3. Streaming package",
    checks: [
      "Streaming renditions linked to the exact approved master version",
      "HLS playlist and every referenced segment verified",
      "DASH manifest and segments verified when enabled",
      "Audio and subtitle tracks verified in the package",
    ],
  },
  {
    title: "4. Playback and performance",
    checks: [
      "Start, pause, resume, seek, restart and session-expiry tests",
      "Web, Android, iOS and Android TV device/build evidence",
      "Startup time, rebuffer ratio, playback errors and quality switches measured",
      "Stable, constrained, changing-bandwidth and reconnect tests",
    ],
  },
  {
    title: "5. Security and delivery",
    checks: [
      "Signed playback, entitlement, territory, licence window and rental expiry",
      "Expired, revoked, unauthorised and cross-account access denied",
      "Byte-range, cache, CDN/origin, content type and private object access verified",
      "Final package manifest, object references, checksums and delivery timestamp recorded",
    ],
  },
] as const;

function Page() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="OTT Delivery">
          <DeskHeader
            desk="OTT Delivery"
            purpose="Technical delivery certification for Crayons Loop. This is separate from QC, Legal, rights and publication approval."
            whoNext="super_admin"
          />
          <div className="space-y-4">
            <section className="rounded-2xl border border-amber-500/40 bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-600">Certification status</p>
                  <h2 className="mt-1 text-2xl font-semibold">HOLD — not yet certified</h2>
                  <p className="mt-1 max-w-3xl text-sm text-muted">
                    This Preview page is the workflow shell. It does not create evidence, run technical tests or certify a title.
                    A title remains blocked until evidence-backed checks are implemented and independently verified.
                  </p>
                </div>
                <span className="rounded-full border border-amber-500/50 px-3 py-1 text-xs font-semibold text-amber-600">PREVIEW ONLY</span>
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-4">
              <h2 className="text-base font-semibold">Delivery certification stages</h2>
              <p className="mt-1 text-sm text-muted">
                Every item below requires recorded evidence tied to the current master and package version.
                A missing report, stale asset reference or failed test must keep delivery on HOLD or FAILED.
              </p>
              <div className="mt-4 space-y-3">
                {stages.map((stage) => (
                  <article key={stage.title} className="rounded-xl border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">{stage.title}</h3>
                      <span className="rounded-full border border-line px-2 py-1 text-[11px] font-semibold text-muted">NOT VERIFIED</span>
                    </div>
                    <ul className="mt-2 grid gap-2 text-sm text-muted md:grid-cols-2">
                      {stage.checks.map((check) => <li key={check} className="flex gap-2"><span aria-hidden="true">○</span><span>{check}</span></li>)}
                    </ul>
                  </article>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-4">
              <h2 className="text-base font-semibold">Existing mastering workflow</h2>
              <p className="mt-1 text-sm text-muted">
                Reuse the existing internal FFmpeg mastering tool and OCI asset pipeline. A streaming copy alone is not
                proof of a complete HLS/DASH package or successful playback certification.
              </p>
              <a href="/admin/mastering" className="mt-3 inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:bg-accent-soft">
                Open Mastering →
              </a>
            </section>

            <p className="text-xs text-muted">
              Technical certification cannot approve ownership, Legal evidence, rights grants, QC, curation or owner consent.
              Publishing must continue to enforce every independent gate. No Production records or settings are changed by this page.
            </p>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
