import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { requestEmailVerification, getMyBusinessProfile, saveMyBusinessProfile } from "@/lib/bridge/profiles";
import { getMyAccountBilling } from "@/lib/bridge/account-billing";
import { listInvestorInvestments } from "@/lib/bridge/investor";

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
                  <ProfileRow label="Organization membership" value={actor.organizationName || "No team organization linked"} />
                  <ProfileRow label="Email verification" value={actor.emailVerified ? "Verified" : "Verification required"} />
                </div>
                {!actor.emailVerified ? <div className="mt-5"><ResendVerify /></div> : null}
              </section>

              {customerAccount ? <BusinessProfileForm actorUserId={actor.userId} /> : null}

              {customerAccount || actor.accountType === "buyer" || actor.accountType === "investor" ? (
                <AccountBillingPanel actorUserId={actor.userId} customerAccount={customerAccount} />
              ) : null}
              {actor.accountType === "investor" && !actor.internalRole ? (
                <InvestorAccountSummary userId={actor.userId} />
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
function ResendVerify() {
  const mut=useMutation({mutationFn:()=>requestEmailVerification(),onSuccess:()=>toast("Verification mail requested"),onError:err=>toast(err instanceof Error?err.message:"Mail is not configured")});
  return <Button type="button" variant="outline" disabled={mut.isPending} onClick={()=>mut.mutate()}>{mut.isPending?"Sending…":"Send verification mail"}</Button>;
}
 
function AccountBillingPanel({ actorUserId, customerAccount }: { actorUserId: string; customerAccount: boolean }) {
  const query = useQuery({
    queryKey: ["my-account-billing", actorUserId],
    queryFn: () => getMyAccountBilling(),
    retry: 1,
  });
  if (query.isPending) return <section className="border-t border-line pt-8 text-sm text-muted">Loading verified billing records…</section>;
  if (query.isError || !query.data) return <section className="border-t border-line pt-8 text-sm" role="alert">Billing records could not be loaded. No totals are shown until the authenticated source responds.</section>;
  const data = query.data;
  const rupees = (paise: number) => "₹" + (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const paidStatements = data.statements.filter((row) => row.status === "PAID" && Boolean(row.paidAt));
  const pendingStatements = data.statements.filter((row) => ["PENDING", "ON_HOLD", "APPROVED"].includes(row.status));
  const paidTotal = paidStatements.reduce((sum, row) => sum + row.amountPaise, 0);
  const pendingTotal = pendingStatements.reduce((sum, row) => sum + row.amountPaise, 0);
  const verifiedPayments = data.buyerPayments.filter((row) => row.status === "captured" && row.verifiedAt);
  const verifiedPaidTotal = verifiedPayments.reduce((sum, row) => sum + row.amountPaise, 0);
  const integrations = data.integrations;
  return (
    <section className="space-y-5 border-t border-line pt-8">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Billing & finance</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Invoices, statements & payments</h2>
        <p className="mt-1 text-sm text-muted">Only records linked to this signed-in Bridge account are shown.</p>
      </header>
      {customerAccount ? <>
        <div className="grid gap-3 sm:grid-cols-3">
          <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Invoices</p><p className="mt-1 text-2xl font-semibold">{data.invoices.length}</p></article>
          <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Verified paid settlements</p><p className="mt-1 text-xl font-semibold">{rupees(paidTotal)}</p></article>
          <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Pending / on hold / approved</p><p className="mt-1 text-xl font-semibold">{rupees(pendingTotal)}</p></article>
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold">Invoice history</h3>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="border-b border-line text-xs text-muted"><tr><th className="p-3">Invoice</th><th className="p-3">Title / service</th><th className="p-3">Amount</th><th className="p-3">Status</th><th className="p-3">From → To</th><th className="p-3">Issued</th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.invoices.map((row) => <tr key={row.id}><td className="p-3 font-medium">{row.invoiceNumber}</td><td className="p-3">{row.titleName || "Bridge service"}</td><td className="p-3">{rupees(row.totalPaise)}</td><td className="p-3">{row.status}</td><td className="p-3">{row.fromStatus || "—"} → {row.toStatus || row.status}</td><td className="p-3">{row.issuedAt ? new Date(row.issuedAt).toLocaleDateString("en-IN") : "—"}</td></tr>)}
                {!data.invoices.length ? <tr><td colSpan={6} className="p-5 text-center text-muted">No issued invoices are recorded for this account.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold">Creator / Studio statements</h3>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="border-b border-line text-xs text-muted"><tr><th className="p-3">Title</th><th className="p-3">Basis</th><th className="p-3">Share</th><th className="p-3">Amount</th><th className="p-3">Status</th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.statements.map((row) => <tr key={row.id}><td className="p-3">{row.titleName || "Service settlement"}</td><td className="p-3">{row.basis.replaceAll("_"," ")}</td><td className="p-3">{row.percentageBps == null ? "—" : (row.percentageBps / 100).toFixed(2) + "%"}</td><td className="p-3">{rupees(row.amountPaise)}</td><td className="p-3">{row.status}</td></tr>)}
                {!data.statements.length ? <tr><td colSpan={5} className="p-5 text-center text-muted">No settlement allocations are recorded for this account.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
      </> : null}
      {data.accountType === "buyer" ? <>
        <div className="grid gap-3 sm:grid-cols-2">
          <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Verified captured payments</p><p className="mt-1 text-2xl font-semibold">{rupees(verifiedPaidTotal)}</p></article>
          <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Payment records</p><p className="mt-1 text-2xl font-semibold">{data.buyerPayments.length}</p></article>
        </div>
        <h3 className="font-semibold">Buyer payment history</h3>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[620px] text-left text-sm">
            <thead className="border-b border-line text-xs text-muted"><tr><th className="p-3">Title</th><th className="p-3">Amount</th><th className="p-3">Status</th><th className="p-3">Payment reference</th><th className="p-3">Recorded</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.buyerPayments.map((row) => <tr key={row.id}><td className="p-3">{row.titleName || "Title licence"}</td><td className="p-3">{rupees(row.amountPaise)}</td><td className="p-3">{row.status}{row.status === "captured" && row.verifiedAt ? " · verified" : ""}</td><td className="p-3">{row.paymentReference || "—"}</td><td className="p-3">{new Date(row.createdAt).toLocaleDateString("en-IN")}</td></tr>)}
              {!data.buyerPayments.length ? <tr><td colSpan={5} className="p-5 text-center text-muted">No payment records are recorded for this buyer account.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </> : null}
      <div className="space-y-2">
        <h3 className="font-semibold">Email notification history</h3>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="border-b border-line text-xs text-muted"><tr><th className="p-3">Notification</th><th className="p-3">Delivery status</th><th className="p-3">Sent / recorded</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.notifications.map((row) => <tr key={row.id}><td className="p-3">{row.subject}</td><td className="p-3">{row.status}</td><td className="p-3">{row.sentAt ? new Date(row.sentAt).toLocaleDateString("en-IN") : new Date(row.createdAt).toLocaleDateString("en-IN")}</td></tr>)}
              {!data.notifications.length ? <tr><td colSpan={3} className="p-5 text-center text-muted">No email notifications are recorded for this account.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-xl border border-line p-4">
          <h3 className="font-semibold">Razorpay</h3>
          <p className="mt-2 text-sm">{integrations.razorpayCredentialsConfigured ? "Application credentials configured" : "Application credentials not configured"}</p>
          <p className="text-xs text-muted">Webhook: {integrations.razorpayWebhookConfigured ? "secret configured" : "not configured"}. This is configuration status, not a live provider health check.</p>
        </article>
        <article className="rounded-xl border border-line p-4">
          <h3 className="font-semibold">Hostinger email notifications</h3>
          <p className="mt-2 text-sm">{integrations.emailNotificationsReady ? "SMTP configured; sender domain matches .in" : "Not ready for production .in notifications"}</p>
          <p className="text-xs text-muted">SMTP: {integrations.smtpConfigured ? "configured" : "not configured"} · Sender: {integrations.notificationSender || "not set"}</p>
          <p className="text-xs text-muted">No email is sent from this status panel.</p>
        </article>
      </div>
    </section>
  );
}

function InvestorAccountSummary({ userId }: { userId: string }) {
  const query = useQuery({
    queryKey: ["bridge-investor-account-summary", userId],
    queryFn: () => listInvestorInvestments(),
    retry: 1,
  });
  if (query.isPending) return <section className="border-t border-line pt-8 text-sm text-muted">Loading assigned investment records…</section>;
  if (query.isError || !query.data) return <section className="border-t border-line pt-8 text-sm" role="alert">Investment records could not be loaded. Totals are hidden.</section>;
  const rows = query.data.investments;
  const total = rows.reduce((sum, row) => sum + Number(row.investedAmountPaise ?? 0), 0);
  return (
    <section className="space-y-3 border-t border-line pt-8">
      <header><p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Investor summary</p><h2 className="mt-1 font-display text-xl font-semibold">Assigned capital & participation</h2></header>
      <div className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Recorded assigned capital</p><p className="mt-1 text-2xl font-semibold">₹{(total / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</p></article>
        <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Assigned investments</p><p className="mt-1 text-2xl font-semibold">{rows.length}</p></article>
      </div>
      <p className="text-xs text-muted">Read-only values from investor-assigned records; this does not represent a verified bank payout.</p>
    </section>
  );
}
