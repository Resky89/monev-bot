# Monev MagangHub Telegram Bot & REST API

Asisten otomatisasi absensi harian peserta **MagangHub Kemnaker** (`https://monev.maganghub.kemnaker.go.id/dashboard`) berbasis **Next.js App Router (TypeScript) + Supabase PostgreSQL + Google Gemini API (`@google/genai`) + Telegram Webhook**, berjalan 100% gratis (`Rp0/bulan`) di Vercel + Supabase.

---

## Fitur Utama

1. **Baca Commit Seluruh Branch Lintas Repo (Public & Private)**
   - Memindai seluruh branch di setiap repository GitHub yang terdaftar, memfilter khusus commit milik author Anda (`GITHUB_AUTHOR_LOGINS` / `GITHUB_AUTHOR_EMAILS`), dan mendeduplikasi SHA lintas branch.
2. **Manajemen Repository Dinamis (`/repo`)**
   - Tambah, aktif/nonaktifkan, atau hapus repository langsung dari chat Telegram atau REST API tanpa perlu edit kode/redeploy.
3. **Sinkronisasi Riwayat Percakapan Antigravity ke Vercel (`/chats`, Rp0/bulan)**
   - Worker lokal ringan di Windows (`MonevBot-AntigravitySync`, silent tiap 30 menit) membaca judul asli & aktivitas percakapan Antigravity hari ini, menyensor seluruh rahasia/token dalam 2 lapis, lalu mengirim ringkasan ke Vercel.
   - Di Telegram Anda dapat mencentang (`☑️` / `⬜`) conversation mana saja yang ingin dijadikan memori AI untuk absensi hari ini.
4. **3 Pilihan Mode Absensi + Gaya Bahasa Natural**
   - **Mode 1 (`Auto dari Commit`)**: Menyusun 3 kolom logbook otomatis dari commit hari ini.
   - **Mode 2 (`Commit + Kegiatan Lain`)**: Menggabungkan commit + kegiatan tambahan (atau 1 klik gabung dengan riwayat conversation Antigravity).
   - **Mode 3 (`Kegiatan Tanpa Commit`)**: Menyusun logbook murni dari aktivitas non-koding (atau 1 klik auto-generate dari riwayat Antigravity).
   - **Aturan Penulisan AI**: Urut kronologis dari pekerjaan paling awal ke akhir, tanpa kata keterangan waktu spesifik (*pagi ini/siang ini/sore ini*, hanya *"Hari ini"*), tanpa istilah teknis mentah/AI, dan dijamin `>= 100` karakter per kolom (dengan *auto-retry*).
5. **Wajib Preview Sebelum Submit + Anti Double-Submit**
   - Selalu menampilkan preview 3 kolom + jumlah karakter dengan tombol **Kirim ke MagangHub**, **Revisi via Chat**, **Generate Ulang**, **Format Tap-to-Copy**, dan **Batal**.
   - Jika sudah absen hari ini (`has_attendance: true` atau tercatat di database), bot otomatis memblokir `/absen` dan `/izin` agar tidak terjadi absen ganda.
6. **Login Otomatis & Reminder Pintar (Senin–Sabtu, 08:00–23:00 WIB)**
   - Sesi OAuth2 independen khusus bot dengan rotasi *rolling* `monev_refresh_token` (30 hari) + *atomic refresh lock* + koordinat lokasi otomatis dari profil peserta.
   - Reminder otomatis tiap 2 jam dari `08:00–22:00` + pengingat akhir `23:00 WIB` via Supabase `pg_cron`, otomatis berhenti jika hari Minggu, hari libur, atau sudah absen hari ini.

---

## Ringkasan Perintah Bot Telegram

| Perintah | Kegunaan | Contoh |
| :--- | :--- | :--- |
| `/start` / `/menu` | Membuka **Dashboard Menu Utama 2-Kolom** (akses semua fitur 1-tap tanpa mengetik) | `/menu` |
| `/help` | Menampilkan panduan penggunaan singkat | `/help` |
| `/absen` | Mulai absensi: filter repo (jika >1 repo) + pilih conversation + 3 mode + **🎙️ Voice Note** + preview | `/absen` |
| `/riwayat` | Rekap kehadiran & status approval bulan berjalan + cek survei pemblokir | `/riwayat` |
| `/revisi` | Cek logbook `NEEDS_REVISION` dari mentor & buat draf perbaikan otomatis | `/revisi` |
| `/commits` | Lihat seluruh commit Anda hari ini di semua branch & repo aktif | `/commits` |
| `/chats` | Pilih (`☑️`/`⬜`) conversation Antigravity hari ini untuk memori AI | `/chats` |
| `/repo` | Lihat daftar repo, toggle aktif/nonaktif, tambah, atau hapus repo | `/repo tambah owner/nama alias` |
| `/status` & `/refresh` | Cek status absen hari ini & perpanjang rolling token (+30 hari) langsung dari HP | `/refresh` |
| `/login` | Login / pulihkan sesi otomatis ke MagangHub | `/login` |
| `/izin` | Ajukan *Tidak Hadir Dengan Keterangan* (`ON_LEAVE`, min. 100 kar, dukung Voice Note) | `/izin` |

> Dokumentasi lengkap alur tombol inline & contoh penggunaan tersedia di [docs/bot-and-rest-api.md](docs/bot-and-rest-api.md).

---

## Panduan Setup & Instalasi

### 1. Clone & Install Dependencies
```powershell
npm.cmd install
```

### 2. Siapkan Environment Variables (`.env`)
Salin [.env.example](.env.example) menjadi `.env` (file `.env` otomatis diabaikan git) lalu isi:
- **Supabase**: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- **Secret Keys**: `ENCRYPTION_KEY` (64 hex), `API_SECRET_KEY`, `CRON_SECRET`, `TELEGRAM_WEBHOOK_SECRET`
- **Telegram**: `TELEGRAM_BOT_TOKEN` (dari `@BotFather`), `TELEGRAM_CHAT_ID` (bisa 1 atau beberapa Chat ID dipisah koma)
- **GitHub**: `GITHUB_TOKEN` (gunakan **Classic PAT `ghp_...`** dengan scope `repo` agar bisa membaca private repo kolaborator), `GITHUB_AUTHOR_LOGINS`, `GITHUB_AUTHOR_EMAILS`
- **Gemini AI**: `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3-flash-preview`
- **MagangHub**: `MONEV_EMAIL`, `MONEV_PASSWORD`, `MONEV_DRY_RUN=true` *(ubah ke `false` saat siap submit live)*

### 3. Migrasi Database Supabase
Jalankan file SQL berikut di **SQL Editor** Supabase secara berurutan:
1. [supabase/migrations/001_initial_monev_bot_schema.sql](supabase/migrations/001_initial_monev_bot_schema.sql) — 4 tabel inti + fungsi *atomic refresh lock*.
2. [supabase/migrations/003_antigravity_daily_notes.sql](supabase/migrations/003_antigravity_daily_notes.sql) — tabel memori conversation Antigravity harian.
3. [supabase/migrations/004_reminder_snooze.sql](supabase/migrations/004_reminder_snooze.sql) — kolom `snoozed_until` untuk tombol tunda pengingat (`🔕 Ingatkan 17:00 / 20:00`).
4. Salin [supabase/seed.example.sql](supabase/seed.example.sql) menjadi `supabase/seed.sql` (diabaikan git), isi repo Anda, lalu jalankan di SQL Editor.

### 4. Verifikasi Lokal & Unit Test
```powershell
# TypeScript type-check
npm.cmd run typecheck

# Unit & Mock Integration Tests (Vitest + MockMonevServer)
npm.cmd test

# Production build check
npm.cmd run build

# Sinkronisasi sesi OAuth2 SIAPkerja 1x dari IP lokal ke Supabase (read-only)
npm.cmd run sync:session
```

### 5. Deploy ke Vercel, Webhook Telegram, & Reminder Cron
1. Deploy ke Vercel (`vercel.cmd deploy --prod --yes`) dan masukkan seluruh isi `.env` ke **Vercel → Project Settings → Environment Variables**.
2. Daftarkan webhook Telegram:
   ```powershell
   curl.exe -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" `
     -H "Content-Type: application/json" `
     -d "{\"url\":\"https://<DOMAIN_VERCEL>/api/telegram/webhook\",\"secret_token\":\"<TELEGRAM_WEBHOOK_SECRET>\"}"
   ```
3. Jalankan [supabase/migrations/002_pg_cron_reminder_schedule.sql](supabase/migrations/002_pg_cron_reminder_schedule.sql) di SQL Editor Supabase (ganti `<VERCEL_APP_URL>` & `<CRON_SECRET>`) untuk mengaktifkan reminder Senin–Sabtu `08:00–23:00 WIB`.
4. *(Opsional)* Pasang auto-sync conversation Antigravity di Windows (tiap 30 menit, *silent* tanpa popup):
   ```powershell
   npm.cmd run antigravity:sync:dry     # cek hasil sanitasi dulu
   npm.cmd run antigravity:sync         # sync pertama ke Vercel
   npm.cmd run antigravity:install-task # pasang auto-sync tiap 30 menit
   ```

---

## Daftar Scripts (`package.json`)

| Script | Fungsi |
| :--- | :--- |
| `npm.cmd run dev` | Menjalankan server development Next.js |
| `npm.cmd run build` | Build production Next.js |
| `npm.cmd run typecheck` | Pengecekan tipe TypeScript (`tsc --noEmit`) |
| `npm.cmd test` | Menjalankan seluruh unit & mock test Vitest |
| `npm.cmd run test:monev-readonly` | Uji koneksi live ke API Monev (100% read-only, blokir POST absensi) |
| `npm.cmd run sync:session` | Login OAuth2 dari IP lokal & simpan sesi terenkripsi ke Supabase |
| `npm.cmd run antigravity:sync` | Sinkronisasi riwayat conversation Antigravity hari ini ke Vercel |
| `npm.cmd run antigravity:sync:dry` | Cek preview hasil parsing & sanitasi Antigravity tanpa upload |
| `npm.cmd run antigravity:install-task` | Pasang Windows Task Scheduler auto-sync tiap 30 menit |
| `npm.cmd run antigravity:uninstall-task` | Hapus Windows Task Scheduler auto-sync |

---

## Dokumentasi Lengkap (`docs/`)

- [docs/overview.md](docs/overview.md) — Arsitektur sistem, struktur folder, dan standar keamanan.
- [docs/bot-and-rest-api.md](docs/bot-and-rest-api.md) — Panduan lengkap seluruh perintah Bot Telegram, tombol interaktif, aturan AI, dan spesifikasi 12 endpoint REST API.
- [docs/antigravity-sync.md](docs/antigravity-sync.md) — Arsitektur sinkronisasi percakapan Antigravity ke Vercel (`Rp0/bulan`) & sanitasi rahasia 2 lapis.
- [docs/api-monev.md](docs/api-monev.md) — Referensi endpoint asli `monev-api.maganghub.kemnaker.go.id/api/v1` & alur OAuth2 SIAPkerja.
