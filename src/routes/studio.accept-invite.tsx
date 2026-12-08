import { createFileRoute,Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { acceptStudioInvitation } from "@/lib/bridge/studio-members";
import { Button } from "@/components/ui/button";

export const Route=createFileRoute("/studio/accept-invite")({
  validateSearch:z.object({token:z.string().min(32).max(256)}),
  component:AcceptStudioInvite,
});
function AcceptStudioInvite(){
  const {token}=Route.useSearch();
  return <RequireBridge allow="studio">{actor=><BridgeShell actor={actor} title="Accept Studio invitation">
    <AcceptInvite token={token}/>
  </BridgeShell>}</RequireBridge>;
}
function AcceptInvite({token}:{token:string}){
  const mutation=useMutation({mutationFn:()=>acceptStudioInvitation({data:{token}})});
  return <main className="mx-auto max-w-xl space-y-4 rounded-2xl border border-line bg-surface p-6">
    <p className="text-xs font-semibold uppercase tracking-wider text-accent">Studio access</p>
    <h2 className="font-display text-2xl font-semibold">Join your Studio organization</h2>
    <p className="text-sm text-muted">This invitation is single-use, expires after seven days and can only be accepted by the verified email address it was sent to.</p>
    {mutation.isSuccess?<p role="status" className="text-sm">Invitation accepted. Your Studio membership is now active. <Link to="/studio" className="font-semibold text-accent underline">Open Studio Home</Link></p>
      :<Button disabled={mutation.isPending} onClick={()=>mutation.mutate()}>{mutation.isPending?"Accepting…":"Accept invitation"}</Button>}
    {mutation.isError?<p role="alert" className="text-sm text-accent">{mutation.error instanceof Error?mutation.error.message:"Invitation could not be accepted. Sign in with the invited email address and retry."}</p>:null}
  </main>;
}
