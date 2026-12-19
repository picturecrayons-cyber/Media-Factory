import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listBridgeAgreementDrafts,
  prepareBridgeAgreementDraft,
  requestBridgeAgreementChanges,
  sendBridgeAgreementDraft,
  signBridgeAgreementDraft,
} from "@/lib/bridge/agreement-drafts";
import { defaultTermsForTitle } from "@/lib/bridge/agreement-template";
import type { BridgeActor } from "@/lib/bridge/session";
import type { BridgeTitle } from "@/lib/bridge/types";

// Agreement draft + owner signature desk (Business stage).
// Super Admin: Prepare agreement draft (terms form) -> review text ->
// Send to owner (blocked while [CONFIRM] items remain).
// Owner: read agreement -> Accept & sign (typed name + confirmation) or
// Request changes. Signing auto-creates the draft rights grant; legal
// approval remains a separate Super Admin action.
export function AgreementDesk({ title, actor }: { title: BridgeTitle; actor: BridgeActor }) {
  const qc = useQueryClient();
  const isSuperAdmin = actor.internalRole === "super_admin";
  const isOwner = !actor.internalRole;
  const defaults = defaultTermsForTitle(title.name, title.language);
  const [ownerName, setOwnerName] = useState(defaults.ownerName);
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [confirmations, setConfirmations] = useState(defaults.confirmations.join("\n"));
  const [typedName, setTypedName] = useState("");
  const [signConfirm, setSignConfirm] = useState(false);
  const [changeNote, setChangeNote] = useState("");
  const [chainNote, setChainNote] = useState("");
  const [error, setError] = useState("");
  const [showText, setShowText] = useState<string | null>(null);

  const drafts = useQuery({
    queryKey: ["agreement-drafts", title.id],
    queryFn: () => listBridgeAgreementDrafts({ data: { titleId: title.id } }),
    enabled: isSuperAdmin || isOwner,
  });
  const action = useMutation({
    mutationFn: async (run: () => Promise<unknown>) => run(),
    onSuccess: async () => {
      setError("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["agreement-drafts", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-workflow", title.id] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Action failed"),
  });
  const btn = (label: string, run: () => Promise<unknown>, disabled = false) => (
    <button
      type="button"
      className="rounded-lg border border-line px-4 py-2 text-sm disabled:opacity-50"
      disabled={action.isPending || disabled}
      onClick={() => action.mutate(run)}
    >
      {label}
    </button>
  );
  const field = (label: string, value: string, set: (v: string) => void, type = "text") => (
    <label className="grid gap-1 text-sm">
      {label}
      <input
        type={type}
        value={value}
        onChange={(e) => set(e.target.value)}
        className="rounded-lg border border-line bg-elevated p-2"
      />
    </label>
  );

  const latest = drafts.data?.drafts?.[0];
  useEffect(() => { setTypedName(""); setSignConfirm(false); setChangeNote(""); }, [latest?.id]);
  if (!isSuperAdmin && !isOwner) return null;

  return (
    <section className="space-y-3 rounded-xl border border-line p-4" aria-labelledby="agreement-desk">
      <div>
        <h3 id="agreement-desk" className="font-semibold">Loop licence agreement</h3>
        <p className="text-xs text-muted">
          {isSuperAdmin
            ? "Prepare the agreement draft, resolve every [CONFIRM] item, then send it to the owner for signature. Signing auto-creates the draft rights grant; your legal approval remains separate."
            : "When Bridge sends the Loop licence agreement, read it here and Accept & sign, or request changes."}
        </p>
      </div>
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      {drafts.isError ? <p role="alert" className="text-sm text-red-600">Agreement load failed. Refresh cheyyuka.</p> : null}

      {isSuperAdmin ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {field("Rights owner legal name", ownerName, setOwnerName)}
            {field("Window start", windowStart, setWindowStart, "date")}
            {field("Window end", windowEnd, setWindowEnd, "date")}
            {field("Chain-of-title note (document / basis)", chainNote, setChainNote)}
          </div>
          <label className="grid gap-1 text-sm">
            Unresolved [CONFIRM] items (one per line — clear a line only when confirmed)
            <textarea
              value={confirmations}
              onChange={(e) => setConfirmations(e.target.value)}
              rows={4}
              className="rounded-lg border border-line bg-elevated p-2"
            />
          </label>
          <p className="text-xs text-muted">
            Terms: WORLDWIDE, non-exclusive, {title.language || "original language"}, TVOD ₹99/48h,
            split 80% rights holder / 20% Loop.
          </p>
          {btn("Prepare agreement draft", () =>
            prepareBridgeAgreementDraft({
              data: {
                titleId: title.id,
                ownerName: ownerName.trim(),
                windowStart: windowStart || null,
                windowEnd: windowEnd || null,
                chainOfTitleNote: chainNote.trim() || undefined,
                confirmations: confirmations.split("\n").map((s) => s.trim()).filter(Boolean),
              },
            }),
          )}
        </div>
      ) : null}

      {latest ? (
        <article className="space-y-2 rounded-lg bg-elevated p-3">
          <p className="text-sm font-medium">
            Agreement status: {latest.status}
            {latest.signed_name ? ` · Signed by ${latest.signed_name}` : ""}
          </p>
          {latest.unresolved.length ? (
            <p className="text-xs text-amber-600">
              To confirm: {latest.unresolved.join("; ")}
            </p>
          ) : null}
          {latest.change_note ? (
            <p className="text-xs">Owner requested changes: {latest.change_note}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {btn(showText === latest.id ? "Hide agreement" : "Read agreement", async () =>
              setShowText(showText === latest.id ? null : latest.id),
            )}
            {btn("Download agreement (.md)", async () => {
              const url = URL.createObjectURL(
                new Blob([latest.agreement_text], { type: "text/markdown;charset=utf-8" }),
              );
              const link = document.createElement("a");
              link.href = url;
              link.download = `loop-tvod-agreement-${title.id}.md`;
              link.click();
              URL.revokeObjectURL(url);
            })}
            {isSuperAdmin && (latest.status === "DRAFT" || latest.status === "CHANGES_REQUESTED")
              ? btn(
                  "Send to owner for signature",
                  () => sendBridgeAgreementDraft({ data: { draftId: latest.id } }),
                  latest.unresolved.length > 0,
                )
              : null}
          </div>
          {showText === latest.id ? (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-line p-3 text-xs">
              {latest.agreement_text}
            </pre>
          ) : null}

          {latest.status === "SENT" ? (
            <div className="space-y-3 border-t border-line pt-3">
              {field("Type your full legal name to sign", typedName, setTypedName)}
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={signConfirm}
                  onChange={(e) => setSignConfirm(e.target.checked)}
                  className="mt-1"
                />
                <span>
                  I have read this agreement, I am authorised to bind the rights owner, and I agree
                  to its terms including the chain-of-title warranty.
                </span>
              </label>
              {btn(
                "Accept & sign agreement",
                () =>
                  signBridgeAgreementDraft({
                    data: { draftId: latest.id, typedName: typedName.trim(), signConfirmation: true },
                  }),
                typedName.trim().length < 2 || !signConfirm,
              )}
              <label className="grid gap-1 text-sm">
                Or request changes
                <textarea
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                  rows={3}
                  className="rounded-lg border border-line bg-surface p-2"
                />
              </label>
              {btn(
                "Request changes",
                () =>
                  requestBridgeAgreementChanges({
                    data: { draftId: latest.id, note: changeNote.trim() },
                  }),
                changeNote.trim().length < 8,
              )}
            </div>
          ) : null}
        </article>
      ) : (
        <p className="text-sm text-muted">
          {isSuperAdmin ? "No agreement draft yet." : "No agreement sent yet — waiting on Bridge."}
        </p>
      )}
    </section>
  );
}
