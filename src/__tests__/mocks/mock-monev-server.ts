import type { FetchLike } from "@/lib/monev/oauth-login";

export interface MockMonevServerOptions {
  todayDate?: string;
  initialHasAttendance?: boolean;
  isHoliday?: boolean;
  holidayName?: string;
  isScheduledOffDay?: boolean;
  blocksAttendanceBySurvey?: boolean;
  cloudflareChallengeOnSso?: boolean;
  validUsername?: string;
  validPassword?: string;
}

export class MockMonevServer {
  readonly buildId = "mocksha1234-production";
  readonly participantId = "11111111-1111-4111-8111-111111111111";
  readonly clientId = "79230891-cc02-43c8-964c-b525bce27857";

  todayDate: string;
  hasAttendance: boolean;
  isHoliday: boolean;
  holidayName?: string;
  isScheduledOffDay: boolean;
  blocksAttendanceBySurvey: boolean;
  cloudflareChallengeOnSso: boolean;
  validUsername: string;
  validPassword: string;

  activeAccessTokens = new Set<string>();
  activeRefreshTokens = new Set<string>();
  usedRefreshTokens = new Set<string>();
  oauthStates = new Map<string, string>(); // state -> code
  ssoSessions = new Map<string, { csrf: string; authenticated: boolean }>();

  refreshCallCount = 0;
  submitPresentCallCount = 0;
  submitLeaveCallCount = 0;
  reviseLogCallCount = 0;
  lastSubmittedPayload: Record<string, unknown> | null = null;
  dailyLogsData: Array<Record<string, unknown>> = [
    {
      id: 18795303,
      date: "2026-12-23",
      activity_log:
        "Hari ini saya melakukan pengujian pada pembaruan portal web dan merapikan tampilan jadwal dokter.",
      lesson_learned:
        "Saya belajar pentingnya mengecek ulang fungsi filter di berbagai ukuran layar.",
      obstacles:
        "Sempat perlu penyesuaian kecil pada tata letak mobile agar tombol tidak terpotong.",
      state: "APPROVED",
    },
  ];
  attendancesData: Array<Record<string, unknown>> = [
    {
      id: 19689634,
      date: "2026-12-23",
      status: "PRESENT",
      approval_status: "APPROVED",
    },
  ];
  private tokenSeq = 1;

  constructor(opts: MockMonevServerOptions = {}) {
    this.todayDate = opts.todayDate ?? "2026-12-28";
    this.hasAttendance = opts.initialHasAttendance ?? false;
    this.isHoliday = opts.isHoliday ?? false;
    this.holidayName = opts.holidayName;
    this.isScheduledOffDay = opts.isScheduledOffDay ?? false;
    this.blocksAttendanceBySurvey = opts.blocksAttendanceBySurvey ?? false;
    this.cloudflareChallengeOnSso = opts.cloudflareChallengeOnSso ?? false;
    this.validUsername = opts.validUsername ?? "resky@example.com";
    this.validPassword = opts.validPassword ?? "Rahasia123!";
  }

  /**
   * Membuat JWT tiruan tanpa klaim `exp` (persis quirk JWT Kemnaker: hanya `ttl`).
   */
  issueJwt(ttlSeconds: number): string {
    const header = Buffer.from(
      JSON.stringify({ typ: "JWT", alg: "RS512" }),
    ).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        client: this.clientId,
        user: this.participantId,
        ttl: ttlSeconds,
        sub: `tok-${this.tokenSeq++}`,
        aud: this.clientId,
        fingerprint: `fp-${this.tokenSeq}`,
      }),
    ).toString("base64url");
    return `${header}.${payload}.mocksignature`;
  }

  expireAllAccessTokens() {
    this.activeAccessTokens.clear();
  }

  private parseCookies(cookieHeader: string | null): Record<string, string> {
    const out: Record<string, string> = {};
    if (!cookieHeader) return out;
    for (const part of cookieHeader.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
    return out;
  }

  createFetch(): FetchLike {
    return async (input, init) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      const url = new URL(urlStr);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const cookies = this.parseCookies(headers.get("cookie"));

      // 1. version.json
      if (url.hostname === "monev.maganghub.kemnaker.go.id" && url.pathname === "/version.json") {
        return new Response(JSON.stringify({ build_id: this.buildId }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      // 2. SIAPkerja SSO endpoints (account.kemnaker.go.id)
      if (url.hostname === "account.kemnaker.go.id") {
        if (this.cloudflareChallengeOnSso) {
          return new Response("<html>Just a moment...</html>", {
            status: 403,
            headers: { "cf-mitigated": "challenge" },
          });
        }

        if (method === "GET" && url.pathname === "/auth") {
          const state = url.searchParams.get("state") ?? "";
          const sid = `sso-sess-${this.tokenSeq++}`;
          this.ssoSessions.set(sid, { csrf: "mock-laravel-csrf", authenticated: false });
          return new Response("", {
            status: 302,
            headers: {
              Location: `/auth/login?state=${encodeURIComponent(state)}`,
              "Set-Cookie": `kemnaker_ri_session=${sid}; Path=/; HttpOnly; Secure`,
            },
          });
        }

        if (method === "GET" && url.pathname === "/auth/login") {
          const sid = cookies.kemnaker_ri_session ?? `sso-sess-${this.tokenSeq++}`;
          const sess = this.ssoSessions.get(sid) ?? {
            csrf: "mock-laravel-csrf",
            authenticated: false,
          };
          this.ssoSessions.set(sid, sess);
          return new Response(
            `<html><head><meta name="csrf-token" content="${sess.csrf}"></head><body>Login</body></html>`,
            {
              status: 200,
              headers: { "Content-Type": "text/html" },
            },
          );
        }

        if (method === "POST" && url.pathname === "/auth/login") {
          const sid = cookies.kemnaker_ri_session;
          const sess = sid ? this.ssoSessions.get(sid) : null;
          if (!sess || headers.get("x-csrf-token") !== sess.csrf) {
            return new Response(JSON.stringify({ message: "CSRF mismatch" }), {
              status: 419,
            });
          }

          const body = JSON.parse(String(init?.body ?? "{}")) as {
            username?: string;
            password?: string;
          };
          if (
            body.username !== this.validUsername ||
            body.password !== this.validPassword
          ) {
            return new Response(
              JSON.stringify({ message: "Kredensial tidak valid" }),
              { status: 401 },
            );
          }

          sess.authenticated = true;
          const [state, code] = Array.from(this.oauthStates.entries()).at(-1) ?? [
            "mock-state",
            "mock-code",
          ];
          return new Response(
            JSON.stringify({
              redirect: `https://monev.maganghub.kemnaker.go.id/sso/callback?code=${code}&state=${state}`,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
      }

      // 3. monev-api.maganghub.kemnaker.go.id endpoints
      if (url.hostname === "monev-api.maganghub.kemnaker.go.id") {
        // GET /api/v1/auth/login
        if (method === "GET" && url.pathname === "/api/v1/auth/login") {
          const state = `state-${this.tokenSeq++}`;
          const code = `code-${this.tokenSeq++}`;
          this.oauthStates.set(state, code);
          const authUrl = `https://account.kemnaker.go.id/auth?client_id=${this.clientId}&redirect_uri=https%3A%2F%2Fmonev.maganghub.kemnaker.go.id%2Fsso%2Fcallback&response_type=code&scope=basic+email&state=${state}`;
          return new Response(authUrl, {
            status: 201,
            headers: {
              "Content-Type": "text/plain",
              "Set-Cookie": `monev_oauth_state=${state}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
            },
          });
        }

        // GET /api/v1/auth/login/callback
        if (method === "GET" && url.pathname === "/api/v1/auth/login/callback") {
          const code = url.searchParams.get("code");
          const state = url.searchParams.get("state");
          if (
            !state ||
            cookies.monev_oauth_state !== state ||
            this.oauthStates.get(state) !== code
          ) {
            return new Response(
              JSON.stringify({ status: "error", message: "Invalid OAuth state/code" }),
              { status: 400 },
            );
          }

          const accessToken = this.issueJwt(21600);
          const refreshToken = this.issueJwt(2592000);
          this.activeAccessTokens.add(accessToken);
          this.activeRefreshTokens.add(refreshToken);

          return new Response(JSON.stringify({ access_token: accessToken }), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Set-Cookie": `monev_refresh_token=${refreshToken}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
            },
          });
        }

        // POST /api/v1/auth/refresh (Single-Use Rolling Rotation!)
        if (method === "POST" && url.pathname === "/api/v1/auth/refresh") {
          this.refreshCallCount++;
          const rt = cookies.monev_refresh_token;
          if (!rt || this.usedRefreshTokens.has(rt) || !this.activeRefreshTokens.has(rt)) {
            return new Response(
              JSON.stringify({ status: "error", message: "Refresh token invalid or reused" }),
              { status: 401 },
            );
          }

          // Hanguskan token lama & terbitkan token baru
          this.activeRefreshTokens.delete(rt);
          this.usedRefreshTokens.add(rt);

          const newAccess = this.issueJwt(21600);
          const newRefresh = this.issueJwt(2592000);
          this.activeAccessTokens.add(newAccess);
          this.activeRefreshTokens.add(newRefresh);

          return new Response(
            JSON.stringify({ access_token: newAccess, user_id: "", name: "" }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Set-Cookie": `monev_refresh_token=${newRefresh}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
              },
            },
          );
        }

        // Protected endpoints: cek Bearer token
        const auth = headers.get("authorization") ?? "";
        const bearer = auth.replace(/^Bearer\s+/i, "").trim();
        if (!bearer || !this.activeAccessTokens.has(bearer)) {
          return new Response(
            JSON.stringify({ status: "error", message: "Unauthorized" }),
            {
              status: 401,
              headers: { "X-Authentication-Required": "true" },
            },
          );
        }

        if (method === "GET" && url.pathname === "/api/v1/users/me/home") {
          return new Response(
            JSON.stringify({
              data: {
                date: this.todayDate,
                active_internship: true,
                is_holiday: this.isHoliday,
                is_scheduled_off_day: this.isScheduledOffDay,
                has_attendance: this.hasAttendance,
                ...(this.isHoliday && this.holidayName
                  ? { holiday: { name: this.holidayName } }
                  : {}),
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (method === "GET" && url.pathname === "/api/v1/users/me") {
          return new Response(
            JSON.stringify({
              data: {
                id: this.participantId,
                name: "Resky Prabowo",
                email: "reskyprabowo89@gmail.com",
                job_role: "Software Engineer",
                off_days: ["SUNDAY"],
                internship_company: "RS AZRA BOGOR",
                internship_location_latitude: -6.579,
                internship_location_longitude: 106.807,
                internship_location_province_code: "32",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (method === "GET" && url.pathname === "/api/v1/surveys") {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: "survey-1",
                  type: "PARTICIPANT_END_OF_PROGRAM",
                  blocks_attendance: this.blocksAttendanceBySurvey,
                  state: "NOT_OPEN",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (method === "GET" && url.pathname === "/api/v1/daily-logs") {
          return new Response(
            JSON.stringify({ data: this.dailyLogsData }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (method === "GET" && url.pathname === "/api/v1/attendances") {
          return new Response(
            JSON.stringify({ data: this.attendancesData }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (method === "PUT" && /^\/api\/v1\/daily-logs\/\d+$/.test(url.pathname)) {
          this.reviseLogCallCount++;
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<
            string,
            unknown
          >;
          this.lastSubmittedPayload = body;
          return new Response(JSON.stringify({ data: body }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (
          method === "POST" &&
          url.pathname === "/api/v1/attendances/with-daily-log"
        ) {
          this.submitPresentCallCount++;
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<
            string,
            unknown
          >;
          this.lastSubmittedPayload = body;

          if (this.blocksAttendanceBySurvey) {
            return new Response(
              JSON.stringify({
                status: "error",
                code: 400,
                error_code: "SURVEY_REQUIRED",
                message: "Harap isi survei akhir program terlebih dahulu.",
              }),
              { status: 400 },
            );
          }

          for (const key of ["activity_log", "lesson_learned", "obstacles"]) {
            const val = String(body[key] ?? "");
            if (val.length < 100 || val.length > 5000) {
              return new Response(
                JSON.stringify({
                  status: "error",
                  code: 400,
                  error_code: "VALIDATION_ERROR",
                  message: `${key} harus antara 100-5000 karakter.`,
                }),
                { status: 400 },
              );
            }
          }

          this.hasAttendance = true;
          return new Response(
            JSON.stringify({
              data: { id: 99887766, date: body.date, status: "PRESENT" },
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }

        if (method === "POST" && url.pathname === "/api/v1/attendances") {
          this.submitLeaveCallCount++;
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<
            string,
            unknown
          >;
          this.lastSubmittedPayload = body;
          const reason = String(body.leave_reason ?? "");
          if (reason.length < 100 || !body.participant_id) {
            return new Response(
              JSON.stringify({
                status: "error",
                code: 400,
                error_code: "VALIDATION_ERROR",
                message: "leave_reason minimal 100 karakter dan participant_id wajib.",
              }),
              { status: 400 },
            );
          }

          this.hasAttendance = true;
          return new Response(
            JSON.stringify({
              data: { id: 99887767, date: body.date, status: "ON_LEAVE" },
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
      }

      return new Response("Not Found", { status: 404 });
    };
  }
}
