# Duplicate master storage cleanup

Abijith (2026-12-19): the same master appeared multiple times in the
media gallery (Jananam 3× at 39,675.6 MB) and duplicates should be
removed from storage, not only hidden.

## Safety contract

1. **One verified master is always kept** — the record the title
   references (`bridge_titles.master_key`), else the earliest verified
   record.
2. **Exact identity only.** A duplicate is eligible only when title,
   kind, database byte size, storage HEAD byte size, and storage
   ETag/checksum all match the kept master. Same size alone is never
   enough.
3. **Blocked, never archived:** referenced masters, assets with other
   live references (Loop migration queue, production register), legal
   or commercial holds, and `NO_ARCHIVE` / `NO_DELETE` /
   `PRESERVATION` storage policies.
4. **Reversible archive first.** Archiving marks the asset record
   (`archived_at`, `duplicate_of_asset_id`), hides it from asset lists
   and downloads, sets storage state `ABANDONED` / tier `ARCHIVE`,
   and writes an audit record (`asset.duplicate_master_archived`) with
   kept asset, byte size and checksum. The storage object is retained;
   **Restore** returns the master to `ACTIVE` / `STANDARD`.
5. **Physical deletion is separate.** Purging the retained object is a
   later founder decision after the archived state is verified in
   production — it is not part of this flow and never automatic.

## Super Admin flow

1. Database Updates → **Duplicate master archive** → Apply.
2. Library cleanup → **Check duplicates** (verifies candidates in
   storage; nothing changes).
3. Review exact vs blocked duplicates per film, then
   **Archive N exact duplicate(s)** → confirm. The server re-verifies
   size + checksum at action time; a stale preview archives nothing.
4. Archived duplicates list under the panel with **Restore**.
