import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listBridgeOwnerSubmissions } from "@/lib/bridge/user-management";
import { SuperAdminOwnerSubmissionQueue } from "@/components/bridge/super-admin-owner-submission-queue";
import { OwnershipLegalReviewQueue } from "@/components/bridge/creator-ownership-legal-submission";

export const Route = createFileRoute("/admin/submissions")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: OwnerSubmissions,
});

function OwnerSubmissions() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => <BridgeShell actor={actor} title="Owner Submissions"><OwnerSubmissionsBody /></BridgeShell>}
    </RequireBridge>
  );
}

function MalayalakkaraAuditSnapshot() {
  return (
    <section aria-labelledby="malayalakkara-audit-title" className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Production audit snapshot · Read only</p>
          <h2 id="malayalakkara-audit-title" className="mt-1 font-display text-2xl font-semibold">Malayalakkara Residency</h2>
          <p className="mt-1 break-all font-mono text-xs text-muted">Title ID: 858f0ec5a11bc9acd2e9c20266541a3a</p>
        </div>
        <span className="rounded-full border border-red-500/40 px-3 py-1 text-xs font-semibold text-red-600">Ownership transfer BLOCKED</span>
      </div>
      <p className="text-sm text-muted">
        Imported summary of the read-only Production database audit. This panel is a snapshot, not a live Production query;
        it cannot change ownership, approve evidence, create a rights grant or publish to Loop.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line p-4">
          <p className="text-xs text-muted">Current canonical owner</p>
          <p className="mt-1 break-all text-sm font-semibold">picturecrayons@gmail.com</p>
          <p className="mt-2 text-xs text-muted">Must not be overwritten without legally sufficient, independently approved evidence.</p>
        </div>
        <div className="rounded-xl border border-line p-4">
          <p className="text-xs text-muted">Claimant Creator profile</p>
          <p className="mt-1 text-sm font-semibold">K. M. Mathew Kuttampuzha</p>
          <p className="mt-1 break-all text-xs text-muted">newdarsancreations@gmail.com · Verified profile shown in supplied screenshot</p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead><tr className="border-b border-line text-xs text-muted"><th className="py-2 pr-3 font-medium">Ownership / legal item</th><th className="py-2 font-medium">Production audit result</th></tr></thead>
          <tbody className="divide-y divide-line">
            <tr><td className="py-2 pr-3">Ownership submission</td><td className="py-2 font-semibold">DRAFT</td></tr>
            <tr><td className="py-2 pr-3">Ownership evidence</td><td className="py-2 font-semibold text-red-600">PENDING_VERIFICATION</td></tr>
            <tr><td className="py-2 pr-3">Rights grant</td><td className="py-2">No grant found</td></tr>
            <tr><td className="py-2 pr-3">Legal case</td><td className="py-2">ACTION_REQUIRED</td></tr>
            <tr><td className="py-2 pr-3">Legal classification</td><td className="py-2">THIRD_PARTY_RIGHTS_EVIDENCE_REQUIRED</td></tr>
            <tr><td className="py-2 pr-3">Title-linked Creator documents</td><td className="py-2">None found</td></tr>
          </tbody>
        </table>
      </div>
      <div className="rounded-xl border border-line p-4">
        <h3 className="text-sm font-semibold">New Darsan Creations mandate claim</h3>
        <p className="mt-1 text-sm text-muted">
          The legal case records a declaration claiming a 25-year exclusive mandate. The underlying signed agreement and original
          Letter of Authority (LOA) were not attached and remain unverified. A distribution mandate does not by itself establish copyright ownership.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">Required evidence</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            <li>Signed ownership assignment or legally sufficient chain of title</li>
            <li>Original signed LOA and distribution agreement, if represented by New Darsan Creations</li>
            <li>Proof of signatory authority</li>
            <li>Territory, rights, exclusivity, term, reserved rights and prior assignments</li>
            <li>Evidence references reviewed by an independent Legal Reviewer</li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Separate rights-holder register</h3>
          <ul className="mt-2 space-y-1 text-sm text-muted">
            <li>Copyright owner: <strong className="text-fg">NOT VERIFIED</strong></li>
            <li>Current rights holder: <strong className="text-fg">NOT VERIFIED</strong></li>
            <li>Producer / banner: <strong className="text-fg">REQUIRES EVIDENCE</strong></li>
            <li>Authorized distributor: <strong className="text-fg">MANDATE UNVERIFIED</strong></li>
          </ul>
        </div>
      </div>
      <div className="rounded-xl border border-red-500/30 p-4">
        <p className="text-sm font-semibold">Release decision: BLOCKED</p>
        <p className="mt-1 text-sm text-muted">
          No ownership transfer, rights grant or Loop publication is authorized by this audit snapshot. Intake acceptance,
          Legal review, QC, licensing and publication remain separate gates.
        </p>
      </div>
    </section>
  );
}


function MalayalakkaraLegalNotifications() {
  const storageKey = "bridge:malayalakkara:legal-rights-notifications";
  const [enabled, setEnabled] = useState(true);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored !== null) setEnabled(stored === "enabled");
    } catch {
      setSaved(false);
    }
  }, []);

  function submitPreference(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      window.localStorage.setItem(storageKey, enabled ? "enabled" : "disabled");
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }

  return (
    <section aria-labelledby="malayalakkara-notifications-title" className="rounded-2xl border border-line bg-surface p-5">
      <h2 id="malayalakkara-notifications-title" className="font-display text-xl font-semibold">Legal &amp; Rights Notifications</h2>
      <p className="mt-1 text-sm text-muted">Choose whether this browser should be marked for updates about Malayalakkara Residency.</p>
      <form className="mt-4 space-y-3" onSubmit={submitPreference}>
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input
            aria-describedby="malayalakkara-notifications-help"
            checked={enabled}
            className="mt-1 size-4 accent-current"
            onChange={(event) => {
              setEnabled(event.target.checked);
              setSaved(false);
            }}
            type="checkbox"
          />
          <span>Notify me about new and updated Legal &amp; Rights documents and status changes.</span>
        </label>
        <p id="malayalakkara-notifications-help" className="text-xs text-muted">
          This saves your preference in this browser only. Automatic email / push delivery when a legal record changes is not connected yet.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white" type="submit">Submit</button>
          {saved ? <p role="status" className="text-sm text-muted">Preference saved on this browser.</p> : null}
        </div>
      </form>
    </section>
  );
}

function OwnerSubmissionsBody() {
  const query = useQuery({
    queryKey: ["bridge-super-admin-owner-submissions"],
    queryFn: () => listBridgeOwnerSubmissions({ data: { limit: 100 } }),
    retry: false,
  });
  const submissions = query.data?.submissions ?? [];
  return (
    <div className="space-y-4">
      <MalayalakkaraAuditSnapshot />
      <MalayalakkaraLegalNotifications />
      <SuperAdminOwnerSubmissionQueue />
      <OwnershipLegalReviewQueue canDecide canIntake />
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Immutable owner submission register</h2>
        <p className="mt-1 text-sm text-muted">Read-only register of all submitted package versions. Intake and Legal review decisions are captured above and do not advance QC, rights grants or Loop publication.</p>
        <p className="mt-3 text-sm font-semibold">{query.isPending ? "Loading…" : `${submissions.length} submission packages`}</p>
      </section>
      {query.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Submission inventory unavailable: {query.error.message}</p> : null}
      {!query.isPending && !query.isError && submissions.length === 0 ? <p className="rounded-lg border border-line p-4 text-sm text-muted">No owner submission packages have been submitted to the Testing queue.</p> : null}
      <div className="space-y-3">
        {submissions.map((item) => (
          <article key={item.id} className="rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">{item.titleName}</h3>
                <p className="mt-1 text-xs text-muted">{item.ownerName || item.ownerEmail || item.ownerUserId}</p>
                {item.organizationName ? <p className="text-xs text-muted">{item.organizationName}</p> : null}
              </div>
              <span className="rounded-full border border-line px-3 py-1 text-xs">{item.status.replaceAll("_", " ")}</span>
            </div>
            <div className="mt-3 grid gap-2 border-t border-line pt-3 text-xs text-muted sm:grid-cols-3">
              <p>Package version: <strong className="text-fg">{item.packageVersion}</strong></p>
              <p>Recorded events: <strong className="text-fg">{item.eventCount}</strong></p>
              <p>Latest event: <strong className="text-fg">{item.latestAction || "—"}</strong></p>
            </div>
            <p className="mt-2 break-all font-mono text-[10px] text-muted">Submission {item.id} · Title {item.titleId}</p>
            <p className="mt-1 text-xs text-muted">Updated {new Date(item.updatedAt).toLocaleString()}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
