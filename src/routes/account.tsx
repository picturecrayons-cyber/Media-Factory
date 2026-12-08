import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { requestEmailVerification } from "@/lib/bridge/profiles";
import { getAccountPresentation } from "@/lib/bridge/session";

export const Route = createFileRoute("/account")({ component: Account });

function Account() {
  const accountPresentation = useQuery({
    queryKey: ["bridge-account-presentation"],
    queryFn: () => getAccountPresentation(),
    staleTime: 60_000,
  });

  return (
    <RequireBridge>
      {(actor) => {
        const isInternal = Boolean(actor.internalRole);
        return (
          <BridgeShell actor={actor} title="Account">
            <div className="max-w-2xl space-y-8">
              <section>
                <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Profile</p>
                <div className="mt-4 divide-y divide-line border-y border-line">
                  <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]">
                    <span className="text-sm text-muted">Email</span>
                    <span className="text-sm font-medium">{actor.email}</span>
                  </div>
                  <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]">
                    <span className="text-sm text-muted">Account type</span>
                    <span className="text-sm font-medium">{actor.accountType.replaceAll("_", " ")}</span>
                  </div>
                  {accountPresentation.data?.isGlobalSuperAdmin ? (
                    <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]">
                      <span className="text-sm text-muted">Internal role</span>
                      <span className="text-sm font-medium">Global Super Admin</span>
                    </div>
                  ) : null}
                  <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]">
                    <span className="text-sm text-muted">Organization</span>
                    <span className="text-sm font-medium">
                      {accountPresentation.data?.isGlobalSuperAdmin
                        ? "Global / Not assigned"
                        : actor.organizationName ?? "—"}
                    </span>
                  </div>
                  <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]">
                    <span className="text-sm text-muted">Verification</span>
                    <span className="text-sm font-medium">{actor.emailVerified ? "Verified" : "Verification required"}</span>
                  </div>
                </div>

                {!actor.emailVerified ? (
                  <div className="mt-5">
                    <ResendVerify />
                  </div>
                ) : null}
              </section>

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
