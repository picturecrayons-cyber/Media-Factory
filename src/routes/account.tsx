import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { requestEmailVerification } from "@/lib/bridge/profiles";
import { getOwnOrganizationProfile } from "@/lib/bridge/organization-profile-api";
import type { BridgeActor } from "@/lib/bridge/session";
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
              <AccountIdentityCard actor={actor} />
              {!actor.emailVerified ? (
                <div className="mt-4">
                  <ResendVerify />
                </div>
              ) : null}

              {actor.accountType === "independent_creator" || actor.accountType === "studio" ? (
                <OrganizationProfileSection accountPrefill={{ displayName: actor.displayName, email: actor.email }} />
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

function AccountIdentityCard({ actor }: { actor: BridgeActor }) {
  const canHaveOrganization = actor.accountType === "independent_creator" || actor.accountType === "studio";
  const organizationQ = useQuery({
    queryKey: ["organization-profile"],
    queryFn: () => getOwnOrganizationProfile(),
    enabled: canHaveOrganization,
    retry: 1,
  });
  const association = organizationQ.data?.enabled ? organizationQ.data.association : null;
  const associationRequest = organizationQ.data?.enabled ? organizationQ.data.associationRequest : null;
  const organizationStatus = !canHaveOrganization
    ? "Not applicable"
    : organizationQ.isPending
      ? "Checking…"
      : organizationQ.isError
        ? "Status unavailable"
        : association
          ? association.status === "active" ? "Associated · active" : "Owner authorised · documentary verification pending"
          : associationRequest
            ? "Waiting for organisation owner approval"
            : "Not associated";
  const organizationName = association?.legalName ?? associationRequest?.legalName ?? "No organisation selected";
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Account identity</p>
        <span className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium">
          {actor.emailVerified ? "Email verified" : "Email verification required"}
        </span>
      </div>
      <div className="mt-3 grid gap-x-6 gap-y-3 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-2">
        <div className="min-w-0">
          <p className="text-xs text-muted">Account holder</p>
          <p className="text-sm font-medium">{actor.displayName}</p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted">{actor.emailVerified ? "Verified email" : "Email (unverified)"}</p>
          <p className="break-all text-sm font-medium">{actor.email}</p>
        </div>
        <div>
          <p className="text-xs text-muted">Account type</p>
          <p className="text-sm font-medium capitalize">{actor.accountType.replaceAll("_", " ")}</p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted">Organisation status</p>
          <p className="text-sm font-medium">{organizationStatus}</p>
          <p className="break-words text-xs text-muted">{organizationName}</p>
        </div>
      </div>
    </section>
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
