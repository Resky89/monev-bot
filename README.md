# Monev MagangHub Telegram Bot & REST API

Otomatisasi pelaporan kehadiran harian peserta MagangHub Kemnaker (`https://monev.maganghub.kemnaker.go.id/dashboard`) berbasis **Next.js App Router + Supabase PostgreSQL + Google Gemini API (`@google/genai`) + Telegram Webhook**.

## Fitur Utama

1. **Baca Commit Seluruh Branch Lintas Repo**: Memindai seluruh branch di semua repository GitHub terdaftar (khusus author Anda) dan mengelompokkan commit hari itu beserta nama repo & branch-nya.
2. **Manajemen Repo Dinamis**: Tambah, aktif/nonaktifkan, atau hapus repository langsung dari Telegram (`/repo`) atau REST API (`/api/repos`).
3. **3 Pilihan Mode Absensi + Gaya Natural**:
   - **Mode 1 (`COMMIT_ONLY`)**: Auto-generate 3 kolom logbook dari commit hari itu.
   - **Mode 2 (`COMMIT_PLUS_EXTRA`)**: Gabungkan commit Git + kegiatan lain di luar commit.
   - **Mode 3 (`MANUAL_ONLY`)**: Susun 3 kolom murni dari kegiatan tanpa commit sama sekali.
4. **Wajib Preview Sebelum Auto-Submit**: Selalu menampilkan draf 3 kolom (`>= 100` karakter) + tombol **Kirim**, **Revisi via Chat**, **Generate Ulang**, **Tap-to-Copy**, atau **Batal**. Dilengkapi guard `MONEV_DRY_RUN=true` untuk simulasi aman.
5. **Login & Perpanjangan Sesi Otomatis**: Mendukung `/login` SIAPkerja OAuth2 langsung dari Telegram dengan *atomic lock* & rotasi *rolling* `monev_refresh_token` (30 hari).
6. **Reminder Otomatis (Senin–Sabtu, 08:00–23:00 WIB)**: Mengecek `GET /api/v1/users/me/home` tiap 2 jam dan otomatis berhenti mengingatkan jika hari libur atau `has_attendance === true`.

---

## Setup Cepat

### 1. Install Dependencies
```powershell
npm.cmd install
```

### 2. Siapkan Database Supabase
Jalankan file SQL berikut di **SQL Editor** Supabase secara berurutan:
1. [supabase/migrations/001_initial_monev_bot_schema.sql](supabase/migrations/001_initial_monev_bot_schema.sql)
2. [supabase/seed.sql](supabase/seed.sql)

### 3. Konfigurasi `.env`
Salin [.env.example](.env.example) menjadi `.env` (atau `.env.local`) dan isi seluruh kredensial. Gunakan `MONEV_DRY_RUN=true` selama tahap pengujian.

### 4. Jalankan Server & Pengujian
```powershell
# TypeScript check
npm.cmd run typecheck

# Unit & Mock Integration Tests (Vitest + MockMonevServer)
npm.cmd test

# Uji koneksi live ke server Monev (100% read-only, blokir semua POST absensi)
npx.cmd tsx --env-file=.env scripts/verify-monev-readonly.ts

# Jalankan Next.js dev server
npm.cmd run dev
```

---

## Deploy ke Vercel & Aktivasi Reminder

1. Deploy repository ini ke Vercel dan masukkan seluruh variabel `.env` ke **Project Settings → Environment Variables**.
2. Daftarkan Telegram Webhook:
   ```powershell
   curl.exe -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" `
     -H "Content-Type: application/json" `
     -d "{\"url\":\"https://<DOMAIN_VERCEL>/api/telegram/webhook\",\"secret_token\":\"<TELEGRAM_WEBHOOK_SECRET>\"}"
   ```
3. Jalankan [supabase/migrations/002_pg_cron_reminder_schedule.sql](supabase/migrations/002_pg_cron_reminder_schedule.sql) di SQL Editor Supabase (ganti `<VERCEL_APP_URL>` dan `<CRON_SECRET>`).
4. Ubah `MONEV_DRY_RUN=false` di Vercel Environment Variables saat siap melakukan submit live.

---

## Dokumentasi Lengkap

- [docs/overview.md](docs/overview.md) — Arsitektur sistem, struktur folder, dan standar keamanan.
- [docs/api-monev.md](docs/api-monev.md) — Referensi endpoint asli `monev-api.maganghub.kemnaker.go.id/api/v1` & alur OAuth2 SIAPkerja.
- [docs/bot-and-rest-api.md](docs/bot-and-rest-api.md) — Daftar perintah Telegram Bot, 3 mode absensi, dan spesifikasi REST API internal.
