import {
  applySetCookieHeaders,
  serializeCookieJar,
} from "@/domain/cookie-jar";

export type FetchLike = typeof fetch;

export interface MonevOAuthConfig {
  apiBaseUrl: string;
  appOrigin: string;
  ssoOrigin: string;
  frontendBuildId?: string | null;
}

export type OAuthLoginResult =
  | {
      status: "SUCCESS";
      accessToken: string;
      refreshToken: string | null;
      cookieJar: Record<string, string>;
      frontendBuildId: string | null;
    }
  | {
      status: "NEEDS_BROWSER_CALLBACK";
      authorizeUrl: string;
      oauthStateCookie: string | null;
      cookieJar: Record<string, string>;
      reason: string;
    }
  | {
      status: "FAILED";
      reason: string;
    };

function extractCsrfTokenFromHtml(html: string): string | null {
  const metaMatch = html.match(
    /<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i,
  );
  if (metaMatch?.[1]) return metaMatch[1].trim();

  const inputMatch = html.match(
    /<input[^>]+name=["']_token["'][^>]+value=["']([^"']+)["']/i,
  );
  return inputMatch?.[1]?.trim() ?? null;
}

function isCloudflareChallenge(res: Response, bodyText: string): boolean {
  if (res.headers.get("cf-mitigated") === "challenge") return true;
  if (res.status === 403 && /cloudflare|cf-challenge|just a moment/i.test(bodyText)) {
    return true;
  }
  return false;
}

export async function fetchFrontendBuildId(
  appOrigin: string,
  fetchImpl: FetchLike = fetch,
): Promise<string | null> {
  try {
    const res = await fetchImpl(`${appOrigin}/version.json?t=${Date.now()}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { build_id?: string };
    return data.build_id?.trim() ?? null;
  } catch {
    return null;
  }
}

export async function initiateMonevSsoUrl(
  config: MonevOAuthConfig,
  fetchImpl: FetchLike = fetch,
): Promise<{
  authorizeUrl: string;
  cookieJar: Record<string, string>;
  oauthStateCookie: string | null;
  frontendBuildId: string | null;
}> {
  const buildId =
    config.frontendBuildId ||
    (await fetchFrontendBuildId(config.appOrigin, fetchImpl));

  const res = await fetchImpl(`${config.apiBaseUrl}/auth/login`, {
    method: "GET",
    headers: {
      Origin: config.appOrigin,
      Accept: "application/json, text/plain, */*",
      ...(buildId ? { "X-Frontend-Build-ID": buildId } : {}),
    },
  });

  if (!res.ok) {
    throw new Error(`Gagal memulai OAuth login Monev (HTTP ${res.status}).`);
  }

  const cookieJar = applySetCookieHeaders({}, res.headers);
  const rawBody = (await res.text()).trim();
  let authorizeUrl = rawBody;

  if (rawBody.startsWith("{")) {
    const parsed = JSON.parse(rawBody) as {
      redirectUrl?: string;
      redirect_uri?: string;
      url?: string;
    };
    authorizeUrl =
      parsed.redirectUrl ?? parsed.redirect_uri ?? parsed.url ?? "";
  }

  if (!authorizeUrl.startsWith("http")) {
    throw new Error("URL otorisasi SIAPkerja tidak ditemukan dari /auth/login.");
  }

  return {
    authorizeUrl,
    cookieJar,
    oauthStateCookie: cookieJar.monev_oauth_state ?? null,
    frontendBuildId: buildId,
  };
}

export async function exchangeMonevSsoCallback(params: {
  code: string;
  state: string;
  cookieJar: Record<string, string>;
  config: MonevOAuthConfig;
  fetchImpl?: FetchLike;
}): Promise<{
  accessToken: string;
  refreshToken: string | null;
  cookieJar: Record<string, string>;
}> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const callbackUrl = new URL(`${params.config.apiBaseUrl}/auth/login/callback`);
  callbackUrl.searchParams.set("code", params.code);
  callbackUrl.searchParams.set("state", params.state);

  const cookieHeader = serializeCookieJar(params.cookieJar);
  const res = await fetchImpl(callbackUrl.toString(), {
    method: "GET",
    headers: {
      Origin: params.config.appOrigin,
      Accept: "application/json",
      ...(params.config.frontendBuildId
        ? { "X-Frontend-Build-ID": params.config.frontendBuildId }
        : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Gagal menukar kode OAuth callback (HTTP ${res.status}): ${errText.slice(0, 160)}`,
    );
  }

  const nextJar = applySetCookieHeaders(params.cookieJar, res.headers);
  const json = (await res.json()) as {
    access_token?: string;
    data?: { access_token?: string };
  };
  const accessToken = json.access_token ?? json.data?.access_token;

  if (!accessToken) {
    throw new Error("Respons /auth/login/callback tidak menyertakan access_token.");
  }

  return {
    accessToken,
    refreshToken: nextJar.monev_refresh_token ?? null,
    cookieJar: nextJar,
  };
}

/**
 * Menjalankan login OAuth2 SIAPkerja secara otomatis dari server.
 * Jika terhalang Cloudflare JS Challenge pada IP server, mengembalikan
 * NEEDS_BROWSER_CALLBACK agar user bisa menyelesaikan via browser resmi.
 */
export async function performAutomatedMonevLogin(params: {
  username: string;
  password: string;
  config: MonevOAuthConfig;
  fetchImpl?: FetchLike;
}): Promise<OAuthLoginResult> {
  const fetchImpl = params.fetchImpl ?? fetch;

  const { authorizeUrl, cookieJar: monevJar, oauthStateCookie, frontendBuildId } =
    await initiateMonevSsoUrl(params.config, fetchImpl);

  let ssoJar: Record<string, string> = {};

  // Step 1: Hit /auth?... pada account.kemnaker.go.id untuk menginisiasi sesi OAuth Laravel
  const authRes = await fetchImpl(authorizeUrl, {
    method: "GET",
    redirect: "manual",
    headers: {
      Accept: "text/html,application/xhtml+xml",
    },
  });
  ssoJar = applySetCookieHeaders(ssoJar, authRes.headers);

  let loginPageUrl = `${params.config.ssoOrigin}/auth/login`;
  const location1 = authRes.headers.get("location");
  if (authRes.status >= 300 && authRes.status < 400 && location1) {
    loginPageUrl = new URL(location1, params.config.ssoOrigin).toString();
  } else {
    const body1 = await authRes.text().catch(() => "");
    if (isCloudflareChallenge(authRes, body1)) {
      return {
        status: "NEEDS_BROWSER_CALLBACK",
        authorizeUrl,
        oauthStateCookie,
        cookieJar: monevJar,
        reason:
          "Cloudflare pada account.kemnaker.go.id meminta verifikasi browser.",
      };
    }
  }

  // Step 2: Ambil halaman /auth/login untuk membaca <meta name="csrf-token">
  const loginPageRes = await fetchImpl(loginPageUrl, {
    method: "GET",
    redirect: "manual",
    headers: {
      Accept: "text/html,application/xhtml+xml",
      Cookie: serializeCookieJar(ssoJar),
    },
  });
  ssoJar = applySetCookieHeaders(ssoJar, loginPageRes.headers);
  const loginHtml = await loginPageRes.text();

  if (isCloudflareChallenge(loginPageRes, loginHtml)) {
    return {
      status: "NEEDS_BROWSER_CALLBACK",
      authorizeUrl,
      oauthStateCookie,
      cookieJar: monevJar,
      reason: "Cloudflare JS detection aktif di halaman login SIAPkerja.",
    };
  }

  const csrfToken = extractCsrfTokenFromHtml(loginHtml);
  if (!csrfToken) {
    return {
      status: "NEEDS_BROWSER_CALLBACK",
      authorizeUrl,
      oauthStateCookie,
      cookieJar: monevJar,
      reason: "CSRF token halaman login SIAPkerja tidak terbaca.",
    };
  }

  // Step 3: Submit kredensial ke POST /auth/login
  const postLoginRes = await fetchImpl(`${params.config.ssoOrigin}/auth/login`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/plain, */*",
      Origin: params.config.ssoOrigin,
      Referer: loginPageUrl,
      "X-CSRF-TOKEN": csrfToken,
      "X-Requested-With": "XMLHttpRequest",
      Cookie: serializeCookieJar(ssoJar),
    },
    body: JSON.stringify({
      username: params.username,
      password: params.password,
      remember: true,
    }),
  });
  ssoJar = applySetCookieHeaders(ssoJar, postLoginRes.headers);

  let nextRedirectUrl = postLoginRes.headers.get("location");
  const postBody = await postLoginRes.text().catch(() => "");

  if (isCloudflareChallenge(postLoginRes, postBody)) {
    return {
      status: "NEEDS_BROWSER_CALLBACK",
      authorizeUrl,
      oauthStateCookie,
      cookieJar: monevJar,
      reason: "Cloudflare meminta verifikasi tambahan saat login.",
    };
  }

  if (postLoginRes.status === 401 || postLoginRes.status === 422) {
    return {
      status: "FAILED",
      reason: "Email/No. HP atau password SIAPkerja tidak cocok.",
    };
  }

  if (!nextRedirectUrl && postBody.startsWith("{")) {
    const json = JSON.parse(postBody) as {
      redirect?: string;
      redirect_url?: string;
      url?: string;
    };
    nextRedirectUrl = json.redirect ?? json.redirect_url ?? json.url ?? null;
  }

  if (!nextRedirectUrl) {
    nextRedirectUrl = authorizeUrl;
  }

  // Step 4: Ikuti redirect OAuth hingga mendapat ?code=...&state=...
  let currentUrl = new URL(nextRedirectUrl, params.config.ssoOrigin).toString();
  let code: string | null = null;
  let state: string | null = null;

  for (let hop = 0; hop < 5; hop++) {
    const parsedCurrent = new URL(currentUrl);
    if (
      parsedCurrent.searchParams.get("code") &&
      parsedCurrent.searchParams.get("state")
    ) {
      code = parsedCurrent.searchParams.get("code");
      state = parsedCurrent.searchParams.get("state");
      break;
    }

    const hopRes = await fetchImpl(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        Cookie: serializeCookieJar(ssoJar),
      },
    });
    ssoJar = applySetCookieHeaders(ssoJar, hopRes.headers);

    const hopLocation = hopRes.headers.get("location");
    if (!hopLocation) break;
    currentUrl = new URL(hopLocation, currentUrl).toString();
  }

  if (!code || !state) {
    return {
      status: "NEEDS_BROWSER_CALLBACK",
      authorizeUrl,
      oauthStateCookie,
      cookieJar: monevJar,
      reason:
        "Tidak mendapatkan OAuth authorization code otomatis; silakan selesaikan lewat tombol browser.",
    };
  }

  // Step 5: Tukar code & state dengan access_token + monev_refresh_token di monev-api
  const exchanged = await exchangeMonevSsoCallback({
    code,
    state,
    cookieJar: monevJar,
    config: { ...params.config, frontendBuildId },
    fetchImpl,
  });

  return {
    status: "SUCCESS",
    accessToken: exchanged.accessToken,
    refreshToken: exchanged.refreshToken,
    cookieJar: exchanged.cookieJar,
    frontendBuildId,
  };
}
