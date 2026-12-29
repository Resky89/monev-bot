import { randomUUID } from "node:crypto";
import {
  applySetCookieHeaders,
  serializeCookieJar,
} from "@/domain/cookie-jar";
import { validateLeaveDraft, validatePresentLogbookDraft } from "@/domain/logbook-rules";
import type {
  MonevAttendanceRecord,
  MonevDailyLogRecord,
  MonevHomeStatus,
  MonevParticipantProfile,
  MonevSessionRecord,
  MonevSurveyItem,
} from "@/domain/types";
import {
  type FetchLike,
  fetchFrontendBuildId,
  performAutomatedMonevLogin,
} from "./oauth-login";
import {
  type MonevSessionStore,
  SupabaseMonevSessionStore,
} from "./session-repo";

export class MonevAuthExpiredError extends Error {
  constructor(message = "Sesi login MagangHub sudah kedaluwarsa. Jalankan /login.") {
    super(message);
    this.name = "MonevAuthExpiredError";
  }
}

export class MonevApiError extends Error {
  status: number;
  errorCode?: string;

  constructor(message: string, status: number, errorCode?: string) {
    super(message);
    this.name = "MonevApiError";
    this.status = status;
    this.errorCode = errorCode;
  }
}

export interface MonevClientConfig {
  apiBaseUrl: string;
  appOrigin: string;
  ssoOrigin: string;
  dryRun: boolean;
}

export function getDefaultMonevConfig(): MonevClientConfig {
  return {
    apiBaseUrl:
      process.env.MONEV_API_BASE_URL?.trim() ||
      "https://monev-api.maganghub.kemnaker.go.id/api/v1",
    appOrigin:
      process.env.MONEV_APP_ORIGIN?.trim() ||
      "https://monev.maganghub.kemnaker.go.id",
    ssoOrigin: "https://account.kemnaker.go.id",
    dryRun: process.env.MONEV_DRY_RUN !== "false",
  };
}

export class MonevClient {
  private readonly store: MonevSessionStore;
  private readonly config: MonevClientConfig;
  private readonly fetchImpl: FetchLike;
  private inProcessRefreshPromise: Promise<MonevSessionRecord> | null = null;

  constructor(options?: {
    store?: MonevSessionStore;
    config?: Partial<MonevClientConfig>;
    fetchImpl?: FetchLike;
  }) {
    this.store = options?.store ?? new SupabaseMonevSessionStore();
    this.config = { ...getDefaultMonevConfig(), ...options?.config };
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  get isDryRun(): boolean {
    return this.config.dryRun;
  }

  private async ensureBuildId(session: MonevSessionRecord): Promise<string | null> {
    if (session.frontendBuildId) return session.frontendBuildId;
    const fetched = await fetchFrontendBuildId(this.config.appOrigin, this.fetchImpl);
    if (fetched) {
      await this.store.saveSession({ frontendBuildId: fetched });
    }
    return fetched;
  }

  /**
   * Memanggil POST /api/v1/auth/refresh dengan atomic lock dan menyimpan
   * rolling Set-Cookie: monev_refresh_token baru (30 hari).
   */
  async refreshSession(): Promise<MonevSessionRecord> {
    if (this.inProcessRefreshPromise) {
      return this.inProcessRefreshPromise;
    }

    this.inProcessRefreshPromise = this.executeRefreshWithLock().finally(() => {
      this.inProcessRefreshPromise = null;
    });

    return this.inProcessRefreshPromise;
  }

  private async executeRefreshWithLock(): Promise<MonevSessionRecord> {
    const lockOwner = randomUUID();
    const acquired = await this.store.acquireRefreshLock(lockOwner, 15);

    if (!acquired) {
      // Tunggu sebentar jika instance lain sedang me-refresh token yang sama
      await new Promise((res) => setTimeout(res, 600));
      const latest = await this.store.getSession();
      if (latest.accessToken && latest.sessionStatus === "ACTIVE") {
        return latest;
      }
    }

    try {
      const session = await this.store.getSession();
      const cookieJar: Record<string, string> = { ...session.cookieJar };
      if (session.refreshToken && !cookieJar.monev_refresh_token) {
        cookieJar.monev_refresh_token = session.refreshToken;
      }

      if (!cookieJar.monev_refresh_token) {
        return await this.tryAutoReloginOrThrow(session);
      }

      const buildId = await this.ensureBuildId(session);
      const res = await this.fetchImpl(`${this.config.apiBaseUrl}/auth/refresh`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: {
          Origin: this.config.appOrigin,
          Accept: "application/json",
          Cookie: serializeCookieJar(cookieJar),
          ...(buildId ? { "X-Frontend-Build-ID": buildId } : {}),
        },
      });

      if (res.status === 401 || res.status === 403) {
        return await this.tryAutoReloginOrThrow(session);
      }

      if (!res.ok) {
        throw new MonevApiError(
          `Gagal refresh sesi Monev (HTTP ${res.status}).`,
          res.status,
        );
      }

      const nextJar = applySetCookieHeaders(cookieJar, res.headers);
      const body = (await res.json()) as { access_token?: string };
      if (!body.access_token) {
        throw new MonevAuthExpiredError(
          "Respons /auth/refresh tidak berisi access_token.",
        );
      }

      const nextRefreshToken =
        nextJar.monev_refresh_token ?? session.refreshToken;
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

      return await this.store.saveSession({
        accessToken: body.access_token,
        refreshToken: nextRefreshToken,
        cookieJar: nextJar,
        accessTokenUpdatedAt: new Date().toISOString(),
        refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
        sessionStatus: "ACTIVE",
      });
    } finally {
      if (acquired) {
        await this.store.releaseRefreshLock(lockOwner);
      }
    }
  }

  private async tryAutoReloginOrThrow(
    session: MonevSessionRecord,
  ): Promise<MonevSessionRecord> {
    const username =
      session.credentials?.username ||
      process.env.MONEV_EMAIL?.trim() ||
      process.env.MONEV_USERNAME?.trim();
    const password =
      session.credentials?.password || process.env.MONEV_PASSWORD?.trim();

    if (username && password) {
      const loginResult = await performAutomatedMonevLogin({
        username,
        password,
        config: {
          apiBaseUrl: this.config.apiBaseUrl,
          appOrigin: this.config.appOrigin,
          ssoOrigin: this.config.ssoOrigin,
          frontendBuildId: session.frontendBuildId,
        },
        fetchImpl: this.fetchImpl,
      });

      if (loginResult.status === "SUCCESS") {
        const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
        return await this.store.saveSession({
          accessToken: loginResult.accessToken,
          refreshToken: loginResult.refreshToken,
          cookieJar: loginResult.cookieJar,
          frontendBuildId: loginResult.frontendBuildId,
          accessTokenUpdatedAt: new Date().toISOString(),
          refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
          sessionStatus: "ACTIVE",
        });
      }
    }

    await this.store.saveSession({ sessionStatus: "EXPIRED" });
    throw new MonevAuthExpiredError();
  }

  async request<T>(
    path: string,
    options?: {
      method?: "GET" | "POST" | "PUT";
      query?: Record<string, string | number | undefined>;
      body?: unknown;
      retried?: boolean;
    },
  ): Promise<T> {
    let session = await this.store.getSession();

    if (!session.accessToken) {
      session = await this.refreshSession();
    }

    const url = new URL(`${this.config.apiBaseUrl}${path}`);
    if (options?.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }

    const buildId = await this.ensureBuildId(session);
    const cookieHeader = serializeCookieJar(session.cookieJar);
    const hasBody = options?.body !== undefined;

    const res = await this.fetchImpl(url.toString(), {
      method: options?.method ?? "GET",
      signal: AbortSignal.timeout(20_000),
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        Origin: this.config.appOrigin,
        Accept: hasBody ? "application/json" : "*/*",
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
        ...(buildId ? { "X-Frontend-Build-ID": buildId } : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
    });

    const authRequired =
      res.status === 401 &&
      (res.headers.get("x-authentication-required") === "true" ||
        !options?.retried);

    if (authRequired && !options?.retried) {
      await this.refreshSession();
      return this.request<T>(path, { ...options, retried: true });
    }

    if (!res.ok) {
      let errMsg = `Monev API error HTTP ${res.status}`;
      let errCode: string | undefined;
      try {
        const errJson = (await res.json()) as {
          message?: string;
          error_code?: string;
        };
        if (errJson.message) errMsg = errJson.message;
        if (errJson.error_code) errCode = errJson.error_code;
      } catch {
        // ignore JSON parse error
      }
      throw new MonevApiError(errMsg, res.status, errCode);
    }

    return (await res.json()) as T;
  }

  async getTodayHomeStatus(): Promise<MonevHomeStatus> {
    const res = await this.request<{ data: MonevHomeStatus }>("/users/me/home");
    return res.data;
  }

  async getParticipantProfile(): Promise<MonevParticipantProfile> {
    const res = await this.request<{ data: MonevParticipantProfile }>("/users/me");
    await this.store.saveSession({
      participantId: res.data.id,
      participantName: res.data.name,
      companyName: res.data.internship_company ?? null,
      offDays: res.data.off_days ?? ["SUNDAY"],
      defaultLatitude: res.data.internship_location_latitude ?? null,
      defaultLongitude: res.data.internship_location_longitude ?? null,
    });
    return res.data;
  }

  async getBlockingSurveys(): Promise<MonevSurveyItem[]> {
    const res = await this.request<{ data: MonevSurveyItem[] }>("/surveys");
    return (res.data ?? []).filter(
      (s) =>
        s.type === "PARTICIPANT_END_OF_PROGRAM" && s.blocks_attendance === true,
    );
  }

  async getRecentDailyLogs(
    participantId: string,
    monthStartDate: string,
  ): Promise<MonevDailyLogRecord[]> {
    const res = await this.request<{ data: MonevDailyLogRecord[] }>(
      "/daily-logs",
      {
        query: {
          participant_id: participantId,
          date: monthStartDate,
          limit: 100,
        },
      },
    );
    return res.data ?? [];
  }

  async getMonthlyAttendances(
    participantId: string,
    startDate: string,
    endDate: string,
  ): Promise<MonevAttendanceRecord[]> {
    const res = await this.request<{ data: MonevAttendanceRecord[] }>(
      "/attendances",
      {
        query: {
          participant_id: participantId,
          start_date: startDate,
          end_date: endDate,
          limit: 100,
        },
      },
    );
    return res.data ?? [];
  }

  async reviseDailyLog(payload: {
    dailyLogId: number;
    date: string;
    activity_log: string;
    lesson_learned: string;
    obstacles: string;
  }): Promise<{
    dryRun: boolean;
    dailyLogId: number;
    payloadSent: Record<string, unknown>;
  }> {
    const validation = validatePresentLogbookDraft({
      activity_log: payload.activity_log,
      lesson_learned: payload.lesson_learned,
      obstacles: payload.obstacles,
    });
    if (!validation.valid) {
      throw new MonevApiError(
        validation.errors.join(" "),
        400,
        "VALIDATION_ERROR",
      );
    }

    const body: Record<string, unknown> = {
      id: payload.dailyLogId,
      date: payload.date,
      activity_log: payload.activity_log,
      lesson_learned: payload.lesson_learned,
      obstacles: payload.obstacles,
      state: "REVISION_SUBMITTED",
    };

    if (this.config.dryRun) {
      return {
        dryRun: true,
        dailyLogId: payload.dailyLogId,
        payloadSent: body,
      };
    }

    await this.request(`/daily-logs/${payload.dailyLogId}`, {
      method: "PUT",
      body,
    });

    return {
      dryRun: false,
      dailyLogId: payload.dailyLogId,
      payloadSent: body,
    };
  }

  async submitPresentWithDailyLog(payload: {
    date: string;
    activity_log: string;
    lesson_learned: string;
    obstacles: string;
    latitude?: number | null;
    longitude?: number | null;
  }): Promise<{
    dryRun: boolean;
    attendanceId: number | null;
    payloadSent: Record<string, unknown>;
  }> {
    const validation = validatePresentLogbookDraft({
      activity_log: payload.activity_log,
      lesson_learned: payload.lesson_learned,
      obstacles: payload.obstacles,
    });
    if (!validation.valid) {
      throw new MonevApiError(validation.errors.join(" "), 400, "VALIDATION_ERROR");
    }

    const body: Record<string, unknown> = {
      date: payload.date,
      status: "PRESENT",
      activity_log: payload.activity_log,
      lesson_learned: payload.lesson_learned,
      obstacles: payload.obstacles,
      ...(typeof payload.latitude === "number" &&
      typeof payload.longitude === "number"
        ? { latitude: payload.latitude, longitude: payload.longitude }
        : {}),
    };

    if (this.config.dryRun) {
      return {
        dryRun: true,
        attendanceId: null,
        payloadSent: body,
      };
    }

    const res = await this.request<{ data?: { id?: number } }>(
      "/attendances/with-daily-log",
      {
        method: "POST",
        body,
      },
    );

    return {
      dryRun: false,
      attendanceId: res.data?.id ?? null,
      payloadSent: body,
    };
  }

  async submitLeaveAttendance(payload: {
    date: string;
    leave_reason: string;
    participant_id: string;
  }): Promise<{
    dryRun: boolean;
    attendanceId: number | null;
    payloadSent: Record<string, unknown>;
  }> {
    const validation = validateLeaveDraft({ leave_reason: payload.leave_reason });
    if (!validation.valid) {
      throw new MonevApiError(
        validation.error ?? "Alasan tidak valid.",
        400,
        "VALIDATION_ERROR",
      );
    }

    const body: Record<string, unknown> = {
      status: "ON_LEAVE",
      leave_reason: payload.leave_reason,
      date: payload.date,
      participant_id: payload.participant_id,
    };

    if (this.config.dryRun) {
      return {
        dryRun: true,
        attendanceId: null,
        payloadSent: body,
      };
    }

    const res = await this.request<{ data?: { id?: number } }>("/attendances", {
      method: "POST",
      body,
    });

    return {
      dryRun: false,
      attendanceId: res.data?.id ?? null,
      payloadSent: body,
    };
  }
}
