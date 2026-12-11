export const SUPER_ADMIN_ACTION_GUIDANCE: Record<string, string> = {
  DRAFT: "Submission needs completion",
  UPLOADING: "File upload in progress",
  PREPARING: "Production package preparation pending",
  QC_REVIEW: "QC review pending",
  RIGHTS_REVIEW: "Rights review pending",
  LICENSING_READY: "Loop publication decision pending",
};

export function needsSuperAdminAttention(status: string): boolean {
  return Object.prototype.hasOwnProperty.call(SUPER_ADMIN_ACTION_GUIDANCE, status);
}
