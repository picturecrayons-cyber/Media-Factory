import { useState } from "react";
import { StatusChip } from "@/components/bridge/status-rail";
import { Button } from "@/components/ui/button";

export type BuyerDealTitle = { id: string; name: string; status: string };
export type BuyerDealRecord = {
  id: string; title_id: string; title_name: string; status: string; territories: string[];
  media_rights: string[]; languages: string[]; window_start: string | null; window_end: string | null;
  is_exclusive: boolean; currency: string; created_at: string;
};

export function BuyerDealsPanel({
  titles, deals, loading, error, submitting, onSubmit,
}: {
  titles: BuyerDealTitle[];
  deals: BuyerDealRecord[];
  loading: boolean;
  error: string | null;
  submitting: boolean;
  onSubmit: (data: {
    titleId: string; territories: string[]; mediaRights: string[]; languages: string[];
    windowStart: string; windowEnd: string; isExclusive: boolean; note?: string;
  }) => void;
}) {
  const [titleId, setTitleId] = useState("");
  const [territories, setTerritories] = useState("Worldwide");
  const [mediaRights, setMediaRights] = useState("OTT");
  const [languages, setLanguages] = useState("Malayalam");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [isExclusive, setIsExclusive] = useState(false);
  const [note, setNote] = useState("");
  const parseList = (value: string) => value.split(",").map((part) => part.trim()).filter(Boolean);
  const submit = () => {
    if (!titleId || !windowStart || !windowEnd) return;
    onSubmit({
      titleId, territories: parseList(territories), mediaRights: parseList(mediaRights),
      languages: parseList(languages), windowStart, windowEnd, isExclusive,
      note: note.trim() || undefined,
    });
  };
  return (
    <section className="space-y-5">
      <div className="rounded-sm border border-line p-4">
        <h2 className="font-display text-xl font-semibold">Request licensing terms</h2>
        <p className="mt-1 text-sm text-muted">Submit your proposed territory, media, language and rights window. This creates a non-binding request only; it does not reserve rights or grant access.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span className="text-muted">Title</span><select value={titleId} onChange={(e) => setTitleId(e.target.value)} className="w-full rounded-sm border border-line bg-transparent px-3 py-2"><option value="">Choose a live title</option>{titles.filter((t) => ["LIVE_FOR_BUYERS", "IN_NEGOTIATION"].includes(t.status)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="space-y-1 text-sm"><span className="text-muted">Territories (comma-separated)</span><input value={territories} onChange={(e) => setTerritories(e.target.value)} className="w-full rounded-sm border border-line bg-transparent px-3 py-2" /></label>
          <label className="space-y-1 text-sm"><span className="text-muted">Media rights (comma-separated)</span><input value={mediaRights} onChange={(e) => setMediaRights(e.target.value)} className="w-full rounded-sm border border-line bg-transparent px-3 py-2" /></label>
          <label className="space-y-1 text-sm"><span className="text-muted">Languages (comma-separated)</span><input value={languages} onChange={(e) => setLanguages(e.target.value)} className="w-full rounded-sm border border-line bg-transparent px-3 py-2" /></label>
          <label className="space-y-1 text-sm"><span className="text-muted">Rights start</span><input type="date" value={windowStart} onChange={(e) => setWindowStart(e.target.value)} className="w-full rounded-sm border border-line bg-transparent px-3 py-2" /></label>
          <label className="space-y-1 text-sm"><span className="text-muted">Rights end</span><input type="date" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)} className="w-full rounded-sm border border-line bg-transparent px-3 py-2" /></label>
          <label className="sm:col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={isExclusive} onChange={(e) => setIsExclusive(e.target.checked)} /> Request exclusive rights (subject to legal review and availability)</label>
          <label className="sm:col-span-2 space-y-1 text-sm"><span className="text-muted">Note (optional)</span><textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} className="w-full rounded-sm border border-line bg-transparent px-3 py-2" /></label>
        </div>
        <div className="mt-4"><Button disabled={submitting || !titleId || !windowStart || !windowEnd || !parseList(territories).length || !parseList(mediaRights).length || !parseList(languages).length} onClick={submit}>Submit deal request</Button></div>
      </div>
      <div className="space-y-3">
        <div><h2 className="font-display text-xl font-semibold">Your deal requests</h2><p className="text-sm text-muted">Only requests belonging to your Buyer account are shown.</p></div>
        {loading ? <p className="text-sm text-muted">Loading deal requests…</p> : error ? <p role="alert" className="text-sm text-muted">{error}</p> : deals.length ? deals.map((deal) => (
          <article key={deal.id} className="rounded-sm border border-line p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{deal.title_name}</p><StatusChip status={deal.status as never} /></div>
            <p className="mt-2 text-xs text-muted">{deal.territories.join(", ")} · {deal.media_rights.join(", ")} · {deal.languages.join(", ")}</p>
            <p className="mt-1 text-xs text-muted">{deal.window_start ?? "Start pending"} – {deal.window_end ?? "End pending"} · {deal.is_exclusive ? "Exclusive requested" : "Non-exclusive requested"}</p>
          </article>
        )) : <p className="text-sm text-muted">No deal requests yet.</p>}
      </div>
    </section>
  );
}
