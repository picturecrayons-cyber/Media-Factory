import { useEffect,useState } from "react";
import type { FormEvent } from "react";
import { createStoryConceptOrder,verifyStoryConceptPayment } from "@/lib/bridge/story-concept-api";
import { Button } from "@/components/ui/button";

declare global {
  interface Window {
    Razorpay?: new (options: {
      key:string;order_id:string;amount:number;currency:string;name:string;description:string;
      prefill?:{name?:string;email?:string};theme?:{color:string};
      handler:(response:{razorpay_order_id:string;razorpay_payment_id:string;razorpay_signature:string})=>void;
      modal?:{ondismiss?:()=>void};
    })=>{open:()=>void};
  }
}
const GENRES=["Drama","Thriller","Comedy","Romance","Action","Documentary","Horror","Family","Crime","Sci-Fi","Period","Other"];
const PLATFORMS=["OTT","Theatrical","Broadcast","Festival","International","Investor pitch"];

export function StoryConceptCheckoutForm({email,displayName}:{email:string;displayName:string}) {
  const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [titleName,setTitleName]=useState(""),[logline,setLogline]=useState(""),[synopsis,setSynopsis]=useState("");
  const [language,setLanguage]=useState("Malayalam"),[budget,setBudget]=useState("");
  const [genre,setGenre]=useState<string[]>([]),[platforms,setPlatforms]=useState<string[]>([]);
  const [treatmentUrl,setTreatmentUrl]=useState(""),[screenplayUrl,setScreenplayUrl]=useState("");
  useEffect(()=>{
    if(window.Razorpay){setReady(true);return;}
    const script=document.createElement("script");script.src="https://checkout.razorpay.com/v1/checkout.js";
    script.async=true;script.onload=()=>setReady(true);script.onerror=()=>setMessage("Razorpay checkout could not load. Please retry later.");
    document.body.appendChild(script);return()=>{script.onload=null;script.onerror=null;};
  },[]);
  const toggle=(values:string[],value:string,set:(next:string[])=>void)=>set(values.includes(value)?values.filter(x=>x!==value):[...values,value]);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setMessage("");
    try{
      const RazorpayCheckout=window.Razorpay;
      if(!RazorpayCheckout) throw new Error("Razorpay checkout is not ready. Refresh and retry.");
      const idempotencyKey=crypto.randomUUID();
      const order=await createStoryConceptOrder({data:{titleName,logline,synopsis,language,genre,
        estimatedBudgetRange:budget,targetPlatforms:platforms,treatmentUrl,screenplayUrl,idempotencyKey}});
      if(!order.keyId) throw new Error("Razorpay public key is not configured");
      const checkout=new RazorpayCheckout({key:order.keyId,order_id:order.orderId,amount:order.amountPaise,
        currency:order.currency,name:"Crayons Bridge",description:"Story / Concept professional curation",
        prefill:{name:displayName,email},theme:{color:"#1d4ed8"},
        handler:async response=>{
          try{
            await verifyStoryConceptPayment({data:{orderId:response.razorpay_order_id,paymentId:response.razorpay_payment_id,signature:response.razorpay_signature}});
            setMessage("Payment verified. Your concept is now in the Admin curation queue.");
          }catch(err){setMessage(err instanceof Error?err.message:"Payment received; verification is pending. Do not pay again. Contact Bridge support with your Razorpay payment ID.");}
          finally{setBusy(false);}
        },modal:{ondismiss:()=>setBusy(false)}});
      checkout.open();
    }catch(err){setMessage(err instanceof Error?err.message:"Could not create a payment order.");setBusy(false);}
  }
  return <form onSubmit={submit} className="space-y-5 rounded-2xl border border-line bg-surface p-5 sm:p-6">
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="space-y-1 text-sm"><span className="font-medium">Working title</span><input required maxLength={160} value={titleName} onChange={e=>setTitleName(e.target.value)} className="w-full rounded-lg border border-line bg-background px-3 py-2"/></label>
      <label className="space-y-1 text-sm"><span className="font-medium">Language</span><select value={language} onChange={e=>setLanguage(e.target.value)} className="w-full rounded-lg border border-line bg-background px-3 py-2">{["Malayalam","Tamil","Telugu","Kannada","Hindi","English"].map(x=><option key={x}>{x}</option>)}</select></label>
    </div>
    <label className="block space-y-1 text-sm"><span className="font-medium">Logline</span><textarea required minLength={10} maxLength={500} rows={3} value={logline} onChange={e=>setLogline(e.target.value)} className="w-full rounded-lg border border-line bg-background px-3 py-2"/></label>
    <label className="block space-y-1 text-sm"><span className="font-medium">Synopsis</span><textarea required minLength={40} maxLength={8000} rows={7} value={synopsis} onChange={e=>setSynopsis(e.target.value)} className="w-full rounded-lg border border-line bg-background px-3 py-2"/></label>
    <fieldset className="space-y-2"><legend className="text-sm font-medium">Genre</legend><div className="flex flex-wrap gap-2">{GENRES.map(x=><label key={x} className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm"><input type="checkbox" checked={genre.includes(x)} onChange={()=>toggle(genre,x,setGenre)}/>{x}</label>)}</div></fieldset>
    <fieldset className="space-y-2"><legend className="text-sm font-medium">Target platforms / outcome</legend><div className="flex flex-wrap gap-2">{PLATFORMS.map(x=><label key={x} className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm"><input type="checkbox" checked={platforms.includes(x)} onChange={()=>toggle(platforms,x,setPlatforms)}/>{x}</label>)}</div></fieldset>
    <label className="block space-y-1 text-sm"><span className="font-medium">Estimated budget range</span><input value={budget} onChange={e=>setBudget(e.target.value)} maxLength={80} className="w-full rounded-lg border border-line bg-background px-3 py-2" placeholder="Optional"/></label>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="space-y-1 text-sm"><span className="font-medium">Treatment URL (optional)</span><input type="url" value={treatmentUrl} onChange={e=>setTreatmentUrl(e.target.value)} className="w-full rounded-lg border border-line bg-background px-3 py-2"/></label>
      <label className="space-y-1 text-sm"><span className="font-medium">Screenplay URL (optional)</span><input type="url" value={screenplayUrl} onChange={e=>setScreenplayUrl(e.target.value)} className="w-full rounded-lg border border-line bg-background px-3 py-2"/></label>
    </div>
    <div className="rounded-xl border border-line p-4 text-sm"><p className="font-semibold">Curation fee: ₹1,499 + applicable GST</p><p className="mt-1 text-muted">The final amount and tax are calculated on the server. Submission enters the curation queue only after Razorpay confirms a captured payment.</p></div>
    {message?<p role="status" className="text-sm text-muted">{message}</p>:null}
    <Button type="submit" disabled={busy||!ready}>{busy?"Opening secure checkout…":ready?"Pay securely & submit":"Loading secure checkout…"}</Button>
  </form>;
}
