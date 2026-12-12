import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { listTitles } from "@/lib/bridge/titles";
import {
  listStudioProductionWorkspace,
  createStudioProductionProject,
  createStudioProductionMilestone,
  createStudioScheduleEvent,
  createStudioCallSheet,
  createStudioCrewAssignment,
} from "@/lib/bridge/studio-production";
import {
  acceptServiceQuote,
  createServicePaymentOrderFn,
  verifyServicePayment,
} from "@/lib/bridge/service-revenue";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio/production")({ component: ProductionOS });

function ProductionOS() {
  return <RequireBridge allow="studio">{(actor) => (
    <BridgeShell actor={actor} title="Production OS">
      <ProductionWorkspace actor={actor} />
    </BridgeShell>
  )}</RequireBridge>;
}

function ProductionWorkspace({ actor }: { actor: BridgeActor }) {
  const client = useQueryClient();
  const workspace = useQuery({ queryKey: ["studio-production-workspace"], queryFn: () => listStudioProductionWorkspace() });
  const titlesQuery = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles() });
  const titles = titlesQuery.data?.titles ?? [];
  const data = workspace.data;
  const refresh = () => client.invalidateQueries({ queryKey: ["studio-production-workspace"] });
  const [projectName, setProjectName] = useState("");
  const [projectCode, setProjectCode] = useState("");
  const [productionType, setProductionType] = useState("FEATURE");
  const [titleId, setTitleId] = useState("");
  const [milestoneKey, setMilestoneKey] = useState("");
  const [milestoneLabel, setMilestoneLabel] = useState("");
  const [eventLabel, setEventLabel] = useState("");
  const [eventType, setEventType] = useState("SHOOT");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [eventId, setEventId] = useState("");
  const [callTime, setCallTime] = useState("");
  const [callLocation, setCallLocation] = useState("");
  const [crewName, setCrewName] = useState("");
  const [crewRole, setCrewRole] = useState("");
  const [error, setError] = useState("");

  const project = useMutation({
    mutationFn: () => createStudioProductionProject({ data: { name: projectName, projectCode, productionType: productionType as "FEATURE" | "SHORT" | "SERIES" | "DOCUMENTARY" | "OTHER" } }),
    onSuccess: async () => { setProjectName(""); setProjectCode(""); setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Project creation failed"),
  });
  const milestone = useMutation({
    mutationFn: () => createStudioProductionMilestone({ data: { titleId, milestoneKey, label: milestoneLabel } }),
    onSuccess: async () => { setMilestoneKey(""); setMilestoneLabel(""); setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Milestone creation failed"),
  });
  const schedule = useMutation({
    mutationFn: () => createStudioScheduleEvent({ data: { titleId, eventType: eventType as "PRE_PRODUCTION" | "SHOOT" | "POST_PRODUCTION" | "DELIVERY" | "OTHER", label: eventLabel, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), location: eventLocation } }),
    onSuccess: async () => { setEventLabel(""); setStartsAt(""); setEndsAt(""); setEventLocation(""); setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Schedule creation failed"),
  });
  const callSheet = useMutation({
    mutationFn: () => createStudioCallSheet({ data: { eventId, titleId, callTime: new Date(callTime).toISOString(), location: callLocation } }),
    onSuccess: async () => { setCallLocation(""); setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Call sheet creation failed"),
  });
  const crew = useMutation({
    mutationFn: () => createStudioCrewAssignment({ data: { eventId, titleId, crewName, crewRole } }),
    onSuccess: async () => { setCrewName(""); setCrewRole(""); setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Crew assignment failed"),
  });

  const openTestCheckout = async (serviceOrderId: string) => {
    const paymentOrder = await createServicePaymentOrderFn({ data: { orderId: serviceOrderId, idempotencyKey: "studio-service:" + serviceOrderId } });
    if (!paymentOrder.keyId.startsWith("rzp_test_")) throw new Error("Razorpay Test Mode key required. Live checkout is blocked.");
    await loadRazorpay();
    const RazorpayCheckout = (window as Window & { Razorpay?: new (options: Record<string, unknown>) => { open: () => void } }).Razorpay;
    if (!RazorpayCheckout) throw new Error("Razorpay Checkout could not be loaded");
    const checkout = new RazorpayCheckout({
      key: paymentOrder.keyId,
      amount: paymentOrder.amountPaise,
      currency: paymentOrder.currency,
      name: "Crayons Bridge",
      description: "Studio service order · Test Mode",
      order_id: paymentOrder.orderId,
      handler: async (response: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
        try {
          await verifyServicePayment({ data: { orderId: response.razorpay_order_id, paymentId: response.razorpay_payment_id, signature: response.razorpay_signature } });
          await refresh();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Payment verification failed");
        }
      },
      modal: { ondismiss: () => { void refresh(); } },
    });
    checkout.open();
  };
  const payQuote = async (quoteId: string) => {
    setError("");
    const accepted = await acceptServiceQuote({ data: { quoteId } });
    await openTestCheckout(accepted.orderId);
  };

  if (workspace.isPending || titlesQuery.isPending) return <p className="p-6 text-sm text-muted">Loading Studio production workspace…</p>;
  if (workspace.isError || titlesQuery.isError) return <p role="alert" className="p-6 text-sm text-red-600">Production data is unavailable. Check the Testing database binding and active Studio membership.</p>;

  const titleOptions = titles.map((t) => ({ id: t.id, name: t.name }));
  const eventOptions = data?.events ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-8 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p><h2 className="mt-1 font-display text-3xl font-semibold">Production OS</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted">Projects, milestones, schedules, call sheets and crew—scoped to your active Studio organisation.</p></div>
        <Link to="/studio" className="rounded-lg border border-line px-4 py-2 text-sm font-semibold">Back to Studio home</Link>
      </header>
      <nav aria-label="Production modules" className="flex flex-wrap gap-2">
        {["projects","milestones","schedule","callsheets","crew","dit","deliveries","finance"].map((id) => <a key={id} href={"#"+id} className="rounded-full border border-line px-3 py-2 text-xs font-semibold capitalize hover:border-accent">{id === "callsheets" ? "Call sheets" : id}</a>)}
      </nav>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}

      <section id="projects" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <h3 className="text-xl font-semibold">Projects</h3><p className="mt-1 text-sm text-muted">Production project records are stored against your Studio organisation.</p>
        <form className="mt-4 grid gap-3 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); project.mutate(); }}>
          <input aria-label="Project name" required minLength={2} maxLength={160} value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Project name" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <input aria-label="Project code" maxLength={40} value={projectCode} onChange={(e) => setProjectCode(e.target.value)} placeholder="Project code (optional)" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <select aria-label="Production type" value={productionType} onChange={(e) => setProductionType(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm"><option value="FEATURE">Feature</option><option value="SHORT">Short</option><option value="SERIES">Series</option><option value="DOCUMENTARY">Documentary</option><option value="OTHER">Other</option></select>
          <button disabled={project.isPending || !projectName.trim()} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{project.isPending ? "Saving…" : "Create project"}</button>
        </form>
        <RecordList rows={data?.projects ?? []} titleKey="name" metaKeys={["production_type","status","project_code"]} empty="No production projects yet." />
      </section>

      <section id="milestones" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <h3 className="text-xl font-semibold">Milestones</h3><p className="mt-1 text-sm text-muted">Milestones are title-scoped and organisation-scoped.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-4">
          <TitleSelect options={titleOptions} value={titleId} onChange={setTitleId} />
          <input aria-label="Milestone key" value={milestoneKey} onChange={(e) => setMilestoneKey(e.target.value)} placeholder="Milestone key" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <input aria-label="Milestone name" value={milestoneLabel} onChange={(e) => setMilestoneLabel(e.target.value)} placeholder="Milestone name" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <button disabled={milestone.isPending || !titleId || !milestoneKey.trim() || !milestoneLabel.trim()} onClick={() => milestone.mutate()} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Add milestone</button>
        </div>
        <RecordList rows={data?.milestones ?? []} titleKey="label" metaKeys={["title_id","status","due_at"]} empty="No milestones yet." />
      </section>

      <section id="schedule" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <h3 className="text-xl font-semibold">Schedule</h3>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <TitleSelect options={titleOptions} value={titleId} onChange={setTitleId} />
          <select aria-label="Event type" value={eventType} onChange={(e) => setEventType(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm"><option value="SHOOT">Shoot</option><option value="PRE_PRODUCTION">Pre-production</option><option value="POST_PRODUCTION">Post-production</option><option value="DELIVERY">Delivery</option><option value="OTHER">Other</option></select>
          <input aria-label="Event name" value={eventLabel} onChange={(e) => setEventLabel(e.target.value)} placeholder="Event / shoot day" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <input aria-label="Start date and time" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <input aria-label="End date and time" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <input aria-label="Location" value={eventLocation} onChange={(e) => setEventLocation(e.target.value)} placeholder="Location (optional)" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
        </div>
        <button disabled={schedule.isPending || !titleId || !eventLabel.trim() || !startsAt || !endsAt} onClick={() => schedule.mutate()} className="mt-3 rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Add schedule event</button>
        <RecordList rows={data?.events ?? []} titleKey="label" metaKeys={["title_id","event_type","starts_at","status"]} empty="No schedule events yet." />
      </section>

      <section id="callsheets" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <h3 className="text-xl font-semibold">Call Sheets</h3>
        <div className="mt-4 grid gap-3 md:grid-cols-4">
          <TitleSelect options={titleOptions} value={titleId} onChange={setTitleId} />
          <select aria-label="Schedule event" value={eventId} onChange={(e) => setEventId(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm"><option value="">Select schedule event</option>{eventOptions.map((event: any) => <option key={event.id} value={event.id}>{event.label}</option>)}</select>
          <input aria-label="Call time" type="datetime-local" value={callTime} onChange={(e) => setCallTime(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <input aria-label="Call sheet location" value={callLocation} onChange={(e) => setCallLocation(e.target.value)} placeholder="Call location" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
        </div>
        <button disabled={callSheet.isPending || !titleId || !eventId || !callTime || !callLocation.trim()} onClick={() => callSheet.mutate()} className="mt-3 rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Create draft call sheet</button>
        <RecordList rows={data?.callSheets ?? []} titleKey="location" metaKeys={["title_id","call_time","status"]} empty="No call sheets yet." />
      </section>

      <section id="crew" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <h3 className="text-xl font-semibold">Crew & Resources</h3>
        <div className="mt-4 grid gap-3 md:grid-cols-4">
          <TitleSelect options={titleOptions} value={titleId} onChange={setTitleId} />
          <select aria-label="Crew schedule event" value={eventId} onChange={(e) => setEventId(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm"><option value="">Select schedule event</option>{eventOptions.map((event: any) => <option key={event.id} value={event.id}>{event.label}</option>)}</select>
          <input aria-label="Crew name" value={crewName} onChange={(e) => setCrewName(e.target.value)} placeholder="Crew member name" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <input aria-label="Crew role" value={crewRole} onChange={(e) => setCrewRole(e.target.value)} placeholder="Role / department" className="rounded-lg border border-line bg-white px-3 py-2 text-sm" />
        </div>
        <button disabled={crew.isPending || !titleId || !eventId || !crewName.trim() || !crewRole.trim()} onClick={() => crew.mutate()} className="mt-3 rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Add crew assignment</button>
        <RecordList rows={data?.crew ?? []} titleKey="crew_name" metaKeys={["title_id","crew_role","status"]} empty="No crew assignments yet." />
      </section>

      <section id="dit" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <h3 className="text-xl font-semibold">DIT & Camera-to-Cloud</h3><p className="mt-1 text-sm text-muted">Existing DIT manifest and dual-vault verification workspace reused.</p>
        <div className="mt-4"><DitAgentDesk actor={actor} /></div>
      </section>

      <section id="deliveries" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <h3 className="text-xl font-semibold">Deliveries</h3><p className="mt-1 text-sm text-muted">Use Bridge’s existing authorised delivery workspace.</p><Link to="/deliveries" className="mt-3 inline-flex text-sm font-semibold text-accent underline">Open Delivery Desk →</Link>
      </section>

      <section id="finance" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <h3 className="text-xl font-semibold">Finance & Service Payments</h3><p className="mt-1 text-sm text-muted">Your own approved service quotes and orders. Checkout is restricted to Razorpay Test Mode. Payment completion does not alter QC, rights, legal or publication status.</p>
        <div className="mt-4 space-y-3">
          {(data?.quotes ?? []).map((quote: any) => <div key={quote.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3"><div><p className="text-sm font-semibold">{quote.quote_number}</p><p className="text-xs text-muted">Title {quote.title_id} · {quote.status} · ₹{(Number(quote.total_paise)/100).toFixed(2)}</p></div>{quote.status === "QUOTED" ? <button onClick={() => void payQuote(quote.id).catch((e) => setError(e instanceof Error ? e.message : "Test payment could not start"))} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold">Accept & pay (Test)</button> : null}</div>)}
          {(data?.orders ?? []).map((order: any) => <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3"><div><p className="text-sm font-semibold">Service order · {order.status}</p><p className="text-xs text-muted">₹{(Number(order.amount_paise)/100).toFixed(2)} · {order.currency} · Refunded ₹{(Number(order.refunded_amount_paise)/100).toFixed(2)}</p></div>{order.status === "PAYMENT_PENDING" ? <button onClick={() => void openTestCheckout(order.id).catch((e) => setError(e instanceof Error ? e.message : "Test checkout could not start"))} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold">Resume Test checkout</button> : null}</div>)}
          {!data?.quotes?.length && !data?.orders?.length ? <p className="text-sm text-muted">No service quotes or orders are associated with this account yet.</p> : null}
        </div>
      </section>
    </div>
  );
}

function TitleSelect({ options, value, onChange }: { options: Array<{id:string;name:string}>; value: string; onChange: (value:string) => void }) {
  return <select aria-label="Studio title" value={value} onChange={(e) => onChange(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm"><option value="">Select Studio title</option>{options.map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}</select>;
}

function RecordList({ rows, titleKey, metaKeys, empty }: { rows: any[]; titleKey: string; metaKeys: string[]; empty: string }) {
  return <div className="mt-4 divide-y divide-line rounded-xl border border-line">{rows.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><p className="text-sm font-semibold">{row[titleKey]}</p><p className="text-xs text-muted">{metaKeys.map((key) => row[key]).filter(Boolean).join(" · ")}</p></div>)}{!rows.length ? <p className="p-3 text-sm text-muted">{empty}</p> : null}</div>;
}

async function loadRazorpay() {
  if ((window as Window & { Razorpay?: unknown }).Razorpay) return;
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) { existing.addEventListener("load", () => resolve(), { once: true }); existing.addEventListener("error", () => reject(new Error("Razorpay Checkout failed to load")), { once: true }); return; }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Razorpay Checkout failed to load"));
    document.body.appendChild(script);
  });
}
