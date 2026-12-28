# Overview — Monev MagangHub Bot & REST API

`monev-magang-bot` adalah aplikasi monolith **Next.js App Router (TypeScript)** yang bertindak sebagai **Telegram Webhook Bot**, **REST API**, dan **Cron Reminder Worker** untuk mengelola absensi harian di `https://monev.maganghub.kemnaker.go.id/dashboard`.

## Tech Stack

| Lapisan | Teknologi |
| :--- | :--- |
| Framework | Next.js `^16.0.0` (App Router, Turbopack), TypeScript `^5.7.3` |
| Database | Supabase PostgreSQL (`@supabase/supabase-js` + RLS + RPC atomic lock) |
| AI Generator | Google Gemini API (`@google/genai`, model default `gemini-3-flash-preview`) |
| Validasi | Zod `^3.24.2` |
| Testing | Vitest `^3.2.4` + `MockMonevServer` |
| Scheduler | Supabase `pg_cron` + `pg_net` |

## Struktur Direktori

```text
scripts/
  verify-monev-readonly.ts        # Uji koneksi live read-only (hard-block POST absensi)
supabase/
  migrations/
    001_initial_monev_bot_schema.sql
    002_pg_cron_reminder_schedule.sql
  seed.sql
src/
  domain/                         # Pure TypeScript (tanpa dependensi framework/DB)
    types.ts
    cookie-jar.ts                 # Parser & merger Set-Cookie untuk rotasi token
    curl-session-parser.ts        # Parser URL callback OAuth2 / Copy as cURL
    logbook-rules.ts              # Validasi batas 100..5000 karakter MagangHub
    jakarta-time.ts               # Helper Asia/Jakarta & window reminder Senin-Sabtu
  lib/
    crypto/aes-gcm.ts             # Enkripsi AES-256-GCM token & kredensial di DB
    supabase/admin.ts             # Server-only Supabase client (service role)
    monev/
      oauth-login.ts              # Alur OAuth2 SIAPkerja -> Monev callback
      session-repo.ts             # Penyimpanan sesi terenkripsi + atomic lock
      client.ts                   # Wrapper Monev API + auto-refresh + dry-run guard
    github/
      commit-reader.ts            # Pemindai commit seluruh branch (filter author)
      repo-store.ts               # CRUD daftar repository pada tabel tracked_repos
    gemini/
      logbook-generator.ts        # Generator 3 kolom natural + self-correction retry
    auth/
      api-guard.ts                # Verifikasi timing-safe API_SECRET_KEY & CRON_SECRET
    telegram/
      client.ts                   # Wrapper fetch Telegram Bot API
      state-store.ts              # State percakapan & atomic claim anti double-submit
      formatters.ts               # Formatter HTML Telegram & inline keyboard
      handlers.ts                 # Handler perintah & callback interaktif
      reminder-service.ts         # Engine reminder Senin-Sabtu 08:00-23:00 WIB
  app/api/                        # Next.js App Router Route Handlers
```

## Keamanan & Guardrail Inti

1. **Enkripsi Sesi (`AES-256-GCM`)**: `monev_access_token`, `monev_refresh_token`, cookie jar, dan kredensial login dienkripsi sebelum masuk tabel `public.monev_sessions`.
2. **Hapus Pesan Sensitif Otomatis**: Saat user mengirim password `/login` atau URL callback di Telegram, bot langsung memanggil `deleteMessage` untuk menghapus pesan tersebut dari riwayat chat.
3. **Atomic Refresh Lock**: `acquire_monev_refresh_lock` memastikan dua request bersamaan tidak pernah memanggil `POST /api/v1/auth/refresh` secara paralel (mencegah *single-use* `monev_refresh_token` hangus).
4. **Atomic Anti Double-Submit**: Tombol submit pada preview mengklaim state dari `PENDING_APPROVAL` ke `SUBMITTING` secara atomik sehingga ketukan ganda di HP tidak pernah mengirim laporan 2 kali.
5. **Dry-Run Guard (`MONEV_DRY_RUN=true`)**: Saat aktif, seluruh validasi tetap berjalan penuh tetapi request `POST` ke `/attendances/with-daily-log` maupun `/attendances` tidak dieksekusi.
