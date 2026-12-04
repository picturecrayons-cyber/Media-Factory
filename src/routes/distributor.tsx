import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { listMyDistributorRelationships, submitTitleRelationshipClaim } from "@/lib/bridge/relationships";

export const Route = createFileRoute("/distributor")({ component: Distributor });

function Distributor() {
  const qc = useQueryClient();
  const [titleId, setTitleId] = useState("");
  const [legalName, setLegalName] = useState("");
  const [territories, setTerritories] = useState("");
  const [agreementReference, setAgreementReference] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["distributor-relationships"], queryFn: () => listMyDistributorRelationships() });
  const submit = useMutation({
    mutationFn: () => submitTitleRelationshipClaim({
      data: {
        titleId: titleId.trim(),
        relationshipType: "DISTRIBUTOR",
        partyLegalName: legalName.trim(),
        agreementReference: agreementReference.trim() || undefined,
        territoryCodes: territories.split(",").map((v) => v.trim().toUpperCase()).filter(Boolean),
        languageCodes: [],
        platforms: [],
        evidenceDocumentIds: [],
        exclusivity: "NOT_GRANTED",
      },
    }),
    onSuccess: async () => {
      setNotice("Submitted for independent Legal Reviewer verification. No distribution rights or Loop publication are granted by submission.");
      setTitleId("");
      setAgreementReference("");
      await qc.invalidateQueries({ queryKey: ["distributor-relationships"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Submission failed"),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    submit.mutate();
  }

  return (
    <RequireBridge allow="distributor">
      {(actor) => (
        <BridgeShell actor={actor} title="Distributor workspace">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <section className="rounded-2xl border border-line bg-surface p-5">
              <h2 className="text-lg font-semibold">Submit a title relationship</h2>
              <p className="mt-1 text-sm text-muted">A distributor mandate is a claim for legal review, not an active license. Only a Legal Reviewer can verify or reject it.</p>
              <form className="mt-5 space-y-3" onSubmit={onSubmit}>
                <label className="block text-sm font-medium">Bridge title ID
                  <input required minLength={8} value={titleId} onChange={(e) => setTitleId(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-bg px-3" placeholder="Paste the Bridge title ID" />
                </label>
                <label className="block text-sm font-medium">Distributor legal name
                  <input required minLength={2} maxLength={240} value={legalName} onChange={(e) => setLegalName(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-bg px-3" placeholder="Registered legal entity name" />
                </label>
                <label className="block text-sm font-medium">Territory codes
                  <input value={territories} onChange={(e) => setTerritories(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-bg px-3" placeholder="IN, AE, GB (optional)" />
                </label>
                <label className="block text-sm font-medium">Agreement reference
                  <input value={agreementReference} onChange={(e) => setAgreementReference(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-bg px-3" placeholder="Reference only; upload evidence separately" />
                </label>
                <Button type="submit" disabled={submit.isPending || !titleId.trim() || legalName.trim().length < 2} className="w-full">
                  {submit.isPending ? "Submitting…" : "Submit for legal review"}
                </Button>
                {notice ? <p role="status" className="text-sm text-muted">{notice}</p> : null}
              </form>
            </section>
            <section className="rounded-2xl border border-line bg-surface p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Organization relationships</h2>
                <Button type="button" variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>Refresh</Button>
              </div>
              {query.isPending ? <p className="mt-4 text-sm text-muted">Loading relationships…</p> : null}
              {query.isError ? <p role="alert" className="mt-4 text-sm text-muted">Could not load distributor relationships.</p> : null}
              {query.data?.relationships.length === 0 ? <p className="mt-4 text-sm text-muted">No title relationships submitted by this organization yet.</p> : null}
              <ul className="mt-4 divide-y divide-line">
                {query.data?.relationships.map((item) => (
                  <li key={item.id} className="py-3">
                    <p className="font-medium">{item.title_name}</p>
                    <p className="mt-1 text-xs text-muted">{item.title_id}</p>
                    <p className="mt-1 text-sm">{item.party_legal_name} · {item.relationship_status.replaceAll("_", " ")}</p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
