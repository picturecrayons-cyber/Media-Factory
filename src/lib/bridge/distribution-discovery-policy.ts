export type DistributionDiscoveryStatus =
  | "SUBMITTED"
  | "UNDER_REVIEW"
  | "NEEDS_INFORMATION"
  | "DISCUSSION"
  | "DECLINED"
  | "CLOSED";

const transitions: Record<DistributionDiscoveryStatus, readonly DistributionDiscoveryStatus[]> = {
  SUBMITTED: ["UNDER_REVIEW", "NEEDS_INFORMATION", "DECLINED", "CLOSED"],
  UNDER_REVIEW: ["NEEDS_INFORMATION", "DISCUSSION", "DECLINED", "CLOSED"],
  NEEDS_INFORMATION: ["UNDER_REVIEW", "DISCUSSION", "CLOSED"],
  DISCUSSION: ["NEEDS_INFORMATION", "CLOSED"],
  DECLINED: [],
  CLOSED: [],
};

export function canTransitionDistributionDiscovery(
  from: DistributionDiscoveryStatus,
  to: DistributionDiscoveryStatus,
): boolean {
  return transitions[from].includes(to);
}
