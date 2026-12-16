import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { requestEmailVerification, getMyBusinessProfile, saveMyBusinessProfile } from "@/lib/bridge/profiles";

export const Route = createFileRoute("/account")({ component: Account });

const BUSINESS_TYPES = [
  ["individual","Individual"],
  ["sole_proprietorship","Sole proprietorship"],
  ["partnership","Partnership"],
  ["llp","LLP"],
  ["private_limited","Private Limited Company"],
  ["public_limited","Public Limited Company"],
  ["other","Other registered business"],
] as const;

type BusinessProfile = {
  businessType: typeof BUSINESS_TYPES[number][0];
  displayName: string;
  legalName: string | null;
  pan: string | null;
  gstin: string | null;
  contactPhone: string | null;
  website: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string;
  invoiceEmail: string | null;
  verificationStatus: string;
};

const emptyProfile: BusinessProfile = {
  businessType:"individual",displayName:"",legalName:null,pan:null,gstin:null,
  contactPhone:null,website:null,addressLine1:null,addressLine2:null,city:null,
  state:null,postalCode:null,country:"IN",invoiceEmail:null,verificationStatus:"UNVERIFIED",
};

function Account() {
  return (
    <RequireBridge>
      {(actor) => {
        const isInternal = Boolean(actor.internalRole);
        const customerAccount = !actor.internalRole && ["independent_creator","studio"].includes(actor.accountType);
        return (
          <BridgeShell actor={actor} title="Account">
            <div className="max-w-3xl space-y-8">
              <section>
                <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Account identity</p>
                <div className="mt-4 divide-y divide-line border-y border-line">
                  <ProfileRow label="Name" value={actor.displayName} />
                  <ProfileRow label="Email" value={actor.email} />
                  <ProfileRow label="Account type" value={actor.accountType.replaceAll("_"," ")} />
                  <ProfileRow label="Business / production name" value={actor.businessDisplayName || "Not added yet"} />
                  <ProfileRow label="Organization membership" value={actor.organizationName || "No team organization linked"} />
                  <ProfileRow label="Email verification" value={actor.emailVerified ? "Verified" : "Verification required"} />
                </div>
                {!actor.emailVerified ? <div className="mt-5"><ResendVerify /></div> : null}
              </section>

              {customerAccount ? <BusinessProfileForm actorUserId={actor.userId} /> : null}

              {customerAccount ? (
                <section className="space-y-4 border-t border-line pt-8">
                  <header>
                    <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Billing & finance</p>
                    <h2 className="mt-1 font-display text-xl font-semibold">Invoices, statements & payments</h2>
                    <p className="mt-1 text-sm text-muted">Business identity is used for future invoices after verification. Creator earnings are displayed only from verified settlement allocations.</p>
                  </header>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <InfoCard title="Invoices" description="Bridge service invoices and payment receipts." status="Invoice history is being connected" />
                    <InfoCard title="Creator statements" description="Verified amounts payable to you; not film licensing headline values." status="Shown when verified settlement records exist" />
                    <InfoCard title="Razorpay" description="Secure payment-provider integration for eligible Bridge services." status="Connection not verified" />
                    <InfoCard title="Tax details" description="PAN, GSTIN and billing address for compliant invoices." status={actor.businessVerificationStatus || "Not submitted"} />
                  </div>
                </section>
              ) : null}

              {isInternal ? (
                <section className="border-t border-line pt-8">
                  <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Internal access</p>
                  <p className="mt-2 text-sm text-muted">{actor.internalRole?.replaceAll("_"," ")}</p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    {actor.internalRole === "admin" || actor.internalRole === "super_admin" ? <Link to="/admin"><Button>Open Admin</Button></Link> : null}
                    {actor.internalRole === "super_admin" ? <Link to="/cms"><Button variant="outline">Open CMS</Button></Link> : null}
                  </div>
                </section>
              ) : null}
              <Link to="/" className="inline-block text-sm font-medium text-accent hover:text-accent-strong">Back to Bridge</Link>
            </div>
          </BridgeShell>
        );
      }}
    </RequireBridge>
  );
}

function BusinessProfileForm({ actorUserId }: { actorUserId: string }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey:["my-business-profile", actorUserId], queryFn:()=>getMyBusinessProfile(), retry:1 });
  const [form,setForm]=useState<BusinessProfile>(emptyProfile);
  const [error,setError]=useState("");
  useEffect(()=>{
    if(query.data?.profile) setForm({...emptyProfile,...query.data.profile});
  },[query.data?.profile]);
  const save=useMutation({
    mutationFn:()=>saveMyBusinessProfile({data:{
      ...form,legalName:form.legalName||null,pan:form.pan||null,gstin:form.gstin||null,
      contactPhone:form.contactPhone||null,website:form.website||null,
      addressLine1:form.addressLine1||null,addressLine2:form.addressLine2||null,
      city:form.city||null,state:form.state||null,postalCode:form.postalCode||null,
      invoiceEmail:form.invoiceEmail||null,
    }}),
    onSuccess:async(result)=>{setForm({...emptyProfile,...result.profile});setError("");await qc.invalidateQueries({queryKey:["my-business-profile", actorUserId]});toast("Business profile saved");},
    onError:(reason)=>setError(reason instanceof Error?reason.message:"Could not save business profile"),
  });
  const set=(key:keyof BusinessProfile,value:string)=>setForm(current=>({...current,[key]:value}));
  const field=(label:string,key:keyof BusinessProfile,type="text",placeholder="")=>(
    <label className="block space-y-1.5 text-sm"><span className="font-medium">{label}</span>
      <input type={type} value={String(form[key]??"")} onChange={e=>set(key,e.target.value)}
        placeholder={placeholder} maxLength={key==="pan"?10:key==="gstin"?15:undefined}
        className="h-11 w-full rounded-xl border border-line-strong bg-elevated px-3 text-sm text-fg" />
    </label>
  );
  if(query.isPending) return <section className="rounded-xl border border-line p-5 text-sm text-muted">Loading business details…</section>;
  if(query.isError) return <section className="rounded-xl border border-line p-5 text-sm"><p role="alert">Business profile could not be loaded.</p><button className="mt-2 text-accent underline" onClick={()=>void query.refetch()}>Retry</button></section>;
  return (
    <section className="space-y-5 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Business profile</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Your professional identity</h2>
        <p className="mt-1 text-sm text-muted">Use your individual/proprietor name or registered production company name. This is separate from a Studio team organization.</p>
      </header>
      <label className="block space-y-1.5 text-sm"><span className="font-medium">Legal business type</span>
        <select value={form.businessType} onChange={e=>set("businessType",e.target.value)} className="h-11 w-full rounded-xl border border-line-strong bg-elevated px-3">
          {BUSINESS_TYPES.map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("Business / Production House display name","displayName","text","Crayons Pictures")}
        {field("Registered legal name","legalName","text","Legal name on PAN / registration")}
        {field("PAN","pan","text","ABCDE1234F")}
        {field("GSTIN (if registered)","gstin","text","15-character GSTIN")}
        {field("Business phone","contactPhone","tel","+91")}
        {field("Website","website","url","https://")}
        {field("Invoice email","invoiceEmail","email","accounts@example.com")}
      </div>
      <div className="space-y-3 border-t border-line pt-4">
        <h3 className="font-semibold">Billing address</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("Address line 1","addressLine1","text","Building / street")}
          {field("Address line 2","addressLine2","text","Area / locality")}
          {field("City","city")}
          {field("State","state")}
          {field("Postal code","postalCode")}
          {field("Country code","country","text","IN")}
        </div>
      </div>
      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">Verification: {form.verificationStatus || "UNVERIFIED"}</p>
        <Button type="button" disabled={save.isPending || !form.displayName.trim()} onClick={()=>save.mutate()}>{save.isPending?"Saving…":"Save business profile"}</Button>
      </div>
    </section>
  );
}

function ProfileRow({label,value}:{label:string;value:string}) {
  return <div className="grid gap-1 py-4 sm:grid-cols-[190px_1fr]"><span className="text-sm text-muted">{label}</span><span className="text-sm font-medium">{value}</span></div>;
}
function InfoCard({title,description,status}:{title:string;description:string;status:string}) {
  return <article className="space-y-2 rounded-xl border border-line p-4"><h3 className="font-semibold">{title}</h3><p className="text-sm text-muted">{description}</p><p className="text-xs font-medium">{status}</p></article>;
}
function ResendVerify() {
  const mut=useMutation({mutationFn:()=>requestEmailVerification(),onSuccess:()=>toast("Verification mail requested"),onError:err=>toast(err instanceof Error?err.message:"Mail is not configured")});
  return <Button type="button" variant="outline" disabled={mut.isPending} onClick={()=>mut.mutate()}>{mut.isPending?"Sending…":"Send verification mail"}</Button>;
}
