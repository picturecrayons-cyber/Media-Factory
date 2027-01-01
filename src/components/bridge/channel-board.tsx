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

/**
 * Super Admin submissions inbox + channel controls.
 * One submission -> Super Admin -> Loop (public, Publish to Loop section
 * above) / Buyers (private) / Investors (private).
 */
export function ChannelBoard() {
  const queryClient = useQueryClient();
  const boardQ = useQuery({ queryKey: ["channel-board"], queryFn: () => listChannelBoard(), retry: 1 });
  const [error, setError] = useState<string | null>(null);
  const [terms, setTerms] = useState<Record<string, string>>({});
  const [asks, setAsks] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"all" | "ready" | "blocked" | "loop" | "buyer" | "investor">("all");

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
    onError: (e) => setError(e instanceof Error ? e.message : "Listing update failed"),
  });
  const enquiryStatus = useMutation({
    mutationFn: (input: { enquiryId: string; status: "acknowledged" | "closed" }) =>
      setChannelEnquiryStatus({ data: input }),
    onSuccess: () => { setError(null); void refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Enquiry update failed"),
  });
  const decide = useMutation({
    mutationFn: (input: { userId: string; channel: "buyer" | "investor"; decision: "approved" | "rejected" }) =>
      decideChannelAccess({ data: input }),
    onSuccess: () => { setError(null); void refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Access decision failed"),
  });

  if (boardQ.isPending) return <p className="text-sm text-muted">Loading submissions inbox…</p>;
  if (boardQ.isError) return <p role="alert" className="text-sm text-accent">Submissions inbox unavailable. No listing state is assumed.</p>;
  const board = boardQ.data;
  if (!board.available) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Submissions & Channels</h3>
        <p className="mt-2 text-sm text-muted">
          Private Buyer/Investor channel listings are not enabled yet — apply the channel listings
          migration, then this inbox will show every submission with Loop / Buyers / Investors controls.
        </p>
      </section>
    );
  }

  const pendingAccess = board.accessRequests.filter((r: ChannelAccessRequest) => r.status === "pending");
  const readyCount = board.titles.filter((title) => title.routing.ready).length;
  const blockedCount = board.titles.length - readyCount;
  const needle = search.trim().toLowerCase();
  const filteredTitles = board.titles.filter((title) => {
    const matchesSearch = !needle || [
      title.name, title.language, title.status, title.ownerName, title.ownerEmail,
    ].filter(Boolean).join(" ").toLowerCase().includes(needle);
    const matchesView =
      view === "all" ||
      (view === "ready" && title.routing.ready) ||
      (view === "blocked" && !title.routing.ready) ||
      (view === "loop" && title.loopPublished) ||
      (view === "buyer" && title.buyer.listed) ||
      (view === "investor" && title.investor.listed);
    return matchesSearch && matchesView;
  });

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
          Submissions Inbox & Channels
        </h3>
        <span className="text-[11px] text-muted">
          Creator/Studio → Super Admin → Loop (public) · Buyers (private) · Investors (private)
        </span>
      </div>
      {error ? <p role="alert" className="text-xs text-accent">{error}</p> : null}

      {pendingAccess.length ? (
        <div className="space-y-2 rounded-xl border border-line p-3">
          <p className="text-sm font-semibold">Private channel access requests ({pendingAccess.length})</p>
          {pendingAccess.map((request: ChannelAccessRequest) => (
            <div key={`${request.userId}:${request.channel}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                {request.displayName ?? request.email ?? request.userId}
                <span className="text-muted"> · {request.channel} · {request.email ?? ""}</span>
                {request.note ? <span className="block text-xs text-muted">{request.note}</span> : null}
              </span>
              <span className="flex gap-2">
                <Button type="button" size="sm" disabled={decide.isPending}
                  onClick={() => decide.mutate({ userId: request.userId, channel: request.channel, decision: "approved" })}>
                  Approve
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={decide.isPending}
                  onClick={() => decide.mutate({ userId: request.userId, channel: request.channel, decision: "rejected" })}>
                  Reject
                </Button>
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {board.hiddenCount ? (
        <p className="text-xs text-muted">
          {board.hiddenCount} test/archived title{board.hiddenCount === 1 ? "" : "s"} hidden — never routable to Loop, Buyers or Investors.
        </p>
      ) : null}
      {!board.titles.length ? <p className="text-sm text-muted">No submissions yet.</p> : null}
      {board.titles.length ? (
        <>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <input
              type="search"
              aria-label="Search films and owners"
              placeholder="Search film, language or owner…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-10 min-w-0 rounded-lg border border-line-strong bg-elevated px-3 text-sm"
            />
            <select
              aria-label="Filter channel mapping titles"
              value={view}
              onChange={(event) => setView(event.target.value as typeof view)}
              className="h-10 rounded-lg border border-line-strong bg-elevated px-3 text-sm"
            >
              <option value="all">All titles ({board.titles.length})</option>
              <option value="ready">Ready to route ({readyCount})</option>
              <option value="blocked">Blocked ({blockedCount})</option>
              <option value="loop">Published on Loop ({board.titles.filter((title) => title.loopPublished).length})</option>
              <option value="buyer">Listed to Buyers ({board.titles.filter((title) => title.buyer.listed).length})</option>
              <option value="investor">Listed to Investors ({board.titles.filter((title) => title.investor.listed).length})</option>
            </select>
          </div>
          <p className="text-xs text-muted">
            {filteredTitles.length} shown · {readyCount} ready to route · {blockedCount} blocked. Select a title below to map it to a private channel.
          </p>
        </>
      ) : null}
      {board.titles.length > 0 && filteredTitles.length === 0 ? (
        <p className="text-sm text-muted">No titles match this search or filter.</p>
      ) : null}
      {filteredTitles.map((title: ChannelBoardTitle) => (
        <article key={title.titleId} className="space-y-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                <a className="hover:underline" href={`/title/${title.titleId}`}>{title.name}</a>
              </p>
              <p className="text-xs text-muted">
                {title.language}{title.year ? ` · ${title.year}` : ""} · {title.status.replaceAll("_", " ")} ·
                Owner: {title.ownerName ?? title.ownerEmail ?? title.ownerAccountType} ·
                Metadata complete {title.completenessPercent}%
                {title.missing.length ? ` · Missing: ${title.missing.join(", ")}` : ""}
              </p>
              <p className="mt-1 text-xs text-muted">
{title.requestedChannels.length ? `Requested: ${title.requestedChannels.join(", ")} · ` : "Requested channels: not recorded · "}
                {title.routing.ready ? "Auto-check: READY TO ROUTE · " : `Not channel-eligible: ${title.eligibility.blockers.join("; ")} · `}Gates — Rights {title.gates.rightsValid ? "VALID" : "pending"} ·
                Legal {title.gates.legalApproved ? "approved" : "pending"} ·
                QC {title.gates.qcPassed ? "passed" : "pending"} · {title.badge.label}
              </p>
            </div>
            <span className="text-xs text-muted">{title.enquiryCount} enquir{title.enquiryCount === 1 ? "y" : "ies"}</span>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-line p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Loop · Public</p>
              <p className="mt-1 text-sm">{title.loopPublished ? "Published on Loop" : "Not published"}</p>
              <p className="text-xs text-muted">
                <a className="font-semibold text-accent hover:underline" href={`/title/${title.titleId}?tab=distribution`}>
                  Open Publish to Loop
                </a>{" "}
                — rights/QC/legal gates apply.
              </p>
            </div>
            {(["buyer", "investor"] as const).map((channel) => {
              const state = title[channel];
              const key = `${title.titleId}:${channel}`;
              return (
                <div key={channel} className="rounded-xl border border-line p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                    {channel === "buyer" ? "Buyers" : "Investors"} · Private
                  </p>
                  <p className="mt-1 text-sm">{state.listed ? "Listed privately" : "Not listed"}</p>
                  <input
                    className="mt-2 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-xs"
                    placeholder={channel === "buyer" ? "Licensing terms note (optional)" : "Investment terms note (optional)"}
                    value={terms[key] ?? state.termsNote ?? ""}
                    onChange={(e) => setTerms((current) => ({ ...current, [key]: e.target.value }))}
                  />
                  {channel === "investor" ? (
                    <input
                      className="mt-2 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-xs"
                      placeholder="Ask amount ₹ (optional)"
                      inputMode="numeric"
                      value={asks[title.titleId] ?? (title.investor.askAmountPaise ? String(title.investor.askAmountPaise / 100) : "")}
                      onChange={(e) => setAsks((current) => ({ ...current, [title.titleId]: e.target.value }))}
                    />
                  ) : null}
                  <Button
                    type="button" size="sm" variant={state.listed ? "outline" : "primary"}
                    className="mt-2" disabled={toggle.isPending || (!state.listed && !title.eligibility.eligible)}
                    onClick={() => toggle.mutate({ title, channel, listed: !state.listed })}
                  >
                    {state.listed ? `Unlist from ${channel}s` : title.eligibility.eligible ? `List to ${channel}s` : "Not eligible yet"}
                  </Button>
                  <p className="mt-1 text-[11px] text-muted">Approved {channel} accounts only. Never public.</p>
                </div>
              );
            })}
          </div>
        </article>
      ))}

      {board.enquiries.length ? (
        <div className="space-y-2 border-t border-line pt-3">
          <p className="text-sm font-semibold">Channel enquiries ({board.enquiries.length}) — unresolved first</p>
          {board.enquiries.map((enquiry: ChannelEnquiry) => (
            <div key={enquiry.id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                <strong className="text-fg">{enquiry.titleName}</strong> · {enquiry.channel} ·{" "}
                {enquiry.enquirerName ?? enquiry.enquirerEmail ?? "Account"} — {enquiry.message}
              </span>
              <StatusBadge status={enquiry.status} />
              {enquiry.status === "new" ? (
                <span className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={enquiryStatus.isPending}
                    onClick={() => enquiryStatus.mutate({ enquiryId: enquiry.id, status: "acknowledged" })}>
                    Acknowledge
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={enquiryStatus.isPending}
                    onClick={() => enquiryStatus.mutate({ enquiryId: enquiry.id, status: "closed" })}>
                    Close
                  </Button>
                </span>
              ) : enquiry.status === "acknowledged" ? (
                <Button type="button" size="sm" variant="outline" disabled={enquiryStatus.isPending}
                  onClick={() => enquiryStatus.mutate({ enquiryId: enquiry.id, status: "closed" })}>
                  Close
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
