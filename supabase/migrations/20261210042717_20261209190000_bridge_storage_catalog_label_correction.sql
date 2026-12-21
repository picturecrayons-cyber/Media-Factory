-- Correct misaligned STORAGE catalogue labels without inventing prices or changing billing rules.
-- AWS/S3 and Vercel were vendor labels in storage product rows; Bridge storage is OCI-only.
update public.bridge_service_catalog
set name = case code
  when 'STORAGE_MASTER' then 'Master Media Storage'
  when 'STORAGE_ARTWORK' then 'Artwork Storage'
  when 'STORAGE_PROXY' then 'Proxy Storage'
  when 'STORAGE_BACKUP' then 'Recovery / Backup Storage'
  when 'STORAGE_ARCHIVE' then 'Archive Storage'
  when 'STORAGE_RETENTION' then 'Long-term Retention'
  when 'STORAGE_EGRESS' then 'Data Transfer / Egress'
  when 'STORAGE_SUBTITLE' then 'Subtitle Storage'
  else name
end
where category = 'STORAGE'
  and code in (
    'STORAGE_MASTER','STORAGE_ARTWORK','STORAGE_PROXY','STORAGE_BACKUP',
    'STORAGE_ARCHIVE','STORAGE_RETENTION','STORAGE_EGRESS','STORAGE_SUBTITLE'
  );
