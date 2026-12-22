import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { BridgeActor } from "@/lib/bridge/session";
import {
  listPrivateListings,
  requestChannelAccess,
  submitChannelEnquiry,
  type PrivateListing,
} from "@/lib/bridge/channel-listings";

/**
 * Private B2B catalogue for approved buyer / investor accounts.
 * Unapproved accounts see only the access request — never the listings.
 */
export function PrivateListings({ channel, actor }: { channel: "buyer" | "investor"; actor: BridgeActor }) {
  const queryClient = useQueryClient();
  const listingsQ = useQuery({
    queryKey: ["private-listings", channel, actor.userId],
    queryFn: () => listPrivateListings({ data: { channel } }),
    retry: 1,
  });
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const request = useMutation({
    mutationFn: () => requestChannelAccess({ data: { channel } }),
    onSuccess: () => {
      setNotice("Access requested. Bridge will review it and notify you.");
      void queryClient.invalidateQueries({ queryKey: ["private-listings", channel] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Access request failed"),
  });
  const enquire = useMutation({
    mutationFn: (titleId: string) =>
      submitChannelEnquiry({ data: { titleId, channel, message: messages[titleId]?.trim() ?? "" } }),
    onSuccess: (_data, titleId) => {
      setNotice("Enquiry sent. Bridge will respond here.");
      setMessages((current) => ({ ...current, [titleId]: "" }));
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Enquiry failed"),
  });

  const label = channel === "buyer" ? "Private buyer listings" : "Private investor listings";
  if (listingsQ.isPending) return <p className="text-sm text-muted">Loading {label.toLowerCase()}…</p>;
  if (listingsQ.isError) return <p role="alert" className="text-sm text-accent">{label} unavailable right now.</p>;
  const data = listingsQ.data;

  return (
    <section className="space-y-3" aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-xl font-semibold">{label}</h3>
        <span className="text-[11px] uppercase tracking-wide text-muted">Private · approved accounts only</span>
      </div>
      <p className="rounded-xl border border-line bg-surface p-3 text-sm text-muted">
        {channel === "buyer"
          ? "Buyer catalogue access is review-based and has no blanket access fee. Licensing price, territory, language, media, rights window and delivery terms are quoted for each title and confirmed in the executed agreement."
          : "Investor workspace access is review-based and has no access fee. Any ask amount belongs to a specific approved opportunity; it is not a promise of investment return."}
      </p>
      {notice ? <p className="text-sm text-emerald-500">{notice}</p> : null}
      {error ? <p role="alert" className="text-sm text-accent">{error}</p> : null}

      {!data.available ? (
        <p className="rounded-xl border border-line p-4 text-sm text-muted">
          Private listings are not enabled yet. Bridge will notify you when they open.
        </p>
      ) : data.accessStatus !== "approved" ? (
        <div className="rounded-xl border border-line p-4">
          <p className="text-sm">
            {data.accessStatus === "pending"
              ? "Your access request is with Bridge. You will be notified when it is decided."
              : data.accessStatus === "rejected"
                ? "Private listing access was not approved for this account. You can request again or contact Bridge."
                : "Request access to see films available for your account."}
          </p>
          {data.accessStatus !== "pending" ? (
            <Button type="button" size="sm" className="mt-3" disabled={request.isPending} onClick={() => request.mutate()}>
              Request {channel} access
            </Button>
          ) : null}
        </div>
      ) : !data.listings.length ? (
        <p className="rounded-xl border border-line p-4 text-sm text-muted">
          No films are available for your account yet.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.listings.map((listing: PrivateListing) => (
            <article key={listing.titleId} className="space-y-2 rounded-2xl border border-line bg-surface p-4">
              <p className="font-semibold">{listing.name}</p>
              <p className="text-xs text-muted">
                {listing.language}
                {listing.year ? ` · ${listing.year}` : ""}
                {listing.runtimeMinutes ? ` · ${listing.runtimeMinutes} min` : ""}
              </p>
              {listing.headline ? <p className="text-sm">{listing.headline}</p> : null}
              <p className="line-clamp-4 text-sm text-muted">{listing.synopsis}</p>
              <p className={`text-xs font-semibold ${listing.badge.cleared ? "text-brand-blue" : "text-amber-500"}`}>
                {listing.badge.label}
              </p>
              {listing.termsNote ? <p className="text-xs text-muted">{listing.termsNote}</p> : null}
              {channel === "investor" && listing.askAmountPaise ? (
                <p className="text-sm">Ask: ₹{Math.round(listing.askAmountPaise / 100).toLocaleString("en-IN")}</p>
              ) : null}
              <textarea
                className="w-full rounded-lg border border-line-strong bg-elevated px-3 py-2 text-sm"
                rows={2}
                placeholder={channel === "buyer" ? "Licensing enquiry — territory, media, window…" : "Investment enquiry…"}
                value={messages[listing.titleId] ?? ""}
                onChange={(e) => setMessages((current) => ({ ...current, [listing.titleId]: e.target.value }))}
              />
              <Button
                type="button" size="sm"
                disabled={enquire.isPending || (messages[listing.titleId]?.trim().length ?? 0) < 4}
                onClick={() => enquire.mutate(listing.titleId)}
              >
                Send enquiry
              </Button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
