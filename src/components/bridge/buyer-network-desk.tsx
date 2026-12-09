import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  listBuyerNetworkProspects,
  updateBuyerNetworkProspect,
  listBuyerClassificationCatalogs,
  saveBuyerProspectClassification,
} from "@/lib/bridge/buyer-network";

const PAGE_SIZE = 25;
const VERIFICATION = ["UNVERIFIED", "RESEARCHING", "VERIFIED", "REJECTED"] as const;
const PIPELINE = ["IMPORTED", "RESEARCHING", "CONTACTED", "APPLIED", "ACTIVE", "INACTIVE", "REJECTED"] as const;

type Assignment = { code: string; label: string; is_primary: boolean; classification_status: "PROPOSED" | "VERIFIED" | "REJECTED"; notes: string | null };
type Prospect = {
  id: string; name: string; source_description: string; source_categories: string[];
  source_additional_category_count: number; official_website: string | null;
  headquarters_country: string | null; buyer_type: string | null; buyer_class: string | null;
  territories: string[]; preferred_languages: string[]; licensing_models: string[];
  public_contact_email: string | null; public_contact_url: string | null;
  verification_status: typeof VERIFICATION[number]; prospect_status: typeof PIPELINE[number];
  verification_notes: string | null; verification_evidence_url: string | null;
  source_reference: string | null; updated_at: string;
  buyer_type_assignments: Assignment[]; buyer_class_assignments: Assignment[];
};

function Badge({ children }: { children: string }) {
  return <span className="rounded-full border border-line px-2 py-1 text-[11px] text-muted">{children}</span>;
}

export function BuyerNetworkDesk() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [verification, setVerification] = useState<"ALL" | typeof VERIFICATION[number]>("ALL");
  const [pipeline, setPipeline] = useState<"ALL" | typeof PIPELINE[number]>("ALL");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [verificationEvidenceUrl, setVerificationEvidenceUrl] = useState("");
  const [buyerTypeCodes, setBuyerTypeCodes] = useState<string[]>([]);
  const [primaryBuyerTypeCode, setPrimaryBuyerTypeCode] = useState("");
  const [buyerClassCode, setBuyerClassCode] = useState("");
  const [classificationStatus, setClassificationStatus] = useState<"PROPOSED" | "VERIFIED" | "REJECTED">("PROPOSED");
  const [classificationNotes, setClassificationNotes] = useState("");
  const catalogs = useQuery({
    queryKey: ["bridge-buyer-classification-catalogs"],
    queryFn: () => listBuyerClassificationCatalogs(),
  });
  const classificationMutation = useMutation({
    mutationFn: saveBuyerProspectClassification,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["bridge-buyer-prospects"] });
    },
  });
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
  const rows = useMemo(() => (query.data?.prospects ?? []) as Prospect[], [query.data?.prospects]);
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
          <select value={verification} onChange={event=>{setVerification(event.target.value as typeof verification);setPage(0);}} className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
            <option value="ALL">All verification states</option>{VERIFICATION.map(value=><option key={value}>{value}</option>)}
          </select>
        </label>
        <label><span className="mb-1 block text-xs text-muted">Pipeline</span>
          <select value={pipeline} onChange={event=>{setPipeline(event.target.value as typeof pipeline);setPage(0);}} className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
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
          {rows.length ? rows.map(row=><button key={row.id} type="button" onClick={()=>{setSelected(row.id);setNotes(row.verification_notes??"");setVerificationEvidenceUrl("");setBuyerTypeCodes((row.buyer_type_assignments??[]).map(a=>a.code));setPrimaryBuyerTypeCode(row.buyer_type_assignments?.find(a=>a.is_primary)?.code??"");setBuyerClassCode(row.buyer_class_assignments?.find(a=>a.is_primary)?.code??"");setClassificationStatus(row.buyer_type_assignments?.[0]?.classification_status??row.buyer_class_assignments?.[0]?.classification_status??"PROPOSED");setClassificationNotes(row.buyer_type_assignments?.[0]?.notes??row.buyer_class_assignments?.[0]?.notes??"");}}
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
              <p>Buyer type: {selectedRow.buyer_type || "Not classified"}</p>
              <p>Buyer class: {selectedRow.buyer_class || "Not classified"}</p>
              <p>Public contact: {selectedRow.public_contact_email || "Not researched"}</p>
            </div>
            <label className="mt-4 block text-xs text-muted">Verification status
              <select id="buyer-verification" defaultValue={selectedRow.verification_status} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
                {VERIFICATION.map(value=><option key={value}>{value}</option>)}
              </select>
            </label>
            <label className="mt-3 block text-xs text-muted">Verification evidence URL (required for VERIFIED)
              <input value={verificationEvidenceUrl} onChange={event=>setVerificationEvidenceUrl(event.target.value)} placeholder="https://official-source-or-document…" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm" />
            </label>
            <label className="mt-3 block text-xs text-muted">Business pipeline
              <select id="buyer-pipeline" defaultValue={selectedRow.prospect_status} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
                {PIPELINE.map(value=><option key={value}>{value}</option>)}
              </select>
            </label>
            <div className="mt-5 border-t border-line pt-4">
              <h5 className="font-semibold text-sm">Buyer Classification</h5>
              <p className="mt-1 text-xs text-muted">Classification is separate from prospect verification and does not create a registered Buyer account.</p>
              <label className="mt-3 block text-xs text-muted">Primary Buyer Type
                <select value={primaryBuyerTypeCode} onChange={event=>{const value=event.target.value;setPrimaryBuyerTypeCode(value);setBuyerTypeCodes(current=>value?[...new Set([...current,value])]:[]);}} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
                  <option value="">Select Buyer Type</option>
                  {(catalogs.data?.buyerTypes??[]).map((item:any)=><option key={item.code} value={item.code}>{item.label}</option>)}
                </select>
              </label>
              <div className="mt-3">
                <p className="mb-2 text-xs text-muted">Additional Buyer Types</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(catalogs.data?.buyerTypes??[]).filter((item:any)=>item.code!==primaryBuyerTypeCode).map((item:any)=><label key={item.code} className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={buyerTypeCodes.includes(item.code)} onChange={event=>setBuyerTypeCodes(current=>event.target.checked?[...new Set([...current,item.code])]:current.filter(code=>code!==item.code))} />
                    {item.label}
                  </label>)}
                </div>
              </div>
              <label className="mt-3 block text-xs text-muted">Buyer Class
                <select value={buyerClassCode} onChange={event=>setBuyerClassCode(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
                  <option value="">Select Buyer Class</option>
                  {(catalogs.data?.buyerClasses??[]).map((item:any)=><option key={item.code} value={item.code}>{item.label}</option>)}
                </select>
              </label>
              <label className="mt-3 block text-xs text-muted">Classification review status
                <select value={classificationStatus} onChange={event=>setClassificationStatus(event.target.value as typeof classificationStatus)} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm">
                  <option value="PROPOSED">Proposed</option><option value="VERIFIED">Verified</option><option value="REJECTED">Rejected</option>
                </select>
              </label>
              <label className="mt-3 block text-xs text-muted">Classification notes
                <textarea value={classificationNotes} onChange={event=>setClassificationNotes(event.target.value)} rows={2} maxLength={2000} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm" />
              </label>
              <Button className="mt-3 w-full" variant="outline" disabled={classificationMutation.isPending || catalogs.isLoading || !catalogs.data} onClick={()=>classificationMutation.mutate({data:{prospectId:selectedRow.id,buyerTypeCodes,primaryBuyerTypeCode:primaryBuyerTypeCode||null,buyerClassCode:buyerClassCode||null,classificationStatus,notes:classificationNotes}})}>
                {classificationMutation.isPending?"Saving classification…":"Save Buyer Type / Class"}
              </Button>
              {catalogs.isError?<p className="mt-2 text-xs text-red-500">Classification catalogues unavailable: {String(catalogs.error)}</p>:null}
              {classificationMutation.isError?<p className="mt-2 text-xs text-red-500">{String(classificationMutation.error)}</p>:null}
            </div>
            <label className="mt-3 block text-xs text-muted">Internal research / verification notes
              <textarea value={notes} onChange={event=>setNotes(event.target.value)} maxLength={8000} rows={5} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm" />
            </label>
            <Button className="mt-3 w-full" disabled={mutation.isPending} onClick={()=>{
              const verificationStatus=(document.getElementById("buyer-verification") as HTMLSelectElement).value as Prospect["verification_status"];
              const prospectStatus=(document.getElementById("buyer-pipeline") as HTMLSelectElement).value as Prospect["prospect_status"];
              mutation.mutate({data:{id:selectedRow.id,verificationStatus,prospectStatus,verificationNotes:notes,verificationEvidenceUrl:verificationEvidenceUrl||undefined}});
            }}>{mutation.isPending?"Saving…":"Save prospect"}</Button>
            {mutation.isError?<p className="mt-2 text-xs text-red-500">{String(mutation.error)}</p>:null}
          </> : <div className="py-8 text-sm text-muted">Select a prospect to review its source details and update its internal research status.</div>}
        </aside>
      </div>}
  </section>;
}
