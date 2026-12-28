# Overview — Monev MagangHub Bot & REST API

`monev-magang-bot` adalah aplikasi monolith **Next.js App Router (TypeScript)** yang bertindak sebagai **Telegram Webhook Bot**, **REST API**, dan **Cron Reminder Worker** untuk mengelola absensi harian di `https://monev.maganghub.kemnaker.go.id/dashboard`.

## Tech Stack

| Lapisan | Teknologi |
| :--- | :--- |
| Framework | Next.js `^16.0.0` (App Router, Turbopack), TypeScript `^5.7.3` |
| Database | Supabase PostgreSQL (`@supabase/supabase-js` + RLS + RPC atomic lock) |
| AI Generator | Google Gemini API (`@google/genai`, model default `gemini-3-flash-preview`) |
| Validasi | Zod `^3.24.2` |
| Testing | Vitest `^3.2.4` + `MockMonevServer` (6 test suite) |
| Scheduler | Supabase `pg_cron` + `pg_net` (reminder) & Windows Task Scheduler (local Antigravity sync) |

## Struktur Direktori

```text
scripts/
  verify-monev-readonly.ts            # Uji koneksi live read-only (hard-block POST absensi)
  sync-session-local.ts               # Login OAuth2 1x dari IP lokal -> simpan sesi ke Supabase
  sync-antigravity.ts                 # Worker lokal incremental sync conversation -> Vercel API
  install-antigravity-sync-task.ps1   # Installer silent Windows Scheduled Task (tiap 30 menit)
supabase/
  migrations/
    001_initial_monev_bot_schema.sql  # Tabel inti + atomic refresh lock RPC
    002_pg_cron_reminder_schedule.sql # Jadwal reminder Senin-Sabtu 08:00-23:00 WIB
    003_antigravity_daily_notes.sql   # Tabel ringkasan conversation Antigravity harian
  seed.example.sql                    # Template seeder repo (salin ke seed.sql lokal)
src/
  domain/                             # Pure TypeScript (zero DB/framework deps)
    types.ts
    cookie-jar.ts                     # Parser & merger Set-Cookie untuk rotasi token
    curl-session-parser.ts            # Parser URL callback OAuth2 / Copy as cURL
    logbook-rules.ts                  # Validasi batas 100..5000 karakter MagangHub
    jakarta-time.ts                   # Helper Asia/Jakarta & window reminder Senin-Sabtu
    secret-redactor.ts                # Sanitasi rahasia 2 lapis (token, JWT, password, metadata)
    antigravity-transcript-parser.ts  # Parser transcript.jsonl harian + deteksi project_tag
  lib/
    crypto/aes-gcm.ts                 # Enkripsi AES-256-GCM token & kredensial di DB
    supabase/admin.ts                 # Server-only Supabase client (service role)
    antigravity/notes-store.ts        # Upsert & toggle is_excluded conversation di Supabase
    monev/
      oauth-login.ts                  # Alur OAuth2 SIAPkerja -> Monev callback
      session-repo.ts                 # Penyimpanan sesi terenkripsi + atomic lock
      client.ts                       # Wrapper Monev API + auto-refresh + dry-run guard
    github/
      commit-reader.ts                # Pemindai commit seluruh branch (filter author, tahan 404)
      repo-store.ts                   # CRUD daftar repository pada tabel tracked_repos
    gemini/
      logbook-generator.ts            # Generator 3 kolom kronologis + self-correction retry
    auth/
      api-guard.ts                    # Verifikasi timing-safe API_SECRET_KEY & CRON_SECRET
    telegram/
      client.ts                       # Wrapper fetch Telegram Bot API
      state-store.ts                  # State percakapan & atomic claim anti double-submit
      formatters.ts                   # Formatter HTML Telegram & inline keyboard
      handlers.ts                     # Handler perintah & callback interaktif
      reminder-service.ts             # Engine reminder multi-akun + stop otomatis saat sudah absen
  app/api/                            # 10 Next.js App Router API endpoints
  __tests__/                          # 6 suite Vitest + MockMonevServer
```

## Keamanan & Guardrail Inti

1. **Enkripsi Sesi (`AES-256-GCM`)**: `monev_access_token`, `monev_refresh_token`, cookie jar, dan kredensial login dienkripsi sebelum masuk `public.monev_sessions`.
2. **Hapus Pesan Sensitif Otomatis**: Saat user mengirim password `/login` atau URL callback di Telegram, bot langsung memanggil `deleteMessage`.
3. **Sanitasi Rahasia 2 Lapis**: Sinkronisasi percakapan Antigravity menjalankan `redactSensitiveText()` di laptop sebelum upload **dan** di server Vercel sebelum disimpan ke Supabase.
4. **Atomic Refresh Lock**: `acquire_monev_refresh_lock` mencegah dua request paralel memanggil `POST /api/v1/auth/refresh` bersamaan (melindungi *single-use* `monev_refresh_token`).
5. **Anti Absen Ganda**:
   - *Atomic claim* (`PENDING_APPROVAL` → `SUBMITTING`) mencegah double-tap tombol Kirim.
   - `/absen`, `/izin`, tombol lama, dan cron reminder langsung berhenti jika `has_attendance === true` atau `attendance_logs.submitted_at` sudah terisi untuk hari ini.
6. **Dry-Run Guard (`MONEV_DRY_RUN=true`)**: Memvalidasi penuh payload `100–5000` karakter tanpa mengirim request `POST` ke server Kemnaker selama pengujian.
