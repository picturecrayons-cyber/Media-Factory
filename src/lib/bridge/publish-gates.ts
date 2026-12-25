/**
 * Single source of truth for the Publish to Loop gate checklist.
 *
 * Both the owner readiness view (getOwnLoopPublishReadiness) and the
 * internal gate view (getTitlePublishGates) build their checklist here so
 * the owner, Super Admin and status chips can never disagree about which
 * gate is pending or whose action it is.
 *
 * `actor` is who must act next for a pending item:
 * - "owner": the registered cinema owner/creator (external action)
 * - "bridge": Bridge internal roles (Super Admin operates all of them)
 * A pending item must never be labelled as the owner's action when there
 * is nothing for the owner to act on (e.g. no licence proposal exists yet).
 */
export type PublishGateActor = "owner" | "bridge";

export type PublishGateItem = {
  key: string;
  label: string;
  done: boolean;
  actor: PublishGateActor;
  /** Plain-language next step for whoever acts next. */
  nextAction: string;
};

export type PublishGateState = {
  hasMaster: boolean;
  hasPoster: boolean;
  metadataComplete: boolean;
  /** Latest bridge_title_licenses.status for the title owner, or null. */
  licenseStatus: string | null;
  validGrant: boolean;
  legalApproved: boolean;
  qcApproved: boolean;
  ottStatus: string | null;
  packagingStatus: string | null;
  curationStatus: string | null;
  deliveryStatus: string | null;
};

export const LICENCE_ACCEPTED_STATUSES = ["OWNER_ACCEPTED", "APPROVED", "AUTHORIZED"] as const;

export type PublishChecklistAudience = "internal" | "owner";

export type LoopPublishDeskStateInput = {
  published: boolean;
  preflightChecked: boolean;
  preflightEligible: boolean;
  readinessReady: boolean;
};

/**
 * A publish control is never exposed as an authorization action until the
 * live server preflight has passed. Owner requests and LICENSING_READY are
 * workflow signals, not publication authorization.
 */
export function getLoopPublishDeskState(input: LoopPublishDeskStateInput): {
  status: "PUBLISHED ON LOOP" | "READY TO PUBLISH" | "READY — CHECK REQUIRED" | "BLOCKED";
  actionLabel: "Check release gates" | "Re-check gates";
  canAuthorize: boolean;
} {
  if (input.published) {
    return { status: "PUBLISHED ON LOOP", actionLabel: "Check release gates", canAuthorize: false };
  }
  if (input.preflightChecked) {
    return input.preflightEligible
      ? { status: "READY TO PUBLISH", actionLabel: "Re-check gates", canAuthorize: true }
      : { status: "BLOCKED", actionLabel: "Re-check gates", canAuthorize: false };
  }
  return input.readinessReady
    ? { status: "READY — CHECK REQUIRED", actionLabel: "Check release gates", canAuthorize: false }
    : { status: "BLOCKED", actionLabel: "Check release gates", canAuthorize: false };
}


/**
 * Need-to-know: owners see only their own next step plus one plain
 * "Bridge review" line. Internal gate names, statuses and reviewer
 * instructions are for Bridge staff (Super Admin) only.
 */
export function buildPublishChecklist(
  state: PublishGateState,
  audience: PublishChecklistAudience = "internal",
): PublishGateItem[] {
  if (audience === "owner") return buildOwnerChecklist(state);
  const licenceAccepted = LICENCE_ACCEPTED_STATUSES.includes(
    (state.licenseStatus ?? "") as (typeof LICENCE_ACCEPTED_STATUSES)[number],
  );
  const licenceProposed = state.licenseStatus === "PENDING_OWNER_ACCEPTANCE";
  return [
    {
      key: "master",
      label: "Master film uploaded",
      done: state.hasMaster,
      actor: "owner",
      nextAction: "Upload the master film file in Prepare.",
    },
    {
      key: "poster",
      label: "Poster / artwork uploaded",
      done: state.hasPoster,
      actor: "owner",
      nextAction: "Upload the poster/artwork in Prepare.",
    },
    {
      key: "metadata",
      label: "Synopsis, language and runtime complete",
      done: state.metadataComplete,
      actor: "owner",
      nextAction: "Complete synopsis, language and runtime in Prepare.",
    },
    licenceAccepted
      ? {
          key: "agreement",
          label: "Loop licence agreement accepted by owner",
          done: true,
          actor: "owner" as const,
          nextAction: "Done — owner acceptance is recorded.",
        }
      : licenceProposed
        ? {
            key: "agreement",
            label: "Accept the Loop licence proposal",
            done: false,
            actor: "owner" as const,
            nextAction:
              "Owner: review the licence proposal under Business and accept it if authorised to bind the rights owner.",
          }
        : {
            key: "agreement",
            label: "Bridge to send the Loop licence proposal",
            done: false,
            actor: "bridge" as const,
            nextAction:
              "Waiting on Bridge to send the licence proposal. Owner: please upload your executed agreement and chain-of-title documents (or sign the agreement draft) — references are generated automatically — there is nothing for the owner to accept yet.",
          },
    {
      key: "rights",
      label: "Rights grant VALID (Bridge legal)",
      done: state.validGrant,
      actor: "bridge",
      nextAction: licenceAccepted
        ? "Bridge legal: attach the verified executed agreement to the draft, record its legal evidence review as ACCEPTED_AS_EVIDENCE, then approve the owner-accepted licence in Business — that marks the grant VALID."
        : "Bridge legal approval happens after the owner accepts the licence proposal.",
    },
    {
      key: "legal",
      label: "Legal review approved (Bridge)",
      done: state.legalApproved,
      actor: "bridge",
      nextAction:
        "Bridge legal: recorded automatically when the owner-accepted licence is approved in Business (note of at least 8 characters required).",
    },
    {
      key: "qc",
      label: "QC passed for current master and poster (Bridge)",
      done: state.qcApproved,
      actor: "bridge",
      nextAction: "Bridge QC: review the current master and poster in Prepare.",
    },
    {
      key: "ott",
      label: "OTT preparation certified READY (Bridge)",
      done: state.ottStatus === "READY",
      actor: "bridge",
      nextAction: "Bridge: certify OTT preparation READY in Distribution (explicit confirmation required).",
    },
    {
      key: "packaging",
      label: "Consumer packaging COMPLETE (Bridge)",
      done: state.packagingStatus === "COMPLETE",
      actor: "bridge",
      nextAction: "Bridge: certify consumer packaging COMPLETE in Distribution (explicit confirmation required).",
    },
    {
      key: "curation",
      label: "Editorial curation APPROVED (Bridge)",
      done: state.curationStatus === "APPROVED",
      actor: "bridge",
      nextAction: "Bridge: approve editorial curation in Distribution (explicit confirmation required).",
    },
    {
      key: "delivery",
      label: "Final delivery certified READY (Bridge)",
      done: state.deliveryStatus === "READY",
      actor: "bridge",
      nextAction: "Bridge: certify final delivery READY in Distribution (explicit confirmation required).",
    },
  ];
}

function buildOwnerChecklist(state: PublishGateState): PublishGateItem[] {
  const licenceAccepted = LICENCE_ACCEPTED_STATUSES.includes(
    (state.licenseStatus ?? "") as (typeof LICENCE_ACCEPTED_STATUSES)[number],
  );
  const licenceProposed = state.licenseStatus === "PENDING_OWNER_ACCEPTANCE";
  const bridgeReviewDone =
    state.validGrant &&
    state.legalApproved &&
    state.qcApproved &&
    state.ottStatus === "READY" &&
    state.packagingStatus === "COMPLETE" &&
    state.curationStatus === "APPROVED" &&
    state.deliveryStatus === "READY";
  return [
    {
      key: "master",
      label: "Master film uploaded",
      done: state.hasMaster,
      actor: "owner",
      nextAction: "Upload the master film file in Prepare.",
    },
    {
      key: "poster",
      label: "Poster / artwork uploaded",
      done: state.hasPoster,
      actor: "owner",
      nextAction: "Upload the poster/artwork in Prepare.",
    },
    {
      key: "metadata",
      label: "Film details complete",
      done: state.metadataComplete,
      actor: "owner",
      nextAction: "Complete the synopsis, language and runtime in Prepare.",
    },
    licenceAccepted
      ? {
          key: "agreement",
          label: "Agreement accepted",
          done: true,
          actor: "owner" as const,
          nextAction: "Done — your acceptance is recorded.",
        }
      : licenceProposed
        ? {
            key: "agreement",
            label: "Review and accept your agreement",
            done: false,
            actor: "owner" as const,
            nextAction:
              "Open Business, review the proposal, and accept it if you are authorised to sign for this film.",
          }
        : {
            key: "agreement",
            label: "Agreement — waiting on Bridge",
            done: false,
            actor: "bridge" as const,
            nextAction:
              "Bridge will send your agreement here and notify you. If Bridge asked for documents, add them under Business.",
          },
    {
      key: "bridge-review",
      label: bridgeReviewDone ? "Bridge review complete" : "Bridge review",
      done: bridgeReviewDone,
      actor: "bridge",
      nextAction: bridgeReviewDone
        ? "Your film is ready for the next step. Bridge will notify you."
        : "Bridge is handling the remaining review. Nothing is needed from you for this step — we will notify you if that changes.",
    },
  ];
}
