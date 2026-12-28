/**
 * Helper untuk membaca header Set-Cookie dan menggabungkan cookie jar
 * secara aman agar rotasi single-use monev_refresh_token selalu terjaga.
 */

export function parseCookieHeaderString(rawCookieHeader: string): Record<string, string> {
  const jar: Record<string, string> = {};
  if (!rawCookieHeader.trim()) return jar;

  const parts = rawCookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (key && value) {
      jar[key] = value;
    }
  }
  return jar;
}

export function extractSetCookies(headers: Headers): string[] {
  const maybeGetSetCookie = (
    headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;

  if (typeof maybeGetSetCookie === "function") {
    return maybeGetSetCookie.call(headers);
  }

  const combined = headers.get("set-cookie");
  if (!combined) return [];

  // Pisahkan Set-Cookie gabungan tanpa memecah "Expires=Mon, 28 Dec..."
  return combined.split(/,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/g);
}

export function applySetCookieHeaders(
  existingJar: Record<string, string>,
  headers: Headers,
): Record<string, string> {
  const nextJar = { ...existingJar };
  const setCookies = extractSetCookies(headers);

  for (const raw of setCookies) {
    const firstPair = raw.split(";")[0]?.trim();
    if (!firstPair) continue;
    const eqIdx = firstPair.indexOf("=");
    if (eqIdx <= 0) continue;

    const name = firstPair.slice(0, eqIdx).trim();
    const value = firstPair.slice(eqIdx + 1).trim();

    if (!name) continue;
    if (!value || value === "null" || value === "deleted") {
      delete nextJar[name];
    } else {
      nextJar[name] = value;
    }
  }

  return nextJar;
}

export function serializeCookieJar(jar: Record<string, string>): string {
  return Object.entries(jar)
    .filter(([, v]) => Boolean(v))
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}
