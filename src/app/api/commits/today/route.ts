import { connection, type NextRequest, NextResponse } from "next/server";
import { getJakartaDateParts } from "@/domain/jakarta-time";
import { verifyApiBearer } from "@/lib/auth/api-guard";
import { fetchTodayCommitsAcrossRepos } from "@/lib/github/commit-reader";
import { listTrackedRepos } from "@/lib/github/repo-store";

export async function GET(request: NextRequest) {
  await connection();
  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const dateStr =
    request.nextUrl.searchParams.get("date")?.trim() ||
    getJakartaDateParts().dateStr;
  const repoFilter = request.nextUrl.searchParams.get("repo")?.trim()?.toLowerCase();

  let repos = await listTrackedRepos();
  if (repoFilter) {
    repos = repos.filter(
      (r) =>
        r.alias.toLowerCase() === repoFilter ||
        r.fullName.toLowerCase() === repoFilter,
    );
  }

  const result = await fetchTodayCommitsAcrossRepos({ repos, dateStr });
  return NextResponse.json({ ok: true, ...result });
}
