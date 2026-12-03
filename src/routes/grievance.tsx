import { createFileRoute, Link } from "@tanstack/react-router";
export const Route = createFileRoute("/grievance")({ component: Grievance });
function Grievance() {
  return <main className="min-h-screen bg-white px-5 py-12 text-fg sm:px-6"><article className="mx-auto max-w-3xl space-y-6 rounded-3xl border border-line bg-surface p-7 sm:p-10">
    <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
    <p className="text-xs font-semibold uppercase tracking-wider text-muted">StreamVista OPC Pvt Ltd. · Crayons Bridge</p>
    <h1 className="font-display text-4xl font-semibold">Grievance Redressal</h1>
    <div className="rounded-xl border border-amber-500/40 bg-amber-50 p-4 text-sm text-amber-900"><strong>Publication gate — designated officer details require confirmation.</strong><p className="mt-1">We will not invent a grievance officer, postal address, telephone number or statutory response timeline. Qualified Indian legal counsel must determine which designations and disclosures apply.</p></div>
    <section className="space-y-3 text-sm leading-7 text-muted"><h2 className="font-semibold text-fg">How to raise a concern</h2><p>Use the published Contact page for account, workspace, rights, licensing, delivery, privacy or security concerns. Include your registered contact email, issue category, relevant title or transaction reference, approximate date and requested outcome. Do not send passwords, OTPs, payment credentials, film masters or unrelated identity documents.</p>
    <h2 className="font-semibold text-fg">Internal handling</h2><p>Complaints should be handled by personnel authorized for the subject matter. Legal evidence, confidential agreements, internal reviewer notes and approval controls must remain restricted to Internal Admin or specifically authorized reviewers.</p>
    <h2 className="font-semibold text-fg">Statutory details</h2><p>The designated grievance officer name, postal address, direct contact information, acknowledgement and resolution timelines must be added after legal review where required. This page does not claim statutory compliance or create an automated complaint tracking service.</p>
    <h2 className="font-semibold text-fg">Legal rights</h2><p>Nothing in this policy limits any remedy or right that cannot lawfully be excluded.</p></section>
    <p className="border-t border-line pt-5 text-xs text-muted">Last updated: 3 December 2026.</p>
  </article></main>;
}