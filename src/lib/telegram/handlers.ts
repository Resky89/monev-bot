import { parseOAuthCallbackUrl, parseSessionOrCurlInput } from "@/domain/curl-session-parser";
import { formatIndonesianDate, getJakartaDateParts } from "@/domain/jakarta-time";
import { validateLeaveDraft } from "@/domain/logbook-rules";
import type {
  AntigravityDailyNote,
  AttendanceMode,
  MonevDailyLogRecord,
  MonevHomeStatus,
  RepoDailyCommitGroup,
  TrackedRepo,
} from "@/domain/types";
import {
  listAntigravityNotesByDate,
  toggleAntigravityNoteExcluded,
} from "@/lib/antigravity/notes-store";
import {
  generateNaturalLogbookDraft,
  transcribeTelegramVoiceNote,
} from "@/lib/gemini/logbook-generator";
import {
  fetchTodayCommitsAcrossRepos,
  parseGitHubRepoIdentifier,
  verifyGitHubRepoAccess,
} from "@/lib/github/commit-reader";
import {
  addTrackedRepo,
  deleteTrackedRepoByIdOrAlias,
  listTrackedRepos,
  updateTrackedRepo,
} from "@/lib/github/repo-store";
import { getDefaultMonevConfig, MonevClient } from "@/lib/monev/client";
import {
  exchangeMonevSsoCallback,
  performAutomatedMonevLogin,
} from "@/lib/monev/oauth-login";
import {
  type MonevSessionStore,
  SupabaseMonevSessionStore,
} from "@/lib/monev/session-repo";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  answerTelegramCallback,
  defaultTelegramTransport,
  deleteTelegramMessage,
  downloadTelegramFileAsBase64,
  editTelegramMessage,
  escapeTelegramHtml,
  sendTelegramMessage,
  sendTelegramTyping,
  setTelegramCommands,
  type TelegramApiTransport,
} from "./client";
import {
  formatAbsenLauncherMessage,
  formatAntigravityChatsMessage,
  formatCommitsSummary,
  formatHelpMessage,
  formatMainMenuMessage,
  formatMonthlySummaryMessage,
  formatNeedsRevisionMessage,
  formatPreviewMessage,
  formatRepoListMessage,
  formatRepoPickerForCommitMode,
  MONEV_BOT_COMMANDS,
} from "./formatters";
import {
  type PendingStateStore,
  SupabasePendingStateStore,
} from "./state-store";

export interface IncomingTelegramMessage {
  messageId: number;
  chatId: string;
  text: string;
  voice?: {
    fileId: string;
    mimeType: string;
    duration?: number;
  };
}

export interface IncomingTelegramCallback {
  callbackQueryId: string;
  chatId: string;
  messageId: number;
  data: string;
}

export interface BotDependencies {
  sessionStore: MonevSessionStore;
  stateStore: PendingStateStore;
  monevClient: MonevClient;
  transport: TelegramApiTransport;
  listRepos: () => Promise<TrackedRepo[]>;
  addRepo: (input: { repo: string; alias?: string }) => Promise<TrackedRepo>;
  toggleRepo: (id: string, isActive: boolean) => Promise<TrackedRepo | null>;
  deleteRepo: (idOrAlias: string) => Promise<TrackedRepo | null>;
  verifyRepo: (owner: string, name: string) => Promise<{ ok: true; fullName: string } | { ok: false; message: string }>;
  fetchCommits: (repos: TrackedRepo[], dateStr: string) => Promise<RepoDailyCommitGroup[]>;
  generateDraft: typeof generateNaturalLogbookDraft;
  recordAttendanceLog: (entry: {
    date: string;
    mode: AttendanceMode;
    status: "PRESENT" | "ON_LEAVE";
    reposUsed: string[];
    activityLog?: string;
    lessonLearned?: string;
    obstacles?: string;
    leaveReason?: string;
    monevAttendanceId: number | null;
    isDryRun: boolean;
  }) => Promise<void>;
  hasLocalSubmitted?: (dateStr: string) => Promise<boolean>;
  listAntigravityNotes?: (dateStr: string) => Promise<AntigravityDailyNote[]>;
  toggleAntigravityNote?: (
    id: string,
    isExcluded: boolean,
  ) => Promise<AntigravityDailyNote | null>;
  transcribeVoice?: (fileId: string, mimeType: string) => Promise<string>;
  snoozeReminder?: (dateStr: string, untilIso: string) => Promise<void>;
}

export function createDefaultBotDependencies(): BotDependencies {
  const sessionStore = new SupabaseMonevSessionStore();
  const monevClient = new MonevClient({ store: sessionStore });

  return {
    sessionStore,
    stateStore: new SupabasePendingStateStore(),
    monevClient,
    transport: defaultTelegramTransport,
    listRepos: listTrackedRepos,
    addRepo: addTrackedRepo,
    toggleRepo: (id, isActive) => updateTrackedRepo(id, { isActive }),
    deleteRepo: deleteTrackedRepoByIdOrAlias,
    verifyRepo: (owner, name) => verifyGitHubRepoAccess({ owner, name }),
    fetchCommits: async (repos, dateStr) => {
      const res = await fetchTodayCommitsAcrossRepos({ repos, dateStr });
      return res.groups;
    },
    generateDraft: generateNaturalLogbookDraft,
    recordAttendanceLog: async (entry) => {
      const supabase = createAdminClient();
      await supabase.from("attendance_logs").upsert(
        {
          date: entry.date,
          mode: entry.mode,
          status: entry.status,
          repos_used: entry.reposUsed,
          activity_log: entry.activityLog ?? null,
          lesson_learned: entry.lessonLearned ?? null,
          obstacles: entry.obstacles ?? null,
          leave_reason: entry.leaveReason ?? null,
          monev_attendance_id: entry.monevAttendanceId,
          is_dry_run: entry.isDryRun,
          submitted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "date" },
      );
    },
    hasLocalSubmitted: async (dateStr) => {
      const supabase = createAdminClient();
      const { data } = await supabase
        .from("attendance_logs")
        .select("submitted_at, is_dry_run")
        .eq("date", dateStr)
        .maybeSingle();
      const row = data as {
        submitted_at?: string | null;
        is_dry_run?: boolean;
      } | null;
      return Boolean(row?.submitted_at) && row?.is_dry_run === false;
    },
    listAntigravityNotes: listAntigravityNotesByDate,
    toggleAntigravityNote: toggleAntigravityNoteExcluded,
    transcribeVoice: async (fileId, mimeType) => {
      const { base64 } = await downloadTelegramFileAsBase64(
        fileId,
        defaultTelegramTransport,
      );
      return transcribeTelegramVoiceNote({ base64Audio: base64, mimeType });
    },
    snoozeReminder: async (dateStr, untilIso) => {
      const supabase = createAdminClient();
      await supabase.from("attendance_logs").upsert(
        {
          date: dateStr,
          snoozed_until: untilIso,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "date" },
      );
    },
  };
}

async function safeGetMonthlyData(deps: BotDependencies, dateStr: string) {
  const session = await deps.sessionStore.getSession();
  const participantId =
    session.participantId ?? (await deps.monevClient.getParticipantProfile()).id;
  const monthStart = `${dateStr.slice(0, 7)}-01`;
  const [attendances, dailyLogs, blockingSurveys] = await Promise.all([
    deps.monevClient.getMonthlyAttendances(participantId, monthStart, dateStr),
    deps.monevClient.getRecentDailyLogs(participantId, monthStart),
    deps.monevClient.getBlockingSurveys().catch(() => []),
  ]);
  return { participantId, monthStart, attendances, dailyLogs, blockingSurveys };
}

async function sendMainMenu(
  chatId: string,
  deps: BotDependencies,
  editMessageId?: number,
): Promise<void> {
  const todayWib = getJakartaDateParts().dateStr;
  const homeStatus = await safeGetHomeStatus(deps);
  const dateStr = homeStatus?.date ?? todayWib;
  let needsRevisionCount = 0;
  try {
    const { dailyLogs } = await safeGetMonthlyData(deps, dateStr);
    needsRevisionCount = dailyLogs.filter(
      (l) => l.state === "NEEDS_REVISION",
    ).length;
  } catch {
    // Non-critical
  }

  const { text, replyMarkup } = formatMainMenuMessage({
    dateStr,
    homeStatus,
    needsRevisionCount,
    dryRun: deps.monevClient.isDryRun,
  });

  if (editMessageId) {
    await editTelegramMessage(
      chatId,
      editMessageId,
      text,
      replyMarkup,
      deps.transport,
    );
  } else {
    await sendTelegramMessage(chatId, text, replyMarkup, deps.transport);
  }
}

async function safeListAntigravityNotes(
  deps: BotDependencies,
  dateStr: string,
): Promise<AntigravityDailyNote[]> {
  if (!deps.listAntigravityNotes) return [];
  try {
    return await deps.listAntigravityNotes(dateStr);
  } catch {
    return [];
  }
}

async function isAlreadyAttendedToday(
  deps: BotDependencies,
  dateStr: string,
  homeStatus: MonevHomeStatus | null,
): Promise<boolean> {
  if (homeStatus?.has_attendance) return true;
  if (deps.hasLocalSubmitted) {
    try {
      return await deps.hasLocalSubmitted(dateStr);
    } catch {
      return false;
    }
  }
  return false;
}

function formatAlreadyAttendedMessage(dateStr: string): string {
  return `✅ <b>Anda sudah absen hari ini (${escapeTelegramHtml(formatIndonesianDate(dateStr))}).</b>\nTidak dapat melakukan absensi atau pengajuan izin lagi untuk hari ini.`;
}

async function safeGetHomeStatus(
  deps: BotDependencies,
): Promise<MonevHomeStatus | null> {
  try {
    return await deps.monevClient.getTodayHomeStatus();
  } catch {
    return null;
  }
}

async function safeGetRecentLogs(
  deps: BotDependencies,
  dateStr: string,
): Promise<MonevDailyLogRecord[]> {
  try {
    const session = await deps.sessionStore.getSession();
    const participantId =
      session.participantId ??
      (await deps.monevClient.getParticipantProfile()).id;
    const monthStart = `${dateStr.slice(0, 7)}-01`;
    const logs = await deps.monevClient.getRecentDailyLogs(
      participantId,
      monthStart,
    );
    return logs.filter(
      (l) => l.state === "APPROVED" || l.state === "SUBMITTED",
    );
  } catch {
    return [];
  }
}

async function handleLoginCredentialsExecution(params: {
  chatId: string;
  username: string;
  password: string;
  stateId: string;
  deps: BotDependencies;
}) {
  const { chatId, username, password, stateId, deps } = params;
  const config = getDefaultMonevConfig();

  await sendTelegramTyping(chatId, deps.transport);
  const result = await performAutomatedMonevLogin({
    username,
    password,
    config,
  });

  if (result.status === "SUCCESS") {
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    await deps.sessionStore.saveSession({
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      cookieJar: result.cookieJar,
      frontendBuildId: result.frontendBuildId,
      credentials: { username, password },
      accessTokenUpdatedAt: new Date().toISOString(),
      refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
      sessionStatus: "ACTIVE",
    });

    let profileLine = "";
    try {
      const profile = await deps.monevClient.getParticipantProfile();
      profileLine = `\nPeserta: <b>${escapeTelegramHtml(profile.name)}</b> (${escapeTelegramHtml(profile.internship_company ?? "-")})`;
    } catch {
      // ignore
    }

    await deps.stateStore.updateState(stateId, { step: "SUBMITTED" });
    await sendTelegramMessage(
      chatId,
      `✅ <b>Login MagangHub Berhasil!</b>${profileLine}\nSesi khusus bot aktif dan akan diperpanjang otomatis tiap refresh.`,
      undefined,
      deps.transport,
    );
    return;
  }

  if (result.status === "NEEDS_BROWSER_CALLBACK") {
    await deps.sessionStore.saveSession({
      oauthStateCookie: result.oauthStateCookie,
      cookieJar: result.cookieJar,
      sessionStatus: "EXPIRED",
    });
    await deps.stateStore.updateState(stateId, {
      step: "AWAITING_BROWSER_CALLBACK",
      draftPayload: { oauthAuthorizeUrl: result.authorizeUrl },
    });

    await sendTelegramMessage(
      chatId,
      [
        "⚠️ <b>IP Server Vercel Ditantang Cloudflare</b>",
        "Login awal ke <code>account.kemnaker.go.id</code> tidak bisa dilakukan langsung dari server cloud.",
        "",
        "<b>Solusi tanpa copy-paste di HP:</b>",
        "• Begitu laptop Anda menyala, worker otomatis (<code>MonevBot-AntigravitySync</code>) akan langsung memulihkan sesi dari IP laptop Anda dan mengirim notifikasi ke sini.",
        "• Atau jalankan 1x di laptop: <code>npm.cmd run sync:session</code>.",
      ].join("\n"),
      undefined,
      deps.transport,
    );
    return;
  }

  await deps.stateStore.updateState(stateId, { step: "CANCELLED" });
  await sendTelegramMessage(
    chatId,
    `❌ Login gagal: ${escapeTelegramHtml(result.reason)}\nKetik /login untuk mencoba lagi.`,
    undefined,
    deps.transport,
  );
}

export async function handleTelegramMessage(
  msg: IncomingTelegramMessage,
  deps: BotDependencies = createDefaultBotDependencies(),
): Promise<void> {
  let text = msg.text.trim();
  const todayWib = getJakartaDateParts().dateStr;

  // 0. Jika user mengirim Voice Note, transkripsikan lewat Gemini multimodal terlebih dahulu
  if (!text && msg.voice) {
    await sendTelegramTyping(msg.chatId, deps.transport);
    if (!deps.transcribeVoice) {
      await sendTelegramMessage(
        msg.chatId,
        "Fitur Voice Note belum diaktifkan.",
        undefined,
        deps.transport,
      );
      return;
    }
    try {
      text = await deps.transcribeVoice(msg.voice.fileId, msg.voice.mimeType);
      await sendTelegramMessage(
        msg.chatId,
        `🎙️ <b>Transkrip Voice Note:</b>\n<blockquote>${escapeTelegramHtml(text)}</blockquote>`,
        undefined,
        deps.transport,
      );
    } catch (err) {
      await sendTelegramMessage(
        msg.chatId,
        `❌ Gagal memproses Voice Note: ${escapeTelegramHtml(err instanceof Error ? err.message : "unknown")}`,
        undefined,
        deps.transport,
      );
      return;
    }
  }

  // 1. Cek perintah slash command
  if (text.startsWith("/")) {
    const [rawCmd, ...restArgs] = text.split(/\s+/);
    const cmd = rawCmd.toLowerCase().split("@")[0];
    const argStr = restArgs.join(" ").trim();

    if (cmd === "/start" || cmd === "/menu") {
      await setTelegramCommands(MONEV_BOT_COMMANDS, deps.transport).catch(() => {});
      await sendTelegramTyping(msg.chatId, deps.transport);
      await sendMainMenu(msg.chatId, deps);
      return;
    }

    if (cmd === "/help") {
      await sendTelegramMessage(
        msg.chatId,
        formatHelpMessage(),
        {
          inline_keyboard: [[{ text: "🏠 Buka Menu Utama", callback_data: "nav:menu" }]],
        },
        deps.transport,
      );
      return;
    }

    if (cmd === "/riwayat") {
      await sendTelegramTyping(msg.chatId, deps.transport);
      try {
        const home = await safeGetHomeStatus(deps);
        const dateStr = home?.date ?? todayWib;
        const { attendances, dailyLogs, blockingSurveys } =
          await safeGetMonthlyData(deps, dateStr);
        const monthLabel = new Intl.DateTimeFormat("id-ID", {
          timeZone: "Asia/Jakarta",
          month: "long",
          year: "numeric",
        }).format(new Date(`${dateStr}T12:00:00+07:00`));
        const { text: summaryText, replyMarkup } = formatMonthlySummaryMessage({
          monthLabel,
          attendances,
          dailyLogs,
          blockingSurveys,
        });
        await sendTelegramMessage(
          msg.chatId,
          summaryText,
          replyMarkup,
          deps.transport,
        );
      } catch (err) {
        await sendTelegramMessage(
          msg.chatId,
          `⚠️ Gagal memuat rekap bulanan: ${escapeTelegramHtml(err instanceof Error ? err.message : "unknown")}`,
          undefined,
          deps.transport,
        );
      }
      return;
    }

    if (cmd === "/revisi") {
      await sendTelegramTyping(msg.chatId, deps.transport);
      try {
        const home = await safeGetHomeStatus(deps);
        const dateStr = home?.date ?? todayWib;
        const { dailyLogs } = await safeGetMonthlyData(deps, dateStr);
        const needsRev = dailyLogs.filter((l) => l.state === "NEEDS_REVISION");
        const { text: revText, replyMarkup } =
          formatNeedsRevisionMessage(needsRev);
        await sendTelegramMessage(msg.chatId, revText, replyMarkup, deps.transport);
      } catch (err) {
        await sendTelegramMessage(
          msg.chatId,
          `⚠️ Gagal mengecek logbook revisi: ${escapeTelegramHtml(err instanceof Error ? err.message : "unknown")}`,
          undefined,
          deps.transport,
        );
      }
      return;
    }

    if (cmd === "/refresh") {
      await sendTelegramTyping(msg.chatId, deps.transport);
      try {
        await deps.monevClient.refreshSession();
        const home = await safeGetHomeStatus(deps);
        await sendTelegramMessage(
          msg.chatId,
          [
            "✅ <b>Token MagangHub Berhasil Diperbarui!</b>",
            "• <code>access_token</code>: segar (6 jam)",
            "• <code>monev_refresh_token</code>: diperpanjang rolling (+30 hari)",
            home
              ? `• Status hari ini (${home.date}): <b>${home.has_attendance ? "Sudah Absen" : "Belum Absen"}</b>`
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
          undefined,
          deps.transport,
        );
      } catch (err) {
        await sendTelegramMessage(
          msg.chatId,
          `⚠️ Refresh token gagal: ${escapeTelegramHtml(err instanceof Error ? err.message : "sesi habis")}\nBot akan otomatis memulihkan sesi saat laptop menyala (atau jalankan <code>npm.cmd run sync:session</code>).`,
          undefined,
          deps.transport,
        );
      }
      return;
    }

    if (cmd === "/login" || cmd === "/sesi") {
      await sendTelegramTyping(msg.chatId, deps.transport);
      // Coba refresh token dulu langsung di Vercel (jalan 100% dari HP walau laptop mati!)
      if (!argStr) {
        try {
          const current = await deps.sessionStore.getSession();
          if (current.refreshToken) {
            await deps.monevClient.refreshSession();
            await sendTelegramMessage(
              msg.chatId,
              "✅ <b>Sesi Anda Masih Aktif &amp; Baru Saja Diperpanjang (+30 Hari)!</b>\nTidak perlu login ulang.",
              undefined,
              deps.transport,
            );
            return;
          }
        } catch {
          // Lanjut ke alur login otomatis jika refresh token memang sudah hangus
        }
      }

      const envUser =
        process.env.MONEV_EMAIL?.trim() || process.env.MONEV_USERNAME?.trim();
      const envPass = process.env.MONEV_PASSWORD?.trim();
      if (envUser && envPass && !argStr) {
        const st = await deps.stateStore.createState({
          chatId: msg.chatId,
          step: "AWAITING_LOGIN_PASSWORD",
          mode: "AUTH",
          targetDate: todayWib,
        });
        await handleLoginCredentialsExecution({
          chatId: msg.chatId,
          username: envUser,
          password: envPass,
          stateId: st.id,
          deps,
        });
        return;
      }

      await deps.stateStore.createState({
        chatId: msg.chatId,
        step: "AWAITING_LOGIN_USERNAME",
        mode: "AUTH",
        targetDate: todayWib,
      });

      await sendTelegramMessage(
        msg.chatId,
        [
          "<b>Login Otomatis SIAPkerja / MagangHub</b>",
          "Silakan kirim <b>Email atau No. HP</b> akun SIAPkerja Anda.",
        ].join("\n"),
        undefined,
        deps.transport,
      );
      return;
    }

    if (cmd === "/status") {
      await sendTelegramTyping(msg.chatId, deps.transport);
      const session = await deps.sessionStore.getSession();
      const home = await safeGetHomeStatus(deps);

      if (!home) {
        await sendTelegramMessage(
          msg.chatId,
          `Status Sesi: <b>${session.sessionStatus}</b>\nBot belum terhubung ke MagangHub. Ketik /login untuk masuk.`,
          undefined,
          deps.transport,
        );
        return;
      }

      const statusText = home.has_attendance
        ? "✅ Sudah Absen Hari Ini"
        : home.is_holiday || home.is_scheduled_off_day
          ? `🏖️ Hari Libur (${escapeTelegramHtml(home.holiday?.name ?? "Jadwal Libur")})`
          : "⏳ Belum Absen Hari Ini";

      await sendTelegramMessage(
        msg.chatId,
        [
          `<b>Status MagangHub (${escapeTelegramHtml(formatIndonesianDate(home.date))})</b>`,
          `Kehadiran: <b>${statusText}</b>`,
          `Peserta: <b>${escapeTelegramHtml(session.participantName ?? "-")}</b>`,
          `Instansi: ${escapeTelegramHtml(session.companyName ?? "-")}`,
          `Sesi Bot: <b>${session.sessionStatus}</b>`,
          `Mode Dry-Run: <b>${deps.monevClient.isDryRun ? "AKTIF (Aman)" : "LIVE"}</b>`,
        ].join("\n"),
        {
          inline_keyboard: [
            [{ text: "🔄 Refresh Token Sekarang", callback_data: "refreshtok" }],
          ],
        },
        deps.transport,
      );
      return;
    }

    if (cmd === "/repo") {
      const subParts = argStr.split(/\s+/).filter(Boolean);
      const subCmd = subParts[0]?.toLowerCase();

      if (subCmd === "tambah" && subParts[1]) {
        const parsed = parseGitHubRepoIdentifier(subParts[1]);
        if (!parsed) {
          await sendTelegramMessage(
            msg.chatId,
            "Format salah. Contoh: <code>/repo tambah Ahmadr127/website-azra website-azra</code>",
            undefined,
            deps.transport,
          );
          return;
        }
        await sendTelegramTyping(msg.chatId, deps.transport);
        const check = await deps.verifyRepo(parsed.owner, parsed.name);
        if (!check.ok) {
          await sendTelegramMessage(
            msg.chatId,
            `❌ ${escapeTelegramHtml(check.message)}`,
            undefined,
            deps.transport,
          );
          return;
        }
        const added = await deps.addRepo({
          repo: check.fullName,
          alias: subParts[2] ?? parsed.name,
        });
        await sendTelegramMessage(
          msg.chatId,
          `✅ Repository <b>${escapeTelegramHtml(added.alias)}</b> (<code>${escapeTelegramHtml(added.fullName)}</code>) berhasil ditambahkan!`,
          undefined,
          deps.transport,
        );
        return;
      }

      if (subCmd === "hapus" && subParts[1]) {
        const deleted = await deps.deleteRepo(subParts[1]);
        await sendTelegramMessage(
          msg.chatId,
          deleted
            ? `🗑️ Repository <b>${escapeTelegramHtml(deleted.alias)}</b> berhasil dihapus.`
            : `Repository <b>${escapeTelegramHtml(subParts[1])}</b> tidak ditemukan.`,
          undefined,
          deps.transport,
        );
        return;
      }

      const repos = await deps.listRepos();
      const { text: repoText, replyMarkup } = formatRepoListMessage(repos);
      await sendTelegramMessage(msg.chatId, repoText, replyMarkup, deps.transport);
      return;
    }

    if (cmd === "/commits") {
      await sendTelegramTyping(msg.chatId, deps.transport);
      const repos = await deps.listRepos();
      const groups = await deps.fetchCommits(repos, todayWib);
      await sendTelegramMessage(
        msg.chatId,
        formatCommitsSummary(todayWib, groups),
        undefined,
        deps.transport,
      );
      return;
    }

    if (cmd === "/chats") {
      await sendTelegramTyping(msg.chatId, deps.transport);
      const notes = await safeListAntigravityNotes(deps, todayWib);
      const { text: chatsText, replyMarkup } = formatAntigravityChatsMessage(
        todayWib,
        notes,
      );
      await sendTelegramMessage(
        msg.chatId,
        chatsText,
        replyMarkup.inline_keyboard.length > 0 ? replyMarkup : undefined,
        deps.transport,
      );
      return;
    }

    if (cmd === "/absen") {
      await sendTelegramTyping(msg.chatId, deps.transport);
      const homeStatus = await safeGetHomeStatus(deps);
      const dateStr = homeStatus?.date ?? todayWib;

      if (await isAlreadyAttendedToday(deps, dateStr, homeStatus)) {
        await sendTelegramMessage(
          msg.chatId,
          formatAlreadyAttendedMessage(dateStr),
          undefined,
          deps.transport,
        );
        return;
      }

      const [repos, antigravityNotes] = await Promise.all([
        deps.listRepos(),
        safeListAntigravityNotes(deps, dateStr),
      ]);
      const groups = await deps.fetchCommits(repos, dateStr);
      const { text: launcherText, replyMarkup } = formatAbsenLauncherMessage({
        homeStatus,
        dateStr,
        groups,
        antigravityNotes,
        dryRun: deps.monevClient.isDryRun,
      });
      await sendTelegramMessage(
        msg.chatId,
        launcherText,
        replyMarkup,
        deps.transport,
      );
      return;
    }

    if (cmd === "/izin") {
      const home = await safeGetHomeStatus(deps);
      const dateStr = home?.date ?? todayWib;

      if (await isAlreadyAttendedToday(deps, dateStr, home)) {
        await sendTelegramMessage(
          msg.chatId,
          formatAlreadyAttendedMessage(dateStr),
          undefined,
          deps.transport,
        );
        return;
      }

      await deps.stateStore.createState({
        chatId: msg.chatId,
        step: "AWAITING_LEAVE_REASON",
        mode: "ON_LEAVE",
        targetDate: dateStr,
      });
      await sendTelegramMessage(
        msg.chatId,
        "Silakan ketik alasan izin/sakit Anda (minimal 100 karakter) untuk pengajuan <code>ON_LEAVE</code>:",
        undefined,
        deps.transport,
      );
      return;
    }
  }

  // 2. Tangani input teks lanjutan dari state percakapan aktif
  const activeState = await deps.stateStore.getLatestActiveForChat(msg.chatId);
  if (!activeState) {
    await sendTelegramMessage(
      msg.chatId,
      "Ketik /absen untuk mulai absensi, /commits untuk cek commit hari ini, atau /help untuk panduan.",
      undefined,
      deps.transport,
    );
    return;
  }

  // A. Input cURL atau URL callback pada state AUTH
  if (
    activeState.mode === "AUTH" &&
    (activeState.step === "AWAITING_BROWSER_CALLBACK" ||
      activeState.step === "AWAITING_LOGIN_USERNAME")
  ) {
    const parsedSession = parseSessionOrCurlInput(text);
    if (parsedSession.oauthCallbackParams) {
      const session = await deps.sessionStore.getSession();
      const cookieJar = { ...session.cookieJar };
      if (session.oauthStateCookie && !cookieJar.monev_oauth_state) {
        cookieJar.monev_oauth_state = session.oauthStateCookie;
      }

      try {
        const exchanged = await exchangeMonevSsoCallback({
          code: parsedSession.oauthCallbackParams.code,
          state: parsedSession.oauthCallbackParams.state,
          cookieJar,
          config: getDefaultMonevConfig(),
        });
        const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
        await deps.sessionStore.saveSession({
          accessToken: exchanged.accessToken,
          refreshToken: exchanged.refreshToken,
          cookieJar: exchanged.cookieJar,
          accessTokenUpdatedAt: new Date().toISOString(),
          refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
          sessionStatus: "ACTIVE",
        });
        await deps.stateStore.updateState(activeState.id, { step: "SUBMITTED" });
        await deleteTelegramMessage(msg.chatId, msg.messageId, deps.transport);
        await sendTelegramMessage(
          msg.chatId,
          "✅ Sesi OAuth MagangHub berhasil dihubungkan & dienkripsi!",
          undefined,
          deps.transport,
        );
        return;
      } catch (err) {
        await sendTelegramMessage(
          msg.chatId,
          `❌ Gagal menukar kode callback: ${escapeTelegramHtml(err instanceof Error ? err.message : "unknown")}`,
          undefined,
          deps.transport,
        );
        return;
      }
    }

    if (parsedSession.accessToken && parsedSession.refreshToken) {
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      await deps.sessionStore.saveSession({
        accessToken: parsedSession.accessToken,
        refreshToken: parsedSession.refreshToken,
        cookieJar: parsedSession.cookieJar,
        frontendBuildId: parsedSession.frontendBuildId,
        accessTokenUpdatedAt: new Date().toISOString(),
        refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
        sessionStatus: "ACTIVE",
      });
      await deps.stateStore.updateState(activeState.id, { step: "SUBMITTED" });
      await deleteTelegramMessage(msg.chatId, msg.messageId, deps.transport);
      await sendTelegramMessage(
        msg.chatId,
        "✅ Sesi cURL MagangHub berhasil disimpan & pesan asli sudah dihapus demi keamanan.",
        undefined,
        deps.transport,
      );
      return;
    }
  }

  if (activeState.step === "AWAITING_LOGIN_USERNAME") {
    await deps.stateStore.updateState(activeState.id, {
      step: "AWAITING_LOGIN_PASSWORD",
      draftPayload: { loginUsername: text },
    });
    await deleteTelegramMessage(msg.chatId, msg.messageId, deps.transport);
    await sendTelegramMessage(
      msg.chatId,
      "Sekarang kirim <b>Password</b> SIAPkerja Anda (pesan akan langsung dihapus otomatis setelah diterima):",
      undefined,
      deps.transport,
    );
    return;
  }

  if (activeState.step === "AWAITING_LOGIN_PASSWORD") {
    const username = activeState.draftPayload?.loginUsername ?? "";
    await deleteTelegramMessage(msg.chatId, msg.messageId, deps.transport);
    await handleLoginCredentialsExecution({
      chatId: msg.chatId,
      username,
      password: text,
      stateId: activeState.id,
      deps,
    });
    return;
  }

  // B. Input kegiatan Mode 2 (Commit + Kegiatan Lain) atau Mode 3 (Tanpa Commit)
  if (
    activeState.step === "AWAITING_EXTRA_NOTES" ||
    activeState.step === "AWAITING_MANUAL_NOTES"
  ) {
    await sendTelegramTyping(msg.chatId, deps.transport);
    const [recentLogs, antigravityNotes] = await Promise.all([
      safeGetRecentLogs(deps, activeState.targetDate),
      safeListAntigravityNotes(deps, activeState.targetDate),
    ]);
    const mode =
      activeState.step === "AWAITING_MANUAL_NOTES"
        ? "MANUAL_ONLY"
        : "COMMIT_PLUS_EXTRA";

    const draft = await deps.generateDraft({
      mode,
      dateStr: activeState.targetDate,
      commits: activeState.commitsSnapshot,
      antigravityNotes,
      extraNotes: text,
      recentLogs,
    });

    const updated = await deps.stateStore.updateState(activeState.id, {
      step: "PENDING_APPROVAL",
      userNotes: text,
      draftPayload: { logbook: draft },
    });

    if (!updated) return;
    const { text: previewText, replyMarkup } = formatPreviewMessage({
      stateId: updated.id,
      dateStr: updated.targetDate,
      mode,
      draft,
      reposUsed: updated.selectedRepos,
      dryRun: deps.monevClient.isDryRun,
    });
    await sendTelegramMessage(
      msg.chatId,
      previewText,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // C. Input revisi via chat
  if (activeState.step === "AWAITING_REVISION_PROMPT") {
    await sendTelegramTyping(msg.chatId, deps.transport);
    const mode =
      activeState.mode === "AUTH" || activeState.mode === "ON_LEAVE"
        ? "COMMIT_ONLY"
        : activeState.mode;
    const draft = await deps.generateDraft({
      mode,
      dateStr: activeState.targetDate,
      commits: activeState.commitsSnapshot,
      extraNotes: activeState.userNotes,
      previousDraft: activeState.draftPayload?.logbook,
      revisionInstruction: text,
    });

    const updated = await deps.stateStore.updateState(activeState.id, {
      step: "PENDING_APPROVAL",
      draftPayload: { logbook: draft },
    });

    if (!updated) return;
    const { text: previewText, replyMarkup } = formatPreviewMessage({
      stateId: updated.id,
      dateStr: updated.targetDate,
      mode,
      draft,
      reposUsed: updated.selectedRepos,
      dryRun: deps.monevClient.isDryRun,
    });
    await sendTelegramMessage(
      msg.chatId,
      previewText,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // D. Input alasan izin/sakit (ON_LEAVE)
  if (activeState.step === "AWAITING_LEAVE_REASON") {
    const check = validateLeaveDraft({ leave_reason: text });
    if (!check.valid) {
      await sendTelegramMessage(
        msg.chatId,
        `⚠️ ${escapeTelegramHtml(check.error ?? "Alasan minimal 100 karakter.")}\nSilakan ketik ulang dengan lebih lengkap.`,
        undefined,
        deps.transport,
      );
      return;
    }

    const updated = await deps.stateStore.updateState(activeState.id, {
      step: "PENDING_APPROVAL",
      draftPayload: { leaveReason: text },
    });
    if (!updated) return;

    await sendTelegramMessage(
      msg.chatId,
      [
        `<b>Preview Izin (${escapeTelegramHtml(formatIndonesianDate(updated.targetDate))})</b>`,
        `Status: <b>Tidak Hadir Dengan Keterangan (ON_LEAVE)</b>`,
        `Alasan (${text.length} kar):`,
        escapeTelegramHtml(text),
      ].join("\n"),
      {
        inline_keyboard: [
          [
            {
              text: deps.monevClient.isDryRun
                ? "🧪 Simulasi Kirim Izin (Dry-Run)"
                : "✅ Kirim Izin ke MagangHub",
              callback_data: `sub:${updated.id}`,
            },
          ],
          [{ text: "❌ Batal", callback_data: `can:${updated.id}` }],
        ],
      },
      deps.transport,
    );
  }
}

export async function handleTelegramCallback(
  cb: IncomingTelegramCallback,
  deps: BotDependencies = createDefaultBotDependencies(),
): Promise<void> {
  const parts = cb.data.split(":");
  const action = parts[0];

  // 0. Refresh token langsung dari tombol /status di HP
  if (action === "refreshtok") {
    await answerTelegramCallback(
      cb.callbackQueryId,
      "Memperbarui token...",
      false,
      deps.transport,
    );
    try {
      await deps.monevClient.refreshSession();
      await sendTelegramMessage(
        cb.chatId,
        "✅ <b>Token berhasil diperbarui!</b> Masa aktif rolling diperpanjang +30 hari.",
        undefined,
        deps.transport,
      );
    } catch (err) {
      await sendTelegramMessage(
        cb.chatId,
        `⚠️ Refresh token gagal: ${escapeTelegramHtml(err instanceof Error ? err.message : "sesi habis")}`,
        undefined,
        deps.transport,
      );
    }
    return;
  }

  // 0a. Navigasi tombol Dashboard Menu Utama (/menu)
  if (action === "nav" && parts[1]) {
    const target = parts[1];
    await answerTelegramCallback(cb.callbackQueryId, undefined, false, deps.transport);
    if (target === "menu") {
      await sendMainMenu(cb.chatId, deps, cb.messageId);
      return;
    }
    const cmdMap: Record<string, string> = {
      absen: "/absen",
      commits: "/commits",
      chats: "/chats",
      riwayat: "/riwayat",
      revisi: "/revisi",
      status: "/status",
      repo: "/repo",
      izin: "/izin",
    };
    const mapped = cmdMap[target];
    if (mapped) {
      await handleTelegramMessage(
        { messageId: cb.messageId, chatId: cb.chatId, text: mapped },
        deps,
      );
    }
    return;
  }

  // 0b. Snooze Reminder (Ingatkan Nanti Jam 17:00 / 20:00 WIB)
  if (action === "snooze" && parts[1] && parts[2]) {
    const dateStr = parts[1];
    const targetHour = parts[2].padStart(2, "0");
    const untilIso = `${dateStr}T${targetHour}:00:00+07:00`;
    if (deps.snoozeReminder) {
      await deps.snoozeReminder(dateStr, untilIso);
    }
    await answerTelegramCallback(
      cb.callbackQueryId,
      `Ditunda sampai ${targetHour}:00 WIB`,
      false,
      deps.transport,
    );
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      `🔕 <b>Pengingat Ditunda Sampai ${targetHour}:00 WIB</b>\nBot tidak akan mengingatkan sementara dan akan menyapa lagi pukul <b>${targetHour}:00 WIB</b>.`,
      {
        inline_keyboard: [[{ text: "📝 Absen Sekarang Saja", callback_data: "nav:absen" }]],
      },
      deps.transport,
    );
    return;
  }

  // 0c. Auto-Revisi Logbook Mentor (NEEDS_REVISION)
  if (action === "revlog" && parts[1] && parts[2]) {
    const logId = Number.parseInt(parts[1], 10);
    const logDate = parts[2];
    await answerTelegramCallback(
      cb.callbackQueryId,
      "Menyusun draf revisi mentor...",
      false,
      deps.transport,
    );
    try {
      const { dailyLogs } = await safeGetMonthlyData(deps, logDate);
      const targetLog = dailyLogs.find((l) => l.id === logId);
      if (!targetLog) {
        await sendTelegramMessage(
          cb.chatId,
          "Logbook revisi tidak ditemukan.",
          undefined,
          deps.transport,
        );
        return;
      }

      const draft = await deps.generateDraft({
        mode: "MANUAL_ONLY",
        dateStr: targetLog.date,
        commits: [],
        previousDraft: {
          activity_log: targetLog.activity_log,
          lesson_learned: targetLog.lesson_learned,
          obstacles: targetLog.obstacles,
        },
        mentorNotes:
          targetLog.reviewer_notes ||
          "Lengkapi uraian aktivitas, pembelajaran, dan kendala agar lebih jelas.",
      });

      const state = await deps.stateStore.createState({
        chatId: cb.chatId,
        step: "PENDING_APPROVAL",
        mode: "MANUAL_ONLY",
        targetDate: targetLog.date,
        draftPayload: {
          logbook: draft,
          revisionLogId: targetLog.id,
          reviewerNotes: targetLog.reviewer_notes,
        },
      });

      const { text, replyMarkup } = formatPreviewMessage({
        stateId: state.id,
        dateStr: targetLog.date,
        mode: "MANUAL_ONLY",
        draft,
        reposUsed: [],
        dryRun: deps.monevClient.isDryRun,
        isMentorRevision: true,
      });
      await editTelegramMessage(
        cb.chatId,
        cb.messageId,
        text,
        replyMarkup,
        deps.transport,
      );
    } catch (err) {
      await sendTelegramMessage(
        cb.chatId,
        `❌ Gagal menyusun revisi: ${escapeTelegramHtml(err instanceof Error ? err.message : "unknown")}`,
        undefined,
        deps.transport,
      );
    }
    return;
  }

  // 0d. Submit Revisi Logbook Mentor (PUT /api/v1/daily-logs/{id})
  if (action === "subrev" && parts[1]) {
    const claimed = await deps.stateStore.claimForSubmit(parts[1], cb.chatId);
    if (
      !claimed ||
      !claimed.draftPayload?.logbook ||
      !claimed.draftPayload?.revisionLogId
    ) {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Draft revisi sudah diproses atau kedaluwarsa.",
        false,
        deps.transport,
      );
      return;
    }

    await answerTelegramCallback(
      cb.callbackQueryId,
      deps.monevClient.isDryRun
        ? "Simulasi kirim revisi..."
        : "Mengirim revisi ke MagangHub...",
      false,
      deps.transport,
    );

    try {
      const res = await deps.monevClient.reviseDailyLog({
        dailyLogId: claimed.draftPayload.revisionLogId,
        date: claimed.targetDate,
        activity_log: claimed.draftPayload.logbook.activity_log,
        lesson_learned: claimed.draftPayload.logbook.lesson_learned,
        obstacles: claimed.draftPayload.logbook.obstacles,
      });

      await deps.stateStore.updateState(claimed.id, { step: "SUBMITTED" });
      await editTelegramMessage(
        cb.chatId,
        cb.messageId,
        res.dryRun
          ? `🧪 <b>Simulasi Kirim Revisi Berhasil (Dry-Run)</b>\nTanggal: ${claimed.targetDate} (Log ID: <code>${res.dailyLogId}</code>)`
          : `✅ <b>Revisi Logbook Berhasil Dikirim ke MagangHub!</b>\nTanggal: ${claimed.targetDate} (Status: <code>REVISION_SUBMITTED</code>)`,
        {
          inline_keyboard: [[{ text: "🏠 Menu Utama", callback_data: "nav:menu" }]],
        },
        deps.transport,
      );
    } catch (err) {
      await deps.stateStore.updateState(claimed.id, { step: "PENDING_APPROVAL" });
      await sendTelegramMessage(
        cb.chatId,
        `❌ Gagal mengirim revisi: ${escapeTelegramHtml(err instanceof Error ? err.message : "unknown")}`,
        undefined,
        deps.transport,
      );
    }
    return;
  }

  // 0e. Toggle & Generate Repo Pilihan pada Mode 1 (Multi-Repo)
  if (action === "m1tog" && parts[1] && parts[2] !== undefined) {
    const state = await deps.stateStore.getById(parts[1], cb.chatId);
    const idx = Number.parseInt(parts[2], 10);
    if (!state || state.step !== "SELECTING_REPOS") {
      await answerTelegramCallback(cb.callbackQueryId, "Sesi berakhir.", false, deps.transport);
      return;
    }
    const withCommits = state.commitsSnapshot.filter((g) => g.commits.length > 0);
    const targetRepo = withCommits[idx];
    if (!targetRepo) return;

    const selected = new Set(state.selectedRepos);
    if (selected.has(targetRepo.repoAlias)) {
      selected.delete(targetRepo.repoAlias);
    } else {
      selected.add(targetRepo.repoAlias);
    }
    const nextSelected = Array.from(selected);
    await deps.stateStore.updateState(state.id, { selectedRepos: nextSelected });

    const { text, replyMarkup } = formatRepoPickerForCommitMode({
      stateId: state.id,
      dateStr: state.targetDate,
      groups: state.commitsSnapshot,
      selectedRepos: nextSelected,
    });
    await answerTelegramCallback(cb.callbackQueryId, undefined, false, deps.transport);
    await editTelegramMessage(cb.chatId, cb.messageId, text, replyMarkup, deps.transport);
    return;
  }

  if (action === "m1gen" && parts[1]) {
    const state = await deps.stateStore.getById(parts[1], cb.chatId);
    if (!state || state.step !== "SELECTING_REPOS") {
      await answerTelegramCallback(cb.callbackQueryId, "Sesi berakhir.", false, deps.transport);
      return;
    }
    if (state.selectedRepos.length === 0) {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Pilih minimal 1 repository terlebih dahulu.",
        true,
        deps.transport,
      );
      return;
    }

    await answerTelegramCallback(cb.callbackQueryId, "Menyusun preview...", false, deps.transport);
    const selectedSet = new Set(state.selectedRepos);
    const filteredGroups = state.commitsSnapshot.filter((g) =>
      selectedSet.has(g.repoAlias),
    );
    const recentLogs = await safeGetRecentLogs(deps, state.targetDate);
    const draft = await deps.generateDraft({
      mode: "COMMIT_ONLY",
      dateStr: state.targetDate,
      commits: filteredGroups,
      recentLogs,
    });

    await deps.stateStore.updateState(state.id, {
      step: "PENDING_APPROVAL",
      commitsSnapshot: filteredGroups,
      draftPayload: { logbook: draft },
    });

    const { text, replyMarkup } = formatPreviewMessage({
      stateId: state.id,
      dateStr: state.targetDate,
      mode: "COMMIT_ONLY",
      draft,
      reposUsed: state.selectedRepos,
      dryRun: deps.monevClient.isDryRun,
    });
    await editTelegramMessage(cb.chatId, cb.messageId, text, replyMarkup, deps.transport);
    return;
  }

  // 1. Toggle aktif/nonaktif repo
  if (action === "repotog" && parts[1]) {
    const repos = await deps.listRepos();
    const target = repos.find((r) => r.id === parts[1]);
    if (!target) {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Repository tidak ditemukan.",
        false,
        deps.transport,
      );
      return;
    }
    await deps.toggleRepo(target.id, !target.isActive);
    const updatedRepos = await deps.listRepos();
    const { text, replyMarkup } = formatRepoListMessage(updatedRepos);
    await answerTelegramCallback(
      cb.callbackQueryId,
      `${target.alias} ${!target.isActive ? "diaktifkan" : "dinonaktifkan"}`,
      false,
      deps.transport,
    );
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      text,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // 1a. Buka pemilih conversation dari menu /absen
  if (action === "chatpick" && parts[1]) {
    const dateStr = parts[1] || getJakartaDateParts().dateStr;
    const notes = await safeListAntigravityNotes(deps, dateStr);
    const { text, replyMarkup } = formatAntigravityChatsMessage(
      dateStr,
      notes,
      true,
    );
    await answerTelegramCallback(cb.callbackQueryId, undefined, false, deps.transport);
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      text,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // 1a2. Kembali ke menu /absen setelah memilih conversation
  if (action === "absenback" && parts[1]) {
    const dateStr = parts[1] || getJakartaDateParts().dateStr;
    await answerTelegramCallback(cb.callbackQueryId, undefined, false, deps.transport);
    const homeStatus = await safeGetHomeStatus(deps);
    if (await isAlreadyAttendedToday(deps, dateStr, homeStatus)) {
      await editTelegramMessage(
        cb.chatId,
        cb.messageId,
        formatAlreadyAttendedMessage(dateStr),
        undefined,
        deps.transport,
      );
      return;
    }
    const [repos, antigravityNotes] = await Promise.all([
      deps.listRepos(),
      safeListAntigravityNotes(deps, dateStr),
    ]);
    const groups = await deps.fetchCommits(repos, dateStr);
    const { text, replyMarkup } = formatAbsenLauncherMessage({
      homeStatus,
      dateStr,
      groups,
      antigravityNotes,
      dryRun: deps.monevClient.isDryRun,
    });
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      text,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // 1b. Toggle sertakan/kecualikan percakapan Antigravity
  if (action === "chattog" && parts[1]) {
    const noteId = parts[1];
    const dateStr = parts[2] || getJakartaDateParts().dateStr;
    const showBack = parts[3] === "1";
    const notes = await safeListAntigravityNotes(deps, dateStr);
    const target = notes.find((n) => n.id === noteId);
    if (!target || !deps.toggleAntigravityNote) {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Percakapan tidak ditemukan.",
        false,
        deps.transport,
      );
      return;
    }

    await deps.toggleAntigravityNote(target.id, !target.isExcluded);
    const updatedNotes = await safeListAntigravityNotes(deps, dateStr);
    const { text, replyMarkup } = formatAntigravityChatsMessage(
      dateStr,
      updatedNotes,
      showBack,
    );
    await answerTelegramCallback(
      cb.callbackQueryId,
      target.isExcluded ? "☑️ Disertakan sebagai memori AI" : "⬜ Dikecualikan",
      false,
      deps.transport,
    );
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      text,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // 1c. Langsung generate preview dari riwayat Antigravity (1-klik untuk Mode 2 & Mode 3)
  if (action === "aguse" && parts[1]) {
    const state = await deps.stateStore.getById(parts[1], cb.chatId);
    if (!state) {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Sesi sudah berakhir.",
        false,
        deps.transport,
      );
      return;
    }

    await answerTelegramCallback(
      cb.callbackQueryId,
      "Menyusun dari riwayat Antigravity...",
      false,
      deps.transport,
    );

    const [recentLogs, antigravityNotes] = await Promise.all([
      safeGetRecentLogs(deps, state.targetDate),
      safeListAntigravityNotes(deps, state.targetDate),
    ]);
    const mode =
      state.mode === "COMMIT_PLUS_EXTRA" ? "COMMIT_PLUS_EXTRA" : "MANUAL_ONLY";

    const draft = await deps.generateDraft({
      mode,
      dateStr: state.targetDate,
      commits: state.commitsSnapshot,
      antigravityNotes,
      recentLogs,
    });

    await deps.stateStore.updateState(state.id, {
      step: "PENDING_APPROVAL",
      draftPayload: { logbook: draft },
    });

    const { text, replyMarkup } = formatPreviewMessage({
      stateId: state.id,
      dateStr: state.targetDate,
      mode,
      draft,
      reposUsed: state.selectedRepos,
      dryRun: deps.monevClient.isDryRun,
    });
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      text,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // 2. Pilih salah satu dari 3 mode absensi
  if (action === "mode" && parts[1]) {
    const mode = parts[1] as Exclude<AttendanceMode, "ON_LEAVE">;
    const dateStr = parts[2] || getJakartaDateParts().dateStr;
    const home = await safeGetHomeStatus(deps);
    if (await isAlreadyAttendedToday(deps, dateStr, home)) {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Anda sudah absen hari ini.",
        true,
        deps.transport,
      );
      await editTelegramMessage(
        cb.chatId,
        cb.messageId,
        formatAlreadyAttendedMessage(dateStr),
        undefined,
        deps.transport,
      );
      return;
    }

    await answerTelegramCallback(
      cb.callbackQueryId,
      "Memproses...",
      false,
      deps.transport,
    );

    const repos = await deps.listRepos();
    const groups =
      mode === "MANUAL_ONLY" ? [] : await deps.fetchCommits(repos, dateStr);
    const reposWithCommits = groups
      .filter((g) => g.commits.length > 0)
      .map((g) => g.repoAlias);

    if (mode === "COMMIT_ONLY") {
      if (reposWithCommits.length === 0) {
        await sendTelegramMessage(
          cb.chatId,
          "Belum ada commit hari ini di repo aktif. Pilih <b>Mode 3 (Kegiatan Tanpa Commit)</b> atau <b>Mode 2</b>.",
          undefined,
          deps.transport,
        );
        return;
      }

      // Jika ada commit di > 1 repo hari ini, tampilkan checklist pemilihan repo dulu
      if (reposWithCommits.length > 1) {
        const pickState = await deps.stateStore.createState({
          chatId: cb.chatId,
          step: "SELECTING_REPOS",
          mode: "COMMIT_ONLY",
          targetDate: dateStr,
          selectedRepos: reposWithCommits,
          commitsSnapshot: groups,
        });
        const { text, replyMarkup } = formatRepoPickerForCommitMode({
          stateId: pickState.id,
          dateStr,
          groups,
          selectedRepos: reposWithCommits,
        });
        await editTelegramMessage(
          cb.chatId,
          cb.messageId,
          text,
          replyMarkup,
          deps.transport,
        );
        return;
      }

      const recentLogs = await safeGetRecentLogs(deps, dateStr);
      const draft = await deps.generateDraft({
        mode: "COMMIT_ONLY",
        dateStr,
        commits: groups,
        recentLogs,
      });

      const state = await deps.stateStore.createState({
        chatId: cb.chatId,
        step: "PENDING_APPROVAL",
        mode: "COMMIT_ONLY",
        targetDate: dateStr,
        selectedRepos: reposWithCommits,
        commitsSnapshot: groups,
        draftPayload: { logbook: draft },
      });

      const { text, replyMarkup } = formatPreviewMessage({
        stateId: state.id,
        dateStr,
        mode: "COMMIT_ONLY",
        draft,
        reposUsed: reposWithCommits,
        dryRun: deps.monevClient.isDryRun,
      });
      await editTelegramMessage(
        cb.chatId,
        cb.messageId,
        text,
        replyMarkup,
        deps.transport,
      );
      return;
    }

    if (mode === "COMMIT_PLUS_EXTRA") {
      const state = await deps.stateStore.createState({
        chatId: cb.chatId,
        step: "AWAITING_EXTRA_NOTES",
        mode: "COMMIT_PLUS_EXTRA",
        targetDate: dateStr,
        selectedRepos: reposWithCommits,
        commitsSnapshot: groups,
      });
      const activeNotes = (
        await safeListAntigravityNotes(deps, dateStr)
      ).filter((n) => !n.isExcluded);

      await sendTelegramMessage(
        cb.chatId,
        activeNotes.length > 0
          ? `Baik! Terdeteksi <b>${activeNotes.length} sesi Antigravity</b> hari ini.\nKetik kegiatan tambahan lainnya, atau tekan tombol di bawah untuk langsung menggabungkan <b>Commit + Riwayat Antigravity</b>:`
          : "Baik! Ketik <b>kegiatan tambahan di luar commit</b> hari ini (misal: <i>diskusi revisi UI dengan manajer dan testing tampilan mobile</i>):",
        activeNotes.length > 0
          ? {
              inline_keyboard: [
                [
                  {
                    text: "⚡ Langsung Pakai Commit + Riwayat Antigravity",
                    callback_data: `aguse:${state.id}`,
                  },
                ],
              ],
            }
          : undefined,
        deps.transport,
      );
      return;
    }

    if (mode === "MANUAL_ONLY") {
      const state = await deps.stateStore.createState({
        chatId: cb.chatId,
        step: "AWAITING_MANUAL_NOTES",
        mode: "MANUAL_ONLY",
        targetDate: dateStr,
        selectedRepos: [],
        commitsSnapshot: [],
      });
      const activeNotes = (
        await safeListAntigravityNotes(deps, dateStr)
      ).filter((n) => !n.isExcluded);

      await sendTelegramMessage(
        cb.chatId,
        activeNotes.length > 0
          ? `Baik! Terdeteksi <b>${activeNotes.length} sesi Antigravity</b> hari ini.\nTekan tombol di bawah untuk <b>auto-generate dari Riwayat Antigravity</b>, atau ketik manual kegiatan Anda hari ini:`
          : "Baik! Ketik <b>kegiatan Anda hari ini (tanpa commit)</b> (misal: <i>melanjutkan desain kiosk lobi RS Azra di FigCraft dan merapikan komponen header</i>):",
        activeNotes.length > 0
          ? {
              inline_keyboard: [
                [
                  {
                    text: "⚡ Auto dari Riwayat Antigravity",
                    callback_data: `aguse:${state.id}`,
                  },
                ],
              ],
            }
          : undefined,
        deps.transport,
      );
      return;
    }
  }

  // 3. Toggle tap-to-copy pada preview
  if (action === "cpy" && parts[1]) {
    const state = await deps.stateStore.getById(parts[1], cb.chatId);
    if (!state || state.step !== "PENDING_APPROVAL" || !state.draftPayload?.logbook) {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Draft sudah berakhir.",
        false,
        deps.transport,
      );
      return;
    }
    const tapToCopy = parts[2] === "1";
    await answerTelegramCallback(cb.callbackQueryId, undefined, false, deps.transport);
    const mode =
      state.mode === "AUTH" || state.mode === "ON_LEAVE"
        ? "COMMIT_ONLY"
        : state.mode;
    const { text, replyMarkup } = formatPreviewMessage({
      stateId: state.id,
      dateStr: state.targetDate,
      mode,
      draft: state.draftPayload.logbook,
      reposUsed: state.selectedRepos,
      dryRun: deps.monevClient.isDryRun,
      tapToCopy,
    });
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      text,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // 4. Minta revisi via chat
  if (action === "rev" && parts[1]) {
    const state = await deps.stateStore.getById(parts[1], cb.chatId);
    if (!state || state.step !== "PENDING_APPROVAL") {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Draft sudah berakhir.",
        false,
        deps.transport,
      );
      return;
    }
    await deps.stateStore.updateState(state.id, {
      step: "AWAITING_REVISION_PROMPT",
    });
    await answerTelegramCallback(cb.callbackQueryId, undefined, false, deps.transport);
    await sendTelegramMessage(
      cb.chatId,
      "Ketik instruksi revisi Anda (contoh: <i>bagian kendala sebutkan soal penyesuaian responsive mobile</i>):",
      undefined,
      deps.transport,
    );
    return;
  }

  // 5. Generate ulang
  if (action === "reg" && parts[1]) {
    const state = await deps.stateStore.getById(parts[1], cb.chatId);
    if (!state || state.step !== "PENDING_APPROVAL") {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Draft sudah berakhir.",
        false,
        deps.transport,
      );
      return;
    }
    await answerTelegramCallback(
      cb.callbackQueryId,
      "Menyusun ulang...",
      false,
      deps.transport,
    );
    const mode =
      state.mode === "AUTH" || state.mode === "ON_LEAVE"
        ? "COMMIT_ONLY"
        : state.mode;
    const draft = await deps.generateDraft({
      mode,
      dateStr: state.targetDate,
      commits: state.commitsSnapshot,
      extraNotes: state.userNotes,
    });
    await deps.stateStore.updateState(state.id, { draftPayload: { logbook: draft } });
    const { text, replyMarkup } = formatPreviewMessage({
      stateId: state.id,
      dateStr: state.targetDate,
      mode,
      draft,
      reposUsed: state.selectedRepos,
      dryRun: deps.monevClient.isDryRun,
    });
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      text,
      replyMarkup,
      deps.transport,
    );
    return;
  }

  // 6. Batal
  if (action === "can" && parts[1]) {
    await deps.stateStore.updateState(parts[1], { step: "CANCELLED" });
    await answerTelegramCallback(cb.callbackQueryId, "Dibatalkan", false, deps.transport);
    await editTelegramMessage(
      cb.chatId,
      cb.messageId,
      "<i>Pengisian absensi dibatalkan. Tidak ada data yang dikirim ke MagangHub.</i>",
      undefined,
      deps.transport,
    );
    return;
  }

  // 7. Submit (atomic claim anti double-submit!)
  if (action === "sub" && parts[1]) {
    const claimed = await deps.stateStore.claimForSubmit(parts[1], cb.chatId);
    if (!claimed) {
      await answerTelegramCallback(
        cb.callbackQueryId,
        "Draft sudah diproses atau kedaluwarsa.",
        false,
        deps.transport,
      );
      return;
    }

    await answerTelegramCallback(
      cb.callbackQueryId,
      deps.monevClient.isDryRun ? "Menjalankan simulasi..." : "Mengirim ke MagangHub...",
      false,
      deps.transport,
    );

    try {
      const home = await safeGetHomeStatus(deps);
      if (await isAlreadyAttendedToday(deps, claimed.targetDate, home)) {
        await deps.stateStore.updateState(claimed.id, { step: "CANCELLED" });
        await editTelegramMessage(
          cb.chatId,
          cb.messageId,
          formatAlreadyAttendedMessage(claimed.targetDate),
          undefined,
          deps.transport,
        );
        return;
      }

      if (claimed.mode === "ON_LEAVE" && claimed.draftPayload?.leaveReason) {
        const session = await deps.sessionStore.getSession();
        const participantId =
          session.participantId ??
          (await deps.monevClient.getParticipantProfile()).id;

        const res = await deps.monevClient.submitLeaveAttendance({
          date: claimed.targetDate,
          leave_reason: claimed.draftPayload.leaveReason,
          participant_id: participantId,
        });

        await deps.stateStore.updateState(claimed.id, { step: "SUBMITTED" });
        await deps.recordAttendanceLog({
          date: claimed.targetDate,
          mode: "ON_LEAVE",
          status: "ON_LEAVE",
          reposUsed: [],
          leaveReason: claimed.draftPayload.leaveReason,
          monevAttendanceId: res.attendanceId,
          isDryRun: res.dryRun,
        });

        await editTelegramMessage(
          cb.chatId,
          cb.messageId,
          res.dryRun
            ? `🧪 <b>Simulasi Izin Berhasil (Dry-Run)</b>\nTanggal: ${claimed.targetDate}\n<i>Tidak ada data yang dikirim ke server Kemnaker.</i>`
            : `✅ <b>Laporan Izin Berhasil Terkirim ke MagangHub!</b>\nTanggal: ${claimed.targetDate}`,
          undefined,
          deps.transport,
        );
        return;
      }

      const logbook = claimed.draftPayload?.logbook;
      if (!logbook) {
        throw new Error("Draft logbook tidak ditemukan.");
      }

      let session = await deps.sessionStore.getSession();
      if (session.defaultLatitude == null || session.defaultLongitude == null) {
        try {
          await deps.monevClient.getParticipantProfile();
          session = await deps.sessionStore.getSession();
        } catch {
          // Lanjutkan jika profil gagal dimuat; latitude/longitude bersifat opsional di endpoint
        }
      }
      const res = await deps.monevClient.submitPresentWithDailyLog({
        date: claimed.targetDate,
        activity_log: logbook.activity_log,
        lesson_learned: logbook.lesson_learned,
        obstacles: logbook.obstacles,
        latitude: session.defaultLatitude,
        longitude: session.defaultLongitude,
      });

      await deps.stateStore.updateState(claimed.id, { step: "SUBMITTED" });
      await deps.recordAttendanceLog({
        date: claimed.targetDate,
        mode: claimed.mode === "AUTH" ? "COMMIT_ONLY" : claimed.mode,
        status: "PRESENT",
        reposUsed: claimed.selectedRepos,
        activityLog: logbook.activity_log,
        lessonLearned: logbook.lesson_learned,
        obstacles: logbook.obstacles,
        monevAttendanceId: res.attendanceId,
        isDryRun: res.dryRun,
      });

      await editTelegramMessage(
        cb.chatId,
        cb.messageId,
        res.dryRun
          ? `🧪 <b>Simulasi Kirim Berhasil (Dry-Run)!</b>\nTanggal: ${claimed.targetDate}\nValidasi payload 100-5000 karakter lolos.\n<i>Tidak ada request POST yang dikirim ke MagangHub hari ini.</i>`
          : `✅ <b>Absensi MagangHub Berhasil Terkirim!</b>\nTanggal: ${claimed.targetDate}\nID Kehadiran: <code>${res.attendanceId ?? "-"}</code>`,
        undefined,
        deps.transport,
      );
    } catch (err) {
      await deps.stateStore.updateState(claimed.id, {
        step: "PENDING_APPROVAL",
      });
      await sendTelegramMessage(
        cb.chatId,
        `❌ Gagal mengirim ke MagangHub: ${escapeTelegramHtml(err instanceof Error ? err.message : "unknown")}`,
        undefined,
        deps.transport,
      );
    }
    return;
  }

  await answerTelegramCallback(cb.callbackQueryId, undefined, false, deps.transport);
}
