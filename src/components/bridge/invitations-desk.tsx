import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  createLoopViewerInvite,
  createRoleInvite,
  listInviteMappingDesk,
  listMyMappedTitles,
  mapTitleToAudience,
  resendLoopViewerInvite,
  resendRoleInvite,
  revokeLoopViewerInvite,
  revokeRoleInvite,
  unmapTitleAudience,
} from "@/lib/bridge/invite-mapping";
import { INVITE_ROLES, inviteRoleLabel, titleOptionLabel, type InviteRole } from "@/lib/bridge/invite-mapping-logic";
import { isObviousTestTitle } from "@/lib/bridge/test-title";
import { StatusBadge } from "./ia-clarity";
import type { BridgeActor } from "@/lib/bridge/session";

/**
 * Super Admin one-click desk (Abijith, 2026-12-19): invite people,
 * map titles to buyers/investors, invite Loop viewers. One click and
 * the backend sends email + notification, applies access and audits.
 */

const chipCls = "rounded-full border border-line px-2.5 py-1 text-xs font-semibold";
const inputCls = "h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5 text-sm";

function StatusChip({ status }: { status: string }) {
  return <StatusBadge status={status} />;
}

export function InvitationsDesk() {
  const qc = useQueryClient();
  const deskQ = useQuery({ queryKey: ["invite-mapping-desk"], queryFn: () => listInviteMappingDesk(), retry: 1 });
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Invite form
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<InviteRole>("buyer");
  const [inviteTitleIds, setInviteTitleIds] = useState<string[]>([]);
  const [confirmExistingAccess, setConfirmExistingAccess] = useState(false);

  // Mapping form
  const [mapTitleId, setMapTitleId] = useState("");
  const [mapChannel, setMapChannel] = useState<"buyer" | "investor">("buyer");
  const [mapScope, setMapScope] = useState<"account" | "all_approved">("account");
  const [mapUserIds, setMapUserIds] = useState<string[]>([]);

  // Loop viewer form
  const [viewerEmail, setViewerEmail] = useState("");
  const [viewerName, setViewerName] = useState("");
  const [viewerTitleId, setViewerTitleId] = useState("");
  const [viewerAccess, setViewerAccess] = useState<"rent" | "comp_preview">("rent");
  const [compHours, setCompHours] = useState(48);

  const desk = deskQ.data;
  const refresh = () => qc.invalidateQueries({ queryKey: ["invite-mapping-desk"] });

  async function run(fn: () => Promise<string>) {
    setBusy(true); setMessage(null);
    try { setMessage(await fn()); await refresh(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Something failed"); }
    finally { setBusy(false); }
  }

  if (deskQ.isPending) return <p className="text-sm text-muted">Loading invitations desk…</p>;
  if (deskQ.isError) return <p role="alert" className="text-sm text-accent">Invitations desk unavailable.</p>;
  if (!desk?.available) {
    return (
      <section aria-label="Invitations and mapping" className="rounded-2xl border border-line bg-surface p-4">
        <h3 className="font-display text-lg font-semibold">Invitations &amp; Mapping</h3>
        <p className="mt-1 text-sm text-muted">
          Coming soon — the invitations migration has not been applied yet. No invite or mapping is assumed.
        </p>
      </section>
    );
  }

  const targetAccountType = role === "creator" ? "independent_creator" : role;
  const existingAccount = email.trim()
    ? desk.accounts.find((a) => a.email.toLowerCase() === email.trim().toLowerCase())
    : undefined;
  const existingRoleMatches = Boolean(existingAccount && existingAccount.accountType === targetAccountType);
  const requiresVerifiedOrganization = ["studio", "buyer", "investor"].includes(role);
  const existingOrganizationVerified = existingAccount?.organizationVerification === "verified";
  const canConfirmExistingAccess = Boolean(existingRoleMatches && existingAccount?.emailVerified
    && (!requiresVerifiedOrganization || existingOrganizationVerified));
  const channelAccounts = desk.accounts.filter((a) => a.accountType === mapChannel && a.approved);
  // External selectors only ever offer eligible titles: buyer/investor
  // mapping needs licensing-ready + VALID rights + legal + QC; Loop
  // invites need an active authorised publication. Draft/test/archived
  // titles are never selectable (backend enforces the same).
  const mappableTitles = desk.titles.filter((t) => t.eligible);
  const loopTitles = desk.titles.filter((t) => t.loopEligible);
  const ownerTitles = desk.titles.filter((t) => !t.archived && !isObviousTestTitle(t.name));
  const inviteTitles = role === "cinema_owner" ? ownerTitles : mappableTitles;
  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  return (
    <section aria-label="Invitations and mapping" className="space-y-6">
      <header>
        <h3 className="font-display text-xl font-semibold">Invitations &amp; Account Intelligence</h3>
        <p className="text-sm text-muted">
          Review Creator, Studio, Buyer and Investor accounts before sending invitations or approving access.
        </p>
        {message ? <p role="status" className="mt-2 break-all text-sm text-accent">{message}</p> : null}
      </header>

      {/* Account intelligence */}
      <section id="account-intelligence" aria-label="Account intelligence" className="rounded-2xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">Account Intelligence</h4>
          <span className="text-xs text-muted">{desk.accounts.length} account(s) reviewed</span>
        </div>
        <p className="mt-1 text-xs text-muted">
          Signals are read-only. Email verification is not business verification; organisation documents and access approval remain separate decisions.
        </p>
        {desk.accounts.length ? (
          <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {desk.accounts.map((a) => (
              <article key={a.userId} className="rounded-xl border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{a.displayName || a.email}</strong>
                  <span className={chipCls}>{a.accountType === "independent_creator" ? "Creator" : a.accountType === "studio" ? "Studio" : a.accountType === "buyer" ? "Buyer" : "Investor"}</span>
                </div>
                <p className="mt-1 break-all text-xs text-muted">{a.email}</p>
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <span>Email: <strong>{a.emailVerified ? "Verified" : "Unverified"}</strong></span>
                  <span>Org ID: <strong>{a.organizationId ? "Linked" : "Missing"}</strong></span>
                  <span className="col-span-2">Organisation: <strong>{a.organizationName || "Not provided"}</strong></span>
                  <span className="col-span-2">Document verification: <strong>{String(a.organizationVerification).replaceAll("_", " ")}</strong></span>
                  <span>Access: <strong>{String(a.accessStatus).replaceAll("_", " ")}</strong></span>
                  <span>Invitations: <strong>{a.invitationCount}</strong></span>
                  <span>Pending: <strong>{a.pendingInvitationCount}</strong></span>
                  <span>Title mappings: <strong>{a.mappedTitleCount}</strong></span>
                  <span>Documents needing attention: <strong>{a.documentAttentionCount}</strong></span>
                </div>
              </article>
            ))}
          </div>
        ) : <p className="mt-3 text-sm text-muted">No Creator, Studio, Buyer or Investor profiles found.</p>}
      </section>

      {/* Invite a person */}
      <div id="buyer-invite-form" className="rounded-2xl border border-line bg-surface p-4">
        <h4 className="font-semibold">Invite a person</h4>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Invite role">
          {INVITE_ROLES.map((r) => (
            <button key={r} type="button" aria-pressed={role === r} onClick={() => { setRole(r); setConfirmExistingAccess(false); }}
              className={`${chipCls} min-h-11 px-4 ${role === r ? "border-accent text-accent" : "text-muted"}`}>
              {inviteRoleLabel(r)}
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <input aria-label="Invitee email" type="email" placeholder="email@example.com" value={email}
            onChange={(e) => { setEmail(e.target.value); setConfirmExistingAccess(false); }} className={inputCls} />
          <input aria-label="Invitee name" placeholder="Name (optional)" value={name}
            onChange={(e) => setName(e.target.value)} className={inputCls} />
        </div>
        {existingAccount ? (
          <div className="mt-3 rounded-xl border border-line p-3 text-sm">
            <strong>Existing Bridge account detected</strong>
            <p className="mt-1 text-xs text-muted">
              {existingAccount.displayName || existingAccount.email} · {existingAccount.accountType}
              {" · "}Email {existingAccount.emailVerified ? "verified" : "not verified"}
              {" · "}Organisation {existingAccount.organizationVerification}
            </p>
            {!existingRoleMatches ? (
              <p className="mt-2 text-xs text-accent">The existing account type does not match this invitation. No automatic role change is allowed.</p>
            ) : !canConfirmExistingAccess ? (
              <p className="mt-2 text-xs text-accent">
                {existingAccount.emailVerified ? "Complete organisation verification before granting this access." : "Verify the account email before granting access."}
                {" "}No approval or title mapping will be performed.
              </p>
            ) : (
              <label className="mt-3 flex items-start gap-2 text-xs">
                <input type="checkbox" checked={confirmExistingAccess}
                  onChange={(e) => setConfirmExistingAccess(e.target.checked)} />
                <span>I reviewed this account and explicitly approve applying the selected {inviteRoleLabel(role)} access.</span>
              </label>
            )}
          </div>
        ) : null}
        {(role === "buyer" || role === "investor" || role === "cinema_owner") && inviteTitles.length ? (
          <fieldset className="mt-3">
            <legend className="text-xs font-semibold uppercase tracking-wider text-muted">
              Map titles to this person (optional)
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {inviteTitles.map((t) => (
                <button key={t.id} type="button" aria-pressed={inviteTitleIds.includes(t.id)}
                  onClick={() => toggle(inviteTitleIds, setInviteTitleIds, t.id)}
                  className={`${chipCls} min-h-11 px-3 ${inviteTitleIds.includes(t.id) ? "border-accent text-accent" : "text-muted"}`}>
                  {titleOptionLabel(t)}
                </button>
              ))}
            </div>
          </fieldset>
        ) : null}
        <Button className="mt-4 min-h-11 rounded-full px-6 font-semibold"
          disabled={busy || !email.trim() || Boolean(existingAccount && (!existingRoleMatches || !canConfirmExistingAccess || !confirmExistingAccess))}
          onClick={() => run(async () => {
            const r = await createRoleInvite({ data: {
              email: email.trim(), displayName: name.trim() || undefined, role, titleIds: inviteTitleIds,
              confirmExistingAccess: Boolean(existingAccount && confirmExistingAccess),
            } });
            setEmail(""); setName(""); setInviteTitleIds([]); setConfirmExistingAccess(false);
            return r.appliedToExisting
              ? `Done — existing account updated and notified${r.emailSent ? ", email sent" : `, email failed (${r.emailError})`}.`
              : r.emailSent
                ? `Invite sent to ${email} as ${inviteRoleLabel(role)}.`
                : `Invite created but email failed (${r.emailError}). Copyable link: ${r.inviteUrl}`;
          })}>
          Send {inviteRoleLabel(role)} invite
        </Button>

        {desk.invites.length ? (
          <ul className="mt-4 space-y-2">
            {desk.invites.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3 text-sm">
                <span className="font-semibold">{inv.displayName || inv.email}</span>
                <span className="text-muted">{inv.email}</span>
                <span className={chipCls}>{inviteRoleLabel(inv.role)}</span>
                <StatusChip status={inv.status} />
                {inv.titleIds.length ? <span className="text-muted">{inv.titleIds.length} title(s) mapped</span> : null}
                {inv.emailError ? <span className="text-accent">email failed</span> : null}
                {inv.status === "pending" || inv.status === "expired" ? (
                  <>
                    <button type="button" disabled={busy} className="min-h-11 font-semibold text-accent hover:underline"
                      onClick={() => run(async () => {
                        const r = await resendRoleInvite({ data: { id: inv.id } });
                        return r.emailSent ? `Invite resent to ${inv.email}.` : `Email failed (${r.emailError}). Copyable link: ${r.inviteUrl}`;
                      })}>Resend</button>
                    <button type="button" disabled={busy} className="min-h-11 font-semibold text-muted hover:underline"
                      onClick={() => { if (window.confirm(`Revoke invite for ${inv.email}?`)) void run(async () => { await revokeRoleInvite({ data: { id: inv.id } }); return "Invite revoked."; }); }}>
                      Revoke</button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-muted">No invitations yet.</p>}
      </div>

      {/* Map a title */}
      <div className="rounded-2xl border border-line bg-surface p-4">
        <h4 className="font-semibold">Map a title to Buyers / Investors</h4>
        <p className="mt-1 text-xs text-muted">Only licensing-ready titles with VALID rights, legal approval and QC passed can be mapped. Mapping gives enquiry visibility only — never playback or download.</p>
        {!mappableTitles.length ? <p className="mt-2 text-sm text-muted">No title is eligible for buyer/investor mapping yet — complete rights, legal and QC first.</p> : null}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <select aria-label="Title to map" value={mapTitleId} onChange={(e) => setMapTitleId(e.target.value)} className={inputCls}>
            <option value="">Select title…</option>
            {mappableTitles.map((t) => <option key={t.id} value={t.id}>{titleOptionLabel(t)}</option>)}
          </select>
          <div className="flex gap-2" role="group" aria-label="Channel">
            {(["buyer", "investor"] as const).map((c) => (
              <button key={c} type="button" aria-pressed={mapChannel === c}
                onClick={() => { setMapChannel(c); setMapUserIds([]); }}
                className={`${chipCls} min-h-11 flex-1 px-4 ${mapChannel === c ? "border-accent text-accent" : "text-muted"}`}>
                {c === "buyer" ? "Buyers" : "Investors"}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Audience">
          <button type="button" aria-pressed={mapScope === "account"} onClick={() => setMapScope("account")}
            className={`${chipCls} min-h-11 px-4 ${mapScope === "account" ? "border-accent text-accent" : "text-muted"}`}>
            Selected accounts</button>
          <button type="button" aria-pressed={mapScope === "all_approved"} onClick={() => setMapScope("all_approved")}
            className={`${chipCls} min-h-11 px-4 ${mapScope === "all_approved" ? "border-accent text-accent" : "text-muted"}`}>
            All approved {mapChannel}s</button>
        </div>
        {mapScope === "account" ? (
          channelAccounts.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {channelAccounts.map((a) => (
                <button key={a.userId} type="button" aria-pressed={mapUserIds.includes(a.userId)}
                  onClick={() => toggle(mapUserIds, setMapUserIds, a.userId)}
                  className={`${chipCls} min-h-11 px-3 ${mapUserIds.includes(a.userId) ? "border-accent text-accent" : "text-muted"}`}>
                  {a.displayName || a.email}{a.organizationName ? ` · ${a.organizationName}` : ""}
                </button>
              ))}
            </div>
          ) : <p className="mt-3 text-sm text-muted">No approved {mapChannel} accounts yet — invite and approve one above first.</p>
        ) : null}
        <Button className="mt-4 min-h-11 rounded-full px-6 font-semibold"
          disabled={busy || !mapTitleId || (mapScope === "account" && !mapUserIds.length)}
          onClick={() => {
            const title = mappableTitles.find((t) => t.id === mapTitleId);
            if (!window.confirm(`Map "${title?.name}" to ${mapScope === "all_approved" ? `all approved ${mapChannel}s` : `${mapUserIds.length} ${mapChannel} account(s)`}? They will be notified and emailed.`)) return;
            void run(async () => {
              const r = await mapTitleToAudience({ data: { titleId: mapTitleId, channel: mapChannel, scope: mapScope, userIds: mapUserIds } });
              setMapUserIds([]);
              return `Mapped. ${r.notified} account(s) notified + emailed automatically.`;
            });
          }}>
          Map to {mapChannel === "buyer" ? "Buyers" : "Investors"}
        </Button>

        {desk.maps.length ? (
          <ul className="mt-4 space-y-2">
            {desk.maps.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3 text-sm">
                <span className="font-semibold">{m.titleName}</span>
                <span className={chipCls}>{m.channel === "buyer" ? "Buyers" : m.channel === "investor" ? "Investors" : "Owner"}</span>
                <span className="text-muted">
                  {m.scope === "all_approved" ? `All approved ${m.channel}s` : (m.userName || m.userEmail || m.userId)}
                </span>
                <StatusChip status="active" />
                <button type="button" disabled={busy} className="min-h-11 font-semibold text-muted hover:underline"
                  onClick={() => { if (window.confirm(`Unmap "${m.titleName}" from this audience?`)) void run(async () => { await unmapTitleAudience({ data: { mapId: m.id } }); return "Unmapped."; }); }}>
                  Unmap</button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-muted">No title mappings yet.</p>}
      </div>

      {/* Loop viewer invites */}
      <div className="rounded-2xl border border-line bg-surface p-4">
        <h4 className="font-semibold">Invite viewers to Crayons Loop</h4>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <input aria-label="Viewer email" type="email" placeholder="viewer@example.com" value={viewerEmail}
            onChange={(e) => setViewerEmail(e.target.value)} className={inputCls} />
          <input aria-label="Viewer name" placeholder="Name (optional)" value={viewerName}
            onChange={(e) => setViewerName(e.target.value)} className={inputCls} />
          <select aria-label="Loop title (optional)" value={viewerTitleId} onChange={(e) => setViewerTitleId(e.target.value)} className={inputCls}>
            <option value="">Loop home (no specific film)</option>
            {loopTitles.map((t) => <option key={t.id} value={t.id}>{titleOptionLabel(t)}</option>)}
          </select>
          <div className="flex items-center gap-2">
            <button type="button" aria-pressed={viewerAccess === "rent"} onClick={() => setViewerAccess("rent")}
              className={`${chipCls} min-h-11 px-4 ${viewerAccess === "rent" ? "border-accent text-accent" : "text-muted"}`}>Rent</button>
            <button type="button" aria-pressed={viewerAccess === "comp_preview"} onClick={() => setViewerAccess("comp_preview")}
              className={`${chipCls} min-h-11 px-4 ${viewerAccess === "comp_preview" ? "border-accent text-accent" : "text-muted"}`}>Comp preview</button>
            {viewerAccess === "comp_preview" ? (
              <input aria-label="Comp preview hours" type="number" min={1} max={168} value={compHours}
                onChange={(e) => setCompHours(Number(e.target.value))} className={`${inputCls} w-24`} />
            ) : null}
          </div>
        </div>
        {viewerAccess === "comp_preview" ? (
          <p className="mt-2 text-xs text-muted">Comp preview is your explicit Super Admin decision and is audit-recorded. It never bypasses payment by default.</p>
        ) : null}
        <Button className="mt-4 min-h-11 rounded-full px-6 font-semibold" disabled={busy || !viewerEmail.trim()}
          onClick={() => run(async () => {
            const r = await createLoopViewerInvite({ data: {
              email: viewerEmail.trim(), displayName: viewerName.trim() || undefined,
              titleId: viewerTitleId || undefined, accessKind: viewerAccess,
              compHours: viewerAccess === "comp_preview" ? compHours : undefined,
            } });
            setViewerEmail(""); setViewerName("");
            return r.emailSent ? "Loop invitation emailed." : `Invite created but email failed (${r.emailError}). Copyable link: ${r.inviteUrl}`;
          })}>
          Send Loop invitation
        </Button>

        {desk.viewerInvites.length ? (
          <ul className="mt-4 space-y-2">
            {desk.viewerInvites.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3 text-sm">
                <span className="font-semibold">{v.displayName || v.email}</span>
                <span className="text-muted">{v.email}</span>
                {v.titleName ? <span className={chipCls}>{v.titleName}</span> : null}
                <span className={chipCls}>{v.accessKind === "comp_preview" ? `Comp ${v.compHours}h` : "Rent"}</span>
                <StatusChip status={v.status} />
                {v.status !== "revoked" ? (
                  <>
                    <button type="button" disabled={busy} className="min-h-11 font-semibold text-accent hover:underline"
                      onClick={() => run(async () => {
                        const r = await resendLoopViewerInvite({ data: { id: v.id } });
                        return r.emailSent ? `Loop invite resent to ${v.email}.` : `Email failed (${r.emailError}). Copyable link: ${r.inviteUrl}`;
                      })}>Resend</button>
                    <button type="button" disabled={busy} className="min-h-11 font-semibold text-muted hover:underline"
                      onClick={() => { if (window.confirm(`Revoke Loop invite for ${v.email}?`)) void run(async () => { await revokeLoopViewerInvite({ data: { id: v.id } }); return "Loop invite revoked."; }); }}>
                      Revoke</button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-muted">No Loop viewer invitations yet.</p>}
      </div>
    </section>
  );
}

/** Private titles mapped to the signed-in buyer/investor/owner. */
export function MappedTitlesForMe({ heading, actor }: { heading: string; actor: BridgeActor }) {
  const q = useQuery({ queryKey: ["my-mapped-titles", actor.userId], queryFn: () => listMyMappedTitles(), retry: 1 });
  if (q.isPending || q.isError || !q.data?.available || !q.data.titles.length) return null;
  return (
    <section aria-label={heading} className="mt-6 space-y-3">
      <h2 className="font-display text-xl font-semibold">{heading}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {q.data.titles.map((t) => (
          <article key={t.id} className="rounded-2xl border border-line bg-surface p-4">
            <h3 className="font-semibold">{t.name}</h3>
            <p className="mt-1 text-xs text-muted">
              {[t.language, t.year, t.runtimeMinutes ? `${t.runtimeMinutes} min` : null].filter(Boolean).join(" · ")}
            </p>
            {t.synopsis ? <p className="mt-2 line-clamp-3 text-sm text-muted">{t.synopsis}</p> : null}
            <p className="mt-3"><span className={chipCls}>{t.badge}</span></p>
          </article>
        ))}
      </div>
    </section>
  );
}
