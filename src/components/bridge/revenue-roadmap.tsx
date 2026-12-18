type Audience = "creator" | "studio" | "admin";

const plans = [
  {
    title: "Film licensing & distribution",
    status: "Existing workflow · title approval required",
    detail: "Buyer licensing payments use the existing Razorpay checkout and server-side verification. A title earns only after Bridge confirms rights, approves the licence and records the transaction.",
    adminDetail: "Existing buyer checkout and licensing workflow. Revenue depends on approved rights, buyer demand, captured payment and finance reconciliation.",
    action: "Licensing desk",
    href: "/cms?tab=licensing",
  },
  {
    title: "Production & media services",
    status: "Rate and fulfilment gated",
    detail: "Camera-to-cloud ingest, storage, DIT, artwork preparation, QC support, localization and destination delivery can generate service revenue when an active rate and verified fulfilment are available.",
    adminDetail: "Quotes use configured service rates, tax and cost basis. Activate customer sales only after operations verifies capacity and fulfilment.",
    action: "Service readiness",
    href: "/admin/services",
  },
  {
    title: "Creator & Studio subscriptions",
    status: "Roadmap · not yet for sale",
    detail: "Plan tiers can package storage, team access and production tools. Do not display a price or charge users until plan entitlements, limits and recurring billing are implemented and tested.",
    adminDetail: "Next SaaS revenue stream: Free, Creator and Studio tiers, storage allowances, seats and add-ons. Pricing and billing activation remain a separate release.",
    action: "Account & billing",
    href: "/account",
  },
  {
    title: "Storage, archive & transfer",
    status: "Roadmap · metering required",
    detail: "Meter primary/recovery storage, proxy processing, restore and delivery usage before billing for capacity or usage.",
    adminDetail: "Usage-based revenue requires accurate OCI metering, lifecycle/restore events, quota enforcement and invoice reconciliation before launch.",
    action: "Storage operations",
    href: "/workspace",
  },
  {
    title: "Investor & partner participation",
    status: "Agreement and ledger gated",
    detail: "Show only assigned capital and participation. Distributions are payable only when approved agreements and reconciled settlement records exist.",
    adminDetail: "Partner participation is governed by signed agreements and beneficiary-specific settlement rules; never infer a payout from projected revenue.",
    action: "Commercial records",
    href: "/cms?tab=licensing",
  },
] as const;

export function RevenueRoadmap({ audience }: { audience: Audience }) {
  const admin = audience === "admin";
  const visible = admin ? plans : plans.filter((plan) =>
    ["Film licensing & distribution", "Production & media services", "Creator & Studio subscriptions", "Storage, archive & transfer"].includes(plan.title),
  );
  return (
    <section id="revenue-roadmap" className="space-y-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">{admin ? "Business model" : "Growth & earnings"}</p>
          <h2 className="mt-1 font-display text-xl font-semibold">{admin ? "Revenue generation plan" : "Revenue opportunities"}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            {admin
              ? "Prioritized revenue streams for Crayons Bridge and connected applications. Statuses describe product readiness, not forecast revenue."
              : "Ways to earn or use paid services. Your actual amounts appear separately only from verified payments and settlements."}
          </p>
        </div>
        {admin ? <a href="/admin/services" className="text-sm font-semibold text-accent hover:underline">Manage service readiness →</a> : <a href="/account" className="text-sm font-semibold text-accent hover:underline">Open billing →</a>}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((plan) => (
          <article key={plan.title} className="flex flex-col rounded-xl border border-line p-4">
            <div className="flex-1">
              <h3 className="font-semibold">{plan.title}</h3>
              <p className="mt-1 text-xs font-medium text-muted">{plan.status}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted">{admin ? plan.adminDetail : plan.detail}</p>
            </div>
            <a href={plan.href} className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline">{plan.action} →</a>
          </article>
        ))}
      </div>
      <p className="text-xs text-muted">
        No projected ₹ income, commissions or payout percentages are shown here. Only approved rates, captured payments and reconciled ledger entries can become financial figures.
      </p>
    </section>
  );
}
