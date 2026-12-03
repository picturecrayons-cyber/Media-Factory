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
      {(actor) => (
        <BridgeShell actor={actor} title="Account">
          <div className="max-w-2xl space-y-8">
            <section>
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Profile</p>
              <p className="mt-2 text-sm text-muted">
                Your Bridge account details and verification status.
              </p>
              <div className="mt-4 divide-y divide-line border-y border-line">
                <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]">
                  <span className="text-sm text-muted">Email</span>
                  <span className="text-sm font-medium">{actor.email}</span>
                </div>
                <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]">
                  <span className="text-sm text-muted">Account</span>
                  <span className="text-sm font-medium">{actor.accountType.replaceAll("_", " ")}</span>
                </div>
                <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]">
                  <span className="text-sm text-muted">Organization</span>
                  <span className="text-sm font-medium">{actor.organizationName ?? "—"}</span>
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

            <Link to="/" className="inline-block text-sm font-medium text-accent hover:text-accent-strong">
              Back to Bridge
            </Link>
          </div>
        </BridgeShell>
      )}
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
