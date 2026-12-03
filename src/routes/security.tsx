import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { claimFounderSuperAdmin } from "@/lib/bridge/user-management";
import type { BridgeActor } from "@/lib/bridge/session";
import { supabase } from "@/lib/supabase";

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
          <SecurityBody actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function SecurityBody({ actor }: { actor: BridgeActor }) {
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
  const [claimMessage, setClaimMessage] = useState<string | null>(null);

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
      friendlyName: `Crayons Bridge authenticator ${crypto.randomUUID().slice(0, 8)}`,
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

    setCode("");
    setQrCode(null);
    setSecret(null);
    setChallengeId(null);
    setChallengeFactorId(null);
    const refreshed = await supabase.auth.refreshSession();
    if (refreshed.error) throw refreshed.error;
    await refreshStatus();
  }

  const verifiedFactor = factors.find((factor) => factor.status === "verified") ?? null;
  const aal2Verified = currentLevel === "aal2";

  return (
    <div className="max-w-3xl space-y-6">
      <section className="border border-line p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Sign-in protection</p>
        <h2 className="mt-2 font-display text-xl font-semibold">Authenticator (TOTP)</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Use an authenticator app to add a second sign-in factor. Super Admin pages require AAL2
          for the active session; a saved factor alone is not enough until you verify a code.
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
            AAL2 verified for this session. Administrative controls can now check this signed-in session.
          </p>
        ) : null}
        {aal2Verified && actor.founderIdentity === true && actor.accountType === "studio" && actor.internalRole === null ? (
          <div className="mt-5 space-y-3 border border-line p-4">
            <p className="text-sm font-semibold">Founder access activation</p>
            <p className="text-sm leading-relaxed text-muted">
              Your Studio profile and organization ownership will remain unchanged. This explicit action
              adds the separate Super Admin capability and records the claim in the Bridge audit log.
            </p>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void run(async () => {
                const result = await claimFounderSuperAdmin({ data: {} });
                if (!result.ok) throw new Error("Founder Super Admin claim was not confirmed.");
                setClaimMessage(result.alreadyActive
                  ? "Super Admin access is already active."
                  : "Super Admin access activated. Opening the administrative desk…");
                window.location.assign("/dashboard");
              })}
            >
              {busy ? "Activating…" : "Activate Super Admin access"}
            </Button>
            {claimMessage ? <p role="status" className="text-sm text-muted">{claimMessage}</p> : null}
          </div>
        ) : null}
        {actor.founderIdentity === true && actor.internalRole === "super_admin" ? (
          <p role="status" className="mt-5 border border-line p-3 text-sm font-semibold">
            Founder Super Admin capability is active. Your Studio account type is preserved.
          </p>
        ) : null}
      </section>
      <p className="text-xs leading-relaxed text-muted">
        Authenticator enrollment alone does not grant a role. Only the exact verified founder Studio identity,
        after a successful AAL2 challenge, can explicitly activate the separate Super Admin capability.
        Studio organization and title ownership remain unchanged; this action does not approve title rights or publication.
      </p>
    </div>
  );
}
