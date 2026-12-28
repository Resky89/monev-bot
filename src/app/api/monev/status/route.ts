import { connection, type NextRequest, NextResponse } from "next/server";
import { verifyApiBearer } from "@/lib/auth/api-guard";
import { MonevAuthExpiredError, MonevClient } from "@/lib/monev/client";
import { SupabaseMonevSessionStore } from "@/lib/monev/session-repo";

export async function GET(request: NextRequest) {
  await connection();

  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const store = new SupabaseMonevSessionStore();
  const client = new MonevClient({ store });

  try {
    const [homeStatus, profile, blockingSurveys, session] = await Promise.all([
      client.getTodayHomeStatus(),
      client.getParticipantProfile(),
      client.getBlockingSurveys().catch(() => []),
      store.getSession(),
    ]);

    return NextResponse.json({
      ok: true,
      dryRun: client.isDryRun,
      sessionStatus: session.sessionStatus,
      homeStatus,
      participant: {
        id: profile.id,
        name: profile.name,
        company: profile.internship_company,
        offDays: profile.off_days,
      },
      blockingSurveys,
    });
  } catch (err) {
    if (err instanceof MonevAuthExpiredError) {
      return NextResponse.json(
        {
          ok: false,
          sessionStatus: "EXPIRED",
          error: err.message,
        },
        { status: 401 },
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
