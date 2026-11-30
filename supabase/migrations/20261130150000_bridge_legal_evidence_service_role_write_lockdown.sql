-- Keep evidence verification and approval writes behind the authenticated
-- Bridge backend (postgres DATABASE_URL), not the RLS-bypassing API service role.
begin;

revoke all on table public.bridge_legal_evidence_documents from service_role;
grant select, insert on table public.bridge_legal_evidence_documents to service_role;

revoke all on table public.bridge_rights_evidence from service_role;
grant select on table public.bridge_rights_evidence to service_role;

revoke all on table public.bridge_legal_review_events from service_role;
grant select on table public.bridge_legal_review_events to service_role;

commit;
