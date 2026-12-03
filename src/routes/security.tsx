import { createFileRoute, Link } from "@tanstack/react-router";
export const Route = createFileRoute("/security")({ component: Security });
function Security() {
  return <main className="min-h-screen bg-white px-5 py-12 text-fg sm:px-6"><article className="mx-auto max-w-3xl space-y-6 rounded-3xl border border-line bg-surface p-7 sm:p-10">
    <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
    <p className="text-xs font-semibold uppercase tracking-wider text-muted">StreamVista OPC Pvt Ltd. · Crayons Bridge</p>
    <h1 className="font-display text-4xl font-semibold">Security &amp; Responsible Disclosure</h1>
    <div className="rounded-xl border border-amber-500/40 bg-amber-50 p-4 text-sm text-amber-900"><strong>Publication gate — security contact confirmation pending.</strong><p className="mt-1">This operational draft is not a security certification or a promise of response time, reward or safe harbour.</p></div>
    <section className="space-y-3 text-sm leading-7 text-muted"><h2 className="font-semibold text-fg">Report a vulnerability</h2><p>Use the published Contact page and identify the message as “Security Report”. Include the affected page or feature, a concise impact statement, reproducible steps and a safe proof of concept. Do not include credentials, secrets or real user data.</p>
    <h2 className="font-semibold text-fg">Testing boundaries</h2><p>Do not access, alter, download or retain another user's data; disrupt service; conduct denial-of-service testing; use social engineering; or exploit beyond what is necessary to demonstrate the issue safely. Stop testing once impact is established and report it privately.</p>
    <h2 className="font-semibold text-fg">Handling</h2><p>We assess reports as resources permit. Do not publicly disclose an unremediated issue or personal data. Acknowledgement and remediation timelines are not guaranteed by this draft.</p></section>
    <p className="border-t border-line pt-5 text-xs text-muted">Last updated: 3 December 2026.</p>
  </article></main>;
}