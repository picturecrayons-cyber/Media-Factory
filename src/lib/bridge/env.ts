import { resolveBridgeConfiguredOrigin } from "./origin.ts";
import { resolveCanonicalSupabaseUrl } from "../supabase-url.ts";
function read(key: string): string | undefined {
  const v = typeof process === "undefined" ? undefined : process.env[key]?.trim();
  return v || undefined;
}

function objectPrefix(key: string, fallback: string): string | undefined {
  const value = read(key) ?? fallback;
  const normalized = value.replace(/^\/+/, "");
  if (
    !normalized.endsWith("/") ||
    normalized.includes("..") ||
    !/^[A-Za-z0-9._/-]+$/.test(normalized)
  ) return undefined;
  return normalized;
}

export const bridgeEnv = {
  supabaseUrl: () => resolveCanonicalSupabaseUrl(read("VITE_SUPABASE_URL"), read("NEXT_PUBLIC_SUPABASE_URL")),
  supabaseAnon: () => read("VITE_SUPABASE_PUBLISHABLE_KEY") || read("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") || read("SUPABASE_PUBLISHABLE_KEY") || read("VITE_SUPABASE_ANON_KEY"),
  supabaseService: () => read("SUPABASE_SECRET_KEY") || read("SUPABASE_SERVICE_ROLE_KEY"),
  razorpayKeyId: () => read("RAZORPAY_KEY_ID"),
  razorpayKeySecret: () => read("RAZORPAY_KEY_SECRET"),
  razorpayWebhookSecret: () => read("RAZORPAY_WEBHOOK_SECRET"),
  storyConceptGstRateBps: () => { const raw=read("STORY_CONCEPT_GST_RATE_BPS"); if(!raw) return undefined; const value=Number(raw); return Number.isInteger(value)&&value>=0&&value<=10000?value:undefined; },
  ociTenancyOcid: () => read("OCI_TENANCY_OCID"),
  ociUserOcid: () => read("OCI_USER_OCID"),
  ociFingerprint: () => read("OCI_FINGERPRINT"),
  ociPrivateKey: () => read("OCI_PRIVATE_KEY") || read("PRIVATE_KEY"),
  ociRegion: () => read("OCI_REGION"),
  ociNamespace: () => read("OCI_NAMESPACE"),
  ociBucket: () => read("OCI_BUCKET_NAME"),
  ociRecoveryBucket: () => read("OCI_RECOVERY_BUCKET_NAME"),
  ociPrimaryPrefix: () => objectPrefix("OCI_PRIMARY_PREFIX", "bridge-dit/"),
  ociRecoveryPrefix: () => objectPrefix("OCI_RECOVERY_PREFIX", "bridge-dit-recovery/"),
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
    // Primary and Recovery may share one bucket; separate object-name prefixes
    // provide the isolation boundary for the approved Testing configuration.
    ociRecovery: Boolean(
      bridgeEnv.ociBucket() &&
        bridgeEnv.ociRecoveryBucket() &&
        bridgeEnv.ociPrimaryPrefix() &&
        bridgeEnv.ociRecoveryPrefix() &&
        bridgeEnv.ociPrimaryPrefix() !== bridgeEnv.ociRecoveryPrefix(),
    ),
    mail: Boolean(bridgeEnv.smtpHost() && bridgeEnv.smtpUser() && bridgeEnv.smtpPass()),
    hostingerIncomingWebhook: Boolean(bridgeEnv.hostingerIncomingWebhookSecret()),
  };
}
