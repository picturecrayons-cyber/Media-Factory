import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SaveEditActions } from "@/components/bridge/save-edit-actions";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import type { BridgeActor } from "@/lib/bridge/session";
import { listBusinessEnquiries, updateBusinessEnquiry } from "@/lib/bridge/business-enquiries";
import { revenueProductByCode } from "@/lib/bridge/revenue-catalog";

export const Route = createFileRoute("/admin/enquiries")({ component: EnquiryDesk });

function EnquiryDesk() {
  return <RequireBridge allow="internal">{(actor) => <BridgeShell actor={actor} title="Business Enquiries"><EnquiryBody actor={actor} /></BridgeShell>}</RequireBridge>;
}

function EnquiryBody({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["bridge-business-enquiries"], queryFn: () => listBusinessEnquiries(), retry: 1 });
  const update = useMutation({
    mutationFn: updateBusinessEnquiry,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["bridge-business-enquiries"] }),
  });
  const [filter, setFilter] = useState("ALL");

  if (query.isPending) return <p className="text-sm text-muted">Loading business enquiries…</p>;
  if (query.isError || !query.data) return <p role="alert" className="rounded-xl border border-line p-5 text-sm">Business enquiries are unavailable. Check the database binding and migration before accepting public submissions.</p>;

  const enquiries = query.data.enquiries as any[];
  const assignees = query.data.assignees as Array<{user_id:string;display_name:string;email:string;internal_role:string}>;
  const visible = filter === "ALL" ? enquiries : enquiries.filter((item) => item.status === filter);
  const counts = ["NEW","IN_REVIEW","QUALIFIED","CLOSED"].map((status) => ({status,count:enquiries.filter((item) => item.status === status).length}));

  return (
    <div className="space-y-6">
      <header className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Lead management</p>
        <h2 className="mt-2 font-display text-2xl font-semibold">Public business enquiries</h2>
        <p className="mt-2 text-sm text-muted">Review, assign and track enquiries. This desk does not change title rights, publication or licensing approvals.</p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {counts.map((item) => <div key={item.status} className="rounded-xl bg-white p-3"><p className="text-xs text-muted">{item.status.replaceAll("_"," ")}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{item.count}</p></div>)}
        </div>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="text-sm text-muted">Filter
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className="ml-2 h-10 rounded-lg border border-line-strong bg-surface px-3 text-fg">
            <option value="ALL">All enquiries</option><option value="NEW">New</option><option value="IN_REVIEW">In review</option><option value="QUALIFIED">Qualified</option><option value="CLOSED">Closed</option>
          </select>
        </label>
        <span className="text-xs text-muted">{visible.length} of {enquiries.length} · newest first</span>
      </div>
      {visible.length ? <div className="space-y-4">{visible.map((item) => <EnquiryCard key={item.id} item={item} assignees={assignees} saving={update.isPending} onSave={async (data) => { await update.mutateAsync({data}); }} />)}</div> : <div className="rounded-2xl border border-line bg-surface p-8 text-sm text-muted">No enquiries in this view.</div>}
      {update.isError ? <p role="alert" className="text-sm text-accent">Could not save the enquiry update: {update.error instanceof Error ? update.error.message : "Unknown error"}</p> : null}
      <p className="text-xs text-muted">Access: verified Admin / Super Admin. Current operator: {actor.internalRole?.replaceAll("_"," ")}.</p>
    </div>
  );
}

function EnquiryCard({item,assignees,saving,onSave}:{item:any;assignees:Array<{user_id:string;display_name:string;email:string;internal_role:string}>;saving:boolean;onSave:(data:{id:string;status:"NEW"|"IN_REVIEW"|"QUALIFIED"|"CLOSED";assignedTo:string|null;adminNotes:string})=>Promise<void>}) {
  const [status,setStatus] = useState(item.status as "NEW"|"IN_REVIEW"|"QUALIFIED"|"CLOSED");
  const [assignedTo,setAssignedTo] = useState(item.assigned_to ?? "");
  const [notes,setNotes] = useState(item.admin_notes ?? "");
  const [editing,setEditing] = useState(false);
  return (
    <article className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="font-semibold">{item.contact_name}</h3>
          <a href={`mailto:${item.email}`} className="break-all text-sm text-accent underline">{item.email}</a>
          <p className="mt-1 text-xs text-muted">{item.company_name || "No organisation"} · {item.country}{item.phone ? " · "+item.phone : ""}</p>
        </div>
        <div className="text-left sm:text-right"><span className="rounded-full border border-line px-3 py-1 text-xs">{status.replaceAll("_"," ")}</span><p className="mt-2 text-xs text-muted">{new Date(item.created_at).toLocaleString("en-IN")}</p></div>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <p className="text-xs text-muted">Enquiry: <strong className="text-fg">{String(item.enquiry_type).replaceAll("_"," ")}</strong></p>
        {item.product_code ? (
          <p className="text-xs text-muted">Product: <strong className="text-fg">{revenueProductByCode(String(item.product_code))?.name ?? String(item.product_code)}</strong> <span className="font-mono text-[10px] text-muted">({String(item.product_code)})</span></p>
        ) : null}
        <p className="text-xs text-muted">Account: <strong className="text-fg">{String(item.category).replaceAll("_"," ")}</strong></p>
      </div>
      <p className="mt-3 whitespace-pre-wrap rounded-xl bg-white p-4 text-sm leading-6">{item.message}</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="text-xs font-semibold text-muted">Status
          <select disabled={!editing} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">
            <option value="NEW">New</option><option value="IN_REVIEW">In review</option><option value="QUALIFIED">Qualified</option><option value="CLOSED">Closed</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-muted">Assign to
          <select disabled={!editing} value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">
            <option value="">Unassigned</option>{assignees.map((user) => <option key={user.user_id} value={user.user_id}>{user.display_name} · {user.internal_role}</option>)}
          </select>
        </label>
      </div>
      <label className="mt-3 block text-xs font-semibold text-muted">Internal notes
        <textarea disabled={!editing} rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-2 w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm text-fg" placeholder="Internal follow-up notes; not visible to the submitter." />
      </label>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">{item.source}</p>
        <SaveEditActions size="sm" editing={editing} saving={saving} saveLabel="Save changes" onEdit={() => setEditing(true)} onSave={() => void onSave({id:item.id,status,assignedTo:assignedTo || null,adminNotes:notes}).then(() => setEditing(false)).catch(() => {})} />
      </div>
    </article>
  );
}
