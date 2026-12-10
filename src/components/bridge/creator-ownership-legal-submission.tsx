import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  decideOwnershipLegalIntake,
  decideOwnershipLegalPackage,
  listMyOwnershipLegalClaims,
  listClaimableExistingTitles,
  startMyOwnershipLegalClaim,
  listOwnershipLegalReviewQueue,
  requestOwnershipLegalEvidenceDownload,
  saveMyOwnershipLegalDraft,
  submitMyOwnershipLegalPackage,
} from "@/lib/bridge/ownership-legal-submission";
import { listCreatorDocuments } from "@/lib/bridge/creator-documents";

type Payload = {
  legalName:string; contactEmail:string; contactPhone:string; banner:string;
  capacity:"PRODUCER_AND_OWNER"|"AUTHORIZED_RIGHTSHOLDER"|"PRODUCER_ONLY"|"ASSIGNEE"|"OTHER";
  capacityDetails:string;
  agreementDate:string; signatoryCapacity:string; agreementTerms:string;
  metadataConfirmed:boolean; assetsConfirmed:boolean;
  ownershipHistory:{holder:string;event:"ORIGINAL_CREATION"|"PRODUCTION"|"ASSIGNMENT"|"LICENSE"|"INHERITANCE"|"OTHER";effectiveDate:string;reference:string}[];
  territories:string[];
  rightsTypes:("THEATRICAL"|"TV_SATELLITE"|"TVOD"|"SVOD"|"AVOD"|"FVOD"|"AIRLINE"|"ANCILLARY"|"OVERSEAS"|"OTHER")[];
  platforms:("TVOD"|"SVOD"|"AVOD"|"FVOD"|"SATELLITE"|"THEATRICAL"|"AIRLINE"|"OTHER")[];
  languages:string[];
  rightsStart:string; rightsEnd:string; exclusivity:"EXCLUSIVE"|"NON_EXCLUSIVE"|"NOT_GRANTED"; restrictions:string;
  metadata:{title:string;year:number;language:string;runtimeMinutes:number;synopsis:string;director:string;producer:string;cast:string[]};
  evidenceDocumentIds:string[];
};
const blank:Payload={
  legalName:"",contactEmail:"",contactPhone:"",banner:"New Darsan Creations",capacity:"PRODUCER_AND_OWNER",capacityDetails:"",
  agreementDate:"",signatoryCapacity:"Producer and authorized signatory",agreementTerms:"",
  metadataConfirmed:false,assetsConfirmed:false,
  ownershipHistory:[{holder:"",event:"ORIGINAL_CREATION",effectiveDate:"",reference:""}],
  territories:["WORLDWIDE"],rightsTypes:["TVOD","SVOD","AVOD","FVOD","TV_SATELLITE","THEATRICAL","AIRLINE"],
  platforms:["TVOD"],languages:["Malayalam"],rightsStart:"",rightsEnd:"",exclusivity:"NOT_GRANTED",restrictions:"",
  metadata:{title:"",year:2014,language:"Malayalam",runtimeMinutes:129,synopsis:"",director:"",producer:"K. M. Mathew Kuttampuzha",cast:[]},
  evidenceDocumentIds:[],
};
const inputClass="mt-1 w-full rounded-lg border border-line bg-elevated px-3 py-2 text-sm";
function Field({label,value,onChange,type="text"}:{label:string;value:string|number;onChange:(v:string)=>void;type?:string}) {
  return <label className="block text-sm">{label}<input className={inputClass} type={type} value={value} onChange={e=>onChange(e.target.value)} /></label>;
}
function Area({label,value,onChange}:{label:string;value:string;onChange:(v:string)=>void}) {
  return <label className="block text-sm">{label}<textarea className={inputClass} rows={3} value={value} onChange={e=>onChange(e.target.value)} /></label>;
}
export function CreatorOwnershipLegalSubmission() {
  const qc=useQueryClient();
  const claimsQ=useQuery({queryKey:["my-ownership-legal-claims"],queryFn:()=>listMyOwnershipLegalClaims(),retry:false});
  const claims=claimsQ.data?.claims??[];
  const claimableTitlesQ=useQuery({queryKey:["claimable-existing-titles"],queryFn:()=>listClaimableExistingTitles(),retry:false,enabled:!claimsQ.isPending&&!claimsQ.isError&&claims.length===0});
  const docsQ=useQuery({queryKey:["creator-documents"],queryFn:()=>listCreatorDocuments(),retry:false});
  const [titleId,setTitleId]=useState("");
  const [selectedClaimTitle,setSelectedClaimTitle]=useState("");
  const [payload,setPayload]=useState<Payload>(blank);
  const [signature,setSignature]=useState("");
  const [saved,setSaved]=useState(false);
  const [message,setMessage]=useState("");
  const claim=claims.find(c=>c.title_id===titleId)??claims[0];
  const canEdit = !!claim &&
    !["UNDER_LEGAL_REVIEW","APPROVED","REJECTED"].includes(claim.package_status??"") &&
    (claim.package_status == null || claim.package_status === "CORRECTIONS_REQUESTED" || claim.intake_status === "CORRECTIONS_REQUESTED");
  useEffect(()=>{
    if(claim){
      const savedDraft = claim.draft_payload as Partial<Payload> | null;
      setTitleId(claim.title_id);
      setSaved(Boolean(savedDraft));
      setPayload({
        ...blank,
        ...(savedDraft ?? {}),
        ownershipHistory: savedDraft?.ownershipHistory?.length ? savedDraft.ownershipHistory : blank.ownershipHistory,
        territories: savedDraft?.territories?.length ? savedDraft.territories : blank.territories,
        rightsTypes: savedDraft?.rightsTypes?.length ? savedDraft.rightsTypes : blank.rightsTypes,
        platforms: savedDraft?.platforms?.length ? savedDraft.platforms : blank.platforms,
        languages: savedDraft?.languages?.length ? savedDraft.languages : blank.languages,
        metadata: {
          ...blank.metadata,
          title: claim.title_name,
          year: claim.year ?? 2014,
          language: claim.language ?? "Malayalam",
          runtimeMinutes: claim.runtime_minutes ?? 129,
          synopsis: claim.synopsis ?? "",
          ...(savedDraft?.metadata ?? {}),
        },
      });
      setSignature("");
    }
  },[claim]);
  const startClaim=useMutation({
    mutationFn:()=>startMyOwnershipLegalClaim({data:{titleId:selectedClaimTitle}}),
    onSuccess:async result=>{
      setTitleId(result.titleId);
      setMessage(result.created
        ? `Claim workspace created for ${result.titleName}. This is an unverified claim; canonical ownership is unchanged.`
        : `A claim workspace already exists for ${result.titleName}.`);
      await qc.invalidateQueries({queryKey:["my-ownership-legal-claims"]});
      await qc.invalidateQueries({queryKey:["claimable-existing-titles"]});
    },
    onError:e=>setMessage(e instanceof Error?e.message:"Claim workspace could not be created."),
  });
  const docs=(docsQ.data?.documents??[]).filter(d=>d.status==="VERIFIED");
  const save=useMutation({mutationFn:()=>saveMyOwnershipLegalDraft({data:{titleId:claim!.title_id,payload}}),onSuccess:async()=>{setSaved(true);setMessage("Draft saved securely. Review the agreement before signing.");await qc.invalidateQueries({queryKey:["my-ownership-legal-claims"]});},onError:e=>setMessage(e instanceof Error?e.message:"Draft could not be saved.")});
  const submit=useMutation({mutationFn:()=>submitMyOwnershipLegalPackage({data:{titleId:claim!.title_id,signedName:signature,confirmTruth:true,confirmAuthority:true,confirmElectronicSignature:true}}),onSuccess:async r=>{setSaved(false);setMessage("Submitted to Bridge Legal review as package version "+r.packageVersion+". Canonical ownership is unchanged.");await qc.invalidateQueries({queryKey:["my-ownership-legal-claims"]});},onError:e=>setMessage(e instanceof Error?e.message:"Submission failed.")});
  const update=<K extends keyof Payload>(key:K,value:Payload[K])=>{setSaved(false);setPayload(p=>({...p,[key]:value}));};
  const updateMeta=(key:keyof Payload["metadata"],value:string)=>{setSaved(false);setPayload(p=>({...p,metadata:{...p.metadata,[key]:key==="year"||key==="runtimeMinutes"?Number(value):key==="cast"?value.split(",").map(x=>x.trim()).filter(Boolean):value} as Payload["metadata"]}));};
  const agreementPreview = [
    "CRAYONS BRIDGE — PRODUCER / OWNERSHIP DECLARATION",
    "Declaration version: CRAYONS-BRIDGE-OWNER-DECLARATION-1.1",
    `Title: ${claim?.title_name ?? payload.metadata.title} (${payload.metadata.year})`,
    `Claimant: ${payload.legalName} · ${payload.banner}`,
    `Capacity: ${payload.capacity} · ${payload.capacityDetails}`,
    `Agreement date: ${payload.agreementDate}`,
    `Signatory capacity: ${payload.signatoryCapacity}`,
    `Agreement terms: ${payload.agreementTerms}`,
    `Ownership history: ${JSON.stringify(payload.ownershipHistory)}`,
    `Rights types: ${payload.rightsTypes.join(", ")}`,
    `Territories: ${payload.territories.join(", ")}`,
    `Platforms: ${payload.platforms.join(", ")}`,
    `Languages: ${payload.languages.join(", ")}`,
    `Window: ${payload.rightsStart} to ${payload.rightsEnd || "not specified"}`,
    `Exclusivity: ${payload.exclusivity} · Restrictions: ${payload.restrictions}`,
    `Metadata confirmed: ${payload.metadataConfirmed} · Assets confirmed: ${payload.assetsConfirmed}`,
    `Electronic signature: ${signature}`,
    "This declaration is for independent Legal verification. It does not transfer copyright, create a rights grant, or change Bridge's canonical owner.",
  ].join("\n");
  if(claimsQ.isPending)return <p className="text-sm text-muted">Loading ownership claims…</p>;
  if(claimsQ.isError)return <p role="alert" className="text-sm text-red-500">Ownership claim data unavailable: {claimsQ.error.message}</p>;
  if(!claim)return <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
    <header><p className="text-xs font-semibold uppercase tracking-widest text-accent">Existing catalogue title</p><h2 className="mt-1 font-display text-xl font-semibold">Claim an Existing Film</h2><p className="mt-2 text-sm text-muted">If a film already exists in Bridge but is not linked to your Creator workspace, initiate a title-specific ownership claim here. This creates a private claim record only; it does not add a duplicate film, change the canonical owner, grant rights or approve publication.</p></header>
    {claimableTitlesQ.isPending?<p className="text-sm text-muted">Loading existing Bridge titles…</p>:null}
    {claimableTitlesQ.isError?<p role="alert" className="text-sm text-red-500">Existing title list unavailable: {claimableTitlesQ.error.message}</p>:null}
    {!claimableTitlesQ.isPending&&!claimableTitlesQ.isError&&(claimableTitlesQ.data?.titles??[]).length===0?<p className="text-sm text-muted">No eligible existing titles are available to claim from this account.</p>:null}
    {(claimableTitlesQ.data?.titles??[]).length>0?<div className="space-y-2">
      <label className="block text-sm">Existing film<select className={inputClass} value={selectedClaimTitle} onChange={e=>setSelectedClaimTitle(e.target.value)}>
        <option value="">Select an existing film</option>
        {(claimableTitlesQ.data?.titles??[]).map(t=><option key={t.id} value={t.id}>{t.name} · {t.year??"Year unverified"} · {t.language??"Language unverified"} · {t.status}</option>)}
      </select></label>
      <button type="button" disabled={!selectedClaimTitle||startClaim.isPending} onClick={()=>startClaim.mutate()} className="rounded-full bg-fg px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40">{startClaim.isPending?"Creating claim workspace…":"Start ownership claim"}</button>
    </div>:null}
    {message?<p role="status" className="rounded-lg border border-line p-3 text-sm">{message}</p>:null}
    <p className="text-xs text-muted">Your submission will be reviewed by Super Admin intake and a separate Legal Reviewer. A claim is not proof of ownership or Studio membership.</p>
  </section>;
  return <section className="space-y-5 rounded-2xl border border-line bg-surface p-5">
    <header><p className="text-xs font-semibold uppercase tracking-widest text-accent">Private Creator workflow</p><h2 className="mt-1 font-display text-2xl font-semibold">Creator Ownership & Legal Submission</h2><p className="mt-1 text-sm text-muted">{claim.title_name} · {claim.title_status} · Legal: {claim.package_status??"Draft"} · Super Admin intake: {claim.intake_status??"Not submitted"}</p></header>
    {!canEdit?<p className="rounded-lg border border-line p-3 text-sm text-muted">This package is locked while Super Admin intake or independent Legal review is pending or complete. It can be edited only after a correction request.</p>:null}
    {claims.length>1?<label className="block text-sm">Claimed title<select className={inputClass} value={claim.title_id} onChange={e=>setTitleId(e.target.value)}>{claims.map(c=><option key={c.title_id} value={c.title_id}>{c.title_name}</option>)}</select></label>:null}
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Legal name" value={payload.legalName} onChange={v=>update("legalName",v)}/><Field label="Banner / production company" value={payload.banner} onChange={v=>update("banner",v)}/><Field label="Contact email" value={payload.contactEmail} onChange={v=>update("contactEmail",v)}/><Field label="Contact phone" value={payload.contactPhone} onChange={v=>update("contactPhone",v)}/></div>
    <label className="block text-sm">Declared capacity<select className={inputClass} value={payload.capacity} onChange={e=>update("capacity",e.target.value as Payload["capacity"])}><option value="PRODUCER_AND_OWNER">Producer and owner</option><option value="AUTHORIZED_RIGHTSHOLDER">Authorized rightsholder</option><option value="PRODUCER_ONLY">Producer only</option><option value="ASSIGNEE">Assignee</option><option value="OTHER">Other</option></select></label>
    <Area label="Explain authority / capacity (if needed)" value={payload.capacityDetails} onChange={v=>update("capacityDetails",v)}/>
    <div className="space-y-3 rounded-xl border border-line p-3">
      <h3 className="font-semibold">Chain of title</h3>
      <p className="text-xs text-muted">Record the original creation / production and each assignment, licence, inheritance or other transfer in sequence. Attach the corresponding verified instrument in the evidence section.</p>
      {payload.ownershipHistory.map((entry,index)=><div key={index} className="space-y-2 rounded-lg border border-line p-3">
        <div className="flex items-center justify-between"><span className="text-xs font-semibold">Chain event {index+1}</span><button type="button" disabled={payload.ownershipHistory.length<=1} onClick={()=>update("ownershipHistory",payload.ownershipHistory.filter((_,i)=>i!==index))} className="text-xs font-semibold text-muted hover:text-red-500">Remove</button></div>
        <Field label="Holder / assignor / licensee" value={entry.holder} onChange={v=>update("ownershipHistory",payload.ownershipHistory.map((item,i)=>i===index?{...item,holder:v}:item))}/>
        <label className="block text-sm">Chain event<select className={inputClass} value={entry.event} onChange={e=>update("ownershipHistory",payload.ownershipHistory.map((item,i)=>i===index?{...item,event:e.target.value as Payload["ownershipHistory"][number]["event"]}:item))}><option value="ORIGINAL_CREATION">Original creation</option><option value="PRODUCTION">Production</option><option value="ASSIGNMENT">Assignment</option><option value="LICENSE">Licence</option><option value="INHERITANCE">Inheritance / succession</option><option value="OTHER">Other</option></select></label>
        <Field label="Effective date" type="date" value={entry.effectiveDate} onChange={v=>update("ownershipHistory",payload.ownershipHistory.map((item,i)=>i===index?{...item,effectiveDate:v}:item))}/>
        <Field label="Document / agreement reference" value={entry.reference} onChange={v=>update("ownershipHistory",payload.ownershipHistory.map((item,i)=>i===index?{...item,reference:v}:item))}/>
      </div>)}
      <button type="button" disabled={payload.ownershipHistory.length>=30} onClick={()=>update("ownershipHistory",[...payload.ownershipHistory,{holder:"",event:"ASSIGNMENT",effectiveDate:"",reference:""}])} className="rounded-full border border-line px-3 py-2 text-xs font-semibold">+ Add chain event</button>
    </div>
    <div className="space-y-3 rounded-xl border border-line p-3"><h3 className="font-semibold">Rights declaration</h3><Field label="Rights types (comma-separated: THEATRICAL, TV_SATELLITE, TVOD, SVOD, AVOD, FVOD, AIRLINE, ANCILLARY, OVERSEAS, OTHER)" value={payload.rightsTypes.join(", ")} onChange={v=>update("rightsTypes",v.split(",").map(x=>x.trim().toUpperCase()).filter(Boolean) as Payload["rightsTypes"])}/><Field label="Territories (comma-separated)" value={payload.territories.join(", ")} onChange={v=>update("territories",v.split(",").map(x=>x.trim()).filter(Boolean))}/><Field label="Platforms (comma-separated: TVOD, SVOD, AVOD, FVOD, SATELLITE, THEATRICAL, AIRLINE, OTHER)" value={payload.platforms.join(", ")} onChange={v=>update("platforms",v.split(",").map(x=>x.trim().toUpperCase()).filter(Boolean) as Payload["platforms"])}/><Field label="Rights languages (comma-separated)" value={payload.languages.join(", ")} onChange={v=>update("languages",v.split(",").map(x=>x.trim()).filter(Boolean))}/><div className="grid gap-3 sm:grid-cols-2"><Field label="Rights period starts" type="date" value={payload.rightsStart} onChange={v=>update("rightsStart",v)}/><Field label="Rights period ends (optional)" type="date" value={payload.rightsEnd} onChange={v=>update("rightsEnd",v)}/></div><label className="block text-sm">Exclusivity<select className={inputClass} value={payload.exclusivity} onChange={e=>update("exclusivity",e.target.value as Payload["exclusivity"])}><option value="NOT_GRANTED">Declaration only — no grant</option><option value="NON_EXCLUSIVE">Non-exclusive</option><option value="EXCLUSIVE">Exclusive</option></select></label><Area label="Restrictions, encumbrances and existing licences" value={payload.restrictions} onChange={v=>update("restrictions",v)}/></div>
    <div className="space-y-3 rounded-xl border border-line p-3"><h3 className="font-semibold">Film metadata</h3><div className="grid gap-3 sm:grid-cols-2"><Field label="Title" value={payload.metadata.title} onChange={v=>updateMeta("title",v)}/><Field label="Year" type="number" value={payload.metadata.year} onChange={v=>updateMeta("year",v)}/><Field label="Language" value={payload.metadata.language} onChange={v=>updateMeta("language",v)}/><Field label="Runtime (minutes)" type="number" value={payload.metadata.runtimeMinutes} onChange={v=>updateMeta("runtimeMinutes",v)}/><Field label="Director" value={payload.metadata.director} onChange={v=>updateMeta("director",v)}/><Field label="Producer" value={payload.metadata.producer} onChange={v=>updateMeta("producer",v)}/></div><Area label="Synopsis" value={payload.metadata.synopsis} onChange={v=>updateMeta("synopsis",v)}/><Field label="Cast (comma-separated)" value={payload.metadata.cast.join(", ")} onChange={v=>updateMeta("cast",v)}/></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={payload.metadataConfirmed} onChange={e=>update("metadataConfirmed",e.target.checked)}/> I have reviewed and confirm the film metadata and credits above</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={payload.assetsConfirmed} onChange={e=>update("assetsConfirmed",e.target.checked)}/> I have reviewed the title's linked assets and confirm or disclose any correction</label>
    <div className="space-y-2 rounded-xl border border-line p-3"><h3 className="font-semibold">Attach verified legal evidence</h3><p className="text-xs text-muted">Upload PDFs in the Creator Document Vault first. Only verified documents owned by this Creator account can be attached.</p>{docsQ.isError?<p role="alert" className="text-sm text-red-500">Document list unavailable.</p>:docs.map(d=><label key={d.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={payload.evidenceDocumentIds.includes(d.id)} onChange={e=>update("evidenceDocumentIds",e.target.checked?[...payload.evidenceDocumentIds,d.id]:payload.evidenceDocumentIds.filter(id=>id!==d.id))}/>{d.file_name} · {d.document_type} · {d.status}</label>)}</div>
    {payload.evidenceDocumentIds.length===0?<p className="text-xs text-muted">At least one verified ownership, chain-of-title or producer-agreement document is required before final submission. Upload it in the Creator Document Vault, wait for verification, then select it above.</p>:null}
    <div className="space-y-2 rounded-xl border border-line p-3"><h3 className="font-semibold">Producer agreement & electronic signature</h3><p className="text-sm text-muted">Review the generated declaration below. Signing attests to this complete package and its SHA-256 digest; it is not independent proof of copyright or a substitute for a qualified e-signature provider where one is legally required.</p><div className="grid gap-3 sm:grid-cols-2"><Field label="Agreement date" type="date" value={payload.agreementDate} onChange={v=>update("agreementDate",v)}/><Field label="Signatory legal capacity" value={payload.signatoryCapacity} onChange={v=>update("signatoryCapacity",v)}/></div><Area label="Producer agreement terms, consideration, obligations and warranties" value={payload.agreementTerms} onChange={v=>update("agreementTerms",v)}/><details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-sm font-semibold">Preview generated agreement</summary><pre className="mt-2 whitespace-pre-wrap text-xs">{agreementPreview}</pre></details><Field label="Type your full legal name to sign" value={signature} onChange={setSignature}/><p className="text-xs text-muted">By submitting, you confirm the information is accurate, you are authorized to make this declaration, and you consent to electronic signature capture.</p></div>
    {message?<p role="status" className="rounded-lg border border-line p-3 text-sm">{message}</p>:null}
    <div className="flex flex-wrap gap-2"><button type="button" disabled={!canEdit||save.isPending} onClick={()=>{setSaved(false);save.mutate();}} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">{save.isPending?"Saving…":"Save draft"}</button><button type="button" disabled={!canEdit||!saved||!payload.legalName||!payload.agreementDate||!payload.rightsStart||!payload.rightsEnd||payload.evidenceDocumentIds.length===0||payload.agreementTerms.trim().length<10||!payload.metadataConfirmed||!payload.assetsConfirmed||signature.trim().toLowerCase()!==payload.legalName.trim().toLowerCase()||submit.isPending} onClick={()=>submit.mutate()} className="rounded-full bg-fg px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40">{submit.isPending?"Submitting…":"Sign & submit to Bridge Legal"}</button></div>
    <p className="text-xs text-muted">Submission does not transfer canonical ownership, create a rights grant, approve QC, or authorize Loop publication.</p>
  </section>;
}
export function OwnershipLegalReviewQueue({canDecide,canIntake,canView=canDecide||canIntake}:{canDecide:boolean;canIntake:boolean;canView?:boolean}) {
  const qc=useQueryClient();
  const q=useQuery({queryKey:["ownership-legal-review-queue"],queryFn:()=>listOwnershipLegalReviewQueue(),retry:false,enabled:canView});
  const [reasons,setReasons]=useState<Record<string,string>>({});
  const [message,setMessage]=useState("");
  const intakeDecision=useMutation({mutationFn:(x:{packageId:string;decision:"ACCEPT_INTAKE"|"REQUEST_CORRECTIONS"|"REJECT";reason?:string})=>decideOwnershipLegalIntake({data:x}),onSuccess:async()=>{setMessage("Super Admin intake decision recorded. Legal approval remains a separate gate.");await qc.invalidateQueries({queryKey:["ownership-legal-review-queue"]});},onError:e=>setMessage(e instanceof Error?e.message:"Intake decision failed.")});
  const decision=useMutation({mutationFn:(x:{packageId:string;decision:"START_REVIEW"|"REQUEST_CORRECTIONS"|"APPROVE"|"REJECT";reason?:string})=>decideOwnershipLegalPackage({data:x}),onSuccess:async()=>{setMessage("Legal review event recorded. Canonical ownership and rights grants remain unchanged.");await qc.invalidateQueries({queryKey:["ownership-legal-review-queue"]});},onError:e=>setMessage(e instanceof Error?e.message:"Decision failed.")});
  if(!canView)return null;
  if(q.isPending)return <p className="text-sm text-muted">Loading private ownership packages…</p>;
  if(q.isError)return <p role="alert" className="text-sm text-red-500">Legal queue unavailable: {q.error.message}</p>;
  const packages=q.data?.packages??[];
  return <section className="space-y-4 rounded-2xl border border-line bg-surface p-5"><header><p className="text-xs font-semibold uppercase tracking-widest text-accent">Confidential · Internal Admin / Legal / Super Admin</p><h2 className="font-display text-2xl font-semibold">Ownership & Chain-of-Title Review</h2><p className="text-sm text-muted">Internal Admin may inspect packages read-only. Super Admin controls intake; only the independent Legal Reviewer can make Legal decisions.</p></header>{message?<p role="status" className="text-sm">{message}</p>:null}{packages.length===0?<p className="text-sm text-muted">No submitted ownership packages are awaiting Legal review.</p>:packages.map(p=><article key={p.id} className="space-y-3 rounded-xl border border-line p-4"><div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold">{p.title_name}</h3><p className="text-xs text-muted">Claimant: {p.claimant_name??p.claimant_user_id} · {p.claimant_email??"email unavailable"}</p><p className="text-xs text-muted">Canonical owner (unchanged): {p.canonical_owner_name??p.canonical_owner_user_id} · {p.canonical_owner_email??"email unavailable"}</p><p className="text-xs text-muted">Package v{p.package_version} · Intake: {p.intake_status} · Legal: {p.status} · Submitted {new Date(p.submitted_at).toLocaleString()}</p><p className={p.integrity_verified?"text-xs text-emerald-600":"text-xs text-red-600"}>{p.integrity_verified?"Package digest verified":"PACKAGE INTEGRITY FAILURE — decisions blocked"}</p></div><span className="text-xs font-mono">{p.agreement_sha256.slice(0,16)}…</span></div><pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-elevated p-3 text-xs">{p.generated_agreement}</pre><details><summary className="cursor-pointer text-sm font-semibold">Structured declaration and evidence references</summary><pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(p.payload,null,2)}</pre><div className="mt-2 flex flex-wrap gap-2">{(Array.isArray(p.payload.evidenceDocumentIds)?p.payload.evidenceDocumentIds:[]).filter((id):id is string=>typeof id==="string").map(id=><button key={id} type="button" onClick={async()=>{const tab=window.open("about:blank","_blank");try{const file=await requestOwnershipLegalEvidenceDownload({data:{packageId:p.id,documentId:id}});if(tab){tab.opener=null;tab.location.href=file.url;}else{setMessage("Allow pop-ups to open the private evidence file.");}}catch(error){tab?.close();setMessage(error instanceof Error?error.message:"Evidence download failed.");}}} className="rounded-full border border-line px-3 py-2 text-xs">Open evidence · {id.slice(0,8)}</button>)}</div></details>{canIntake && p.intake_status==="SUBMITTED"?<><Area label="Super Admin intake reason" value={reasons[p.id]??""} onChange={v=>setReasons(s=>({...s,[p.id]:v}))}/><div className="flex flex-wrap gap-2"><button type="button" disabled={!p.integrity_verified||intakeDecision.isPending} onClick={()=>intakeDecision.mutate({packageId:p.id,decision:"ACCEPT_INTAKE"})} className="rounded-full border border-line px-3 py-2 text-xs font-semibold">Accept intake</button><button type="button" disabled={!p.integrity_verified||intakeDecision.isPending||(reasons[p.id]??"").trim().length<8} onClick={()=>intakeDecision.mutate({packageId:p.id,decision:"REQUEST_CORRECTIONS",reason:reasons[p.id]??""})} className="rounded-full border border-line px-3 py-2 text-xs font-semibold">Request corrections</button><button type="button" disabled={!p.integrity_verified||intakeDecision.isPending||(reasons[p.id]??"").trim().length<8} onClick={()=>intakeDecision.mutate({packageId:p.id,decision:"REJECT",reason:reasons[p.id]??""})} className="rounded-full border border-line px-3 py-2 text-xs font-semibold">Reject intake</button></div></>:null}{canDecide && p.intake_status==="ACCEPTED_INTAKE"?<><Area label="Legal review / correction reason" value={reasons[p.id]??""} onChange={v=>setReasons(s=>({...s,[p.id]:v}))}/><div className="flex flex-wrap gap-2">{(["START_REVIEW","REQUEST_CORRECTIONS","APPROVE","REJECT"] as const).map(d=><button key={d} type="button" disabled={!p.integrity_verified||decision.isPending||(["REQUEST_CORRECTIONS","APPROVE","REJECT"].includes(d)&&(reasons[p.id]??"").trim().length<8)} onClick={()=>decision.mutate({packageId:p.id,decision:d,reason:reasons[p.id]??""})} className="rounded-full border border-line px-3 py-2 text-xs font-semibold">{d.replaceAll("_"," ")}</button>)}</div></>:null}</article>)}</section>;
}
