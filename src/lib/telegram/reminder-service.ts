import {
  getJakartaDateParts,
  isWithinReminderWindow,
  shouldSkipDuplicateReminder,
} from "@/domain/jakarta-time";
import type { RepoDailyCommitGroup, TrackedRepo } from "@/domain/types";
import { fetchTodayCommitsAcrossRepos } from "@/lib/github/commit-reader";
import { listTrackedRepos } from "@/lib/github/repo-store";
import { MonevAuthExpiredError, MonevClient } from "@/lib/monev/client";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  defaultTelegramTransport,
  sendTelegramMessage,
  type TelegramApiTransport,
} from "./client";
import { formatReminderMessage } from "./formatters";

export interface ReminderRunResult {
  action: "SENT" | "SKIPPED";
  reason: string;
  dateStr: string;
  hourWib: number;
}

export interface ReminderDependencies {
  now?: Date;
  chatId?: string;
  monevClient?: MonevClient;
  transport?: TelegramApiTransport;
  listRepos?: () => Promise<TrackedRepo[]>;
  fetchCommits?: (
    repos: TrackedRepo[],
    dateStr: string,
  ) => Promise<RepoDailyCommitGroup[]>;
  getLastRemindedAt?: (dateStr: string) => Promise<string | null>;
  markReminded?: (dateStr: string) => Promise<void>;
  hasLocalSubmitted?: (dateStr: string) => Promise<boolean>;
  getSnoozedUntil?: (dateStr: string) => Promise<string | null>;
}

export async function runAttendanceReminder(
  deps: ReminderDependencies = {},
): Promise<ReminderRunResult> {
  const now = deps.now ?? new Date();
  const parts = getJakartaDateParts(now);

  if (!isWithinReminderWindow(parts)) {
    return {
      action: "SKIPPED",
      reason: "Di luar jadwal pengingat (Senin-Sabtu 08:00-23:00 WIB).",
      dateStr: parts.dateStr,
      hourWib: parts.hour,
    };
  }

  const chatIds = deps.chatId
    ? [deps.chatId]
    : (process.env.TELEGRAM_CHAT_ID ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);

  if (chatIds.length === 0) {
    return {
      action: "SKIPPED",
      reason: "TELEGRAM_CHAT_ID belum dikonfigurasi.",
      dateStr: parts.dateStr,
      hourWib: parts.hour,
    };
  }

  const monevClient = deps.monevClient ?? new MonevClient();
  const transport = deps.transport ?? defaultTelegramTransport;

  // Lapisan 1: Cek catatan lokal (jika sudah kirim absensi live via bot hari ini)
  const locallySubmitted = deps.hasLocalSubmitted
    ? await deps.hasLocalSubmitted(parts.dateStr)
    : deps.monevClient
      ? false
      : await getSupabaseLocalSubmitted(parts.dateStr);

  if (locallySubmitted) {
    // Proactive keep-alive: meski sudah absen, perpanjang rolling refresh token diam-diam jika perlu
    if (!deps.monevClient) {
      await monevClient.refreshSession().catch(() => {});
    }
    return {
      action: "SKIPPED",
      reason: "Sudah kirim absensi hari ini melalui bot (attendance_logs).",
      dateStr: parts.dateStr,
      hourWib: parts.hour,
    };
  }

  try {
    const home = await monevClient.getTodayHomeStatus();

    if (!home.active_internship) {
      return {
        action: "SKIPPED",
        reason: "Status magang tidak aktif.",
        dateStr: home.date,
        hourWib: parts.hour,
      };
    }

    if (home.is_holiday || home.is_scheduled_off_day) {
      return {
        action: "SKIPPED",
        reason: `Hari libur (${home.holiday?.name ?? "scheduled off day"}).`,
        dateStr: home.date,
        hourWib: parts.hour,
      };
    }

    if (home.has_attendance) {
      return {
        action: "SKIPPED",
        reason: "Sudah absen hari ini (has_attendance: true).",
        dateStr: home.date,
        hourWib: parts.hour,
      };
    }

    const snoozedUntil = deps.getSnoozedUntil
      ? await deps.getSnoozedUntil(home.date)
      : deps.monevClient
        ? null
        : await getSupabaseSnoozedUntil(home.date);

    // Hormati snooze kecuali pengingat darurat terakhir pukul 23:00 WIB
    if (
      snoozedUntil &&
      parts.hour < 23 &&
      now.getTime() < new Date(snoozedUntil).getTime()
    ) {
      return {
        action: "SKIPPED",
        reason: `Reminder sedang di-snooze sampai ${snoozedUntil}.`,
        dateStr: home.date,
        hourWib: parts.hour,
      };
    }

    const lastRemindedAt = deps.getLastRemindedAt
      ? await deps.getLastRemindedAt(home.date)
      : await getSupabaseLastRemindedAt(home.date);

    if (
      shouldSkipDuplicateReminder({
        lastRemindedAt,
        now,
        currentHourWib: parts.hour,
      })
    ) {
      return {
        action: "SKIPPED",
        reason: "Sudah diingatkan dalam 50 menit terakhir.",
        dateStr: home.date,
        hourWib: parts.hour,
      };
    }

    const repos = deps.listRepos
      ? await deps.listRepos()
      : await listTrackedRepos();
    const groups = deps.fetchCommits
      ? await deps.fetchCommits(repos, home.date)
      : (await fetchTodayCommitsAcrossRepos({ repos, dateStr: home.date })).groups;

    let needsRevisionCount = 0;
    try {
      const profile = await monevClient.getParticipantProfile();
      const monthStart = `${home.date.slice(0, 7)}-01`;
      const logs = await monevClient.getRecentDailyLogs(profile.id, monthStart);
      needsRevisionCount = logs.filter((l) => l.state === "NEEDS_REVISION").length;
    } catch {
      // Non-critical hint
    }

    const { text, replyMarkup } = formatReminderMessage({
      dateStr: home.date,
      hourWib: parts.hour,
      groups,
      needsRevisionCount,
    });

    const results = await Promise.allSettled(
      chatIds.map((id) =>
        sendTelegramMessage(id, text, replyMarkup, transport),
      ),
    );
    const anySuccess = results.some((r) => r.status === "fulfilled");
    if (!anySuccess) {
      const firstErr = results.find(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );
      throw firstErr?.reason ?? new Error("Gagal mengirim reminder ke semua Chat ID.");
    }

    if (deps.markReminded) {
      await deps.markReminded(home.date);
    } else {
      await markSupabaseReminded(home.date);
    }

    return {
      action: "SENT",
      reason: "Pengingat dikirim ke Telegram.",
      dateStr: home.date,
      hourWib: parts.hour,
    };
  } catch (err) {
    if (err instanceof MonevAuthExpiredError) {
      await Promise.all(
        chatIds.map((id) =>
          sendTelegramMessage(
            id,
            "⚠️ <b>Sesi MagangHub Kedaluwarsa</b>\nBot tidak dapat memeriksa status absen hari ini. Ketik /login untuk menyambungkan ulang.",
            undefined,
            transport,
          ).catch(() => {}),
        ),
      );

      return {
        action: "SENT",
        reason: "Notifikasi sesi kedaluwarsa dikirim.",
        dateStr: parts.dateStr,
        hourWib: parts.hour,
      };
    }
    throw err;
  }
}

async function getSupabaseSnoozedUntil(dateStr: string): Promise<string | null> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("attendance_logs")
    .select("snoozed_until")
    .eq("date", dateStr)
    .maybeSingle();
  return (data as { snoozed_until?: string | null } | null)?.snoozed_until ?? null;
}

async function getSupabaseLocalSubmitted(dateStr: string): Promise<boolean> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("attendance_logs")
    .select("submitted_at, is_dry_run")
    .eq("date", dateStr)
    .maybeSingle();

  const row = data as { submitted_at?: string | null; is_dry_run?: boolean } | null;
  return Boolean(row?.submitted_at) && row?.is_dry_run === false;
}

async function getSupabaseLastRemindedAt(
  dateStr: string,
): Promise<string | null> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("attendance_logs")
    .select("last_reminded_at")
    .eq("date", dateStr)
    .maybeSingle();
  return (data as { last_reminded_at?: string | null } | null)?.last_reminded_at ?? null;
}

async function markSupabaseReminded(dateStr: string): Promise<void> {
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();
  const { data: existing } = await supabase
    .from("attendance_logs")
    .select("reminder_count")
    .eq("date", dateStr)
    .maybeSingle();

  const prevCount =
    (existing as { reminder_count?: number } | null)?.reminder_count ?? 0;

  await supabase.from("attendance_logs").upsert(
    {
      date: dateStr,
      last_reminded_at: nowIso,
      reminder_count: prevCount + 1,
      updated_at: nowIso,
    },
    { onConflict: "date" },
  );
}
