-- Menambahkan dukungan Snooze Reminder (Ingatkan Nanti Jam 17:00 / 20:00 WIB)
alter table public.attendance_logs
  add column if not exists snoozed_until timestamptz;
