import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import {
  acceptStudioMemberInvitation,
  rejectStudioMemberInvitation,
} from "@/lib/bridge/studio-invitations";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio-invite")({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token: typeof search.token === "string" ? search.token : undefined,
  }),
  component: StudioInvite,
});

function StudioInvite() {
  const { token } = Route.useSearch();
  return <RequireBridge>{(actor) => <StudioInviteBody token={token} actor={actor} />}</RequireBridge>;
}

function StudioInviteBody({ token, actor }: { token?: string; actor: BridgeActor }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [complete, setComplete] = useState<"accepted" | "declined" | null>(null);
  const [error, setError] = useState("");
  const acceptMutation = useMutation({
    mutationFn: () => acceptStudioMemberInvitation({ data: { token: token ?? "" } }),
    onSuccess: async () => {
      setComplete("accepted");
      setError("");
      await queryClient.invalidateQueries();
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Invitation could not be accepted"),
  });
  const rejectMutation = useMutation({
    mutationFn: () => rejectStudioMemberInvitation({ data: { token: token ?? "" } }),
    onSuccess: () => { setComplete("declined"); setError(""); },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Invitation could not be declined"),
  });

  return (
    <BridgeShell actor={actor} title="Studio Membership Invitation">
      <div className="mx-auto max-w-xl space-y-4 rounded-xl border border-line bg-surface p-6">
        {complete ? (
          <>
            <h2 className="text-xl font-semibold">{complete === "accepted" ? "Studio membership activated" : "Invitation declined"}</h2>
            <p className="text-sm text-muted">
              {complete === "accepted"
                ? "Your own Bridge login is now linked to this Studio organization. Your assigned Studio role is active; no title ownership or film rights have changed."
                : "The invitation was declined. No Studio membership was created."}
            </p>
            {complete === "accepted" ? <Button onClick={() => void navigate({ to: "/studio", replace: true })}>Open Studio workspace</Button> : null}
          </>
        ) : (
          <>
            <h2 className="text-xl font-semibold">You have a Studio invitation</h2>
            <p className="text-sm text-muted">Signed in as <strong>{actor.email}</strong>. Only the exact verified account named in the invitation can accept it.</p>
            <p className="text-sm text-muted">Accepting links your individual login to the inviting Studio organization. It does not share another member's login or password.</p>
            {!token ? <p role="alert" className="text-sm text-red-700">Invitation token is missing. Open the complete link from the invitation email.</p> : null}
            {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
            <div className="flex flex-wrap gap-3">
              <Button disabled={!token || acceptMutation.isPending || rejectMutation.isPending}
                onClick={() => acceptMutation.mutate()}>
                {acceptMutation.isPending ? "Accepting…" : "Accept invitation"}
              </Button>
              <Button variant="outline" disabled={!token || acceptMutation.isPending || rejectMutation.isPending}
                onClick={() => rejectMutation.mutate()}>Decline</Button>
            </div>
          </>
        )}
      </div>
    </BridgeShell>
  );
}
