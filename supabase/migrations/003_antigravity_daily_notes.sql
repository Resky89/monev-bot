-- Tabel ringkasan percakapan Antigravity harian (tersinkron via POST /api/antigravity/sync)
create table if not exists public.antigravity_daily_notes (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  conversation_id text not null,
  project_tag text not null default 'umum',
  title text not null,
  activities jsonb not null default '[]'::jsonb,
  turn_count integer not null default 0,
  is_excluded boolean not null default false,
  last_message_at timestamptz not null,
  synced_at timestamptz not null default now(),
  unique (date, conversation_id)
);

create index if not exists antigravity_daily_notes_date_idx
  on public.antigravity_daily_notes (date, last_message_at asc);

alter table public.antigravity_daily_notes enable row level security;
