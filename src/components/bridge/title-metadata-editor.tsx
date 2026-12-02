import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { updateTitle } from "@/lib/bridge/titles";
import { MASTER_LANGUAGES, type BridgeTitle, type MasterLanguage } from "@/lib/bridge/types";

type MetadataForm = {
  name: string;
  nameMl: string;
  synopsis: string;
  language: string;
  masterLanguage: string;
  year: string;
  runtimeMinutes: string;
  contentType: string;
};

function fromTitle(title: BridgeTitle): MetadataForm {
  return {
    name: title.name,
    nameMl: title.nameMl ?? "",
    synopsis: title.synopsis ?? "",
    language: title.language,
    masterLanguage: title.masterLanguage ?? "",
    year: title.year == null ? "" : String(title.year),
    runtimeMinutes: title.runtimeMinutes == null ? "" : String(title.runtimeMinutes),
    contentType: title.contentType,
  };
}

export function TitleMetadataEditor({ title, locked }: { title: BridgeTitle; locked: boolean }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<MetadataForm>(() => fromTitle(title));
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setForm(fromTitle(title));
    setSaved(false);
  }, [title.id, title.updatedAt]);

  const save = useMutation({
    mutationFn: () => updateTitle({
      data: {
        id: title.id,
        name: form.name.trim(),
        nameMl: form.nameMl.trim(),
        synopsis: form.synopsis.trim(),
        language: form.language.trim(),
        masterLanguage: form.masterLanguage ? form.masterLanguage as MasterLanguage : null,
        year: form.year.trim() ? Number(form.year) : null,
        runtimeMinutes: form.runtimeMinutes.trim() ? Number(form.runtimeMinutes) : null,
        contentType: form.contentType.trim(),
      },
    }),
    onSuccess: async () => {
      setSaved(true);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["bridge-title", title.id] }),
        queryClient.invalidateQueries({ queryKey: ["bridge-titles"] }),
      ]);
    },
  });

  function field<K extends keyof MetadataForm>(key: K, value: MetadataForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }

  const inputClass = "mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3 text-sm text-fg disabled:opacity-60";
  const labelClass = "block text-xs font-medium text-muted";

  return (
    <section className="mt-6 rounded-2xl border border-line bg-surface p-4 sm:p-5" aria-labelledby="title-metadata-editor">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="title-metadata-editor" className="font-semibold">Metadata & Credits</h3>
          <p className="mt-1 text-xs text-muted">Edit title metadata while the record is in an editable workflow stage.</p>
        </div>
        {locked ? <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">Read only</span> : null}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>Title name
          <input className={inputClass} value={form.name} maxLength={160} disabled={locked || save.isPending} onChange={(event) => field("name", event.target.value)} />
        </label>
        <label className={labelClass}>Original title
          <input className={inputClass} value={form.nameMl} maxLength={160} disabled={locked || save.isPending} onChange={(event) => field("nameMl", event.target.value)} />
        </label>
        <label className={labelClass}>Language
          <input className={inputClass} value={form.language} maxLength={40} disabled={locked || save.isPending} onChange={(event) => field("language", event.target.value)} />
        </label>
        <label className={labelClass}>Master language
          <select className={inputClass} value={form.masterLanguage} disabled={locked || save.isPending} onChange={(event) => field("masterLanguage", event.target.value)}>
            <option value="">Not set</option>
            {MASTER_LANGUAGES.map((language) => <option key={language} value={language}>{language}</option>)}
          </select>
        </label>
        <label className={labelClass}>Release year
          <input className={inputClass} type="number" min={1895} max={2100} value={form.year} disabled={locked || save.isPending} onChange={(event) => field("year", event.target.value)} />
        </label>
        <label className={labelClass}>Runtime (minutes)
          <input className={inputClass} type="number" min={1} max={600} value={form.runtimeMinutes} disabled={locked || save.isPending} onChange={(event) => field("runtimeMinutes", event.target.value)} />
        </label>
        <label className={labelClass}>Content type
          <input className={inputClass} value={form.contentType} maxLength={80} disabled={locked || save.isPending} onChange={(event) => field("contentType", event.target.value)} />
        </label>
        <label className={labelClass}>Director / Producer credits
          <p className="mt-1 rounded-lg border border-line bg-elevated/50 px-3 py-2 text-xs text-muted">Credits are shown from the verified title record. Dedicated credit editing is not enabled in this workflow yet.</p>
        </label>
      </div>
      <label className={labelClass + " mt-3"}>Synopsis
        <textarea className="mt-1 min-h-28 w-full rounded-lg border border-line-strong bg-elevated p-3 text-sm text-fg disabled:opacity-60" value={form.synopsis} maxLength={4000} disabled={locked || save.isPending} onChange={(event) => field("synopsis", event.target.value)} />
      </label>
      {save.isError ? <p role="alert" className="mt-3 text-sm text-red-600">{save.error instanceof Error ? save.error.message : "Metadata could not be saved."}</p> : null}
      {saved && !save.isError ? <p role="status" className="mt-3 text-sm text-muted">Metadata saved to the Bridge title record.</p> : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="button" disabled={locked || save.isPending || !form.name.trim() || !form.language.trim() || !form.contentType.trim()} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save metadata"}
        </Button>
        {locked ? <span className="text-xs text-muted">Editing is disabled after the title leaves the editable preparation stages.</span> : null}
      </div>
    </section>
  );
}
