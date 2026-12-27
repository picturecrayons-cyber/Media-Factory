/**
 * Separate Loop release gates — read-only display derivation.
 *
 * Owner acceptance, legal approval, rights-grant validity, artwork
 * provenance, QC and playback are independent gates. Owner acceptance
 * alone never implies legal approval, a VALID grant, or publication
 * authorization, and playback is never claimed ready before a film is
 * published with a playback path. This helper only labels state that
 * the server already computed; it authorizes nothing.
 */
export type ReleaseGates = {
  ownerAccepted: boolean;
  legalApproved: boolean;
  rightsGrantValid: boolean;
  artworkProvenanceVerified: boolean;
  qcApproved: boolean;
  playbackReady: boolean;
};

export const OWNER_ACCEPTED_LEGAL_PENDING_LABEL =
  "OWNER ACCEPTED — LEGAL REVIEW PENDING";

export function deriveReleaseGates(input: {
  ownerAccepted: boolean;
  legalApproved: boolean;
  rightsGrantValid: boolean;
  artworkProvenanceVerified: boolean;
  qcApproved: boolean;
  published: boolean;
  playbackPath: string | null | undefined;
}): ReleaseGates {
  return {
    ownerAccepted: Boolean(input.ownerAccepted),
    legalApproved: Boolean(input.legalApproved),
    rightsGrantValid: Boolean(input.rightsGrantValid),
    artworkProvenanceVerified: Boolean(input.artworkProvenanceVerified),
    qcApproved: Boolean(input.qcApproved),
    // Never claim playback verified pre-publication.
    playbackReady: Boolean(input.published && input.playbackPath?.trim()),
  };
}

export type ReleaseGateRow = {
  key: keyof ReleaseGates;
  label: string;
  passed: boolean;
  stateLabel: "Passed" | "Pending";
};

const GATE_LABELS: Array<{ key: keyof ReleaseGates; label: string }> = [
  { key: "ownerAccepted", label: "Owner acceptance" },
  { key: "legalApproved", label: "Legal approval" },
  { key: "rightsGrantValid", label: "Rights grant VALID" },
  { key: "artworkProvenanceVerified", label: "Artwork provenance" },
  { key: "qcApproved", label: "QC" },
  { key: "playbackReady", label: "Playback" },
];

export function releaseGateRows(gates: ReleaseGates): ReleaseGateRow[] {
  return GATE_LABELS.map(({ key, label }) => ({
    key,
    label,
    passed: Boolean(gates[key]),
    stateLabel: gates[key] ? "Passed" : "Pending",
  }));
}

/** Headline state: owner said yes, Bridge legal review has not. */
export function ownerAcceptedLegalPending(
  gates: ReleaseGates,
  published: boolean,
): boolean {
  return Boolean(gates.ownerAccepted && !gates.legalApproved && !published);
}
