import { formatIndonesianDate } from "@/domain/jakarta-time";
import type {
  AntigravityDailyNote,
  AttendanceMode,
  GeneratedLogbookDraft,
  MonevAttendanceRecord,
  MonevDailyLogRecord,
  MonevHomeStatus,
  MonevSurveyItem,
  RepoDailyCommitGroup,
  TrackedRepo,
} from "@/domain/types";
import {
  escapeTelegramHtml,
  type TelegramBotCommand,
  type TelegramInlineKeyboardMarkup,
} from "./client";

const DIVIDER = "━━━━━━━━━━━━━━━━━━";

export const MONEV_BOT_COMMANDS: TelegramBotCommand[] = [
  { command: "menu", description: "Buka Dashboard Menu Utama (1-tap)" },
  { command: "absen", description: "Mulai absensi (3 mode + Voice Note + Preview)" },
  { command: "riwayat", description: "Rekap kehadiran & status approval bulan ini" },
  { command: "revisi", description: "Cek & perbaiki logbook revisi dari mentor" },
  { command: "commits", description: "Lihat commit hari ini di semua branch & repo" },
  { command: "chats", description: "Pilih conversation Antigravity hari ini" },
  { command: "status", description: "Cek status absen hari ini & sesi MagangHub" },
  { command: "refresh", description: "Perbarui token rolling (+30 hari) dari HP" },
  { command: "repo", description: "Kelola daftar repository GitHub" },
  { command: "login", description: "Login / pulihkan sesi MagangHub" },
  { command: "izin", description: "Ajukan Tidak Hadir Dengan Keterangan" },
  { command: "help", description: "Panduan singkat bot" },
];

export function formatMainMenuMessage(params: {
  dateStr: string;
  homeStatus: MonevHomeStatus | null;
  needsRevisionCount: number;
  dryRun: boolean;
}): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  const statusLine = params.homeStatus
    ? params.homeStatus.has_attendance
      ? "✅ <b>Sudah Absen Hari Ini</b>"
      : params.homeStatus.is_holiday || params.homeStatus.is_scheduled_off_day
        ? `🏖️ <b>Hari Libur</b> (${escapeTelegramHtml(params.homeStatus.holiday?.name ?? "Jadwal Libur")})`
        : "⏳ <b>Belum Absen Hari Ini</b>"
    : "⚠️ <b>Sesi Belum Terhubung</b> (ketik /login)";

  const revisionAlert =
    params.needsRevisionCount > 0
      ? `\n⚠️ <b>${params.needsRevisionCount} logbook perlu revisi mentor!</b>`
      : "";

  const modeBadge = params.dryRun ? "🧪 Mode Dry-Run (Simulasi)" : "🟢 Mode Live";

  const text = [
    "<b>🤖 Monev MagangHub Assistant</b>",
    `<i>${escapeTelegramHtml(formatIndonesianDate(params.dateStr))}</i>`,
    DIVIDER,
    `<blockquote>${statusLine}${revisionAlert}\n${modeBadge}</blockquote>`,
    "Pilih menu di bawah tanpa perlu mengetik perintah:",
  ].join("\n");

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: "📝 Absen Hari Ini", callback_data: "nav:absen" },
          { text: "💻 Commit Hari Ini", callback_data: "nav:commits" },
        ],
        [
          { text: "💬 Conversations", callback_data: "nav:chats" },
          { text: "📅 Rekap Bulanan", callback_data: "nav:riwayat" },
        ],
        [
          {
            text:
              params.needsRevisionCount > 0
                ? `⚠️ Revisi (${params.needsRevisionCount})`
                : "⚠️ Cek Revisi",
            callback_data: "nav:revisi",
          },
          { text: "📊 Status & Token", callback_data: "nav:status" },
        ],
        [
          { text: "📁 Kelola Repo", callback_data: "nav:repo" },
          { text: "🏥 Ajukan Izin", callback_data: "nav:izin" },
        ],
      ],
    },
  };
}

export function formatHelpMessage(): string {
  return [
    "<b>🤖 Panduan Monev MagangHub Bot</b>",
    DIVIDER,
    "<b>Navigasi Cepat</b>",
    "• /menu — Buka dashboard tombol 2 kolom (paling praktis di HP)",
    "• /absen — Mulai absensi (3 mode + 🎙️ Voice Note + Preview)",
    "• /riwayat — Rekap kehadiran &amp; approval bulan berjalan",
    "• /revisi — Cek &amp; perbaiki otomatis logbook revisi mentor",
    "",
    "<b>Data &amp; Sesi</b>",
    "• /commits — Commit hari ini di seluruh branch repo aktif",
    "• /chats — Pilih conversation Antigravity untuk memori AI",
    "• /repo — Tambah/nonaktifkan/hapus repository GitHub",
    "• /status &amp; /refresh — Cek status &amp; perpanjang token +30 hari",
    "• /izin — Pengajuan Tidak Hadir Dengan Keterangan (<code>ON_LEAVE</code>)",
  ].join("\n");
}

export function formatCommitsSummary(
  dateStr: string,
  groups: RepoDailyCommitGroup[],
): string {
  const lines: string[] = [
    `<b>💻 Commit Hari Ini</b> · <i>${escapeTelegramHtml(formatIndonesianDate(dateStr))}</i>`,
    "",
  ];

  const withCommits = groups.filter((g) => g.commits.length > 0);
  const failedRepos = groups.filter((g) => Boolean(g.error));
  const withoutCommits = groups.filter(
    (g) => g.commits.length === 0 && !g.error,
  );

  if (withCommits.length === 0) {
    lines.push("<i>Belum ada commit yang terdeteksi hari ini di seluruh branch repo aktif.</i>");
  } else {
    for (const group of withCommits) {
      lines.push(
        `📦 <b>${escapeTelegramHtml(group.repoAlias)}</b> · <code>${escapeTelegramHtml(group.branchesTouched.join(", "))}</code>`,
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
      `<i>Tanpa commit hari ini: ${escapeTelegramHtml(withoutCommits.map((g) => g.repoAlias).join(", "))}</i>`,
    );
  }

  if (failedRepos.length > 0) {
    lines.push(
      `<i>⚠️ Gagal akses (cek izin via /repo): ${escapeTelegramHtml(failedRepos.map((g) => g.repoAlias).join(", "))}</i>`,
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
      ? "✅ SUDAH ABSEN"
      : params.homeStatus.is_holiday || params.homeStatus.is_scheduled_off_day
        ? "🏖️ HARI LIBUR"
        : "⏳ BELUM ABSEN"
    : "⚠️ SESI BELUM TERHUBUNG (/login)";

  const dryRunNote = params.dryRun
    ? "\n🧪 <i>DRY-RUN AKTIF (simulasi aman, tidak POST ke Kemnaker)</i>"
    : "";

  const allNotes = params.antigravityNotes ?? [];
  const activeNotes = allNotes.filter((n) => !n.isExcluded);
  const antigravitySection =
    activeNotes.length > 0
      ? [
          "",
          `<b>💬 Memory Conversation Aktif (${activeNotes.length}/${allNotes.length}):</b>`,
          ...activeNotes.map(
            (n) =>
              `  ☑️ <b>${escapeTelegramHtml(n.title)}</b> · 📁 <code>${escapeTelegramHtml(n.projectTag)}</code> (${n.turnCount} chat)`,
          ),
        ].join("\n")
      : allNotes.length > 0
        ? `\n<i>💬 Memory Conversation: 0/${allNotes.length} dipilih.</i>`
        : "";

  const text = [
    `<b>📝 Absensi MagangHub</b> · <i>${escapeTelegramHtml(formatIndonesianDate(params.dateStr))}</i>`,
    DIVIDER,
    `<blockquote>Status: <b>${statusBadge}</b>${dryRunNote}</blockquote>`,
    formatCommitsSummary(params.dateStr, params.groups),
    antigravitySection,
    "",
    "Pilih mode penyusunan logbook (Mode 2 &amp; 3 mendukung <b>🎙️ Voice Note</b>):",
  ]
    .filter((s) => s !== "")
    .join("\n");

  const keyboard = [
    [
      {
        text: "1️⃣ Auto dari Commit",
        callback_data: `mode:COMMIT_ONLY:${params.dateStr}`,
      },
    ],
    [
      {
        text: "2️⃣ Commit + Kegiatan Lain",
        callback_data: `mode:COMMIT_PLUS_EXTRA:${params.dateStr}`,
      },
    ],
    [
      {
        text: "3️⃣ Kegiatan Tanpa Commit",
        callback_data: `mode:MANUAL_ONLY:${params.dateStr}`,
      },
    ],
  ];

  const bottomRow = [];
  if (allNotes.length > 0) {
    bottomRow.push({
      text: `💬 Conversations (${activeNotes.length}/${allNotes.length})`,
      callback_data: `chatpick:${params.dateStr}`,
    });
  }
  bottomRow.push({ text: "🏠 Menu Utama", callback_data: "nav:menu" });
  keyboard.push(bottomRow);

  return {
    text,
    replyMarkup: { inline_keyboard: keyboard },
  };
}

export function formatRepoPickerForCommitMode(params: {
  stateId: string;
  dateStr: string;
  groups: RepoDailyCommitGroup[];
  selectedRepos: string[];
}): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  const withCommits = params.groups.filter((g) => g.commits.length > 0);
  const selectedSet = new Set(params.selectedRepos);

  const lines = [
    `<b>📦 Pilih Repository untuk Absensi</b>`,
    `<i>${escapeTelegramHtml(formatIndonesianDate(params.dateStr))}</i>`,
    DIVIDER,
    "Terdeteksi commit di lebih dari 1 repo hari ini. Centang repo yang ingin disertakan:",
    "",
    ...withCommits.map((g) => {
      const checked = selectedSet.has(g.repoAlias) ? "☑️" : "⬜";
      return `${checked} <b>${escapeTelegramHtml(g.repoAlias)}</b> (${g.commits.length} commit · <code>${escapeTelegramHtml(g.branchesTouched.join(", "))}</code>)`;
    }),
  ];

  const buttons = withCommits.map((g, idx) => [
    {
      text: `${selectedSet.has(g.repoAlias) ? "☑️" : "⬜"} ${g.repoAlias} (${g.commits.length} commit)`,
      callback_data: `m1tog:${params.stateId}:${idx}`,
    },
  ]);

  buttons.push([
    {
      text: `✨ Generate (${params.selectedRepos.length} repo)`,
      callback_data: `m1gen:${params.stateId}`,
    },
    { text: "⬅️ Kembali", callback_data: `absenback:${params.dateStr}` },
  ]);

  return {
    text: lines.join("\n"),
    replyMarkup: { inline_keyboard: buttons },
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
  isMentorRevision?: boolean;
}): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  const modeLabel = params.isMentorRevision
    ? "Revisi Logbook Mentor"
    : params.mode === "COMMIT_ONLY"
      ? "Auto dari Commit"
      : params.mode === "COMMIT_PLUS_EXTRA"
        ? "Commit + Kegiatan Lain"
        : "Hanya Kegiatan (Tanpa Commit)";

  const wrap = (val: string) =>
    params.tapToCopy
      ? `<code>${escapeTelegramHtml(val)}</code>`
      : `<blockquote>${escapeTelegramHtml(val)}</blockquote>`;

  const repoLine =
    params.reposUsed.length > 0
      ? `📦 Repo: <code>${escapeTelegramHtml(params.reposUsed.join(", "))}</code>\n`
      : "";

  const titlePrefix = params.isMentorRevision
    ? "✏️ Preview Revisi Mentor"
    : "✨ Preview Absensi";

  const text = [
    `<b>${titlePrefix}</b> · <i>${escapeTelegramHtml(formatIndonesianDate(params.dateStr))}</i>`,
    `Mode: <b>${modeLabel}</b>`,
    DIVIDER,
    `${repoLine}<b>1. Uraian aktivitas</b> (<code>${params.draft.activity_log.length} kar ✓</code>)`,
    wrap(params.draft.activity_log),
    "",
    `<b>2. Pembelajaran yang diperoleh</b> (<code>${params.draft.lesson_learned.length} kar ✓</code>)`,
    wrap(params.draft.lesson_learned),
    "",
    `<b>3. Kendala yang dialami</b> (<code>${params.draft.obstacles.length} kar ✓</code>)`,
    wrap(params.draft.obstacles),
  ].join("\n");

  const submitAction = params.isMentorRevision
    ? `subrev:${params.stateId}`
    : `sub:${params.stateId}`;
  const submitLabel = params.dryRun
    ? params.isMentorRevision
      ? "🧪 Simulasi Kirim Revisi (Dry-Run)"
      : "🧪 Simulasi Kirim (Dry-Run)"
    : params.isMentorRevision
      ? "✅ Kirim Revisi ke MagangHub"
      : "✅ Kirim ke MagangHub";

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [{ text: submitLabel, callback_data: submitAction }],
        [
          { text: "✏️ Revisi (Teks/Suara)", callback_data: `rev:${params.stateId}` },
          { text: "🔄 Generate Ulang", callback_data: `reg:${params.stateId}` },
        ],
        [
          {
            text: params.tapToCopy ? "📄 Mode Normal" : "📋 Tap-to-Copy",
            callback_data: `cpy:${params.stateId}:${params.tapToCopy ? "0" : "1"}`,
          },
          { text: "❌ Batal", callback_data: `can:${params.stateId}` },
        ],
      ],
    },
  };
}

export function formatMonthlySummaryMessage(params: {
  monthLabel: string;
  attendances: MonevAttendanceRecord[];
  dailyLogs: MonevDailyLogRecord[];
  blockingSurveys: MonevSurveyItem[];
}): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  const approved = params.attendances.filter(
    (a) => a.status === "PRESENT" && a.approval_status === "APPROVED",
  ).length;
  const submitted = params.attendances.filter(
    (a) => a.status === "PRESENT" && a.approval_status === "SUBMITTED",
  ).length;
  const onLeave = params.attendances.filter((a) => a.status === "ON_LEAVE").length;
  const absent = params.attendances.filter((a) => a.status === "ABSENT").length;
  const needsRevision = params.dailyLogs.filter(
    (l) => l.state === "NEEDS_REVISION",
  );

  const recentAttendances = [...params.attendances]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);

  const logByDate = new Map(params.dailyLogs.map((l) => [l.date, l]));

  const recentLines =
    recentAttendances.length === 0
      ? ["<i>Belum ada catatan kehadiran bulan ini.</i>"]
      : recentAttendances.map((a) => {
          const log = logByDate.get(a.date);
          const icon =
            log?.state === "NEEDS_REVISION"
              ? "⚠️ Revisi"
              : a.status === "ON_LEAVE"
                ? "🏥 Izin"
                : a.status === "ABSENT"
                  ? "❌ Alpha"
                  : a.approval_status === "APPROVED"
                    ? "✅ Approved"
                    : "⏳ Menunggu";
          return `  • <code>${a.date}</code> — ${icon}`;
        });

  const surveyLine =
    params.blockingSurveys.length > 0
      ? "\n🚨 <b>Perhatian:</b> Survei Akhir Program sedang memblokir absensi! Segera isi di web MagangHub."
      : "";

  const text = [
    `<b>📅 Rekap Kehadiran — ${escapeTelegramHtml(params.monthLabel)}</b>`,
    DIVIDER,
    `<blockquote>✅ Hadir Approved: <b>${approved}</b>\n⏳ Menunggu Review: <b>${submitted}</b>\n⚠️ Perlu Revisi: <b>${needsRevision.length}</b>\n🏥 Izin (ON_LEAVE): <b>${onLeave}</b>\n❌ Alpha: <b>${absent}</b></blockquote>${surveyLine}`,
    "",
    "<b>7 Catatan Terakhir:</b>",
    ...recentLines,
  ].join("\n");

  const keyboard = [];
  if (needsRevision.length > 0) {
    keyboard.push([
      {
        text: `⚠️ Perbaiki ${needsRevision.length} Logbook Revisi`,
        callback_data: "nav:revisi",
      },
    ]);
  }
  keyboard.push([
    { text: "📝 Absen Hari Ini", callback_data: "nav:absen" },
    { text: "🏠 Menu Utama", callback_data: "nav:menu" },
  ]);

  return {
    text,
    replyMarkup: { inline_keyboard: keyboard },
  };
}

export function formatNeedsRevisionMessage(
  revisionLogs: MonevDailyLogRecord[],
): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  if (revisionLogs.length === 0) {
    return {
      text: [
        "<b>⚠️ Cek Revisi Mentor</b>",
        DIVIDER,
        "<blockquote>✅ Tidak ada logbook berstatus <code>NEEDS_REVISION</code> bulan ini. Semua aman!</blockquote>",
      ].join("\n"),
      replyMarkup: {
        inline_keyboard: [[{ text: "🏠 Menu Utama", callback_data: "nav:menu" }]],
      },
    };
  }

  const lines = [
    `<b>⚠️ Logbook Perlu Revisi Mentor (${revisionLogs.length})</b>`,
    DIVIDER,
  ];

  const buttons = [];
  for (const log of revisionLogs.slice(0, 5)) {
    lines.push(`<b>📌 Tanggal ${escapeTelegramHtml(log.date)}</b>`);
    lines.push(
      `<blockquote>Catatan Mentor: ${escapeTelegramHtml(log.reviewer_notes || "Perlu dilengkapi/diperbaiki.")}</blockquote>`,
    );
    buttons.push([
      {
        text: `✨ Buat Draf Revisi (${log.date})`,
        callback_data: `revlog:${log.id}:${log.date}`,
      },
    ]);
  }

  buttons.push([{ text: "🏠 Menu Utama", callback_data: "nav:menu" }]);

  return {
    text: lines.join("\n"),
    replyMarkup: { inline_keyboard: buttons },
  };
}

export function formatRepoListMessage(repos: TrackedRepo[]): {
  text: string;
  replyMarkup: TelegramInlineKeyboardMarkup;
} {
  const lines = [
    "<b>📁 Daftar Repository Dipantau</b>",
    DIVIDER,
    ...repos.map(
      (r, idx) =>
        `${idx + 1}. ${r.isActive ? "🟢" : "⚪"} <b>${escapeTelegramHtml(r.alias)}</b> — <code>${escapeTelegramHtml(r.fullName)}</code>`,
    ),
    "",
    "Tambah repo: <code>/repo tambah owner/nama [alias]</code>",
    "Hapus repo: <code>/repo hapus alias</code>",
  ];

  const buttons = repos.map((r) => [
    {
      text: `${r.isActive ? "Nonaktifkan" : "Aktifkan"} ${r.alias}`,
      callback_data: `repotog:${r.id}`,
    },
  ]);
  buttons.push([{ text: "🏠 Menu Utama", callback_data: "nav:menu" }]);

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
        `<b>💬 Conversations Hari Ini</b> · <i>${escapeTelegramHtml(formatIndonesianDate(dateStr))}</i>`,
        DIVIDER,
        "Belum ada percakapan Antigravity yang tersinkron untuk hari ini.",
        "<i>Jalankan <code>npm run antigravity:sync</code> di laptop atau tunggu auto-sync 30 menit.</i>",
      ].join("\n"),
      replyMarkup: {
        inline_keyboard: [[{ text: "🏠 Menu Utama", callback_data: "nav:menu" }]],
      },
    };
  }

  const activeCount = notes.filter((n) => !n.isExcluded).length;
  const lines = [
    `<b>💬 Pilih Memory Conversation</b>`,
    `<i>${escapeTelegramHtml(formatIndonesianDate(dateStr))}</i> · Terpilih: <b>${activeCount}/${notes.length}</b>`,
    DIVIDER,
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
      text: showBackToAbsen ? "⬅️ Kembali ke /absen" : "📝 Lanjut ke /absen",
      callback_data: `absenback:${dateStr}`,
    },
    { text: "🏠 Menu", callback_data: "nav:menu" },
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
  needsRevisionCount?: number;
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
      ? `💻 Terdeteksi <b>${totalCommits} commit</b> hari ini di: <code>${escapeTelegramHtml(repoNames)}</code>.`
      : "Belum ada commit hari ini — tetap bisa absen via Mode 3 (atau 🎙️ Voice Note).";

  const revHint =
    params.needsRevisionCount && params.needsRevisionCount > 0
      ? `\n⚠️ Ada <b>${params.needsRevisionCount} logbook perlu revisi mentor</b> (ketik /revisi).`
      : "";

  const text = [
    urgency,
    DIVIDER,
    `<blockquote>Anda belum mengisi absensi untuk <b>${escapeTelegramHtml(formatIndonesianDate(params.dateStr))}</b>.\n${commitHint}${revHint}</blockquote>`,
    "Pilih mode absensi di bawah:",
  ].join("\n");

  const keyboard = [
    [
      {
        text: "1️⃣ Auto dari Commit",
        callback_data: `mode:COMMIT_ONLY:${params.dateStr}`,
      },
    ],
    [
      {
        text: "2️⃣ Commit + Kegiatan Lain",
        callback_data: `mode:COMMIT_PLUS_EXTRA:${params.dateStr}`,
      },
    ],
    [
      {
        text: "3️⃣ Kegiatan Tanpa Commit",
        callback_data: `mode:MANUAL_ONLY:${params.dateStr}`,
      },
    ],
  ];

  // Tambahkan tombol Snooze pada pagi/siang/sore (sebelum 20:00 WIB)
  if (params.hourWib < 17) {
    keyboard.push([
      { text: "🔕 Ingatkan 17:00", callback_data: `snooze:${params.dateStr}:17` },
      { text: "🔕 Ingatkan 20:00", callback_data: `snooze:${params.dateStr}:20` },
    ]);
  } else if (params.hourWib < 20) {
    keyboard.push([
      { text: "🔕 Ingatkan Lagi 20:00 WIB", callback_data: `snooze:${params.dateStr}:20` },
    ]);
  }

  return {
    text,
    replyMarkup: { inline_keyboard: keyboard },
  };
}
