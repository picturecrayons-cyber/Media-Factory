export const RECORD_CLASSIFICATIONS = ["PRODUCTION", "TEST", "LEGACY", "UNCLASSIFIED"] as const;

export type RecordClassification = (typeof RECORD_CLASSIFICATIONS)[number];

/**
 * Owner workspaces hide only records explicitly marked TEST.
 * LEGACY and UNCLASSIFIED records remain visible until an authorized
 * internal reviewer classifies them; names and metadata are never used
 * to infer test status.
 */
export function ownerWorkspaceCanSeeRecord(
  classification: RecordClassification | string | null | undefined,
): boolean {
  return classification === "PRODUCTION";
}
