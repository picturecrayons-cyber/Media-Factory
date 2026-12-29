import { useQuery } from "@tanstack/react-query";
import { listTitles } from "@/lib/bridge/titles";
import { listOwnChannelStatus } from "@/lib/bridge/channel-listings";
import { StatusBadge, hierarchy } from "@/components/bridge/ia-clarity";
import { isObviousTestTitle } from "@/lib/bridge/test-title";
import type { BridgeActor } from "@/lib/bridge/session";

/**
 * Film status on the dashboard landing itself (Abijith, 2026-12-19):
 * status ariyam landing-il thanne, pages eduthu alla. One intelligent
 * summary per film — where it stands, what is missing, where it is
 * listed, and the single next step with who acts. Plain words only;
 * internal gate names never reach the owner.
 */

function plainStatus(status: string): string {
  switch (status) {
    case "DRAFT":
    case "UPLOADING":
    case "PREPARING":
      return "Preparing your film";
    case "QC_REVIEW":
    case "RIGHTS_REVIEW":
      return "With Bridge for review";
    case "LICENSING_READY":
      return "Ready for licensing";
    case "LIVE_FOR_BUYERS":
      return "Live for buyers";
    case "IN_NEGOTIATION":
      return "In discussion";
    case "LICENSED":
      return "Licensed";
    case "DELIVERED":
      return "Delivered";
    case "REJECTED":
      return "Returned for correction";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    default:
      return "With Bridge";
  }
}

function nextStep(
  status: string,
  missing: string[],
  agreementPending: boolean,
): { text: string; yours: boolean } {
  if (status === "DRAFT") return { text: "Next: start uploading your film files.", yours: true };
  if (status === "UPLOADING" || status === "PREPARING")
    return {
      text: missing.length
        ? `Next: add ${missing.slice(0, 2).join(" and ")}.`
        : "Next: finish uploading, then submit for review.",
      yours: true,
    };
  if (status === "REJECTED" || status === "CHANGES_REQUESTED")
    return { text: "Bridge returned this — open the film, fix what was asked, and resubmit.", yours: true };
  if (status === "LICENSED" || status === "DELIVERED" || status === "LIVE_FOR_BUYERS")
    return { text: "Nothing to do — Bridge will notify you of enquiries.", yours: false };
  // In review, the owner may be the one holding things up: an agreement
  // Bridge sent still needs their signature. Never tell them to just wait.
  if (missing.length)
    return { text: `Next: add ${missing.slice(0, 2).join(" and ")}.`, yours: true };
  if (agreementPending)
    return {
      text: "Next: open the film and check your agreement — sign it if Bridge has sent it.",
      yours: true,
    };
  return { text: "Bridge is reviewing and will notify you of the next step.", yours: false };
}

/**
 * Stage separations (Abijith, 2026-12-19): draft ethokke, submission
 * ethokke, under review ethokke, licensed ethokke — separate sections
 * with counts, so a user with many films understands fast. Journey
 * order; empty stages hide. Plain words only.
 */
const STAGES = [
  { id: "draft", heading: "Drafts", caption: "Not submitted yet — finish uploading when you are ready.", statuses: ["DRAFT"] },
  { id: "submitted", heading: "Submitted", caption: "Sent to Bridge — files are being completed.", statuses: ["UPLOADING", "PREPARING"] },
  { id: "under-review", heading: "Under review by Bridge", caption: "Bridge is checking your film, rights and agreement.", statuses: ["QC_REVIEW", "RIGHTS_REVIEW"] },
  { id: "licensed", heading: "Ready & licensed", caption: "Cleared, live for buyers, licensed or delivered.", statuses: ["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"] },
  { id: "returned", heading: "Returned — needs your fix", caption: "Bridge sent these back. Fix what was asked and resubmit.", statuses: ["REJECTED", "CHANGES_REQUESTED"] },
] as const;

function stageOf(status: string): string {
  return STAGES.find((stage) => (stage.statuses as readonly string[]).includes(status))?.id ?? "under-review";
}

export function FilmStatusCards({ actor }: { actor: BridgeActor }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId ?? null],
    queryFn: () => listTitles(),
    staleTime: 30_000,
    retry: 1,
  });
  const channelQ = useQuery({
    queryKey: ["own-channel-status", actor.userId, actor.organizationId ?? null],
    queryFn: () => listOwnChannelStatus(),
    retry: 1,
  });

  if (titlesQ.isPending) {
    return (
      <section aria-label="Your film status" aria-live="polite" className="mb-4 rounded-xl border border-line bg-surface p-4">
        <p className={hierarchy.label}>Your film status</p>
        <p className={`mt-1 ${hierarchy.caption}`}>Checking your films…</p>
      </section>
    );
  }
  if (titlesQ.isError && !titlesQ.data) {
    return (
      <section aria-label="Your film status" className="mb-4 rounded-xl border border-line bg-surface p-4">
        <p className={hierarchy.label}>Your film status</p>
        <p role="alert" className="mt-1 text-sm text-muted">
          We couldn’t load your films. Your records have not been changed.
        </p>
        <button type="button" onClick={() => void titlesQ.refetch()} className="mt-3 min-h-10 text-sm font-semibold text-accent underline-offset-4 hover:underline">
          Retry loading films
        </button>
      </section>
    );
  }
  const allTitles = (titlesQ.data?.titles ?? []).filter((t) => !t.archivedAt);
  // Dashboard cleanup: obvious test/internal titles never clutter the
  // landing. They stay in Studio Titles; nothing is deleted or archived.
  const hiddenTestCount = allTitles.filter((t) => isObviousTestTitle(t.name)).length;
  const channelById = new Map(
    (channelQ.data?.available ? channelQ.data.titles : []).map((t) => [t.titleId, t]),
  );
  // Real films first, and the film waiting on the owner's agreement
  // signature before everything else — that is the first click.
  const rank = (t: (typeof allTitles)[number]) => {
    const channel = channelById.get(t.id);
    const agreementWaiting =
      (t.status === "RIGHTS_REVIEW" || t.status === "QC_REVIEW") &&
      channel !== undefined &&
      !channel.gates.legalApproved &&
      channel.missing.length === 0;
    if (agreementWaiting) return 0;
    if (t.status === "RIGHTS_REVIEW" || t.status === "QC_REVIEW") return 1;
    if (t.status === "LICENSING_READY" || t.status === "LIVE_FOR_BUYERS") return 2;
    return 3;
  };
  const titles = allTitles
    .filter((t) => !isObviousTestTitle(t.name))
    .sort((a, b) => rank(a) - rank(b));
  if (!titles.length) {
    return (
      <section aria-label="Your film status" className="mb-5 rounded-xl border border-line bg-surface p-4">
        <h2 className="font-display text-xl font-semibold">Your film status</h2>
        <p className="mt-1 text-sm text-muted">
          {hiddenTestCount > 0
            ? "No submitted films are currently shown here. Internal test titles are kept out of your creator dashboard."
            : "No film records yet. Create a film record to begin your submission."}
        </p>
        <a href="/submit-film" className={`mt-3 inline-flex min-h-10 items-center ${hierarchy.secondary}`}>
          Create film record →
        </a>
      </section>
    );
  }

  return (
    <section aria-label="Your film status" className="mb-5">
      <h2 className="mt-0.5 font-display text-xl font-semibold">
        {titles.length === 1 ? "Where your film stands" : `Where your ${titles.length} films stand`}
      </h2>
      {hiddenTestCount > 0 ? <p className={hierarchy.caption}>{hiddenTestCount} test title{hiddenTestCount === 1 ? "" : "s"} hidden.</p> : null}
      <nav aria-label="Films by stage" className="mt-3 flex flex-wrap gap-2">
        {STAGES.map((stage) => {
          const count = titles.filter((t) => stageOf(t.status) === stage.id).length;
          if (!count) return null;
          return (
            <a key={stage.id} href={`#film-stage-${stage.id}`} className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
              {stage.heading} · {count}
            </a>
          );
        })}
      </nav>
      {STAGES.map((stage) => {
        const groupTitles = titles.filter((t) => stageOf(t.status) === stage.id);
        if (!groupTitles.length) return null;
        // Ready & licensed = completed work: collapsed by default so
        // films still needing action own the front of the dashboard.
        const completedStage = stage.id === "licensed";
        const stageBody = (
          <>
            <p className={hierarchy.caption}>{stage.caption}</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {groupTitles.map((title) => {
          const channel = channelById.get(title.id);
          const missing = channel?.missing ?? [];
          const step = nextStep(title.status, missing, !channel?.gates.legalApproved);
          // Channel status pending/unavailable is unknown, not "not listed":
          // a published film must never be shown as unlisted.
          const listed = channelQ.isPending && !channel
            ? "Checking listing status…"
            : channelQ.isError && !channel
              ? "Listing status is temporarily unavailable."
              : !channel
                ? "Listing status has not been provided."
                : channel.loopPublished
              ? "Published on Crayons Loop"
              : channel.buyer.listed || channel.investor.listed
                ? "Being shown to the right audience"
                : "Not listed yet — after review and agreement";
          return (
            <article key={title.id} className="flex flex-col rounded-xl border border-line bg-surface p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate font-display text-lg font-semibold">{title.name}</h3>
                  <p className="text-xs text-muted">
                    {title.language}
                    {title.year ? ` · ${title.year}` : ""}
                    {title.runtimeMinutes ? ` · ${title.runtimeMinutes} min` : ""}
                  </p>
                </div>
                <StatusBadge status={title.status} label={plainStatus(title.status)} />
              </div>

              {channel && channel.completenessPercent < 100 ? (
                <div className="mt-3">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>Files received</span>
                    <span className="font-semibold text-fg">{channel.completenessPercent}%</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-elevated" role="progressbar" aria-label={`${title.name} submission completeness`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={channel.completenessPercent}>
                    <div className="h-full rounded-full bg-accent" style={{ width: `${channel.completenessPercent}%` }} />
                  </div>
                  {missing.length ? (
                    <p className="mt-1.5 text-xs text-muted">Missing: {missing.join(", ")}</p>
                  ) : null}
                </div>
              ) : null}

              <ul className="mt-3 space-y-1 text-sm">
                <li className="text-muted">{listed}</li>
                {channelQ.isError && !channel ? (
                  <li>
                    <button type="button" onClick={() => void channelQ.refetch()} className="text-xs font-semibold text-accent underline-offset-4 hover:underline">
                      Retry listing status
                    </button>
                  </li>
                ) : null}
                {channel && channel.enquiryCount > 0 ? (
                  <li className="text-muted">
                    {channel.enquiryCount} enquir{channel.enquiryCount === 1 ? "y" : "ies"} received
                  </li>
                ) : null}
              </ul>

              <div className="mt-3 flex-1">
                <p className="rounded-lg bg-elevated px-3 py-2 text-sm leading-5 text-muted">{step.text.replace(/^Next:\s*/, "")}</p>
              </div>

              {title.id === titles.find((t) => rank(t) === 0)?.id ? (
                // Channel data cannot tell "sent, awaiting signature" from
                // "signed, awaiting legal approval", so never promise a
                // signing action here — the agreement page shows the truth.
                <a href={`/title/${title.id}`} className={`mt-4 self-start ${hierarchy.primary}`}>
                  Open film →
                </a>
              ) : (
                <a href={`/title/${title.id}`} className={`mt-4 self-start ${hierarchy.secondary}`}>
                  Open film →
                </a>
              )}
            </article>
          );
        })}
            </div>
          </>
        );
        return (
          <div key={stage.id} id={`film-stage-${stage.id}`} className="mt-5 scroll-mt-24">
            {completedStage ? (
              <details className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-2 [&::-webkit-details-marker]:hidden">
                  <h3 className="font-display text-base font-semibold text-muted">✓ {stage.heading}</h3>
                  <span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-muted">{groupTitles.length} completed — <span className="group-open:hidden">show</span><span className="hidden group-open:inline">hide</span></span>
                </summary>
                <div className="mt-2 opacity-80">{stageBody}</div>
              </details>
            ) : (
              <>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <h3 className="font-display text-base font-semibold">{stage.heading}</h3>
                  <span className="rounded-full border border-accent/50 px-2 py-0.5 text-[11px] font-semibold text-accent">{groupTitles.length}</span>
                </div>
                {stageBody}
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
