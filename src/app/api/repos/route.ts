import { connection, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyApiBearer } from "@/lib/auth/api-guard";
import {
  parseGitHubRepoIdentifier,
  verifyGitHubRepoAccess,
} from "@/lib/github/commit-reader";
import { addTrackedRepo, listTrackedRepos } from "@/lib/github/repo-store";

const addRepoSchema = z.object({
  repo: z.string().min(3),
  alias: z.string().min(1).optional(),
});

export async function GET(request: NextRequest) {
  await connection();
  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const repos = await listTrackedRepos();
  return NextResponse.json({ ok: true, data: repos });
}

export async function POST(request: NextRequest) {
  await connection();
  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const body = await request.json().catch(() => null);
  const parsed = addRepoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payload tidak valid. Kirim { repo: 'owner/name', alias?: '...' }" },
      { status: 400 },
    );
  }

  const repoIdent = parseGitHubRepoIdentifier(parsed.data.repo);
  if (!repoIdent) {
    return NextResponse.json(
      { error: "Format repository harus owner/nama-repo atau URL GitHub." },
      { status: 400 },
    );
  }

  const check = await verifyGitHubRepoAccess({
    owner: repoIdent.owner,
    name: repoIdent.name,
  });
  if (!check.ok) {
    return NextResponse.json({ error: check.message }, { status: 422 });
  }

  const created = await addTrackedRepo({
    repo: check.fullName,
    alias: parsed.data.alias ?? repoIdent.name,
  });

  return NextResponse.json({ ok: true, data: created }, { status: 201 });
}
