
-- Revoke direct client privileges from tables whose existing policies explicitly deny all client access.
REVOKE ALL PRIVILEGES ON TABLE
  public.bridge_creator_notifications,
  public.bridge_title_merge_aliases,
  public.bridge_title_merge_audits,
  public.legacy_creator_intake,
  public.loop_media_migration_queue
FROM anon, authenticated;

-- Delivery jobs are internal-only by RLS. Remove anonymous access and dangerous
-- authenticated table-level privileges while retaining DML needed by the
-- existing internal-only policy for authorized internal workflows.
REVOKE ALL PRIVILEGES ON TABLE public.bridge_delivery_jobs FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON TABLE public.bridge_delivery_jobs FROM authenticated;

-- Deal rows are scoped by buyer_deal_isolation. Remove anonymous access and
-- table-level privileges that bypass row-oriented business workflows.
REVOKE ALL PRIVILEGES ON TABLE public.bridge_deals FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON TABLE public.bridge_deals FROM authenticated;
