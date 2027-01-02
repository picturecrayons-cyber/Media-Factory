import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  decideChannelAccess,
  listChannelBoard,
  setChannelEnquiryStatus,
  setChannelListing,
  type ChannelAccessRequest,
  type ChannelBoardTitle,
  type ChannelEnquiry,
} from "@/lib/bridge/channel-listings";
import { StatusBadge } from "./ia-clarity";

type StatusFilter = "all" | "ready" | "blocked" | "published";

function nextAction(title: ChannelBoardTitle): { label: string; href: string } {
  if (title.missing.length) return { label: "Complete metadata", href: `/title/${title.titleId}` };
  if (!title.gates.rightsValid) return { label: "Resolve rights", href: `/title/${title.titleId}` };
  if (!title.gates.legalApproved) return { label: "Request legal approval", href: `/title/${title.titleId}` };
  if (!title.gates.qcPassed) return { label: "Run QC", href: `/title/${title.titleId}` };
  if (title.routing.ready && !title.loopPublished) return { label: "Review", href: `/title/${title.titleId}?tab=distribution` };
  if (title.routing.ready && !title.buyer.listed) return { label: "Publish Buyer Listing", href: `/title/${title.titleId}?tab=distribution` };
  if (title.routing.ready && !title.investor.listed) return { label: "Publish Investor Listing", href: `/title/${title.titleId}?tab=distribution` };
  return { label: "Open review", href: `/title/${title.titleId}` };
}

export function ChannelBoard() {
  const queryClient = useQueryClient();
  const boardQ = useQuery({ queryKey: ["channel-board"], queryFn: () => listChannelBoard(), retry: 1 });
  const [error, setError] = useState<string | null>(null);
  const [terms, setTerms] = useState<Record<string, string>>({});
  const [asks, setAsks] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["channel-board"] });
  const toggle = useMutation({
    mutationFn: (input: { title: ChannelBoardTitle; channel: "buyer" | "investor"; listed: boolean }) =>
      setChannelListing({
        data: {
          titleId: input.title.titleId,
          channel: input.channel,
          listed: input.listed,
          termsNote: (terms[`${input.title.titleId}:${input.channel}`] ?? input.title[input.channel].termsNote ?? "").trim(),
          askAmountPaise:
            input.channel === "investor"
              ? (asks[input.title.titleId] ?? (input.title.investor.askAmountPaise ? String(input.title.investor.askAmountPaise / 100) : ""))
                ? Math.round(Number(asks[input.title.titleId] ?? input.title.investor.askAmountPaise! / 100) * 100)
                : null
              : undefined,
        },
      }),
    onSuccess: () => { setError(null); void refresh(); },
    onError: () => setError("Could not update the listing. Please retry."),
  });
  const enquiryStatus = useMutation({
    mutationFn: (input: { enquiryId: string; status: "acknowledged" | "closed" }) => setChannelEnquiryStatus({ data: input }),
    onSuccess: () => { setError(null); void refresh(); },
    onError: () => setError("Could not update the enquiry. Please retry."),
  });
  const decide = useMutation({
    mutationFn: (input: { userId: string; channel: "buyer" | "investor"; decision: "approved" | "rejected" }) => decideChannelAccess({ data: input }),
    onSuccess: () => { setError(null); void refresh(); },
    onError: () => setError("Could not update channel access. Please retry."),
  });

  if (boardQ.isPending) return <p className="text-sm text-muted">Loading channel status…</p>;
  if (boardQ.isError) return <p role="alert" className="text-sm text-accent">Channels are temporarily unavailable. No status has been changed.</p>;
  const board = boardQ.data;
  if (!board.available) {
    return <section className="rounded-2xl border border-line bg-surface p-4">
      <h3 className="text-sm font-semibold">Channels unavailable</h3>
      <p className="mt-2 text-sm text-muted">The private channel data is not enabled. No listing or publication state is assumed.</p>
    </section>;
  }

  const counts = {
    blocked: board.titles.filter((t: ChannelBoardTitle) => !t.eligibility.eligible).length,
    live: board.titles.filter((t: ChannelBoardTitle) => t.loopPublished).length,
    ready: board.titles.filter((t: ChannelBoardTitle) => t.eligibility.eligible && !t.loopPublished).length,
    buyers: board.titles.filter((t: ChannelBoardTitle) => t.buyer.listed).length,
  };
  const visible = board.titles.filter((title: ChannelBoardTitle) => {
    const matchesSearch = title.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
    const matchesFilter =
      filter === "all" ||
      (filter === "ready" && title.eligibility.eligible && !title.loopPublished) ||
      (filter === "blocked" && !title.eligibility.eligible) ||
      (filter === "published" && title.loopPublished);
    return matchesSearch && matchesFilter;
  });
  const summary = [
    { key: "blocked", label: "Blocked", value: counts.blocked, filter: "blocked" as const },
    { key: "live", label: "Loop Live", value: counts.live, filter: "published" as const },
    { key: "ready", label: "Ready to Publish", value: counts.ready, filter: "ready" as const },
    { key: "buyers", label: "Buyer Listing", value: counts.buyers, filter: "all" as const },
  ];

  return <section className="space-y-4">
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {summary.map((item) => <button key={item.key} type="button" onClick={() => setFilter(item.filter)}
        className={`rounded-xl border p-3 text-left transition ${filter === item.filter ? "border-accent bg-elevated" : "border-line bg-surface hover:bg-elevated"}`}>
        <span className="block text-xs text-muted">{item.label}</span>
        <strong className="mt-1 block text-2xl tabular-nums">{item.value}</strong>
      </button>)}
    </div>

    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="Search films" value={search} onChange={(e) => setSearch(e.target.value)}
        placeholder="Search films…" className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 text-sm" />
      <select aria-label="Filter films" value={filter} onChange={(e) => setFilter(e.target.value as StatusFilter)}
        className="h-10 rounded-lg border border-line-strong bg-surface px-3 text-sm">
        <option value="all">All films</option><option value="ready">Ready</option>
        <option value="blocked">Blocked</option><option value="published">Published</option>
      </select>
    </div>

    {error ? <p role="alert" className="text-xs text-accent">{error}</p> : null}
    {board.hiddenCount ? <p className="text-xs text-muted">{board.hiddenCount} test or archived titles hidden from routing.</p> : null}

    <div className="space-y-2">
      {visible.map((title: ChannelBoardTitle) => {
        const packageComplete = title.missing.length === 0;
        const action = nextAction(title);
        const blockers = title.eligibility.blockers;
        return <article key={title.titleId} className="rounded-xl border border-line bg-surface p-3">
          <div className="flex items-start gap-3">
            <div aria-hidden="true" className="flex h-14 w-11 shrink-0 items-center justify-center rounded-md border border-line bg-elevated text-xs text-muted">
              {packageComplete ? "ART" : "—"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <a className="text-sm font-semibold hover:underline" href={`/title/${title.titleId}`}>{title.name}</a>
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${title.eligibility.eligible ? "bg-elevated text-fg" : "bg-elevated text-muted"}`}>
                  {title.loopPublished ? "Loop Live" : title.eligibility.eligible ? "Publishing Ready" : "Action required"}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted">{title.language}{title.year ? ` · ${title.year}` : ""}</p>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                <span>Loop: {title.loopPublished ? "Published" : "Not published"}</span>
                <span>Buyers: {title.buyer.listed ? "Listed" : "Not listed"}</span>
                <span>Investors: {title.investor.listed ? "Listed" : "Not listed"}</span>
                <span>YouTube: Not tracked</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-muted">Package: {packageComplete ? "Complete" : `Incomplete · ${title.missing.join(", ")}`}</span>
                <span className="text-[11px] text-muted">Publishing: {title.eligibility.eligible ? "Ready for routing" : "Blocked"}</span>
              </div>
              {!title.eligibility.eligible ? <p className="mt-2 text-xs text-muted">Missing: {blockers.join(" · ")}</p> : null}
              {title.eligibility.eligible ? (
                <a className="mt-3 inline-flex text-xs font-semibold text-accent hover:underline" href={action.href}>{action.label} →</a>
              ) : (
                <p className="mt-3 text-xs text-muted">Action unavailable · {blockers[0] ?? "Resolve the listed blockers first"}</p>
              )}
            </div>
          </div>

          {([ "buyer", "investor" ] as const).map((channel) => {
            const state = title[channel];
            const key = `${title.titleId}:${channel}`;
            return <details key={channel} className="mt-2 border-t border-line pt-2">
              <summary className="cursor-pointer text-xs font-semibold">{channel === "buyer" ? "Buyer listing controls" : "Investor listing controls"}</summary>
              <div className="mt-2 space-y-2">
                <input className="h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-xs"
                  placeholder={channel === "buyer" ? "Licensing terms note (optional)" : "Investment terms note (optional)"}
                  value={terms[key] ?? state.termsNote ?? ""}
                  onChange={(e) => setTerms((current) => ({ ...current, [key]: e.target.value }))} />
                {channel === "investor" ? <input className="h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-xs"
                  placeholder="Ask amount ₹ (optional)" inputMode="numeric"
                  value={asks[title.titleId] ?? (title.investor.askAmountPaise ? String(title.investor.askAmountPaise / 100) : "")}
                  onChange={(e) => setAsks((current) => ({ ...current, [title.titleId]: e.target.value }))} /> : null}
                <Button type="button" size="sm" variant={state.listed ? "outline" : "primary"}
                  disabled={toggle.isPending || (!state.listed && !title.eligibility.eligible)}
                  onClick={() => toggle.mutate({ title, channel, listed: !state.listed })}>
                  {state.listed ? `Unlist from ${channel}s` : title.eligibility.eligible ? `List to ${channel}s` : "Not eligible yet"}
                </Button>
                <p className="text-[11px] text-muted">Approved {channel} accounts only. Private listing.</p>
              </div>
            </details>;
          })}

          <details className="mt-3 border-t border-line pt-2">
            <summary className="cursor-pointer text-xs font-semibold">Readiness checklist</summary>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {[
                ["Rights", title.gates.rightsValid, title.gates.rightsValid ? "Valid grant" : "Valid rights grant required"],
                ["Legal", title.gates.legalApproved, title.gates.legalApproved ? "Approved" : "Legal approval required"],
                ["QC", title.gates.qcPassed, title.gates.qcPassed ? "Passed" : "QC pass required"],
                ["Metadata", title.missing.length === 0, title.missing.length ? `Missing: ${title.missing.join(", ")}` : "Required metadata complete"],
                ["Package", packageComplete, packageComplete ? "Required package assets exist" : "Poster/artwork or master film missing"],
                ["Bridge entitlement", false, "Not exposed by current Channels status data"],
                ["Loop readiness", title.eligibility.eligible, title.eligibility.eligible ? "Rights, legal, QC and package checks passed" : "Resolve the blockers above"],
                ["Buyer listing readiness", title.eligibility.eligible, title.eligibility.eligible ? (title.buyer.listed ? "Listed" : "Eligible; not listed") : "Blocked by film eligibility"],
                ["Investor listing readiness", title.eligibility.eligible, title.eligibility.eligible ? (title.investor.listed ? "Listed" : "Eligible; not listed") : "Blocked by film eligibility"],
                ["YouTube metadata readiness", false, "Not tracked by current Channels status data"],
              ].map(([label, ok, explanation]) => <div key={String(label)} className="rounded-lg border border-line p-2">
                <p className="text-xs font-semibold">{String(label)} · {ok ? "Complete" : "Needs review"}</p>
                <p className="mt-1 text-xs text-muted">{String(explanation)}</p>
              </div>)}
            </div>
            <p className="mt-2 text-[11px] text-muted">Technical diagnostics remain in title review. This checklist is read-only and does not grant approval or publish a title.</p>
            <p className="mt-2 text-[11px] text-muted">Last updated: {new Date(title.updatedAt).toLocaleString()}</p>
          </details>
        </article>;
      })}
      {!visible.length ? <p className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">No films match this search or filter.</p> : null}
    </div>

    {board.accessRequests.filter((r: ChannelAccessRequest) => r.status === "pending").length ? <details className="rounded-xl border border-line bg-surface p-3">
      <summary className="cursor-pointer text-sm font-semibold">Private channel access requests ({board.accessRequests.filter((r: ChannelAccessRequest) => r.status === "pending").length})</summary>
      <div className="mt-3 space-y-2">
        {board.accessRequests.filter((r: ChannelAccessRequest) => r.status === "pending").map((request: ChannelAccessRequest) =>
          <div key={`${request.userId}:${request.channel}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{request.displayName ?? request.email ?? request.userId} · {request.channel}</span>
            <span className="flex gap-2">
              <Button type="button" size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ userId: request.userId, channel: request.channel, decision: "approved" })}>Approve</Button>
              <Button type="button" size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ userId: request.userId, channel: request.channel, decision: "rejected" })}>Reject</Button>
            </span>
          </div>)}
      </div>
    </details> : null}

    {board.enquiries.length ? <details className="rounded-xl border border-line bg-surface p-3">
      <summary className="cursor-pointer text-sm font-semibold">Channel enquiries ({board.enquiries.length})</summary>
      <div className="mt-3 space-y-2">
        {board.enquiries.map((enquiry: ChannelEnquiry) => <div key={enquiry.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span><strong>{enquiry.titleName}</strong> · {enquiry.channel} · {enquiry.enquirerName ?? enquiry.enquirerEmail ?? "Account"}</span>
          <StatusBadge status={enquiry.status} />
          {enquiry.status === "new" ? <span className="flex gap-2">
            <Button type="button" size="sm" variant="outline" disabled={enquiryStatus.isPending} onClick={() => enquiryStatus.mutate({ enquiryId: enquiry.id, status: "acknowledged" })}>Acknowledge</Button>
            <Button type="button" size="sm" variant="outline" disabled={enquiryStatus.isPending} onClick={() => enquiryStatus.mutate({ enquiryId: enquiry.id, status: "closed" })}>Close</Button>
          </span> : enquiry.status === "acknowledged" ? <Button type="button" size="sm" variant="outline" disabled={enquiryStatus.isPending} onClick={() => enquiryStatus.mutate({ enquiryId: enquiry.id, status: "closed" })}>Close</Button> : null}
        </div>)}
      </div>
    </details> : null}
  </section>;
}
