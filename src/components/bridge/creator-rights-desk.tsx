import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { listCreatorRightsPackages, submitCreatorRightsPackage } from "@/lib/bridge/creator-workspace";

type OwnedTitle = { id: string; name: string };

export function CreatorRightsDesk({ titles }: { titles: OwnedTitle[] }) {
  const queryClient = useQueryClient();
  const [titleId, setTitleId] = useState(titles[0]?.id ?? "");
  const [territories, setTerritories] = useState("WORLDWIDE");
  const [languages, setLanguages] = useState("Malayalam");
  const [media, setMedia] = useState("CRAYONS_LOOP, TVOD");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [exclusivity, setExclusivity] = useState<"EXCLUSIVE" | "NON_EXCLUSIVE">("NON_EXCLUSIVE");
  const [ownershipReference, setOwnershipReference] = useState("");
  const [agreementReference, setAgreementReference] = useState("");
  const [ownerShare, setOwnerShare] = useState("");
  const [distributorShare, setDistributorShare] = useState("");

  const packageQueries = useQueries({
    queries: titles.map((title) => ({
      queryKey: ["bridge-creator-rights-packages", title.id],
      queryFn: () => listCreatorRightsPackages({ data: { titleId: title.id } }),
      retry: 1,
    })),
  });

  const submit = useMutation({
    mutationFn: () => {
      if (!windowStart || !windowEnd) throw new Error("Select both rights dates.");
      return submitCreatorRightsPackage({ data: {
        titleId,
        territories: territories.split(",").map((item) => item.trim()).filter(Boolean),
        languages: languages.split(",").map((item) => item.trim()).filter(Boolean),
        media: media.split(",").map((item) => item.trim()).filter(Boolean),
        windowStart: new Date(windowStart + "T00:00:00.000Z").toISOString(),
        windowEnd: new Date(windowEnd + "T23:59:59.000Z").toISOString(),
        exclusivity,
        ownershipReference,
        agreementReference,
        rightsOwnerSharePct: Number(ownerShare),
        distributorSharePct: Number(distributorShare),
      } });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["bridge-creator-rights-packages", titleId] });
      setOwnershipReference("");
      setAgreementReference("");
    },
  });

  if (!titles.length) {
    return <p className="rounded-xl border border-line p-5 text-sm text-muted">Create a title before submitting its rights package.</p>;
  }

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
        <div>
          <h2 className="font-semibold">Submit ownership and rights details</h2>
          <p className="mt-1 text-sm text-muted">This records a DRAFT rights package. Legal review can begin only after the title enters RIGHTS_REVIEW and verified ownership/agreement documents are attached. This does not approve rights, authorize publication or grant buyer access.</p>
        </div>
        <label className="block text-sm">Title
          <select className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={titleId} onChange={(e) => setTitleId(e.target.value)}>
            {titles.map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Territories (comma-separated)<input className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={territories} onChange={(e) => setTerritories(e.target.value)}/></label>
          <label className="text-sm">Languages (comma-separated)<input className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={languages} onChange={(e) => setLanguages(e.target.value)}/></label>
          <label className="text-sm">Rights media (comma-separated)<input className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={media} onChange={(e) => setMedia(e.target.value)}/></label>
          <label className="text-sm">Exclusivity<select className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={exclusivity} onChange={(e) => setExclusivity(e.target.value as "EXCLUSIVE" | "NON_EXCLUSIVE")}><option value="NON_EXCLUSIVE">Non-exclusive</option><option value="EXCLUSIVE">Exclusive</option></select></label>
          <label className="text-sm">Rights start date<input type="date" className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={windowStart} onChange={(e) => setWindowStart(e.target.value)}/></label>
          <label className="text-sm">Rights end date<input type="date" className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)}/></label>
          <label className="text-sm">Rights-owner share (%)<input type="number" min="0" max="100" className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={ownerShare} onChange={(e) => setOwnerShare(e.target.value)}/></label>
          <label className="text-sm">Distributor share (%)<input type="number" min="0" max="100" className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={distributorShare} onChange={(e) => setDistributorShare(e.target.value)}/></label>
        </div>
        <label className="block text-sm">Ownership evidence reference
          <input className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={ownershipReference} onChange={(e) => setOwnershipReference(e.target.value)} placeholder="Reference to chain-of-title or ownership evidence"/>
        </label>
        <label className="block text-sm">Signed agreement reference
          <input className="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2" value={agreementReference} onChange={(e) => setAgreementReference(e.target.value)} placeholder="Reference to executed distribution agreement"/>
        </label>
        <p className="text-xs text-muted">These are document references, not file uploads. Attachments and secure legal-evidence storage remain a separate implementation requirement. Revenue shares must total 100%.</p>
        <button type="button" disabled={submit.isPending || !titleId} onClick={() => submit.mutate()} className="rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg disabled:opacity-50">{submit.isPending ? "Submitting…" : "Save rights package draft"}</button>
        {submit.isError ? <p role="alert" className="text-sm text-red-600">{submit.error.message}</p> : null}
        {submit.isSuccess ? <p role="status" className="text-sm text-muted">Rights package saved as DRAFT. Legal review remains pending.</p> : null}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Submitted rights packages</h2>
        {titles.map((title, index) => {
          const query = packageQueries[index];
          return (
            <article key={title.id} className="rounded-xl border border-line bg-surface p-4">
              <h3 className="font-medium">{title.name}</h3>
              {query.isPending ? <p className="mt-2 text-xs text-muted">Loading rights status…</p> :
                query.isError ? <p role="alert" className="mt-2 text-xs text-muted">Rights status could not be loaded.</p> :
                query.data.packages.length ? (
                  <ul className="mt-2 space-y-2">
                    {query.data.packages.map((item) => (
                      <li key={item.id} className="rounded-lg border border-line p-3 text-xs">
                        <p className="font-semibold">{item.status} · {item.exclusivity.replaceAll("_", " ")}</p>
                        <p className="mt-1 text-muted">{item.territories.join(", ")} · {item.languages.join(", ")} · {item.media.join(", ")}</p>
                        <p className="mt-1 text-muted">Window: {new Date(item.windowStart).toLocaleDateString("en-IN")} – {new Date(item.windowEnd).toLocaleDateString("en-IN")}</p>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-xs text-muted">No rights package submitted.</p>}
            </article>
          );
        })}
      </section>
    </div>
  );
}
