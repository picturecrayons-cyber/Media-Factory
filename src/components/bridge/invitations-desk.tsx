import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  createLoopViewerInvite,
  createRoleInvite,
  decideChannelAccess,
  listAccountIntelligence,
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

function EvidenceValue({ label, value }: { label: string; value: string }) {
  return <p className="text-xs text-muted"><span className="font-semibold text-foreground">{label}:</span> {value}</p>;
}

function AccountIntelligencePanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["bridge-account-intelligence"], queryFn: () => listAccountIntelligence(), retry: 1 });
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (q.isPending) return <section className="rounded-2xl border border-line bg-surface p-4"><h4 className="font-semibold">Account Intelligence</h4><p className="mt-2 text-sm text-muted">Loading account evidence…</p></section>;
  if (q.isError || !q.data?.available) return <section className="rounded-2xl border border-line bg-surface p-4"><h4 className="font-semibold">Account Intelligence</h4><p role="alert" className="mt-2 text-sm text-muted">Account evidence is unavailable. No account is treated as verified.</p></section>;

  const accountRows = q.data.accounts ?? [];
  const accounts = accountRows.filter((a) =>
    (filter === "all" || a.accountType === filter)
    && [a.displayName, a.email, a.organizationName].some((v) => String(v ?? "").toLowerCase().includes(search.toLowerCase()))
  );

  async function decide(account: (typeof accountRows)[number], decision: "approved" | "rejected") {
    if (account.accountType !== "buyer" && account.accountType !== "investor") return;
    const note = window.prompt("Add a reason for this access decision (required for audit):");
    if (!note?.trim()) return;
    const key = account.userId + ":" + account.accountType;
    setBusyKey(key); setMessage(null);
    try {
      await decideChannelAccess({ data: { userId: account.userId, channel: account.accountType, decision, note: note.trim() } });
      setMessage((account.displayName || account.email) + ": " + decision + " recorded. Title mapping remains separate.");
      await qc.invalidateQueries({ queryKey: ["bridge-account-intelligence"] });
      await qc.invalidateQueries({ queryKey: ["invite-mapping-desk"] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Decision could not be recorded.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section aria-label="Account Intelligence" className="rounded-2xl border border-line bg-surface p-4">
      <header>
        <h4 className="font-display text-lg font-semibold">Account Intelligence</h4>
        <p className="mt-1 text-sm text-muted">Evidence-based review for Creator, Studio, Buyer and Investor accounts. Unknown information stays unverified.</p>
      </header>
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_2fr]">
        <select aria-label="Filter account type" value={filter} onChange={(e) => setFilter(e.target.value)} className={inputCls}>
          <option value="all">All four account types</option>
          <option value="creator">Creators</option>
          <option value="studio">Studios</option>
          <option value="buyer">Buyers</option>
          <option value="investor">Investors</option>
        </select>
        <input aria-label="Search accounts" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email or organisation" className={inputCls} />
      </div>
      {message ? <p role="status" className="mt-3 text-sm text-accent">{message}</p> : null}
      <p className="mt-3 text-xs text-muted">{accounts.length} account(s) shown · Email, organization and membership evidence are separate checks.</p>
      <ul className="mt-3 space-y-3">
        {accounts.map((a) => {
          const label = a.accountType === "creator" ? "Creator" : a.accountType === "studio" ? "Studio" : a.accountType === "buyer" ? "Buyer" : "Investor";
          const orgVerification = a.organizationVerificationStatus === "verified" ? "Verified"
            : a.organizationVerificationStatus === "pending" ? "Pending review"
            : a.organizationVerificationStatus === "rejected" ? "Rejected — correction needed"
            : a.organizationVerificationStatus === "not_submitted" ? "Not submitted"
            : "Not available / not verified";
          const access = a.accessStatus ?? "No request recorded";
          const key = a.userId + ":" + a.accountType;
          return (
            <li key={a.userId} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{a.displayName || "Name not available"}</strong>
                <span className={chipCls}>{label}</span>
                <span className={chipCls}>{a.emailVerified ? "Email verified" : "Email not verified"}</span>
                {a.pendingInvitations === null ? <span className={chipCls}>Invitation history unavailable</span> : a.pendingInvitations > 0 ? <span className={chipCls}>{a.pendingInvitations} pending invite(s)</span> : null}
              </div>
              <p className="mt-1 text-sm text-muted">{a.email}</p>
              <div className="mt-2 grid gap-1 sm:grid-cols-2">
                <EvidenceValue label="Profile" value={a.profileComplete ? "Basic profile present" : "Incomplete / missing"} />
                <EvidenceValue label="Organisation" value={a.organizationName || "Not available"} />
                <EvidenceValue label="Organisation ID" value={a.organizationId || "Not mapped"} />
                <EvidenceValue label="Organisation record" value={a.organizationStatus || "Not available"} />
                <EvidenceValue label="Organisation verification" value={orgVerification} />
                <EvidenceValue label="Membership" value={a.membershipStatus ? a.membershipStatus + " (" + (a.membershipRole || "role not recorded") + ")" : "Not recorded"} />
                {a.accountType === "buyer" || a.accountType === "investor" ? (
                  <>
                    <EvidenceValue label="Private-channel access" value={access} />
                    <EvidenceValue label="Direct title mappings" value={a.directTitleMappings === null ? "Not available" : String(a.directTitleMappings)} />
                  </>
                ) : (
                  <>
                    <EvidenceValue label="Finished-film submissions" value={a.finishedFilmSubmissions === null ? "Not available" : String(a.finishedFilmSubmissions)} />
                    <EvidenceValue label="Story / Concept submissions" value={a.storyConceptSubmissions === null ? "Not available" : String(a.storyConceptSubmissions)} />
                  </>
                )}
                <EvidenceValue label="Verified organisation documents" value={a.verifiedDocumentCount === null ? "Not available" : String(a.verifiedDocumentCount)} />
                <EvidenceValue label="Documents awaiting review" value={a.pendingDocumentCount === null ? "Not available" : String(a.pendingDocumentCount)} />
              </div>
              <p className="mt-2 text-sm"><span className="font-semibold">Next action:</span> {a.nextAction}</p>
              {a.accountType === "buyer" || a.accountType === "investor" ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busyKey !== null || a.accessStatus !== "pending"} className="min-h-10 rounded-full border border-line px-4 text-sm font-semibold disabled:opacity-40" onClick={() => void decide(a, "approved")}>Approve channel access</button>
                  <button type="button" disabled={busyKey !== null || a.accessStatus !== "pending"} className="min-h-10 rounded-full border border-line px-4 text-sm font-semibold disabled:opacity-40" onClick={() => void decide(a, "rejected")}>Reject request</button>
                  {busyKey === key ? <span className="self-center text-xs text-muted">Saving…</span> : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!accounts.length ? <p className="mt-3 text-sm text-muted">No matching accounts found.</p> : null}
      <p className="mt-3 text-xs text-muted">Buyer / Investor channel approval does not map titles or grant rights, QC, publication, playback or download. Creator ownership and Studio membership are never inferred from an account name.</p>
    </section>
  );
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
      <AccountIntelligencePanel />
      <header>
        <h3 className="font-display text-xl font-semibold">Invitations &amp; Mapping</h3>
        <p className="text-sm text-muted">
          Invitations are emailed and audited. Existing accounts require review; channel approval and title mapping are separate Super Admin decisions.
        </p>
        {message ? <p role="status" className="mt-2 break-all text-sm text-accent">{message}</p> : null}
      </header>

      {/* Invite a person */}
      <div id="buyer-invite-form" className="rounded-2xl border border-line bg-surface p-4">
        <h4 className="font-semibold">Invite a person</h4>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Invite role">
          {INVITE_ROLES.map((r) => (
            <button key={r} type="button" aria-pressed={role === r} onClick={() => setRole(r)}
              className={`${chipCls} min-h-11 px-4 ${role === r ? "border-accent text-accent" : "text-muted"}`}>
              {inviteRoleLabel(r)}
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <input aria-label="Invitee email" type="email" placeholder="email@example.com" value={email}
            onChange={(e) => setEmail(e.target.value)} className={inputCls} />
          <input aria-label="Invitee name" placeholder="Name (optional)" value={name}
            onChange={(e) => setName(e.target.value)} className={inputCls} />
        </div>
        {(role === "buyer" || role === "investor" || role === "cinema_owner") && inviteTitles.length ? (
          <fieldset className="mt-3">
            <legend className="text-xs font-semibold uppercase tracking-wider text-muted">
              Title suggestions for separate review (optional)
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
        <Button className="mt-4 min-h-11 rounded-full px-6 font-semibold" disabled={busy || !email.trim()}
          onClick={() => run(async () => {
            const r = await createRoleInvite({ data: { email: email.trim(), displayName: name.trim() || undefined, role, titleIds: inviteTitleIds } });
            setEmail(""); setName(""); setInviteTitleIds([]);
            return r.emailSent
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
                {inv.titleIds.length ? <span className="text-muted">{inv.titleIds.length} title suggestion(s) — not mapped</span> : null}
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
