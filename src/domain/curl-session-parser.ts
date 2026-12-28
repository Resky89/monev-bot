import { parseCookieHeaderString } from "./cookie-jar";

export interface ParsedSessionInput {
  accessToken: string | null;
  refreshToken: string | null;
  cookieJar: Record<string, string>;
  frontendBuildId: string | null;
  oauthCallbackParams: { code: string; state: string } | null;
}

function unescapeCmdCarets(input: string): string {
  // Chrome "Copy as cURL (cmd)" menggunakan ^" dan ^^ sebagai escape
  return input.replace(/\^"/g, '"').replace(/\^\^/g, "^").replace(/\^\r?\n/g, " ");
}

function extractHeaderValue(text: string, headerName: string): string | null {
  const regex = new RegExp(
    `(?:-H|--header)\\s+["']${headerName}\\s*:\\s*([^"']+)["']`,
    "i",
  );
  const match = text.match(regex);
  return match?.[1]?.trim() ?? null;
}

export function parseOAuthCallbackUrl(input: string): { code: string; state: string } | null {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/https?:\/\/[^\s]+/i);
  const candidate = urlMatch?.[0] ?? trimmed;

  try {
    const url = new URL(candidate);
    const code = url.searchParams.get("code")?.trim();
    const state = url.searchParams.get("state")?.trim();
    if (code && state) {
      return { code, state };
    }
  } catch {
    // Bukan URL valid; coba cek query string mentah "code=...&state=..."
    const params = new URLSearchParams(trimmed.replace(/^\?/, ""));
    const code = params.get("code")?.trim();
    const state = params.get("state")?.trim();
    if (code && state) {
      return { code, state };
    }
  }

  return null;
}

/**
 * Parser fleksibel untuk URL callback OAuth2 (fallback browser) maupun
 * perintah "Copy as cURL" (bash/cmd) dari Chrome DevTools.
 */
export function parseSessionOrCurlInput(rawInput: string): ParsedSessionInput {
  const normalized = unescapeCmdCarets(rawInput.trim());

  const oauthCallbackParams = parseOAuthCallbackUrl(normalized);
  const authHeader = extractHeaderValue(normalized, "Authorization");
  const accessToken = authHeader?.replace(/^Bearer\s+/i, "").trim() || null;
  const frontendBuildId = extractHeaderValue(normalized, "X-Frontend-Build-ID");

  const cookieFromH = extractHeaderValue(normalized, "Cookie");
  const cookieFromBMatch = normalized.match(/(?:-b|--cookie)\s+["']([^"']+)["']/i);
  const rawCookieString = cookieFromH ?? cookieFromBMatch?.[1] ?? "";
  const cookieJar = parseCookieHeaderString(rawCookieString);

  const refreshToken = cookieJar.monev_refresh_token ?? null;

  return {
    accessToken,
    refreshToken,
    cookieJar,
    frontendBuildId,
    oauthCallbackParams,
  };
}
