import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";
import {
  BOT_TARGET_MIN_CHARS,
  validatePresentLogbookDraft,
} from "@/domain/logbook-rules";
import type {
  AntigravityDailyNote,
  AttendanceMode,
  GeneratedLogbookDraft,
  MonevDailyLogRecord,
  RepoDailyCommitGroup,
} from "@/domain/types";

const geminiLogbookSchema = z.object({
  activity_log: z.string().min(BOT_TARGET_MIN_CHARS).max(4500),
  lesson_learned: z.string().min(BOT_TARGET_MIN_CHARS).max(4500),
  obstacles: z.string().min(BOT_TARGET_MIN_CHARS).max(4500),
});

export interface GenerateLogbookParams {
  mode: Exclude<AttendanceMode, "ON_LEAVE">;
  dateStr: string;
  commits: RepoDailyCommitGroup[];
  antigravityNotes?: AntigravityDailyNote[];
  extraNotes?: string | null;
  revisionInstruction?: string | null;
  mentorNotes?: string | null;
  previousDraft?: GeneratedLogbookDraft | null;
  recentLogs?: MonevDailyLogRecord[];
}

export interface GenAiClientLike {
  models: {
    generateContent: (args: {
      model: string;
      contents: unknown;
      config?: Record<string, unknown>;
    }) => Promise<{ text?: string }>;
  };
}

function buildSystemInstruction(): string {
  return [
    "Kamu adalah asisten pribadi mahasiswa magang IT/Software Engineer di RS Azra Bogor untuk mengisi logbook harian MagangHub Kemnaker.",
    "Tugasmu menulis 3 kolom logbook dalam Bahasa Indonesia yang NATURAL, SANTAI TAPI SOPAN, dan TERLIHAT SEPERTI TULISAN MANUSIA ASLI (bukan gaya laporan AI yang kaku).",
    "",
    "ATURAN WAJIB:",
    "1. Panjang SETIAP kolom (activity_log, lesson_learned, obstacles) WAJIB antara 150 sampai 380 karakter (harus > 110 karakter).",
    "2. Sebutkan nama proyek/repo secara wajar bila ada commit (misalnya: 'pada aplikasi website-azra', 'di repo MobileAppDokterAzra'), tetapi JANGAN pernah menulis hash commit, path/ekstensi file mentah (.php, .ts, .blade.php), atau daftar bullet kaku.",
    "3. Hindari frasa klise AI seperti 'Secara keseluruhan', 'Hal ini memberikan wawasan mendalam', 'Dengan demikian', 'Selain itu, saya juga berhasil mengimplementasikan secara komprehensif'.",
    "4. Gunakan sudut pandang orang pertama yang langsung fokus ke pekerjaan tanpa kata pembuka waktu (contoh: 'Saya mengerjakan...', 'Dari pengerjaan tersebut saya belajar...', 'Sempat ada kendala saat...').",
    "5. Jika kendala tidak ada yang berat, ceritakan secara natural penyesuaian teknis atau pengecekan ulang yang perlu ketelitian ekstra (tetap >= 140 karakter).",
    "6. URUTAN KRONOLOGIS WAJIB: Ceritakan urutan pekerjaan pada activity_log secara berurutan dari commit paling awal hingga paling akhir sesuai jam/waktu commit, jangan dibalik atau diacak.",
    "7. LARANGAN KATA KETERANGAN WAKTU: DILARANG menggunakan kata keterangan waktu apa pun termasuk 'hari ini', 'pagi ini', 'siang ini', 'sore ini', 'malam ini', 'tadi pagi', 'tadi siang', 'tadi sore', atau jam spesifik. Langsung mulai dengan 'Saya...' serta gunakan kata sambung urutan seperti 'lalu', 'kemudian', atau 'setelah itu'.",
    "8. KONTEKS AKTIVITAS KERJA: Jika terdapat konteks dari catatan sesi kerja/percakapan, ceritakan sebagai pekerjaan nyata yang dilakukan hari ini tanpa menyebut kata 'AI', 'bot', 'Antigravity', atau 'percakapan'.",
  ].join("\n");
}

function buildPrompt(params: GenerateLogbookParams): string {
  const sections: string[] = [
    `Tanggal laporan: ${params.dateStr}`,
    `Mode input: ${params.mode}`,
  ];

  const timelineEntries: Array<{ timeMs: number; line: string }> = [];

  const nonEmptyGroups = params.commits.filter((g) => g.commits.length > 0);
  if (
    (params.mode === "COMMIT_ONLY" || params.mode === "COMMIT_PLUS_EXTRA") &&
    nonEmptyGroups.length > 0
  ) {
    for (const group of nonEmptyGroups) {
      for (const c of group.commits) {
        const areas =
          c.changedAreas.length > 0
            ? ` [area: ${c.changedAreas.join(", ")}]`
            : "";
        const branches =
          c.branches.length > 0 ? ` [branch: ${c.branches.join(", ")}]` : "";
        timelineEntries.push({
          timeMs: new Date(c.committedAtIso).getTime(),
          line: `- (${c.committedAtWib}) [COMMIT ${group.repoAlias}${branches}] ${c.message}${areas}`,
        });
      }
    }
  }

  const activeNotes = (params.antigravityNotes ?? []).filter(
    (n) => !n.isExcluded && n.activities.length > 0,
  );
  if (
    (params.mode === "COMMIT_PLUS_EXTRA" || params.mode === "MANUAL_ONLY") &&
    activeNotes.length > 0
  ) {
    for (const note of activeNotes) {
      for (const act of note.activities) {
        const resultHint = act.assistantSummary
          ? ` -> hasil: ${act.assistantSummary.slice(0, 180)}`
          : "";
        timelineEntries.push({
          timeMs: new Date(act.timeIso).getTime(),
          line: `- (${act.timeWib}) [AKTIVITAS ${note.projectTag}] ${act.userSummary}${resultHint}`,
        });
      }
    }
  }

  if (timelineEntries.length > 0) {
    timelineEntries.sort((a, b) => a.timeMs - b.timeMs);
    sections.push(
      "\n--- URUTAN KRONOLOGIS PEKERJAAN HARI INI (DARI PALING AWAL KE PALING AKHIR) ---",
    );
    for (const item of timelineEntries) {
      sections.push(item.line);
    }
  }

  if (params.extraNotes?.trim()) {
    sections.push(
      params.mode === "MANUAL_ONLY"
        ? `\n--- KEGIATAN HARI INI (TANPA COMMIT) ---\n${params.extraNotes.trim()}`
        : `\n--- KEGIATAN TAMBAHAN DI LUAR COMMIT ---\n${params.extraNotes.trim()}`,
    );
  }

  if (params.recentLogs && params.recentLogs.length > 0) {
    sections.push("\n--- CONTOH GAYA BAHASA LOGBOOK SEBELUMNYA (JANGAN DISALIN PERSIS) ---");
    for (const log of params.recentLogs.slice(0, 2)) {
      sections.push(`[${log.date}] Uraian: ${log.activity_log.slice(0, 220)}`);
    }
  }

  if (params.previousDraft && (params.revisionInstruction?.trim() || params.mentorNotes?.trim())) {
    sections.push("\n--- DRAF SEBELUMNYA ---");
    sections.push(`activity_log: ${params.previousDraft.activity_log}`);
    sections.push(`lesson_learned: ${params.previousDraft.lesson_learned}`);
    sections.push(`obstacles: ${params.previousDraft.obstacles}`);
    if (params.mentorNotes?.trim()) {
      sections.push(
        `\n--- CATATAN REVISI DARI MENTOR (WAJIB DIPERBAIKI) ---\n${params.mentorNotes.trim()}`,
      );
    }
    if (params.revisionInstruction?.trim()) {
      sections.push(
        `\n--- INSTRUKSI REVISI USER ---\n${params.revisionInstruction.trim()}`,
      );
    }
  }

  sections.push(
    "\nKembalikan JSON valid dengan field: activity_log, lesson_learned, obstacles. Pastikan masing-masing minimal 140 karakter.",
  );

  return sections.join("\n");
}

export async function generateNaturalLogbookDraft(
  params: GenerateLogbookParams,
  aiClient?: GenAiClientLike,
): Promise<GeneratedLogbookDraft> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!aiClient && !apiKey) {
    throw new Error("GEMINI_API_KEY belum diatur di environment variables.");
  }

  const ai: GenAiClientLike =
    aiClient ?? (new GoogleGenAI({ apiKey }) as unknown as GenAiClientLike);
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3-flash-preview";

  let prompt = buildPrompt(params);

  for (let attempt = 1; attempt <= 2; attempt++) {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction: buildSystemInstruction(),
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: Type.OBJECT,
          properties: {
            activity_log: {
              type: Type.STRING,
              description:
                "Uraian aktivitas hari ini dalam 2-3 kalimat natural, minimal 140 karakter.",
            },
            lesson_learned: {
              type: Type.STRING,
              description:
                "Pembelajaran yang diperoleh hari ini dalam 2 kalimat natural, minimal 140 karakter.",
            },
            obstacles: {
              type: Type.STRING,
              description:
                "Kendala atau tantangan teknis hari ini dan penanganannya, minimal 140 karakter.",
            },
          },
          required: ["activity_log", "lesson_learned", "obstacles"],
        },
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new Error("Gemini AI mengembalikan respons kosong.");
    }

    const parsedJson = JSON.parse(rawText) as unknown;
    const validated = geminiLogbookSchema.safeParse(parsedJson);

    if (validated.success) {
      return {
        activity_log: validated.data.activity_log.trim(),
        lesson_learned: validated.data.lesson_learned.trim(),
        obstacles: validated.data.obstacles.trim(),
      };
    }

    // Jika attempt 1 masih ada field < 105 karakter, minta self-correction
    if (attempt === 1) {
      const candidate = parsedJson as Partial<GeneratedLogbookDraft>;
      const check = validatePresentLogbookDraft(
        {
          activity_log: candidate.activity_log ?? "",
          lesson_learned: candidate.lesson_learned ?? "",
          obstacles: candidate.obstacles ?? "",
        },
        BOT_TARGET_MIN_CHARS,
      );
      prompt += `\n\nPERBAIKAN WAJIB: Draf sebelumnya gagal validasi panjang karakter: ${check.errors.join(" ")}. Perpanjang kolom yang kurang menjadi 160-320 karakter dengan tetap natural.`;
    } else {
      throw new Error(
        "Gagal menghasilkan draf logbook >= 105 karakter setelah 2 percobaan.",
      );
    }
  }

  throw new Error("Gagal menghasilkan draf logbook.");
}

/**
 * Mentranskrip Voice Note Telegram (audio/ogg) menjadi teks Bahasa Indonesia
 * yang rapi menggunakan Gemini multimodal inlineData.
 */
export async function transcribeTelegramVoiceNote(
  params: { base64Audio: string; mimeType?: string },
  aiClient?: GenAiClientLike,
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!aiClient && !apiKey) {
    throw new Error("GEMINI_API_KEY belum diatur di environment variables.");
  }

  const ai: GenAiClientLike =
    aiClient ?? (new GoogleGenAI({ apiKey }) as unknown as GenAiClientLike);
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3-flash-preview";

  const response = await ai.models.generateContent({
    model,
    contents: [
      {
        inlineData: {
          data: params.base64Audio,
          mimeType: params.mimeType || "audio/ogg",
        },
      },
      "Transkripsikan rekaman suara Bahasa Indonesia ini secara akurat menjadi teks bersih tanpa menambahkan komentar atau penjelasan tambahan.",
    ],
  });

  const transcript = response.text?.trim() ?? "";
  if (!transcript) {
    throw new Error("Suara tidak dapat dikenali. Coba rekam ulang lebih jelas.");
  }
  return transcript;
}
