import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getStudioOperationsWorkspace,
  saveStudioCallSheet,
  saveStudioCrewAssignment,
  saveStudioMilestone,
  saveStudioScheduleEvent,
} from "@/lib/bridge/studio-operations";

type Tab = "SCHEDULE" | "CALL_SHEETS" | "CREW" | "MILESTONES" | "STATEMENTS" | "INSIGHTS";

const tabs: { id: Tab; label: string }[] = [
  { id: "SCHEDULE", label: "Schedule" },
  { id: "CALL_SHEETS", label: "Call Sheets" },
  { id: "CREW", label: "Crew" },
  { id: "MILESTONES", label: "Milestones" },
  { id: "STATEMENTS", label: "Statements" },
  { id: "INSIGHTS", label: "Insights" },
];

function dateLabel(value: string | Date | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatBytes(value: string | number | bigint | null | undefined) {
  let bytes = Number(value ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024;
    index += 1;
  }
  return `${bytes.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatMoney(paise: string | number | bigint | null | undefined, currency = "INR") {
  const amount = Number(paise ?? 0) / 100;
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
}

function statusClass(status: string) {
  if (["COMPLETED", "CONFIRMED", "ISSUED", "SETTLED", "RECONCILED"].includes(status)) return "border-emerald-500/40 text-emerald-700";
  if (["BLOCKED", "ON_HOLD", "CANCELLED", "DECLINED"].includes(status)) return "border-amber-500/40 text-amber-700";
  return "border-line text-muted";
}

function localDateTimeToIso(value: string) {
  return value ? new Date(value).toISOString() : null;
}

export function StudioOperationsDesk() {
  const [tab, setTab] = useState<Tab>("SCHEDULE");
  const [eventTitleId, setEventTitleId] = useState("");
  const [eventType, setEventType] = useState("SHOOT");
  const [eventLabel, setEventLabel] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [eventNotes, setEventNotes] = useState("");
  const [milestoneTitleId, setMilestoneTitleId] = useState("");
  const [milestoneKey, setMilestoneKey] = useState("");
  const [milestoneLabel, setMilestoneLabel] = useState("");
  const [milestoneDueAt, setMilestoneDueAt] = useState("");
  const [milestoneNotes, setMilestoneNotes] = useState("");
  const [callSheetEventId, setCallSheetEventId] = useState("");
  const [callTime, setCallTime] = useState("");
  const [callLocation, setCallLocation] = useState("");
  const [callInstructions, setCallInstructions] = useState("");
  const [crewEventId, setCrewEventId] = useState("");
  const [crewMemberUserId, setCrewMemberUserId] = useState("");
  const [crewName, setCrewName] = useState("");
  const [crewRole, setCrewRole] = useState("");
  const [crewEmail, setCrewEmail] = useState("");

  const queryClient = useQueryClient();
  const workspace = useQuery({
    queryKey: ["studio-operations"],
    queryFn: () => getStudioOperationsWorkspace(),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["studio-operations"] });
  const eventMutation = useMutation({ mutationFn: saveStudioScheduleEvent, onSuccess: refresh });
  const milestoneMutation = useMutation({ mutationFn: saveStudioMilestone, onSuccess: refresh });
  const callSheetMutation = useMutation({ mutationFn: saveStudioCallSheet, onSuccess: refresh });
  const crewMutation = useMutation({ mutationFn: saveStudioCrewAssignment, onSuccess: refresh });

  const data = workspace.data;
  const canManage = Boolean(data?.canManage);
  const canViewFinance = Boolean(data?.canViewFinance);
  const titles = data?.titles ?? [];
  const events = data?.events ?? [];
  const milestones = data?.milestones ?? [];
  const callSheets = data?.callSheets ?? [];
  const crew = data?.crew ?? [];
  const ditSessions = data?.ditSessions ?? [];
  const storage = data?.storage ?? [];
  const statements = data?.statements ?? [];
  const snapshots = data?.reconciledSnapshots ?? [];
  const members = data?.members ?? [];

  const upcomingEvents = useMemo(
    () => events.filter((event: any) => new Date(event.starts_at).getTime() >= Date.now() && event.status !== "CANCELLED"),
    [events],
  );
  const verifiedStorageBytes = storage.reduce((sum: number, row: any) => sum + Number(row.verified_bytes ?? 0), 0);
  const recordedRevenue = statements.reduce((sum: number, row: any) => sum + Number(row.revenue_received_paise ?? 0), 0);
  const primaryBytes = Number(storage.find((row: any) => row.copy_type === "PRIMARY")?.verified_bytes ?? 0);
  const recoveryBytes = Number(storage.find((row: any) => row.copy_type === "RECOVERY")?.verified_bytes ?? 0);

  if (workspace.isPending) {
    return <div className="rounded-2xl border border-line p-5 text-sm text-muted">Loading Studio production records…</div>;
  }
  if (workspace.isError) {
    return <div role="alert" className="rounded-2xl border border-line p-5 text-sm">Could not load Studio production operations: {workspace.error instanceof Error ? workspace.error.message : "Unknown error"}</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-display text-xl font-semibold">Studio Production Operations</h3>
          <p className="mt-1 text-sm text-muted">One title-scoped workspace for schedules, call sheets, crew, DIT, storage and recorded settlements.</p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold uppercase tracking-wide text-muted">
          {data?.membershipRole ?? "Studio member"}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Finished films" value={titles.length} detail="Studio-owned titles" />
        <Metric label="Upcoming events" value={upcomingEvents.length} detail="Assigned schedule" />
        <Metric label="DIT sessions" value={ditSessions.length} detail="Recorded ingest sessions" />
        <Metric label="Verified copies" value={formatBytes(verifiedStorageBytes)} detail={`Primary ${formatBytes(primaryBytes)} · Recovery ${formatBytes(recoveryBytes)}`} />
      </div>

      <div className="flex gap-2 overflow-x-auto border-b border-line pb-2">
        {tabs.filter((item) => item.id !== "STATEMENTS" || canViewFinance).map((item) => (
          <button key={item.id} type="button" onClick={() => setTab(item.id)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${tab === item.id ? "bg-foreground text-background" : "border border-line text-muted hover:text-foreground"}`}>
            {item.label}
          </button>
        ))}
      </div>

      {tab === "SCHEDULE" ? (
        <section className="space-y-4">
          {canManage ? (
            <form className="grid gap-3 rounded-2xl border border-line p-4 md:grid-cols-2" onSubmit={(event) => {
              event.preventDefault();
              eventMutation.mutate({ data: {
                titleId: eventTitleId, eventType: eventType as any, label: eventLabel,
                startsAt: localDateTimeToIso(eventStart) ?? "", endsAt: localDateTimeToIso(eventEnd) ?? "",
                location: eventLocation || null, notes: eventNotes || null, status: "PLANNED",
              } });
            }}>
              <div className="md:col-span-2">
                <h4 className="font-semibold">Add production schedule event</h4>
                <p className="text-xs text-muted">Schedule events are attached to an existing Studio-owned finished film.</p>
              </div>
              <Field label="Finished film">
                <select required value={eventTitleId} onChange={(e) => setEventTitleId(e.target.value)} className="field">
                  <option value="">Select title</option>
                  {titles.map((title: any) => <option key={title.id} value={title.id}>{title.name}</option>)}
                </select>
              </Field>
              <Field label="Event type">
                <select value={eventType} onChange={(e) => setEventType(e.target.value)} className="field">
                  <option value="PRE_PRODUCTION">Pre-production</option><option value="SHOOT">Shoot day</option>
                  <option value="POST_PRODUCTION">Post-production</option><option value="DELIVERY">Delivery</option><option value="OTHER">Other</option>
                </select>
              </Field>
              <Field label="Event name"><input required value={eventLabel} onChange={(e) => setEventLabel(e.target.value)} className="field" placeholder="Principal photography — Day 1" /></Field>
              <Field label="Location"><input value={eventLocation} onChange={(e) => setEventLocation(e.target.value)} className="field" placeholder="Studio / location" /></Field>
              <Field label="Start"><input required type="datetime-local" value={eventStart} onChange={(e) => setEventStart(e.target.value)} className="field" /></Field>
              <Field label="End"><input required type="datetime-local" value={eventEnd} onChange={(e) => setEventEnd(e.target.value)} className="field" /></Field>
              <div className="md:col-span-2"><Field label="Notes"><textarea value={eventNotes} onChange={(e) => setEventNotes(e.target.value)} className="field min-h-20" placeholder="Production notes and handover requirements" /></Field></div>
              <div className="md:col-span-2 flex flex-wrap items-center gap-3">
                <button className="action" disabled={eventMutation.isPending || !eventTitleId || !eventLabel || !eventStart || !eventEnd}>{eventMutation.isPending ? "Saving…" : "Create schedule event"}</button>
                {eventMutation.isError ? <ErrorText error={eventMutation.error} /> : null}
              </div>
            </form>
          ) : <ReadOnlyNotice text="DIT members can view only the shoot events assigned to their Studio membership." />}

          {events.length ? <div className="grid gap-3 lg:grid-cols-2">
            {events.map((event: any) => {
              const dateKey = (value: unknown) => {
                const parsed = value instanceof Date ? value : new Date(String(value));
                return Number.isNaN(parsed.getTime()) ? String(value ?? "").slice(0, 10) : parsed.toISOString().slice(0, 10);
              };
              const matchingDit = ditSessions.filter((session: any) =>
                session.title_id === event.title_id && dateKey(session.shoot_date) === dateKey(event.starts_at));
              return (
                <article key={event.id} className="rounded-2xl border border-line p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div><p className="text-xs uppercase tracking-wide text-muted">{event.title_name} · {event.event_type.replaceAll("_", " ")}</p><h4 className="mt-1 font-semibold">{event.label}</h4></div>
                    {canManage ? <select aria-label="Update schedule status" value={event.status} onChange={(e) => eventMutation.mutate({ data: {
                      eventId: event.id, titleId: event.title_id, eventType: event.event_type, label: event.label,
                      startsAt: new Date(event.starts_at).toISOString(), endsAt: new Date(event.ends_at).toISOString(),
                      location: event.location, notes: event.notes, status: e.target.value as any,
                    } })} className="field w-auto">{["PLANNED","CONFIRMED","IN_PROGRESS","COMPLETED","CANCELLED"].map((status) => <option key={status} value={status}>{status.replaceAll("_"," ")}</option>)}</select> : <Status status={event.status} />}
                  </div>
                  <p className="mt-3 text-sm">{dateLabel(event.starts_at)} – {dateLabel(event.ends_at)}</p>
                  <p className="mt-1 text-sm text-muted">{event.location || "Location not set"} · {event.crew_count} crew assignments</p>
                  {event.notes ? <p className="mt-2 text-sm text-muted">{event.notes}</p> : null}
                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full border border-line px-2 py-1">{event.has_call_sheet ? "Call sheet attached" : "No call sheet"}</span>
                    <span className="rounded-full border border-line px-2 py-1">{matchingDit.length} DIT session(s) on this shoot date</span>
                  </div>
                  {matchingDit.length ? <div className="mt-3 space-y-1 border-t border-line pt-3">
                    {matchingDit.map((session: any) => <p key={session.id} className="text-xs text-muted">{session.camera_unit} · {session.card_label} · {session.status} · {session.source_file_count} files</p>)}
                  </div> : null}
                </article>
              );
            })}
          </div> : <EmptyState text="No production schedule events have been created for this Studio yet." />}
        </section>
      ) : null}

      {tab === "CALL_SHEETS" ? (
        <section className="space-y-4">
          {canManage ? (
            <form className="grid gap-3 rounded-2xl border border-line p-4 md:grid-cols-2" onSubmit={(event) => {
              event.preventDefault();
              callSheetMutation.mutate({ data: {
                eventId: callSheetEventId, callTime: localDateTimeToIso(callTime) ?? "",
                location: callLocation, instructions: callInstructions || null, status: "DRAFT",
              } });
            }}>
              <div className="md:col-span-2"><h4 className="font-semibold">Create or issue a call sheet</h4><p className="text-xs text-muted">One call sheet per scheduled production event.</p></div>
              <Field label="Schedule event">
                <select required value={callSheetEventId} onChange={(e) => setCallSheetEventId(e.target.value)} className="field">
                  <option value="">Select event</option>
                  {events.map((event: any) => <option key={event.id} value={event.id}>{event.title_name} · {event.label}</option>)}
                </select>
              </Field>
              <Field label="Call time"><input required type="datetime-local" value={callTime} onChange={(e) => setCallTime(e.target.value)} className="field" /></Field>
              <Field label="Location"><input required value={callLocation} onChange={(e) => setCallLocation(e.target.value)} className="field" /></Field>
              <Field label="Instructions"><textarea value={callInstructions} onChange={(e) => setCallInstructions(e.target.value)} className="field min-h-20" placeholder="Crew call instructions, reporting details, unit notes" /></Field>
              <div className="md:col-span-2 flex flex-wrap items-center gap-3"><button className="action" disabled={callSheetMutation.isPending || !callSheetEventId || !callTime || !callLocation}>{callSheetMutation.isPending ? "Saving…" : "Save call sheet"}</button>{callSheetMutation.isError ? <ErrorText error={callSheetMutation.error} /> : null}</div>
            </form>
          ) : <ReadOnlyNotice text="Call sheets are visible only for shoot events assigned to this DIT member." />}
          {callSheets.length ? <div className="grid gap-3 md:grid-cols-2">
            {callSheets.map((sheet: any) => <article key={sheet.id} className="rounded-2xl border border-line p-4">
              <div className="flex items-start justify-between gap-2"><div><p className="text-xs text-muted">{sheet.event_label}</p><h4 className="font-semibold">{sheet.location}</h4></div>{canManage ? <select aria-label="Update call sheet status" value={sheet.status} onChange={(e) => callSheetMutation.mutate({ data: {
                callSheetId: sheet.id, eventId: sheet.event_id, callTime: new Date(sheet.call_time).toISOString(),
                location: sheet.location, instructions: sheet.instructions, status: e.target.value as any,
              } })} className="field w-auto">{["DRAFT","ISSUED","CANCELLED"].map((status) => <option key={status} value={status}>{status}</option>)}</select> : <Status status={sheet.status} />}</div>
              <p className="mt-2 text-sm">Call time: {dateLabel(sheet.call_time)}</p>
              {sheet.instructions ? <p className="mt-2 text-sm text-muted">{sheet.instructions}</p> : null}
            </article>)}
          </div> : <EmptyState text="No call sheets are available yet." />}
        </section>
      ) : null}

      {tab === "CREW" ? (
        <section className="space-y-4">
          {canManage ? (
            <form className="grid gap-3 rounded-2xl border border-line p-4 md:grid-cols-2" onSubmit={(event) => {
              event.preventDefault();
              crewMutation.mutate({ data: {
                eventId: crewEventId, memberUserId: crewMemberUserId || null, crewName, crewRole,
                contactEmail: crewEmail || null, status: "INVITED",
              } });
            }}>
              <div className="md:col-span-2"><h4 className="font-semibold">Assign production crew</h4><p className="text-xs text-muted">Assign an active Studio member or record an external crew contact.</p></div>
              <Field label="Schedule event">
                <select required value={crewEventId} onChange={(e) => setCrewEventId(e.target.value)} className="field">
                  <option value="">Select event</option>
                  {events.map((event: any) => <option key={event.id} value={event.id}>{event.title_name} · {event.label}</option>)}
                </select>
              </Field>
              <Field label="Studio member (optional)">
                <select value={crewMemberUserId} onChange={(e) => {
                  const id = e.target.value; setCrewMemberUserId(id);
                  const member = members.find((item: any) => item.user_id === id);
                  if (member?.display_name) setCrewName(member.display_name);
                }} className="field">
                  <option value="">External crew member</option>
                  {members.map((member: any) => <option key={member.user_id} value={member.user_id}>{member.display_name} · {member.membership_role}</option>)}
                </select>
              </Field>
              <Field label="Crew name"><input required value={crewName} onChange={(e) => setCrewName(e.target.value)} className="field" /></Field>
              <Field label="Production role"><input required value={crewRole} onChange={(e) => setCrewRole(e.target.value)} className="field" placeholder="Cinematographer / DIT / Assistant Director" /></Field>
              <Field label="Contact email (optional)"><input type="email" value={crewEmail} onChange={(e) => setCrewEmail(e.target.value)} className="field" /></Field>
              <div className="md:col-span-2 flex flex-wrap items-center gap-3"><button className="action" disabled={crewMutation.isPending || !crewEventId || !crewName || !crewRole}>{crewMutation.isPending ? "Saving…" : "Save crew assignment"}</button>{crewMutation.isError ? <ErrorText error={crewMutation.error} /> : null}</div>
            </form>
          ) : <ReadOnlyNotice text="DIT members see only their own confirmed or invited crew assignment. Contact details are hidden." />}
          {crew.length ? <div className="grid gap-3 md:grid-cols-2">
            {crew.map((member: any) => <article key={member.id} className="rounded-2xl border border-line p-4">
              <div className="flex items-start justify-between gap-2"><div><p className="text-xs text-muted">{member.event_label}</p><h4 className="font-semibold">{member.crew_name}</h4></div>{canManage ? <select aria-label="Update crew assignment status" value={member.status} onChange={(e) => crewMutation.mutate({ data: {
                assignmentId: member.id, eventId: member.event_id, memberUserId: member.member_user_id,
                crewName: member.crew_name, crewRole: member.crew_role, contactEmail: member.contact_email,
                notes: member.notes, status: e.target.value as any,
              } })} className="field w-auto">{["INVITED","CONFIRMED","DECLINED","REMOVED"].map((status) => <option key={status} value={status}>{status}</option>)}</select> : <Status status={member.status} />}</div>
              <p className="mt-1 text-sm text-muted">{member.crew_role}</p>
              {member.contact_email ? <p className="mt-2 text-xs text-muted">{member.contact_email}</p> : null}
              <p className="mt-2 text-xs text-muted">{dateLabel(member.starts_at)}</p>
            </article>)}
          </div> : <EmptyState text="No crew assignments have been recorded yet." />}
        </section>
      ) : null}

      {tab === "MILESTONES" ? (
        <section className="space-y-4">
          {canManage ? (
            <form className="grid gap-3 rounded-2xl border border-line p-4 md:grid-cols-2" onSubmit={(event) => {
              event.preventDefault();
              milestoneMutation.mutate({ data: {
                titleId: milestoneTitleId, milestoneKey, label: milestoneLabel,
                dueAt: localDateTimeToIso(milestoneDueAt), notes: milestoneNotes || null, status: "NOT_STARTED",
              } });
            }}>
              <div className="md:col-span-2"><h4 className="font-semibold">Add title production milestone</h4><p className="text-xs text-muted">Milestones stay attached to the canonical Finished Film title.</p></div>
              <Field label="Finished film">
                <select required value={milestoneTitleId} onChange={(e) => setMilestoneTitleId(e.target.value)} className="field">
                  <option value="">Select title</option>
                  {titles.map((title: any) => <option key={title.id} value={title.id}>{title.name}</option>)}
                </select>
              </Field>
              <Field label="Milestone key"><input required value={milestoneKey} onChange={(e) => setMilestoneKey(e.target.value)} className="field" placeholder="principal-photography" /></Field>
              <Field label="Milestone name"><input required value={milestoneLabel} onChange={(e) => setMilestoneLabel(e.target.value)} className="field" placeholder="Principal photography complete" /></Field>
              <Field label="Due date"><input type="datetime-local" value={milestoneDueAt} onChange={(e) => setMilestoneDueAt(e.target.value)} className="field" /></Field>
              <div className="md:col-span-2"><Field label="Notes"><textarea value={milestoneNotes} onChange={(e) => setMilestoneNotes(e.target.value)} className="field min-h-20" /></Field></div>
              <div className="md:col-span-2 flex flex-wrap items-center gap-3"><button className="action" disabled={milestoneMutation.isPending || !milestoneTitleId || !milestoneKey || !milestoneLabel}>{milestoneMutation.isPending ? "Saving…" : "Create milestone"}</button>{milestoneMutation.isError ? <ErrorText error={milestoneMutation.error} /> : null}</div>
            </form>
          ) : <ReadOnlyNotice text="Production milestone management is limited to Studio owner, admin and producer roles." />}
          {milestones.length ? <div className="grid gap-3 md:grid-cols-2">
            {milestones.map((item: any) => <article key={item.id} className="rounded-2xl border border-line p-4">
              <div className="flex items-start justify-between gap-2"><div><p className="text-xs text-muted">{item.title_name}</p><h4 className="font-semibold">{item.label}</h4></div>{canManage ? <select aria-label="Update milestone status" value={item.status} onChange={(e) => milestoneMutation.mutate({ data: {
                milestoneId: item.id, titleId: item.title_id, milestoneKey: item.milestone_key, label: item.label,
                status: e.target.value as any, dueAt: item.due_at ? new Date(item.due_at).toISOString() : null, notes: item.notes,
              } })} className="field w-auto">{["NOT_STARTED","IN_PROGRESS","BLOCKED","COMPLETED","CANCELLED"].map((status) => <option key={status} value={status}>{status.replaceAll("_"," ")}</option>)}</select> : <Status status={item.status} />}</div>
              <p className="mt-2 text-xs text-muted">Due: {dateLabel(item.due_at)} · Key: {item.milestone_key}</p>
              {item.notes ? <p className="mt-2 text-sm text-muted">{item.notes}</p> : null}
            </article>)}
          </div> : <EmptyState text="No production milestones have been created yet." />}
        </section>
      ) : null}

      {tab === "STATEMENTS" && canViewFinance ? (
        <section className="space-y-4">
          <div className="rounded-xl border border-line p-4 text-sm text-muted">
            Statements are read-only projections of canonical settlement records. Provider fees, tax and service expenses are not inferred when they are absent from the source ledger.
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Metric label="Settlement records" value={statements.length} detail="Recorded in Bridge finance ledger" />
            <Metric label="Recorded revenue received" value={formatMoney(recordedRevenue)} detail="Not adjusted beyond source record" />
            <Metric label="Reconciled TVOD periods" value={snapshots.length} detail="Immutable reconciliation snapshots" />
          </div>
          {statements.length ? <div className="grid gap-3 lg:grid-cols-2">
            {statements.map((item: any) => <article key={item.id} className="rounded-2xl border border-line p-4">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs text-muted">{item.title_name}</p><h4 className="font-semibold">Settlement record</h4></div><Status status={item.status} /></div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <Money label="Revenue received" value={item.revenue_received_paise} currency={item.currency} />
                <Money label="Creator payable" value={item.creator_payable_paise} currency={item.currency} />
                <Money label="Investor payable" value={item.investor_payable_paise} currency={item.currency} />
                <Money label="Bridge share" value={item.bridge_share_paise} currency={item.currency} />
              </div>
              <p className="mt-3 text-xs text-muted">Evidence records: {item.evidence_count} · Created {dateLabel(item.created_at)} · Settled {dateLabel(item.settled_at)}</p>
            </article>)}
          </div> : <EmptyState text="No settlement records are available for this Studio's titles." />}
          <div className="space-y-2"><h4 className="font-semibold">Reconciled TVOD periods</h4>
            {snapshots.length ? snapshots.map((item: any) => <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
              <div><p className="font-medium">{item.title_name}</p><p className="text-xs text-muted">{dateLabel(item.period_start)} – {dateLabel(item.period_end)}</p></div>
              <div className="text-right"><Status status={item.status} /><p className="mt-1 text-[10px] text-muted">Source {String(item.source_hash).slice(0, 12)}…</p></div>
            </article>) : <EmptyState text="No reconciled TVOD snapshots exist yet." />}
          </div>
        </section>
      ) : null}

      {tab === "INSIGHTS" ? (
        <section className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Metric label="Studio titles" value={titles.length} detail="Canonical finished-film records" />
            <Metric label="Schedule events" value={events.length} detail={`${upcomingEvents.length} upcoming or active`} />
            <Metric label="Milestones" value={canManage ? milestones.length : "Restricted"} detail={canManage ? `${milestones.filter((item: any) => item.status === "COMPLETED").length} completed` : "Studio owner/admin/producer only"} />
            <Metric label="DIT ingest sessions" value={ditSessions.length} detail="Persisted ingest records" />
            <Metric label="Primary verified" value={formatBytes(primaryBytes)} detail="Verified object bytes" />
            <Metric label="Recovery verified" value={formatBytes(recoveryBytes)} detail="Verified object bytes" />
          </div>
          {canViewFinance ? <div className="grid gap-3 sm:grid-cols-2">
            <Metric label="Recorded revenue received" value={formatMoney(recordedRevenue)} detail="From persisted settlement records only" />
            <Metric label="Reconciled periods" value={snapshots.length} detail="Immutable TVOD snapshots" />
          </div> : null}
          <div className="rounded-xl border border-line p-4 text-sm text-muted">
            Insights use existing title, schedule, DIT, OCI verification and finance records. Missing or unverified source data is not estimated. Storage totals count Primary and Recovery copies separately.
          </div>
        </section>
      ) : null}

      {eventMutation.isSuccess || milestoneMutation.isSuccess || callSheetMutation.isSuccess || crewMutation.isSuccess
        ? <p className="text-xs text-emerald-700" role="status">Studio production records saved.</p> : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1.5"><span className="text-xs font-semibold text-muted">{label}</span>{children}</label>;
}
function Metric({ label, value, detail }: { label: string; value: ReactNode; detail: string }) {
  return <article className="rounded-2xl border border-line p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p><p className="mt-2 font-display text-2xl font-semibold">{value}</p><p className="mt-1 text-xs text-muted">{detail}</p></article>;
}
function Status({ status }: { status: string }) {
  return <span className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${statusClass(status)}`}>{status.replaceAll("_", " ")}</span>;
}
function Money({ label, value, currency }: { label: string; value: string | number; currency: string }) {
  return <div><p className="text-xs text-muted">{label}</p><p className="mt-1 font-semibold">{formatMoney(value, currency)}</p></div>;
}
function EmptyState({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-line p-5 text-sm text-muted">{text}</div>;
}
function ReadOnlyNotice({ text }: { text: string }) {
  return <div className="rounded-xl border border-line p-3 text-xs text-muted">{text}</div>;
}
function ErrorText({ error }: { error: unknown }) {
  return <span role="alert" className="text-xs text-rose-700">{error instanceof Error ? error.message : "Save failed"}</span>;
}
