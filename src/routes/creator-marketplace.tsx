import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles } from "@/lib/bridge/titles";
import {
  createCreatorFilmListing, createCreatorServiceListing, submitCreatorMarketplaceListing,
  listCreatorMarketplaceWorkspace, issueMarketplaceQuotation, updateInvestorProjectInterest,
} from "@/lib/bridge/marketplace";

export const Route = createFileRoute("/creator-marketplace")({ component: CreatorMarketplace });

function CreatorMarketplace() {
  return <RequireBridge allow="workspace">{actor => <BridgeShell actor={actor} title="Creator Marketplace"><CreatorMarketplaceBody userId={actor.userId} /></BridgeShell>}</RequireBridge>;
}

function CreatorMarketplaceBody({userId}:{userId:string}) {
  const qc=useQueryClient();
  const titlesQ=useQuery({queryKey:["bridge-titles",userId],queryFn:()=>listTitles(),retry:1});
  const dataQ=useQuery({queryKey:["creator-marketplace",userId],queryFn:()=>listCreatorMarketplaceWorkspace(),retry:1});
  const [titleId,setTitleId]=useState("");
  const [headline,setHeadline]=useState("");
  const [description,setDescription]=useState("");
  const [serviceTitle,setServiceTitle]=useState("");
  const [serviceDescription,setServiceDescription]=useState("");
  const [serviceCategory,setServiceCategory]=useState("POST_PRODUCTION");
  const [quoteId,setQuoteId]=useState("");
  const [quoteAmount,setQuoteAmount]=useState("");
  const [quoteTerms,setQuoteTerms]=useState("");
  const refresh=()=>qc.invalidateQueries({queryKey:["creator-marketplace",userId]});
  const film=useMutation({mutationFn:()=>createCreatorFilmListing({data:{titleId,headline,description}}),onSuccess:()=>{toast.success("Film listing draft saved");setHeadline("");setDescription("");void refresh();},onError:e=>toast.error(e.message)});
  const service=useMutation({mutationFn:()=>createCreatorServiceListing({data:{category:serviceCategory as "PRODUCTION"|"POST_PRODUCTION"|"DUBBING"|"SUBTITLING"|"DISTRIBUTION"|"MARKETING"|"OTHER",title:serviceTitle,description:serviceDescription}}),onSuccess:()=>{toast.success("Service listing draft saved");setServiceTitle("");setServiceDescription("");void refresh();},onError:e=>toast.error(e.message)});
  const submit=useMutation({mutationFn:(v:{listingType:"FILM"|"SERVICE";listingId:string})=>submitCreatorMarketplaceListing({data:v}),onSuccess:()=>{toast.success("Submitted for independent moderation");void refresh();},onError:e=>toast.error(e.message)});
  const quote=useMutation({mutationFn:()=>issueMarketplaceQuotation({data:{enquiryId:quoteId,amount:Number(quoteAmount),currency:"INR",terms:quoteTerms}}),onSuccess:()=>{toast.success("Quotation issued");setQuoteId("");setQuoteAmount("");setQuoteTerms("");void refresh();},onError:e=>toast.error(e.message)});
  const interest=useMutation({mutationFn:(v:{interestId:string;decision:"UNDER_REVIEW"|"CONTACT_REQUESTED"|"DECLINED"|"WITHDRAWN";note:string})=>updateInvestorProjectInterest({data:v}),onSuccess:()=>{toast.success("Investor interest status updated");void refresh();},onError:e=>toast.error(e.message)});
  const titles=titlesQ.data?.titles??[];
  const films=dataQ.data?.films??[], services=dataQ.data?.services??[], enquiries=dataQ.data?.enquiries??[], interests=dataQ.data?.interests??[];
  return <div className="space-y-7"><div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4"><div><h2 className="font-semibold">Creator / Studio film submission</h2><p className="text-sm text-muted">Use the existing submission process first; Marketplace listing is a separate optional step.</p></div><a href="/submit-film" className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg">Open /submit-film</a></div>
    <section className="rounded-xl border border-line bg-surface p-4"><h2 className="font-semibold">Creator listings</h2><p className="mt-1 text-sm text-muted">നിലവിലുള്ള /submit-film workflow മാറ്റമില്ലാതെ തുടരും. സ്വന്തം title-നെ Marketplace-ൽ വേറിട്ട് ലിസ്റ്റ് ചെയ്യാം. Listing approval അവകാശമോ Loop publication-ഓ നൽകുന്നില്ല.</p>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <label className="text-sm">Owned title<select className="mt-1 w-full rounded-lg border border-line bg-bg p-2" value={titleId} onChange={e=>setTitleId(e.target.value)}><option value="">Select title</option>{titles.map(t=><option key={t.id} value={t.id}>{t.name} · {t.status}</option>)}</select></label>
        <label className="text-sm">Marketplace headline<input className="mt-1 w-full rounded-lg border border-line bg-bg p-2" value={headline} onChange={e=>setHeadline(e.target.value)} maxLength={180}/></label>
        <label className="text-sm">Description<input className="mt-1 w-full rounded-lg border border-line bg-bg p-2" value={description} onChange={e=>setDescription(e.target.value)} maxLength={5000}/></label>
      </div><button className="mt-3 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50" disabled={!titleId||headline.trim().length<3||film.isPending} onClick={()=>film.mutate()}>Save film listing draft</button>
      <div className="mt-5 grid gap-3 md:grid-cols-3"><label className="text-sm">Service category<select className="mt-1 w-full rounded-lg border border-line bg-bg p-2" value={serviceCategory} onChange={e=>setServiceCategory(e.target.value)}>{["PRODUCTION","POST_PRODUCTION","DUBBING","SUBTITLING","DISTRIBUTION","MARKETING","OTHER"].map(v=><option key={v}>{v}</option>)}</select></label><label className="text-sm">Service title<input className="mt-1 w-full rounded-lg border border-line bg-bg p-2" value={serviceTitle} onChange={e=>setServiceTitle(e.target.value)}/></label><label className="text-sm">Service description<input className="mt-1 w-full rounded-lg border border-line bg-bg p-2" value={serviceDescription} onChange={e=>setServiceDescription(e.target.value)}/></label></div><button className="mt-3 rounded-lg border border-line px-4 py-2 text-sm" disabled={serviceTitle.trim().length<3||serviceDescription.trim().length<20||service.isPending} onClick={()=>service.mutate()}>Save service listing draft</button>
    </section>
    <section className="space-y-3"><h2 className="font-semibold">My Marketplace listings</h2>{dataQ.isPending?<p className="text-sm text-muted">Loading…</p>:dataQ.isError?<p role="alert" className="text-sm text-accent">Marketplace records unavailable.</p>:<div className="grid gap-3 md:grid-cols-2">{[...films.map(x=>({...x,kind:"FILM"})),...services.map(x=>({...x,kind:"SERVICE"}))].map((x:any)=><article key={x.id} className="rounded-xl border border-line bg-surface p-4"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{x.headline??x.title}</p><p className="text-xs text-muted">{x.title_name??x.category} · {x.kind}</p></div><span className="rounded-full border border-line px-2 py-1 text-xs">{x.listing_status}</span></div>{x.moderation_note?<p className="mt-2 text-xs text-muted">Review: {x.moderation_note}</p>:null}{["DRAFT","CHANGES_REQUESTED"].includes(x.listing_status)?<button className="mt-3 rounded-lg border border-line px-3 py-2 text-xs" disabled={submit.isPending} onClick={()=>submit.mutate({listingType:x.kind,listingId:x.id})}>Submit for moderation</button>:null}</article>)}</div>}</section>
    <section className="space-y-3"><h2 className="font-semibold">Buyer enquiries & quotations</h2>{enquiries.length===0?<p className="text-sm text-muted">No buyer enquiries yet.</p>:enquiries.map((e:any)=><article key={e.id} className="rounded-xl border border-line bg-surface p-4"><div className="flex flex-wrap justify-between gap-2"><strong>{e.subject}</strong><span className="text-xs text-muted">{e.enquiry_status}</span></div><p className="text-sm text-muted">{e.listing_title} · {e.buyer_name}</p><p className="mt-2 text-sm">{e.message}</p>{e.events?.length?<div className="mt-3 border-l border-line pl-3 text-xs text-muted">{e.events.map((ev:any,idx:number)=><p key={idx}>{ev.eventType.replaceAll("_"," ")} · {ev.note}</p>)}</div>:null}{e.quotation_id?<p className="mt-2 text-sm">Quotation: {e.currency} {e.amount} · {e.quotation_status}<br/>{e.terms}</p>:<button className="mt-3 rounded-lg border border-line px-3 py-2 text-xs" onClick={()=>setQuoteId(e.id)}>Issue quotation</button>}{quoteId===e.id?<div className="mt-3 grid gap-2 md:grid-cols-3"><input aria-label="Amount INR" className="rounded-lg border border-line bg-bg p-2 text-sm" placeholder="Amount INR" type="number" min="0" value={quoteAmount} onChange={v=>setQuoteAmount(v.target.value)}/><input aria-label="Quotation terms" className="rounded-lg border border-line bg-bg p-2 text-sm" placeholder="Terms (min 10 characters)" value={quoteTerms} onChange={v=>setQuoteTerms(v.target.value)}/><button className="rounded-lg bg-accent px-3 py-2 text-sm text-bg" disabled={quote.isPending||Number(quoteAmount)<0||quoteTerms.trim().length<10} onClick={()=>quote.mutate()}>Send quotation</button></div>:null}</article>)}</section>
    <section className="space-y-3"><h2 className="font-semibold">Investor expressions of interest</h2>{interests.length===0?<p className="text-sm text-muted">No investor interest received.</p>:interests.map((i:any)=><article key={i.id} className="rounded-xl border border-line bg-surface p-4"><div className="flex justify-between gap-2"><strong>{i.title_name} · {i.investor_name}</strong><span className="text-xs">{i.interest_status}</span></div><p className="mt-2 text-sm">{i.message}</p><div className="mt-3 flex flex-wrap gap-2">{(["UNDER_REVIEW","CONTACT_REQUESTED","DECLINED"] as const).map(decision=><button key={decision} className="rounded-lg border border-line px-3 py-2 text-xs" disabled={interest.isPending} onClick={()=>interest.mutate({interestId:i.id,decision,note:"Creator reviewed non-binding investor interest."})}>{decision.replaceAll("_"," ")}</button>)}</div></article>)}</section>
    <p className="text-xs text-muted">Investor interest is non-binding. It does not create an investment offer, commitment, payment, ownership share, investor mapping, license or Loop authorization.</p>
  </div>;
}
