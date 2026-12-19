-- Licence proposal agreement-schedule fix: bulk/single proposal inserts
-- set the full schedule; normalize the production check constraint to
-- exactly those fields for new pending proposals (legacy signed/draft rows
-- remain updatable, NOT VALID so existing rows are not revalidated).
alter table public.bridge_title_licenses add column if not exists requested_rights_model text, add column if not exists approved_rights_model text, add column if not exists requested_term_type text, add column if not exists approved_term_type text, add column if not exists agreement_document_id text, add column if not exists rights_owner_share_percent numeric, add column if not exists distributor_share_percent numeric, add column if not exists requested_third_party_distribution_policy text, add column if not exists approved_third_party_distribution_policy text;
alter table public.bridge_title_licenses drop constraint if exists bridge_title_licenses_require_agreement_schedule;
alter table public.bridge_title_licenses add constraint bridge_title_licenses_require_agreement_schedule check (status <> 'PENDING_OWNER_ACCEPTANCE' or (requested_rights_model is not null and requested_term_type is not null and requested_third_party_distribution_policy is not null and rights_owner_share_percent is not null and distributor_share_percent is not null and term_years > 0 and effective_at is not null and expires_at > effective_at)) not valid;
create index if not exists bridge_title_licenses_schedule_idx on public.bridge_title_licenses (title_id, status);
