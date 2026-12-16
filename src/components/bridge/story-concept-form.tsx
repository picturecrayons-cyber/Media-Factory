import { useMutation } from "@tanstack/react-query";
import { NetworkSubmissionResubmissionDesk } from "@/components/bridge/network-submission-resubmission";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createStoryConceptSubmission } from "@/lib/bridge/story-concept-api";
import { createNetworkSubmissionTestOrder, verifyNetworkSubmissionTestPayment } from "@/lib/bridge/payments";
import {
  createNetworkSubmissionPdfUpload,
  confirmNetworkSubmissionPdfUpload,
} from "@/lib/bridge/network-submission-documents";

const GENRES = ["Drama", "Thriller", "Comedy", "Romance", "Action", "Documentary", "Horror", "Family", "Crime", "Sci-Fi", "Period", "Other"];
const PLATFORMS = ["OTT", "Theatrical", "Broadcast", "Festival", "International", "Investor pitch"];
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const MAX_PDF_FILES = 10;
type RazorpayResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayCheckout = new (options: {
  key: string; amount: number; currency: string; order_id: string;
  name: string; description: string; notes?: Record<string, string>;
  handler: (response: RazorpayResponse) => void | Promise<void>;
  modal?: { ondismiss?: () => void };
}) => { open: () => void; on: (event: string, callback: (response: unknown) => void) => void };

async function loadRazorpayCheckout(): Promise<RazorpayCheckout> {
  const current = (window as Window & { Razorpay?: RazorpayCheckout }).Razorpay;
  if (current) return current;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Razorpay Checkout"));
    document.body.appendChild(script);
  });
  const loaded = (window as Window & { Razorpay?: RazorpayCheckout }).Razorpay;
  if (!loaded) throw new Error("Razorpay Checkout did not initialize");
  return loaded;
}

export function StoryConceptForm() {
  const [titleName, setTitleName] = useState("");
  const [logline, setLogline] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [language, setLanguage] = useState("Malayalam");
  const [genre, setGenre] = useState<string[]>([]);
  const [targetPlatforms, setTargetPlatforms] = useState<string[]>([]);
  const [estimatedBudgetRange, setEstimatedBudgetRange] = useState("");
  const [treatmentUrl, setTreatmentUrl] = useState("");
  const [screenplayUrl, setScreenplayUrl] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [uploadedNames, setUploadedNames] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [paying, setPaying] = useState(false);
  const [paymentVerified, setPaymentVerified] = useState(false);

  const mut = useMutation({
    mutationFn: () => createStoryConceptSubmission({ data: {
      titleName, logline, synopsis, language, genre, targetPlatforms,
      estimatedBudgetRange: estimatedBudgetRange || undefined,
      treatmentUrl: treatmentUrl || undefined,
      screenplayUrl: screenplayUrl || undefined,
    }}),
    onSuccess: async (result) => {
      const id = result.concept.id;
      setSubmissionId(id);
      toast("Private draft saved. You can now attach supporting PDFs.");
      if (selectedFiles.length) await uploadFiles(id, selectedFiles);
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Could not save concept draft"),
  });

  async function uploadFiles(id: string, files: File[]) {
    setUploading(true);
    const completed: string[] = [];
    const failed: string[] = [];
    try {
      for (const file of files) {
        try {
          const ticket = await createNetworkSubmissionPdfUpload({ data: {
            submissionId: id,
            fileName: file.name,
            byteSize: file.size,
            contentType: "application/pdf",
          }});
          const response = await fetch(ticket.uploadUrl, {
            method: ticket.method,
            headers: { "content-type": "application/pdf" },
            body: file,
            redirect: "error",
          });
          if (!response.ok) throw new Error(`OCI upload failed (${response.status})`);
          const verified = await confirmNetworkSubmissionPdfUpload({ data: {
            submissionId: id,
            objectKey: ticket.objectKey,
            fileName: file.name,
            byteSize: file.size,
          }});
          if (verified.verificationStatus !== "PENDING") {
            throw new Error("Document security review state was not pending as expected");
          }
          completed.push(`${file.name} · malware scan: ${verified.malwareScanStatus}`);
        } catch (error) {
          failed.push(file.name);
          console.error("Network submission PDF upload failed", error);
        }
      }
      setUploadedNames((current) => [...current, ...completed]);
      setSelectedFiles([]);
      if (failed.length) {
        toast(`${completed.length} PDF(s) uploaded. ${failed.length} failed; the draft is saved and can be retried.`);
      } else if (completed.length) {
        toast(`${completed.length} PDF(s) uploaded to private OCI storage. Automated scan results are recorded; manual review follows only for CLEAN files.`);
      }
    } finally {
      setUploading(false);
    }
  }

  async function startTestCheckout() {
    if (!submissionId || paying || paymentVerified) return;
    setPaying(true);
    try {
      const order = await createNetworkSubmissionTestOrder({ data: { submissionId } });
      const Razorpay = await loadRazorpayCheckout();
      const checkout = new Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        order_id: order.orderId,
        name: "Crayons Bridge",
        description: "Network submission fee · Test Mode",
        notes: { submission_id: submissionId },
        handler: async (response) => {
          try {
            await verifyNetworkSubmissionTestPayment({ data: {
              submissionId,
              orderId: response.razorpay_order_id,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
            }});
            setPaymentVerified(true);
            toast("Razorpay Test Mode payment captured and verified. Final submission remains gated by document review.");
          } catch (error) {
            toast(error instanceof Error ? error.message : "Payment verification failed");
          } finally {
            setPaying(false);
          }
        },
        modal: { ondismiss: () => setPaying(false) },
      });
      checkout.on("payment.failed", () => {
        setPaying(false);
        toast("Test payment failed. Your private draft remains saved.");
      });
      checkout.open();
    } catch (error) {
      setPaying(false);
      toast(error instanceof Error ? error.message : "Could not start Test Mode checkout");
    }
  }

  function toggle(value: string, list: string[], setList: (v: string[]) => void) {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  }
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submissionId) {
      if (selectedFiles.length) void uploadFiles(submissionId, selectedFiles);
      return;
    }
    if (logline.trim().length < 10) return void toast("Logline must be at least 10 characters");
    if (synopsis.trim().length < 40) return void toast("Synopsis must be at least 40 characters");
    mut.mutate();
  }
  function onFilesChange(files: FileList | null) {
    const chosen = Array.from(files ?? []);
    if (chosen.length > MAX_PDF_FILES) return void toast(`Maximum ${MAX_PDF_FILES} PDFs per upload batch`);
    const invalid = chosen.find((file) => !file.name.toLowerCase().endsWith(".pdf") || file.size <= 0 || file.size > MAX_PDF_BYTES);
    if (invalid) return void toast(`Check ${invalid.name}: PDF files only, maximum 50 MB each.`);
    setSelectedFiles(chosen);
  }

  const inputClass = "mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3";
  const areaClass = "mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2";
  return (
    <>
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Working title
        <input required disabled={Boolean(submissionId)} value={titleName} onChange={(e) => setTitleName(e.target.value)} className={inputClass} maxLength={160} placeholder="Project title" />
      </label>
      <label className="text-sm sm:col-span-2">Logline
        <textarea required disabled={Boolean(submissionId)} rows={2} maxLength={500} value={logline} onChange={(e) => setLogline(e.target.value)} className={areaClass} placeholder="One or two sentences that describe the concept" />
      </label>
      <label className="text-sm sm:col-span-2">Synopsis
        <textarea required disabled={Boolean(submissionId)} rows={5} maxLength={8000} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} className={areaClass} placeholder="Story synopsis" />
      </label>
      <label className="text-sm">Language
        <select disabled={Boolean(submissionId)} value={language} onChange={(e) => setLanguage(e.target.value)} className={inputClass}>
          {["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"].map((x) => <option key={x}>{x}</option>)}
        </select>
      </label>
      <label className="text-sm">Estimated budget range
        <input disabled={Boolean(submissionId)} value={estimatedBudgetRange} onChange={(e) => setEstimatedBudgetRange(e.target.value)} className={inputClass} placeholder="e.g. under 1 Cr / 1–3 Cr / 3–10 Cr" />
      </label>
      <div className="sm:col-span-2"><p className="text-sm font-medium">Genre</p><div className="mt-2 flex flex-wrap gap-2">
        {GENRES.map((g) => <label key={g} className="rounded-full border border-line px-3 py-1.5 text-sm"><input disabled={Boolean(submissionId)} className="mr-2" type="checkbox" checked={genre.includes(g)} onChange={() => toggle(g, genre, setGenre)} />{g}</label>)}
      </div></div>
      <div className="sm:col-span-2"><p className="text-sm font-medium">Target platforms / outcome</p><div className="mt-2 flex flex-wrap gap-2">
        {PLATFORMS.map((p) => <label key={p} className="rounded-full border border-line px-3 py-1.5 text-sm"><input disabled={Boolean(submissionId)} className="mr-2" type="checkbox" checked={targetPlatforms.includes(p)} onChange={() => toggle(p, targetPlatforms, setTargetPlatforms)} />{p}</label>)}
      </div></div>
      <label className="text-sm sm:col-span-2">Treatment URL (optional)
        <input disabled={Boolean(submissionId)} type="url" value={treatmentUrl} onChange={(e) => setTreatmentUrl(e.target.value)} className={inputClass} placeholder="https://…" />
      </label>
      <label className="text-sm sm:col-span-2">Screenplay URL (optional)
        <input disabled={Boolean(submissionId)} type="url" value={screenplayUrl} onChange={(e) => setScreenplayUrl(e.target.value)} className={inputClass} placeholder="https://…" />
      </label>
      <div className="sm:col-span-2 rounded-xl border border-line bg-elevated p-4">
        <label className="block text-sm font-medium">Supporting documents (PDF only)</label>
        <p className="mt-1 text-xs text-muted">Select up to 10 PDF files per batch. Maximum 50 MB per file. Files are uploaded to private Oracle OCI storage; PDF header and SHA-256 are verified. Automated scanning requires the configured private scanner and must report CLEAN before Super Admin review or submission.</p>
        <input className="mt-3 block w-full text-sm" type="file" accept="application/pdf,.pdf" multiple onChange={(e) => onFilesChange(e.target.files)} disabled={uploading || mut.isPending} />
        {selectedFiles.length ? <ul className="mt-2 list-disc pl-5 text-xs">{selectedFiles.map((f) => <li key={f.name + f.size}>{f.name} · ${(f.size / 1024 / 1024).toFixed(1)} MB</li>)}</ul> : null}
        {uploadedNames.length ? <p className="mt-2 text-xs text-muted">Uploaded; awaiting security review: {uploadedNames.join(", ")}</p> : null}
      </div>
      <div className="rounded-xl border border-line bg-elevated p-4 text-xs leading-relaxed text-muted sm:col-span-2">
        This workflow saves a private draft only. Submission payment and final submission remain disabled until the fee is certified and Razorpay server-side verification is implemented. Uploading documents does not submit the project or grant rights, production approval or Loop publication.
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={mut.isPending || uploading || (!submissionId && !titleName.trim())} className="w-full rounded-full sm:w-auto sm:px-8">
          {mut.isPending ? "Saving draft…" : uploading ? "Uploading PDFs…" : submissionId ? "Upload selected PDFs" : "Save private draft"}
        </Button>
      </div>
      {submissionId ? (
        <div className="sm:col-span-2 rounded-xl border border-line p-4">
          <p className="text-sm font-medium">Submission fee payment</p>
          <p className="mt-1 text-xs text-muted">Checkout is Test Mode only and remains unavailable until Super Admin certifies and enables the fee. No live payment can be created by this workflow.</p>
          <Button type="button" className="mt-3" variant="outline" disabled={paying || paymentVerified || uploading} onClick={() => void startTestCheckout()}>
            {paymentVerified ? "Test payment verified" : paying ? "Opening checkout…" : "Pay submission fee · Test Mode"}
          </Button>
        </div>
      ) : null}
      {submissionId ? <p className="sm:col-span-2 text-xs text-muted">Draft saved. Reference ID: {submissionId}. You may attach more PDFs in another batch. Do not close this page until uploads finish.</p> : null}
    </form>
    <NetworkSubmissionResubmissionDesk />
    </>
  );
}
