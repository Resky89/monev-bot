import { formatUtcToWibTime, getJakartaDateParts } from "./jakarta-time";
import { redactSensitiveText } from "./secret-redactor";
import type { AntigravityActivityItem } from "./types";

interface RawTranscriptLine {
  step_index?: number;
  source?: string;
  type?: string;
  created_at?: string;
  content?: string;
  tool_calls?: unknown[];
}

export interface ParsedConversationDailySummary {
  date: string;
  conversationId: string;
  projectTag: string;
  title: string;
  activities: AntigravityActivityItem[];
  turnCount: number;
  lastMessageAt: string;
}

function extractProjectTagFromMetadata(rawContent: string): string | null {
  const metaMatch = rawContent.match(
    /<ADDITIONAL_METADATA>([\s\S]*?)<\/ADDITIONAL_METADATA>/i,
  );
  if (!metaMatch) return null;
  const meta = metaMatch[1];

  // Cari path file pada Active Document atau Other open documents
  const pathRegex =
    /(?:Active Document:\s*|-\s*)([A-Za-z]:[\\/][^\r\n(]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = pathRegex.exec(meta)) !== null) {
    const normalized = match[1].replace(/\\/g, "/").trim();
    // Cek pola D:/projects/Azra/<nama-project>/...
    const azraMatch = normalized.match(/\/projects\/Azra\/([^/]+)/i);
    if (azraMatch?.[1]) {
      return azraMatch[1].replace(/\.figcraft$/i, "").trim();
    }
    // Cek pola D:/projects/<nama-project>/...
    const projMatch = normalized.match(/\/projects\/([^/]+)/i);
    if (projMatch?.[1]) {
      return projMatch[1].trim();
    }
  }

  return null;
}

function extractUserRequestBody(rawContent: string): string {
  const match = rawContent.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  const body = match ? match[1] : rawContent;
  // Hilangkan token referensi @[...] agar lebih bersih dibaca AI
  const withoutRefs = body.replace(/@\[[^\]]+\]/g, "").replace(/\/plan\b/gi, "").trim();
  return redactSensitiveText(withoutRefs, 320);
}

/**
 * Mem-parse baris JSONL dari transcript.jsonl menjadi ringkasan harian
 * berdasarkan tanggal Asia/Jakarta (mengabaikan subagent & GENERIC tool output).
 */
export function parseAntigravityTranscriptLines(params: {
  conversationId: string;
  lines: string[];
  targetDateStr: string;
}): ParsedConversationDailySummary | null {
  let detectedProjectTag: string | null = null;
  let firstUserTitle: string | null = null;
  let lastMessageAt: string | null = null;
  let hasExplicitUserTurn = false;

  const activities: AntigravityActivityItem[] = [];
  let pendingActivity: AntigravityActivityItem | null = null;

  for (const rawLine of params.lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    let entry: RawTranscriptLine;
    try {
      entry = JSON.parse(trimmed) as RawTranscriptLine;
    } catch {
      continue;
    }

    if (!entry.created_at || !entry.type) continue;

    // Deteksi project_tag dari metadata di seluruh percakapan (walau dari turn awal)
    if (entry.type === "USER_INPUT" && entry.content) {
      if (entry.source === "USER_EXPLICIT") {
        hasExplicitUserTurn = true;
      }
      const tag = extractProjectTagFromMetadata(entry.content);
      if (tag) detectedProjectTag = tag;
    }

    const entryDateWib = getJakartaDateParts(new Date(entry.created_at)).dateStr;
    if (entryDateWib !== params.targetDateStr) continue;

    // Ambil hanya prompt asli user (bukan subagent / system)
    if (
      entry.type === "USER_INPUT" &&
      entry.source === "USER_EXPLICIT" &&
      typeof entry.content === "string"
    ) {
      const cleanedPrompt = extractUserRequestBody(entry.content);
      if (!cleanedPrompt || cleanedPrompt.length < 3) continue;

      if (!firstUserTitle) {
        firstUserTitle = cleanedPrompt.split("\n")[0].slice(0, 90);
      }

      if (pendingActivity) {
        activities.push(pendingActivity);
      }

      pendingActivity = {
        timeIso: entry.created_at,
        timeWib: formatUtcToWibTime(entry.created_at),
        userSummary: cleanedPrompt,
        assistantSummary: "",
      };
      lastMessageAt = entry.created_at;
      continue;
    }

    // Ambil hanya jawaban teks akhir PLANNER_RESPONSE (abaikan tool_calls & GENERIC)
    if (
      entry.type === "PLANNER_RESPONSE" &&
      typeof entry.content === "string" &&
      entry.content.trim().length > 0 &&
      (!entry.tool_calls || entry.tool_calls.length === 0)
    ) {
      const cleanedReply = redactSensitiveText(entry.content, 360);
      if (!cleanedReply) continue;

      if (pendingActivity) {
        pendingActivity.assistantSummary = cleanedReply;
        activities.push(pendingActivity);
        pendingActivity = null;
      } else if (activities.length > 0) {
        activities[activities.length - 1].assistantSummary = cleanedReply;
      }
      lastMessageAt = entry.created_at;
    }
  }

  if (pendingActivity) {
    activities.push(pendingActivity);
  }

  if (!hasExplicitUserTurn || activities.length === 0 || !lastMessageAt) {
    return null;
  }

  // Batasi maksimal 30 turn terbaru agar payload tetap ringan
  const trimmedActivities = activities.slice(-30);

  return {
    date: params.targetDateStr,
    conversationId: params.conversationId,
    projectTag: detectedProjectTag ?? "umum",
    title: firstUserTitle ?? `Percakapan ${params.conversationId.slice(0, 8)}`,
    activities: trimmedActivities,
    turnCount: trimmedActivities.length,
    lastMessageAt,
  };
}
