insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('loop-avatars','loop-avatars',false,2097152,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set name=excluded.name,public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists loop_avatars_owner_read on storage.objects;
create policy loop_avatars_owner_read on storage.objects for select to authenticated
using (bucket_id='loop-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);

drop policy if exists loop_avatars_owner_insert on storage.objects;
create policy loop_avatars_owner_insert on storage.objects for insert to authenticated
with check (bucket_id='loop-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);

drop policy if exists loop_avatars_owner_update on storage.objects;
create policy loop_avatars_owner_update on storage.objects for update to authenticated
using (bucket_id='loop-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text)
with check (bucket_id='loop-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);

drop policy if exists loop_avatars_owner_delete on storage.objects;
create policy loop_avatars_owner_delete on storage.objects for delete to authenticated
using (bucket_id='loop-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);