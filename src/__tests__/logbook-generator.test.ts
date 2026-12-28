import { describe, expect, it } from "vitest";
import {
  type GenAiClientLike,
  generateNaturalLogbookDraft,
} from "@/lib/gemini/logbook-generator";

describe("Gemini Natural Logbook Generator (3 Modes & Self-Correction)", () => {
  it("melakukan self-correction retry bila respons AI pertama < 105 karakter", async () => {
    let calls = 0;
    const mockAi: GenAiClientLike = {
      models: {
        generateContent: async () => {
          calls++;
          if (calls === 1) {
            return {
              text: JSON.stringify({
                activity_log: "Terlalu pendek.",
                lesson_learned: "Pendek.",
                obstacles: "Pendek.",
              }),
            };
          }
          return {
            text: JSON.stringify({
              activity_log:
                "Hari ini saya melanjutkan pengerjaan fitur filter tanggal pada aplikasi website-azra di branch pengembangan serta merapikan alur tampilan jadwal dokter agar lebih nyaman di mobile.",
              lesson_learned:
                "Dari pengerjaan hari ini saya belajar cara menyinkronkan komponen filter tanggal dengan state daftar dokter supaya tidak terjadi konflik saat pengguna berpindah filter.",
              obstacles:
                "Sempat ada kendala kecil saat menyesuaikan format tanggal antar komponen, namun sudah teratasi setelah dicek ulang dan dites kembali pada tampilan desktop maupun mobile.",
            }),
          };
        },
      },
    };

    const draft = await generateNaturalLogbookDraft(
      {
        mode: "COMMIT_ONLY",
        dateStr: "2026-12-28",
        commits: [
          {
            repoFullName: "Ahmadr127/website-azra",
            repoAlias: "website-azra",
            branchesTouched: ["dev-resky"],
            commits: [
              {
                sha: "1234567",
                shortSha: "1234567",
                message: "feat: tambah filter tanggal",
                committedAtIso: "2026-12-28T03:00:00Z",
                committedAtWib: "10:00 WIB",
                branches: ["dev-resky"],
                changedAreas: ["jadwal"],
              },
            ],
          },
        ],
      },
      mockAi,
    );

    expect(calls).toBe(2);
    expect(draft.activity_log.length).toBeGreaterThanOrEqual(105);
    expect(draft.lesson_learned.length).toBeGreaterThanOrEqual(105);
    expect(draft.obstacles.length).toBeGreaterThanOrEqual(105);
  });

  it("mendukung Mode 3 (MANUAL_ONLY) tanpa commit dan mengembalikan 3 kolom valid", async () => {
    let capturedContents = "";
    const mockAi: GenAiClientLike = {
      models: {
        generateContent: async ({ contents }) => {
          capturedContents = contents;
          return {
            text: JSON.stringify({
              activity_log:
                "Hari ini saya melanjutkan perancangan ulang antarmuka Kiosk pendaftaran lobi RS Azra di FigCraft dengan fokus pada keterbacaan tombol dan alur pasien.",
              lesson_learned:
                "Saya jadi lebih memahami cara menyusun hierarki informasi di layar sentuh berukuran besar agar pasien dari berbagai usia bisa langsung paham tanpa kebingungan.",
              obstacles:
                "Sempat butuh beberapa kali penyesuaian ukuran jarak antar kartu menu agar tetap proporsional di rasio layar landscape dan tidak terpotong saat dilihat.",
            }),
          };
        },
      },
    };

    const draft = await generateNaturalLogbookDraft(
      {
        mode: "MANUAL_ONLY",
        dateStr: "2026-12-28",
        commits: [],
        extraNotes: "Desain UI Kiosk lobi RS Azra di FigCraft",
      },
      mockAi,
    );

    expect(capturedContents).toContain("KEGIATAN HARI INI (TANPA COMMIT)");
    expect(draft.activity_log).toContain("Kiosk");
  });
});
