import { useState, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import { FilmFlowList, useProductionFilms } from "@/components/bridge/admin-desks";
import { listTitleAssets, listProductionAssets, setTitleAssetDisplayLabel, listTitleAssetDisplayLabelHistory } from "@/lib/bridge/assets";
import { getTitle } from "@/lib/bridge/titles";
import { getTitleWorkflow, getTitleRevenue } from "@/lib/bridge/workflow";
import { listBridgeAgreementDrafts } from "@/lib/bridge/agreement-drafts";

export const Route = createFileRoute("/admin/titles")({ component: Page });

type CommandTab = "Overview" | "Media Vault" | "Captions" | "Rights & Legal" | "Distribution" | "Statements" | "Activity";
const COMMAND_TABS: CommandTab[] = ["Overview", "Media Vault", "Captions", "Rights & Legal", "Distribution", "Statements", "Activity"];

function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Production Titles">
      <DeskHeader desk="Titles" purpose="Canonical film records, readiness and distribution status." whoNext="super_admin" />
      <div className="space-y-6"><FilmFlowList /><TitlesBody /></div>
    </BridgeShell>)}</RequireBridge>;
}

function money(paise: number | null | undefined, currency = "INR") {
  if (paise == null || !Number.isFinite(paise)) return "Not available";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(paise / 100);
}
function dateText(value: string | null | undefined) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function human(value: string | null | undefined) {
  return value ? value.replaceAll("_", " ").toLowerCase().replace(/(^|\\s)\\S/g, (s) => s.toUpperCase()) : "Not recorded";
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5"><h3 className="mb-3 text-sm font-semibold">{title}</h3>{children}</section>;
}
function Field({ label, value }: { label: string; value: ReactNode }) {
  return <div className="min-w-0 rounded-xl border border-line bg-elevated/40 p-3"><p className="text-[11px] text-muted">{label}</p><p className="mt-1 break-words text-sm font-medium">{value}</p></div>;
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}

function TitlesBody() {
  const { titles, publications, titlesQ, publicationsQ } = useProductionFilms();
  const [selectedId, setSelectedId] = useState("");
  const [tab, setTab] = useState<CommandTab>("Overview");
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState("");
  const [labelSaveError, setLabelSaveError] = useState("");
  const [labelSaving, setLabelSaving] = useState(false);
  const queryClient = useQueryClient();
  const activeId = selectedId || titles[0]?.id || "";
  const publication = publications.find((item) => item.id === activeId);

  // Title, QC, legal, rights and publication records remain read-only here.
  // The only write exposed by this desk is the audited display-label override.
  const titleQ = useQuery({
    queryKey: ["bridge-command-title", activeId],
    queryFn: () => getTitle({ data: { id: activeId } }),
    enabled: Boolean(activeId),
    retry: false,
  });
  const assetsQ = useQuery({
    queryKey: ["bridge-command-assets", activeId],
    queryFn: () => listTitleAssets({ data: { titleId: activeId } }),
    enabled: Boolean(activeId) && (tab === "Media Vault" || tab === "Captions"),
    retry: false,
  });
  const productionAssetsQ = useQuery({
    queryKey: ["bridge-command-production-assets", activeId],
    queryFn: () => listProductionAssets({ data: { titleId: activeId } }),
    enabled: Boolean(activeId) && tab === "Media Vault",
    retry: false,
  });
  const labelHistoryQ = useQuery({
    queryKey: ["bridge-command-asset-label-history", activeId],
    queryFn: () => listTitleAssetDisplayLabelHistory({ data: { titleId: activeId } }),
    enabled: Boolean(activeId) && tab === "Media Vault",
    retry: false,
  });
  const workflowQ = useQuery({
    queryKey: ["bridge-command-workflow", activeId],
    queryFn: () => getTitleWorkflow({ data: { titleId: activeId } }),
    enabled: Boolean(activeId) && tab === "Rights & Legal",
    retry: false,
  });
  const agreementsQ = useQuery({
    queryKey: ["bridge-command-agreements", activeId],
    queryFn: () => listBridgeAgreementDrafts({ data: { titleId: activeId } }),
    enabled: Boolean(activeId) && (tab === "Rights & Legal" || tab === "Distribution"),
    retry: false,
  });
  const revenueQ = useQuery({
    queryKey: ["bridge-command-revenue", activeId],
    queryFn: () => getTitleRevenue({ data: { titleId: activeId } }),
    enabled: Boolean(activeId) && tab === "Statements",
    retry: false,
  });

  if (titlesQ.isPending) return <p className="text-sm text-muted">Loading canonical production titles…</p>;
  if (titlesQ.isError) return <p role="alert" className="text-sm text-accent">Production titles unavailable. No title status is inferred.</p>;
  if (!titles.length) return <Empty>No production titles are available in the current production-title register.</Empty>;

  const title = titleQ.data?.title;
  const events = titleQ.data?.events ?? [];
  const assets = assetsQ.data?.assets ?? [];
  const productionAssets = productionAssetsQ.data?.assets ?? [];
  const workflow = workflowQ.data;
  const grants = workflow?.grants ?? [];
  const documents = workflow?.documents ?? [];
  const agreements = agreementsQ.data?.drafts ?? [];
  const receipts = revenueQ.data?.receipts ?? [];
  const settlementEvidence = revenueQ.data?.settlementEvidence ?? [];

  async function saveAssetLabel(assetId: string) {
    setLabelSaving(true);
    setLabelSaveError("");
    try {
      await setTitleAssetDisplayLabel({
        data: { titleId: activeId, assetId, displayLabel: labelDraft },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["bridge-command-assets", activeId] }),
        queryClient.invalidateQueries({ queryKey: ["bridge-command-asset-label-history", activeId] }),
      ]);
      setEditingAssetId(null);
      setLabelDraft("");
    } catch (error) {
      setLabelSaveError(error instanceof Error ? error.message : "Could not save the media label.");
    } finally {
      setLabelSaving(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div><p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-accent">Controlled metadata · Production records</p><h2 className="mt-1 font-display text-xl font-semibold">Title Command Centre</h2><p className="mt-1 text-sm text-muted">Canonical Bridge title context. Only media display labels are editable; approval gates remain read-only.</p></div>
          <label className="w-full text-xs text-muted sm:max-w-md">Select film
            <select value={activeId} onChange={(event) => { setSelectedId(event.target.value); setTab("Overview"); }} className="mt-1 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3 text-sm text-fg">
              {titles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        </div>
      </div>

      <nav aria-label="Title Command Centre sections" className="flex gap-2 overflow-x-auto pb-1">
        {COMMAND_TABS.map((item) => <button key={item} type="button" aria-pressed={tab === item} onClick={() => setTab(item)} className={`min-h-10 shrink-0 rounded-full border px-4 text-xs font-semibold transition ${tab === item ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:text-fg"}`}>{item}</button>)}
      </nav>

      {titleQ.isPending ? <Panel title="Title record"><Empty>Loading selected canonical title…</Empty></Panel> : null}
      {titleQ.isError ? <Panel title="Title record"><p role="alert" className="text-sm text-accent">Title record could not be loaded. No fallback data is displayed.</p></Panel> : null}
      {!titleQ.isPending && !titleQ.isError && !title ? <Panel title="Title record"><Empty>Selected title record was not returned.</Empty></Panel> : null}

      {title ? <>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4">
          <div><h3 className="font-display text-lg font-semibold">{title.name}</h3><p className="mt-1 text-xs text-muted">{[title.language, title.year, title.runtimeMinutes ? `${title.runtimeMinutes} min` : null].filter(Boolean).join(" · ")}</p></div>
          <span className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold">{human(title.status)}</span>
        </div>

        {tab === "Overview" ? <>
          <Panel title="Title profile">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Field label="Canonical title ID" value={<span className="font-mono text-xs">{title.id}</span>} />
              <Field label="Original title" value={title.nameMl || "Not recorded"} />
              <Field label="Content type" value={human(title.contentType)} />
              <Field label="Language" value={title.language || "Not recorded"} />
              <Field label="Year" value={title.year ?? "Not recorded"} />
              <Field label="Country" value={title.countryOfOrigin || "Not recorded"} />
              <Field label="Runtime" value={title.runtimeMinutes ? `${title.runtimeMinutes} min` : "Not recorded"} />
              <Field label="Release date" value={dateText(title.releaseDate)} />
              <Field label="Director" value={title.credits?.filter((item) => item.role === "Director").map((item) => item.name).join(", ") || "Not recorded"} />
              <Field label="Owner type" value={human(title.ownerAccountType)} />
              <Field label="Created" value={dateText(title.createdAt)} />
              <Field label="Last updated" value={dateText(title.updatedAt)} />
            </div>
            {title.synopsis ? <p className="mt-4 max-w-4xl whitespace-pre-wrap text-sm leading-6 text-muted">{title.synopsis}</p> : <p className="mt-4 text-sm text-muted">Synopsis not recorded.</p>}
          </Panel>
          <Panel title="Current readiness summary">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Field label="QC / distribution gate" value={publication ? (publication.ready ? "Readiness checks passed" : "Blocked / not ready") : "No publication readiness record"} />
              <Field label="QC status" value={workflowQ.data?.qc?.status ? human(workflowQ.data.qc.status) : "Open Rights & Legal to load reviewer status"} />
              <Field label="Loop publication" value={publication?.publication ? human(publication.publication.authorizationStatus) : "No Bridge publication record"} />
              <Field label="Statements" value="Load Statements tab for captured payments and settlement evidence" />
            </div>
            {publication?.blockers?.length ? <div className="mt-4"><p className="text-xs font-semibold text-muted">Recorded readiness blockers</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">{publication.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul></div> : null}
            {publicationsQ.isError ? <p className="mt-3 text-sm text-accent">Publication readiness could not be loaded.</p> : null}
          </Panel>
        </> : null}

        {tab === "Media Vault" ? <>
          <Panel title="Media Vault · existing Bridge assets">
            <p className="mb-3 text-xs text-muted">Display labels are separate from technical asset types. Editing a label does not rename, move, replace or re-verify the stored file.</p>
            {assetsQ.data?.displayLabelsAvailable === false ? <p className="mb-3 rounded-lg border border-line p-3 text-xs text-muted">Label editing is not enabled yet. The manual-only database migration must be reviewed and applied separately; this screen remains read-only.</p> : null}
            {assetsQ.isPending ? <Empty>Loading media assets…</Empty> : assetsQ.isError ? <p role="alert" className="text-sm text-accent">Media asset register unavailable.</p> : assets.length ? <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead><tr className="border-b border-line text-muted"><th className="py-2 pr-3">Asset ID</th><th className="py-2 pr-3">Display label</th><th className="py-2 pr-3">Technical kind</th><th className="py-2 pr-3">Size</th><th className="py-2 pr-3">Recorded</th><th className="py-2 pr-3">Integrity metadata</th><th className="py-2">Action</th></tr></thead><tbody>{assets.map((asset) => <tr key={asset.id} className="border-b border-line/70 align-top"><td className="py-3 pr-3 font-mono">{asset.id.slice(0, 10)}</td><td className="py-3 pr-3"><span className="font-medium">{asset.displayLabel}</span>{asset.displayLabelCustom ? <span className="ml-2 text-[10px] text-muted">Custom</span> : null}</td><td className="py-3 pr-3">{human(asset.kind)}</td><td className="py-3 pr-3">{asset.byteSize ? `${(asset.byteSize / (1024 ** 3)).toFixed(2)} GB` : "Not recorded"}</td><td className="py-3 pr-3">{dateText(asset.createdAt)}</td><td className="py-3 pr-3">Asset row present; non-zero byte size is not an OCI checksum verification.</td><td className="py-3">{assetsQ.data?.displayLabelsAvailable ? <button type="button" className="rounded-lg border border-line px-3 py-1.5 font-semibold hover:bg-elevated" onClick={() => { setEditingAssetId(asset.id); setLabelDraft(asset.displayLabel); setLabelSaveError(""); }}>Edit label</button> : <span className="text-muted">Read-only</span>}{editingAssetId === asset.id ? <form className="mt-2 min-w-52 space-y-2" onSubmit={(event) => { event.preventDefault(); void saveAssetLabel(asset.id); }}><label className="block text-[11px] text-muted">New display label<input value={labelDraft} onChange={(event) => setLabelDraft(event.target.value)} maxLength={80} required className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-xs text-fg" /></label><div className="flex gap-2"><button type="submit" disabled={labelSaving || !labelDraft.trim()} className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-white disabled:opacity-50">{labelSaving ? "Saving…" : "Save"}</button><button type="button" disabled={labelSaving} onClick={() => { setEditingAssetId(null); setLabelSaveError(""); }} className="rounded-lg border border-line px-3 py-1.5">Cancel</button></div>{labelSaveError ? <p role="alert" className="text-[11px] text-accent">{labelSaveError}</p> : null}</form> : null}</td></tr>)}</tbody></table></div> : <Empty>No active assets were returned.</Empty>}
          </Panel>
          <Panel title="Media label audit history">
            {labelHistoryQ.isPending ? <Empty>Loading label history…</Empty> : labelHistoryQ.isError ? <p role="alert" className="text-sm text-accent">Media label history unavailable.</p> : labelHistoryQ.data?.available === false ? <Empty>History becomes available after the manual-only label migration is applied.</Empty> : labelHistoryQ.data?.events.length ? <ol className="space-y-2">{labelHistoryQ.data.events.map((event) => <li key={event.id} className="rounded-xl border border-line p-3 text-xs"><p className="font-semibold">{event.previousLabel} → {event.displayLabel}</p><p className="mt-1 text-muted">Asset {event.assetId.slice(0, 10)} · {dateText(event.createdAt)} · Super Admin {event.changedBy}</p></li>)}</ol> : <Empty>No media display-label changes have been recorded.</Empty>}
            <p className="mt-3 text-[11px] text-muted">Each saved change adds a new history event. Existing history is never overwritten through this screen.</p>
          </Panel>
          <Panel title="Production asset register">
            {productionAssetsQ.isPending ? <Empty>Loading production asset links…</Empty> : productionAssetsQ.isError ? <p role="alert" className="text-sm text-accent">Production asset register unavailable.</p> : productionAssets.length ? <div className="space-y-2">{productionAssets.map((asset) => <div key={asset.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm"><div><p className="font-medium">{asset.fileName}</p><p className="text-xs text-muted">{human(asset.category)} · {asset.contentType || "MIME not recorded"} · {asset.fileSize ? `${(asset.fileSize / (1024 ** 3)).toFixed(2)} GB` : "Size not recorded"}</p></div><span className="text-xs text-muted">{asset.verifiedSource ? "Verified source link" : "Source verification not established"}</span></div>)}</div> : <Empty>No production asset links were returned.</Empty>}
          </Panel>
          <Panel title="Captions and technical metadata">
            <div className="grid grid-cols-2 gap-2"><Field label="Subtitle assets" value={assets.filter((asset) => asset.kind === "subtitle").length} /><Field label="Artwork assets" value={assets.filter((asset) => asset.kind.startsWith("poster") || asset.kind.includes("backdrop") || asset.kind === "thumbnail").length} /><Field label="Codec / resolution / audio" value="Not exposed by the current asset listing endpoint" /><Field label="Separate OCI Primary / Recovery copies" value="Not individually exposed by the current production asset response" /></div>
          </Panel>
        </> : null}

        {tab === "Captions" ? <Panel title="Captions and languages">
          {assetsQ.isPending ? <Empty>Loading caption records…</Empty> : assetsQ.isError ? <p role="alert" className="text-sm text-accent">Caption records unavailable.</p> : assets.filter((asset) => asset.kind === "subtitle").length ? <div className="space-y-2">{assets.filter((asset) => asset.kind === "subtitle").map((asset) => <div key={asset.id} className="rounded-xl border border-line p-3 text-sm"><p className="font-medium">Subtitle asset · {asset.id.slice(0, 10)}</p><p className="mt-1 text-xs text-muted">{asset.contentType || "Language / format metadata not recorded"} · {asset.byteSize ? `${(asset.byteSize / 1024).toFixed(0)} KB` : "Size not recorded"}</p></div>)}</div> : <Empty>No subtitle assets are recorded for this title.</Empty>}
        </Panel> : null}

        {tab === "Rights & Legal" ? <>
          <Panel title="Rights grants">
            {workflowQ.isPending ? <Empty>Loading rights and legal records…</Empty> : workflowQ.isError ? <p role="alert" className="text-sm text-accent">Rights and legal records are unavailable for this session.</p> : grants.length ? <div className="space-y-2">{grants.map((grant) => <div key={grant.id} className="rounded-xl border border-line p-3"><div className="flex flex-wrap justify-between gap-2"><p className="font-medium">{human(grant.status)} · {human(grant.exclusivity)}</p><span className="font-mono text-[10px] text-muted">{grant.id}</span></div><p className="mt-2 text-xs text-muted">Territories: {(grant.territories || []).join(", ") || "Not recorded"} · Languages: {(grant.languages || []).join(", ") || "Not recorded"}</p><p className="mt-1 text-xs text-muted">Window: {dateText(grant.window_start)} – {dateText(grant.window_end)}</p></div>)}</div> : <Empty>No rights grant records returned.</Empty>}
          </Panel>
          <Panel title="Legal evidence documents">
            {workflowQ.isPending ? <Empty>Loading evidence records…</Empty> : documents.length ? <div className="space-y-2">{documents.map((doc) => <div key={doc.document_id} className="rounded-xl border border-line p-3"><p className="text-sm font-medium">{doc.file_name}</p><p className="mt-1 text-xs text-muted">{human(doc.evidence_type)} · Document integrity: {human(doc.status)} · Legal decision: {human(doc.legal_review_decision || "PENDING")}</p><p className="mt-1 text-xs text-muted">File verified: {dateText(doc.verified_at)} · Legal review: {dateText(doc.legal_reviewed_at)} · Revoked: {doc.revoked_at ? dateText(doc.revoked_at) : "No"}</p></div>)}</div> : <Empty>No linked legal evidence documents returned.</Empty>}
          </Panel>
          <div className="grid gap-3 md:grid-cols-2">
            <Panel title="QC review"><Field label="Recorded QC case" value={workflow?.qc?.status ? human(workflow.qc.status) : "No QC case returned"} />{workflow?.qc && "reviewed_at" in workflow.qc && workflow.qc.reviewed_at ? <p className="mt-2 text-xs text-muted">Reviewed {dateText(workflow.qc.reviewed_at)}</p> : null}</Panel>
            <Panel title="Legal approval"><Field label="Recorded legal case" value={workflow?.legal?.status ? human(workflow.legal.status) : "No legal approval returned"} />{workflow?.legal?.reviewed_at ? <p className="mt-2 text-xs text-muted">Reviewed {dateText(workflow.legal.reviewed_at)}</p> : null}</Panel>
          </div>
          <Panel title="Agreement drafts"><p className="mb-2 text-xs text-muted">Agreement status is separate from legal approval and rights-grant validity.</p>{agreementsQ.isPending ? <Empty>Loading agreement history…</Empty> : agreements.length ? <div className="space-y-2">{agreements.map((draft) => <div key={draft.id} className="flex justify-between gap-3 rounded-xl border border-line p-3 text-sm"><span className="font-mono text-xs">{draft.id}</span><span>{human(draft.status)}</span></div>)}</div> : <Empty>No agreement drafts returned.</Empty>}</Panel>
        </> : null}

        {tab === "Distribution" ? <>
          <Panel title="Crayons Bridge → Crayons LOOP">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Field label="Authorization" value={publication?.publication ? human(publication.publication.authorizationStatus) : "No publication row"} />
              <Field label="Published" value={publication?.publication?.published ? "Yes" : "No / not recorded"} />
              <Field label="Listed" value={publication?.publication?.listed ? "Yes" : "No / not recorded"} />
              <Field label="Loop access" value="TVOD rent ₹99" />
              <Field label="Territories" value={publication?.publication?.territories?.join(", ") || "Not recorded"} />
              <Field label="Languages" value={publication?.publication?.languages?.join(", ") || "Not recorded"} />
              <Field label="Models" value={publication?.publication?.exploitationModels?.join(", ") || "Not recorded"} />
              <Field label="Window" value={publication?.publication ? `${dateText(publication.publication.windowStart)} – ${dateText(publication.publication.windowEnd)}` : "Not recorded"} />
            </div>
            {publication?.blockers?.length ? <div className="mt-3"><p className="text-xs font-semibold text-muted">Readiness blockers</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">{publication.blockers.map((item) => <li key={item}>{item}</li>)}</ul></div> : null}
            <p className="mt-3 text-xs text-muted">This view reads Bridge publication authority. It does not publish, suspend or revoke anything.</p>
          </Panel>
          <Panel title="Buyer licensing and delivery">
            <Empty>Existing Buyer Desk and Deliveries remain separate operational workflows. Their title-scoped commercial data is not yet consolidated into this read-only summary.</Empty>
          </Panel>
        </> : null}

        {tab === "Statements" ? <>
          <Panel title="Captured payment records">
            {revenueQ.isPending ? <Empty>Loading captured-payment ledger…</Empty> : revenueQ.isError ? <p role="alert" className="text-sm text-accent">Financial records unavailable. No revenue figure is inferred.</p> : receipts.length ? <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs"><thead><tr className="border-b border-line text-muted"><th className="py-2 pr-3">Payment</th><th className="py-2 pr-3">Captured date</th><th className="py-2 pr-3">Gross</th><th className="py-2 pr-3">Rights holder share</th><th className="py-2">Loop commission</th></tr></thead><tbody>{receipts.map((receipt) => <tr key={receipt.paymentId} className="border-b border-line/70"><td className="py-3 pr-3 font-mono">{receipt.paymentId}</td><td className="py-3 pr-3">{dateText(receipt.purchasedAt)}</td><td className="py-3 pr-3">{receipt.amountPaise == null ? "Amount unverified" : money(receipt.amountPaise)}</td><td className="py-3 pr-3">{receipt.grossProducerSharePaise == null ? "Not reconciled" : money(receipt.grossProducerSharePaise)}</td><td className="py-3">{receipt.grossLoopCommissionPaise == null ? "Not reconciled" : money(receipt.grossLoopCommissionPaise)}</td></tr>)}</tbody></table></div> : <Empty>No captured payment events were returned.</Empty>}
          </Panel>
          <Panel title="External settlement evidence">
            <p className="mb-2 text-xs text-muted">Externally uploaded references are evidence only; the Bridge service labels them unverified until independent reconciliation.</p>
            {revenueQ.isPending ? <Empty>Loading settlement records…</Empty> : settlementEvidence.length ? <div className="space-y-2">{settlementEvidence.map((item) => <div key={item.id} className="rounded-xl border border-line p-3 text-sm"><p className="font-medium">{item.details.reference}</p><p className="mt-1 text-xs text-muted">{money(item.details.amountPaise)} · {human(item.details.status)} · {dateText(item.recordedAt)}</p><p className="mt-1 text-xs text-muted">Statement: {item.details.statementReference} · Invoice: {item.details.invoiceReference}</p></div>)}</div> : <Empty>No settlement evidence is recorded.</Empty>}
            {revenueQ.data?.statementStatus ? <p className="mt-3 text-xs font-semibold text-muted">Statement status: {human(revenueQ.data.statementStatus)}</p> : null}
          </Panel>
        </> : null}

        {tab === "Activity" ? <Panel title="Title lifecycle history">
          {events.length ? <ol className="space-y-3">{events.map((event, index) => <li key={`${event.createdAt}-${index}`} className="border-l-2 border-line pl-3"><p className="text-sm font-medium">{human(event.from || "Created")} → {human(event.to)}</p><p className="mt-1 text-xs text-muted">{dateText(event.createdAt)} · Actor {event.actorUserId}</p>{event.note ? <p className="mt-1 text-sm text-muted">{event.note}</p> : null}</li>)}</ol> : <Empty>No title lifecycle events were returned.</Empty>}
          <p className="mt-3 text-xs text-muted">This is the existing title lifecycle event history. It is not a replacement for the append-only Bridge audit log.</p>
        </Panel> : null}
      </> : null}
    </section>
  );
}
