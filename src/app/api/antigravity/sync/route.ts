import { connection, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { redactSensitiveText } from "@/domain/secret-redactor";
import {
  cleanupOldAntigravityNotes,
  upsertAntigravityDailyNotes,
} from "@/lib/antigravity/notes-store";
import { verifyApiBearer } from "@/lib/auth/api-guard";

const activityItemSchema = z.object({
  timeIso: z.string().min(10),
  timeWib: z.string().min(4),
  userSummary: z.string().min(1).max(600),
  assistantSummary: z.string().max(700).default(""),
});

const noteItemSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  conversationId: z.string().min(8).max(80),
  projectTag: z.string().min(1).max(100),
  title: z.string().min(1).max(150),
  activities: z.array(activityItemSchema).max(30),
  turnCount: z.number().int().min(1).max(100),
  defaultExcluded: z.boolean().optional(),
  lastMessageAt: z.string().min(10),
});

const syncPayloadSchema = z.object({
  notes: z.array(noteItemSchema).max(20),
});

function getServerExcludedProjects(): Set<string> {
  const raw = process.env.ANTIGRAVITY_EXCLUDE_PROJECTS ?? "monev-magang-bot";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export async function POST(request: NextRequest) {
  await connection();

  const authError = verifyApiBearer(request);
  if (authError) return authError;

  const body = await request.json().catch(() => null);
  const parsed = syncPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Payload sinkronisasi Antigravity tidak valid.",
        details: parsed.error.flatten(),
      },
      { status: 400 },
    );
  }

  const excludedProjects = getServerExcludedProjects();

  // Sanitasi rahasia lapis ke-2 di sisi server sebelum masuk database
  const sanitizedNotes = parsed.data.notes.map((note) => {
    const cleanProjectTag = redactSensitiveText(note.projectTag, 80) || "umum";
    const isExcludedByProject = excludedProjects.has(
      cleanProjectTag.toLowerCase(),
    );

    return {
      date: note.date,
      conversationId: note.conversationId,
      projectTag: cleanProjectTag,
      title: redactSensitiveText(note.title, 120) || "Percakapan Antigravity",
      activities: note.activities.map((a) => ({
        timeIso: a.timeIso,
        timeWib: a.timeWib,
        userSummary: redactSensitiveText(a.userSummary, 320),
        assistantSummary: redactSensitiveText(a.assistantSummary, 360),
      })),
      turnCount: note.turnCount,
      defaultExcluded: note.defaultExcluded ?? isExcludedByProject,
      lastMessageAt: note.lastMessageAt,
    };
  });

  const saved = await upsertAntigravityDailyNotes(sanitizedNotes);
  await cleanupOldAntigravityNotes(30).catch(() => {});
  return NextResponse.json({
    ok: true,
    syncedCount: saved.length,
    dates: Array.from(new Set(saved.map((s) => s.date))),
  });
}
