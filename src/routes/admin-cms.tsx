import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { SaveEditActions } from "@/components/bridge/save-edit-actions";
import { getPublicSiteContent, updateHomepageContent } from "@/lib/bridge/site-content";
import { getLoopHomeEditorial, updateLoopHomeEditorial, type LoopHomeEditorialConfig } from "@/lib/bridge/loop-home-editorial";

export const Route = createFileRoute("/admin-cms")({ component: BridgeCms });

function BridgeCms() {
  return (
    <RequireBridge allow="internal">
      {(actor) => {
        const isAdmin = actor.internalRole === "admin" || actor.internalRole === "super_admin";
        return (
          <BridgeShell actor={actor} title="Website CMS">
            {isAdmin ? <><CmsEditor /><LoopHomeEditorialEditor /></> : (
              <section className="rounded-3xl border border-line bg-surface p-8">
                <h2 className="font-display text-2xl font-semibold">Admin access required</h2>
                <p className="mt-2 text-sm text-muted">Public website content is restricted to Bridge administrators.</p>
              </section>
            )}
          </BridgeShell>
        );
      }}
    </RequireBridge>
  );
}

function CmsEditor() {
  const contentQ = useQuery({ queryKey: ["bridge-site-content"], queryFn: () => getPublicSiteContent() });
  const [form, setForm] = useState({
    heroTitle: "", heroBody: "", workflowHeading: "", audienceHeading: "", finalCtaHeading: "",
  });
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!contentQ.data) return;
    setForm({
      heroTitle: contentQ.data.heroTitle,
      heroBody: contentQ.data.heroBody,
      workflowHeading: contentQ.data.workflowHeading,
      audienceHeading: contentQ.data.audienceHeading,
      finalCtaHeading: contentQ.data.finalCtaHeading,
    });
  }, [contentQ.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      await updateHomepageContent({ data: form });
      await contentQ.refetch();
      setStatus("Homepage content saved.");
      setEditing(false);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save homepage content.");
    } finally {
      setSaving(false);
    }
  }

  if (contentQ.isPending) return <p className="text-sm text-muted">Loading website content…</p>;
  if (contentQ.isError) return <p className="text-sm text-accent">Website CMS is unavailable until its database migration is applied.</p>;

  const fields = [
    ["heroTitle", "Hero title", 120],
    ["heroBody", "Hero description", 280],
    ["workflowHeading", "Workflow heading", 100],
    ["audienceHeading", "Audience heading", 100],
    ["finalCtaHeading", "Final CTA heading", 120],
  ] as const;

  return (
    <form onSubmit={(e) => void save(e)} className="max-w-3xl rounded-3xl border border-line bg-surface p-6 sm:p-8">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Public website</p>
      <h2 className="mt-1 font-display text-3xl font-semibold">Homepage content</h2>
      <p className="mt-2 text-sm text-muted">Minimal copy controls only. Brand, workflow logic, auth and operational claims remain code-controlled.</p>
      <div className="mt-7 space-y-5">
        {fields.map(([key, label, max]) => (
          <label key={key} className="block text-sm font-medium">
            {label}
            {key === "heroBody" ? (
              <textarea required maxLength={max} rows={4} value={form[key]} onChange={(e) => setForm((v) => ({ ...v, [key]: e.target.value }))} disabled={!editing} className="mt-2 w-full rounded-xl border border-line-strong bg-elevated px-3 py-3 disabled:opacity-70" />
            ) : (
              <input required maxLength={max} value={form[key]} onChange={(e) => setForm((v) => ({ ...v, [key]: e.target.value }))} disabled={!editing} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3 disabled:opacity-70" />
            )}
          </label>
        ))}
      </div>
      {status ? <p role="status" className="mt-5 text-sm text-muted">{status}</p> : null}
      <div className="mt-6 flex items-center gap-3">
        <SaveEditActions editing={editing} saving={saving} saveLabel="Save homepage" onEdit={() => setEditing(true)} />
        <a href="/" target="_blank" rel="noreferrer" className="text-sm font-semibold text-accent hover:underline">View public site ↗</a>
      </div>
    </form>
  );
}


function LoopHomeEditorialEditor() {
  const configQ = useQuery({ queryKey: ["loop-home-editorial"], queryFn: () => getLoopHomeEditorial() });
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (configQ.data) setDraft(JSON.stringify(configQ.data, null, 2));
  }, [configQ.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      const config = JSON.parse(draft) as LoopHomeEditorialConfig;
      await updateLoopHomeEditorial({ data: config });
      await configQ.refetch();
      setStatus("Loop Home editorial settings saved. Only currently Bridge-authorised public titles are accepted.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save Loop Home settings.");
    } finally {
      setSaving(false);
    }
  }

  if (configQ.isPending) return <p className="mt-8 text-sm text-muted">Loading Loop Home editorial settings…</p>;
  if (configQ.isError) return <p className="mt-8 text-sm text-accent">Loop Home editorial settings are unavailable until the Testing migration is applied.</p>;

  return (
    <form onSubmit={(e) => void save(e)} className="mt-8 max-w-3xl rounded-3xl border border-line bg-surface p-6 sm:p-8">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Loop · Editorial</p>
      <h2 className="mt-1 font-display text-2xl font-semibold">Home page shelves</h2>
      <p className="mt-2 text-sm text-muted">Choose hero and shelf ordering for titles already approved in Bridge. This does not grant rights, publish a title, or grant playback. Revoked or expired titles are removed automatically when the public catalogue is read.</p>
      <label className="mt-5 block text-sm font-medium">
        Editorial configuration (JSON)
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={16} spellCheck={false} className="mt-2 w-full rounded-xl border border-line-strong bg-elevated px-3 py-3 font-mono text-xs" />
      </label>
      <p className="mt-2 text-xs text-muted">Shelf kinds: recent, genre, language, title_ids. Use title slugs for hero and title_ids selections. Do not use Trending or Top 10 without verified ranking data.</p>
      {status ? <p role="status" className="mt-4 text-sm text-muted">{status}</p> : null}
      <div className="mt-5"><button type="submit" disabled={saving} className="rounded-xl bg-accent px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save Loop Home settings"}</button></div>
    </form>
  );
}
