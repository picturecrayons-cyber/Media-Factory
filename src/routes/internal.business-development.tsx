import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listBusinessEnquiries, reviewBusinessEnquiry } from "@/lib/bridge/business-enquiries";

export const Route = createFileRoute("/internal/business-development")({ component: BusinessDevelopment });

function BusinessDevelopment() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Business Development">
          <p className="mb-6 text-xs text-muted">Super Admin-only enquiry review queue</p>
          <Queue />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function Queue() {
  const queryClient = useQueryClient();
  const enquiriesQ = useQuery({ queryKey: ["bridge-business-enquiries"], queryFn: () => listBusinessEnquiries() });
  const review = useMutation({
    mutationFn: reviewBusinessEnquiry,
    onSuccess: async () => {
      toast.success("Enquiry updated");
      await queryClient.invalidateQueries({ queryKey: ["bridge-business-enquiries"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Update failed"),
  });

  if (enquiriesQ.isLoading) return <p className="text-sm text-muted">Loading enquiries…</p>;
  if (enquiriesQ.isError) return <p role="alert" className="text-sm text-red-700">The Super Admin enquiry queue could not be loaded.</p>;
  const enquiries = enquiriesQ.data?.enquiries ?? [];

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-semibold text-fg">Business Enquiries</h2>
          <p className="text-xs text-muted">New submissions are not approvals, contracts or account activations.</p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">{enquiries.length} records</span>
      </div>
      {enquiries.length ? enquiries.map((item: any) => (
        <EnquiryCard key={item.id} item={item} busy={review.isPending} onSave={(status, adminNotes) =>
          review.mutate({ data: { enquiryId: item.id, status, adminNotes } })
        } />
      )) : (
        <div className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-muted">
          No business enquiries have been submitted.
        </div>
      )}
      <Link to="/internal" className="inline-flex text-sm font-semibold text-accent underline">← Operations Desk</Link>
    </section>
  );
}

function EnquiryCard({ item, busy, onSave }: {
  item: any;
  busy: boolean;
  onSave: (status: "IN_REVIEW" | "QUALIFIED" | "CLOSED", adminNotes: string) => void;
}) {
  const [status, setStatus] = useState<"IN_REVIEW" | "QUALIFIED" | "CLOSED">(
    item.status === "NEW" ? "IN_REVIEW" : item.status
  );
  const [notes, setNotes] = useState(item.admin_notes ?? "");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(status, notes);
  }
  return (
    <article className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">{item.category.replaceAll("_", " ")}</p>
          <h3 className="mt-1 text-lg font-semibold text-fg">{item.contact_name}</h3>
          <p className="text-sm text-muted">{item.company_name || "Individual"} · {item.country}</p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs">{item.status}</span>
      </div>
      <div className="mt-4 grid gap-1 text-sm">
        <a className="text-accent underline" href={`mailto:${item.email}`}>{item.email}</a>
        {item.phone ? <p className="text-muted">{item.phone}</p> : null}
        <p className="mt-2 whitespace-pre-wrap leading-6 text-fg">{item.message}</p>
        <p className="mt-2 text-xs text-muted">Received {new Date(item.created_at).toLocaleString()}</p>
      </div>
      <form onSubmit={submit} className="mt-5 grid gap-3 border-t border-line pt-4">
        <label className="grid gap-1 text-xs font-medium text-muted">Status
          <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)} className="rounded-lg border border-line bg-elevated px-3 py-2 text-sm text-fg">
            <option value="IN_REVIEW">In Review</option>
            <option value="QUALIFIED">Qualified</option>
            <option value="CLOSED">Closed</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted">Internal notes
          <textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={4000} rows={3} className="rounded-lg border border-line bg-elevated px-3 py-2 text-sm text-fg" />
        </label>
        <button type="submit" disabled={busy} className="justify-self-start rounded-full bg-accent px-5 py-2 text-sm font-semibold text-[#041018] disabled:opacity-50">
          Save review
        </button>
      </form>
    </article>
  );
}
