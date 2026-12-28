export interface JakartaDateParts {
  dateStr: string; // YYYY-MM-DD
  hour: number;
  minute: number;
  dayOfWeek: number; // 0 = Minggu, 1 = Senin ... 6 = Sabtu
  timeStr: string; // HH:mm
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getJakartaDateParts(now: Date = new Date()): JakartaDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";

  const year = get("year");
  const month = get("month");
  const day = get("day");
  const rawHour = Number.parseInt(get("hour"), 10);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number.parseInt(get("minute"), 10);
  const weekday = get("weekday");

  return {
    dateStr: `${year}-${month}-${day}`,
    hour,
    minute,
    dayOfWeek: WEEKDAY_MAP[weekday] ?? 0,
    timeStr: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
  };
}

export function getJakartaDayUtcRange(dateStr: string): {
  sinceIso: string;
  untilIso: string;
} {
  const start = new Date(`${dateStr}T00:00:00+07:00`);
  const end = new Date(`${dateStr}T23:59:59+07:00`);
  return {
    sinceIso: start.toISOString(),
    untilIso: end.toISOString(),
  };
}

export function formatUtcToWibTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "-";
  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${formatted.replace(".", ":")} WIB`;
}

export function formatIndonesianDate(dateStr: string): string {
  const date = new Date(`${dateStr}T12:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return dateStr;
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

/**
 * Jadwal reminder: Senin-Sabtu (dayOfWeek 1..6), pukul 08:00 s.d. 23:15 WIB.
 */
export function isWithinReminderWindow(parts: JakartaDateParts): boolean {
  if (parts.dayOfWeek === 0) return false; // Minggu libur
  if (parts.hour < 8) return false;
  if (parts.hour > 23) return false;
  if (parts.hour === 23 && parts.minute > 15) return false;
  return true;
}

export function shouldSkipDuplicateReminder(params: {
  lastRemindedAt: string | null;
  now: Date;
  currentHourWib: number;
}): boolean {
  if (!params.lastRemindedAt) return false;
  // Pengingat penutup jam 23:00 WIB selalu dikirim meskipun pengingat 22:00 baru lewat
  if (params.currentHourWib === 23) {
    const lastParts = getJakartaDateParts(new Date(params.lastRemindedAt));
    if (lastParts.hour === 23) return true;
    return false;
  }

  const diffMs = params.now.getTime() - new Date(params.lastRemindedAt).getTime();
  // Hindari spam jika cron terpanggil ulang dalam < 50 menit
  return diffMs < 50 * 60 * 1000;
}
