import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listMyTitleServiceEnquiries, listTitleServiceSuggestions, requestTitleServiceEnquiry } from "@/lib/bridge/service-enquiries";

export function TitleServiceSuggestions({ titleId }: { titleId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const suggestionsQ = useQuery({
    queryKey: ["bridge-service-suggestions", titleId],
    queryFn: () => listTitleServiceSuggestions({ data: { titleId } }),
    staleTime: 60_000,
    retry: 1,
    enabled: open,
  });
  const enquiriesQ = useQuery({
    queryKey: ["bridge-service-enquiries", titleId],
    queryFn: () => listMyTitleServiceEnquiries({ data: { titleId } }),
    staleTime: 30_000,
    retry: 1,
    enabled: open,
  });
  const request = useMutation({
    mutationFn: (serviceCode: string) => requestTitleServiceEnquiry({ data: { titleId, serviceCode, note: "" } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["bridge-service-enquiries", titleId] });
      await qc.invalidateQueries({ queryKey: ["bridge-service-enquiries"] });
    },
  });
  const suggestions = suggestionsQ.data?.suggestions ?? [];
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="border-t border-line px-4 py-3">
      <summary className="cursor-pointer text-xs font-semibold">Optional support suggestions</summary>
      <p className="mt-2 text-xs text-muted">Based on the files and workflow currently recorded for this title. Optional services never affect QC, Rights, Legal or publication decisions.</p>
      {suggestionsQ.isPending ? <p className="mt-2 text-xs text-muted">Checking available services…</p> : suggestionsQ.isError ? <p className="mt-2 text-xs text-muted">Service suggestions are unavailable right now.</p> : suggestions.length ? (
        <ul className="mt-3 space-y-2">
          {suggestions.map((service) => (
            <li key={service.code} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-elevated p-3">
              <div className="min-w-0"><p className="text-sm font-semibold">{service.name}</p><p className="mt-1 text-xs text-muted">{service.reason}</p></div>
              {(enquiriesQ.data?.enquiries ?? []).some((enquiry) => enquiry.serviceCode === service.code && ["REQUESTED","QUOTED"].includes(enquiry.status)) ? <span className="text-xs text-muted">Enquiry recorded</span> : <button type="button" disabled={request.isPending || enquiriesQ.isPending} onClick={() => request.mutate(service.code)} className="rounded-full border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">Request quotation</button>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-xs text-muted">No matching service is currently configured for this title.</p>}
      {request.isError ? <p role="alert" className="mt-2 text-xs text-accent">{request.error.message}</p> : null}
      {(enquiriesQ.data?.enquiries ?? []).length ? <p role="status" className="mt-2 text-xs text-muted">Your request is recorded. Bridge will review availability and prepare a quotation.</p> : null}
    </details>
  );
}
