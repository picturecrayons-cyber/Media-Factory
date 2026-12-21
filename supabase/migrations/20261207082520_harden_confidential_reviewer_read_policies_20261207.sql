
BEGIN;

DROP POLICY IF EXISTS bridge_legal_cases_title_read ON public.bridge_legal_cases;
CREATE POLICY bridge_legal_cases_reviewer_read
ON public.bridge_legal_cases
FOR SELECT
TO authenticated
USING (
  private.bridge_current_internal_role() IN ('legal_reviewer', 'admin', 'super_admin')
);

DROP POLICY IF EXISTS bridge_rights_grants_title_read ON public.bridge_rights_grants;
CREATE POLICY bridge_rights_grants_reviewer_read
ON public.bridge_rights_grants
FOR SELECT
TO authenticated
USING (
  private.bridge_current_internal_role() IN ('legal_reviewer', 'admin', 'super_admin')
);

DROP POLICY IF EXISTS bridge_qc_cases_title_read ON public.bridge_qc_cases;
CREATE POLICY bridge_qc_cases_reviewer_read
ON public.bridge_qc_cases
FOR SELECT
TO authenticated
USING (
  private.bridge_current_internal_role() IN ('qc_reviewer', 'admin', 'super_admin')
);

COMMIT;
