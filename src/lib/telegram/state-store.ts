import { randomUUID } from "node:crypto";
import type {
  AttendanceMode,
  GeneratedLogbookDraft,
  RepoDailyCommitGroup,
} from "@/domain/types";
import { createAdminClient } from "@/lib/supabase/admin";

export type PendingStep =
  | "AWAITING_LOGIN_USERNAME"
  | "AWAITING_LOGIN_PASSWORD"
  | "AWAITING_BROWSER_CALLBACK"
  | "AWAITING_SESSION_CURL"
  | "SELECTING_REPOS"
  | "AWAITING_EXTRA_NOTES"
  | "AWAITING_MANUAL_NOTES"
  | "AWAITING_LEAVE_REASON"
  | "AWAITING_REVISION_PROMPT"
  | "PENDING_APPROVAL"
  | "SUBMITTING"
  | "SUBMITTED"
  | "CANCELLED";

export interface PendingDraftPayload {
  logbook?: GeneratedLogbookDraft;
  leaveReason?: string;
  loginUsername?: string;
  oauthAuthorizeUrl?: string;
  revisionLogId?: number;
  reviewerNotes?: string;
}

export interface PendingStateRecord {
  id: string;
  chatId: string;
  step: PendingStep;
  mode: AttendanceMode | "AUTH";
  targetDate: string;
  selectedRepos: string[];
  commitsSnapshot: RepoDailyCommitGroup[];
  userNotes: string | null;
  draftPayload: PendingDraftPayload | null;
  expiresAt: string;
}

export interface PendingStateStore {
  createState(input: {
    chatId: string;
    step: PendingStep;
    mode: AttendanceMode | "AUTH";
    targetDate: string;
    selectedRepos?: string[];
    commitsSnapshot?: RepoDailyCommitGroup[];
    userNotes?: string | null;
    draftPayload?: PendingDraftPayload | null;
  }): Promise<PendingStateRecord>;
  getById(id: string, chatId?: string): Promise<PendingStateRecord | null>;
  getLatestActiveForChat(chatId: string): Promise<PendingStateRecord | null>;
  updateState(
    id: string,
    patch: Partial<{
      step: PendingStep;
      mode: AttendanceMode | "AUTH";
      selectedRepos: string[];
      commitsSnapshot: RepoDailyCommitGroup[];
      userNotes: string | null;
      draftPayload: PendingDraftPayload | null;
    }>,
  ): Promise<PendingStateRecord | null>;
  claimForSubmit(id: string, chatId?: string): Promise<PendingStateRecord | null>;
}

interface DbPendingRow {
  id: string;
  chat_id: string;
  step: PendingStep;
  mode: AttendanceMode | "AUTH";
  target_date: string;
  selected_repos: string[] | null;
  commits_snapshot: RepoDailyCommitGroup[] | null;
  user_notes: string | null;
  draft_payload: PendingDraftPayload | null;
  expires_at: string;
}

function mapRow(row: DbPendingRow): PendingStateRecord {
  return {
    id: row.id,
    chatId: row.chat_id,
    step: row.step,
    mode: row.mode,
    targetDate: row.target_date,
    selectedRepos: row.selected_repos ?? [],
    commitsSnapshot: row.commits_snapshot ?? [],
    userNotes: row.user_notes,
    draftPayload: row.draft_payload,
    expiresAt: row.expires_at,
  };
}

export class SupabasePendingStateStore implements PendingStateStore {
  async createState(input: {
    chatId: string;
    step: PendingStep;
    mode: AttendanceMode | "AUTH";
    targetDate: string;
    selectedRepos?: string[];
    commitsSnapshot?: RepoDailyCommitGroup[];
    userNotes?: string | null;
    draftPayload?: PendingDraftPayload | null;
  }): Promise<PendingStateRecord> {
    const supabase = createAdminClient();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    // Auto-cleanup state kedaluwarsa > 24 jam agar tabel tetap bersih
    const cleanupCutoff = new Date(
      Date.now() - 24 * 60 * 60 * 1000,
    ).toISOString();
    await supabase
      .from("telegram_pending_states")
      .delete()
      .lt("expires_at", cleanupCutoff);

    const { data, error } = await supabase
      .from("telegram_pending_states")
      .insert({
        chat_id: input.chatId,
        step: input.step,
        mode: input.mode,
        target_date: input.targetDate,
        selected_repos: input.selectedRepos ?? [],
        commits_snapshot: input.commitsSnapshot ?? [],
        user_notes: input.userNotes ?? null,
        draft_payload: input.draftPayload ?? null,
        expires_at: expiresAt,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(`Gagal menyimpan state Telegram: ${error?.message ?? "unknown"}`);
    }

    return mapRow(data as DbPendingRow);
  }

  async getById(
    id: string,
    chatId?: string,
  ): Promise<PendingStateRecord | null> {
    const supabase = createAdminClient();
    let query = supabase
      .from("telegram_pending_states")
      .select("*")
      .eq("id", id);
    if (chatId) {
      query = query.eq("chat_id", chatId);
    }
    const { data, error } = await query.maybeSingle();

    if (error || !data) return null;
    return mapRow(data as DbPendingRow);
  }

  async getLatestActiveForChat(
    chatId: string,
  ): Promise<PendingStateRecord | null> {
    const supabase = createAdminClient();
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from("telegram_pending_states")
      .select("*")
      .eq("chat_id", chatId)
      .gt("expires_at", nowIso)
      .not("step", "in", '("SUBMITTED","CANCELLED")')
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) return null;
    return mapRow(data as DbPendingRow);
  }

  async updateState(
    id: string,
    patch: Partial<{
      step: PendingStep;
      mode: AttendanceMode | "AUTH";
      selectedRepos: string[];
      commitsSnapshot: RepoDailyCommitGroup[];
      userNotes: string | null;
      draftPayload: PendingDraftPayload | null;
    }>,
  ): Promise<PendingStateRecord | null> {
    const supabase = createAdminClient();
    const payload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (patch.step !== undefined) payload.step = patch.step;
    if (patch.mode !== undefined) payload.mode = patch.mode;
    if (patch.selectedRepos !== undefined) {
      payload.selected_repos = patch.selectedRepos;
    }
    if (patch.commitsSnapshot !== undefined) {
      payload.commits_snapshot = patch.commitsSnapshot;
    }
    if (patch.userNotes !== undefined) payload.user_notes = patch.userNotes;
    if (patch.draftPayload !== undefined) {
      payload.draft_payload = patch.draftPayload;
    }

    const { data, error } = await supabase
      .from("telegram_pending_states")
      .update(payload)
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error || !data) return null;
    return mapRow(data as DbPendingRow);
  }

  async claimForSubmit(
    id: string,
    chatId?: string,
  ): Promise<PendingStateRecord | null> {
    const supabase = createAdminClient();
    const nowIso = new Date().toISOString();
    let query = supabase
      .from("telegram_pending_states")
      .update({
        step: "SUBMITTING",
        updated_at: nowIso,
      })
      .eq("id", id)
      .eq("step", "PENDING_APPROVAL")
      .gt("expires_at", nowIso);

    if (chatId) {
      query = query.eq("chat_id", chatId);
    }

    const { data, error } = await query.select("*").maybeSingle();

    if (error || !data) return null;
    return mapRow(data as DbPendingRow);
  }
}

export class InMemoryPendingStateStore implements PendingStateStore {
  private readonly records = new Map<string, PendingStateRecord>();
  private readonly order: string[] = [];

  async createState(input: {
    chatId: string;
    step: PendingStep;
    mode: AttendanceMode | "AUTH";
    targetDate: string;
    selectedRepos?: string[];
    commitsSnapshot?: RepoDailyCommitGroup[];
    userNotes?: string | null;
    draftPayload?: PendingDraftPayload | null;
  }): Promise<PendingStateRecord> {
    const id = randomUUID();
    const rec: PendingStateRecord = {
      id,
      chatId: input.chatId,
      step: input.step,
      mode: input.mode,
      targetDate: input.targetDate,
      selectedRepos: input.selectedRepos ?? [],
      commitsSnapshot: input.commitsSnapshot ?? [],
      userNotes: input.userNotes ?? null,
      draftPayload: input.draftPayload ?? null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
    this.records.set(id, rec);
    this.order.push(id);
    return rec;
  }

  async getById(
    id: string,
    chatId?: string,
  ): Promise<PendingStateRecord | null> {
    const rec = this.records.get(id) ?? null;
    if (!rec) return null;
    if (chatId && rec.chatId !== chatId) return null;
    return rec;
  }

  async getLatestActiveForChat(
    chatId: string,
  ): Promise<PendingStateRecord | null> {
    for (let i = this.order.length - 1; i >= 0; i--) {
      const rec = this.records.get(this.order[i]);
      if (
        rec &&
        rec.chatId === chatId &&
        rec.step !== "SUBMITTED" &&
        rec.step !== "CANCELLED"
      ) {
        return rec;
      }
    }
    return null;
  }

  async updateState(
    id: string,
    patch: Partial<{
      step: PendingStep;
      mode: AttendanceMode | "AUTH";
      selectedRepos: string[];
      commitsSnapshot: RepoDailyCommitGroup[];
      userNotes: string | null;
      draftPayload: PendingDraftPayload | null;
    }>,
  ): Promise<PendingStateRecord | null> {
    const existing = this.records.get(id);
    if (!existing) return null;
    const next = { ...existing, ...patch };
    this.records.set(id, next);
    return next;
  }

  async claimForSubmit(
    id: string,
    chatId?: string,
  ): Promise<PendingStateRecord | null> {
    const existing = this.records.get(id);
    if (!existing || existing.step !== "PENDING_APPROVAL") return null;
    if (chatId && existing.chatId !== chatId) return null;
    const claimed: PendingStateRecord = { ...existing, step: "SUBMITTING" };
    this.records.set(id, claimed);
    return claimed;
  }
}
