import { useQuery } from "@tanstack/react-query";
import { listOwnChannelStatus, type ChannelBoardTitle } from "@/lib/bridge/channel-listings";
import type { BridgeActor } from "@/lib/bridge/session";

/** Creator/Studio/owner view: where each film is listed. */
export function MyChannelStatus({ actor }: { actor: BridgeActor }) {
  const statusQ = useQuery({
    queryKey: ["own-channel-status", actor.userId, actor.organizationId ?? null],
    queryFn: () => listOwnChannelStatus(),
    retry: 1,
  });
  if (statusQ.isPending) return null;
  if (statusQ.isError || !statusQ.data.available || !statusQ.data.titles.length) return null;
  return (
    <section className="space-y-3" aria-label="My films">
      <h3 className="font-display text-xl font-semibold">My films</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {statusQ.data.titles.map((title: ChannelBoardTitle) => (
          <article key={title.titleId} className="space-y-2 rounded-2xl border border-line bg-surface p-4">
            <p className="font-semibold">{title.name}</p>
            <p className="text-xs text-muted">
              Submission {title.completenessPercent}% complete
              {title.missing.length ? ` · Missing: ${title.missing.join(", ")}` : ""}
            </p>
            <ul className="space-y-1 text-sm">
              <li>{title.loopPublished ? "Published on Crayons Loop" : title.buyer.listed || title.investor.listed ? "Being shown to the right audience" : "With Bridge for review"}</li>
              <li className="text-muted">{title.enquiryCount} enquir{title.enquiryCount === 1 ? "y" : "ies"} received</li>
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}
