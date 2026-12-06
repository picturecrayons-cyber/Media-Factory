import { resolveBridgeConfiguredOrigin } from "./origin.ts";
import { resolveCanonicalSupabaseUrl } from "../supabase-url.ts";
function read(key: string): string | undefined {
  const v = typeof process === "undefined" ? undefined : process.env[key]?.trim();
  return v || undefined;
}

export const bridgeEnv = {
  supabaseUrl: () => resolveCanonicalSupabaseUrl(read("VITE_SUPABASE_URL"), read("NEXT_PUBLIC_SUPABASE_URL")),
  supabaseAnon: () => read("VITE_SUPABASE_PUBLISHABLE_KEY") || read("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") || read("SUPABASE_PUBLISHABLE_KEY") || read("VITE_SUPABASE_ANON_KEY"),
  supabaseService: () => read("SUPABASE_SECRET_KEY") || read("SUPABASE_SERVICE_ROLE_KEY"),
  razorpayKeyId: () => read("RAZORPAY_KEY_ID"),
  razorpayKeySecret: () => read("RAZORPAY_KEY_SECRET"),
  razorpayWebhookSecret: () => read("RAZORPAY_WEBHOOK_SECRET"),
  ociTenancyOcid: () => read("OCI_TENANCY_OCID"),
  ociUserOcid: () => read("OCI_USER_OCID"),
  ociFingerprint: () => read("OCI_FINGERPRINT"),
  ociPrivateKey: () => read("OCI_PRIVATE_KEY") || read("PRIVATE_KEY"),
  ociRegion: () => read("OCI_REGION"),
  ociNamespace: () => read("OCI_NAMESPACE"),
  ociBucket: () => read("OCI_BUCKET_NAME"),
  // DIT writes must be constrained to a dedicated, explicit object prefix.
  ociPrimaryPrefix: () => read("OCI_PRIMARY_PREFIX") || read("OCI_ASSET_PREFIX"),
  // Preview uploads stay disabled until an operator confirms the OCI policy
  // is restricted to the Testing prefix, not merely because a key is present.
  ociTestingScopeConfirmed: () => read("OCI_TESTING_SCOPE_CONFIRMED") === "true",
  // DIT Recovery remains a separate later verification gate.
  ociRecoveryBucket: () => read("OCI_RECOVERY_BUCKET_NAME"),
  // Legacy AWS/S3 compatibility adapter only; never used by production readiness.
  awsRegion: () => read("AWS_REGION"),
  awsBucket: () => read("AWS_S3_MEDIA_BUCKET") || read("S3_MEDIA_BUCKET") || read("AWS_S3_BUCKET"),
  awsAccessKeyId: () => read("AWS_ACCESS_KEY_ID"),
  awsSecretAccessKey: () => read("AWS_SECRET_ACCESS_KEY"),
  awsSessionToken: () => read("AWS_SESSION_TOKEN"),
  smtpHost: () => read("SMTP_HOST") || read("HOSTINGER_SMTP_HOST"),
  smtpPort: () => read("SMTP_PORT") || "587",
  smtpUser: () => read("SMTP_USER") || read("HOSTINGER_SMTP_USER"),
  smtpPass: () => read("SMTP_PASS") || read("HOSTINGER_SMTP_PASS"),
  hostingerIncomingWebhookSecret: () => read("HOSTINGER_INCOMING_WEBHOOK_SECRET"),
  hostingerIncomingMailbox: () => read("HOSTINGER_INCOMING_MAILBOX") || "abijithasokan@crayonspictures.com",
  mailFrom: () => read("MAIL_FROM") || "abijithasokan@crayonspictures.com",
  appUrl: () => resolveBridgeConfiguredOrigin(read("APP_URL"), read("SITE_URL")),
  databaseUrl: () => read("DATABASE_URL") || read("POSTGRES_URL"),
};

export function integrationStatus() {
  return {
    postgres: Boolean(bridgeEnv.databaseUrl()),
    supabase: Boolean(bridgeEnv.supabaseUrl() && (bridgeEnv.supabaseAnon() || bridgeEnv.supabaseService())),
    razorpay: Boolean(bridgeEnv.razorpayKeyId() && bridgeEnv.razorpayKeySecret()),
    razorpayWebhook: Boolean(bridgeEnv.razorpayWebhookSecret()),
    // OCI namespace is optional: the storage adapter resolves it through OCI when omitted.
    oci: Boolean(
      bridgeEnv.ociTenancyOcid() &&
        bridgeEnv.ociUserOcid() &&
        bridgeEnv.ociPrivateKey() &&
        bridgeEnv.ociRegion() &&
        bridgeEnv.ociBucket(),
    ),
    ociRecovery: Boolean(
      bridgeEnv.ociBucket() &&
        bridgeEnv.ociRecoveryBucket() &&
        bridgeEnv.ociBucket() !== bridgeEnv.ociRecoveryBucket(),
    ),
    mail: Boolean(bridgeEnv.smtpHost() && bridgeEnv.smtpUser() && bridgeEnv.smtpPass()),
    hostingerIncomingWebhook: Boolean(bridgeEnv.hostingerIncomingWebhookSecret()),
    // Identity bindings are reported as presence only; never expose the configured user IDs.
    founderSuperAdminIdentity: Boolean(process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID?.trim()),
    existingSuperAdminIdentity: Boolean(process.env.BRIDGE_EXISTING_SUPER_ADMIN_USER_ID?.trim()),
  };
}
