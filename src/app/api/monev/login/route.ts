import { connection, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { parseSessionOrCurlInput } from "@/domain/curl-session-parser";
import { verifyApiBearer } from "@/lib/auth/api-guard";
import { getDefaultMonevConfig, MonevClient } from "@/lib/monev/client";
import {
  exchangeMonevSsoCallback,
  performAutomatedMonevLogin,
} from "@/lib/monev/oauth-login";
import { SupabaseMonevSessionStore } from "@/lib/monev/session-repo";

const loginRequestSchema = z.object({
  username: z.string().min(1).optional(),
  password: z.string().min(1).optional(),
  rawCurlOrCallbackUrl: z.string().min(1).optional(),
});

export async function POST(request: NextRequest) {
  await connection();

  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const body = await request.json().catch(() => null);
  const parsed = loginRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payload login tidak valid." },
      { status: 400 },
    );
  }

  const store = new SupabaseMonevSessionStore();
  const config = getDefaultMonevConfig();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

  if (parsed.data.rawCurlOrCallbackUrl) {
    const extracted = parseSessionOrCurlInput(parsed.data.rawCurlOrCallbackUrl);

    if (extracted.oauthCallbackParams) {
      const session = await store.getSession();
      const cookieJar = { ...session.cookieJar };
      if (session.oauthStateCookie && !cookieJar.monev_oauth_state) {
        cookieJar.monev_oauth_state = session.oauthStateCookie;
      }

      const exchanged = await exchangeMonevSsoCallback({
        code: extracted.oauthCallbackParams.code,
        state: extracted.oauthCallbackParams.state,
        cookieJar,
        config,
      });

      await store.saveSession({
        accessToken: exchanged.accessToken,
        refreshToken: exchanged.refreshToken,
        cookieJar: exchanged.cookieJar,
        accessTokenUpdatedAt: new Date().toISOString(),
        refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
        sessionStatus: "ACTIVE",
      });

      const client = new MonevClient({ store });
      const profile = await client.getParticipantProfile().catch(() => null);
      return NextResponse.json({
        ok: true,
        status: "ACTIVE",
        participant: profile ? { id: profile.id, name: profile.name } : null,
      });
    }

    if (extracted.accessToken && extracted.refreshToken) {
      await store.saveSession({
        accessToken: extracted.accessToken,
        refreshToken: extracted.refreshToken,
        cookieJar: extracted.cookieJar,
        frontendBuildId: extracted.frontendBuildId,
        accessTokenUpdatedAt: new Date().toISOString(),
        refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
        sessionStatus: "ACTIVE",
      });

      const client = new MonevClient({ store });
      const profile = await client.getParticipantProfile().catch(() => null);
      return NextResponse.json({
        ok: true,
        status: "ACTIVE",
        participant: profile ? { id: profile.id, name: profile.name } : null,
      });
    }

    return NextResponse.json(
      { error: "URL callback atau cURL tidak mengandung token yang valid." },
      { status: 400 },
    );
  }

  const username =
    parsed.data.username ??
    process.env.MONEV_EMAIL?.trim() ??
    process.env.MONEV_USERNAME?.trim();
  const password = parsed.data.password ?? process.env.MONEV_PASSWORD?.trim();
  if (!username || !password) {
    return NextResponse.json(
      { error: "Username/password atau rawCurlOrCallbackUrl wajib diisi." },
      { status: 400 },
    );
  }

  const result = await performAutomatedMonevLogin({
    username,
    password,
    config,
  });

  if (result.status === "SUCCESS") {
    await store.saveSession({
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      cookieJar: result.cookieJar,
      frontendBuildId: result.frontendBuildId,
      credentials: { username, password },
      accessTokenUpdatedAt: new Date().toISOString(),
      refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
      sessionStatus: "ACTIVE",
    });

    const client = new MonevClient({ store });
    const profile = await client.getParticipantProfile().catch(() => null);
    return NextResponse.json({
      ok: true,
      status: "ACTIVE",
      participant: profile ? { id: profile.id, name: profile.name } : null,
    });
  }

  if (result.status === "NEEDS_BROWSER_CALLBACK") {
    await store.saveSession({
      oauthStateCookie: result.oauthStateCookie,
      cookieJar: result.cookieJar,
    });
    return NextResponse.json(
      {
        ok: false,
        status: "NEEDS_BROWSER_CALLBACK",
        authorizeUrl: result.authorizeUrl,
        reason: result.reason,
      },
      { status: 202 },
    );
  }

  return NextResponse.json(
    { ok: false, status: "FAILED", reason: result.reason },
    { status: 401 },
  );
}
