import { useState } from "react";
import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { listStudioMembers,inviteStudioMember,changeStudioMemberRole,revokeStudioMember,transferStudioOwnership } from "@/lib/bridge/studio-members";
import { Button } from "@/components/ui/button";

const ROLES=["admin","producer","dit","member"] as const;
type Role=typeof ROLES[number];
export function StudioMemberDesk() {
  const qc=useQueryClient();
  const [email,setEmail]=useState(""),[role,setRole]=useState<Role>("member"),[notice,setNotice]=useState("");
  const query=useQuery({queryKey:["bridge-studio-members"],queryFn:()=>listStudioMembers(),retry:1});
  const refresh=()=>{void qc.invalidateQueries({queryKey:["bridge-studio-members"]});};
  const invite=useMutation({mutationFn:()=>inviteStudioMember({data:{email,role}}),onSuccess:()=>{setEmail("");setNotice("Invitation email sent. The invitee must sign in with the invited email.");refresh();}});
  const change=useMutation({mutationFn:(data:{userId:string;role:Role})=>changeStudioMemberRole({data}),onSuccess:refresh});
  const revoke=useMutation({mutationFn:(userId:string)=>revokeStudioMember({data:{userId}}),onSuccess:()=>{setNotice("Studio access revoked.");refresh();}});
  const transfer=useMutation({mutationFn:(newOwnerUserId:string)=>transferStudioOwnership({data:{newOwnerUserId}}),onSuccess:()=>{setNotice("Studio ownership transferred.");refresh();}});
  if(query.isPending)return <p className="text-sm text-muted">Loading verified Studio members…</p>;
  if(query.isError)return <p role="alert" className="text-sm text-muted">Studio membership is unavailable or this account lacks owner/admin permission. No member list was assumed.</p>;
  const {members,actorRole}=query.data;
  return <div className="space-y-4">
    <section className="rounded-xl border border-line p-4 space-y-3">
      <div><h5 className="font-semibold">Invite a Studio member</h5><p className="text-xs text-muted">Invitation is email-bound, single-use and expires after seven days.</p></div>
      <div className="grid gap-2 sm:grid-cols-[1fr_150px_auto]">
        <input type="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="member@example.com" className="min-w-0 rounded-lg border border-line bg-background px-3 py-2 text-sm"/>
        <select value={role} onChange={e=>setRole(e.target.value as Role)} className="rounded-lg border border-line bg-background px-3 py-2 text-sm">
          {ROLES.filter(r=>actorRole==="owner"||r!=="admin").map(r=><option key={r} value={r}>{r}</option>)}
        </select>
        <Button disabled={!email.includes("@")||invite.isPending} onClick={()=>invite.mutate()}>{invite.isPending?"Sending…":"Send invite"}</Button>
      </div>
      {invite.isError?<p role="alert" className="text-xs text-accent">{invite.error instanceof Error?invite.error.message:"Invitation failed. Check transactional email configuration."}</p>:null}
    </section>
    {notice?<p role="status" className="text-sm text-muted">{notice}</p>:null}
    {!members.length?<p className="text-sm text-muted">No active or suspended members are recorded for this Studio organization.</p>:
      <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left text-sm">
        <thead><tr className="border-b border-line text-xs text-muted"><th className="px-2 py-2">Member</th><th className="px-2 py-2">Email</th><th className="px-2 py-2">Account</th><th className="px-2 py-2">Studio role</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Actions</th></tr></thead>
        <tbody>{members.map(member=><tr key={member.userId} className="border-b border-line/70">
          <td className="px-2 py-3 font-medium">{member.displayName||member.userId}</td><td className="px-2 py-3">{member.email}</td><td className="px-2 py-3">{member.accountType}</td><td className="px-2 py-3">{member.membershipRole}</td><td className="px-2 py-3">{member.status}</td>
          <td className="px-2 py-3"><div className="flex flex-wrap gap-2">
            {member.membershipRole!=="owner"&&member.status==="active"?<>
              <select aria-label={`Change role for ${member.email}`} defaultValue={member.membershipRole} onChange={e=>change.mutate({userId:member.userId,role:e.target.value as Role})} disabled={change.isPending|| (member.membershipRole==="admin"&&actorRole!=="owner")} className="rounded border border-line bg-background px-2 py-1 text-xs">
                {ROLES.filter(r=>actorRole==="owner"||r!=="admin").map(r=><option key={r} value={r}>{r}</option>)}
              </select>
              {actorRole==="owner"&&member.membershipRole==="admin"?<Button size="sm" variant="outline" disabled={transfer.isPending} onClick={()=>transfer.mutate(member.userId)}>Transfer ownership</Button>:null}
              <Button size="sm" variant="outline" disabled={revoke.isPending||(member.membershipRole==="admin"&&actorRole!=="owner")} onClick={()=>revoke.mutate(member.userId)}>Revoke</Button>
            </>:null}
          </div></td>
        </tr>)}</tbody>
      </table></div>}
    <p className="text-xs text-muted">Studio roles govern only this organization. They do not grant platform Admin or Super Admin privileges.</p>
  </div>;
}
