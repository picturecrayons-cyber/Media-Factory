import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  listBuyerNetworkProspects,
  updateBuyerNetworkProspect,
} from "@/lib/bridge/buyer-network";

const PAGE_SIZE = 25;
type VerificationFilter = "ALL" | typeof VERIFICATION[number];
type PipelineFilter = "ALL" | typeof PIPELINE[number];
const VERIFICATION = ["UNVERIFIED", "RESEARCHING", "VERIFIED", "REJECTED"] as const;
const PIPELINE = ["IMPORTED", "RESEARCHING", "CONTACTED", "APPLIED", "ACTIVE", "INACTIVE", "REJECTED"] as const;

type Prospect = {
  id: string; name: string; source_description: string; source_categories: string[];
  source_additional_category_count: number; official_website: string | null;
  headquarters_country: string | null; buyer_type: string | null;
  territories: string[]; preferred_languages: string[]; licensing_models: string[];
  public_contact_email: string | null; public_contact_url: string | null;
  verification_status: typeof VERIFICATION[number]; prospect_status: typeof PIPELINE[number];
  verification_notes: string | null; source_reference: string | null; updated_at: string;
};

function Badge({ children }: { children: string }) {
  return <span className="rounded-full border border-line px-2 py-1 text-[11px] text-muted">{children}</span>;
}

export function BuyerNetworkDesk() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [verification, setVerification] = useState<VerificationFilter>("ALL");
  const [pipeline, setPipeline] = useState<PipelineFilter>("ALL");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [verificationEvidenceUrl, setVerificationEvidenceUrl] = useState("");
  const [verificationEdit, setVerificationEdit] = useState<Prospect["verification_status"]>("UNVERIFIED");
  const [pipelineEdit, setPipelineEdit] = useState<Prospect["prospect_status"]>("IMPORTED");
  const [website, setWebsite] = useState("");
  const [country, setCountry] = useState("");
  const [buyerType, setBuyerType] = useState("");
  const [territories, setTerritories] = useState("");
  const [languages, setLanguages] = useState("");
  const [licensingModels, setLicensingModels] = useState("");
  const [publicEmail, setPublicEmail] = useState("");
  const [contactUrl, setContactUrl] = useState("");
  const query = useQuery({
    queryKey: ["bridge-buyer-prospects", search, verification, pipeline, page],
    queryFn: () => listBuyerNetworkProspects({ data: {
      search, verificationStatus: verification, prospectStatus: pipeline, limit: PAGE_SIZE, offset: page * PAGE_SIZE,
    } }),
  });
  const mutation = useMutation({
    mutationFn: updateBuyerNetworkProspect,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["bridge-buyer-prospects"] });
      setSelected(null);
    },
  });
  const rows = (query.data?.prospects ?? []) as Prospect[];
  const selectedRow = useMemo(() => rows.find(row => row.id === selected) ?? null, [rows, selected]);

  return <section className="space-y-4">
    <header className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">Internal business development</p>
          <h3 className="mt-1 font-display text-2xl font-semibold">Buyer Network</h3>
          <p className="mt-1 text-sm text-muted">Private prospect directory · 179 imported Filmhub channel partners</p>
        </div>
        <Badge>Admin only</Badge>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <label className="sm:col-span-1"><span className="mb-1 block text-xs text-muted">Search companies</span>
          <input value={search} onChange={event => {setSearch(event.target.value);setPage(0);}} placeholder="Company name or description" className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm" />
        </label>
        <label><span className="mb-1 block text-xs text-muted">Verification</span>
          <select value={verification} onChange={event=>{setVerification(event.target.value as VerificationFilter);setPage(0);}} className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
            <option value="ALL">All verification states</option>{VERIFICATION.map(value=><option key={value}>{value}</option>)}
          </select>
        </label>
        <label><span className="mb-1 block text-xs text-muted">Pipeline</span>
          <select value={pipeline} onChange={event=>{setPipeline(event.target.value as PipelineFilter);setPage(0);}} className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
            <option value="ALL">All pipeline states</option>{PIPELINE.map(value=><option key={value}>{value}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-3 flex items-center justify-between text-xs text-muted">
        <span>{query.data?.total ?? 0} prospects · page {page+1}</span>
        <span>Research directory only — not registered buyers or title access</span>
      </div>
    </header>

    {query.isLoading ? <div className="rounded-xl border border-line p-6 text-sm text-muted">Loading prospects…</div>
      : query.isError ? <div className="rounded-xl border border-line p-6 text-sm">Unable to load Buyer Network: {String(query.error)}</div>
      : <div className="grid gap-3 xl:grid-cols-[minmax(0,1.3fr)_minmax(320px,.7fr)]">
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          {rows.length ? rows.map(row=><button key={row.id} type="button" onClick={()=>{setSelected(row.id);setNotes(row.verification_notes??"");setVerificationEvidenceUrl("");setVerificationEdit(row.verification_status);setPipelineEdit(row.prospect_status);setWebsite(row.official_website??"");setCountry(row.headquarters_country??"");setBuyerType(row.buyer_type??"");setTerritories(row.territories.join(", "));setLanguages(row.preferred_languages.join(", "));setLicensingModels(row.licensing_models.join(", "));setPublicEmail(row.public_contact_email??"");setContactUrl(row.public_contact_url??"");}}
            className={"block w-full border-b border-line p-4 text-left last:border-0 hover:bg-elevated "+(selected===row.id?"bg-elevated":"")}>
            <div className="flex flex-wrap items-start justify-between gap-2"><span className="font-medium">{row.name}</span><span className="flex flex-wrap gap-1"><Badge>{row.verification_status}</Badge><Badge>{row.prospect_status}</Badge></span></div>
            <p className="mt-1 line-clamp-2 text-xs text-muted">{row.source_description || "No source description supplied."}</p>
            <div className="mt-2 flex flex-wrap gap-1">{(row.source_categories??[]).slice(0,4).map(category=><Badge key={category}>{category}</Badge>)}</div>
          </button>) : <div className="p-6 text-sm text-muted">No matching prospects.</div>}
          <div className="flex items-center justify-between border-t border-line p-3">
            <Button size="sm" variant="outline" disabled={page===0} onClick={()=>setPage(value=>Math.max(0,value-1))}>Previous</Button>
            <Button size="sm" variant="outline" disabled={rows.length<PAGE_SIZE} onClick={()=>setPage(value=>value+1)}>Next</Button>
          </div>
        </div>

        <aside className="rounded-2xl border border-line bg-surface p-4">
          {selectedRow ? <>
            <h4 className="font-display text-xl font-semibold">{selectedRow.name}</h4>
            <p className="mt-1 text-xs text-muted">Source: Filmhub Channel Partners catalogue</p>
            <p className="mt-3 text-sm">{selectedRow.source_description}</p>
            <div className="mt-3 space-y-2 text-xs">
              <p>Website: {selectedRow.official_website || "Not researched"}</p>
              <p>Country: {selectedRow.headquarters_country || "Not researched"}</p>
              <p>Buyer type: {selectedRow.buyer_type || "Not researched"}</p>
              <p>Public contact: {selectedRow.public_contact_email || "Not researched"}</p>
            </div>
            <label className="mt-4 block text-xs text-muted">Verification status
              <select value={verificationEdit} onChange={event=>setVerificationEdit(event.target.value as Prospect["verification_status"])} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
                {VERIFICATION.map(value=><option key={value}>{value}</option>)}
              </select>
            </label>
            <label className="mt-3 block text-xs text-muted">Verification evidence URL (required for VERIFIED)\n              <input value={verificationEvidenceUrl} onChange={event=>setVerificationEvidenceUrl(event.target.value)} placeholder="https://official-source-or-document…" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm" />\n            </label>\n            <label className="mt-3 block text-xs text-muted">Business pipeline
              <select value={pipelineEdit} onChange={event=>setPipelineEdit(event.target.value as Prospect["prospect_status"])} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
                {PIPELINE.map(value=><option key={value}>{value}</option>)}
              </select>
            </label>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <label className="text-xs text-muted">Official website<input value={website} onChange={e=>setWebsite(e.target.value)} placeholder="https://…" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm"/></label>
              <label className="text-xs text-muted">Headquarters country<input value={country} onChange={e=>setCountry(e.target.value)} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm"/></label>
              <label className="text-xs text-muted">Buyer type<input value={buyerType} onChange={e=>setBuyerType(e.target.value)} placeholder="OTT / TV / Distributor…" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm"/></label>
              <label className="text-xs text-muted">Public business email<input value={publicEmail} onChange={e=>setPublicEmail(e.target.value)} placeholder="business@company.com" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm"/></label>
              <label className="text-xs text-muted">Public contact URL<input value={contactUrl} onChange={e=>setContactUrl(e.target.value)} placeholder="https://…" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm"/></label>
              <label className="text-xs text-muted">Territories<input value={territories} onChange={e=>setTerritories(e.target.value)} placeholder="India, Worldwide" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm"/></label>
              <label className="text-xs text-muted">Preferred languages<input value={languages} onChange={e=>setLanguages(e.target.value)} placeholder="Malayalam, Hindi" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm"/></label>
              <label className="text-xs text-muted">Licensing models<input value={licensingModels} onChange={e=>setLicensingModels(e.target.value)} placeholder="SVOD, AVOD, TVOD" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm"/></label>
            </div>
            <label className="mt-3 block text-xs text-muted">Internal research / verification notes
              <textarea value={notes} onChange={event=>setNotes(event.target.value)} maxLength={8000} rows={5} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm" />
            </label>
            <Button className="mt-3 w-full" disabled={mutation.isPending} onClick={()=>{
              mutation.mutate({data:{id:selectedRow.id,verificationStatus:verificationEdit,prospectStatus:pipelineEdit,verificationNotes:notes,verificationEvidenceUrl:verificationEvidenceUrl || undefined,officialWebsite:website,headquartersCountry:country,buyerType,territories:territories.split(",").map(v=>v.trim()).filter(Boolean),preferredLanguages:languages.split(",").map(v=>v.trim()).filter(Boolean),licensingModels:licensingModels.split(",").map(v=>v.trim()).filter(Boolean),publicContactEmail:publicEmail,publicContactUrl:contactUrl}});
            }}>{mutation.isPending?"Saving…":"Save prospect"}</Button>
            {mutation.isError?<p className="mt-2 text-xs text-red-500">{String(mutation.error)}</p>:null}
          </> : <div className="py-8 text-sm text-muted">Select a prospect to review its source details and update its internal research status.</div>}
        </aside>
      </div>}
  </section>;
}
