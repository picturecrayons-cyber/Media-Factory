import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { requiresInternalMfa } from "@/lib/auth/mfa-policy";

export const Route = createFileRoute("/security")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Security,
});

type TotpFactor = {
  id: string;
  status: string;
  friendly_name?: string | null;
};

function Security() {
  return (
    <RequireBridge>
      {(actor) => (
        <BridgeShell actor={actor} title="Account security">
          <SecurityBody internalRole={actor.internalRole} accountType={actor.accountType} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function SecurityBody({ internalRole, accountType }: { internalRole: string | null; accountType: string }) {
  const mfaRequired = requiresInternalMfa(internalRole);
  const roleLabel = internalRole?.replaceAll("_", " ") ?? null;
  const queryClient = useQueryClient();
  const [factors, setFactors] = useState<TotpFactor[]>([]);
  const [currentLevel, setCurrentLevel] = useState("unknown");
  const [nextLevel, setNextLevel] = useState("unknown");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [challengeFactorId, setChallengeFactorId] = useState<string | null>(null);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    const [factorResult, assuranceResult] = await Promise.all([
      supabase.auth.mfa.listFactors(),
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    ]);
    if (factorResult.error) throw factorResult.error;
    if (assuranceResult.error) throw assuranceResult.error;

    const totp = factorResult.data.totp ?? [];
    const verified = totp.find((factor) => factor.status === "verified") ?? null;
    setFactors(totp);
    setFactorId(verified?.id ?? null);
    setCurrentLevel(assuranceResult.data.currentLevel ?? "unknown");
    setNextLevel(assuranceResult.data.nextLevel ?? "unknown");
  }, []);

  useEffect(() => {
    let active = true;
    void refreshStatus()
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Could not read authenticator status.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [refreshStatus]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The security operation could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  async function beginEnrollment() {
    const enrollment = await supabase.auth.mfa.enroll({
      factorType: "totp",
      // A unique label allows an abandoned, unverified factor to be retried
      // without a Supabase friendly-name conflict.
      friendlyName: `Crayons Bridge authenticator ${crypto.randomUUID()}`,
    });
    if (enrollment.error) throw enrollment.error;
    if (!enrollment.data.id || !enrollment.data.totp?.qr_code || !enrollment.data.totp?.secret) {
      throw new Error("Supabase did not return the authenticator setup details.");
    }

    setFactorId(enrollment.data.id);
    setChallengeFactorId(enrollment.data.id);
    setQrCode(enrollment.data.totp.qr_code);
    setSecret(enrollment.data.totp.secret);

    const challenge = await supabase.auth.mfa.challenge({ factorId: enrollment.data.id });
    if (challenge.error) throw challenge.error;
    setChallengeId(challenge.data.id);
  }

  async function beginExistingChallenge() {
    if (!factorId) throw new Error("No verified authenticator is available.");
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error) throw challenge.error;
    setChallengeFactorId(factorId);
    setChallengeId(challenge.data.id);
  }

  async function verifyCode() {
    if (!challengeFactorId || !challengeId) {
      throw new Error("Start an authenticator challenge before entering the code.");
    }
    const normalizedCode = code.trim();
    if (!/^\d{6,8}$/.test(normalizedCode)) {
      throw new Error("Enter the current 6–8 digit authenticator code.");
    }
    const verification = await supabase.auth.mfa.verify({
      factorId: challengeFactorId,
      challengeId,
      code: normalizedCode,
    });
    if (verification.error) throw verification.error;

    // Refresh the cached AAL gate after Supabase upgrades this session to AAL2.
    // Without invalidation, navigation can reuse a stale AAL1 result.
    await queryClient.invalidateQueries({ queryKey: ["bridge-super-admin-aal"] });
    setCode("");
    setQrCode(null);
    setSecret(null);
    setChallengeId(null);
    setChallengeFactorId(null);
    await refreshStatus();
    await queryClient.invalidateQueries({ queryKey: ["bridge-super-admin-aal"] });
  }

  const verifiedFactor = factors.find((factor) => factor.status === "verified") ?? null;
  const aal2Verified = currentLevel === "aal2";

  return (
    <div className="max-w-3xl space-y-6">
      <section className="border border-line p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Sign-in protection</p>
        <h2 className="mt-2 font-display text-xl font-semibold">Authenticator (TOTP)</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {mfaRequired
            ? `Authenticator verification is mandatory for your ${roleLabel} internal role. Protected operations require AAL2 for the active session; enrolling a factor alone is not enough.`
            : `Authenticator setup is optional for your ${accountType.replaceAll("_", " ")} account. You can enable it for additional protection. If this account is later assigned a privileged internal role, AAL2 verification will be required for protected operations.`}
        </p>
        <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted">
          MFA policy: {mfaRequired ? "Required for privileged internal access" : "Optional for this account"}
        </p>

        {loading ? <p className="mt-4 text-sm text-muted">Checking authenticator status…</p> : null}
        {!loading ? (
          <div className="mt-4 space-y-2 text-sm">
            <p>Authenticator: <strong>{verifiedFactor ? "Enrolled" : "Not enrolled"}</strong></p>
            <p>Current session: <strong>{aal2Verified ? "AAL2 verified" : "AAL1"}</strong></p>
            <p>Next assurance level: <strong>{nextLevel}</strong></p>
            {verifiedFactor?.friendly_name ? <p className="text-muted">Factor: {verifiedFactor.friendly_name}</p> : null}
          </div>
        ) : null}

        {error ? <p role="alert" className="mt-4 text-sm text-accent">{error}</p> : null}

        {!loading && !challengeId && !aal2Verified ? (
          <div className="mt-5">
            {verifiedFactor ? (
              <Button type="button" disabled={busy} onClick={() => void run(beginExistingChallenge)}>
                {busy ? "Starting…" : "Verify authenticator for this session"}
              </Button>
            ) : (
              <Button type="button" disabled={busy} onClick={() => void run(beginEnrollment)}>
                {busy ? "Starting…" : "Set up authenticator"}
              </Button>
            )}
          </div>
        ) : null}

        {qrCode ? (
          <div className="mt-5 space-y-3 rounded-sm border border-line p-4">
            <p className="text-sm font-semibold">1. Scan this QR code in your authenticator app</p>
            <img src={qrCode} alt="Authenticator setup QR code" className="h-48 w-48 bg-white p-2" />
            <p className="text-xs text-muted">Or enter this setup key manually. Keep it private.</p>
            <code className="block break-all rounded-sm bg-bg p-3 text-sm">{secret}</code>
          </div>
        ) : null}

        {challengeId ? (
          <div className="mt-5 space-y-3 rounded-sm border border-line p-4">
            <label htmlFor="totp-code" className="block text-sm font-semibold">
              {qrCode ? "2. Enter the code shown by your authenticator" : "Enter the current authenticator code"}
            </label>
            <input
              id="totp-code"
              name="totp-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
              className="w-full max-w-xs rounded-sm border border-line bg-bg px-3 py-2 text-lg tracking-[0.25em]"
              placeholder="000000"
            />
            <Button type="button" disabled={busy || code.trim().length < 6} onClick={() => void run(verifyCode)}>
              {busy ? "Verifying…" : "Verify and activate"}
            </Button>
          </div>
        ) : null}

        {aal2Verified ? (
          <p role="status" className="mt-5 border border-line p-3 text-sm font-semibold">
            AAL2 verified for this session. Protected internal operations can now check this signed-in session.
          </p>
        ) : mfaRequired ? (
          <p role="status" className="mt-5 border border-line p-3 text-sm">
            AAL2 is required before privileged internal operations are available. Complete authenticator setup or verification above.
          </p>
        ) : null}
      </section>
      <p className="text-xs leading-relaxed text-muted">
        This page manages only the signed-in user’s Supabase Auth factor. Enrollment never grants an internal role,
        changes Studio ownership, or approves title rights or publication. Creator, Studio and Buyer accounts are not
        required to enroll unless they receive a privileged internal role.
      </p>
    </div>
  );
}
