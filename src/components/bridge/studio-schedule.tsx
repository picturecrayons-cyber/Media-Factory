import { useQuery } from "@tanstack/react-query";
import { getStudioSchedule } from "@/lib/bridge/studio-business-operations";

function dateTime(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function StudioSchedule() {
  const query = useQuery({
    queryKey: ["bridge-studio-schedule"],
    queryFn: () => getStudioSchedule(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });

  if (query.isPending) {
    return <p className="text-sm text-muted">Loading authorized production schedule…</p>;
  }
  if (query.isError || !query.data) {
    return (
      <div role="alert" className="rounded-xl border border-line p-4">
        <p className="text-sm text-muted">Schedule records could not be loaded for this Studio account.</p>
        <button type="button" onClick={() => void query.refetch()} className="mt-3 rounded-lg border border-line px-3 py-2 text-sm font-semibold">Retry</button>
      </div>
    );
  }
  const events = query.data.events;
  if (!events.length) {
    return (
      <div className="rounded-xl border border-dashed border-line p-5">
        <h3 className="font-semibold">No schedule events yet</h3>
        <p className="mt-1 text-sm text-muted">No production schedule events are currently registered for this Studio organization. Schedule data will appear here once it is recorded through an authorized production workflow.</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">{events.length} schedule event{events.length === 1 ? "" : "s"}</p>
        <button type="button" onClick={() => void query.refetch()} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold">Refresh</button>
      </div>
      <div className="divide-y divide-line rounded-xl border border-line">
        {events.map((event) => (
          <article key={event.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold">{event.event_name}</h3>
                <p className="mt-1 text-sm text-muted">{event.title_name} · {event.event_type.replaceAll("_", " ")}</p>
              </div>
              <span className="rounded-full border border-line px-2 py-1 text-xs text-muted">{event.status.replaceAll("_", " ")}</span>
            </div>
            <p className="mt-3 text-sm">{dateTime(event.startsAt)} – {dateTime(event.endsAt)}</p>
            {event.location ? <p className="mt-1 text-sm text-muted">{event.location}</p> : null}
          </article>
        ))}
      </div>
    </div>
  );
}
