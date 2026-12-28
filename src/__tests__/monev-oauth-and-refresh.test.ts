import { describe, expect, it } from "vitest";
import { MonevClient } from "@/lib/monev/client";
import { performAutomatedMonevLogin } from "@/lib/monev/oauth-login";
import { InMemoryMonevSessionStore } from "@/lib/monev/session-repo";
import { MockMonevServer } from "./mocks/mock-monev-server";

describe("Monev OAuth2 Auto-Login & Single-Use Rolling Refresh Token", () => {
  it("berhasil login OAuth2 otomatis ke SIAPkerja dan mendapat access_token + refresh_token", async () => {
    const server = new MockMonevServer();
    const res = await performAutomatedMonevLogin({
      username: server.validUsername,
      password: server.validPassword,
      config: {
        apiBaseUrl: "https://monev-api.maganghub.kemnaker.go.id/api/v1",
        appOrigin: "https://monev.maganghub.kemnaker.go.id",
        ssoOrigin: "https://account.kemnaker.go.id",
      },
      fetchImpl: server.createFetch(),
    });

    expect(res.status).toBe("SUCCESS");
    if (res.status === "SUCCESS") {
      expect(res.accessToken).toContain(".mocksignature");
      expect(res.refreshToken).toContain(".mocksignature");
      expect(res.frontendBuildId).toBe(server.buildId);
    }
  });

  it("otomatis fallback ke NEEDS_BROWSER_CALLBACK jika Cloudflare JS challenge aktif", async () => {
    const server = new MockMonevServer({ cloudflareChallengeOnSso: true });
    const res = await performAutomatedMonevLogin({
      username: server.validUsername,
      password: server.validPassword,
      config: {
        apiBaseUrl: "https://monev-api.maganghub.kemnaker.go.id/api/v1",
        appOrigin: "https://monev.maganghub.kemnaker.go.id",
        ssoOrigin: "https://account.kemnaker.go.id",
      },
      fetchImpl: server.createFetch(),
    });

    expect(res.status).toBe("NEEDS_BROWSER_CALLBACK");
    if (res.status === "NEEDS_BROWSER_CALLBACK") {
      expect(res.authorizeUrl).toContain("https://account.kemnaker.go.id/auth");
      expect(res.oauthStateCookie).toBeTruthy();
    }
  });

  it("auto-refresh saat 401 + X-Authentication-Required: true dan memperbarui rolling monev_refresh_token berulang kali", async () => {
    const server = new MockMonevServer();
    const fetchImpl = server.createFetch();
    const store = new InMemoryMonevSessionStore();

    const login = await performAutomatedMonevLogin({
      username: server.validUsername,
      password: server.validPassword,
      config: {
        apiBaseUrl: "https://monev-api.maganghub.kemnaker.go.id/api/v1",
        appOrigin: "https://monev.maganghub.kemnaker.go.id",
        ssoOrigin: "https://account.kemnaker.go.id",
      },
      fetchImpl,
    });
    expect(login.status).toBe("SUCCESS");
    if (login.status !== "SUCCESS") return;

    await store.saveSession({
      accessToken: login.accessToken,
      refreshToken: login.refreshToken,
      cookieJar: login.cookieJar,
      frontendBuildId: login.frontendBuildId,
      sessionStatus: "ACTIVE",
    });

    const client = new MonevClient({
      store,
      fetchImpl,
      config: { dryRun: true },
    });

    // Siklus 1..3: paksa access_token kedaluwarsa, pastikan refresh sukses & token tidak bentrok
    for (let i = 0; i < 3; i++) {
      server.expireAllAccessTokens();
      const home = await client.getTodayHomeStatus();
      expect(home.date).toBe(server.todayDate);
      expect(home.has_attendance).toBe(false);
    }

    expect(server.refreshCallCount).toBe(3);
  });

  it("menjalankan atomic refresh lock: 2 request paralel hanya memicu 1x POST /auth/refresh", async () => {
    const server = new MockMonevServer();
    const fetchImpl = server.createFetch();
    const store = new InMemoryMonevSessionStore();

    const login = await performAutomatedMonevLogin({
      username: server.validUsername,
      password: server.validPassword,
      config: {
        apiBaseUrl: "https://monev-api.maganghub.kemnaker.go.id/api/v1",
        appOrigin: "https://monev.maganghub.kemnaker.go.id",
        ssoOrigin: "https://account.kemnaker.go.id",
      },
      fetchImpl,
    });
    if (login.status !== "SUCCESS") throw new Error("Login failed");

    await store.saveSession({
      accessToken: login.accessToken,
      refreshToken: login.refreshToken,
      cookieJar: login.cookieJar,
      sessionStatus: "ACTIVE",
    });

    const client = new MonevClient({ store, fetchImpl, config: { dryRun: true } });
    server.expireAllAccessTokens();

    const [home, profile] = await Promise.all([
      client.getTodayHomeStatus(),
      client.getParticipantProfile(),
    ]);

    expect(home.date).toBe(server.todayDate);
    expect(profile.name).toBe("Resky Prabowo");
    expect(server.refreshCallCount).toBe(1);
  });
});
