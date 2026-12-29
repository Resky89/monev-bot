# Panduan Lengkap Perintah Telegram Bot & REST API

## 1. Daftar Perintah Telegram Bot

Bot hanya merespons Chat ID yang terdaftar di `TELEGRAM_CHAT_ID` (mendukung multi-akun dipisah koma, mis. `111111111,222222222`).

### `/start` dan `/menu`
- Mendaftarkan menu perintah bot (`setMyCommands`) dan menampilkan **Dashboard Menu Utama 2-Kolom** (`📝 Absen Hari Ini`, `💻 Commit Hari Ini`, `💬 Conversations`, `📅 Rekap Bulanan`, `⚠️ Cek Revisi`, `📊 Status & Token`, `📁 Kelola Repo`, `🏥 Ajukan Izin`) dengan ringkasan status hari ini dalam `<blockquote>`.

### `/riwayat`
- Mengambil rekap kehadiran bulan berjalan (`GET /api/v1/attendances` + `GET /api/v1/daily-logs` + `GET /api/v1/surveys`), menampilkan jumlah **Hadir Approved**, **Menunggu Review**, **Perlu Revisi**, **Izin (`ON_LEAVE`)**, **Alpha**, 7 catatan terakhir, dan peringatan jika survei akhir program aktif.

### `/revisi`
- Mencari logbook bulan ini yang berstatus **`NEEDS_REVISION`** beserta catatan mentor (`reviewer_notes`).
- Klik **`✨ Buat Draf Revisi`** agar Gemini AI langsung menyusun perbaikan berdasarkan catatan mentor, tampilkan preview, lalu 1 klik kirim ke `PUT /api/v1/daily-logs/{id}` (`state: "REVISION_SUBMITTED"`).

### `/refresh`
- Memperbarui `access_token` (6 jam) dan memperpanjang *rolling* `monev_refresh_token` (+30 hari) langsung dari HP (berjalan di Vercel meski laptop mati).

### `/help`
- Menampilkan ringkasan panduan penggunaan bot.

### `/login` (atau `/sesi`)
- Menghubungkan bot ke akun SIAPkerja / MagangHub Anda:
  - Jika `MONEV_EMAIL` & `MONEV_PASSWORD` terisi di env, bot langsung mencoba login OAuth2 otomatis.
  - Jika kosong, bot meminta Email/No. HP dan Password lewat chat lalu **langsung menghapus pesan password Anda** (`deleteMessage`).
  - Jika IP Vercel ditantang Cloudflare, jalankan 1x `npm.cmd run sync:session` dari laptop lokal agar sesi independen bot langsung tersimpan terenkripsi di Supabase (lalu diperpanjang otomatis tiap refresh).

### `/status`
- Mengecek status live dari server MagangHub (`GET /api/v1/users/me/home` & profil):
  - Tanggal server hari ini & status kehadiran (**Belum Absen**, **Sudah Absen**, atau **Hari Libur**).
  - Nama peserta, instansi magang, status sesi (`ACTIVE`/`EXPIRED`), dan status mode `DRY-RUN`/`LIVE`.

### `/commits`
- Memindai **seluruh branch** pada semua repository aktif di `tracked_repos` untuk tanggal hari ini (`Asia/Jakarta`), menampilkan:
  - Nama repo & daftar branch yang disentuh.
  - Daftar commit khusus milik author Anda (`GITHUB_AUTHOR_LOGINS` / `GITHUB_AUTHOR_EMAILS`) beserta jam WIB dan pesan commit.
  - Peringatan ringan jika ada repo yang gagal diakses (tanpa menjatuhkan repo lainnya).

### `/chats`
- Menampilkan daftar **Conversations Antigravity hari ini** (judul asli + folder proyek + jumlah chat hari ini) dengan tombol checklist **`☑️` / `⬜`**:
  - Percakapan bertanda **`☑️`** akan otomatis disertakan sebagai memori AI pada Mode 2 & Mode 3.
  - Percakapan bertanda **`⬜`** dikecualikan (proyek yang terdaftar di `ANTIGRAVITY_EXCLUDE_PROJECTS` otomatis berstatus `⬜` saat sync pertama).
  - Tersedia tombol shortcut **`📝 Lanjut ke Menu /absen`**.

### `/repo`
Mengelola daftar repository GitHub yang dipantau bot:
- `/repo` — Menampilkan seluruh repo beserta tombol inline **Aktifkan / Nonaktifkan**.
- `/repo tambah <owner/nama-repo> [alias]` — Menambahkan repo baru (menerima format `owner/nama` maupun URL penuh `https://github.com/owner/nama.git`) setelah diverifikasi aksesnya ke GitHub API.
- `/repo hapus <alias>` — Menghapus repo dari daftar pantauan.

### `/absen`
Alur utama pengisian kehadiran harian:
1. Bot mengecek terlebih dahulu apakah Anda sudah absen hari ini (`has_attendance` di MagangHub & `attendance_logs` lokal). **Jika sudah absen, perintah langsung diblokir.**
2. Menampilkan ringkasan **Commit Hari Ini**, **Memory Conversation Aktif**, tombol **`💬 Pilih Conversation (X/Y aktif)`**, serta **3 Pilihan Mode**:
   - **`1. Auto dari Commit`** — Jika ada commit di `> 1` repo hari ini, bot menampilkan checklist pemilihan repo (`☑️`/`⬜`) sebelum menyusun 3 kolom logbook.
   - **`2. Commit + Kegiatan Lain`** — Menggabungkan commit hari ini dengan ketikan teks, **🎙️ Voice Note Telegram**, atau 1 klik **`⚡ Langsung Pakai Commit + Riwayat Antigravity`**.
   - **`3. Kegiatan Tanpa Commit`** — Klik **`⚡ Auto dari Riwayat Antigravity`**, rekam **🎙️ Voice Note**, atau ketik manual kegiatan non-koding Anda.
3. **Layar Preview (Wajib Sebelum Kirim)**:
   Menampilkan isi lengkap + jumlah karakter untuk *Uraian aktivitas*, *Pembelajaran yang diperoleh*, dan *Kendala yang dialami* beserta 5 tombol:
   - **`✅ Kirim ke MagangHub`** *(atau **`🧪 Simulasi Kirim (Dry-Run)`** saat `MONEV_DRY_RUN=true`)* — Mengirim ke `POST /api/v1/attendances/with-daily-log` beserta koordinat lokasi magang Anda.
   - **`✏️ Revisi via Chat`** — Ketik arahan revisi bebas, AI langsung memperbarui preview.
   - **`🔄 Generate Ulang`** — Menyusun ulang versi baru dari Gemini AI.
   - **`📋 Format Tap-to-Copy`** — Mengubah teks ke blok `<code>` siap salin satu sentuhan.
   - **`❌ Batal`** — Membatalkan draf.

### `/izin`
- Mengajukan status **Tidak Hadir Dengan Keterangan (`ON_LEAVE`)** untuk izin/sakit (minimal 100 karakter) dengan layar preview sebelum kirim ke `POST /api/v1/attendances`.
- **Otomatis diblokir** jika Anda sudah absen pada hari tersebut.

---

## 2. Aturan Penulisan AI (`logbook-generator.ts`)

1. Panjang setiap kolom (`activity_log`, `lesson_learned`, `obstacles`) ditargetkan **150–380 karakter** (validasi keras `>= 105` karakter + 1x *self-correction retry* jika kurang).
2. **Urutan Kronologis**: Commit Git + aktivitas Antigravity digabungkan dalam satu timeline dari paling awal ke paling akhir.
3. **Larangan Kata Keterangan Waktu**: Tidak memakai kata keterangan waktu apa pun (termasuk *"hari ini"*, *"pagi ini"*, *"siang ini"*, *"sore ini"*, *"malam ini"*, atau jam spesifik) — langsung mulai dengan *"Saya..."* dan gunakan kata sambung alur (*"lalu"*, *"kemudian"*, *"setelah itu"*).
4. **Natural & Tanpa Istilah Meta**: Tidak mencantumkan hash commit, path/ekstensi file mentah (`.php`, `.ts`), frasa klise AI, maupun kata *"AI / bot / Antigravity / percakapan"*.

---

## 3. Jadwal Reminder Otomatis

Endpoint `GET /api/cron/reminder` dipicu oleh Supabase `pg_cron` setiap **Senin–Sabtu pukul `08:00, 10:00, 12:00, 14:00, 16:00, 18:00, 20:00, 22:00, dan 23:00 WIB`**:
- **Otomatis berhenti** jika hari Minggu, hari libur resmi/scheduled off-day, sudah kirim absensi via bot (`attendance_logs.submitted_at`), atau sudah absen di web MagangHub (`has_attendance === true`).
- **Anti-Spam**: Tidak mengirim ulang dalam jarak `< 50` menit (kecuali pengingat terakhir `23:00 WIB`).
- **Snooze Reminder:** Pesan pengingat pagi/siang menyertakan tombol **`🔕 Ingatkan 17:00`** dan **`🔕 Ingatkan 20:00`** (`attendance_logs.snoozed_until`) agar tidak mengganggu fokus kerja namun tetap mengingatkan sebelum batas `23:59 WIB`.
- **Multi-Akun Resilien:** Dikirim ke semua Chat ID di `TELEGRAM_CHAT_ID` memakai `Promise.allSettled`.

---

## 4. Spesifikasi REST API Internal

Semua endpoint di bawah (selain `/api/telegram/webhook` & `/api/cron/reminder`) menggunakan header `Authorization: Bearer <API_SECRET_KEY>`.

| Method & Path | Keterangan |
| :--- | :--- |
| `POST /api/telegram/webhook` | Webhook update Telegram (`X-Telegram-Bot-Api-Secret-Token`). |
| `GET /api/cron/reminder` | Trigger reminder terjadwal (`Authorization: Bearer <CRON_SECRET>`). |
| `POST /api/monev/login` | Login via `{ username, password }` atau `{ rawCurlOrCallbackUrl }`. |
| `GET /api/monev/status` | Cek status live MagangHub, profil peserta, survei pemblokir, & status sesi. |
| `GET /api/repos` | Daftar seluruh repository yang dipantau. |
| `POST /api/repos` | Tambah repository baru `{ repo: "owner/name", alias?: "..." }`. |
| `PATCH /api/repos/[id]` | Ubah `isActive` atau `alias` repository. |
| `DELETE /api/repos/[id]` | Hapus repository berdasarkan ID atau alias. |
| `GET /api/commits/today` | Ambil commit hari ini (`?date=YYYY-MM-DD&repo=alias`). |
| `POST /api/antigravity/sync` | Terima & sanitasi ringkasan conversation Antigravity dari worker lokal. |
| `GET /api/antigravity/today` | Ambil daftar conversation Antigravity tersinkron (`?date=YYYY-MM-DD`). |
| `POST /api/attendance/preview` | Generate preview 3 kolom `{ mode, date?, repos?, extraNotes? }`. |
| `POST /api/attendance/submit` | Submit berdasarkan `{ draftId }` hasil preview (menghormati `MONEV_DRY_RUN`). |
