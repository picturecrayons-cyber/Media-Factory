import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  createDistributionInterestRequest,
  listMyDistributionInterestRequests,
  listMyDistributionTitles,
} from "@/lib/bridge/distribution-discovery";

type DistributionTitle = { id: string; name: string; status: string };
type DiscoveryRequest = {
  id: string; title_name: string; target_platform: string; territories: string[];
  languages: string[]; status: string; owner_response: string | null;
};

function parseValues(value: string) {
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}
function statusLabel(value: string) {
  return value.replaceAll("_", " ").toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
}

export function DistributionDiscoveryDesk({ userId }: { userId: string }) {
  const client = useQueryClient();
  const titles = useQuery({
    queryKey: ["distribution-discovery-titles", userId],
    queryFn: () => listMyDistributionTitles(),
  });
  const requests = useQuery({
    queryKey: ["my-distribution-discovery", userId],
    queryFn: () => listMyDistributionInterestRequests(),
  });
  const [titleId, setTitleId] = useState("");
  const [targetPlatform, setTargetPlatform] = useState("OTT / Streaming");
  const [territories, setTerritories] = useState("Worldwide");
  const [languages, setLanguages] = useState("Malayalam");
  const [exploitationTypes, setExploitationTypes] = useState("OTT, SVOD");
  const [ownerNotes, setOwnerNotes] = useState("");
  const submit = useMutation({
    mutationFn: () => createDistributionInterestRequest({
      data: {
        titleId,
        targetPlatform: targetPlatform.trim(),
        territories: parseValues(territories),
        languages: parseValues(languages),
        exploitationTypes: parseValues(exploitationTypes),
        ownerNotes: ownerNotes.trim(),
      },
    }),
    onSuccess: async () => {
      toast.success("Distributor discovery request submitted");
      setOwnerNotes("");
      await client.invalidateQueries({ queryKey: ["my-distribution-discovery", userId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not submit discovery request"),
  });
  const eligibleTitles = (titles.data?.titles ?? []) as DistributionTitle[];
  const ownRequests = (requests.data?.requests ?? []) as DiscoveryRequest[];

  return (
    <section id="distribution-discovery" className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Separate service</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Distributor Discovery</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Ask Bridge to review your Finished Film and identify suitable distribution opportunities. This is a non-binding matching request, not a rights grant, license, publication or guarantee of a deal.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="text-muted">Finished Film</span>
          <select value={titleId} onChange={(event) => setTitleId(event.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2">
            <option value="">Choose your title</option>
            {eligibleTitles.map((title) => <option key={title.id} value={title.id}>{title.name} · {title.status.replaceAll("_", " ")}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted">Target platform / partner type</span>
          <input value={targetPlatform} onChange={(event) => setTargetPlatform(event.target.value)} maxLength={160} className="w-full rounded-lg border border-line bg-bg px-3 py-2" />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted">Territories (comma-separated)</span>
          <input value={territories} onChange={(event) => setTerritories(event.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2" />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted">Languages</span>
          <input value={languages} onChange={(event) => setLanguages(event.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2" />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="text-muted">Exploitation types (e.g. OTT, SVOD, TV, theatrical)</span>
          <input value={exploitationTypes} onChange={(event) => setExploitationTypes(event.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2" />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="text-muted">Additional information (optional)</span>
          <textarea value={ownerNotes} onChange={(event) => setOwnerNotes(event.target.value)} maxLength={2000} rows={3} className="w-full rounded-lg border border-line bg-bg px-3 py-2" placeholder="Release timing, preferred partner profile or distribution goals" />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-xs text-muted">Bridge will review the request. Unverified prospect contacts are not shown or shared. No title rights or media access is granted by this request.</p>
        <Button disabled={submit.isPending || !titleId || !targetPlatform.trim() || !parseValues(territories).length || !parseValues(languages).length || !parseValues(exploitationTypes).length} onClick={() => submit.mutate()}>
          {submit.isPending ? "Submitting…" : "Request discovery"}
        </Button>
      </div>
      <div className="border-t border-line pt-4">
        <h3 className="text-sm font-semibold">My discovery requests</h3>
        {requests.isPending ? <p className="mt-2 text-sm text-muted">Loading requests…</p> : null}
        {requests.isError ? <p role="alert" className="mt-2 text-sm text-muted">Requests could not be loaded. Refresh to retry.</p> : null}
        {!requests.isPending && !requests.isError && !ownRequests.length ? <p className="mt-2 text-sm text-muted">No distributor discovery requests yet.</p> : null}
        <ul className="mt-3 space-y-2">
          {ownRequests.map((request) => (
            <li key={request.id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">{request.title_name}</strong>
                <span className="rounded-full border border-line px-2 py-1 text-xs">{statusLabel(request.status)}</span>
              </div>
              <p className="mt-1 text-xs text-muted">{request.target_platform} · {request.territories.join(", ")} · {request.languages.join(", ")}</p>
              {request.owner_response ? <p className="mt-2 text-sm">{request.owner_response}</p> : null}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
