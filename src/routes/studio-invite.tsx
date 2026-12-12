import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import {
  acceptStudioMemberInvitation,
  rejectStudioMemberInvitation,
} from "@/lib/bridge/studio-members";

export const Route = createFileRoute("/studio-invite")({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token: typeof search.token === "string" ? search.token : undefined,
  }),
  component: StudioInvite,
});

function StudioInvite() {
  const { token } = Route.useSearch();
  return (
    <RequireBridge>
      {(actor) => <StudioInviteBody token={token} actor={actor} />}
    </RequireBridge>
  );
}

function StudioInviteBody({ token, actor }: { token?: string; actor: import("@/lib/bridge/session").BridgeActor }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [complete, setComplete] = useState<"accepted" | "rejected" | null>(null);
  const acceptMut = useMutation({
    mutationFn: () => acceptStudioMemberInvitation({ data: { token: token ?? "" } }),
    onSuccess: async () => {
      setComplete("accepted");
      toast.success("Studio membership accepted");
      await qc.invalidateQueries({ queryKey: ["bridge-session"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not accept invitation"),
  });
  const rejectMut = useMutation({
    mutationFn: () => rejectStudioMemberInvitation({ data: { token: token ?? "" } }),
    onSuccess: () => {
      setComplete("rejected");
      toast.success("Invitation declined");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not decline invitation"),
  });

  return (
    <BridgeShell actor={actor} title="Studio Membership Invitation">
      <div className="mx-auto max-w-xl rounded-2xl border border-line bg-surface p-6 space-y-4">
        {complete ? (
          <>
            <h2 className="font-display text-xl font-semibold">{complete === "accepted" ? "Membership active" : "Invitation declined"}</h2>
            <p className="text-sm text-muted">{complete === "accepted" ? "Your account is now a Studio Member. You have not been made an Owner or internal administrator." : "The invitation was declined. No Studio membership was created."}</p>
            {complete === "accepted" ? <Button onClick={() => void navigate({ to: "/studio", replace: true })}>Open Studio workspace</Button> : null}
          </>
        ) : (
          <>
            <h2 className="font-display text-xl font-semibold">You have a Studio invitation</h2>
            <p className="text-sm text-muted">Signed in as <strong>{actor.email}</strong>. The invitation can only be accepted by the exact existing account it was sent to.</p>
            <p className="text-xs text-muted">Accepting changes this account's workspace type to Studio and adds the Member role to the existing organization. It does not transfer any title ownership or grant internal privileges.</p>
            {!token ? <p role="alert" className="text-sm text-accent">Invitation token is missing. Open the complete link from the invitation email.</p> : null}
            <div className="flex flex-wrap gap-3">
              <Button disabled={!token || acceptMut.isPending || rejectMut.isPending} onClick={() => acceptMut.mutate()}>{acceptMut.isPending ? "Accepting…" : "Accept as Member"}</Button>
              <Button variant="outline" disabled={!token || acceptMut.isPending || rejectMut.isPending} onClick={() => rejectMut.mutate()}>Decline invitation</Button>
            </div>
          </>
        )}
      </div>
    </BridgeShell>
  );
}
