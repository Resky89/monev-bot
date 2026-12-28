-- Pre-seed 4 Repository Proyek RS Azra (Idempotent)
insert into public.tracked_repos (owner, name, full_name, alias, is_active)
values
  ('Ahmadr127', 'website-azra', 'Ahmadr127/website-azra', 'website-azra', true),
  ('Ahmadr127', 'MobileAppDokterAzra', 'Ahmadr127/MobileAppDokterAzra', 'MobileAppDokterAzra', true),
  ('Ahmadr127', 'ats-rsazra', 'Ahmadr127/ats-rsazra', 'ats-rsazra', true),
  ('Ahmadr127', 'plasma', 'Ahmadr127/plasma', 'plasma', true)
on conflict (full_name) do nothing;

-- Inisialisasi baris sesi utama
insert into public.monev_sessions (id, session_status)
values ('primary', 'MISSING')
on conflict (id) do nothing;
