import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { bridgeEnv, integrationStatus } from "./env";

type InvoiceRecord = {
  id: string;
  invoice_number: string;
  status: string;
  subtotal_paise: number | string;
  tax_paise: number | string;
  total_paise: number | string;
  currency: string;
  issued_at: string | Date;
  paid_at: string | Date | null;
  title_name: string | null;
  from_status: string | null;
  to_status: string | null;
};

type StatementRecord = {
  id: string;
  title_name: string | null;
  basis: string;
  percentage_bps: number | string | null;
  amount_paise: number | string;
  status: string;
  paid_at: string | Date | null;
  created_at: string | Date;
};

type BuyerPaymentRecord = {
  id: string;
  title_name: string | null;
  amount_paise: number | string;
  currency: string;
  status: string;
  provider_payment_id: string | null;
  verified_at: string | Date | null;
  created_at: string | Date;
};

function iso(value: string | Date | null) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/** Returns only billing records belonging to the verified Bridge identity. */
export const getMyAccountBilling = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Customer account required");

    const sql = await getSql();
    const isCreatorOrStudio = ["independent_creator", "studio"].includes(actor.accountType);
    const isBuyer = actor.accountType === "buyer";
    const isInvestor = actor.accountType === "investor";
    if (!isCreatorOrStudio && !isBuyer && !isInvestor) {
      throw new Error("This account type has no customer billing workspace");
    }

    let invoices: InvoiceRecord[] = [];
    let statements: StatementRecord[] = [];
    let buyerPayments: BuyerPaymentRecord[] = [];

    if (isCreatorOrStudio) {
      invoices = await sql.query<InvoiceRecord>(
        `select i.id,i.invoice_number,i.status,i.subtotal_paise,i.tax_paise,
                i.total_paise,i.currency,i.issued_at,i.paid_at,t.name as title_name,
                event.from_status,event.to_status
         from public.bridge_service_invoices i
         join public.bridge_service_orders o on o.id=i.order_id
         left join public.bridge_titles t on t.id=o.title_id
         left join lateral (
           select e.from_status,e.to_status
           from public.bridge_service_order_events e
           where e.order_id=o.id
           order by e.created_at desc,e.id desc
           limit 1
         ) event on true
         where o.user_id=$1
         order by i.issued_at desc
         limit 100`,
        [actor.userId],
      );

      statements = await sql.query<StatementRecord>(
        `select l.id,t.name as title_name,l.basis,l.percentage_bps,
                l.amount_paise,l.status,l.paid_at,l.created_at
         from public.bridge_service_settlement_lines l
         join public.bridge_service_orders o on o.id=l.order_id
         left join public.bridge_titles t on t.id=o.title_id
         where l.beneficiary_user_id=$1
           and l.beneficiary_type in ('CREATOR','STUDIO','creator','studio')
         order by l.created_at desc
         limit 200`,
        [actor.userId],
      );
    }

    if (isBuyer) {
      buyerPayments = await sql.query<BuyerPaymentRecord>(
        `select p.id,t.name as title_name,p.amount_paise,p.currency,p.status,
                p.provider_payment_id,p.verified_at,p.created_at
         from public.bridge_payments p
         left join public.bridge_titles t on t.id=p.title_id
         where p.user_id=$1 and p.purpose='title_license'
         order by p.created_at desc
         limit 100`,
        [actor.userId],
      );
    }

    const notificationRows = await sql.query<{
      id: string;
      subject: string;
      status: string;
      sent_at: string | Date | null;
      created_at: string | Date;
    }>(
      `select n.id,n.subject,n.status,n.sent_at,n.created_at
       from public.bridge_notification_outbox n
       join public.bridge_profiles p
         on lower(trim(p.email))=lower(trim(n.recipient_email))
       where p.user_id=$1
       order by n.created_at desc
       limit 50`,
      [actor.userId],
    );

    const integrations = integrationStatus();
    const sender = bridgeEnv.mailFrom().trim().toLowerCase();
    const senderDomainApproved =
      sender.endsWith("@crayonspictures.in") ||
      sender.endsWith("@bridge.crayonspictures.in");

    return {
      accountType: actor.accountType,
      invoices: invoices.map((row) => ({
        id: row.id,
        invoiceNumber: row.invoice_number,
        status: row.status,
        subtotalPaise: Number(row.subtotal_paise),
        taxPaise: Number(row.tax_paise),
        totalPaise: Number(row.total_paise),
        currency: row.currency,
        issuedAt: iso(row.issued_at),
        paidAt: iso(row.paid_at),
        titleName: row.title_name,
        fromStatus: row.from_status,
        toStatus: row.to_status,
      })),
      statements: statements.map((row) => ({
        id: row.id,
        titleName: row.title_name,
        basis: row.basis,
        percentageBps: row.percentage_bps == null ? null : Number(row.percentage_bps),
        amountPaise: Number(row.amount_paise),
        status: row.status,
        paidAt: iso(row.paid_at),
        createdAt: iso(row.created_at) ?? "",
      })),
      buyerPayments: buyerPayments.map((row) => ({
        id: row.id,
        titleName: row.title_name,
        amountPaise: Number(row.amount_paise),
        currency: row.currency,
        status: row.status,
        paymentReference: row.provider_payment_id,
        verifiedAt: iso(row.verified_at),
        createdAt: iso(row.created_at) ?? "",
      })),
      notifications: notificationRows.map((row) => ({
        id: row.id,
        subject: row.subject,
        status: row.status,
        sentAt: iso(row.sent_at),
        createdAt: iso(row.created_at) ?? "",
      })),
      integrations: {
        razorpayCredentialsConfigured: integrations.razorpay,
        razorpayWebhookConfigured: integrations.razorpayWebhook,
        smtpConfigured: integrations.mail,
        notificationSender: sender,
        notificationSenderDomainApproved: senderDomainApproved,
        emailNotificationsReady: integrations.mail && senderDomainApproved,
      },
    };
  });
