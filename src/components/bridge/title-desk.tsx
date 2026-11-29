import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StatusChip } from "@/components/bridge/status-rail";
import { createTitle, listTitles } from "@/lib/bridge/titles";
import { listTitlePoster, requestAssetDownload } from "@/lib/bridge/assets";
import { previewUrlFor } from "@/lib/bridge/preview-url";
import { BRIDGE_LOOP_LANES } from "@/lib/bridge/loop-lanes";

const ARTWORK = [
  "from-slate-950 via-slate-800 to-cyan-950",
  "from-indigo-950 via-violet-900 to-slate-900",
  "from-emerald-950 via-teal-900 to-slate-900",
  "from-zinc-900 via-slate-800 to-blue-950",
];

function TitlePoster({ titleId, title, index, compact = false }: { titleId: string; title: string; index: number; compact?: boolean }) {
  const posterQ = useQuery({
    queryKey: ["bridge-title-poster", titleId],
    queryFn: () => listTitlePoster({ data: { titleId } }),
    staleTime: 10 * 60_000,
    retry: 1,
  });
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const poster = posterQ.data;
  useEffect(() => {
    let active = true;
    setUrl(null);
    setFailed(false);
    if (!poster?.assetId) return () => { active = false; };
    void requestAssetDownload({ data: { assetId: poster.assetId } })
      .then((signed) => {
        if (active && signed?.url) setUrl(previewUrlFor(signed.url, poster.kind, poster.contentType));
        else if (active) setFailed(true);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [poster?.assetId, poster?.kind, poster?.contentType]);
  return (
    <div className={`relative flex items-end overflow-hidden bg-gradient-to-br ${ARTWORK[index % ARTWORK.length]} ${compact ? "aspect-[16/7] max-h-28 p-3" : "aspect-[4/5] max-h-72 p-5"}`}>
      {url && !failed ? <img src={url} alt={`${title} poster`} className="absolute inset-0 h-full w-full object-cover" onError={() => setFailed(true)} /> : (
        <div aria-hidden="true" className="absolute inset-0 opacity-25" style={{backgroundImage:"linear-gradient(135deg, transparent 40%, rgba(255,255,255,.28) 40.5%, transparent 41%), radial-gradient(circle at 80% 20%, rgba(255,255,255,.24), transparent 35%)"}} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
      <div className="relative"><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/70">Crayons Bridge</p><p className={`mt-2 max-w-[18rem] font-display font-semibold leading-tight text-white ${compact ? "line-clamp-1 text-base" : "text-2xl"}`}>{title}</p></div>
      <span className="absolute right-4 top-4 rounded-full border border-white/25 bg-black/35 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/90">{posterQ.isError || failed ? "Artwork" : poster ? "Poster" : "Film"}</span>
    </div>
  );
}

export function TitleList({ empty, query = "", limit, compact = false }: { empty: string; query?: string; limit?: number; compact?: boolean }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles"],
    queryFn: () => listTitles(),
    staleTime: 120_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const filteredTitles = (titlesQ.data?.titles ?? []).filter((t) => !query || `${t.name} ${t.language} ${t.year ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const titles = limit ? filteredTitles.slice(0, limit) : filteredTitles;
  if (titlesQ.isPending) return <p className="text-sm text-muted">Loading your films…</p>;
  if (titlesQ.isError) {
    return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-accent"><p>Could not load your films.</p><Button type="button" onClick={() => void titlesQ.refetch()}>Retry</Button></div>;
  }
  if (!titles.length) return <div className="rounded-2xl border border-dashed border-line p-8 text-center"><div aria-hidden="true" className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-800 to-cyan-950 text-2xl text-white">▣</div><p className="mt-4 text-sm text-muted">{empty}</p></div>;
  return (
    <ul className={`grid gap-3 ${compact ? "grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-3"}`}>
      {titles.map((t, index) => (
        <li key={t.id} className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface transition duration-200 hover:-translate-y-0.5 hover:border-accent hover:shadow-lg">
          <Link to="/title/$id" params={{ id: t.id }} className="block">
            <TitlePoster titleId={t.id} title={t.name} index={index} compact={compact} />
            <div className={compact ? "space-y-2 p-2" : "space-y-3 p-4"}>
              <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted">{t.language}{t.year ? ` · ${t.year}` : ""}{t.runtimeMinutes ? ` · ${t.runtimeMinutes} min` : ""}</p><StatusChip status={t.status} /></div>
              <p className={compact ? "text-xs font-semibold text-accent" : "text-sm font-semibold text-accent"}>Open film <span aria-hidden="true">→</span></p>
            </div>
          </Link>
        </li>
      ))}
    </ul>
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
