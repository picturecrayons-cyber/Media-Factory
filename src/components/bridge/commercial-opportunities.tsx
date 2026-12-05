import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  acceptCommercialInvitation,
  listMyCommercialOpportunities,
  submitCommercialEnquiry,
  submitCommercialOffer,
} from "@/lib/bridge/commercial-network";

export function CommercialOpportunities({ userId, participantType }: { userId: string; participantType: "BUYER" | "INVESTOR" }) {
  const qc = useQueryClient();
  const queryKey = ["bridge-commercial-opportunities", participantType, userId] as const;
  const opportunitiesQ = useQuery({
    queryKey,
    queryFn: () => listMyCommercialOpportunities(),
    retry: 1,
  });
  const accept = useMutation({
    mutationFn: (participantId: string) => acceptCommercialInvitation({ data: { participantId } }),
    onSuccess: () => { toast("Opportunity access activated"); void qc.invalidateQueries({ queryKey }); },
    onError: (error) => toast(error instanceof Error ? error.message : "Invitation could not be accepted"),
  });
  const enquiry = useMutation({
    mutationFn: ({ opportunityId, message }: { opportunityId: string; message: string }) =>
      submitCommercialEnquiry({ data: { opportunityId, message } }),
    onSuccess: () => toast("Enquiry submitted to Bridge"),
    onError: (error) => toast(error instanceof Error ? error.message : "Enquiry failed"),
  });
  const offer = useMutation({
    mutationFn: ({ opportunityId, terms }: { opportunityId: string; terms: Record<string, unknown> }) =>
      submitCommercialOffer({ data: { opportunityId, offerKind: "INITIAL", terms } }),
    onSuccess: () => toast("Offer submitted and recorded in negotiation history"),
    onError: (error) => toast(error instanceof Error ? error.message : "Offer failed"),
  });

  if (opportunitiesQ.isPending) return <p role="status" className="text-sm text-muted">Loading authorized commercial opportunities…</p>;
  if (opportunitiesQ.isError) return <p role="alert" className="rounded-sm border border-line p-4 text-sm">Commercial opportunities could not be loaded. {opportunitiesQ.error.message}</p>;
  const rows = opportunitiesQ.data?.opportunities ?? [];

  return (
    <section className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">{participantType === "BUYER" ? "Buyer network" : "Investor network"}</p>
        <h2 className="mt-1 font-display text-2xl font-semibold">Authorized opportunities</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted">Only opportunities individually invited to this account are shown. Access is revocable and may expire.</p>
      </div>
      {!rows.length ? <div className="rounded-sm border border-dashed border-line p-6 text-sm text-muted">No opportunities have been authorized for this account.</div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {rows.map((row) => <OpportunityCard key={row.participant_id} row={row} accept={accept} enquiry={enquiry} offer={offer} />)}
      </div>
    </section>
  );
}

type OpportunityRow = {
  id: string;
  opportunity_type: string;
  title_id: string | null;
  story_concept_submission_id: string | null;
  status: string;
  currency: string;
  commercial_summary: string;
  participant_id: string;
  participant_type: string;
  access_status: string;
  expires_at: string | null;
  opportunity_name: string | null;
};

function OpportunityCard({ row, accept, enquiry, offer }: {
  row: OpportunityRow;
  accept: { isPending: boolean; mutate: (id: string) => void };
  enquiry: { isPending: boolean; mutate: (value: { opportunityId: string; message: string }) => void };
  offer: { isPending: boolean; mutate: (value: { opportunityId: string; terms: Record<string, unknown> }) => void };
}) {
  const [message, setMessage] = useState("");
  const [terms, setTerms] = useState('{"commercialProposal":"Please share terms"}');
  const [showOffer, setShowOffer] = useState(false);
  const title = row.opportunity_name || (row.opportunity_type === "STORY_CONCEPT" ? "Story / Concept opportunity" : "Finished Film opportunity");
  return (
    <article className="space-y-3 rounded-sm border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div><h3 className="font-semibold">{title}</h3><p className="mt-1 text-xs text-muted">{row.opportunity_type.replaceAll("_"," ")} · {row.status}</p></div>
        <span className="rounded-sm border border-line px-2 py-1 text-xs">{row.access_status}</span>
      </div>
      {row.commercial_summary ? <p className="text-sm text-muted">{row.commercial_summary}</p> : null}
      {row.expires_at ? <p className="text-xs text-muted">Access expires {new Date(row.expires_at).toLocaleString("en-IN")}</p> : null}
      {row.access_status === "INVITED" ? (
        <button type="button" disabled={accept.isPending} onClick={() => accept.mutate(row.participant_id)} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Accept invitation</button>
      ) : row.access_status === "ACTIVE" ? (
        <div className="space-y-3 border-t border-line pt-3">
          <label className="block text-xs font-medium">Enquiry to the rights holder</label>
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={8000} rows={3} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Describe your interest or questions" />
          <button type="button" disabled={!message.trim() || enquiry.isPending} onClick={() => enquiry.mutate({ opportunityId: row.id, message: message.trim() })} className="rounded-sm border border-line px-3 py-2 text-sm">Submit enquiry</button>
          <button type="button" onClick={() => setShowOffer((value) => !value)} className="ml-2 text-sm text-accent underline">{showOffer ? "Hide offer" : "Make an offer"}</button>
          {showOffer ? <div className="space-y-2">
            <label className="block text-xs font-medium">Offer terms (JSON)</label>
            <textarea value={terms} onChange={(e) => setTerms(e.target.value)} rows={4} className="w-full rounded-sm border border-line bg-transparent p-2 font-mono text-xs" />
            <button type="button" disabled={offer.isPending} onClick={() => {
              try {
                const parsed: unknown = JSON.parse(terms);
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Offer terms must be a JSON object");
                offer.mutate({ opportunityId: row.id, terms: parsed as Record<string, unknown> });
              } catch (error) { toast(error instanceof Error ? error.message : "Invalid offer terms"); }
            }} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Submit initial offer</button>
          </div> : null}
        </div>
      ) : null}
      <p className="text-xs text-muted">Access does not grant title ownership, distribution rights, playback or delivery.</p>
    </article>
  );
}
