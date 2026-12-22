import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { sendEmailOtp, verifyEmailOtp } from "@/lib/auth/client";
import { resolvePostLoginDestination } from "@/lib/auth/sign-in-gate";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { getBridgeSession } from "@/lib/bridge/session";

export const Route = createFileRoute("/login")({ component: Login });

function isSafeRedirect(url: string | null): boolean {
  return Boolean(url && url.startsWith("/") && !url.startsWith("//") && !url.includes("://"));
}

function friendlyAuthError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/expired|invalid/i.test(message)) return "That code is invalid or expired. Request a new code and try again.";
  if (/rate|too many/i.test(message)) return "Too many attempts. Please wait before requesting another code.";
  if (/fetch|network/i.test(message)) return "Network failure. Check the connection and try again.";
  if (/configuration|supabase/i.test(message)) return "Email sign-in is not configured for this Preview environment.";
  return message || "Email sign-in failed. Please try again.";
}

function Login() {
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);

  useEffect(() => {
    if (isPending || !user) return;
    void getBridgeSession()
      .then((session) => {
        const next = typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("next")
          : null;
        const destination = resolvePostLoginDestination({ next, sessionHome: session.home });
        void navigate({ to: destination });
      })
      .catch(() => void navigate({ to: "/onboarding" }));
  }, [isPending, user, navigate]);

  async function requestCode(targetEmail: string) {
    await sendEmailOtp(targetEmail);
    setStep("code");
    setCode("");
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const targetEmail = email.trim().toLowerCase();

    try {
      if (step === "email") {
        if (!targetEmail) throw new Error("Enter a valid email address.");
        await requestCode(targetEmail);
      } else {
        if (!/^\d{6}$/.test(code)) throw new Error("Enter the six-digit code from your email.");
        await verifyEmailOtp(targetEmail, code);
        const session = await getBridgeSession().catch(() => null);
        const next = typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("next")
          : null;
        window.location.assign(resolvePostLoginDestination({ next, sessionHome: session?.home }));
      }
    } catch (authError) {
      setError(friendlyAuthError(authError));
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    setError(null);
    setResendBusy(true);
    try {
      await requestCode(email.trim().toLowerCase());
    } catch (authError) {
      setError(friendlyAuthError(authError));
    } finally {
      setResendBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-bg p-6">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border border-line bg-surface p-7 shadow-sm">
        <div className="flex flex-col items-center text-center">
          <BrandMark />
          <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-fg">Sign in</h1>
          <p className="mt-1 text-sm text-muted">
            {step === "email" ? "We’ll send a six-digit code to your email." : `Code sent to ${email}.`}
          </p>
        </div>

        <form className="space-y-4" onSubmit={(event) => void onSubmit(event)}>
          <label className="block text-sm font-medium text-fg">
            Email
            <input
              required
              disabled={step === "code"}
              autoComplete="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5 text-sm text-fg placeholder:text-faint transition focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-70"
            />
          </label>

          {step === "code" ? (
            <label className="block text-sm font-medium text-fg">
              Six-digit code
              <input
                required
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5 text-center text-lg tracking-[0.35em] text-fg placeholder:text-faint transition focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              />
            </label>
          ) : null}

          {error ? (
            <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400">
              {error}
            </div>
          ) : null}

          <Button type="submit" disabled={busy || resendBusy} className="h-11 w-full rounded-full font-semibold shadow-sm transition active:scale-[0.98]">
            {busy ? (step === "email" ? "Sending code…" : "Verifying…") : (step === "email" ? "Send code" : "Verify and sign in")}
          </Button>
        </form>

        {step === "code" ? (
          <div className="flex items-center justify-between border-t border-line pt-4 text-sm text-muted">
            <button type="button" onClick={() => { setStep("email"); setCode(""); setError(null); }} className="font-medium text-accent underline-offset-4 hover:underline">
              Change email
            </button>
            <button type="button" disabled={resendBusy} onClick={() => void resendCode()} className="font-medium text-accent underline-offset-4 hover:underline disabled:opacity-60">
              {resendBusy ? "Sending…" : "Resend code"}
            </button>
          </div>
        ) : null}
      </div>
    </main>
  );
}
