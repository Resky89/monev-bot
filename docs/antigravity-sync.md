# Panduan Sinkronisasi Conversation Antigravity ke Vercel (`Rp0/bulan`)

Fitur ini memungkinkan bot Telegram di Vercel membaca ringkasan pekerjaan Anda dari **percakapan Antigravity hari ini** (termasuk aktivitas non-commit seperti desain UI FigCraft/Figma, riset, atau diskusi teknis) tanpa biaya VPS/tunnel.

---

## 1. Cara Kerja

```text
[Laptop Windows]
  C:\Users\<USER>\.gemini\antigravity\brain\<uuid>\.system_generated\logs\transcript.jsonl
  C:\Users\<USER>\.gemini\antigravity\annotations\<uuid>.pbtxt  (judul asli conversation)
        │
        ▼  scripts/sync-antigravity.ts (silent via Windows Task Scheduler tiap 30 menit)
        │  - Hanya ambil turn pada tanggal hari ini (Asia/Jakarta)
        │  - Abaikan percakapan subagent & output tool mentah (GENERIC)
        │  - Sanitasi rahasia lapis 1 (token, JWT, password, metadata)
        │  - Lewati upload jika content hash tidak berubah (.antigravity-sync-cursor.json)
        ▼
[Vercel Production] POST /api/antigravity/sync (Bearer API_SECRET_KEY)
        │  - Validasi Zod + sanitasi rahasia lapis 2
        │  - Idempotent UPSERT ke Supabase (menjaga toggle manual is_excluded)
        ▼
[Supabase] public.antigravity_daily_notes
        │
        ▼
[Telegram @monev_sky_bot] /chats & /absen -> checklist ☑️ / ⬜ memori AI
```

---

## 2. Perintah Pengelolaan Lokal (Windows)

```powershell
# 1. Lihat percakapan hari ini yang terdeteksi (tanpa upload ke Vercel)
npm.cmd run antigravity:sync:dry

# 2. Jalankan sinkronisasi manual 1x ke Vercel
npm.cmd run antigravity:sync

# 3. Sinkronisasi tanggal tertentu atau paksa kirim ulang
npx.cmd tsx --env-file=.env scripts/sync-antigravity.ts --date=2026-12-28 --force

# 4. Pasang auto-sync silent tiap 30 menit di Windows Task Scheduler (tanpa perlu Admin)
npm.cmd run antigravity:install-task

# 5. Hapus auto-sync dari Windows Task Scheduler
npm.cmd run antigravity:uninstall-task
```

---

## 3. Pengaturan Proyek yang Dikecualikan Default

Di `.env` (dan Vercel Environment Variables), Anda dapat mengatur:
```dotenv
ANTIGRAVITY_EXCLUDE_PROJECTS=monev-magang-bot
```
Percakapan dari proyek tersebut tetap muncul di `/chats` agar bisa dicentang manual bila sewaktu-waktu dibutuhkan, tetapi secara default berstatus `⬜` (*excluded*) supaya tidak ikut masuk ke logbook magang Anda.
