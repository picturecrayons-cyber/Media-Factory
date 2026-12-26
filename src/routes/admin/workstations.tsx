import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StoryConceptDesk } from "@/components/bridge/story-concept-desk";
import { hasPermission } from "@/lib/bridge/rbac";
import type { BridgeActor } from "@/lib/bridge/session";
import { listAdminWorkstations, listLegalReviewQueue, listQcReviewQueue, reviewAdminTitle, setBuyerPublicationGate } from "@/lib/bridge/admin-workstations";
import { buyerGateDisplayState, buyerReleaseExclusion, missingBuyerGateEvidence, type BuyerGate } from "@/lib/bridge/buyer-release-gates";
import { listDuplicateReviews, openDuplicateReview, decideDuplicateReview } from "@/lib/bridge/duplicate-reconciliation";
import { classifyAsset, assetKindIssues, formatBytes, summarizeTitleAssets, VERIFICATION_LABELS } from "@/lib/bridge/asset-reconciliation";
import { auditActorLabel, auditCompleteness, auditReason, auditTitleLabel } from "@/lib/bridge/audit-reconciliation";

export const Route = createFileRoute("/admin/workstations")({
  component: AdminWorkstations,
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
    tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
  }),
});

const TABS = ["Titles", "Concepts", "QC", "Rights", "Assets", "Buyers", "Deliveries", "Audit"] as const;
type Tab = (typeof TABS)[number];

const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Draft", UPLOADING: "Uploading", PREPARING: "Preparing", QC_REVIEW: "QC Review",
  RIGHTS_REVIEW: "Rights Review", LICENSING_READY: "Licensing Ready", LIVE_FOR_BUYERS: "Live for Buyers",
  IN_NEGOTIATION: "In Negotiation", LICENSED: "Licensed", DELIVERED: "Delivered",
};

function LegalReviewerQueue({ data }: { data: { titles: Array<{ id: string; name: string; language: string; status: string }> } }) {
  const legalQueue = data.titles;
  return (
    <section className="space-y-4">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Legal Review</p>
        <h2 className="font-display text-xl font-semibold">Pending legal decisions</h2>
        <p className="text-sm text-muted">Review ownership evidence and signed agreements. QC and publishing decisions remain separate.</p>
      </header>
      {legalQueue.length ? legalQueue.map((title: any) => (
        <article key={title.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
          <div className="min-w-0">
            <h3 className="font-semibold">{title.name}</h3>
            <p className="text-xs text-muted">{title.language} · Rights review pending</p>
          </div>
          <Link to={"/title/$id" as any} params={{ id: title.id } as any} search={{ stage: "Business" } as any}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-fg px-5 text-sm font-semibold text-bg">
            Review documents →
          </Link>
        </article>
      )) : <p className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">No pending legal reviews.</p>}
    </section>
  );
}

function QcReviewerQueue({ data }: { data: { titles: Array<{ id: string; name: string; language: string; status: string }> } }) {
  const qcQueue = data.titles;
  return (
    <section className="space-y-4">
      <header><p className="text-xs font-semibold uppercase tracking-wide text-muted">QC Review</p><h2 className="font-display text-xl font-semibold">Pending technical reviews</h2></header>
      {qcQueue.length ? qcQueue.map((title: any) => (
        <article key={title.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
          <strong>{title.name}</strong>
          <Link to={"/title/$id" as any} params={{ id: title.id } as any} search={{ stage: "QC" } as any}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-fg px-5 text-sm font-semibold text-bg">
            Review master →
          </Link>
        </article>
      )) : <p className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">No pending QC reviews.</p>}
    </section>
  );
}

function AdminWorkstations() {
  return (
    <RequireBridge allow="internal">
      {(actor) => <BridgeShell actor={actor} title="Admin"><WorkstationBody actor={actor} /></BridgeShell>}
    </RequireBridge>
  );
}

function WorkstationBody({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const legalReviewer = actor.internalRole === "legal_reviewer";
  const qcReviewer = actor.internalRole === "qc_reviewer";
  const reviewerQuery = useQuery({
    queryKey: ["reviewer-queue", actor.internalRole],
    queryFn: () => legalReviewer ? listLegalReviewQueue() : listQcReviewQueue(),
    enabled: legalReviewer || qcReviewer,
  });
  const adminQuery = useQuery({
    queryKey: ["admin-workstations"],
    queryFn: () => listAdminWorkstations(),
    enabled: !legalReviewer && !qcReviewer,
  });
  const review = useMutation({
    mutationFn: reviewAdminTitle,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-workstations"] }),
  });
  const gate = useMutation({
    mutationFn: setBuyerPublicationGate,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-workstations"] }),
  });
  const search = Route.useSearch();
  const [activeTab, setActiveTab] = useState<Tab>(search.tab ?? "Titles");

  if (legalReviewer || qcReviewer) {
    if (reviewerQuery.isLoading) return <div className="p-8 text-sm text-muted">Loading review queue…</div>;
    if (reviewerQuery.isError || !reviewerQuery.data) return <div className="rounded-2xl border border-line bg-surface p-8 text-sm">Unable to load the assigned review queue.</div>;
    return legalReviewer
      ? <LegalReviewerQueue data={reviewerQuery.data} />
      : <QcReviewerQueue data={reviewerQuery.data} />;
  }

  const data = adminQuery.data;
  if (adminQuery.isLoading) return <div className="p-8 text-sm text-muted">Loading Admin…</div>;
  if (adminQuery.isError || !data) return <div className="rounded-2xl border border-line bg-surface p-8 text-sm">Unable to load the Bridge operational backend.</div>;

  const titleName = new Map(data.titles.map((t: any) => [t.id, t.name]));
  const qcQueue = data.titles.filter((t: any) => t.status === "QC_REVIEW");
  const rightsQueue = data.titles.filter((t: any) => t.status === "RIGHTS_REVIEW");
  const ready = data.titles.filter((t: any) => ["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(t.status) && t.reconciliation !== "TEST_EXCLUDED");
  const verifiedReady = ready.filter((t: any) => t.reconciliation === "VERIFIED");

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-line bg-surface p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Bridge Admin</p>
        <div className="mt-2 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="font-display text-3xl font-semibold">Control titles. Clear gates. Release safely.</h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">Internal controls only. Buyer visibility stays fail-closed until the canonical title clears its required gates.</p>
          </div>
          <Link to="/admin" className="text-sm text-accent hover:underline">← Admin overview</Link>
        </div>
      </section>

      <nav className="flex gap-2 overflow-x-auto border-b border-line pb-2">
        {TABS.map((tab) => (
          <button key={tab} type="button" onClick={() => { setActiveTab(tab); review.reset(); gate.reset(); }}
            className={"whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium transition " + (activeTab === tab ? "bg-fg text-bg" : "border border-line bg-surface text-muted hover:text-fg")}>
            {tab}
          </button>
        ))}
      </nav>

      {activeTab === "Titles" ? (
        <TitleQueue titles={data.titles} review={review} />
      ) : activeTab === "Concepts" ? (
        <StoryConceptDesk />
      ) : activeTab === "QC" ? (
        <ReviewQueue title="QC Review" description="Technical gate only: verified master and artwork. Separate from rights/legal review." titles={qcQueue}
          canAct={hasPermission(actor, "title.qc_review")} actions={[["PASS", "Approve → Rights"], ["FAIL", "Fail QC"]]} mutation={review} />
      ) : activeTab === "Rights" ? (
        <ReviewQueue title="Rights Review" description="Legal gate only, separate from QC/assets: ownership, territory, language and window. Approve needs QC passed plus legal approval with a valid grant recorded in the title Business desk." titles={rightsQueue}
          canAct={hasPermission(actor, "title.rights_review")} actions={[["APPROVE", "Approve → Licensing"], ["REJECT", "Reject"]]} mutation={review} />
      ) : activeTab === "Assets" ? (
        <AssetsDesk titles={data.titles} assets={data.assets} assetVersions={data.assetVersions} />
      ) : activeTab === "Buyers" ? (
        <BuyerRelease titles={data.titles} gateCertifications={data.gateCertifications ?? []} canApprove={hasPermission(actor, "title.approve")}
          onGate={(titleId, gateName) => { const notes = window.prompt(`Reason for certifying ${gateName} (recorded in audit trail):`) ?? ""; if (notes.trim().length >= 8) gate.mutate({ data: { titleId, gate: gateName as "OTT" | "PACKAGING" | "CURATION" | "DELIVERY", decision: "PASS", notes } }); }} />
      ) : activeTab === "Deliveries" ? (
        <div className="space-y-6">
          <SimpleTable title="Licensing & Delivery" description={verifiedReady.length + " verified · " + (ready.length - verifiedReady.length) + " blocked (label alone is not readiness; test titles excluded)"}
            rows={ready} fields={["name", "status", "language", "reconciliation", "reconciliation_reasons", "updated_at"]} />
          <SimpleTable title="Destination Packages" description={data.packages.length + " persisted packages"}
            rows={data.packages} fields={["title_name", "title_language", "destination", "package_version", "readiness_state", "commercial_model", "authorized_at"]} />
          <SimpleTable title="Bridge Publications" description={data.publications.length + " persisted authorization records"}
            rows={data.publications} titleName={titleName} fields={["title_name", "title_language", "authorization_status", "territories", "languages", "language_match", "window_end"]} />
        </div>
      ) : (
        <AuditHistory rows={data.audit} />
      )}

      {review.isError || gate.isError ? <p className="rounded-xl border border-line p-4 text-sm">Action failed: {String(review.error ?? gate.error)}</p> : null}
    </div>
  );
}

function TitleQueue({ titles, review }: { titles: any[]; review: any }) {
  return (
    <section className="space-y-3">
      <SectionHeader title="Film submissions" description="New creator and studio submissions appear here. Open a title to review its existing workflow and evidence." />
      <div className="overflow-hidden rounded-2xl border border-line bg-surface">
        {titles.length ? titles.slice(0, 100).map((title) => (
          <div key={title.id} className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">{title.name}</p>
              <p className="mt-1 text-xs text-muted">{STATUS_LABELS[title.status] ?? title.status} · {title.language}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {title.status === "PREPARING" ? <ActionButton label="Accept → QC" onClick={() => review.mutate({ data: { titleId: title.id, decision: "ACCEPT" } })} disabled={review.isPending} /> : null}
              <Link to="/title/$id" params={{ id: title.id }} className="rounded-full border border-line px-3.5 py-1.5 text-xs text-muted hover:border-line-strong hover:text-fg">Open</Link>
            </div>
          </div>
        )) : <Empty text="No titles in the Bridge catalog." />}
      </div>
    </section>
  );
}

function DuplicateReviewSection() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["duplicate-reviews"], queryFn: () => listDuplicateReviews() });
  const openMutation = useMutation({ mutationFn: openDuplicateReview, onSuccess: () => qc.invalidateQueries({ queryKey: ["duplicate-reviews"] }) });
  const decideMutation = useMutation({ mutationFn: decideDuplicateReview, onSuccess: () => qc.invalidateQueries({ queryKey: ["duplicate-reviews"] }) });
  const reviews = [...(query.data?.reviews ?? []), ...(query.data?.knownCandidates ?? [])];
  return <section id="duplicate-reviews" className="space-y-4">
    <div><h3 className="font-display text-2xl font-semibold">11 · Duplicate Title Review</h3><p className="text-sm text-muted">Review identity and dependency conflicts before any reconciliation. Approval only creates a reconciliation-ready record; title references are never changed here.</p></div>
    {query.isLoading ? <Empty text="Loading duplicate reviews…"/> : query.isError ? <Empty text="Unable to load duplicate reviews."/> : !reviews.length ? <Empty text="No duplicate candidates require review."/> : <div className="space-y-3">{reviews.map((r:any)=><div key={r.id} className="rounded-2xl border border-line bg-elevated p-4 space-y-3">
      <div><p className="font-medium">{r.candidateName} → {r.canonicalName}</p><p className="text-xs text-muted">{r.status} · identity {r.identityConfidence} · Loop {r.loopIdentityStatus ?? "BLOCKED"}</p></div>
      <div className="grid gap-2 text-xs sm:grid-cols-3"><span>Rights: {r.rightsConflictStatus ?? "UNRESOLVED"}</span><span>Territory: {r.territoryConflictStatus ?? "UNRESOLVED"}</span><span>Window: {r.windowConflictStatus ?? "UNRESOLVED"}</span><span>Assets: {r.assetReferenceStatus ?? "UNRESOLVED"}</span><span>Delivery: {r.deliveryReferenceStatus ?? "UNRESOLVED"}</span><span>Buyer mappings: {r.buyerMappingStatus ?? "UNRESOLVED"}</span></div>
      {!r.persisted ? <Button size="sm" disabled={openMutation.isPending} onClick={() => openMutation.mutate({ data: { candidateTitleId: r.candidateTitleId, canonicalTitleId: r.canonicalTitleId } })}>Open review</Button> : <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={decideMutation.isPending} onClick={() => decideMutation.mutate({ data: { reviewId: r.id, decision: "HOLD", identityConfidence: r.identityConfidence, rightsConflictStatus: r.rightsConflictStatus ?? "UNKNOWN", territoryConflictStatus: r.territoryConflictStatus ?? "UNKNOWN", windowConflictStatus: r.windowConflictStatus ?? "UNKNOWN", assetReferenceStatus: r.assetReferenceStatus ?? "UNKNOWN", deliveryReferenceStatus: r.deliveryReferenceStatus ?? "UNKNOWN", buyerMappingStatus: r.buyerMappingStatus ?? "UNKNOWN" } })}>Hold</Button><Button size="sm" variant="outline" disabled={decideMutation.isPending} onClick={() => decideMutation.mutate({ data: { reviewId: r.id, decision: "NO_MERGE", identityConfidence: r.identityConfidence, rightsConflictStatus: r.rightsConflictStatus ?? "UNKNOWN", territoryConflictStatus: r.territoryConflictStatus ?? "UNKNOWN", windowConflictStatus: r.windowConflictStatus ?? "UNKNOWN", assetReferenceStatus: r.assetReferenceStatus ?? "UNKNOWN", deliveryReferenceStatus: r.deliveryReferenceStatus ?? "UNKNOWN", buyerMappingStatus: r.buyerMappingStatus ?? "UNKNOWN" } })}>No merge</Button><Button size="sm" disabled={decideMutation.isPending || r.identityConfidence !== "CONFIRMED"} onClick={() => decideMutation.mutate({ data: { reviewId: r.id, decision: "APPROVE", identityConfidence: "CONFIRMED", rightsConflictStatus: r.rightsConflictStatus ?? "CLEAR", territoryConflictStatus: r.territoryConflictStatus ?? "CLEAR", windowConflictStatus: r.windowConflictStatus ?? "CLEAR", assetReferenceStatus: r.assetReferenceStatus ?? "CLEAR", deliveryReferenceStatus: r.deliveryReferenceStatus ?? "CLEAR", buyerMappingStatus: r.buyerMappingStatus ?? "CLEAR" } })}>Approve reconciliation</Button></div>}
    </div>)}</div>}
  </section>;
}

function AssetsDesk({ titles, assets, assetVersions }: { titles: any[]; assets: any[]; assetVersions: any[] }) {
  const titleById = new Map(titles.map((t) => [t.id, t]));
  const summaries = summarizeTitleAssets(titles, assets);
  const blocked = summaries.filter((s) => !s.qcReady);
  return (
    <section className="space-y-4">
      <SectionHeader title="Assets — reconciliation"
        description={assets.length + " base assets · " + assetVersions.length + " versioned assets · objects live in OCI (the legacy column name is s3_key). Nothing here marks an asset verified — each row shows the verification path it already has."} />
      {blocked.length ? (
        <div className="rounded-2xl border border-line bg-surface p-4 text-sm">
          <p className="font-medium">⚠ {blocked.length} title{blocked.length === 1 ? "" : "s"} will block at QC on assets</p>
          <p className="mt-1 text-muted">QC needs a verified master + verified poster. See the next step per title below.</p>
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-surface p-4 text-sm">✓ Every title with assets has a reconciled master + poster.</div>
      )}
      <div className="space-y-3">
        {summaries.map((s) => (
          <div key={s.titleId} className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">{s.titleName}</p>
              <span className="text-xs text-muted">{s.assetCount} assets{s.issueCount ? " · " + s.issueCount + " issue" + (s.issueCount === 1 ? "" : "s") : ""}</span>
            </div>
            <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
              <span>Master: {s.master === "MISSING" ? "✕ Missing" : VERIFICATION_LABELS[s.master]}</span>
              <span>Poster: {s.poster === "MISSING" ? "✕ Missing" : VERIFICATION_LABELS[s.poster]}</span>
            </div>
            <p className="mt-2 text-xs text-muted">Next: {s.nextStep}</p>
          </div>
        ))}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
            <tr><th className="px-3 py-3">Title</th><th className="px-3 py-3">Kind</th><th className="px-3 py-3">Verification</th><th className="px-3 py-3">Size</th><th className="px-3 py-3">OCI object key</th><th className="px-3 py-3">Issues</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {assets.slice(0, 100).map((a: any) => {
              const issues = assetKindIssues(a);
              return (
                <tr key={a.id}>
                  <td className="max-w-[200px] truncate px-3 py-3">{titleById.get(a.title_id)?.name ?? a.title_id}</td>
                  <td className="px-3 py-3">{a.kind}</td>
                  <td className="px-3 py-3">{VERIFICATION_LABELS[classifyAsset(a, titleById.get(a.title_id))]}</td>
                  <td className="px-3 py-3">{formatBytes(a.byte_size)}</td>
                  <td className="max-w-[320px] truncate px-3 py-3 text-xs text-muted">{a.verified_object_key || a.s3_key}</td>
                  <td className="px-3 py-3 text-xs">{issues.length ? issues.join("; ") : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {assets.length > 100 ? <p className="text-xs text-muted">Showing first 100 of {assets.length} assets — per-title summary above covers all loaded rows.</p> : null}
    </section>
  );
}

function Empty({ text }: { text: string }) { return <div className="rounded-2xl border border-dashed border-line p-6 text-sm text-muted">{text}</div>; }

function RecordTable({ rows, fields, titleName }: { rows: any[]; fields: string[]; titleName: Map<any, any> }) {
  if (!rows.length) return <Empty text="No persisted records."/>;
  return <div className="overflow-x-auto rounded-2xl border border-line"><table className="w-full min-w-[760px] text-left text-sm"><thead className="border-b border-line text-xs uppercase tracking-wider text-muted"><tr>{fields.map(f=><th key={f} className="px-3 py-3">{f.replaceAll("_"," ")}</th>)}</tr></thead><tbody className="divide-y divide-line">{rows.slice(0,50).map((row,i)=><tr key={String(row.id ?? row.user_id ?? i)}>{fields.map(f=><td key={f} className="max-w-[320px] truncate px-3 py-3">{f==="title_id" ? (titleName.get(row[f]) ?? row[f]) : typeof row[f] === "object" ? JSON.stringify(row[f]) : String(row[f] ?? "—")}</td>)}</tr>)}</tbody></table></div>;
}

function SectionHeader({ title, description }: { title: string; description: string }) {
  return <div><h3 className="font-display text-2xl font-semibold">{title}</h3><p className="text-sm text-muted">{description}</p></div>;
}
function ActionButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <Button size="sm" disabled={disabled} onClick={onClick}>{label}</Button>;
}
function ReviewQueue({ title, description, titles, canAct, actions, mutation }: { title: string; description: string; titles: any[]; canAct: boolean; actions: [string, string][]; mutation: any }) {
  return <section className="space-y-3"><SectionHeader title={title} description={description} />{titles.length ? titles.map((t) => <div key={t.id} className="flex items-center justify-between rounded-2xl border border-line p-4"><span>{t.name}</span>{canAct ? <div className="flex gap-2">{actions.map(([decision, label]) => <ActionButton key={decision} label={label} disabled={mutation.isPending} onClick={() => { if (decision === "APPROVE" || decision === "REJECT") { const notes = window.prompt(`Decision reason for ${t.name} (recorded in audit trail):`) ?? ""; if (notes.trim().length < 8) return; mutation.mutate({ data: { titleId: t.id, decision, notes } }); } else mutation.mutate({ data: { titleId: t.id, decision } }); }} />)}</div> : <span className="text-xs text-muted">Review reserved to designated {title.startsWith("QC") ? "QC Reviewer" : "Legal Reviewer"} or Super Admin</span>}</div>) : <Empty text="Queue is clear." />}</section>;
}
function SimpleTable({ title, description, rows, fields, titleName }: { title: string; description: string; rows: any[]; fields: string[]; titleName?: Map<any, any> }) {
  return <section className="space-y-3"><SectionHeader title={title} description={description} /><RecordTable rows={rows} fields={fields} titleName={titleName ?? new Map()} /></section>;
}
function AuditHistory({ rows }: { rows: any[] }) {
  return (
    <section className="space-y-3">
      <SectionHeader title="Audit History" description="Persisted operator activity with actor, title mapping, reason and evidence. Rows flagged evidence not recorded must not be treated as proof a decision was valid." />
      {rows.length ? (
        <div className="overflow-x-auto rounded-2xl border border-line"><table className="w-full min-w-[860px] text-left text-sm">
          <thead className="border-b border-line text-xs uppercase tracking-wider text-muted"><tr>{["Action", "Title", "Actor", "Reason / evidence", "When"].map((h) => <th key={h} className="px-3 py-3">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">{rows.slice(0, 100).map((row: any) => {
            const missing = auditCompleteness(row);
            const reason = auditReason(row);
            return <tr key={row.id}>
              <td className="px-3 py-3">{row.action}</td>
              <td className="max-w-[260px] truncate px-3 py-3">{auditTitleLabel(row)}</td>
              <td className="max-w-[220px] truncate px-3 py-3">{auditActorLabel(row)}</td>
              <td className="max-w-[320px] px-3 py-3">{missing.length ? <span className="text-amber-500">⚠ evidence not recorded: {missing.join(", ")}</span> : reason ?? "—"}</td>
              <td className="whitespace-nowrap px-3 py-3">{row.created_at ? new Date(row.created_at).toLocaleString() : "—"}</td>
            </tr>;
          })}</tbody>
        </table></div>
      ) : <Empty text="No persisted records." />}
    </section>
  );
}
function BuyerRelease({ titles, gateCertifications, canApprove, onGate }: { titles: any[]; gateCertifications: any[]; canApprove: boolean; onGate: (titleId: string, gateName: string) => void }) {
  const gates: { gate: BuyerGate; label: string; field: string }[] = [
    { gate: "OTT", label: "OTT", field: "ott_preparation_status" },
    { gate: "PACKAGING", label: "Packaging", field: "packaging_status" },
    { gate: "CURATION", label: "Curation", field: "curation_status" },
    { gate: "DELIVERY", label: "Delivery", field: "delivery_status" },
  ];
  const certByTitle = new Map(gateCertifications.map((g: any) => [g.title_id, g]));
  const eligible = titles.filter((t) => !buyerReleaseExclusion({ name: t.name, status: t.status, submissionType: t.submission_type }));
  const excludedCount = titles.length - eligible.length;
  return (
    <section className="space-y-3">
      <SectionHeader title="Buyer release" description="Gate status below is the stored certification — PENDING until certified with canonical evidence. Draft, test, concept and in-review titles cannot be certified." />
      {excludedCount ? (
        <p className="rounded-xl border border-line p-3 text-xs text-muted">
          {excludedCount} draft / test / concept / in-review title(s) excluded — buyer gates open only at LICENSING_READY with QC, legal, rights and verified-asset evidence.
        </p>
      ) : null}
      {eligible.length ? eligible.map((t) => {
        const cert = certByTitle.get(t.id);
        const evidence = {
          qcPassed: t.qc_passed === true,
          legalApproved: t.legal_approved === true,
          validGrant: t.valid_grant === true,
          verifiedMasterAndArtwork: t.verified_assets === true,
          destinationPackageReady: t.package_ready === true,
          certified: {
            OTT: cert?.ott_preparation_status ?? null,
            PACKAGING: cert?.packaging_status ?? null,
            CURATION: cert?.curation_status ?? null,
            DELIVERY: cert?.delivery_status ?? null,
          },
        };
        return (
          <div key={t.id} className="space-y-2 rounded-2xl border border-line p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{t.name}</span>
              <span className="text-xs text-muted">{STATUS_LABELS[t.status] ?? t.status}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {gates.map(({ gate, label, field }) => {
                const state = buyerGateDisplayState(gate, cert?.[field]);
                const missing = missingBuyerGateEvidence({ name: t.name, status: t.status, submissionType: t.submission_type }, gate, evidence);
                return (
                  <span key={gate} className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-xs">
                    {label}: {state === "READY" ? "✓ READY" : state === "BLOCKED" ? "✕ BLOCKED" : "○ PENDING"}
                    {canApprove && state !== "READY" ? (
                      <ActionButton label={"Certify " + label} disabled={missing.length > 0} onClick={() => onGate(t.id, gate)} />
                    ) : null}
                    {state !== "READY" && missing.length ? <span className="text-muted">needs {missing.join(", ")}</span> : null}
                  </span>
                );
              })}
            </div>
            {!canApprove ? <p className="text-xs text-muted">Certification reserved to Super Admin</p> : null}
          </div>
        );
      }) : <Empty text="No title has reached LICENSING_READY yet — nothing can be buyer-certified." />}
    </section>
  );
}
