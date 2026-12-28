/**
 * Local Incremental Sync Worker:
 * Membaca transcript.jsonl Antigravity lokal di Windows, menyensor rahasia,
 * dan mengirim ringkasan harian ke POST https://<VERCEL_APP_URL>/api/antigravity/sync.
 *
 * Penggunaan:
 *   npm.cmd run antigravity:sync
 *   npm.cmd run antigravity:sync:dry
 *   npx.cmd tsx --env-file=.env scripts/sync-antigravity.ts --date=2026-12-28
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseAntigravityTranscriptLines } from "@/domain/antigravity-transcript-parser";
import { getJakartaDateParts } from "@/domain/jakarta-time";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SyncCursorFile {
  lastSyncedDate?: string;
  hashes: Record<string, string>;
}

function getArgValue(prefix: string): string | null {
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg ? arg.slice(prefix.length).trim() : null;
}

function loadCursor(cursorPath: string): SyncCursorFile {
  try {
    const raw = fs.readFileSync(cursorPath, "utf8");
    const parsed = JSON.parse(raw) as SyncCursorFile;
    return {
      lastSyncedDate: parsed.lastSyncedDate,
      hashes: parsed.hashes ?? {},
    };
  } catch {
    return { hashes: {} };
  }
}

function saveCursor(cursorPath: string, cursor: SyncCursorFile): void {
  fs.writeFileSync(cursorPath, JSON.stringify(cursor, null, 2), "utf8");
}

function hashPayload(obj: unknown): string {
  return createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

function readRealConversationTitle(
  antigravityRoot: string,
  conversationId: string,
): string | null {
  try {
    const pbtxtPath = path.join(
      antigravityRoot,
      "annotations",
      `${conversationId}.pbtxt`,
    );
    if (!fs.existsSync(pbtxtPath)) return null;
    const raw = fs.readFileSync(pbtxtPath, "utf8");
    const match = raw.match(/title:"((?:[^"\\]|\\.)+)"/);
    if (!match?.[1]) return null;
    return match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
  } catch {
    return null;
  }
}

async function main() {
  const isDryRun = process.argv.includes("--dry-run");
  const forceAll = process.argv.includes("--force");
  const targetDateStr =
    getArgValue("--date=") || getJakartaDateParts().dateStr;

  const brainDir =
    process.env.ANTIGRAVITY_BRAIN_DIR?.trim() ||
    path.join(os.homedir(), ".gemini", "antigravity", "brain");
  const antigravityRoot = path.resolve(brainDir, "..");

  if (!fs.existsSync(brainDir)) {
    console.error(`Direktori Antigravity brain tidak ditemukan: ${brainDir}`);
    process.exit(1);
  }

  const cursorPath = path.resolve(
    process.cwd(),
    ".antigravity-sync-cursor.json",
  );
  const cursor = loadCursor(cursorPath);

  const excludedProjects = new Set(
    (process.env.ANTIGRAVITY_EXCLUDE_PROJECTS ?? "monev-magang-bot")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

  const entries = fs.readdirSync(brainDir, { withFileTypes: true });
  const notesToSync = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !UUID_REGEX.test(entry.name)) continue;

    const transcriptPath = path.join(
      brainDir,
      entry.name,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    if (!fs.existsSync(transcriptPath)) continue;

    // Cek mtime langsung pada file transcript.jsonl (bukan folder induk!)
    const stat = fs.statSync(transcriptPath);
    const mtimeDateWib = getJakartaDateParts(stat.mtime).dateStr;
    if (!forceAll && mtimeDateWib < targetDateStr) continue;

    const rawText = fs.readFileSync(transcriptPath, "utf8");
    const lines = rawText.split(/\r?\n/);

    const summary = parseAntigravityTranscriptLines({
      conversationId: entry.name,
      lines,
      targetDateStr,
    });
    if (!summary) continue;

    const realTitle = readRealConversationTitle(antigravityRoot, entry.name);
    if (realTitle) {
      summary.title = realTitle;
    }

    const payloadHash = hashPayload(summary);
    const cursorKey = `${targetDateStr}:${entry.name}`;
    if (!isDryRun && !forceAll && cursor.hashes[cursorKey] === payloadHash) {
      continue;
    }

    notesToSync.push({
      ...summary,
      defaultExcluded: excludedProjects.has(summary.projectTag.toLowerCase()),
      _hash: payloadHash,
      _cursorKey: cursorKey,
    });
  }

  if (notesToSync.length === 0) {
    console.log(
      `[antigravity-sync] Tidak ada pembaruan percakapan untuk tanggal ${targetDateStr}.`,
    );
    return;
  }

  const cleanPayload = {
    notes: notesToSync.map(({ _hash, _cursorKey, ...rest }) => rest),
  };

  if (isDryRun) {
    console.log(
      `[DRY-RUN] Menemukan ${cleanPayload.notes.length} percakapan untuk ${targetDateStr}:`,
    );
    for (const n of cleanPayload.notes) {
      console.log(
        `  - [${n.projectTag}]${n.defaultExcluded ? " (default excluded)" : ""} ${n.title} (${n.turnCount} turn)`,
      );
    }
    return;
  }

  const vercelUrl =
    process.env.VERCEL_APP_URL?.trim().replace(/\/$/, "") ||
    "https://monev-magang-bot.vercel.app";
  const apiSecret = process.env.API_SECRET_KEY?.trim();

  if (!apiSecret) {
    console.error("API_SECRET_KEY belum diisi di .env");
    process.exit(1);
  }

  const res = await fetch(`${vercelUrl}/api/antigravity/sync`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiSecret}`,
    },
    body: JSON.stringify(cleanPayload),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    console.error(
      `Gagal sync ke Vercel (HTTP ${res.status}): ${errBody.slice(0, 300)}`,
    );
    process.exit(1);
  }

  const json = (await res.json()) as { ok: boolean; syncedCount: number };
  for (const item of notesToSync) {
    cursor.hashes[item._cursorKey] = item._hash;
  }
  cursor.lastSyncedDate = targetDateStr;
  saveCursor(cursorPath, cursor);

  console.log(
    `✅ [antigravity-sync] Berhasil menyinkronkan ${json.syncedCount} percakapan (${targetDateStr}) ke ${vercelUrl}`,
  );
}

main().catch((err) => {
  console.error("[antigravity-sync] Error:", err);
  process.exit(1);
});
