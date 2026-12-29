import { connection, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getJakartaDateParts } from "@/domain/jakarta-time";
import { verifyApiBearer } from "@/lib/auth/api-guard";
import { generateNaturalLogbookDraft } from "@/lib/gemini/logbook-generator";
import { fetchTodayCommitsAcrossRepos } from "@/lib/github/commit-reader";
import { listTrackedRepos } from "@/lib/github/repo-store";
import { MonevClient } from "@/lib/monev/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { SupabasePendingStateStore } from "@/lib/telegram/state-store";

const previewSchema = z.object({
  mode: z.enum(["COMMIT_ONLY", "COMMIT_PLUS_EXTRA", "MANUAL_ONLY"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  repos: z.array(z.string()).optional(),
  extraNotes: z.string().optional(),
});

export async function POST(request: NextRequest) {
  await connection();
  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const body = await request.json().catch(() => null);
  const parsed = previewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payload preview tidak valid." },
      { status: 400 },
    );
  }

  const dateStr = parsed.data.date ?? getJakartaDateParts().dateStr;
  const { mode, repos: requestedRepos, extraNotes } = parsed.data;

  // Guard sudah absen hari ini (konsisten dengan Telegram Bot)
  const client = new MonevClient();
  const supabase = createAdminClient();
  const { data: localLog } = await supabase
    .from("attendance_logs")
    .select("submitted_at, is_dry_run")
    .eq("date", dateStr)
    .maybeSingle();
  const alreadyLocal =
    Boolean((localLog as { submitted_at?: string | null } | null)?.submitted_at) &&
    (localLog as { is_dry_run?: boolean } | null)?.is_dry_run === false;
  const homeStatus = await client.getTodayHomeStatus().catch(() => null);
  if (alreadyLocal || homeStatus?.has_attendance) {
    return NextResponse.json(
      { error: `Anda sudah absen untuk tanggal ${dateStr}.` },
      { status: 409 },
    );
  }

  if (
    (mode === "COMMIT_PLUS_EXTRA" || mode === "MANUAL_ONLY") &&
    !extraNotes?.trim()
  ) {
    return NextResponse.json(
      { error: `extraNotes wajib diisi untuk mode ${mode}.` },
      { status: 400 },
    );
  }

  let allRepos = await listTrackedRepos();
  if (requestedRepos && requestedRepos.length > 0) {
    const allowed = new Set(requestedRepos.map((r) => r.toLowerCase()));
    allRepos = allRepos.filter(
      (r) =>
        allowed.has(r.alias.toLowerCase()) ||
        allowed.has(r.fullName.toLowerCase()),
    );
  }

  const commitsRes =
    mode === "MANUAL_ONLY"
      ? { groups: [] }
      : await fetchTodayCommitsAcrossRepos({ repos: allRepos, dateStr });

  const reposUsed = commitsRes.groups
    .filter((g) => g.commits.length > 0)
    .map((g) => g.repoAlias);

  const draft = await generateNaturalLogbookDraft({
    mode,
    dateStr,
    commits: commitsRes.groups,
    extraNotes,
  });

  const stateStore = new SupabasePendingStateStore();
  const chatId = process.env.TELEGRAM_CHAT_ID?.split(",")[0]?.trim() || "api";
  const savedDraft = await stateStore.createState({
    chatId,
    step: "PENDING_APPROVAL",
    mode,
    targetDate: dateStr,
    selectedRepos: reposUsed,
    commitsSnapshot: commitsRes.groups,
    userNotes: extraNotes ?? null,
    draftPayload: { logbook: draft },
  });

  return NextResponse.json({
    ok: true,
    draftId: savedDraft.id,
    dryRun: client.isDryRun,
    date: dateStr,
    mode,
    reposUsed,
    draft,
    lengths: {
      activity_log: draft.activity_log.length,
      lesson_learned: draft.lesson_learned.length,
      obstacles: draft.obstacles.length,
    },
  });
}
