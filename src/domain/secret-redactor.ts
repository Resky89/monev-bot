/**
 * Sanitasi rahasia 2 lapis (dijalankan di worker lokal & di endpoint Vercel API)
 * agar token, password, dan blok metadata internal tidak pernah tersimpan ke DB.
 */

const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  // GitHub tokens
  { regex: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, replacement: "[REDACTED_GH_TOKEN]" },
  { regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: "[REDACTED_GH_PAT]" },
  // JWT tokens (3 segmen base64url diawali eyJ)
  {
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: "[REDACTED_JWT]",
  },
  // Telegram bot token
  { regex: /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/g, replacement: "[REDACTED_TG_TOKEN]" },
  // Google / Gemini API keys
  { regex: /\bAIza[0-9A-Za-z_-]{25,}\b/g, replacement: "[REDACTED_GOOGLE_KEY]" },
  { regex: /\bAQ\.[A-Za-z0-9_-]{25,}\b/g, replacement: "[REDACTED_GEMINI_KEY]" },
  // Supabase new secret / publishable keys
  { regex: /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{12,}\b/g, replacement: "[REDACTED_SB_KEY]" },
  // Bearer header
  { regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, replacement: "Bearer [REDACTED]" },
  // Key-value assignments untuk secret/password/token
  {
    regex: /\b([A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)[A-Z0-9_]*)\s*=\s*[^\s"'`]+/gi,
    replacement: "$1=[REDACTED]",
  },
];

export function stripAntigravitySystemTags(raw: string): string {
  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "")
    .replace(/<\/?USER_REQUEST>/gi, "")
    .trim();
}

export function redactSensitiveText(raw: string, maxLength?: number): string {
  let cleaned = stripAntigravitySystemTags(raw);

  for (const { regex, replacement } of SECRET_PATTERNS) {
    cleaned = cleaned.replace(regex, replacement);
  }

  // Rapikan spasi/baris kosong berlebih
  cleaned = cleaned.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  if (maxLength && cleaned.length > maxLength) {
    return `${cleaned.slice(0, maxLength - 3).trimEnd()}...`;
  }

  return cleaned;
}
