import { connection, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyApiBearer } from "@/lib/auth/api-guard";
import { MonevClient } from "@/lib/monev/client";
import { SupabaseMonevSessionStore } from "@/lib/monev/session-repo";
import { createAdminClient } from "@/lib/supabase/admin";
import { SupabasePendingStateStore } from "@/lib/telegram/state-store";

const submitSchema = z.object({
  draftId: z.string().uuid(),
});

export async function POST(request: NextRequest) {
  await connection();
  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const body = await request.json().catch(() => null);
  const parsed = submitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "draftId (UUID) wajib diisi." },
      { status: 400 },
    );
  }

  const stateStore = new SupabasePendingStateStore();
  const claimed = await stateStore.claimForSubmit(parsed.data.draftId);
  if (!claimed || !claimed.draftPayload?.logbook) {
    return NextResponse.json(
      { error: "Draft tidak ditemukan, sudah disubmit, atau kedaluwarsa." },
      { status: 409 },
    );
  }

  const sessionStore = new SupabaseMonevSessionStore();
  const client = new MonevClient({ store: sessionStore });

  try {
    const supabase = createAdminClient();
    const { data: localLog } = await supabase
      .from("attendance_logs")
      .select("submitted_at, is_dry_run")
      .eq("date", claimed.targetDate)
      .maybeSingle();
    const alreadyLocal =
      Boolean((localLog as { submitted_at?: string | null } | null)?.submitted_at) &&
      (localLog as { is_dry_run?: boolean } | null)?.is_dry_run === false;
    const homeStatus = await client.getTodayHomeStatus().catch(() => null);
    if (alreadyLocal || homeStatus?.has_attendance) {
      await stateStore.updateState(claimed.id, { step: "CANCELLED" });
      return NextResponse.json(
        { error: `Anda sudah absen untuk tanggal ${claimed.targetDate}.` },
        { status: 409 },
      );
    }

    const session = await sessionStore.getSession();
    const res = await client.submitPresentWithDailyLog({
      date: claimed.targetDate,
      activity_log: claimed.draftPayload.logbook.activity_log,
      lesson_learned: claimed.draftPayload.logbook.lesson_learned,
      obstacles: claimed.draftPayload.logbook.obstacles,
      latitude: session.defaultLatitude,
      longitude: session.defaultLongitude,
    });

    await stateStore.updateState(claimed.id, { step: "SUBMITTED" });
    await supabase.from("attendance_logs").upsert(
      {
        date: claimed.targetDate,
        mode: claimed.mode,
        status: "PRESENT",
        repos_used: claimed.selectedRepos,
        activity_log: claimed.draftPayload.logbook.activity_log,
        lesson_learned: claimed.draftPayload.logbook.lesson_learned,
        obstacles: claimed.draftPayload.logbook.obstacles,
        monev_attendance_id: res.attendanceId,
        is_dry_run: res.dryRun,
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "date" },
    );

    return NextResponse.json({
      ok: true,
      dryRun: res.dryRun,
      attendanceId: res.attendanceId,
      date: claimed.targetDate,
    });
  } catch (err) {
    await stateStore.updateState(claimed.id, { step: "PENDING_APPROVAL" });
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Gagal submit absensi.",
      },
      { status: 500 },
    );
  }
}
