import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AssetPosterSlot } from "@/components/bridge/asset-preview-gallery";
import { createTitle, listTitles } from "@/lib/bridge/titles";
import { listTitleAssets } from "@/lib/bridge/assets";
import type { BridgeTitle } from "@/lib/bridge/types";
import { BRIDGE_LOOP_LANES } from "@/lib/bridge/loop-lanes";

export function TitleList({ empty, query = "", records }: { empty: string; query?: string; records?: BridgeTitle[] }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles"],
    queryFn: () => listTitles(),
    enabled: records === undefined,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });
  const sourceTitles = records ?? titlesQ.data?.titles ?? [];
  const titles = sourceTitles.filter((t) => !query || `${t.name} ${t.language} ${t.year ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  if (records === undefined && titlesQ.isPending) return <p className="text-sm text-muted">Loading gallery…</p>;
  if (records === undefined && titlesQ.isError) {
    return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-accent"><p>Could not load the title gallery.</p><Button type="button" onClick={() => void titlesQ.refetch()}>Retry</Button></div>;
  }
  if (!titles.length) return <p className="text-sm text-muted">{empty}</p>;
  return <TitlePosterGallery titles={titles} />;
}

export function TitlePosterGallery({ titles }: { titles: BridgeTitle[] }) {
  if (!titles.length) return null;
  return <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{titles.map((title) => <TitleGalleryCard key={title.id} title={title} />)}</div>;
}

function TitleGalleryCard({ title }: { title: BridgeTitle }) {
  const assetsQ = useQuery({ queryKey: ["bridge-title-gallery-assets", title.id], queryFn: () => listTitleAssets({ data: { titleId: title.id } }), staleTime: 60_000, retry: 1 });
  return (
    <Link to="/title/$id" params={{ id: title.id }} className="group min-w-0 overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-accent" aria-label={`Open ${title.name}`}>
      {assetsQ.isPending ? <div className="grid aspect-[2/3] place-items-center bg-elevated text-xs text-muted">Loading poster…</div> : assetsQ.isError ? <div className="grid aspect-[2/3] place-items-center bg-elevated px-3 text-center text-xs text-muted">Poster unavailable</div> : <AssetPosterSlot assets={assetsQ.data?.assets ?? []} />}
      <div className="space-y-1 p-3"><p className="line-clamp-2 min-h-10 text-sm font-semibold group-hover:text-accent">{title.name}</p><p className="truncate text-xs text-muted">{[title.contentType, title.language, title.year].filter(Boolean).join(" · ")}</p><p className="text-[10px] font-semibold uppercase tracking-wider text-accent">{title.status.replaceAll("_", " ")}</p></div>
    </Link>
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
    mutationFn: () => createTitle({ data: { name: name.trim(), nameMl: nameMl.trim() || undefined, synopsis: synopsis.trim() || undefined, language: language.trim() || undefined, year: year ? Number(year) : undefined, runtimeMinutes: runtimeMinutes ? Number(runtimeMinutes) : undefined, licensingFeePaise: fee ? Math.round(Number(fee) * 100) : undefined, contentType: contentType || undefined, countryOfOrigin: country || undefined, releaseDate: releaseDate || undefined, director: director.trim() || undefined, producer: producer.trim() || undefined, cast: cast ? cast.split(",").map((v) => v.trim()).filter(Boolean) : undefined } }),
    onSuccess: (res) => { toast("Title opened as DRAFT"); void qc.invalidateQueries({ queryKey: ["bridge-titles"] }); if (res.title) navigate({ to: "/title/$id", params: { id: res.title.id } }); },
    onError: (err) => toast(err instanceof Error ? err.message : "Could not create title"),
  });
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const feeInr = fee ? Number(fee) : undefined;
    const yearNumber = year ? Number(year) : undefined;
    const runtimeNumber = runtimeMinutes ? Number(runtimeMinutes) : undefined;
    if (!name.trim()) { toast("Enter the film title"); return; }
    if (!language.trim()) { toast("Enter the film language"); return; }
    if (yearNumber !== undefined && (!Number.isInteger(yearNumber) || yearNumber < 1895 || yearNumber > 2100)) { toast("Enter a valid release year"); return; }
    if (runtimeNumber !== undefined && (!Number.isInteger(runtimeNumber) || runtimeNumber < 1 || runtimeNumber > 600)) { toast("Runtime must be between 1 and 600 minutes"); return; }
    if (feeInr !== undefined && (!Number.isFinite(feeInr) || feeInr < 0 || feeInr > 20_000_000)) { toast("License fee must be between ₹0 and ₹2,00,00,000"); return; }
    if (releaseDate && !/^\\d{4}-\\d{2}-\\d{2}$/.test(releaseDate)) { toast("Enter a valid release date"); return; }
    if (!concise && synopsis.trim().length > 0 && synopsis.trim().length < 20) { toast("Synopsis must contain at least 20 characters"); return; }
    mut.mutate();
  }
  return (
    <form onSubmit={onSubmit} className="grid gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Title *<input required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
      <label className="text-sm">Original language *<input required minLength={2} maxLength={40} value={language} onChange={(e) => setLanguage(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
      <label className="text-sm">Content type<select value={contentType} onChange={(e) => setContentType(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3">{BRIDGE_LOOP_LANES.map((lane) => <option key={lane.id} value={lane.loopType}>{lane.label}</option>)}</select></label>
      {!concise && <>
        <label className="text-sm">Malayalam title<input maxLength={160} value={nameMl} onChange={(e) => setNameMl(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Release year<input type="number" min={1895} max={2100} inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Country<input maxLength={80} value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Release date<input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Runtime (minutes)<input type="number" min={1} max={600} inputMode="numeric" value={runtimeMinutes} onChange={(e) => setRuntimeMinutes(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Director<input maxLength={160} value={director} onChange={(e) => setDirector(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm">Producer / Production<input maxLength={200} value={producer} onChange={(e) => setProducer(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
        <label className="text-sm sm:col-span-2">Cast<textarea value={cast} onChange={(e) => setCast(e.target.value)} rows={2} placeholder="Comma-separated names" className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" /></label>
        <label className="text-sm sm:col-span-2">Synopsis <span className="text-xs text-muted">(optional while creating a draft; 20–4,000 characters when provided)</span><textarea value={synopsis} onChange={(e) => setSynopsis(e.target.value)} rows={3} maxLength={4000} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" /></label>
        <label className="text-sm">License fee (INR)<input type="number" min={0} max={20000000} step="0.01" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="Optional" className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
      </>}
      <div className="flex items-center justify-between gap-3 sm:col-span-2">
        <p className="text-xs text-muted">Creates a DRAFT only. QC, ownership, rights and Loop publication remain separate approvals.</p>
        <Button type="submit" disabled={mut.isPending} className="rounded-full px-6">{mut.isPending ? "Creating…" : "Create Title"}</Button>
      </div>
    </form>
  );
}