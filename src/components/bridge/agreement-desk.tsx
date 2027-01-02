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
import { getTitleGateSummary } from "@/lib/bridge/loop-publication";
import { getOwnTitleLicenses } from "@/lib/bridge/title-licensing";
import { getOwnerAgreementNextStep } from "@/lib/bridge/owner-notification-reconciliation";
import { NextMovementBanner, StatusBadge, hierarchy, type NextTurn } from "./ia-clarity";
import { OwnerReminderModule } from "./owner-reminder";
import { usePersistedTicks } from "./persisted-tick";
import { tickKey } from "@/lib/bridge/tick-persist";
import type { BridgeActor } from "@/lib/bridge/session";
import type { BridgeTitle } from "@/lib/bridge/types";

// Agreement desk, kept to one clear path (Abijith, 2026-12-19: "kurachu
// confusing aanu"):
//   Super Admin: 1 check details -> 2 tick confirmations -> 3 ONE primary
//   "Send to owner" (prepares + sends digitally; no download needed).
//   Owner: read -> ONE primary "Accept & sign"; changes are collapsed.
// Confirmations are plain checkboxes: ticking one is the Super Admin
// stating that item is genuinely confirmed. Ticks persist per user + title
// (2026-12-19) so returning does not mean ticking everything again; the
// server still refuses to send while any [CONFIRM] placeholder remains.

const PLAIN_CONFIRM: Array<[RegExp, string]> = [
  [/owner legal name and signing authority/i, "Owner name below is correct, and that person can sign for the owner"],
  [/executed-agreement basis|manoramaMAX/i, "Old agreement / MoU position is clear — nothing in it blocks this licence"],
  [/licence window start and end dates/i, "Licence dates below are the agreed dates"],
  [/split 80:20 is the agreed split/i, "Split is agreed: 80% owner / 20% Loop"],
  [/chain of title formalised/i, "Chain-of-title document is formalised and ready"],
  [/signing authority for/i, "The signer can sign for the owner company"],
  [/telugu-language scope/i, "The Telugu version is the version being licensed"],
  [/split: 80:20 or 79:21/i, "Split is agreed — this agreement uses 80% owner / 20% Loop"],
  [/window: .* or one year/i, "Licence dates below are the agreed window"],
  [/aha\/arha licence does not block/i, "The Aha/Arha licence does not block Loop"],
];

function plainConfirm(item: string) {
  return PLAIN_CONFIRM.find(([pattern]) => pattern.test(item))?.[1] ?? item;
}

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Not sent yet",
  SENT: "Sent to owner — waiting for signature",
  CHANGES_REQUESTED: "Owner asked for changes",
  SIGNED: "Signed by owner",
  SUPERSEDED: "Replaced by a newer agreement",
};

export function AgreementDesk({ title, actor, prefillOwnerName, prefillOwnerOptions, prefillChainNote }: {
  title: BridgeTitle; actor: BridgeActor;
  prefillOwnerName?: string; prefillOwnerOptions?: string[]; prefillChainNote?: string;
}) {
  const qc = useQueryClient();
  const isSuperAdmin = actor.internalRole === "super_admin";
  const isOwner = !actor.internalRole;
  const defaults = defaultTermsForTitle(title.name, title.language);
  const confirmItems = [...new Set(defaults.confirmations)];
  // Prefilled from records — Super Admin selects, never types (2026-12-19).
  const ownerOptions = [...new Set([...(prefillOwnerOptions ?? []), prefillOwnerName ?? "",
    defaults.ownerName.includes("[CONFIRM") ? "" : defaults.ownerName].map((v) => v.trim()).filter(Boolean))];
  const [ownerName, setOwnerName] = useState(ownerOptions[0] ?? "");
  const chainOptions = [...new Set([
    prefillChainNote?.trim() ?? "",
    defaults.chainOfTitleNote?.trim() ?? "",
    "Verified chain-of-title document on file in Bridge",
    "Censor certificate on file in Bridge",
    "Owner declaration on file in Bridge",
  ].filter(Boolean))];
  const [chainNote, setChainNote] = useState(chainOptions[0] ?? "");
  const [termYears, setTermYears] = useState(3);
  const localIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = new Date();
  const windowStart = localIso(today);
  const endDate = new Date(today); endDate.setFullYear(endDate.getFullYear() + termYears);
  const windowEnd = localIso(endDate);
  const [confirmed, setConfirmed] = usePersistedTicks(
    tickKey(actor.userId, title.id, "agreement-confirmations"),
    confirmItems,
  );
  const [typedName, setTypedName] = useState("");
  const [signConfirm, setSignConfirm] = useState(false);
  const [changeNote, setChangeNote] = useState("");
  const [error, setError] = useState("");
  const [showText, setShowText] = useState<string | null>(null);

  const drafts = useQuery({
    queryKey: ["agreement-drafts", title.id],
    queryFn: () => listBridgeAgreementDrafts({ data: { titleId: title.id } }),
    enabled: isSuperAdmin || isOwner,
  });
  const gatesQ = useQuery({
    queryKey: ["title-gate-summary", title.id, actor.userId],
    queryFn: () => getTitleGateSummary({ data: { titleId: title.id } }),
    enabled: isSuperAdmin || isOwner,
  });
  const ownerLicensesQ = useQuery({
    queryKey: ["bridge-owner-licenses", title.id, actor.userId],
    queryFn: () => getOwnTitleLicenses({ data: { titleId: title.id } }),
    enabled: isOwner,
    staleTime: 30_000,
    retry: 2,
    refetchOnWindowFocus: true,
  });
  const ownerLicense = ownerLicensesQ.data?.licenses[0];
  const ownerAgreementStep = ownerLicense
    ? getOwnerAgreementNextStep(ownerLicense.status, ownerLicense.chain_of_title_owner_action_required)
    : null;
  const action = useMutation({
    mutationFn: async (run: () => Promise<unknown>) => run(),
    onSuccess: async () => {
      setError("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["agreement-drafts", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-workflow", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-gate-summary", title.id] }),
        qc.invalidateQueries({ queryKey: ["bridge-owner-licenses", title.id, actor.userId] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Action failed"),
  });

  const latest = drafts.data?.drafts?.[0];
  useEffect(() => { setTypedName(""); setSignConfirm(false); setChangeNote(""); }, [latest?.id]);
  if (!isSuperAdmin && !isOwner) return null;

  const alreadySent = latest?.status === "SENT" || latest?.status === "SIGNED";
  const missing: string[] = [];
  if (ownerName.length < 2) missing.push("assign owner first");
  if (!chainNote.trim()) missing.push("chain-of-title note");
  const unticked = confirmItems.filter((item) => !confirmed.includes(item));
  if (unticked.length) missing.push(`tick ${unticked.length} confirmation${unticked.length > 1 ? "s" : ""}`);
  const canSend = missing.length === 0;

  const sendToOwner = () =>
    action.mutate(async () => {
      const prepared = await prepareBridgeAgreementDraft({
        data: {
          titleId: title.id,
          ownerName,
          windowStart,
          windowEnd,
          chainOfTitleNote: chainNote.trim(),
          confirmations: [],
        },
      });
      await sendBridgeAgreementDraft({ data: { draftId: prepared.draftId } });
    });

  const field = (label: string, value: string, set: (v: string) => void, type = "text") => (
    <label className="grid gap-1 text-sm">
      {label}
      <input
        type={type}
        value={value}
        onChange={(e) => set(e.target.value)}
        className="min-h-11 rounded-lg border border-line bg-elevated p-2 text-base"
      />
    </label>
  );
  const secondary = (label: string, run: () => Promise<unknown>, disabled = false) => (
    <button
      type="button"
      className={hierarchy.secondary}
      disabled={action.isPending || disabled}
      onClick={() => action.mutate(run)}
    >
      {label}
    </button>
  );

  return (
    <section className="space-y-4" aria-labelledby="agreement-desk">
      <div>
        <h3 id="agreement-desk" className="font-semibold">Loop licence agreement</h3>
        {!alreadySent ? (
          <p className="text-sm text-muted">
            {isSuperAdmin
              ? "Digital aanu — download venda. Details check cheyyuka, confirmations tick cheyyuka, pinne Send to owner. Owner dashboard-il sign cheyyum."
              : "Bridge ayacha agreement vaayichu Accept & sign cheyyuka. Download venda."}
          </p>
        ) : null}
        {latest ? (
          <p className="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusBadge status={latest.status} label={STATUS_LABEL[latest.status] ?? latest.status} />
          </p>
        ) : null}
      </div>
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      {drafts.isError ? <p role="alert" className="text-sm text-red-600">Agreement load failed. Refresh cheyyuka.</p> : null}

      {latest ? (() => {
        const viewerIsOwner = isOwner || actor.userId === title.ownerUserId;
        const movement: { turn: NextTurn; action: string; detail: string } =
          latest.status === "SENT"
            ? viewerIsOwner
              ? { turn: "you", action: "Accept & sign the agreement", detail: "Read it below, type your legal name, tick, and sign. Nothing else is needed." }
              : { turn: "owner", action: "Owner signs the agreement", detail: "Sent to owner — waiting for signature. Next step: intimate the owner below (one click mail + notification + WhatsApp). You will be notified when signed." }
            : latest.status === "SIGNED"
              ? gatesQ.data?.published
                ? { turn: "done", action: "Live on Loop 🎉", detail: "Agreement signed and film published. Nothing to do." }
                : isOwner && ownerLicensesQ.isPending
                ? { turn: "bridge", action: "Checking required documents", detail: "Checking the signed agreement and chain-of-title status before showing the next step." }
                : isOwner && ownerLicensesQ.isError
                  ? { turn: "bridge", action: "Agreement signed · document status unavailable", detail: "Your signed agreement is recorded. Bridge could not verify the chain-of-title document status right now. Publication and rights approval remain pending; retry the status check." }
                  : isOwner && ownerLicense?.status === "OWNER_ACCEPTED" && ownerAgreementStep?.ownerActionRequired
                    ? { turn: "you", action: "Provide the chain-of-title document", detail: ownerAgreementStep.message }
                    : gatesQ.data?.legalApproved && gatesQ.data?.validGrant
                      ? isSuperAdmin
                        ? { turn: "super_admin", action: "Publish to Loop", detail: "Legal approval done. Finish any remaining gates in Distribution, then publish." }
                        : { turn: "bridge", action: "Bridge is publishing your film", detail: "Legal approval done. Nothing to do — Bridge will notify you when live." }
                      : isSuperAdmin
                        ? { turn: "super_admin", action: "Legal approve, then publish", detail: `Signed by ${latest.signed_name ?? "owner"}. Check the documents, legal-approve below, then Publish to Loop.` }
                        : { turn: "bridge", action: "Bridge legal approval", detail: ownerAgreementStep?.message ?? `Signed by ${latest.signed_name ?? "owner"}. Bridge Legal review is pending.` }
              : latest.status === "CHANGES_REQUESTED"
                ? viewerIsOwner
                  ? { turn: "bridge", action: "Bridge is fixing the agreement", detail: "Your change request is with Bridge. Nothing to do — we will notify you." }
                  : { turn: "super_admin", action: "Fix the agreement and resend", detail: latest.change_note ? `Owner note: ${latest.change_note}` : "Owner asked for changes." }
                : isOwner
                  ? { turn: "bridge", action: "Bridge will send the agreement", detail: STATUS_LABEL[latest.status] ?? latest.status }
                  : { turn: "super_admin", action: "Send the agreement to owner", detail: STATUS_LABEL[latest.status] ?? latest.status };
        return (
          <>
            <NextMovementBanner {...movement} />
            {latest.status === "SENT" && isSuperAdmin && !viewerIsOwner ? (
              <OwnerReminderModule titleId={title.id} ownerName={prefillOwnerName} />
            ) : null}
          </>
        );
      })() : null}

      {isSuperAdmin && !alreadySent ? (
        <div className="space-y-4">
          <div className="space-y-3">
            <p className={hierarchy.label}>1 · Check details</p>
            <div className="space-y-2">
              <p className="text-sm font-medium">Owner legal name select cheyyuka <span className="font-normal text-muted">(records-il ninnu, type cheyyanda)</span></p>
              {ownerOptions.length ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Owner legal name">
                  {ownerOptions.map((option) => (
                    <button key={option} type="button" aria-pressed={ownerName === option}
                      onClick={() => setOwnerName(option)}
                      className={`${hierarchy.secondary} ${ownerName === option ? "border-accent font-bold ring-2 ring-accent" : ""}`}>
                      {option}
                    </button>
                  ))}
                </div>
              ) : <p className="text-sm text-amber-600">Not assigned yet — assign owner first</p>}
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Licence term select cheyyuka</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Licence term">
                {[1, 3, 5].map((years) => (
                  <button key={years} type="button" aria-pressed={termYears === years}
                    onClick={() => setTermYears(years)}
                    className={`${hierarchy.secondary} ${termYears === years ? "border-accent font-bold ring-2 ring-accent" : ""}`}>
                    {years} year{years > 1 ? "s" : ""}
                  </button>
                ))}
              </div>
              <p className="text-sm text-muted">{windowStart} → {windowEnd} (today muthal)</p>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Chain-of-title basis select cheyyuka</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Chain-of-title basis">
                {chainOptions.map((option) => (
                  <button key={option} type="button" aria-pressed={chainNote === option}
                    onClick={() => setChainNote(option)}
                    className={`${hierarchy.secondary} ${chainNote === option ? "border-accent font-bold ring-2 ring-accent" : ""}`}>
                    {option}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-muted">
              Terms fixed: WORLDWIDE · non-exclusive · {title.language || "original language"} ·
              TVOD ₹99/48h · 80% owner / 20% Loop.
            </p>
          </div>

          <div className="space-y-2">
            <p className={hierarchy.label}>2 · Tick only what is truly confirmed</p>
            {confirmItems.map((item) => (
              <label key={item} className="flex min-h-11 items-start gap-3 rounded-lg border border-line p-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-5 w-5 shrink-0"
                  checked={confirmed.includes(item)}
                  onChange={(e) =>
                    setConfirmed((current) =>
                      e.target.checked ? [...current, item] : current.filter((c) => c !== item),
                    )
                  }
                />
                <span>{plainConfirm(item)}</span>
              </label>
            ))}
          </div>

          <div className="space-y-2">
            <p className={hierarchy.label}>3 · Send</p>
            <button
              type="button"
              className={`${hierarchy.primary} w-full sm:w-auto`}
              disabled={action.isPending || !canSend}
              onClick={sendToOwner}
            >
              {action.isPending ? "Sending…" : "Send to owner"}
            </button>
            {!canSend ? (
              <p className="text-sm text-amber-600">Still needed: {missing.join(" · ")}</p>
            ) : (
              <p className="text-sm text-muted">
                Owner-ku notification pokum. Sign cheythaal ningalkku notification varum.
              </p>
            )}
          </div>
        </div>
      ) : null}

      {latest ? (
        <div className="space-y-3">
          {alreadySent && !(isOwner && latest.status === "SENT") ? (
            <details className="group">
              <summary className="cursor-pointer list-none text-xs font-medium text-muted underline-offset-4 hover:text-fg hover:underline [&::-webkit-details-marker]:hidden">
                {latest.status === "SIGNED" ? "✓ Completed: agreement signed" : "⏳ Waiting: agreement with owner"} — <span className="group-open:hidden">show copy</span><span className="hidden group-open:inline">hide</span>
              </summary>
              <div className="mt-2 flex flex-wrap gap-2">
                {secondary(showText === latest.id ? "Hide agreement" : "Read agreement", async () =>
                  setShowText(showText === latest.id ? null : latest.id),
                )}
                {secondary("Download copy", async () => {
                  const url = URL.createObjectURL(
                    new Blob([latest.agreement_text], { type: "text/markdown;charset=utf-8" }),
                  );
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = `loop-tvod-agreement-${title.id}.md`;
                  link.click();
                  URL.revokeObjectURL(url);
                })}
              </div>
              {showText === latest.id ? (
                <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-line p-3 text-xs">
                  {latest.agreement_text}
                </pre>
              ) : null}
            </details>
          ) : (
          <>
          <div className="flex flex-wrap gap-2">
            {secondary(showText === latest.id ? "Hide agreement" : "Read agreement", async () =>
              setShowText(showText === latest.id ? null : latest.id),
            )}
            {secondary("Download copy", async () => {
              const url = URL.createObjectURL(
                new Blob([latest.agreement_text], { type: "text/markdown;charset=utf-8" }),
              );
              const link = document.createElement("a");
              link.href = url;
              link.download = `loop-tvod-agreement-${title.id}.md`;
              link.click();
              URL.revokeObjectURL(url);
            })}
          </div>
          {showText === latest.id ? (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-line p-3 text-xs">
              {latest.agreement_text}
            </pre>
          ) : null}
          </>
          )}

          {isOwner && latest.status === "SENT" ? (
            <div className="space-y-3 border-t border-line pt-3">
              {field("Type your full legal name to sign", typedName, setTypedName)}
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={signConfirm}
                  onChange={(e) => setSignConfirm(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0"
                />
                <span>
                  I have read this agreement, I am authorised to bind the rights owner, and I agree
                  to its terms including the chain-of-title warranty.
                </span>
              </label>
              <button
                type="button"
                className={`${hierarchy.primary} w-full sm:w-auto`}
                disabled={action.isPending || typedName.trim().length < 2 || !signConfirm}
                onClick={() =>
                  action.mutate(() =>
                    signBridgeAgreementDraft({
                      data: { draftId: latest.id, typedName: typedName.trim(), signConfirmation: true },
                    }),
                  )
                }
              >
                Accept &amp; sign
              </button>
              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">
                  Something wrong? Request changes
                </summary>
                <div className="mt-3 space-y-3">
                  <label className="grid gap-1 text-sm">
                    What should change?
                    <textarea
                      value={changeNote}
                      onChange={(e) => setChangeNote(e.target.value)}
                      rows={3}
                      className="rounded-lg border border-line bg-surface p-2 text-base"
                    />
                  </label>
                  {secondary(
                    "Send change request",
                    () =>
                      requestBridgeAgreementChanges({
                        data: { draftId: latest.id, note: changeNote.trim() },
                      }),
                    changeNote.trim().length < 8,
                  )}
                </div>
              </details>
            </div>
          ) : null}
        </div>
      ) : !isSuperAdmin ? (
        <p className="text-sm text-muted">No agreement sent yet — waiting on Bridge. We will notify you.</p>
      ) : null}
    </section>
  );
}
