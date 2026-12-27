import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { requestEmailVerification } from "@/lib/bridge/profiles";
import { OrganizationProfileSection } from "@/components/bridge/organization-profile-section";

export const Route = createFileRoute("/account")({ component: Account });

function Account() {
  return (
    <RequireBridge>
      {(actor) => {
        const isInternal = Boolean(actor.internalRole);
        return (
          <BridgeShell actor={actor} title="Account">
            <div className="max-w-2xl space-y-6">
              <section>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Profile</p>
                  <span className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium">
                    {actor.emailVerified ? "✓ Email verified" : "Email verification required"}
                  </span>
                </div>
                <div className="mt-3 grid gap-x-6 gap-y-3 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <p className="text-xs text-muted">Email</p>
                    <p className="break-all text-sm font-medium">{actor.email}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted">Organisation</p>
                    <p className="text-sm font-medium">{actor.organizationName ?? "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Account</p>
                    <p className="text-sm font-medium capitalize">{actor.accountType.replaceAll("_", " ")}</p>
                  </div>
                </div>

                {!actor.emailVerified ? (
                  <div className="mt-4">
                    <ResendVerify />
                  </div>
                ) : null}
              </section>

              {actor.accountType === "independent_creator" || actor.accountType === "studio" ? (
                <OrganizationProfileSection accountPrefill={{ displayName: actor.displayName, email: actor.email, organizationName: actor.organizationName }} />
              ) : null}

              {isInternal ? (
                <section className="border-t border-line pt-8">
                  <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Internal access</p>
                  <p className="mt-2 text-sm text-muted">
                    {actor.internalRole?.replaceAll("_", " ")}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    {actor.internalRole === "admin" || actor.internalRole === "super_admin" ? (
                      <Link to="/admin"><Button>Open Admin</Button></Link>
                    ) : null}
                    {actor.internalRole === "super_admin" ? (
                      <Link to="/cms"><Button variant="outline">Open CMS</Button></Link>
                    ) : null}
                  </div>
                </section>
              ) : null}

              <Link to="/" className="inline-block text-sm font-medium text-accent hover:text-accent-strong">
                Back to Bridge
              </Link>
            </div>
          </BridgeShell>
        );
      }}
    </RequireBridge>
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
      {mut.isPending ? "Sending…" : "Send verification mail"}
    </Button>
  );
}
