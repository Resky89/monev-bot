import { connection, type NextRequest, NextResponse } from "next/server";
import { getJakartaDateParts } from "@/domain/jakarta-time";
import { listAntigravityNotesByDate } from "@/lib/antigravity/notes-store";
import { verifyApiBearer } from "@/lib/auth/api-guard";

export async function GET(request: NextRequest) {
  await connection();

  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const dateStr =
    request.nextUrl.searchParams.get("date")?.trim() ||
    getJakartaDateParts().dateStr;

  const notes = await listAntigravityNotesByDate(dateStr);
  return NextResponse.json({
    ok: true,
    date: dateStr,
    total: notes.length,
    activeCount: notes.filter((n) => !n.isExcluded).length,
    data: notes,
  });
}
