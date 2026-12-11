import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTitleProductionDetails, updateTitleProductionDetails } from "@/lib/bridge/titles";

const stages = [
  ["NOT_RECORDED", "Not recorded"],
  ["PRE_PRODUCTION", "Pre-production"],
  ["PRINCIPAL_PHOTOGRAPHY", "Principal photography"],
  ["POST_PRODUCTION", "Post-production"],
  ["COMPLETED", "Completed"],
  ["ON_HOLD", "On hold"],
] as const;

export function TitleProductionDetails({ titleId }: { titleId: string }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["bridge-title-production", titleId],
    queryFn: () => getTitleProductionDetails({ data: { titleId } }),
    retry: 1,
  });
  const details = query.data?.details;
  const [company, setCompany] = useState<string | undefined>(undefined);
  const [start, setStart] = useState<string | undefined>(undefined);
  const [end, setEnd] = useState<string | undefined>(undefined);
  const [locations, setLocations] = useState<string | undefined>(undefined);
  const [stage, setStage] = useState<string | undefined>(undefined);
  const [notes, setNotes] = useState<string | undefined>(undefined);
  const [crew, setCrew] = useState<string | undefined>(undefined);
  const save = useMutation({
    mutationFn: () => updateTitleProductionDetails({ data: {
      titleId,
      productionCompany: company === undefined ? details?.productionCompany ?? null : company.trim() || null,
      productionStartDate: start === undefined ? details?.productionStartDate ?? null : start || null,
      productionEndDate: end === undefined ? details?.productionEndDate ?? null : end || null,
      productionLocations: (locations ?? (details?.productionLocations ?? []).join("\n")).split("\n").map((v) => v.trim()).filter(Boolean),
      productionStage: (stage ?? details?.productionStage ?? "NOT_RECORDED") as typeof stages[number][0],
      productionNotes: notes === undefined ? details?.productionNotes ?? null : notes || null,
      productionCrew: (crew ?? (details?.productionCrew ?? []).map((m) => [m.department, m.role, m.name].join(" | ")).join("\n"))
        .split("\n").map((line) => line.split("|").map((v) => v.trim()))
        .filter((parts) => parts.length === 3 && parts.every(Boolean))
        .map((parts) => ({ department: parts[0] ?? "", role: parts[1] ?? "", name: parts[2] ?? "" })),
    } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["bridge-title-production", titleId] });
      setCompany(undefined); setStart(undefined); setEnd(undefined); setLocations(undefined); setStage(undefined); setNotes(undefined); setCrew(undefined);
    },
  });

  if (query.isPending) return <p className="text-sm text-muted">Loading production details…</p>;
  if (query.isError || !details) return <p role="alert" className="text-sm text-muted">Production details are unavailable. No production status is assumed.</p>;
  const ditSessions = query.data?.ditSessions ?? [];
  const crewText = crew ?? details.productionCrew.map((m) => [m.department, m.role, m.name].join(" | ")).join("\n");
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Production register</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Production details</h2>
        <p className="mt-1 text-sm text-muted">Title-scoped production information. It does not change QC, rights, licensing or publication status.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Production company
          <input className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={company ?? details.productionCompany ?? ""} onChange={(e) => setCompany(e.target.value)} />
        </label>
        <label className="text-sm">Production stage
          <select className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={stage ?? details.productionStage} onChange={(e) => setStage(e.target.value)}>
            {stages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm">Production start date
          <input type="date" className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={start ?? details.productionStartDate ?? ""} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="text-sm">Production end date
          <input type="date" className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={end ?? details.productionEndDate ?? ""} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label className="text-sm sm:col-span-2">Shooting locations (one per line)
          <textarea rows={2} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" value={locations ?? details.productionLocations.join("\n")} onChange={(e) => setLocations(e.target.value)} />
        </label>
        <label className="text-sm sm:col-span-2">Production crew (one per line: Department | Role | Name)
          <textarea rows={3} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" value={crewText} onChange={(e) => setCrew(e.target.value)} placeholder="Camera | Director of Photography | Name" />
        </label>
        <label className="text-sm sm:col-span-2">Production notes
          <textarea rows={3} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" value={notes ?? details.productionNotes ?? ""} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
      {save.isError ? <p role="alert" className="text-sm text-red-600">{save.error instanceof Error ? save.error.message : "Production details could not be saved."}</p> : null}
      {save.isSuccess ? <p className="text-sm text-emerald-700">Production details saved.</p> : null}
      <button type="button" disabled={save.isPending} onClick={() => save.mutate()} className="rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg disabled:opacity-50">{save.isPending ? "Saving…" : "Save production details"}</button>
      <div className="border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Linked DIT handovers</h3>
        {ditSessions.length ? (
          <div className="mt-3 space-y-2">
            {ditSessions.map((session) => (
              <article key={session.id} className="rounded-lg border border-line p-3 text-sm">
                <p className="font-medium">{session.camera_label} · Unit {session.camera_unit} · {session.card_label}</p>
                <p className="mt-1 text-xs text-muted">{session.shoot_date} · {session.source_file_count} source files · {session.status.replaceAll("_", " ")}</p>
                <p className="text-xs text-muted">DIT session {session.id} · {session.signed_off_at ? "Signed off" : "Sign-off pending"}</p>
              </article>
            ))}
          </div>
        ) : <p className="mt-2 text-sm text-muted">No DIT ingest sessions are linked to this title yet. DIT records are not fabricated.</p>}
      </div>
    </section>
  );
}
