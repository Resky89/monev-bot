import type {
  AntigravityActivityItem,
  AntigravityDailyNote,
} from "@/domain/types";
import { createAdminClient } from "@/lib/supabase/admin";

interface DbAntigravityNoteRow {
  id: string;
  date: string;
  conversation_id: string;
  project_tag: string;
  title: string;
  activities: AntigravityActivityItem[] | null;
  turn_count: number;
  is_excluded: boolean;
  last_message_at: string;
  synced_at: string;
}

function mapRow(row: DbAntigravityNoteRow): AntigravityDailyNote {
  return {
    id: row.id,
    date: row.date,
    conversationId: row.conversation_id,
    projectTag: row.project_tag,
    title: row.title,
    activities: row.activities ?? [],
    turnCount: row.turn_count,
    isExcluded: row.is_excluded,
    lastMessageAt: row.last_message_at,
    syncedAt: row.synced_at,
  };
}

export interface UpsertAntigravityNoteInput {
  date: string;
  conversationId: string;
  projectTag: string;
  title: string;
  activities: AntigravityActivityItem[];
  turnCount: number;
  defaultExcluded?: boolean;
  lastMessageAt: string;
}

export async function upsertAntigravityDailyNotes(
  notes: UpsertAntigravityNoteInput[],
): Promise<AntigravityDailyNote[]> {
  if (notes.length === 0) return [];
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();

  // Cek baris yang sudah ada agar toggle is_excluded manual user tidak tertimpa saat sync ulang
  const dates = Array.from(new Set(notes.map((n) => n.date)));
  const { data: existingRows } = await supabase
    .from("antigravity_daily_notes")
    .select("date, conversation_id, is_excluded")
    .in("date", dates);

  const existingExcludedMap = new Map<string, boolean>();
  for (const row of (existingRows ?? []) as Array<{
    date: string;
    conversation_id: string;
    is_excluded: boolean;
  }>) {
    existingExcludedMap.set(`${row.date}:${row.conversation_id}`, row.is_excluded);
  }

  const rowsToUpsert = notes.map((n) => {
    const key = `${n.date}:${n.conversationId}`;
    const existingExcluded = existingExcludedMap.get(key);
    return {
      date: n.date,
      conversation_id: n.conversationId,
      project_tag: n.projectTag,
      title: n.title,
      activities: n.activities,
      turn_count: n.turnCount,
      is_excluded:
        existingExcluded !== undefined
          ? existingExcluded
          : Boolean(n.defaultExcluded),
      last_message_at: n.lastMessageAt,
      synced_at: nowIso,
    };
  });

  const { data, error } = await supabase
    .from("antigravity_daily_notes")
    .upsert(rowsToUpsert, { onConflict: "date,conversation_id" })
    .select("*");

  if (error) {
    throw new Error(`Gagal menyimpan riwayat Antigravity: ${error.message}`);
  }

  return ((data ?? []) as DbAntigravityNoteRow[]).map(mapRow);
}

export async function listAntigravityNotesByDate(
  dateStr: string,
): Promise<AntigravityDailyNote[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("antigravity_daily_notes")
    .select("*")
    .eq("date", dateStr)
    .order("last_message_at", { ascending: true });

  if (error) {
    throw new Error(`Gagal membaca riwayat Antigravity: ${error.message}`);
  }

  return ((data ?? []) as DbAntigravityNoteRow[]).map(mapRow);
}

export async function toggleAntigravityNoteExcluded(
  id: string,
  isExcluded: boolean,
): Promise<AntigravityDailyNote | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("antigravity_daily_notes")
    .update({ is_excluded: isExcluded })
    .eq("id", id)
    .select("*")
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal mengubah status percakapan: ${error.message}`);
  }

  return data ? mapRow(data as DbAntigravityNoteRow) : null;
}

/**
 * Hapus otomatis catatan percakapan Antigravity yang lebih lama dari retentionDays (default 30 hari)
 * untuk menjaga privasi dan hemat kuota penyimpanan Supabase.
 */
export async function cleanupOldAntigravityNotes(
  retentionDays = 30,
): Promise<void> {
  const supabase = createAdminClient();
  const cutoffDate = new Date(
    Date.now() - retentionDays * 24 * 60 * 60 * 1000,
  )
    .toISOString()
    .slice(0, 10);

  await supabase
    .from("antigravity_daily_notes")
    .delete()
    .lt("date", cutoffDate);
}
