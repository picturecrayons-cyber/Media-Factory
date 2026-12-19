import { useQuery } from "@tanstack/react-query";
import { listOwnChannelStatus, type ChannelBoardTitle } from "@/lib/bridge/channel-listings";

/** Creator/Studio/owner view: where each film is listed. */
export function MyChannelStatus() {
  const statusQ = useQuery({
    queryKey: ["own-channel-status"],
    queryFn: () => listOwnChannelStatus(),
    retry: 1,
  });
  if (statusQ.isPending) return null;
  if (statusQ.isError || !statusQ.data.available || !statusQ.data.titles.length) return null;
  return (
    <section className="space-y-3" aria-label="Where my films are listed">
      <h3 className="font-display text-xl font-semibold">Where my films are listed</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {statusQ.data.titles.map((title: ChannelBoardTitle) => (
          <article key={title.titleId} className="space-y-2 rounded-2xl border border-line bg-surface p-4">
            <p className="font-semibold">{title.name}</p>
            <p className="text-xs text-muted">
              Submission {title.completenessPercent}% complete
              {title.missing.length ? ` · Missing: ${title.missing.join(", ")}` : ""}
            </p>
            <ul className="space-y-1 text-sm">
              <li>Loop (public): {title.loopPublished ? "Published" : "Not published"}</li>
              <li>Buyers (private): {title.buyer.listed ? "Listed to approved buyers" : "Not listed"}</li>
              <li>Investors (private): {title.investor.listed ? "Listed to approved investors" : "Not listed"}</li>
              <li className="text-muted">{title.enquiryCount} channel enquir{title.enquiryCount === 1 ? "y" : "ies"} received</li>
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}
