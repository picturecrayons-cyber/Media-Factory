import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import {
  archiveDraftTitle,
  listTitleArchiveRecords,
  restoreArchivedDraftTitle,
} from "@/lib/bridge/title-deletion";

export const Route = createFileRoute("/title-archive")({ component: TitleArchiveDesk });

function TitleArchiveDesk() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Title Archive & Restore">
          <TitleArchiveBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function TitleArchiveBody() {
  const qc = useQueryClient();
  const [confirmations, setConfirmations] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const records = useQuery({
    queryKey: ["title-archive-records"],
    queryFn: () => listTitleArchiveRecords(),
  });
  const archive = useMutation({
    mutationFn: (data: { id: string; confirmation: string; reason: string }) =>
      archiveDraftTitle({ data }),
    onSuccess: () => {
      toast.success("Draft title archived. Its legal and rights history was retained.");
      void qc.invalidateQueries({ queryKey: ["title-archive-records"] });
      void qc.invalidateQueries({ queryKey: ["bridge-titles"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Archive failed"),
  });
  const restore = useMutation({
    mutationFn: (data: { id: string; confirmation: string; reason: string }) =>
      restoreArchivedDraftTitle({ data }),
    onSuccess: () => {
      toast.success("Draft title restored");
      void qc.invalidateQueries({ queryKey: ["title-archive-records"] });
      void qc.invalidateQueries({ queryKey: ["bridge-titles"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Restore failed"),
  });
  const titles = records.data?.titles ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-lg font-semibold">Reversible draft cleanup</h2>
        <p className="mt-1 text-sm text-muted">
          Only unmerged DRAFT titles without stored media or active rights/legal decisions can be archived.
          Pending Legal Cases, DRAFT rights grants and submission-intake records remain linked and unchanged.
          Permanent deletion is disabled.
        </p>
      </section>
      {records.isError ? (
        <p role="alert" className="text-sm text-accent">Archive records could not be loaded.</p>
      ) : null}
      {records.isPending ? <p className="text-sm text-muted">Loading draft titles…</p> : null}
      {titles.map((title) => {
        const archived = Boolean(title.archived_at);
        const confirmation = confirmations[title.id] ?? "";
        const reason = reasons[title.id] ?? "";
        const busy = archive.isPending || restore.isPending;
        return (
          <article key={title.id} className="rounded-2xl border border-line bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">{title.name} {title.year ? `(${title.year})` : ""}</h3>
                <p className="mt-1 text-xs text-muted">{title.id}</p>
                <p className="text-xs text-muted">{title.owner_name || title.owner_user_id} · {title.owner_email || "No email"}</p>
              </div>
              <span className="rounded-full border border-line px-3 py-1 text-xs">
                {archived ? "Archived draft" : "Active draft"}
              </span>
            </div>
            {archived ? (
              <p className="text-xs text-muted">
                Archived {new Date(title.archived_at!).toLocaleString()} · {title.archive_reason}
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Type the exact title name to confirm
                <input
                  value={confirmation}
                  onChange={(event) => setConfirmations((current) => ({ ...current, [title.id]: event.target.value }))}
                  className="mt-1.5 h-10 w-full rounded-lg border border-line bg-elevated px-3"
                  autoComplete="off"
                />
              </label>
              <label className="text-sm">
                {archived ? "Restoration reason" : "Archive reason"}
                <input
                  value={reason}
                  onChange={(event) => setReasons((current) => ({ ...current, [title.id]: event.target.value }))}
                  className="mt-1.5 h-10 w-full rounded-lg border border-line bg-elevated px-3"
                  minLength={3}
                  maxLength={2000}
                />
              </label>
            </div>
            {archived ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy || confirmation.trim() !== title.name || reason.trim().length < 3}
                onClick={() => restore.mutate({ id: title.id, confirmation, reason })}
              >
                Restore draft
              </Button>
            ) : (
              <Button
                type="button"
                variant="destructive"
                disabled={busy || confirmation.trim() !== title.name || reason.trim().length < 3}
                onClick={() => archive.mutate({ id: title.id, confirmation, reason })}
              >
                Archive draft
              </Button>
            )}
          </article>
        );
      })}
      {!records.isPending && titles.length === 0 ? (
        <p className="text-sm text-muted">No DRAFT titles are available for archive review.</p>
      ) : null}
    </div>
  );
}
