import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadMyNetworkSubmissionReceipt } from "@/lib/bridge/network-submission-receipt";
import {
  getMyNetworkSubmissionForRevision,
  listMyNetworkSubmissions,
  resubmitMyNetworkSubmission,
  saveMyNetworkSubmissionRevision,
} from "@/lib/bridge/network-submissions";

type Revision = {
  id: string;
  title_id: string;
  title_name: string;
  language: string;
  logline: string | null;
  synopsis: string | null;
  genre: string[] | null;
  target_platforms: string[] | null;
  estimated_budget_range: string | null;
  treatment_url: string | null;
  screenplay_url: string | null;
  network_submission_status: string;
  admin_notes: string | null;
};

export function NetworkSubmissionResubmissionDesk() {
  const [activeId, setActiveId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["my-network-submissions"],
    queryFn: () => listMyNetworkSubmissions(),
  });
  const submissions = query.data?.submissions ?? [];
  const actionRequired = submissions.filter((item) => item.network_submission_status === "ACTION_REQUIRED");

  return (
    <section className="mt-8 space-y-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Existing submissions</p>
        <h3 className="mt-1 text-lg font-semibold text-fg">Review requests and resubmissions</h3>
        <p className="mt-1 text-sm leading-6 text-muted">Open a submission marked Action required to update its story details and send it back for review. The server checks payment and document verification before accepting a resubmission.</p>
      </div>
      {query.isLoading ? <p className="text-sm text-muted">Loading your submissions…</p> : null}
      {query.isError ? <p role="alert" className="text-sm text-red-700">Your submissions could not be loaded. Refresh and try again.</p> : null}
      {!query.isLoading && !query.isError && actionRequired.length === 0 ? (
        <p className="rounded-xl bg-elevated p-3 text-sm text-muted">No submissions currently require a revision.</p>
      ) : null}
      <div className="space-y-2">
        {actionRequired.map((item) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-fg">{item.title_name}</p>
              <p className="mt-1 text-xs text-muted">{item.submission_reference || item.id} · Action required</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {item.submission_reference && item.payment_verified_at && item.submitted_at ? (
                <DownloadReceiptButton submissionId={item.id} />
              ) : null}
              <Button type="button" size="sm" variant={activeId === item.id ? "outline" : undefined} onClick={() => setActiveId(activeId === item.id ? null : item.id)}>
                {activeId === item.id ? "Close revision" : "Revise submission"}
              </Button>
            </div>
          </div>
        ))}
      </div>
      {activeId ? <RevisionForm key={activeId} submissionId={activeId} onDone={() => {
        setActiveId(null);
        void query.refetch();
      }} /> : null}
    </section>
  );
}

function RevisionForm({ submissionId, onDone }: { submissionId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ["my-network-submission-revision", submissionId],
    queryFn: () => getMyNetworkSubmissionForRevision({ data: { submissionId } }),
  });
  const [saved, setSaved] = useState(false);
  const [titleName, setTitleName] = useState<string | null>(null);
  const [logline, setLogline] = useState<string | null>(null);
  const [synopsis, setSynopsis] = useState<string | null>(null);
  const [language, setLanguage] = useState<string | null>(null);
  const [genre, setGenre] = useState<string[] | null>(null);
  const [targetPlatforms, setTargetPlatforms] = useState<string[] | null>(null);
  const [estimatedBudgetRange, setEstimatedBudgetRange] = useState<string | null>(null);
  const [treatmentUrl, setTreatmentUrl] = useState<string | null>(null);
  const [screenplayUrl, setScreenplayUrl] = useState<string | null>(null);
  const submission = detail.data?.submission as Revision | undefined;

  const save = useMutation({
    mutationFn: () => {
      const current = detail.data?.submission as Revision | undefined;
      if (!current) throw new Error("Submission details are not available");
      return saveMyNetworkSubmissionRevision({ data: {
        submissionId,
        titleName: titleName ?? submission!.title_name,
        logline: logline ?? submission!.logline ?? "",
        synopsis: synopsis ?? current.synopsis ?? "",
        language: language ?? current.language,
        genre: genre ?? current.genre ?? [],
        targetPlatforms: targetPlatforms ?? current.target_platforms ?? [],
        estimatedBudgetRange: estimatedBudgetRange ?? current.estimated_budget_range ?? undefined,
        treatmentUrl: treatmentUrl ?? current.treatment_url ?? "",
        screenplayUrl: screenplayUrl ?? current.screenplay_url ?? "",
      }});
    },
    onSuccess: () => {
      setSaved(true);
      toast("Revision saved. You can now request recurrent.");
      void qc.invalidateQueries({ queryKey: ["my-network-submission-revision", submissionId] });
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Could not save revision"),
  });
  const resubmit = useMutation({
    mutationFn: () => resubmitMyNetworkSubmission({ data: { submissionId } }),
    onSuccess: (result) => {
      toast(`Resubmitted successfully · ${result.submissionReference}`);
      void qc.invalidateQueries({ queryKey: ["my-network-submissions"] });
      onDone();
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Resubmission was not accepted"),
  });

  if (detail.isLoading) return <p className="text-sm text-muted">Loading revision details…</p>;
  if (detail.isError || !submission) return <p role="alert" className="text-sm text-red-700">This submission could not be opened. Refresh and try again.</p>;

  const inputClass = "mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3 text-sm";
  const areaClass = "mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2 text-sm";
  const genres = ["Drama", "Thriller", "Comedy", "Romance", "Action", "Documentary", "Horror", "Family", "Crime", "Sci-Fi", "Period", "Other"];
  const platforms = ["OTT", "Theatrical", "Broadcast", "Festival", "International", "Investor pitch"];

  function onSave(event: FormEvent) {
    event.preventDefault();
    if ((logline ?? submission!.logline ?? "").trim().length < 10) return void toast("Logline must be at least 10 characters");
    if ((synopsis ?? submission!.synopsis ?? "").trim().length < 40) return void toast("Synopsis must be at least 40 characters");
    save.mutate();
  }

  function toggle(value: string, values: string[], setter: (next: string[]) => void) {
    setSaved(false);
    setter(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  return (
    <form onSubmit={onSave} className="space-y-4 rounded-xl border border-line bg-elevated/50 p-4">
      <div>
        <h4 className="text-sm font-semibold text-fg">Revise: {submission.title_name}</h4>
        {submission.admin_notes ? <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Reviewer request: {submission.admin_notes}</p> : null}
      </div>
      <label className="block text-sm">Working title
        <input className={inputClass} maxLength={160} value={titleName ?? submission.title_name} onChange={(e) => { setSaved(false); setTitleName(e.target.value); }} />
      </label>
      <label className="block text-sm">Logline
        <textarea className={areaClass} rows={2} maxLength={500} value={logline ?? submission.logline ?? ""} onChange={(e) => { setSaved(false); setLogline(e.target.value); }} />
      </label>
      <label className="block text-sm">Synopsis
        <textarea className={areaClass} rows={5} maxLength={8000} value={synopsis ?? submission.synopsis ?? ""} onChange={(e) => { setSaved(false); setSynopsis(e.target.value); }} />
      </label>
      <label className="block text-sm">Language
        <select className={inputClass} value={language ?? submission.language} onChange={(e) => { setSaved(false); setLanguage(e.target.value); }}>
          {["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"].map((value) => <option key={value}>{value}</option>)}
        </select>
      </label>
      <div>
        <p className="text-sm font-medium">Genre</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {genres.map((value) => {
            const selected = (genre ?? submission.genre ?? []).includes(value);
            return <label key={value} className="rounded-full border border-line px-3 py-1.5 text-xs"><input type="checkbox" className="mr-2" checked={selected} onChange={() => toggle(value, genre ?? submission.genre ?? [], setGenre)} />{value}</label>;
          })}
        </div>
      </div>
      <div>
        <p className="text-sm font-medium">Target platforms / outcome</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {platforms.map((value) => {
            const selected = (targetPlatforms ?? submission.target_platforms ?? []).includes(value);
            return <label key={value} className="rounded-full border border-line px-3 py-1.5 text-xs"><input type="checkbox" className="mr-2" checked={selected} onChange={() => toggle(value, targetPlatforms ?? submission.target_platforms ?? [], setTargetPlatforms)} />{value}</label>;
          })}
        </div>
      </div>
      <label className="block text-sm">Estimated budget range
        <input className={inputClass} maxLength={80} value={estimatedBudgetRange ?? submission.estimated_budget_range ?? ""} onChange={(e) => { setSaved(false); setEstimatedBudgetRange(e.target.value); }} />
      </label>
      <label className="block text-sm">Treatment URL
        <input type="url" className={inputClass} value={treatmentUrl ?? submission.treatment_url ?? ""} onChange={(e) => { setSaved(false); setTreatmentUrl(e.target.value); }} />
      </label>
      <label className="block text-sm">Screenplay URL
        <input type="url" className={inputClass} value={screenplayUrl ?? submission.screenplay_url ?? ""} onChange={(e) => { setSaved(false); setScreenplayUrl(e.target.value); }} />
      </label>
      <p className="text-xs leading-5 text-muted">Resubmission is accepted only after the recorded payment is verified and every attached PDF has passed Super Admin review. Rejected or pending PDFs must be resolved before resubmission.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" disabled={save.isPending || resubmit.isPending}>{save.isPending ? "Saving…" : "Save revision"}</Button>
        <Button type="button" disabled={!saved || save.isPending || resubmit.isPending} onClick={() => resubmit.mutate()}>{resubmit.isPending ? "Resubmitting…" : "Resubmit for review"}</Button>
      </div>
    </form>
  );
}


function DownloadReceiptButton({ submissionId }: { submissionId: string }) {
  const download = useMutation({
    mutationFn: () => downloadMyNetworkSubmissionReceipt({ data: { submissionId } }),
    onSuccess: (result) => {
      const binary = window.atob(result.pdfBase64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      const url = URL.createObjectURL(new Blob([bytes], { type: result.contentType }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = result.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Payment receipt downloaded");
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Receipt download failed"),
  });
  return (
    <Button type="button" size="sm" variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
      {download.isPending ? "Preparing…" : "Download receipt"}
    </Button>
  );
}
