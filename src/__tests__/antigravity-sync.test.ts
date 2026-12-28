import { describe, expect, it } from "vitest";
import { parseAntigravityTranscriptLines } from "@/domain/antigravity-transcript-parser";
import { redactSensitiveText } from "@/domain/secret-redactor";
import {
  type GenAiClientLike,
  generateNaturalLogbookDraft,
} from "@/lib/gemini/logbook-generator";

describe("Antigravity Transcript Redactor, Parser & Gemini Integration", () => {
  it("menyensor seluruh pola token rahasia, JWT, password, dan blok metadata internal", () => {
    const dirty = [
      "<USER_REQUEST>",
      "Tolong cek token ghp_1234567890abcdefghij1234567890 dan eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456",
      "Bot: 9171258508:AAEl9SwVWKgyTZpXlww_o4bxN_rMCHPntAM",
      "MONEV_PASSWORD=RahasiaBanget123!",
      "</USER_REQUEST>",
      "<ADDITIONAL_METADATA>Active Document: d:\\projects\\Azra\\website-azra\\.env</ADDITIONAL_METADATA>",
    ].join("\n");

    const clean = redactSensitiveText(dirty);
    expect(clean).not.toContain("ghp_1234567890");
    expect(clean).not.toContain("eyJhbGci");
    expect(clean).not.toContain("AAEl9SwVWKgy");
    expect(clean).not.toContain("RahasiaBanget123!");
    expect(clean).not.toContain("ADDITIONAL_METADATA");
    expect(clean).toContain("[REDACTED_GH_TOKEN]");
    expect(clean).toContain("[REDACTED_JWT]");
    expect(clean).toContain("[REDACTED_TG_TOKEN]");
    expect(clean).toContain("MONEV_PASSWORD=[REDACTED]");
  });

  it("mem-parse transcript.jsonl user saja (abaikan subagent & GENERIC) dan mengekstrak projectTag", () => {
    const lines = [
      JSON.stringify({
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-12-28T02:00:00Z", // 09:00 WIB
        content:
          "<USER_REQUEST>\nLanjutkan desain UI Kiosk lobi RS Azra ke layout landscape\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nActive Document: d:\\projects\\Azra\\kiosk-rs-azra.figcraft\n</ADDITIONAL_METADATA>",
      }),
      JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "GENERIC",
        created_at: "2026-12-28T02:01:00Z",
        content: "RAW TOOL OUTPUT SECRET=abc123",
      }),
      JSON.stringify({
        step_index: 2,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-28T02:05:00Z",
        content: "Seluruh 6 frame kiosk landscape 1920x1080 sudah selesai dirapikan.",
      }),
    ];

    const parsed = parseAntigravityTranscriptLines({
      conversationId: "7aa92147-75d3-46de-b309-1993f8cc6a25",
      lines,
      targetDateStr: "2026-12-28",
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.projectTag).toBe("kiosk-rs-azra");
    expect(parsed?.turnCount).toBe(1);
    expect(parsed?.activities[0].userSummary).toContain("desain UI Kiosk");
    expect(parsed?.activities[0].assistantSummary).toContain("6 frame kiosk");
    expect(JSON.stringify(parsed)).not.toContain("RAW TOOL OUTPUT");
  });

  it("menggabungkan Commit GitHub + Aktivitas Antigravity secara kronologis pada prompt Gemini", async () => {
    let capturedPrompt = "";
    const mockAi: GenAiClientLike = {
      models: {
        generateContent: async ({ contents }) => {
          capturedPrompt = String(contents);
          return {
            text: JSON.stringify({
              activity_log:
                "Hari ini saya melanjutkan perancangan ulang tampilan kiosk lobi RS Azra lalu merapikan tampilan filter jadwal dokter pada aplikasi website-azra.",
              lesson_learned:
                "Saya belajar menyelaraskan konsistensi antarmuka antara layar sentuh kiosk dan portal web agar pengalaman pasien lebih nyaman digunakan.",
              obstacles:
                "Sempat perlu penyesuaian jarak elemen agar tidak terpotong di berbagai ukuran layar, namun sudah teratasi setelah pengecekan ulang secara menyeluruh.",
            }),
          };
        },
      },
    };

    await generateNaturalLogbookDraft(
      {
        mode: "COMMIT_PLUS_EXTRA",
        dateStr: "2026-12-28",
        commits: [
          {
            repoFullName: "Ahmadr127/website-azra",
            repoAlias: "website-azra",
            branchesTouched: ["dev-resky"],
            commits: [
              {
                sha: "abcdef1",
                shortSha: "abcdef1",
                message: "fix: rapikan filter jadwal dokter",
                committedAtIso: "2026-12-28T06:00:00Z", // 13:00 WIB
                committedAtWib: "13:00 WIB",
                branches: ["dev-resky"],
                changedAreas: [],
              },
            ],
          },
        ],
        antigravityNotes: [
          {
            id: "n1",
            date: "2026-12-28",
            conversationId: "conv-1",
            projectTag: "kiosk-rs-azra",
            title: "Desain Kiosk",
            turnCount: 1,
            isExcluded: false,
            lastMessageAt: "2026-12-28T02:05:00Z",
            syncedAt: "2026-12-28T02:10:00Z",
            activities: [
              {
                timeIso: "2026-12-28T02:00:00Z", // 09:00 WIB (lebih awal dari commit!)
                timeWib: "09:00 WIB",
                userSummary: "Lanjut desain UI Kiosk lobi RS Azra",
                assistantSummary: "6 frame kiosk selesai dirapikan",
              },
            ],
          },
        ],
      },
      mockAi,
    );

    const idxKiosk = capturedPrompt.indexOf("Lanjut desain UI Kiosk");
    const idxCommit = capturedPrompt.indexOf("fix: rapikan filter jadwal dokter");
    expect(idxKiosk).toBeGreaterThan(-1);
    expect(idxCommit).toBeGreaterThan(idxKiosk);
  });
});
