import { connection, type NextRequest, NextResponse } from "next/server";
import { verifyCronBearer } from "@/lib/auth/api-guard";
import { runAttendanceReminder } from "@/lib/telegram/reminder-service";

export async function GET(request: NextRequest) {
  await connection();

  const authError = verifyCronBearer(request);
  if (authError) return authError;

  try {
    const result = await runAttendanceReminder();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("[cron/reminder] error:", err);
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Unknown reminder error",
      },
      { status: 500 },
    );
  }
}
