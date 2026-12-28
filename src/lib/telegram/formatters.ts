import { formatIndonesianDate } from "@/domain/jakarta-time";
import type {
  AntigravityDailyNote,
  AttendanceMode,
  GeneratedLogbookDraft,
  MonevHomeStatus,
  RepoDailyCommitGroup,
  TrackedRepo,
} from "@/domain/types";
import {
  escapeTelegramHtml,
  type TelegramBotCommand,
  type TelegramInlineKeyboardMarkup,
} from "./client";

export const MONEV_BOT_COMMANDS: TelegramBotCommand[] = [
  { command: "absen", description: "Mulai absensi (3 mode + preview sebelum kirim)" },
  { command: "commits", description: "Lihat commit hari ini di semua branch & repo" },
  { command: "chats", description: "Lihat & pilih riwayat percakapan Antigravity hari ini" },
  { command: "status", description: "Cek status absen hari ini & sesi MagangHub" },
  { command: "refresh", description: "Perbarui access & refresh token langsung dari HP" },
  { command: "repo", description: "Lihat, tambah, aktif/nonaktif, atau hapus repo" },
  { command: "login", description: "Login / pulihkan sesi otomatis ke MagangHub" },
  { command: "izin", description: "Buat laporan Tidak Hadir Dengan Keterangan" },
  { command: "help", description: "Panduan penggunaan bot" },
];

export function formatHelpMessage(): string {
  return [
    "<b>Monev MagangHub Bot</b>",
    "Asisten absensi otomatis dengan pembacaan commit seluruh branch &amp; preview sebelum kirim.",
    "",
    "<b>Perintah Utama</b>",
    "• /absen — Cek commit hari ini &amp; pilih <b>3 Mode Absensi</b>",
    "• /commits — Lihat commit hari ini di semua branch beserta nama repo",
    "• /status — Cek apakah hari ini sudah absen atau libur di MagangHub",
    "• /repo — Kelola daftar repository GitHub yang dipantau",
    "• /login — Login akun SIAPkerja (sesi otomatis diperpanjang 30 hari)",
    "• /izin — Buat pengajuan izin/sakit (<code>ON_LEAVE</code>)",
    "",
    "<b>3 Pilihan Mode Absensi</b>",
    "1. <b>Auto dari Commit</b> — disusun otomatis dari commit hari ini",
    "2. <b>Commit + Kegiatan Lain</b> — gabung commit + aktivitas di luar koding",
    "3. <b>Tanpa Commit</b> — murni dari kegiatan harian (misal desain UI/rapat)",
  ].join("\n");
}

export function formatCommitsSummary(
  dateStr: string,
  groups: RepoDailyCommitGroup[],
): string {
  const lines: string[] = [
    `<b>Commit Hari Ini (${escapeTelegramHtml(formatIndonesianDate(dateStr))})</b>`,
    "",
  ];

  const withCommits = groups.filter((g) => g.commits.length > 0);
  const failedRepos = groups.filter((g) => Boolean(g.error));
  const withoutCommits = groups.filter(
    (g) => g.commits.length === 0 && !g.error,
  );

  if (withCommits.length === 0) {
    lines.push("Belum ada commit yang terdeteksi hari ini di seluruh branch repo aktif.");
  } else {
    for (const group of withCommits) {
      lines.push(
        `<b>${escapeTelegramHtml(group.repoAlias)}</b> (<code>${escapeTelegramHtml(group.repoFullName)}</code>)`,
      );
      lines.push(
        `Branch: <code>${escapeTelegramHtml(group.branchesTouched.join(", "))}</code>`,
      );
      for (const c of group.commits.slice(0, 5)) {
        lines.push(
          `  • <code>${escapeTelegramHtml(c.shortSha)}</code> (${c.committedAtWib}) ${escapeTelegramHtml(c.message)}`,
        );
      }
      if (group.commits.length > 5) {
        lines.push(`  <i>...dan ${group.commits.length - 5} commit lainnya</i>`);
      }
      lines.push("");
    }
  }

  if (withoutCommits.length > 0) {
    lines.push(
      `<i>Repo tanpa commit hari ini: ${escapeTelegramHtml(withoutCommits.map((g) => g.repoAlias).join(", "))}</i>`,
    );
  }

  if (failedRepos.length > 0) {
    lines.push(
      `<i>⚠️ Tidak dapat diakses (cek izin/hapus via /repo): ${escapeTelegramHtml(failedRepos.map((g) => g.repoAlias).join(", "))}</i>`,
    );
  }

  return lines.join("\n");
}

export function formatAbsenLauncherMessage(params: {
  homeStatus: MonevHomeStatus | null;
  dateStr: string;
  groups: RepoDailyCommitGroup[];
  antigravityNotes?: AntigravityDailyNote[];
  dryRun: boolean;
}): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  const statusBadge = params.homeStatus
    ? params.homeStatus.has_attendance
      ? "SUDAH ABSEN"
      : params.homeStatus.is_holiday || params.homeStatus.is_scheduled_off_day
        ? "HARI LIBUR"
        : "BELUM ABSEN"
    : "SESI BELUM TERHUBUNG (/login)";

  const dryRunNote = params.dryRun
    ? "\n<i>Mode Keamanan: DRY-RUN AKTIF (tidak akan mengirim absen asli).</i>"
    : "";

  const allNotes = params.antigravityNotes ?? [];
  const activeNotes = allNotes.filter((n) => !n.isExcluded);
  const antigravitySection =
    activeNotes.length > 0
      ? [
          "",
          `<b>Memory Conversation Aktif (${activeNotes.length}/${allNotes.length}):</b>`,
          ...activeNotes.map(
            (n) =>
              `  ☑️ <b>${escapeTelegramHtml(n.title)}</b> · 📁 <code>${escapeTelegramHtml(n.projectTag)}</code> (${n.turnCount} chat)`,
          ),
        ].join("\n")
      : allNotes.length > 0
        ? `\n<i>Memory Conversation: 0/${allNotes.length} dipilih (klik tombol di bawah untuk memilih).</i>`
        : "";

  const text = [
    `<b>Absensi MagangHub — ${escapeTelegramHtml(formatIndonesianDate(params.dateStr))}</b>`,
    `Status Server: <b>${statusBadge}</b>${dryRunNote}`,
    "",
    formatCommitsSummary(params.dateStr, params.groups),
    antigravitySection,
    "",
    "Pilih metode penyusunan laporan hari ini:",
  ]
    .filter((s) => s !== "")
    .join("\n");

  const keyboard = [
    [
      {
        text: "1. Auto dari Commit",
        callback_data: `mode:COMMIT_ONLY:${params.dateStr}`,
      },
    ],
    [
      {
        text: "2. Commit + Kegiatan Lain",
        callback_data: `mode:COMMIT_PLUS_EXTRA:${params.dateStr}`,
      },
    ],
    [
      {
        text: "3. Kegiatan Tanpa Commit",
        callback_data: `mode:MANUAL_ONLY:${params.dateStr}`,
      },
    ],
  ];

  if (allNotes.length > 0) {
    keyboard.push([
      {
        text: `💬 Pilih Conversation (${activeNotes.length}/${allNotes.length} aktif)`,
        callback_data: `chatpick:${params.dateStr}`,
      },
    ]);
  }

  return {
    text,
    replyMarkup: { inline_keyboard: keyboard },
  };
}

export function formatPreviewMessage(params: {
  stateId: string;
  dateStr: string;
  mode: AttendanceMode;
  draft: GeneratedLogbookDraft;
  reposUsed: string[];
  dryRun: boolean;
  tapToCopy?: boolean;
}): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  const modeLabel =
    params.mode === "COMMIT_ONLY"
      ? "Auto dari Commit"
      : params.mode === "COMMIT_PLUS_EXTRA"
        ? "Commit + Kegiatan Lain"
        : "Hanya Kegiatan (Tanpa Commit)";

  const wrap = (val: string) =>
    params.tapToCopy
      ? `<code>${escapeTelegramHtml(val)}</code>`
      : escapeTelegramHtml(val);

  const repoLine =
    params.reposUsed.length > 0
      ? `Repo: <code>${escapeTelegramHtml(params.reposUsed.join(", "))}</code>\n`
      : "";

  const text = [
    `<b>Preview Absensi — ${escapeTelegramHtml(formatIndonesianDate(params.dateStr))}</b>`,
    `Mode: <b>${modeLabel}</b>`,
    repoLine +
      `<b>1. Uraian aktivitas</b> (${params.draft.activity_log.length} kar)`,
    wrap(params.draft.activity_log),
    "",
    `<b>2. Pembelajaran yang diperoleh</b> (${params.draft.lesson_learned.length} kar)`,
    wrap(params.draft.lesson_learned),
    "",
    `<b>3. Kendala yang dialami</b> (${params.draft.obstacles.length} kar)`,
    wrap(params.draft.obstacles),
  ].join("\n");

  const submitLabel = params.dryRun
    ? "🧪 Simulasi Kirim (Dry-Run)"
    : "✅ Kirim ke MagangHub";

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [{ text: submitLabel, callback_data: `sub:${params.stateId}` }],
        [
          { text: "✏️ Revisi via Chat", callback_data: `rev:${params.stateId}` },
          { text: "🔄 Generate Ulang", callback_data: `reg:${params.stateId}` },
        ],
        [
          {
            text: params.tapToCopy ? "📄 Mode Normal" : "📋 Format Tap-to-Copy",
            callback_data: `cpy:${params.stateId}:${params.tapToCopy ? "0" : "1"}`,
          },
          { text: "❌ Batal", callback_data: `can:${params.stateId}` },
        ],
      ],
    },
  };
}

export function formatRepoListMessage(repos: TrackedRepo[]): {
  text: string;
  replyMarkup: TelegramInlineKeyboardMarkup;
} {
  const lines = [
    "<b>Daftar Repository Dipantau</b>",
    "",
    ...repos.map(
      (r, idx) =>
        `${idx + 1}. ${r.isActive ? "🟢" : "⚪"} <b>${escapeTelegramHtml(r.alias)}</b> — <code>${escapeTelegramHtml(r.fullName)}</code>`,
    ),
    "",
    "Tambah repo baru: <code>/repo tambah owner/nama-repo [alias]</code>",
    "Hapus repo: <code>/repo hapus alias</code>",
  ];

  const buttons = repos.map((r) => [
    {
      text: `${r.isActive ? "Nonaktifkan" : "Aktifkan"} ${r.alias}`,
      callback_data: `repotog:${r.id}`,
    },
  ]);

  return {
    text: lines.join("\n"),
    replyMarkup: { inline_keyboard: buttons },
  };
}

export function formatAntigravityChatsMessage(
  dateStr: string,
  notes: AntigravityDailyNote[],
  showBackToAbsen = false,
): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  if (notes.length === 0) {
    return {
      text: [
        `<b>Conversations Hari Ini (${escapeTelegramHtml(formatIndonesianDate(dateStr))})</b>`,
        "",
        "Belum ada percakapan Antigravity yang tersinkron untuk hari ini.",
        "<i>Jalankan <code>npm run antigravity:sync</code> di laptop atau tunggu auto-sync 30 menit.</i>",
      ].join("\n"),
      replyMarkup: { inline_keyboard: [] },
    };
  }

  const activeCount = notes.filter((n) => !n.isExcluded).length;
  const lines = [
    `<b>Pilih Memory Conversation (${escapeTelegramHtml(formatIndonesianDate(dateStr))})</b>`,
    `Terpilih: <b>${activeCount}/${notes.length}</b> — klik tombol di bawah untuk mencentang percakapan yang ingin dijadikan memori AI hari ini:`,
    "",
    ...notes.map(
      (n) =>
        `${n.isExcluded ? "⬜" : "☑️"} <b>${escapeTelegramHtml(n.title)}</b>\n   📁 <code>${escapeTelegramHtml(n.projectTag)}</code> · ${n.turnCount} chat hari ini`,
    ),
  ];

  const backFlag = showBackToAbsen ? "1" : "0";
  const buttons = notes.map((n) => [
    {
      text: `${n.isExcluded ? "⬜" : "☑️"} ${n.title.slice(0, 32)} · ${n.projectTag}`,
      callback_data: `chattog:${n.id}:${dateStr}:${backFlag}`,
    },
  ]);

  buttons.push([
    {
      text: showBackToAbsen ? "⬅️ Kembali ke Menu /absen" : "📝 Lanjut ke Menu /absen",
      callback_data: `absenback:${dateStr}`,
    },
  ]);

  return {
    text: lines.join("\n"),
    replyMarkup: { inline_keyboard: buttons },
  };
}

export function formatReminderMessage(params: {
  dateStr: string;
  hourWib: number;
  groups: RepoDailyCommitGroup[];
}): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  const totalCommits = params.groups.reduce((s, g) => s + g.commits.length, 0);
  const repoNames = params.groups
    .filter((g) => g.commits.length > 0)
    .map((g) => `${g.repoAlias} (${g.commits.length})`)
    .join(", ");

  const urgency =
    params.hourWib >= 23
      ? "🚨 <b>PENGINGAT TERAKHIR (23:00 WIB)</b>"
      : params.hourWib >= 20
        ? `⏰ <b>Pengingat Malam (${params.hourWib}:00 WIB)</b>`
        : `🔔 <b>Pengingat Absen MagangHub (${String(params.hourWib).padStart(2, "0")}:00 WIB)</b>`;

  const commitHint =
    totalCommits > 0
      ? `Terdeteksi <b>${totalCommits} commit</b> hari ini di repo: <code>${escapeTelegramHtml(repoNames)}</code>.`
      : "Belum ada commit hari ini — Anda tetap bisa absen dengan Mode 3 (Kegiatan Tanpa Commit).";

  const text = [
    urgency,
    "",
    `Anda belum mengisi absensi untuk <b>${escapeTelegramHtml(formatIndonesianDate(params.dateStr))}</b>.`,
    commitHint,
    "",
    "Pilih mode absensi di bawah untuk membuat preview langsung:",
  ].join("\n");

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          {
            text: "1. Auto dari Commit",
            callback_data: `mode:COMMIT_ONLY:${params.dateStr}`,
          },
        ],
        [
          {
            text: "2. Commit + Kegiatan Lain",
            callback_data: `mode:COMMIT_PLUS_EXTRA:${params.dateStr}`,
          },
        ],
        [
          {
            text: "3. Kegiatan Tanpa Commit",
            callback_data: `mode:MANUAL_ONLY:${params.dateStr}`,
          },
        ],
      ],
    },
  };
}
