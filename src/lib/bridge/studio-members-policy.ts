export function studioMemberChangeBlockReason(input: {
  managerRole: string;
  targetRole: string;
  actorUserId: string;
  targetUserId: string;
  targetStatus: string;
  nextRole: string;
  nextStatus: string;
}): string | null {
  if (input.managerRole !== "owner" && input.managerRole !== "admin") return "Studio owner or admin membership required";
  if (input.targetRole === "owner") return "Studio owner membership cannot be changed here";
  if (input.targetUserId === input.actorUserId && input.nextStatus !== "active") return "You cannot suspend or remove your own membership";
  if (input.managerRole === "admin" && input.targetRole === "admin") return "Only the Studio owner can manage another admin";
  if (input.nextRole === "admin" && input.managerRole !== "owner") return "Only the Studio owner can assign the admin role";
  if (input.targetStatus === "removed" && input.nextStatus === "active") return "Removed memberships cannot be reactivated; invite the person again";
  return null;
}
