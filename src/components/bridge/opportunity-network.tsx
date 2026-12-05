import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  createOpportunityOffer,
  listMyOpportunityEnquiries,
  submitOpportunityEnquiry,
} from "@/lib/bridge/opportunity-network";
import {
  listAuthorizedCommercialOpportunities,
  listOpportunityNegotiationThread,
  listMyOpportunityAgreements,
  respondToOpportunityOffer,
  submitOpportunityCounteroffer,
} from "@/lib/bridge/opportunity-negotiation";

type Audience = "BUYER" | "INVESTOR";

export function OpportunityNetworkWorkspace({ userId, audience }: { userId: string; audience: Audience }) {
  const qc = useQueryClient();
  const opportunitiesKey = ["bridge-authorized-opportunities", audience, userId] as const;
  const enquiriesKey = ["bridge-opportunity-enquiries", userId] as const;
  const opportunitiesQ = useQuery({ queryKey: opportunitiesKey, queryFn: () => listAuthorizedCommercialOpportunities(), retry: 1 });
  const enquiriesQ = useQuery({ queryKey: enquiriesKey, queryFn: () => listMyOpportunityEnquiries(), retry: 1 });
  const submitOffer = useMutation({
    mutationFn: ({ enquiryId, terms }: { enquiryId: string; terms: Record<string, unknown> }) =>
      createOpportunityOffer({ data: { enquiryId, terms } }),
    onSuccess: (_result, variables) => {
      toast("Initial offer submitted");
      void qc.invalidateQueries({ queryKey: ["bridge-opportunity-thread", variables.enquiryId] });
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Offer could not be submitted"),
  });
  if (opportunitiesQ.isPending || enquiriesQ.isPending) return <p role="status" className="text-sm text-muted">Loading authorized {audience.toLowerCase()} opportunities…</p>;
  if (opportunitiesQ.isError || enquiriesQ.isError) return <p role="alert" className="rounded-sm border border-line p-4 text-sm">Opportunity data is unavailable. {opportunitiesQ.error?.message ?? enquiriesQ.error?.message}</p>;
  const opportunities = opportunitiesQ.data?.opportunities ?? [];
  const enquiries = enquiriesQ.data?.enquiries ?? [];
  const ownEnquiries = new Map<string, (typeof enquiries)[number]>();
  for (const enquiry of enquiries) if (!ownEnquiries.has(enquiry.opportunity_id)) ownEnquiries.set(enquiry.opportunity_id, enquiry);
  return (
    <section className="space-y-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">{audience === "BUYER" ? "Buyer network" : "Investor network"}</p>
        <h2 className="mt-1 font-display text-2xl font-semibold">Authorized opportunities</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted">This workspace shows only opportunities individually authorized for this account. Enquiries and negotiation history remain private to this counterparty and the rights holder.</p>
      </header>
      {!opportunities.length ? <div className="rounded-sm border border-dashed border-line p-6 text-sm text-muted">No opportunities have been authorized for this account.</div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {opportunities.map((opportunity) => {
          const enquiry = ownEnquiries.get(opportunity.id);
          return <article key={opportunity.id} className="space-y-3 rounded-sm border border-line bg-surface p-4">
            <div className="flex items-start justify-between gap-3">
              <div><h3 className="font-semibold">{opportunity.title_name}</h3><p className="mt-1 text-xs text-muted">{opportunity.opportunity_kind.replaceAll("_"," ")} · {opportunity.publication_state.replaceAll("_"," ")}</p></div>
              <span className="rounded-sm border border-line px-2 py-1 text-xs">Authorized</span>
            </div>
            <p className="text-xs text-muted">{opportunity.language ?? "Language details pending"}{opportunity.year ? " · " + opportunity.year : ""}</p>
            {enquiry ? <div className="space-y-3 border-t border-line pt-3">
              <p className="text-sm">Your enquiry: <span className="font-medium">{enquiry.status}</span></p>
              {enquiry.owner_response ? <p className="rounded-sm bg-surface p-2 text-sm">Rights-holder response: {enquiry.owner_response}</p> : null}
              <NegotiationThread
                enquiryId={enquiry.id}
                actorId={userId}
                onCreateInitialOffer={(terms) => submitOffer.mutate({ enquiryId: enquiry.id, terms })}
                isCreatingOffer={submitOffer.isPending}
              />
            </div> : <EnquiryForm opportunityId={opportunity.id} userId={userId} audience={audience} />}
            <p className="border-t border-line pt-3 text-xs text-muted">Access does not grant title ownership, rights, playback, delivery, or Loop publication.</p>
          </article>;
        })}
      </div>
    </section>
  );
}

function EnquiryForm({ opportunityId, userId, audience }: { opportunityId: string; userId: string; audience: Audience }) {
  const qc = useQueryClient();
  const [message, setMessage] = useState("");
  const mutation = useMutation({
    mutationFn: () => submitOpportunityEnquiry({ data: { opportunityId, message } }),
    onSuccess: () => {
      toast("Enquiry submitted");
      setMessage("");
      void qc.invalidateQueries({ queryKey: ["bridge-opportunity-enquiries", userId] });
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Enquiry could not be submitted"),
  });
  return <div className="space-y-2 border-t border-line pt-3">
    <label className="block text-xs font-medium">{audience === "BUYER" ? "Buyer enquiry" : "Investor enquiry"}</label>
    <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={3} maxLength={10000} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Describe your interest and questions" />
    <button type="button" disabled={!message.trim() || mutation.isPending} onClick={() => mutation.mutate()} className="rounded-sm border border-line px-3 py-2 text-sm">Submit enquiry</button>
  </div>;
}

function NegotiationThread({ enquiryId, actorId, onCreateInitialOffer, isCreatingOffer }: {
  enquiryId: string;
  actorId: string;
  onCreateInitialOffer: (terms: Record<string, unknown>) => void;
  isCreatingOffer: boolean;
}) {
  const qc = useQueryClient();
  const [initialTerms, setInitialTerms] = useState('{"commercialProposal":"Initial offer","currency":"INR","amount":0,"territories":[],"languages":[],"rights":[],"termMonths":0,"exclusivity":"NON_EXCLUSIVE","conditions":[]}');
  const [counterTerms, setCounterTerms] = useState('{"commercialProposal":"Counteroffer","currency":"INR","amount":0,"territories":[],"languages":[],"rights":[],"termMonths":0,"exclusivity":"NON_EXCLUSIVE","conditions":[]}');
  const [showCounter, setShowCounter] = useState(false);
  const threadKey = ["bridge-opportunity-thread", enquiryId] as const;
  const threadQ = useQuery({ queryKey: threadKey, queryFn: () => listOpportunityNegotiationThread({ data: { enquiryId } }), retry: 1 });
  const agreementsQ = useQuery({ queryKey: ["bridge-opportunity-agreements", enquiryId], queryFn: () => listMyOpportunityAgreements({ data: { enquiryId } }), retry: 1 });
  const respond = useMutation({
    mutationFn: ({ offerId, decision }: { offerId: string; decision: "ACCEPT_IN_PRINCIPLE" | "REJECT" }) =>
      respondToOpportunityOffer({ data: { offerId, decision, note: decision === "REJECT" ? "Not accepted; please revise the proposal." : "Accepted in principle; subject to Legal agreement." } }),
    onSuccess: () => { toast("Offer response recorded"); void qc.invalidateQueries({ queryKey: threadKey }); },
    onError: (error) => toast(error instanceof Error ? error.message : "Offer response failed"),
  });
  const counter = useMutation({
    mutationFn: ({ parentOfferId, terms }: { parentOfferId: string; terms: Record<string, unknown> }) =>
      submitOpportunityCounteroffer({ data: { enquiryId, parentOfferId, terms } }),
    onSuccess: () => { toast("Counteroffer recorded"); setShowCounter(false); void qc.invalidateQueries({ queryKey: threadKey }); },
    onError: (error) => toast(error instanceof Error ? error.message : "Counteroffer failed"),
  });
  if (threadQ.isPending) return <p className="text-xs text-muted">Loading negotiation history…</p>;
  if (threadQ.isError) return <p role="alert" className="text-xs text-muted">Negotiation history unavailable.</p>;
  const offers = threadQ.data?.offers ?? [];
  const pending = [...offers].reverse().find((offer) => offer.offer_status === "SUBMITTED" && offer.proposer_user_id !== actorId);
  return <div className="space-y-2">
    <p className="text-xs font-semibold uppercase tracking-wider text-muted">Negotiation history</p>
    {!offers.length ? <div className="space-y-2">
      <label className="block text-xs font-medium">Initial commercial terms (JSON)</label>
      <textarea value={initialTerms} onChange={(event) => setInitialTerms(event.target.value)} rows={4} className="w-full rounded-sm border border-line bg-transparent p-2 font-mono text-xs" />
      <button type="button" disabled={isCreatingOffer} onClick={() => {
        try {
          const value: unknown = JSON.parse(initialTerms);
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Terms must be a JSON object");
          onCreateInitialOffer(value as Record<string, unknown>);
        } catch (error) { toast(error instanceof Error ? error.message : "Invalid offer terms"); }
      }} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Submit initial offer</button>
    </div> : null}
    {offers.map((offer) => <div key={offer.id} className="rounded-sm border border-line p-2 text-xs">
      <div className="flex justify-between gap-2"><span>Offer v{offer.version}</span><span>{offer.offer_status}</span></div>
      <p className="mt-1 text-muted">Submitted by {offer.proposer_role === "OWNER" ? "rights holder" : "your account"}</p>
      <pre className="mt-2 overflow-auto whitespace-pre-wrap text-[11px] text-muted">{JSON.stringify(offer.terms, null, 2)}</pre>
    </div>)}
    {pending ? <div className="flex flex-wrap gap-2">
      <button type="button" disabled={respond.isPending} onClick={() => respond.mutate({ offerId: pending.id, decision: "ACCEPT_IN_PRINCIPLE" })} className="rounded-sm border border-accent px-3 py-2 text-xs text-accent">Accept in principle</button>
      <button type="button" disabled={respond.isPending} onClick={() => respond.mutate({ offerId: pending.id, decision: "REJECT" })} className="rounded-sm border border-line px-3 py-2 text-xs">Reject</button>
      <button type="button" onClick={() => setShowCounter((value) => !value)} className="px-2 py-2 text-xs underline">Counteroffer</button>
    </div> : null}
    {showCounter && pending ? <div className="space-y-2">
      <label className="block text-xs font-medium">Counteroffer terms (JSON)</label>
      <textarea value={counterTerms} onChange={(event) => setCounterTerms(event.target.value)} rows={4} className="w-full rounded-sm border border-line bg-transparent p-2 font-mono text-xs" />
      <button type="button" disabled={counter.isPending} onClick={() => {
        try {
          const value: unknown = JSON.parse(counterTerms);
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Terms must be a JSON object");
          counter.mutate({ parentOfferId: pending.id, terms: value as Record<string, unknown> });
        } catch (error) { toast(error instanceof Error ? error.message : "Invalid terms"); }
      }} className="rounded-sm border border-accent px-3 py-2 text-xs text-accent">Submit counteroffer</button>
    </div> : null}
    {agreementsQ.isError ? <p role="alert" className="text-xs text-muted">Agreement status unavailable.</p> : null}
    {(agreementsQ.data?.agreements ?? []).map((agreement) => <div key={agreement.id} className="rounded-sm border border-line p-3 text-xs">
      <div className="flex justify-between gap-2"><strong>Agreement v{agreement.version}</strong><span>{agreement.agreement_status}</span></div>
      <p className="mt-1 text-muted">Signatures: {(agreement.signatures ?? []).map((signature) => signature.party + " " + signature.status).join(" · ") || "Not assigned"}</p>
      <p className="mt-1 text-muted">Legal approval is separate from offer acceptance. Execution remains blocked pending evidence verification.</p>
    </div>)}
  </div>;
}
