-- Harden the DIT HDD evidence append-only trigger against search_path changes.
-- This trigger function is not SECURITY DEFINER and performs no object lookup;
-- an empty search_path is therefore safe and removes the mutable-path warning.
ALTER FUNCTION public.bridge_dit_prevent_hdd_evidence_delete()
  SET search_path TO '';
