# Asset replacement (trailer / vertical poster)

Abijith (2026-12-19): Malayalakkara trailer must be replaced and a new
vertical poster is needed; owner must be notified to upload fresh files.

## Flow (Super Admin, title workspace -> Files)
1. Database Updates -> **Duplicate master archive** -> Apply
   (asset archive columns; until auto-migrations land).
2. **Request fresh trailer + vertical poster** -> confirm.
3. Server archives current trailer (`screener`) + vertical poster
   (`poster_vertical`, legacy `poster`) records: `archived_at/by/reason`
   set, hidden from asset lists, title `poster_key` cleared if it pointed
   at the archived poster, Loop queue set `PENDING_REUPLOAD`.
   The storage object is **retained, not deleted** — physical deletion is
   a separate founder decision after verification.
4. Owner gets an in-app notification (+ best-effort email; if email is
   not confirmed the panel says to inform the owner directly) and an
   audit record `asset.replacement_requested` is written.
5. Upload re-opens for exactly those kinds (even in RIGHTS_REVIEW)
   until a fresh verified asset arrives; other kinds stay closed.
