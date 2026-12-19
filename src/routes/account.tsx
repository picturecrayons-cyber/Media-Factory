import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { requestEmailVerification } from "@/lib/bridge/profiles";

export const Route = createFileRoute("/account")({ component: Account });

function Account() {
  return (
    <RequireBridge>
      {(actor) => {
        const isInternal = Boolean(actor.internalRole);
        const accountLabel = actor.accountType.replaceAll("_", " ");
        const roleLabel = actor.internalRole?.replaceAll("_", " ");
        return (
          <BridgeShell actor={actor} title="Account">
            <div className="mx-auto max-w-4xl space-y-6">
              <header className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Account settings</p>
                <h1 className="mt-2 text-2xl font-semibold text-fg">Your Bridge account</h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
                  Review your sign-in identity, workspace membership and account verification. Workspace access is controlled by your assigned role and organisation membership.
                </p>
              </header>

              <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7" aria-labelledby="profile-heading">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 id="profile-heading" className="text-base font-semibold text-fg">Profile and workspace</h2>
                    <p className="mt-1 text-sm text-muted">Current account details supplied by your authenticated session.</p>
                  </div>
                  <span className={actor.emailVerified
                    ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800"
                    : "rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800"}>
                    {actor.emailVerified ? "Email verified" : "Verification required"}
                  </span>
                </div>
                <dl className="mt-5 divide-y divide-line border-y border-line">
                  <AccountRow label="Email address" value={actor.email || "Not available"} />
                  <AccountRow label="Account type" value={accountLabel} />
                  <AccountRow label="Organisation" value={actor.organizationName || "No organisation linked"} />
                  {isInternal ? <AccountRow label="Internal role" value={roleLabel || "Internal"} /> : null}
                </dl>
                {!actor.emailVerified ? (
                  <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50/60 p-4">
                    <p className="text-sm font-medium text-fg">Verify your email address</p>
                    <p className="mt-1 text-xs leading-5 text-muted">Email verification may be required before you can use protected workspace actions.</p>
                    <div className="mt-3"><ResendVerify /></div>
                  </div>
                ) : null}
              </section>

              {isInternal ? (
                <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7" aria-labelledby="internal-heading">
                  <h2 id="internal-heading" className="text-base font-semibold text-fg">Internal workspace access</h2>
                  <p className="mt-1 text-sm text-muted">Administrative tools are shown only when permitted by your assigned role.</p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    {actor.internalRole === "admin" || actor.internalRole === "super_admin" ? (
                      <Link to="/admin"><Button>Open Admin workspace</Button></Link>
                    ) : null}
                    {actor.internalRole === "super_admin" ? (
                      <Link to="/cms"><Button variant="outline">Open Content Management</Button></Link>
                    ) : null}
                  </div>
                </section>
              ) : null}

              <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7" aria-labelledby="help-heading">
                <h2 id="help-heading" className="text-base font-semibold text-fg">Help, privacy and legal information</h2>
                <p className="mt-1 text-sm text-muted">Read how the service works and how account and workspace information is handled.</p>
                <div className="mt-4 flex flex-wrap gap-x-5 gap-y-3 text-sm font-medium">
                  <Link to="/privacy" className="text-accent underline underline-offset-4">Privacy Policy</Link>
                  <Link to="/terms" className="text-accent underline underline-offset-4">Terms &amp; Conditions</Link>
                  <Link to="/contact" className="text-accent underline underline-offset-4">Contact support</Link>
                </div>
              </section>

              <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
                <Link to="/" className="text-sm font-medium text-accent hover:text-accent-strong">← Back to Bridge</Link>
                <p className="text-xs text-muted">StreamVista OPC Pvt Ltd. · Crayons Bridge</p>
              </div>
            </div>
          </BridgeShell>
        );
      }}
    </RequireBridge>
  );
}

function AccountRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 py-4 sm:grid-cols-[180px_1fr] sm:gap-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="break-words text-sm font-medium capitalize text-fg">{value}</dd>
    </div>
  );
}

function ResendVerify() {
  const mut = useMutation({
    mutationFn: () => requestEmailVerification(),
    onSuccess: () => toast("Verification mail requested"),
    onError: (err) => toast(err instanceof Error ? err.message : "Mail is not configured"),
  });

  return (
    <Button type="button" variant="outline" disabled={mut.isPending} onClick={() => mut.mutate()}>
      {mut.isPending ? "Sending…" : "Send verification email"}
    </Button>
  );
}
