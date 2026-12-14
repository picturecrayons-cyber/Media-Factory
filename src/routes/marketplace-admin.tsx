import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listMarketplaceModerationQueue, moderateMarketplaceListing } from "@/lib/bridge/marketplace";

export const Route=createFileRoute("/marketplace-admin")({component:MarketplaceAdmin});
function MarketplaceAdmin(){return <RequireBridge allow="internal">{actor=><BridgeShell actor={actor} title="Marketplace Review"><ReviewBody userId={actor.userId}/></BridgeShell>}</RequireBridge>;}
function ReviewBody({userId}:{userId:string}){
 const qc=useQueryClient();const queue=useQuery({queryKey:["marketplace-moderation-queue",userId],queryFn:()=>listMarketplaceModerationQueue(),retry:1});
 const action=useMutation({mutationFn:(v:{listingType:"FILM"|"SERVICE";listingId:string;decision:"APPROVED"|"CHANGES_REQUESTED"|"REJECTED";note:string})=>moderateMarketplaceListing({data:v}),onSuccess:()=>{toast.success("Marketplace moderation decision recorded");void qc.invalidateQueries({queryKey:["marketplace-moderation-queue",userId]});},onError:e=>toast.error(e.message)});
 const films=queue.data?.films??[],services=queue.data?.services??[];
 function controls(type:"FILM"|"SERVICE",id:string){return <div className="mt-3 flex flex-wrap gap-2">{(["APPROVED","CHANGES_REQUESTED","REJECTED"] as const).map(decision=><button key={decision} className="rounded-lg border border-line px-3 py-2 text-xs" disabled={action.isPending} onClick={()=>{const note=window.prompt("Required moderation note");if(note&&note.trim().length>=5)action.mutate({listingType:type,listingId:id,decision,note});}}>{decision.replaceAll("_"," ")}</button>)}</div>}
 return <div className="space-y-5"><p className="text-sm text-muted">Review is separate from title QC and Legal. Film approval is blocked unless the configured title ownership, Licensing Ready, approved Legal and valid rights-grant checks pass. Do not treat Marketplace approval as Loop publication authorization.</p>{queue.isPending?<p className="text-sm text-muted">Loading moderation queue…</p>:queue.isError?<p role="alert" className="text-sm text-accent">Moderation queue unavailable or role not authorized.</p>:null}
 <section className="space-y-3"><h2 className="font-semibold">Film listings</h2>{films.length===0?<p className="text-sm text-muted">No submitted film listings awaiting moderation.</p>:films.map((f:any)=><article key={f.id} className="rounded-xl border border-line bg-surface p-4"><h3 className="font-semibold">{f.headline} · {f.title_name}</h3><p className="text-xs text-muted">{f.creator_name} · title status {f.title_status} · {f.listing_status}</p><p className="mt-2 text-sm">{f.description}</p>{controls("FILM",f.id)}</article>)}</section>
 <section className="space-y-3"><h2 className="font-semibold">Service listings</h2>{services.length===0?<p className="text-sm text-muted">No submitted service listings awaiting moderation.</p>:services.map((s:any)=><article key={s.id} className="rounded-xl border border-line bg-surface p-4"><h3 className="font-semibold">{s.title} · {s.category}</h3><p className="text-xs text-muted">{s.creator_name} · {s.listing_status}</p><p className="mt-2 text-sm">{s.description}</p>{controls("SERVICE",s.id)}</article>)}</section></div>;
}
