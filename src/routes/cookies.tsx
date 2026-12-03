import { createFileRoute, Link } from "@tanstack/react-router";
export const Route = createFileRoute("/cookies")({ component: Cookies });
function Cookies() {
  return <main className="min-h-screen bg-white px-5 py-12 text-fg sm:px-6"><article className="mx-auto max-w-3xl space-y-6 rounded-3xl border border-line bg-surface p-7 sm:p-10">
    <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
    <p className="text-xs font-semibold uppercase tracking-wider text-muted">StreamVista OPC Pvt Ltd. · Crayons Bridge</p>
    <h1 className="font-display text-4xl font-semibold">Cookie Notice</h1>
    <div className="rounded-xl border border-amber-500/40 bg-amber-50 p-4 text-sm text-amber-900"><strong>Publication gate — technical and legal review pending.</strong><p className="mt-1">This notice is an operational draft, not a cookie-consent mechanism. The exact cookies, analytics providers, retention periods and consent requirements must be verified before final publication.</p></div>
    <section className="space-y-3 text-sm leading-7 text-muted"><h2 className="font-semibold text-fg">Essential technologies</h2><p>Authentication, security, fraud prevention and workspace features may rely on cookies, local storage or similar browser technologies. Blocking these technologies may prevent sign-in or workspace features from working.</p>
    <h2 className="font-semibold text-fg">Analytics and diagnostics</h2><p>The service may use analytics and performance measurement tools to understand aggregate usage, diagnose errors and improve reliability. The final notice must identify the exact tools, data collected, purposes, retention and available controls after technical verification.</p>
    <h2 className="font-semibold text-fg">Your choices</h2><p>You can manage cookies and site storage through your browser settings. Browser-level controls may affect essential service functions. Where consent is legally required for non-essential technologies, an appropriate consent control must be implemented before those technologies are activated.</p></section>
    <p className="border-t border-line pt-5 text-xs text-muted">Last updated: 3 December 2026.</p>
  </article></main>;
}