# Panduan Telegram Bot & REST API Internal

## 1. Daftar Perintah Telegram Bot

| Command | Fungsi |
| :--- | :--- |
| `/absen` | Mengecek status absen hari ini di MagangHub + ringkasan commit seluruh branch per repo, lalu menampilkan **3 pilihan mode absensi**. |
| `/commits` | Menampilkan daftar commit hari ini milik Anda di seluruh branch untuk semua repo aktif. |
| `/status` | Mengecek status kehadiran hari ini (`has_attendance`), hari libur, status sesi bot, dan mode `DRY-RUN`. |
| `/repo` | Menampilkan daftar repo + tombol aktif/nonaktif. Mendukung `/repo tambah owner/nama [alias]` dan `/repo hapus alias`. |
| `/login` | Login akun SIAPkerja langsung dari Telegram (atau via env `MONEV_EMAIL` & `MONEV_PASSWORD`), dengan penghapusan pesan password otomatis. |
| `/izin` | Membuat laporan `ON_LEAVE` (minimal 100 karakter) dengan preview sebelum kirim. |
| `/help` | Menampilkan panduan singkat bot. |

### Alur Preview Sebelum Submit
Setiap mode absensi selalu menampilkan preview 3 kolom beserta jumlah karakter dan tombol:
- **Kirim ke MagangHub** *(atau **Simulasi Kirim (Dry-Run)** bila `MONEV_DRY_RUN=true`)*
- **Revisi via Chat** *(ketik instruksi revisi, AI langsung memperbarui draf)*
- **Generate Ulang**
- **Format Tap-to-Copy** *(mengubah tiap kolom ke blok `<code>` agar sekali sentuh langsung tersalin)*
- **Batal**

---

## 2. Jadwal Reminder Otomatis

Endpoint `GET /api/cron/reminder` dipicu setiap **Senin–Sabtu pukul 08:00, 10:00, 12:00, 14:00, 16:00, 18:00, 20:00, 22:00, dan 23:00 WIB**:
- **Otomatis Skip** pada hari Minggu, hari libur nasional, *scheduled off-day*, atau jika `has_attendance === true`.
- **Anti-Spam**: Tidak mengirim ulang jika pengingat sebelumnya baru dikirim `< 50` menit yang lalu (kecuali pengingat terakhir pukul `23:00 WIB`).
- **Multi-Akun**: Dikirim ke seluruh Chat ID yang terdaftar di `TELEGRAM_CHAT_ID` (dipisah koma).

---

## 3. REST API Endpoints

Semua endpoint di bawah (selain `/api/telegram/webhook` dan `/api/cron/reminder`) menggunakan header `Authorization: Bearer <API_SECRET_KEY>`.

| Method & Path | Keterangan |
| :--- | :--- |
| `POST /api/telegram/webhook` | Menerima update Telegram (`X-Telegram-Bot-Api-Secret-Token`). |
| `GET /api/cron/reminder` | Trigger reminder terjadwal (`Authorization: Bearer <CRON_SECRET>`). |
| `POST /api/monev/login` | Login via `{ username, password }` atau `{ rawCurlOrCallbackUrl }`. |
| `GET /api/monev/status` | Cek status live MagangHub, profil peserta, survei pemblokir, & status sesi. |
| `GET /api/repos` | Daftar seluruh repository yang dipantau. |
| `POST /api/repos` | Tambah repository baru `{ repo: "owner/name", alias?: "..." }`. |
| `PATCH /api/repos/[id]` | Ubah `isActive` atau `alias` repository. |
| `DELETE /api/repos/[id]` | Hapus repository berdasarkan ID atau alias. |
| `GET /api/commits/today` | Ambil commit hari ini (`?date=YYYY-MM-DD&repo=alias`). |
| `POST /api/attendance/preview` | Generate preview 3 kolom `{ mode, date?, repos?, extraNotes? }`. |
| `POST /api/attendance/submit` | Submit berdasarkan `{ draftId }` hasil preview (menghormati `MONEV_DRY_RUN`). |
