-- Link newly received Hostinger message metadata to the Sales CRM.
-- Full email bodies remain in Hostinger; Bridge stores only the existing bounded
-- sender/subject/preview metadata and a CRM enquiry reference.
alter table private.bridge_inbound_mail_events
  add column if not exists provider_message_id text,
  add column if not exists enquiry_id text
    references public.bridge_business_enquiries(id) on delete set null,
  add column if not exists processing_status text not null default 'PENDING',
  add column if not exists processed_at timestamptz;

alter table private.bridge_inbound_mail_events
  drop constraint if exists bridge_inbound_mail_events_processing_status_check;

alter table private.bridge_inbound_mail_events
  add constraint bridge_inbound_mail_events_processing_status_check
  check (processing_status = any (array['PENDING'::text, 'PROCESSED'::text]));

create unique index if not exists bridge_inbound_mail_events_provider_message_id_uidx
  on private.bridge_inbound_mail_events (provider_message_id)
  where provider_message_id is not null;

create unique index if not exists bridge_inbound_mail_events_enquiry_id_uidx
  on private.bridge_inbound_mail_events (enquiry_id)
  where enquiry_id is not null;

create index if not exists bridge_inbound_mail_events_processing_status_idx
  on private.bridge_inbound_mail_events (processing_status, received_at desc);

comment on column private.bridge_inbound_mail_events.enquiry_id is
  'Sales CRM enquiry created atomically from this Hostinger message event; full email content remains in Hostinger.';
