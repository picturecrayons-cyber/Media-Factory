// Owner reminder copy (Abijith, 2026-12-20): when a film is waiting on the
// cinema owner, Super Admin must see the exact next step on the dashboard
// and intimate the owner in one click — mail + in-app notification from
// Bridge, plus a ready WhatsApp message. Pure helpers so copy and phone
// handling are testable without the database.

export type OwnerReminderAction =
  | "sign-agreement"
  | "accept-licence"
  | "upload-documents";

export const OWNER_REMINDER_LABEL: Record<OwnerReminderAction, string> = {
  "sign-agreement": "Owner signs the agreement",
  "accept-licence": "Owner accepts the licence proposal",
  "upload-documents": "Owner uploads the missing documents",
};

const ACTION_LINE: Record<OwnerReminderAction, string> = {
  "sign-agreement":
    "Please open your Crayons Bridge dashboard, read the Loop licence agreement, and Accept & sign it.",
  "accept-licence":
    "Please open your Crayons Bridge dashboard and accept the Loop licence proposal for your film.",
  "upload-documents":
    "Please open your Crayons Bridge dashboard and upload the documents Bridge needs for your film.",
};

export function buildOwnerReminder(opts: {
  titleName: string;
  ownerName?: string | null;
  action: OwnerReminderAction;
  url: string;
  missing?: string[];
}) {
  const owner = opts.ownerName?.trim() || "Cinema Owner";
  const missingLine =
    opts.action === "upload-documents" && opts.missing?.length
      ? ` Still needed: ${opts.missing.join("; ")}.`
      : "";
  const subject = `Action needed: ${opts.titleName} on Crayons Bridge`;
  const text =
    `Hello ${owner},\n\n` +
    `Your film "${opts.titleName}" is waiting for one step from you on Crayons Bridge.\n` +
    `${ACTION_LINE[opts.action]}${missingLine}\n\n` +
    `Open your dashboard:\n${opts.url}\n\n` +
    `Once you finish this step, Bridge will handle the next step and notify you.\n` +
    `— Crayons Bridge`;
  const whatsappText =
    `Hello ${owner}, your film "${opts.titleName}" is waiting for one step from you on Crayons Bridge. ` +
    `${ACTION_LINE[opts.action]}${missingLine} ${opts.url}`;
  return { subject, text, whatsappText };
}

/** wa.me needs full international digits. Indian 10-digit numbers get 91. */
export function normalizeWhatsAppPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 11 || digits.length > 15) return null;
  return digits;
}

export function whatsAppReminderUrl(
  phone: string | null | undefined,
  whatsappText: string,
): string | null {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(whatsappText)}`;
}
