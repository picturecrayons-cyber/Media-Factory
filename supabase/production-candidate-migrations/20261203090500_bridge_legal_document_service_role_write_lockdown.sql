-- Keep verified-document state transitions and reviewer decisions behind the
-- authenticated Bridge server connection. The RLS-bypassing service role is
-- read-only for review records and cannot manufacture verification/approval.
begin;

revoke all on table public.bridge_legal_evidence_documents from service_role;
grant select, insert on table public.bridge_legal_evidence_documents to service_role;

revoke all on table public.bridge_rights_evidence from service_role;
grant select on table public.bridge_rights_evidence to service_role;

revoke all on table public.bridge_legal_review_events from service_role;
grant select on table public.bridge_legal_review_events to service_role;

commit;
