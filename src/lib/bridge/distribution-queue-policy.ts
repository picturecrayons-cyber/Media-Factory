export type DistributionQueueCandidate = {
  ready: boolean;
  publication?: {
    authorizationStatus?: string | null;
  } | null;
};

/**
 * A blocked candidate is not ready and has no completed destination authorization.
 * Live, authorized, suspended, expired and failed records remain in their own tabs.
 */
export function isBlockedDistributionCandidate(title: DistributionQueueCandidate): boolean {
  const status = title.publication?.authorizationStatus?.toLowerCase();
  return !title.ready && (!title.publication || status === "pending" || status === "draft");
}
