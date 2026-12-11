-- Remove superseded duplicate deny policies while retaining the canonical
-- explicit browser-deny policies created by the evidence-vault migrations.
-- Safe in environments where the legacy policies are absent.
drop policy if exists deny_browser_access on public.bridge_creator_documents;
drop policy if exists deny_browser_access on public.bridge_title_document_links;
