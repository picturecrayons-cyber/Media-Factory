import { useQuery } from "@tanstack/react-query";
import { listCreatorOwnershipClaims } from "@/lib/bridge/ownership-claims";

export function CreatorOwnershipClaims() {
  const query = useQuery({
    queryKey: ["bridge-creator-ownership-claims"],
    queryFn: () => listCreatorOwnershipClaims(),
    retry: 1,
  });
  return (
    <section aria-labelledby="ownership-claims-heading" className="rounded-2xl border border-line bg-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">Ownership claims</p>
      <h2 id="ownership-claims-heading" className="mt-1 font-display text-xl font-semibold">Titles linked to your account</h2>
      <p className="mt-2 text-sm text-muted">Claim summaries are shown separately from canonical title ownership. Pending claims do not grant title, asset or licensing access.</p>
      {query.isPending ? <p className="mt-3 text-sm text-muted">Loading ownership claims…</p> : null}
      {query.isError ? <p role="alert" className="mt-3 text-sm text-muted">Ownership claims could not be loaded. Retry after the service is available.</p> : null}
      {query.data?.claims.length ? (
        <ul className="mt-3 divide-y divide-line">
          {query.data.claims.map((claim) => (
            <li key={claim.submissionId} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">{claim.titleName} {claim.year ? `(${claim.year})` : ""}</p>
                <p className="text-xs text-muted">Title workflow: {claim.titleStatus.replaceAll("_", " ")} · Evidence: {claim.evidenceStatus.replaceAll("_", " ")}</p>
              </div>
              <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{claim.claimStatus.replaceAll("_", " ")}</span>
            </li>
          ))}
        </ul>
      ) : query.isSuccess ? <p className="mt-3 text-sm text-muted">No ownership claims are linked to this account.</p> : null}
    </section>
  );
}
