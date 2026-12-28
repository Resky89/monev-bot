-- Salin file ini menjadi `supabase/seed.sql` (diabaikan oleh git) lalu ganti dengan repository Anda sendiri.
-- Jalankan di Supabase SQL Editor setelah `001_initial_monev_bot_schema.sql`.

insert into public.tracked_repos (owner, name, full_name, alias, is_active)
values
  ('your-github-org-or-user', 'project-web', 'your-github-org-or-user/project-web', 'project-web', true),
  ('your-github-org-or-user', 'project-mobile', 'your-github-org-or-user/project-mobile', 'project-mobile', true)
on conflict (full_name) do nothing;

-- Inisialisasi baris sesi utama Monev
insert into public.monev_sessions (id, session_status)
values ('primary', 'MISSING')
on conflict (id) do nothing;
