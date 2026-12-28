import { connection, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyApiBearer } from "@/lib/auth/api-guard";
import {
  deleteTrackedRepoByIdOrAlias,
  updateTrackedRepo,
} from "@/lib/github/repo-store";

const patchRepoSchema = z.object({
  isActive: z.boolean().optional(),
  alias: z.string().min(1).optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = patchRepoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Payload tidak valid." }, { status: 400 });
  }

  const updated = await updateTrackedRepo(id, parsed.data);
  if (!updated) {
    return NextResponse.json({ error: "Repo tidak ditemukan." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, data: updated });
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const { id } = await context.params;
  const deleted = await deleteTrackedRepoByIdOrAlias(id);
  if (!deleted) {
    return NextResponse.json({ error: "Repo tidak ditemukan." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, data: deleted });
}
