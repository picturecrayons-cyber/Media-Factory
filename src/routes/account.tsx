import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { requestEmailVerification } from "@/lib/bridge/profiles";
import { supabase } from "@/lib/supabase";

export const Route = createFileRoute("/account")({ component: Account });

type FactorSummary = { id: string; status: string; friendly_name?: string };

function Account() {
  return (
    <RequireBridge>
      {(actor) => (
        <BridgeShell actor={actor} title="Account">
          <div className="max-w-2xl space-y-8">
            <section>
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Profile</p>
              <p className="mt-2 text-sm text-muted">Your Bridge account details and verification status.</p>
              <div className="mt-4 divide-y divide-line border-y border-line">
                <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]"><span className="text-sm text-muted">Email</span><span className="text-sm font-medium">{actor.email}</span></div>
                <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]"><span className="text-sm text-muted">Account</span><span className="text-sm font-medium">{actor.accountType.replaceAll("_", " ")}</span></div>
                <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]"><span className="text-sm text-muted">Organization</span><span className="text-sm font-medium">{actor.organizationName ?? "—"}</span></div>
                <div className="grid gap-1 py-4 sm:grid-cols-[140px_1fr]"><span className="text-sm text-muted">Verification</span><span className="text-sm font-medium">{actor.emailVerified ? "Verified" : "Verification required"}</span></div>
              </div>
              {!actor.emailVerified ? <div className="mt-5"><ResendVerify /></div> : null}
            </section>
            <MfaPanel />
            <Link to="/" className="inline-block text-sm font-medium text-accent hover:text-accent-strong">Back to Bridge</Link>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function MfaPanel() {
  const [factors, setFactors] = useState<FactorSummary[]>([]);
  const [aal, setAal] = useState("unknown");
  const [factorId, setFactorId] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [qrCode, setQrCode] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refreshState() {
    setError("");
    const [factorResult, assuranceResult] = await Promise.all([
      supabase.auth.mfa.listFactors(),
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    ]);
    if (factorResult.error) throw factorResult.error;
    if (assuranceResult.error) throw assuranceResult.error;
    setFactors(factorResult.data.totp.map((f) => ({ id: f.id, status: f.status, friendly_name: f.friendly_name })));
    setAal(assuranceResult.data.currentLevel ?? "unknown");
    const preferred = factorResult.data.totp.find((f) => f.status === "verified") ?? factorResult.data.totp[0];
    if (preferred) setFactorId(preferred.id);
  }

  useEffect(() => {
    void refreshState().catch((e) => setError(e instanceof Error ? e.message : "Could not load MFA status."));
  }, []);

  async function startEnrollment() {
    setBusy(true); setError(""); setQrCode(""); setSecret(""); setChallengeId(""); setCode("");
    try {
      const enrolled = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Bridge Founder Authenticator" });
      if (enrolled.error) throw enrolled.error;
      setFactorId(enrolled.data.id);
      setQrCode(enrolled.data.totp.qr_code);
      setSecret(enrolled.data.totp.secret);
      const challenge = await supabase.auth.mfa.challenge({ factorId: enrolled.data.id });
      if (challenge.error) throw challenge.error;
      setChallengeId(challenge.data.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "MFA enrollment could not start.");
    } finally { setBusy(false); }
  }

  async function startChallenge() {
    if (!factorId) return;
    setBusy(true); setError(""); setChallengeId(""); setCode("");
    try {
      const challenge = await supabase.auth.mfa.challenge({ factorId });
      if (challenge.error) throw challenge.error;
      setChallengeId(challenge.data.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "MFA challenge could not start.");
    } finally { setBusy(false); }
  }

  async function verifyCode() {
    if (!factorId || !challengeId || !/^\d{6,8}$/.test(code.trim())) {
      setError("Enter the current 6–8 digit code from your authenticator app.");
      return;
    }
    setBusy(true); setError("");
    try {
      const verified = await supabase.auth.mfa.verify({ factorId, challengeId, code: code.trim() });
      if (verified.error) throw verified.error;
      await supabase.auth.refreshSession();
      await refreshState();
      setQrCode(""); setSecret(""); setChallengeId(""); setCode("");
      toast.success("Authenticator verified for this account.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The authenticator code could not be verified.");
    } finally { setBusy(false); }
  }

  const verifiedFactor = factors.find((f) => f.status === "verified");
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Account security</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Authenticator (TOTP)</h2>
        <p className="mt-2 text-sm text-muted">Super Admin actions require a verified second factor and an AAL2 session.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>Session assurance: <strong>{aal.toUpperCase()}</strong></span>
        <span>Authenticator: <strong>{verifiedFactor ? "Verified" : "Not verified"}</strong></span>
      </div>
      {!verifiedFactor ? (
        <Button type="button" disabled={busy} onClick={() => void startEnrollment()}>{busy ? "Starting…" : "Set up authenticator"}</Button>
      ) : aal !== "aal2" ? (
        <Button type="button" disabled={busy} variant="outline" onClick={() => void startChallenge()}>{busy ? "Starting…" : "Verify authenticator for this session"}</Button>
      ) : <p className="text-sm font-semibold text-emerald-600">AAL2 is active for this session.</p>}
      {qrCode ? (
        <div className="space-y-2 rounded-xl border border-line p-4">
          <p className="text-sm font-medium">Scan this QR code with your authenticator app</p>
          <img src={qrCode} alt="Authenticator enrollment QR code" className="h-48 w-48 bg-white p-2" />
          <p className="text-xs text-muted">If scanning is unavailable, enter this setup key manually:</p>
          <code className="block break-all rounded bg-elevated p-3 text-sm">{secret}</code>
          <p className="text-xs text-muted">Keep the setup key private. Never send it or your one-time codes to anyone.</p>
        </div>
      ) : null}
      {challengeId ? (
        <div className="space-y-2">
          <label className="block text-sm font-medium" htmlFor="bridge-mfa-code">Current authenticator code</label>
          <input id="bridge-mfa-code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))} className="h-11 w-full rounded-xl border border-line bg-elevated px-3 text-sm" />
          <Button type="button" disabled={busy || code.length < 6} onClick={() => void verifyCode()}>{busy ? "Verifying…" : "Verify and enable AAL2"}</Button>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-accent">{error}</p> : null}
      <p className="text-xs text-muted">A verified factor does not by itself prove this session is AAL2; complete the verification challenge after signing in when prompted.</p>
    </section>
  );
}

function ResendVerify() {
  const mut = useMutation({
    mutationFn: () => requestEmailVerification(),
    onSuccess: () => toast("Verification mail requested"),
    onError: (err) => toast(err instanceof Error ? err.message : "Mail is not configured"),
  });
  return <Button type="button" variant="outline" disabled={mut.isPending} onClick={() => mut.mutate()}>{mut.isPending ? "Sending…" : "Send verification mail"}</Button>;
}
