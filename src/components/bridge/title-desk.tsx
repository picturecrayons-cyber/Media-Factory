import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AssetPosterSlot } from "@/components/bridge/asset-preview-gallery";
import { archiveDraftTitle, archiveTestTitles, createTitle, deleteArchivedTitle, deleteArchivedTitlesPermanently, listArchivedTitles, listTitles, previewArchivedTitleDeletion, unarchiveTitle } from "@/lib/bridge/titles";
import { isObviousTestTitle } from "@/lib/bridge/test-title";
import { dedupeTitles } from "@/lib/bridge/clutter-cleanup";
import { summarizeTitleLibrary, titleLibrarySummaryLine } from "@/lib/bridge/title-library-reconciliation";
import { archiveDuplicateMasters, previewDuplicateMasters, restoreArchivedMaster } from "@/lib/bridge/duplicate-master-cleanup-api";
import type { BridgeTitle } from "@/lib/bridge/types";
import type { BridgeActor } from "@/lib/bridge/session";
import { BRIDGE_LOOP_LANES } from "@/lib/bridge/loop-lanes";

export function TitleList({ empty, query = "", records, actor }: { empty: string; query?: string; records?: BridgeTitle[]; actor: BridgeActor }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId ?? null],
    queryFn: () => listTitles(),
    enabled: records === undefined,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });
  const sourceTitles = records ?? titlesQ.data?.titles ?? [];
  const rank: Record<string, number> = { RIGHTS_REVIEW: 0, LICENSING_READY: 1, LIVE_FOR_BUYERS: 2, IN_NEGOTIATION: 3, LICENSED: 4, DELIVERED: 5, QC_REVIEW: 6, PREPARING: 7, UPLOADING: 8, DRAFT: 9 };
  const titles = sourceTitles
    .filter((t) => !t.archivedAt)
    .filter((t) => !query || `${t.name} ${t.language} ${t.year ?? ""}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || a.name.localeCompare(b.name));
  if (records === undefined && titlesQ.isPending) return <p className="text-sm text-muted">Loading gallery…</p>;
  if (records === undefined && titlesQ.isError) {
    return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-accent"><p>Could not load the title gallery.</p><Button type="button" onClick={() => void titlesQ.refetch()}>Retry</Button></div>;
  }
  if (!titles.length) return <p className="text-sm text-muted">{empty}</p>;
  return <TitlePosterGallery titles={titles} />;
}

function displayTitleStatus(status: string): string {
  // LICENSING_READY is a workflow milestone, not legal clearance or publication approval.
  return status === "LICENSING_READY" ? "LICENSING CHECK" : status.replaceAll("_", " ");
}

const DELETABLE_DRAFT_STATUSES = new Set(["DRAFT", "PREPARING", "UPLOADING"]);
const PROTECTED_TITLE_STATUSES = new Set(["QC_REVIEW", "RIGHTS_REVIEW", "LICENSING_READY", "PUBLISHED", "LIVE", "APPROVED"]);
export function isDeletableDraftTitle(title: BridgeTitle): boolean {
  if (PROTECTED_TITLE_STATUSES.has(title.status)) return false;
  return DELETABLE_DRAFT_STATUSES.has(title.status) || isObviousTestTitle(title.name);
}

export function TitlePosterGallery({ titles: rawTitles, canDeleteDrafts = false }: { titles: BridgeTitle[]; canDeleteDrafts?: boolean }) {
  const qc = useQueryClient();
  const [view, setView] = useState<"gallery" | "list">("gallery");
  const deleteMut = useMutation({
    mutationFn: (title: BridgeTitle) => archiveDraftTitle({ data: { titleId: title.id, confirm: true } }),
    onSuccess: (res) => { toast(`Deleted “${res.name}” from the catalog — restore anytime from Archived titles`); void qc.invalidateQueries({ queryKey: ["bridge-titles"] }); void qc.invalidateQueries({ queryKey: ["bridge-archived-titles"] }); void qc.invalidateQueries({ queryKey: ["bridge-audit"] }); },
    onError: (err) => toast(err instanceof Error ? err.message : "Delete failed"),
  });
  const confirmDelete = (title: BridgeTitle) => {
    if (window.confirm(`Delete draft “${title.name}”?\n\nIt leaves the catalog now. Nothing is permanently erased — restore it anytime from Archived titles in Library cleanup.`)) deleteMut.mutate(title);
  };
  // Only exact record duplicates collapse here — same-name titles are
  // independent records with their own uploads/licensing, listed in
  // the Library cleanup panel instead of hidden.
  const seen = new Set<string>();
  const titles = rawTitles.filter((t) => !t.archivedAt && !seen.has(t.id) && seen.add(t.id));
  const hiddenDuplicates = rawTitles.length - titles.length;
  if (!titles.length) return null;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted">{titleLibrarySummaryLine(summarizeTitleLibrary(rawTitles))}{hiddenDuplicates ? ` · ${hiddenDuplicates} exact duplicate/archived hidden` : ""}</p>
          <p className="text-[11px] text-muted">Status is workflow progress only — publication and playback are verified separately in Publishing.</p>
        </div>
        <div className="flex rounded-full border border-line p-0.5" role="group" aria-label="View">
          {(["gallery", "list"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`min-h-9 rounded-full px-3.5 text-xs font-semibold capitalize ${view === v ? "bg-fg text-bg" : "text-muted"}`}>{v === "gallery" ? "▦ Gallery" : "☰ List"}</button>
          ))}
        </div>
      </div>
      {view === "gallery" ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{titles.map((title) => <TitleGalleryCard key={title.id} title={title} onDelete={canDeleteDrafts && isDeletableDraftTitle(title) ? () => confirmDelete(title) : undefined} deleting={deleteMut.isPending} />)}</div>
      ) : (
        <div className="divide-y divide-line rounded-xl border border-line">{titles.map((title) => (
          <div key={title.id} className="flex min-h-14 items-center justify-between gap-3 px-3 py-2 hover:bg-elevated/50">
            <Link to="/title/$id" params={{ id: title.id }} className="min-w-0 flex-1" aria-label={`Open ${title.name}`}>
              <span className="block truncate text-sm font-semibold">{title.name}</span><span className="block truncate text-xs text-muted">{[title.contentType, title.language, title.year].filter(Boolean).join(" · ")}</span>
            </Link>
            <span className="shrink-0 rounded-full border border-line px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-accent">{displayTitleStatus(title.status)}</span>
            {canDeleteDrafts && isDeletableDraftTitle(title) ? <Button type="button" variant="outline" className="shrink-0" disabled={deleteMut.isPending} onClick={() => confirmDelete(title)}>Delete</Button> : null}
          </div>
        ))}</div>
      )}
    </div>
  );
}

function TitleGalleryCard({ title, onDelete, deleting }: { title: BridgeTitle; onDelete?: () => void; deleting?: boolean }) {
  return (
    <div className="group min-w-0 overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-accent">
      <Link to="/title/$id" params={{ id: title.id }} aria-label={`Open ${title.name}`}>
        <AssetPosterSlot titleName={title.name} assets={title.posterAssetId ? [{ id: title.posterAssetId, kind: "poster_vertical", contentType: "image/jpeg", byteSize: 1, verified: true }] : []} />
        <div className="space-y-0.5 p-2.5"><p className="line-clamp-2 min-h-9 text-[13px] font-semibold leading-snug group-hover:text-accent">{title.name}</p><p className="truncate text-[11px] text-muted">{[title.language, title.year].filter(Boolean).join(" · ")}</p><span className="inline-block rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent">{displayTitleStatus(title.status)}</span></div>
      </Link>
      {onDelete ? <div className="px-2.5 pb-2.5"><Button type="button" variant="outline" className="w-full" disabled={deleting} onClick={onDelete}>{deleting ? "Deleting…" : "Delete draft"}</Button></div> : null}
    </div>
  );
}

export function TestTitleCleanup() {
  const qc = useQueryClient();
  const [showArchived, setShowArchived] = useState(false);
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles(), staleTime: 30_000 });
  const archivedQ = useQuery({ queryKey: ["bridge-archived-titles"], queryFn: () => listArchivedTitles(), enabled: showArchived });
  const candidates = (titlesQ.data?.titles ?? []).filter((t) => isObviousTestTitle(t.name));
  const duplicateTitles = dedupeTitles(titlesQ.data?.titles ?? []).items.filter((t) => t.duplicateCount > 0);
  const archiveMut = useMutation({
    mutationFn: () => archiveTestTitles({ data: { titleIds: candidates.map((t) => t.id), confirm: true } }),
    onSuccess: (res) => { toast(`Archived ${res.archived.length} test title(s)${res.skipped.length ? `, skipped ${res.skipped.length}` : ""}`); void qc.invalidateQueries({ queryKey: ["bridge-titles"] }); void qc.invalidateQueries({ queryKey: ["bridge-archived-titles"] }); },
    onError: (err) => toast(err instanceof Error ? err.message : "Archive failed"),
  });
  const unarchiveMut = useMutation({
    mutationFn: (titleId: string) => unarchiveTitle({ data: { titleId } }),
    onSuccess: (res) => { toast(`Restored ${res.name}`); void qc.invalidateQueries({ queryKey: ["bridge-titles"] }); void qc.invalidateQueries({ queryKey: ["bridge-archived-titles"] }); },
    onError: (err) => toast(err instanceof Error ? err.message : "Restore failed"),
  });
  const deleteOneMut = useMutation({
    mutationFn: (title: BridgeTitle) => archiveDraftTitle({ data: { titleId: title.id, confirm: true } }),
    onSuccess: (res) => { toast(`Deleted “${res.name}” from the catalog — restore anytime from Archived titles`); void qc.invalidateQueries({ queryKey: ["bridge-titles"] }); void qc.invalidateQueries({ queryKey: ["bridge-archived-titles"] }); },
    onError: (err) => toast(err instanceof Error ? err.message : "Delete failed"),
  });
  const deletePermanentMut = useMutation({
    mutationFn: (input: { title: BridgeTitle; confirmName: string }) => deleteArchivedTitle({ data: { titleId: input.title.id, confirm: true, confirmName: input.confirmName } }),
    onSuccess: (res) => { toast(`Permanently deleted “${res.name}”`); void qc.invalidateQueries({ queryKey: ["bridge-titles"] }); void qc.invalidateQueries({ queryKey: ["bridge-archived-titles"] }); },
    onError: (err) => toast(err instanceof Error ? err.message : "Permanent delete failed"),
  });
  const [showManifest, setShowManifest] = useState(false);
  const manifestQ = useQuery({ queryKey: ["bridge-archived-deletion-manifest"], queryFn: () => previewArchivedTitleDeletion(), enabled: showManifest, staleTime: 0 });
  const bulkDeleteMut = useMutation({
    mutationFn: (titleIds: string[]) => deleteArchivedTitlesPermanently({ data: { titleIds, confirm: true, confirmPhrase: "DELETE" } }),
    onSuccess: (res) => {
      toast(`Permanently deleted ${res.deleted.length} title(s) · ${res.storageDeleted} storage file(s) deleted · ${res.sharedPreserved} shared preserved${res.skipped.length ? ` · ${res.skipped.length} skipped` : ""}${res.storageFailedCount ? ` · ${res.storageFailedCount} storage failure(s) in audit` : ""}`);
      void qc.invalidateQueries({ queryKey: ["bridge-titles"] });
      void qc.invalidateQueries({ queryKey: ["bridge-archived-titles"] });
      void qc.invalidateQueries({ queryKey: ["bridge-archived-deletion-manifest"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Permanent delete failed"),
  });
  if (!candidates.length && !duplicateTitles.length && !showArchived) {
    return <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><p>No test titles or duplicate catalogue rows in the visible library. Archived titles stay hidden until you show them.</p><Button type="button" variant="outline" onClick={() => setShowArchived(true)}>Show archived</Button></div><DuplicateMasterCleanup /></div>;
  }
  return (
    <div className="space-y-3">
      {candidates.length ? <>
        <p className="text-sm font-semibold">Test / internal titles ({candidates.length}) — delete from catalog, restore anytime from Archived</p>
        <ul className="space-y-1 text-sm text-muted">{candidates.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2"><span>{t.name} <span className="text-xs">({t.status.replaceAll("_", " ")})</span></span><Button type="button" variant="outline" disabled={deleteOneMut.isPending} onClick={() => { if (window.confirm(`Delete “${t.name}” from the catalog? Restore anytime from Archived titles.`)) deleteOneMut.mutate(t); }}>Delete</Button></li>)}</ul>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={archiveMut.isPending} onClick={() => { if (window.confirm(`Archive ${candidates.length} test title(s)? They can be restored anytime.`)) archiveMut.mutate(); }}>{archiveMut.isPending ? "Archiving…" : `Archive ${candidates.length} test titles`}</Button>
          <Button type="button" variant="outline" onClick={() => setShowArchived((v) => !v)}>{showArchived ? "Hide archived" : "Show archived"}</Button>
        </div>
      </> : null}
      {duplicateTitles.length ? <div className="space-y-1">
        <p className="text-sm font-semibold">Possible duplicate catalogue rows ({duplicateTitles.reduce((n, t) => n + t.duplicateCount, 0)}) — records kept, nothing deleted; open each to compare</p>
        <ul className="space-y-1 text-sm text-muted">{duplicateTitles.map((t) => <li key={t.id} className="flex flex-wrap items-center gap-2"><span>{t.name}</span>{t.duplicateIds.map((id, i) => <Link key={id} to="/title/$id" params={{ id }} className="text-xs font-semibold text-accent hover:underline">Open record {i + 1}</Link>)}</li>)}</ul>
        <Button type="button" variant="outline" onClick={() => setShowArchived((v) => !v)}>{showArchived ? "Hide archived" : "Show archived"}</Button>
      </div> : null}
      {showArchived ? <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold">Archived titles</p>
          <Button type="button" variant="outline" onClick={() => setShowManifest((v) => !v)}>{showManifest ? "Hide deletion manifest" : "Review permanent deletion"}</Button>
        </div>
        {showManifest ? (
          <div className="space-y-2 rounded-lg border border-line px-3 py-2 text-sm">
            <p className="font-semibold">Permanent deletion manifest</p>
            {manifestQ.isPending ? <p className="text-muted">Checking titles, licences, publications and storage…</p> : manifestQ.isError ? <p className="text-muted">Manifest check failed — nothing was deleted.</p> : !manifestQ.data?.manifest.length ? <p className="text-muted">No archived titles.</p> : (<>
              <ul className="space-y-1">
                {manifestQ.data.manifest.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{m.eligible ? "✓" : "✕"} {m.name} <span className="text-xs text-muted">({m.status.replaceAll("_", " ")})</span></span>
                    <span className="text-xs text-muted">{m.eligible ? `${m.assetCount} asset(s) · ${m.exclusiveObjectCount} exclusive file(s) delete · ${m.sharedObjectCount} shared preserved` : `Blocked: ${m.blockers.join("; ")}`}</span>
                  </li>
                ))}
              </ul>
              {(() => {
                const eligible = manifestQ.data.manifest.filter((m) => m.eligible);
                if (!eligible.length) return <p className="text-muted">No archived title is eligible for permanent deletion.</p>;
                return (
                  <Button type="button" disabled={bulkDeleteMut.isPending} onClick={() => {
                    const names = eligible.map((m) => m.name).join(", ");
                    const typed = window.prompt(`Permanently delete ${eligible.length} archived test title(s)?\n\n${names}\n\nExclusive storage files are deleted; shared files, active titles and audit history are preserved. This cannot be undone.\n\nType DELETE to confirm:`);
                    if (typed === "DELETE") bulkDeleteMut.mutate(eligible.map((m) => m.id));
                  }}>{bulkDeleteMut.isPending ? "Deleting…" : `Permanently delete ${eligible.length} archived test title(s)`}</Button>
                );
              })()}
            </>)}
          </div>
        ) : null}
        {archivedQ.isPending ? <p className="text-sm text-muted">Loading archived…</p> : archivedQ.data && !archivedQ.data.migrationApplied ? <p className="text-sm text-muted">Archive migration not applied yet.</p> : !(archivedQ.data?.titles.length) ? <p className="text-sm text-muted">None archived yet.</p> : archivedQ.data.titles.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm"><span>{t.name} <span className="text-xs text-muted">({t.status.replaceAll("_", " ")})</span></span><span className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={unarchiveMut.isPending} onClick={() => unarchiveMut.mutate(t.id)}>Restore</Button>{isDeletableDraftTitle(t) ? <Button type="button" variant="outline" disabled={deletePermanentMut.isPending} onClick={() => { const typed = window.prompt(`Permanently delete “${t.name}”? This cannot be undone. Its exclusive storage files are deleted too; shared files and audit history are preserved.\n\nType the exact title name to confirm:`); if (typed) deletePermanentMut.mutate({ title: t, confirmName: typed }); }}>Delete permanently</Button> : null}</span></div>
        ))}
      </div> : null}
      <DuplicateMasterCleanup />
    </div>
  );
}

export function DuplicateMasterCleanup() {
  const qc = useQueryClient();
  const [checked, setChecked] = useState(false);
  const previewQ = useQuery({
    queryKey: ["bridge-duplicate-masters"],
    queryFn: () => previewDuplicateMasters(),
    enabled: checked,
    staleTime: 0,
  });
  const invalidate = () => { void qc.invalidateQueries({ queryKey: ["bridge-duplicate-masters"] }); void qc.invalidateQueries({ queryKey: ["bridge-title-assets"] }); };
  const archiveMut = useMutation({
    mutationFn: (g: { titleId: string; titleName: string; keepId: string; ids: string[] }) =>
      archiveDuplicateMasters({ data: { titleId: g.titleId, keepAssetId: g.keepId, duplicateAssetIds: g.ids, confirm: true } }),
    onSuccess: (res) => { toast(`Archived ${res.archived.length} exact duplicate master(s) — kept master untouched, Restore available`); invalidate(); },
    onError: (err) => toast(err instanceof Error ? err.message : "Archive failed"),
  });
  const restoreMut = useMutation({
    mutationFn: (assetId: string) => restoreArchivedMaster({ data: { assetId } }),
    onSuccess: () => { toast("Master restored"); invalidate(); },
    onError: (err) => toast(err instanceof Error ? err.message : "Restore failed"),
  });
  const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;
  return (
    <div className="space-y-3 border-t border-line pt-4">
      <p className="text-sm font-semibold">Duplicate masters in storage</p>
      <p className="text-sm text-muted">Same film master uploaded more than once? Check verifies exact size + checksum in storage first. One master is always kept; exact duplicates archive reversibly (Restore anytime) — nothing is deleted by this step.</p>
      {!checked ? (
        <Button type="button" variant="outline" onClick={() => setChecked(true)}>Check duplicates</Button>
      ) : previewQ.isPending ? (
        <p className="text-sm text-muted">Verifying masters in storage…</p>
      ) : previewQ.isError ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-accent"><p>Could not check duplicates.</p><Button type="button" variant="outline" onClick={() => void previewQ.refetch()}>Retry</Button></div>
      ) : previewQ.data ? (
        <div className="space-y-3">
          {!previewQ.data.migrationApplied ? <p className="text-sm text-muted">First apply Database Updates → “Duplicate master archive”, then archive here.</p> : null}
          {!previewQ.data.groups.length ? <p className="text-sm text-muted">No duplicate masters found.</p> : previewQ.data.groups.map((g) => {
            const exactIds = g.duplicates.filter((d) => d.exact).map((d) => d.id);
            return (
              <div key={`${g.titleId}-${g.keep.id}`} className="space-y-2 rounded-lg border border-line px-3 py-2">
                <p className="text-sm"><span className="font-semibold">{g.titleName}</span> · master {gb(g.byteSize)} · {g.duplicates.length} duplicate record(s), {exactIds.length} exact ({gb(g.reclaimableBytes)} reclaimable)</p>
                {g.duplicates.filter((d) => !d.exact).map((d) => (
                  <p key={d.id} className="text-xs text-muted">Not eligible: {d.blockers.join("; ")}</p>
                ))}
                {exactIds.length ? (
                  <Button type="button" disabled={!previewQ.data.migrationApplied || archiveMut.isPending}
                    onClick={() => { if (window.confirm(`Archive ${exactIds.length} exact duplicate master(s) of ${g.titleName}? The kept master stays. This is reversible with Restore.`)) archiveMut.mutate({ titleId: g.titleId, titleName: g.titleName, keepId: g.keep.id, ids: exactIds }); }}>
                    {archiveMut.isPending ? "Archiving…" : `Archive ${exactIds.length} exact duplicate(s)`}
                  </Button>
                ) : null}
              </div>
            );
          })}
          {previewQ.data.archived.length ? (
            <div className="space-y-2">
              <p className="text-sm font-semibold">Archived duplicate masters</p>
              {previewQ.data.archived.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                  <span>{a.titleName} · {gb(a.byteSize)}</span>
                  <Button type="button" variant="outline" disabled={restoreMut.isPending} onClick={() => restoreMut.mutate(a.id)}>Restore</Button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function CreateTitleForm({ concise = false }: { concise?: boolean } = {}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [nameMl, setNameMl] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [language, setLanguage] = useState("Malayalam");
  const [contentType, setContentType] = useState("Film");
  const [country, setCountry] = useState("India");
  const [releaseDate, setReleaseDate] = useState("");
  const [runtimeMinutes, setRuntimeMinutes] = useState("");
  const [director, setDirector] = useState("");
  const [producer, setProducer] = useState("");
  const [cast, setCast] = useState("");
  const [year, setYear] = useState("");
  const [fee, setFee] = useState("");
  const mut = useMutation({
    mutationFn: () => createTitle({ data: { name, nameMl: nameMl || undefined, synopsis: synopsis || undefined, language: language || undefined, year: year ? Number(year) : undefined, runtimeMinutes: runtimeMinutes ? Number(runtimeMinutes) : undefined, licensingFeePaise: fee ? Math.round(Number(fee) * 100) : undefined, contentType: contentType || undefined, countryOfOrigin: country || undefined, releaseDate: releaseDate || undefined, director: director || undefined, producer: producer || undefined, cast: cast ? cast.split(",").map((v) => v.trim()).filter(Boolean) : undefined } }),
    onSuccess: (res) => { toast("Title opened as DRAFT"); void qc.invalidateQueries({ queryKey: ["bridge-titles"] }); if (res.title) navigate({ to: "/title/$id", params: { id: res.title.id } }); },
    onError: (err) => toast(err instanceof Error ? err.message : "Could not create title"),
  });
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const feeInr = fee ? Number(fee) : undefined;
    if (feeInr !== undefined && (!Number.isFinite(feeInr) || feeInr < 0 || feeInr > 20_000_000)) { toast("License fee must be between ₹0 and ₹2,00,00,000"); return; }
    mut.mutate();
  }
  return (
    <form onSubmit={onSubmit} className="grid gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Title<input required value={name} onChange={(e) => setName(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
      <label className="text-sm">Language<input value={language} onChange={(e) => setLanguage(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
      <label className="text-sm">Loop lane<select value={contentType} onChange={(e) => setContentType(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3">{BRIDGE_LOOP_LANES.map((lane) => <option key={lane.id} value={lane.loopType}>{lane.label}</option>)}</select></label>
      {!concise && <>
        <label className="text-sm">Malayalam title<input value={nameMl} onChange={(e) => setNameMl(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Year<input inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Country<input value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Release date<input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Runtime (minutes)<input inputMode="numeric" value={runtimeMinutes} onChange={(e) => setRuntimeMinutes(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Director<input value={director} onChange={(e) => setDirector(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Producer / Production<input value={producer} onChange={(e) => setProducer(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm sm:col-span-2">Cast<textarea value={cast} onChange={(e) => setCast(e.target.value)} rows={2} placeholder="Comma-separated names" className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" /></label>
        <label className="text-sm sm:col-span-2">Synopsis<textarea value={synopsis} onChange={(e) => setSynopsis(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" /></label>
        <label className="text-sm">License fee (INR)<input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="Optional" className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
      </>}
      <div className="flex items-end sm:col-span-2"><Button type="submit" disabled={mut.isPending} className="rounded-full px-6">{mut.isPending ? "Creating…" : "Create Title"}</Button></div>
    </form>
  );
}
