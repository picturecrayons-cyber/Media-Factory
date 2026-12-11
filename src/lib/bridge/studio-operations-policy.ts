export type StudioMembershipRole = "owner" | "admin" | "producer" | "dit";

export function canManageStudioOperations(role: StudioMembershipRole): boolean {
  return role === "owner" || role === "admin" || role === "producer";
}

export function canViewStudioFinance(role: StudioMembershipRole): boolean {
  return role === "owner" || role === "admin";
}

export function canReadAssignedStudioEvent(
  role: StudioMembershipRole,
  assignedUserId: string | null,
  actorUserId: string,
): boolean {
  return canManageStudioOperations(role) || (role === "dit" && assignedUserId === actorUserId);
}

export function isValidScheduleWindow(startsAt: string | Date, endsAt: string | Date): boolean {
  const start = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

export function studioScheduleDateKey(value: string | Date | null | undefined): string {
  if (value == null) return "";
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value).slice(0, 10) : parsed.toISOString().slice(0, 10);
}
