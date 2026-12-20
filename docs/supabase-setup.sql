-- Recto sync setup for a free Supabase project.
-- Run this once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
--
-- What it does:
--   1. Creates a PRIVATE storage bucket called "recto".
--   2. Lets a signed-in user read and write only files inside their own folder (<user id>/...).
--
-- Everything Recto uploads is already encrypted on your device (AES-256-GCM) before it
-- leaves the browser, and file names are salted hashes, so even the server cannot read
-- your books, notes or which titles you own. These rules are a second lock on top.

insert into storage.buckets (id, name, public, file_size_limit)
values ('recto', 'recto', false, 52428800) -- 50 MB, the free-tier maximum per file
on conflict (id) do update set public = false;

drop policy if exists "recto: read own files" on storage.objects;
drop policy if exists "recto: add own files" on storage.objects;
drop policy if exists "recto: change own files" on storage.objects;
drop policy if exists "recto: delete own files" on storage.objects;

create policy "recto: read own files" on storage.objects
  for select to authenticated
  using (bucket_id = 'recto' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "recto: add own files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'recto' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "recto: change own files" on storage.objects
  for update to authenticated
  using (bucket_id = 'recto' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'recto' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "recto: delete own files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'recto' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Also in the dashboard:
--   Authentication -> URL Configuration -> add your site URL (and http://localhost:5173 for
--   development) to Redirect URLs, so the sign-in email link comes back to Recto.
--   Authentication -> Providers -> Email: keep "Email" on. Turn off sign-ups after your
--   own account exists if you want to be the only user.
