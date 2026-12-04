export type DitPrimaryStorageInput = {
  tenancy?: string | null;
  user?: string | null;
  privateKey?: string | null;
  region?: string | null;
  bucket?: string | null;
  primaryPrefix?: string | null;
  testingScopeConfirmed?: boolean;
  vercelEnv?: string | null;
  databaseTarget?: string | null;
};

export type DitPrimaryStorageReadiness = {
  ready: boolean;
  message: string;
};

/**
 * Only enable the first DIT verification phase when the OCI identity is present
 * and its configured object prefix is explicitly scoped to the active target.
 * Preview must use the Testing database and the bridge-testing/ prefix.
 */
export function getDitPrimaryStorageReadiness(
  input: DitPrimaryStorageInput,
): DitPrimaryStorageReadiness {
  // Primary-only synthetic verification is Preview/Testing-only. Production ingest
  // remains blocked until Recovery replication and independent sign-off are restored.
  if (input.vercelEnv !== "preview") {
    return {
      ready: false,
      message: "DIT Primary-only ingest is restricted to isolated Testing Preview deployments. Production remains blocked until Recovery-copy verification and final sign-off are implemented and certified.",
    };
  }

  if (
    !input.tenancy?.trim() ||
    !input.user?.trim() ||
    !input.privateKey?.trim() ||
    !input.region?.trim() ||
    !input.bucket?.trim()
  ) {
    return {
      ready: false,
      message: "OCI Primary upload is blocked until the dedicated OCI identity and Primary bucket configuration are provisioned.",
    };
  }

  const prefix = input.primaryPrefix?.trim() ?? "";
  if (
    !prefix ||
    prefix.startsWith("/") ||
    !prefix.endsWith("/") ||
    prefix.includes("..") ||
    !/^[a-zA-Z0-9/_-]+\/$/.test(prefix)
  ) {
    return {
      ready: false,
      message: "OCI Primary upload is blocked because the Primary object prefix is missing or invalid.",
    };
  }

  if (input.vercelEnv === "preview") {
    if (input.databaseTarget !== "staging") {
      return {
        ready: false,
        message: "OCI Primary upload is blocked because this Preview is not explicitly bound to the Testing database.",
      };
    }
    if (prefix !== "bridge-testing/") {
      return {
        ready: false,
        message: "OCI Primary upload is blocked because Preview must use only the bridge-testing/ object prefix.",
      };
    }
    if (input.testingScopeConfirmed !== true) {
      return {
        ready: false,
        message: "OCI Primary upload is blocked until the dedicated OCI identity is confirmed as restricted to the Testing prefix.",
      };
    }
  }

  return {
    ready: true,
    message: input.vercelEnv === "preview"
      ? "Testing-only OCI Primary is configured. This phase verifies Primary only; Recovery and sign-off remain disabled."
      : "OCI Primary is configured. Recovery verification and DIT sign-off remain separate release gates.",
  };
}
