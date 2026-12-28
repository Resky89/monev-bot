-- Monev MagangHub Telegram Bot & REST API Schema
-- Jalankan di Supabase SQL Editor

create extension if not exists pgcrypto;

-- 1. Daftar Repository GitHub yang Dipantau
create table if not exists public.tracked_repos (
  id uuid primary key default gen_random_uuid(),
  owner text not null,
  name text not null,
  full_name text not null unique,
  alias text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists tracked_repos_alias_lower_idx
  on public.tracked_repos (lower(alias));

alter table public.tracked_repos enable row level security;

-- 2. Sesi Independen Bot ke Monev MagangHub (Terenkripsi AES-256-GCM)
create table if not exists public.monev_sessions (
  id text primary key default 'primary',
  participant_id uuid,
  participant_name text,
  company_name text,
  off_days text[] not null default array['SUNDAY'],
  default_latitude double precision,
  default_longitude double precision,
  encrypted_access_token text,
  encrypted_refresh_token text,
  encrypted_cookie_jar text,
  encrypted_oauth_state text,
  encrypted_credentials text,
  frontend_build_id text,
  access_token_updated_at timestamptz,
  refresh_token_expires_at timestamptz,
  session_status text not null default 'MISSING'
    check (session_status in ('ACTIVE', 'EXPIRED', 'MISSING')),
  refresh_lock_owner text,
  refresh_lock_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.monev_sessions enable row level security;

-- Atomic Refresh Lock RPC agar single-use monev_refresh_token tidak pernah race
create or replace function public.acquire_monev_refresh_lock(
  p_session_id text,
  p_owner text,
  p_ttl_seconds integer default 15
)
returns boolean
language plpgsql
security definer
as $$
declare
  v_acquired boolean := false;
begin
  update public.monev_sessions
  set
    refresh_lock_owner = p_owner,
    refresh_lock_until = now() + make_interval(secs => p_ttl_seconds),
    updated_at = now()
  where id = p_session_id
    and (
      refresh_lock_until is null
      or refresh_lock_until < now()
      or refresh_lock_owner = p_owner
    );

  v_acquired := found;
  return v_acquired;
end;
$$;

create or replace function public.release_monev_refresh_lock(
  p_session_id text,
  p_owner text
)
returns void
language plpgsql
security definer
as $$
begin
  update public.monev_sessions
  set
    refresh_lock_owner = null,
    refresh_lock_until = null,
    updated_at = now()
  where id = p_session_id
    and refresh_lock_owner = p_owner;
end;
$$;

-- 3. State Percakapan & Konfirmasi Preview Telegram (TTL 60 Menit)
create table if not exists public.telegram_pending_states (
  id uuid primary key default gen_random_uuid(),
  chat_id text not null,
  step text not null
    check (step in (
      'AWAITING_LOGIN_USERNAME',
      'AWAITING_LOGIN_PASSWORD',
      'AWAITING_BROWSER_CALLBACK',
      'AWAITING_SESSION_CURL',
      'SELECTING_REPOS',
      'AWAITING_EXTRA_NOTES',
      'AWAITING_MANUAL_NOTES',
      'AWAITING_LEAVE_REASON',
      'AWAITING_REVISION_PROMPT',
      'PENDING_APPROVAL',
      'SUBMITTING',
      'SUBMITTED',
      'CANCELLED'
    )),
  mode text not null default 'COMMIT_ONLY'
    check (mode in ('COMMIT_ONLY', 'COMMIT_PLUS_EXTRA', 'MANUAL_ONLY', 'ON_LEAVE', 'AUTH')),
  target_date date not null default current_date,
  selected_repos text[] not null default '{}',
  commits_snapshot jsonb not null default '[]'::jsonb,
  user_notes text,
  draft_payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '60 minutes')
);

create index if not exists telegram_pending_states_chat_idx
  on public.telegram_pending_states (chat_id, created_at desc);

alter table public.telegram_pending_states enable row level security;

-- 4. Riwayat Submit Absensi & Anti-Spam Reminder
create table if not exists public.attendance_logs (
  id uuid primary key default gen_random_uuid(),
  date date not null unique,
  mode text not null default 'COMMIT_ONLY',
  status text not null default 'PRESENT'
    check (status in ('PRESENT', 'ON_LEAVE')),
  repos_used text[] not null default '{}',
  activity_log text,
  lesson_learned text,
  obstacles text,
  leave_reason text,
  monev_attendance_id bigint,
  is_dry_run boolean not null default false,
  last_reminded_at timestamptz,
  reminder_count integer not null default 0,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.attendance_logs enable row level security;
