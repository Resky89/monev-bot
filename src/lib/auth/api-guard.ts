import { timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";

export function timingSafeCompare(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyApiBearer(request: NextRequest): NextResponse | null {
  const expected = process.env.API_SECRET_KEY?.trim() ?? "";
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();

  if (!expected || !token || !timingSafeCompare(token, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return null;
}

export function verifyCronBearer(request: NextRequest): NextResponse | null {
  const expected = process.env.CRON_SECRET?.trim() ?? "";
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();

  if (!expected || !token || !timingSafeCompare(token, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return null;
}
