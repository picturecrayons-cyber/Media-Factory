import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  createStudioProductionProject,
  createStudioScheduleEvent,
  listStudioProductionTitles,
  listStudioProductionWorkspace,
  updateStudioProductionProjectStatus,
  updateStudioScheduleEventStatus,
} from "@/lib/bridge/studio-operations";

type StudioActor = { userId: string; organizationId?: string | null };
const projectStatuses = ["PRE_PRODUCTION", "IN_PRODUCTION", "WRAP", "POST_PRODUCTION", "COMPLETED", "ON_HOLD"] as const;
const projectTypes = ["FEATURE", "SHORT", "SERIES", "DOCUMENTARY", "OTHER"] as const;
const scheduleTypes = ["PRE_PRODUCTION", "SHOOT_DAY", "WRAP", "DIT_HANDOFF", "POST_PRODUCTION", "DELIVERY", "OTHER"] as const;
const scheduleStatuses = ["SCHEDULED", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;

function pretty(value: string) {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1 text-xs font-medium text-muted">
      <span>{label}</span>
      {children}
    </label>
  );
}

const inputClass = "h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg";
const textAreaClass = "w-full rounded-lg border border-line bg-elevated px-3 py-2 text-sm text-fg";

export function StudioProductionDesk({ actor }: { actor: StudioActor }) {
  const queryClient = useQueryClient();
  const queryKey = ["studio-production-workspace", actor.userId, actor.organizationId];
  const workspace = useQuery({
    queryKey,
    queryFn: () => listStudioProductionWorkspace(),
    staleTime: 20_000,
    retry: 1,
  });
  const titlesQ = useQuery({
    queryKey: ["studio-production-title-options", actor.userId, actor.organizationId],
    queryFn: () => listStudioProductionTitles(),
    staleTime: 30_000,
    retry: 1,
  });
  const studioTitles = titlesQ.data?.titles ?? [];

  const [projectName, setProjectName] = useState("");
  const [projectCode, setProjectCode] = useState("");
  const [projectType, setProjectType] = useState<(typeof projectTypes)[number]>("FEATURE");
  const [projectStart, setProjectStart] = useState("");
  const [projectEnd, setProjectEnd] = useState("");
  const [projectLocation, setProjectLocation] = useState("");

  const [eventTitleId, setEventTitleId] = useState("");
  const [eventType, setEventType] = useState<(typeof scheduleTypes)[number]>("SHOOT_DAY");
  const [eventName, setEventName] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [eventNotes, setEventNotes] = useState("");

  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const createProject = useMutation({
    mutationFn: () => createStudioProductionProject({ data: {
      name: projectName,
      projectCode: projectCode.trim() || null,
      productionType: projectType,
      plannedStartDate: projectStart || null,
      plannedEndDate: projectEnd || null,
      primaryLocation: projectLocation.trim() || null,
    } }),
    onSuccess: async () => {
      toast.success("Production project created.");
      setProjectName("");
      setProjectCode("");
      setProjectStart("");
      setProjectEnd("");
      setProjectLocation("");
      await refresh();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not create the project."),
  });
  const changeProjectStatus = useMutation({
    mutationFn: (input: { projectId: string; status: (typeof projectStatuses)[number] }) =>
      updateStudioProductionProjectStatus({ data: input }),
    onSuccess: async () => { toast.success("Project status updated."); await refresh(); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Project update failed."),
  });
  const createEvent = useMutation({
    mutationFn: () => createStudioScheduleEvent({ data: {
      titleId: eventTitleId,
      eventType,
      eventName,
      startsAt: new Date(eventStart).toISOString(),
      endsAt: new Date(eventEnd).toISOString(),
      location: eventLocation.trim() || null,
      notes: eventNotes.trim() || null,
    } }),
    onSuccess: async () => {
      toast.success("Schedule event created.");
      setEventName("");
      setEventStart("");
      setEventEnd("");
      setEventLocation("");
      setEventNotes("");
      await refresh();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not create the schedule event."),
  });
  const changeEventStatus = useMutation({
    mutationFn: (input: { eventId: string; status: (typeof scheduleStatuses)[number] }) =>
      updateStudioScheduleEventStatus({ data: input }),
    onSuccess: async () => { toast.success("Schedule status updated."); await refresh(); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Schedule update failed."),
  });

  function submitProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    createProject.mutate();
  }
  function submitEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!eventStart || !eventEnd) {
      toast.error("Choose both a start and end time.");
      return;
    }
    createEvent.mutate();
  }

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5">
        {workspace.data && !workspace.data.canManage ? <p className="text-xs text-muted">Read-only access: project and schedule changes require an owner, admin or producer membership.</p> : null}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-semibold">Production projects</h3>
            <p className="mt-1 text-sm text-muted">Create and track projects for this verified Studio organization.</p>
          </div>
          <span className="text-xs text-muted">{workspace.data?.projects.length ?? 0} recorded projects</span>
        </div>

        <form onSubmit={submitProject} className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Project name">
            <input className={inputClass} value={projectName} onChange={(event) => setProjectName(event.target.value)} minLength={2} maxLength={180} required />
          </Field>
          <Field label="Project code (optional)">
            <input className={inputClass} value={projectCode} onChange={(event) => setProjectCode(event.target.value)} maxLength={60} />
          </Field>
          <Field label="Production type">
            <select className={inputClass} value={projectType} onChange={(event) => setProjectType(event.target.value as typeof projectType)}>
              {projectTypes.map((value) => <option key={value} value={value}>{pretty(value)}</option>)}
            </select>
          </Field>
          <Field label="Planned start">
            <input className={inputClass} type="date" value={projectStart} onChange={(event) => setProjectStart(event.target.value)} />
          </Field>
          <Field label="Planned end">
            <input className={inputClass} type="date" value={projectEnd} onChange={(event) => setProjectEnd(event.target.value)} min={projectStart || undefined} />
          </Field>
          <Field label="Primary location">
            <input className={inputClass} value={projectLocation} onChange={(event) => setProjectLocation(event.target.value)} maxLength={240} />
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <Button type="submit" disabled={createProject.isPending || !projectName.trim() || !workspace.data?.canManage}>
              {createProject.isPending ? "Creating…" : "Create production project"}
            </Button>
          </div>
        </form>

        {workspace.isPending ? <p className="text-sm text-muted">Loading production projects…</p> : null}
        {workspace.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted">
            <span>Production projects are unavailable.</span>
            <Button type="button" variant="outline" onClick={() => void workspace.refetch()}>Retry</Button>
          </div>
        ) : null}
        {workspace.isSuccess && workspace.data.projects.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">No production projects have been recorded for this Studio organization.</p>
        ) : null}
        {workspace.isSuccess && workspace.data.projects.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2">
            {workspace.data.projects.map((project) => (
              <article key={project.id} className="space-y-3 rounded-lg border border-line p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="font-semibold">{project.name}</h4>
                    <p className="mt-1 text-xs text-muted">{[project.projectCode, pretty(project.productionType), project.primaryLocation].filter(Boolean).join(" · ")}</p>
                  </div>
                  <span className="shrink-0 text-[10px] text-muted">{project.plannedStartDate || "Start TBD"}</span>
                </div>
                <Field label="Project status">
                  <select
                    className={inputClass}
                    value={project.status}
                    disabled={changeProjectStatus.isPending || !workspace.data?.canManage}
                    onChange={(event) => changeProjectStatus.mutate({ projectId: project.id, status: event.target.value as (typeof projectStatuses)[number] })}
                  >
                    {projectStatuses.map((status) => <option key={status} value={status}>{pretty(status)}</option>)}
                  </select>
                </Field>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <section className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-semibold">Production schedule</h3>
            <p className="mt-1 text-sm text-muted">Schedule events only against finished films owned by this Studio organization.</p>
          </div>
          <span className="text-xs text-muted">{workspace.data?.events.length ?? 0} recorded events</span>
        </div>

        <form onSubmit={submitEvent} className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Finished film">
            <select className={inputClass} value={eventTitleId} onChange={(event) => setEventTitleId(event.target.value)} required>
              <option value="">Choose a finished film</option>
              {studioTitles.map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}
            </select>
          </Field>
          <Field label="Event type">
            <select className={inputClass} value={eventType} onChange={(event) => setEventType(event.target.value as typeof eventType)}>
              {scheduleTypes.map((value) => <option key={value} value={value}>{pretty(value)}</option>)}
            </select>
          </Field>
          <Field label="Event name">
            <input className={inputClass} value={eventName} onChange={(event) => setEventName(event.target.value)} maxLength={180} required />
          </Field>
          <Field label="Starts at">
            <input className={inputClass} type="datetime-local" value={eventStart} onChange={(event) => setEventStart(event.target.value)} required />
          </Field>
          <Field label="Ends at">
            <input className={inputClass} type="datetime-local" value={eventEnd} onChange={(event) => setEventEnd(event.target.value)} min={eventStart || undefined} required />
          </Field>
          <Field label="Location">
            <input className={inputClass} value={eventLocation} onChange={(event) => setEventLocation(event.target.value)} maxLength={240} />
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <Field label="Notes">
              <textarea className={textAreaClass} rows={2} value={eventNotes} onChange={(event) => setEventNotes(event.target.value)} maxLength={4000} />
            </Field>
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <Button type="submit" disabled={createEvent.isPending || !eventTitleId || !eventName.trim() || !eventStart || !eventEnd || !workspace.data?.canManage}>
              {createEvent.isPending ? "Scheduling…" : "Add schedule event"}
            </Button>
            {titlesQ.isError ? <p role="alert" className="mt-2 text-xs text-muted">Finished film options could not be loaded.</p> : null}
            {!titlesQ.isPending && !titlesQ.isError && studioTitles.length === 0 ? <p className="mt-2 text-xs text-muted">Add a verified finished film to your Studio titles before scheduling an event.</p> : null}
          </div>
        </form>

        {workspace.isSuccess && workspace.data.events.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">No schedule events have been recorded for this Studio organization.</p>
        ) : null}
        {workspace.isSuccess && workspace.data.events.length > 0 ? (
          <div className="space-y-2">
            {workspace.data.events.map((event) => (
              <article key={event.id} className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                <div className="min-w-0">
                  <h4 className="font-semibold">{event.eventName}</h4>
                  <p className="mt-1 text-xs text-muted">{event.titleName} · {pretty(event.eventType)}</p>
                  <p className="mt-1 text-xs text-muted">{event.startsAt ? new Date(event.startsAt).toLocaleString() : ""} – {event.endsAt ? new Date(event.endsAt).toLocaleString() : ""}{event.location ? ` · ${event.location}` : ""}</p>
                  {event.notes ? <p className="mt-2 text-xs text-muted">{event.notes}</p> : null}
                </div>
                <Field label="Status">
                  <select
                    className={inputClass}
                    value={event.status}
                    disabled={changeEventStatus.isPending || !workspace.data?.canManage}
                    onChange={(change) => changeEventStatus.mutate({ eventId: event.id, status: change.target.value as (typeof scheduleStatuses)[number] })}
                  >
                    {scheduleStatuses.map((status) => <option key={status} value={status}>{pretty(status)}</option>)}
                  </select>
                </Field>
              </article>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}
