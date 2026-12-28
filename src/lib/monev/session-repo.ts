import type { MonevSessionRecord } from "@/domain/types";
import { decryptSecret, encryptSecret } from "@/lib/crypto/aes-gcm";
import { createAdminClient } from "@/lib/supabase/admin";

export interface MonevSessionStore {
  getSession(): Promise<MonevSessionRecord>;
  saveSession(patch: Partial<MonevSessionRecord>): Promise<MonevSessionRecord>;
  acquireRefreshLock(owner: string, ttlSeconds?: number): Promise<boolean>;
  releaseRefreshLock(owner: string): Promise<void>;
}

const SESSION_ID = "primary";

interface DbSessionRow {
  id: string;
  participant_id: string | null;
  participant_name: string | null;
  company_name: string | null;
  off_days: string[] | null;
  default_latitude: number | null;
  default_longitude: number | null;
  encrypted_access_token: string | null;
  encrypted_refresh_token: string | null;
  encrypted_cookie_jar: string | null;
  encrypted_oauth_state: string | null;
  encrypted_credentials: string | null;
  frontend_build_id: string | null;
  access_token_updated_at: string | null;
  refresh_token_expires_at: string | null;
  session_status: "ACTIVE" | "EXPIRED" | "MISSING";
}

function emptySession(): MonevSessionRecord {
  return {
    id: SESSION_ID,
    participantId: null,
    participantName: null,
    companyName: null,
    offDays: ["SUNDAY"],
    defaultLatitude: null,
    defaultLongitude: null,
    accessToken: null,
    refreshToken: null,
    cookieJar: {},
    oauthStateCookie: null,
    credentials: null,
    frontendBuildId: null,
    accessTokenUpdatedAt: null,
    refreshTokenExpiresAt: null,
    sessionStatus: "MISSING",
  };
}

function safeDecryptJson<T>(cipher: string | null): T | null {
  if (!cipher) return null;
  try {
    return JSON.parse(decryptSecret(cipher)) as T;
  } catch {
    return null;
  }
}

function safeDecryptText(cipher: string | null): string | null {
  if (!cipher) return null;
  try {
    return decryptSecret(cipher);
  } catch {
    return null;
  }
}

function mapRowToRecord(row: DbSessionRow | null): MonevSessionRecord {
  if (!row) return emptySession();

  return {
    id: row.id,
    participantId: row.participant_id,
    participantName: row.participant_name,
    companyName: row.company_name,
    offDays: row.off_days ?? ["SUNDAY"],
    defaultLatitude: row.default_latitude,
    defaultLongitude: row.default_longitude,
    accessToken: safeDecryptText(row.encrypted_access_token),
    refreshToken: safeDecryptText(row.encrypted_refresh_token),
    cookieJar: safeDecryptJson<Record<string, string>>(row.encrypted_cookie_jar) ?? {},
    oauthStateCookie: safeDecryptText(row.encrypted_oauth_state),
    credentials: safeDecryptJson<{ username: string; password: string }>(
      row.encrypted_credentials,
    ),
    frontendBuildId: row.frontend_build_id,
    accessTokenUpdatedAt: row.access_token_updated_at,
    refreshTokenExpiresAt: row.refresh_token_expires_at,
    sessionStatus: row.session_status,
  };
}

export class SupabaseMonevSessionStore implements MonevSessionStore {
  async getSession(): Promise<MonevSessionRecord> {
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from("monev_sessions")
      .select("*")
      .eq("id", SESSION_ID)
      .maybeSingle();

    if (error) {
      throw new Error(`Gagal membaca sesi Monev: ${error.message}`);
    }

    return mapRowToRecord(data as DbSessionRow | null);
  }

  async saveSession(
    patch: Partial<MonevSessionRecord>,
  ): Promise<MonevSessionRecord> {
    const supabase = createAdminClient();
    const updatePayload: Record<string, unknown> = {
      id: SESSION_ID,
      updated_at: new Date().toISOString(),
    };

    if (patch.participantId !== undefined) {
      updatePayload.participant_id = patch.participantId;
    }
    if (patch.participantName !== undefined) {
      updatePayload.participant_name = patch.participantName;
    }
    if (patch.companyName !== undefined) {
      updatePayload.company_name = patch.companyName;
    }
    if (patch.offDays !== undefined) {
      updatePayload.off_days = patch.offDays;
    }
    if (patch.defaultLatitude !== undefined) {
      updatePayload.default_latitude = patch.defaultLatitude;
    }
    if (patch.defaultLongitude !== undefined) {
      updatePayload.default_longitude = patch.defaultLongitude;
    }
    if (patch.accessToken !== undefined) {
      updatePayload.encrypted_access_token = patch.accessToken
        ? encryptSecret(patch.accessToken)
        : null;
    }
    if (patch.refreshToken !== undefined) {
      updatePayload.encrypted_refresh_token = patch.refreshToken
        ? encryptSecret(patch.refreshToken)
        : null;
    }
    if (patch.cookieJar !== undefined) {
      updatePayload.encrypted_cookie_jar = encryptSecret(
        JSON.stringify(patch.cookieJar),
      );
    }
    if (patch.oauthStateCookie !== undefined) {
      updatePayload.encrypted_oauth_state = patch.oauthStateCookie
        ? encryptSecret(patch.oauthStateCookie)
        : null;
    }
    if (patch.credentials !== undefined) {
      updatePayload.encrypted_credentials = patch.credentials
        ? encryptSecret(JSON.stringify(patch.credentials))
        : null;
    }
    if (patch.frontendBuildId !== undefined) {
      updatePayload.frontend_build_id = patch.frontendBuildId;
    }
    if (patch.accessTokenUpdatedAt !== undefined) {
      updatePayload.access_token_updated_at = patch.accessTokenUpdatedAt;
    }
    if (patch.refreshTokenExpiresAt !== undefined) {
      updatePayload.refresh_token_expires_at = patch.refreshTokenExpiresAt;
    }
    if (patch.sessionStatus !== undefined) {
      updatePayload.session_status = patch.sessionStatus;
    }

    const { data, error } = await supabase
      .from("monev_sessions")
      .upsert(updatePayload, { onConflict: "id" })
      .select("*")
      .single();

    if (error) {
      throw new Error(`Gagal menyimpan sesi Monev: ${error.message}`);
    }

    return mapRowToRecord(data as DbSessionRow);
  }

  async acquireRefreshLock(
    owner: string,
    ttlSeconds = 15,
  ): Promise<boolean> {
    const supabase = createAdminClient();
    const { data, error } = await supabase.rpc("acquire_monev_refresh_lock", {
      p_session_id: SESSION_ID,
      p_owner: owner,
      p_ttl_seconds: ttlSeconds,
    });
    if (error) return false;
    return Boolean(data);
  }

  async releaseRefreshLock(owner: string): Promise<void> {
    const supabase = createAdminClient();
    await supabase.rpc("release_monev_refresh_lock", {
      p_session_id: SESSION_ID,
      p_owner: owner,
    });
  }
}

/**
 * Implementasi in-memory untuk unit test & local smoke test.
 */
export class InMemoryMonevSessionStore implements MonevSessionStore {
  private session: MonevSessionRecord;
  private lockOwner: string | null = null;
  private lockUntil = 0;

  constructor(initial?: Partial<MonevSessionRecord>) {
    this.session = { ...emptySession(), ...initial };
  }

  async getSession(): Promise<MonevSessionRecord> {
    return {
      ...this.session,
      cookieJar: { ...this.session.cookieJar },
      offDays: [...this.session.offDays],
    };
  }

  async saveSession(
    patch: Partial<MonevSessionRecord>,
  ): Promise<MonevSessionRecord> {
    this.session = {
      ...this.session,
      ...patch,
      cookieJar: patch.cookieJar
        ? { ...patch.cookieJar }
        : { ...this.session.cookieJar },
    };
    return this.getSession();
  }

  async acquireRefreshLock(
    owner: string,
    ttlSeconds = 15,
  ): Promise<boolean> {
    const now = Date.now();
    if (!this.lockOwner || this.lockUntil < now || this.lockOwner === owner) {
      this.lockOwner = owner;
      this.lockUntil = now + ttlSeconds * 1000;
      return true;
    }
    return false;
  }

  async releaseRefreshLock(owner: string): Promise<void> {
    if (this.lockOwner === owner) {
      this.lockOwner = null;
      this.lockUntil = 0;
    }
  }
}
