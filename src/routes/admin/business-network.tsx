import { useState, type FormEvent, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import {
  createBuyerProspect,
  listAdminBusinessNetwork,
  reviewDistributionInterestRequest,
  updateBuyerDealStatus,
  updateBuyerProspect,
} from "@/lib/bridge/business-network";

export const Route = createFileRoute("/admin/business-network")({ component: BusinessNetwork });

function BusinessNetwork() {
  return <RequireBridge allow="super_admin">{(actor) => <BridgeShell actor={actor} title="Business & Buyer Network"><BusinessNetworkBody /></BridgeShell>}</RequireBridge>;
}

function BusinessNetworkBody() {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [country, setCountry] = useState("");
  const [buyerType, setBuyerType] = useState("");
  const [contact, setContact] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["admin-business-network"], queryFn: () => listAdminBusinessNetwork(), retry: 1 });
  const refresh = async () => qc.invalidateQueries({ queryKey: ["admin-business-network"] });
  const create = useMutation({
    mutationFn: () => createBuyerProspect({ data: {
      name, officialWebsite: website, headquartersCountry: country, buyerType,
      publicContactEmail: contact, verificationNotes: notes,
      territories: [], preferredLanguages: [], licensingModels: [],
    }}),
    onSuccess: async () => { setName(""); setWebsite(""); setCountry(""); setBuyerType(""); setContact(""); setNotes(""); setError(null); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Buyer prospect could not be created."),
  });
  if (query.isPending) return <p className="p-6 text-sm text-muted">Loading business network records…</p>;
  if (query.isError || !query.data) return <section role="alert" className="rounded-2xl border border-line p-6"><p className="font-semibold">Business network unavailable.</p><p className="mt-1 text-sm text-muted">No empty queue or zero count is assumed. Retry the server query.</p><button className="mt-3 rounded border border-line px-3 py-2 text-sm" onClick={() => void query.refetch()}>Retry</button></section>;

  const data = query.data;
  return (
    <div className="space-y-8">
      <header className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Private Super Admin module</p>
        <h2 className="mt-1 font-display text-3xl font-semibold">Business & Buyer Network</h2>
        <p className="mt-2 max-w-3xl text-sm text-muted">Manage sourced buyer prospects, review non-binding distribution interest, and track buyer deal requests. No record here grants rights, payment, title ownership or Loop entitlement.</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-4">
          <Metric label="Buyer prospects" value={data.prospects.length}/>
          <Metric label="Distribution requests" value={data.requests.length}/>
          <Metric label="Buyer deal requests" value={data.deals.length}/>
          <Metric label="Website enquiries" value={data.enquiries.length}/>
        </div>
      </header>

      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
        <div><h3 className="font-display text-xl font-semibold">Add buyer prospect</h3><p className="mt-1 text-sm text-muted">New entries start UNVERIFIED. Record source evidence before marking a buyer verified.</p></div>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event: FormEvent) => { event.preventDefault(); create.mutate(); }}>
          <Field label="Buyer / distributor name"><input required minLength={2} maxLength={180} value={name} onChange={e=>setName(e.target.value)} className={fieldClass}/></Field>
          <Field label="Official website"><input type="url" value={website} onChange={e=>setWebsite(e.target.value)} placeholder="https://" className={fieldClass}/></Field>
          <Field label="Headquarters country"><input value={country} onChange={e=>setCountry(e.target.value)} className={fieldClass}/></Field>
          <Field label="Buyer type"><input value={buyerType} onChange={e=>setBuyerType(e.target.value)} placeholder="OTT / TV / Distributor" className={fieldClass}/></Field>
          <Field label="Public contact email"><input type="email" value={contact} onChange={e=>setContact(e.target.value)} className={fieldClass}/></Field>
          <Field label="Source / verification notes"><input value={notes} onChange={e=>setNotes(e.target.value)} maxLength={2000} className={fieldClass}/></Field>
          <div className="sm:col-span-2"><button disabled={create.isPending || name.trim().length<2} className="rounded-lg bg-fg px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">{create.isPending ? "Saving…" : "Add unverified prospect"}</button></div>
        </form>
        {error ? <p role="alert" className="text-sm text-accent">{error}</p> : null}
      </section>

      <section className="space-y-3">
        <SectionHeading title="Buyer prospect directory" description="Verification and outreach state are persisted with an audit record."/>
        {data.prospects.length ? data.prospects.map((p:any)=><ProspectRow key={p.id} prospect={p} onSaved={refresh}/>) : <Empty>No buyer prospects have been added.</Empty>}
      </section>

      <section className="space-y-3">
        <SectionHeading title="Distribution interest requests" description="Studio / title-owner requests are non-binding. Review actions do not grant distribution rights."/>
        {data.requests.length ? data.requests.map((r:any)=><RequestRow key={r.id} request={r} onSaved={refresh}/>) : <Empty>No distribution interest requests are recorded.</Empty>}
      </section>

      <section className="space-y-3">
        <SectionHeading title="Buyer deal room" description="Track request, review and negotiation. Paid or active licenses cannot be changed from this desk."/>
        {data.deals.length ? data.deals.map((d:any)=><DealRow key={d.id} deal={d} onSaved={refresh}/>) : <Empty>No buyer deal requests are recorded.</Empty>}
      </section>

      <section className="rounded-2xl border border-line p-5">
        <h3 className="font-display text-lg font-semibold">Website enquiries</h3>
        <p className="mt-1 text-sm text-muted">{data.enquiries.length} persisted enquiry records. Full assignment, notes and status management remains in the dedicated Enquiries module.</p>
        <a href="/admin/enquiries" className="mt-3 inline-flex text-sm font-semibold text-accent underline">Open Enquiries module →</a>
      </section>
    </div>
  );
}

const fieldClass="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg";
function Field({label,children}:{label:string;children:ReactNode}) { return <label className="block text-xs font-medium text-muted">{label}{children}</label>; }
function Metric({label,value}:{label:string;value:number}) { return <div className="rounded-xl border border-line p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>; }
function SectionHeading({title,description}:{title:string;description:string}) { return <div><h3 className="font-display text-xl font-semibold">{title}</h3><p className="mt-1 text-sm text-muted">{description}</p></div>; }
function Empty({children}:{children:ReactNode}) { return <div className="rounded-xl border border-dashed border-line p-5 text-sm text-muted">{children}</div>; }

function ProspectRow({prospect:p,onSaved}:{prospect:any;onSaved:()=>Promise<unknown>}) {
  const [verificationStatus,setVerificationStatus]=useState(p.verification_status);
  const [prospectStatus,setProspectStatus]=useState(p.prospect_status);
  const [notes,setNotes]=useState(p.verification_notes??"");
  const mutation=useMutation({mutationFn:()=>updateBuyerProspect({data:{prospectId:p.id,verificationStatus,prospectStatus,verificationNotes:notes}}),onSuccess:()=>void onSaved()});
  return <article className="rounded-xl border border-line bg-surface p-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{p.name}</h4><p className="mt-1 text-xs text-muted">{p.buyer_type??"Buyer"} · {p.headquarters_country??"Country not recorded"} · {p.source_name}</p>{p.official_website?<a className="mt-1 block text-xs text-accent underline" href={p.official_website} target="_blank" rel="noreferrer">Official website</a>:null}</div><span className="text-xs text-muted">{p.public_contact_email??"No public contact"}</span></div>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      <Field label="Verification"><select className={fieldClass} value={verificationStatus} onChange={e=>setVerificationStatus(e.target.value)}>{["UNVERIFIED","RESEARCHING","VERIFIED","REJECTED"].map(x=><option key={x}>{x}</option>)}</select></Field>
      <Field label="Prospect status"><select className={fieldClass} value={prospectStatus} onChange={e=>setProspectStatus(e.target.value)}>{["IMPORTED","RESEARCHING","CONTACTED","APPLIED","ACTIVE","INACTIVE","REJECTED"].map(x=><option key={x}>{x}</option>)}</select></Field>
      <Field label="Verification notes"><input className={fieldClass} value={notes} onChange={e=>setNotes(e.target.value)} maxLength={2000}/></Field>
    </div>
    <div className="mt-3 flex items-center gap-3"><button disabled={mutation.isPending} onClick={()=>mutation.mutate()} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">{mutation.isPending?"Saving…":"Save prospect"}</button>{mutation.isError?<span role="alert" className="text-xs text-accent">{mutation.error.message}</span>:null}</div>
  </article>;
}

function RequestRow({request:r,onSaved}:{request:any;onSaved:()=>Promise<unknown>}) {
  const [status,setStatus]=useState(r.status);
  const [note,setNote]=useState(r.reviewer_note??"");
  const mutation=useMutation({mutationFn:(next:string)=>reviewDistributionInterestRequest({data:{requestId:r.id,status:next as any,reviewerNote:note}}),onSuccess:()=>void onSaved()});
  return <article className="rounded-xl border border-line bg-surface p-4">
    <div className="flex flex-wrap justify-between gap-2"><div><h4 className="font-semibold">{r.title_name}</h4><p className="mt-1 text-xs text-muted">{r.owner_name} · {r.owner_email} · {r.target_platform}</p><p className="mt-2 text-xs text-muted">Territories: {r.territories.join(", ")} · Languages: {r.languages.join(", ")} · Models: {r.exploitation_types.join(", ")}</p></div><span className="text-xs font-semibold">{r.status}</span></div>
    {r.owner_notes?<p className="mt-2 text-sm text-muted">{r.owner_notes}</p>:null}
    <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]"><Field label="Reviewer note"><input className={fieldClass} value={note} onChange={e=>setNote(e.target.value)} maxLength={2000}/></Field><Field label="Update status"><select className={fieldClass} value={status} onChange={e=>setStatus(e.target.value)}>{["UNDER_REVIEW","NEEDS_INFORMATION","DISCUSSION","DECLINED","CLOSED"].map(x=><option key={x}>{x}</option>)}</select></Field></div>
    <div className="mt-3 flex items-center gap-3"><button disabled={mutation.isPending||note.trim().length<8} onClick={()=>mutation.mutate(status)} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">{mutation.isPending?"Saving…":"Save review"}</button>{mutation.isError?<span role="alert" className="text-xs text-accent">{mutation.error.message}</span>:null}</div>
  </article>;
}

function DealRow({deal:d,onSaved}:{deal:any;onSaved:()=>Promise<unknown>}) {
  const [note,setNote]=useState("");
  const mutation=useMutation({mutationFn:(status:string)=>updateBuyerDealStatus({data:{dealId:d.id,status:status as any,note}}),onSuccess:()=>void onSaved()});
  return <article className="rounded-xl border border-line bg-surface p-4">
    <div className="flex flex-wrap justify-between gap-2"><div><h4 className="font-semibold">{d.title_name}</h4><p className="mt-1 text-xs text-muted">Buyer: {d.buyer_email} · Fee: {d.currency} {d.license_fee.toLocaleString("en-IN")}</p><p className="mt-1 text-xs text-muted">Territories: {d.territories.join(", ")} · Rights: {d.media_rights.join(", ")} · Languages: {d.languages.join(", ")}</p></div><span className="text-xs font-semibold">{d.status}</span></div>
    {["REQUESTED","IN_REVIEW","NEGOTIATING"].includes(d.status)?<div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]"><Field label="Decision note"><input className={fieldClass} value={note} onChange={e=>setNote(e.target.value)} maxLength={2000}/></Field><div className="flex flex-wrap items-end gap-2">{d.status==="REQUESTED"?<button disabled={mutation.isPending||note.trim().length<8} onClick={()=>mutation.mutate("IN_REVIEW")} className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-50">Start review</button>:null}{d.status!=="NEGOTIATING"?<button disabled={mutation.isPending||note.trim().length<8} onClick={()=>mutation.mutate("NEGOTIATING")} className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-50">Negotiate</button>:null}<button disabled={mutation.isPending||note.trim().length<8} onClick={()=>mutation.mutate("REJECTED")} className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-50">Reject</button></div></div>:<p className="mt-2 text-xs text-muted">Commercial completion and entitlement are controlled by the payment and title-license workflows, not this network desk.</p>}
    {mutation.isError?<p role="alert" className="mt-2 text-xs text-accent">{mutation.error.message}</p>:null}
  </article>;
}
