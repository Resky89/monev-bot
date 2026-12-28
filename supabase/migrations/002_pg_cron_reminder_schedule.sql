-- Jadwal Pengingat Otomatis Senin-Sabtu Pukul 08:00-23:00 WIB via Supabase pg_cron + pg_net
-- Catatan: Ganti <VERCEL_APP_URL> dan <CRON_SECRET> sebelum dijalankan di Supabase SQL Editor.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Hapus jadwal lama jika ada (idempotent)
select cron.unschedule('monev-attendance-reminder-wib')
where exists (
  select 1 from cron.job where jobname = 'monev-attendance-reminder-wib'
);

-- Jadwal UTC untuk WIB (UTC+7):
-- 08:00, 10:00, 12:00, 14:00, 16:00, 18:00, 20:00, 22:00, 23:00 WIB
-- = 01, 03, 05, 07, 09, 11, 13, 15, 16 UTC (Senin-Sabtu = 1-6)
select cron.schedule(
  'monev-attendance-reminder-wib',
  '0 1,3,5,7,9,11,13,15,16 * * 1-6',
  $$
  select net.http_get(
    url := 'https://<VERCEL_APP_URL>/api/cron/reminder',
    headers := jsonb_build_object(
      'Authorization', 'Bearer <CRON_SECRET>',
      'Accept', 'application/json'
    ),
    timeout_milliseconds := 15000
  );
  $$
);
