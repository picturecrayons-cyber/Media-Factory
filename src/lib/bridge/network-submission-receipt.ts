import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

function pdfText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "?")
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)");
}

function buildReceiptPdf(lines: string[]) {
  const commands = [
    "BT",
    "/F1 18 Tf",
    "50 748 Td",
    `(${pdfText("CRAYONS BRIDGE")}) Tj`,
    "/F1 12 Tf",
    "0 -34 Td",
    ...lines.flatMap((line) => [`(${pdfText(line)}) Tj`, "0 -22 Td"]),
    "ET",
  ].join("\n");
  const stream = Buffer.from(commands, "ascii");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.byteLength} >>\nstream\n${stream.toString("ascii")}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(pdf, "ascii"));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "ascii");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "ascii");
}

export const downloadMyNetworkSubmissionReceipt = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ submissionId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const sql = await getSql();
    const rows = await sql<{
      submission_id: string;
      submission_reference: string | null;
      title_name: string;
      status: string;
      fee_amount_minor: number | null;
      fee_currency: string;
      submitted_at: string | Date | null;
      payment_verified_at: string | Date | null;
      owner_user_id: string;
      owner_account_type: string;
      owner_organization_id: string | null;
      provider_payment_id: string | null;
      payment_status: string;
      payment_amount_minor: number;
      payment_currency: string;
    }>`
      select s.id as submission_id, s.submission_reference, t.name as title_name,
             s.network_submission_status as status, s.fee_amount_minor,
             s.fee_currency, s.submitted_at, s.payment_verified_at,
             t.owner_user_id, t.owner_account_type, t.owner_organization_id,
             p.provider_payment_id, p.payment_status,
             p.amount_minor as payment_amount_minor, p.currency as payment_currency
      from bridge_story_concept_submissions s
      join bridge_titles t on t.id = s.title_id
      join bridge_network_submission_payments p on p.submission_id = s.id
      where s.id = ${data.submissionId}
      limit 1
    `;
    const row = rows[0];
    if (!row) throw new Error("Submission receipt not found");
    const owns = row.owner_user_id === actor.userId ||
      (row.owner_account_type === "studio" && Boolean(actor.organizationId) &&
        row.owner_organization_id === actor.organizationId);
    if (!owns) throw new Error("Forbidden");
    if (row.payment_status !== "CAPTURED" || !row.provider_payment_id ||
        !row.payment_verified_at || !row.submission_reference ||
        !["SUBMITTED", "UNDER_REVIEW", "ACTION_REQUIRED", "RESUBMITTED", "ACCEPTED_FOR_CONSIDERATION", "NOT_SELECTED"].includes(row.status)) {
      throw new Error("A verified payment and submitted reference are required for a receipt");
    }
    if (Number(row.payment_amount_minor) !== Number(row.fee_amount_minor) ||
        row.payment_currency !== row.fee_currency || row.payment_currency !== "INR") {
      throw new Error("Payment evidence does not match this submission");
    }

    const submittedAt = row.submitted_at instanceof Date
      ? row.submitted_at.toISOString()
      : row.submitted_at ?? "Not recorded";
    const amount = (Number(row.payment_amount_minor) / 100).toFixed(2);
    const pdf = buildReceiptPdf([
      "NETWORK SUBMISSION PAYMENT RECEIPT",
      "",
      `Submission reference: ${row.submission_reference}`,
      `Project: ${row.title_name}`,
      `Submission status: ${row.status.replaceAll("_", " ")}`,
      `Submitted: ${submittedAt}`,
      `Amount received: INR ${amount}`,
      `Payment reference: ${row.provider_payment_id}`,
      "Payment status: CAPTURED AND VERIFIED",
      "",
      "This receipt confirms payment only.",
      "It is not a tax invoice, rights transfer, production commitment,",
      "licence, buyer acceptance or publication approval.",
      "",
      "StreamVista OPC Pvt Ltd. | Crayons Bridge",
    ]);
    return {
      fileName: `Crayons-Bridge-Receipt-${row.submission_reference}.pdf`,
      contentType: "application/pdf" as const,
      pdfBase64: pdf.toString("base64"),
    };
  });
