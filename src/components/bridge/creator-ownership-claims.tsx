import { useQuery } from "@tanstack/react-query";
import { listCreatorOwnershipClaims } from "@/lib/bridge/ownership-claims";

export function CreatorOwnershipClaims() {
  const query = useQuery({
    queryKey: ["bridge-independent-title-claims"],
    queryFn: () => listCreatorOwnershipClaims(),
    retry: 1,
  });
  return (
    <section aria-labelledby="ownership-claims-heading" className="rounded-2xl border border-line bg-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">Ownership claims</p>
      <h2 id="ownership-claims-heading" className="mt-1 font-display text-xl font-semibold">Claims linked to your account</h2>
      <p className="mt-2 text-sm text-muted">Only your own claims and active Studio-organization claims are listed. A claim is not title ownership; title access and delivery remain separately authorized. Private legal documents and reviewer notes are never returned here.</p>
      {query.isPending ? <p className="mt-3 text-sm text-muted">Loading claim records…</p> : null}
      {query.isError ? <p role="alert" className="mt-3 text-sm text-muted">Claim records could not be loaded. Retry after the service is available.</p> : null}
      {query.data ? (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Total claims" value={query.data.counts.total} />
          <Metric label="Pending review" value={query.data.counts.pending} />
          <Metric label="Approved" value={query.data.counts.approved} />
          <Metric label="Needs information" value={query.data.counts.needsInformation} />
        </div>
      ) : null}
      {query.data?.claims.length ? (
        <ul className="mt-3 divide-y divide-line">
          {query.data.claims.map((claim) => (
            <li key={claim.claimId} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">{claim.titleName} {claim.year ? `(${claim.year})` : ""}</p>
                <p className="text-xs text-muted">Evidence: {claim.verifiedEvidenceCount} verified / {claim.evidenceCount} submitted · Canonical ownership unchanged</p>
              </div>
              <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{claim.status.replaceAll("_", " ")}</span>
            </li>
          ))}
        </ul>
      ) : query.isSuccess ? <p className="mt-3 text-sm text-muted">No claims are linked to this account.</p> : null}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div>;
}
