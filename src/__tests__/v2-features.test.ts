import { describe, expect, it } from "vitest";
import {
  type GenAiClientLike,
  transcribeTelegramVoiceNote,
} from "@/lib/gemini/logbook-generator";
import { MonevClient } from "@/lib/monev/client";
import { InMemoryMonevSessionStore } from "@/lib/monev/session-repo";
import type { TelegramApiTransport } from "@/lib/telegram/client";
import {
  type BotDependencies,
  handleTelegramCallback,
  handleTelegramMessage,
} from "@/lib/telegram/handlers";
import { runAttendanceReminder } from "@/lib/telegram/reminder-service";
import { InMemoryPendingStateStore } from "@/lib/telegram/state-store";
import { MockMonevServer } from "./mocks/mock-monev-server";

function createSpyTransport() {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const transport: TelegramApiTransport = {
    async callApi<T = unknown>(
      method: string,
      body: Record<string, unknown>,
    ): Promise<T> {
      calls.push({ method, body });
      return { message_id: calls.length } as T;
    },
  };
  return { calls, transport };
}

const SAMPLE_DRAFT = {
  activity_log:
    "Hari ini saya merapikan tampilan filter jadwal dokter dan menguji ulang alur pemesanan pada tampilan mobile serta desktop agar lebih konsisten.",
  lesson_learned:
    "Saya belajar pentingnya melakukan pengecekan lintas ukuran layar dan memastikan data tervalidasi rapi sebelum dikirim ke layanan backend.",
  obstacles:
    "Sempat ada penyesuaian minor pada posisi tombol di layar kecil, namun sudah selesai diperbaiki dan diuji ulang hingga berjalan lancar.",
};

describe("Upgrade v2: /menu, /riwayat, /revisi, Voice Note, & Snooze Reminder", () => {
  function setupDeps(server: MockMonevServer, dryRun = false) {
    const token = server.issueJwt(21600);
    server.activeAccessTokens.add(token);
    const sessionStore = new InMemoryMonevSessionStore({
      accessToken: token,
      sessionStatus: "ACTIVE",
      frontendBuildId: server.buildId,
    });
    const stateStore = new InMemoryPendingStateStore();
    const { calls, transport } = createSpyTransport();
    const monevClient = new MonevClient({
      store: sessionStore,
      fetchImpl: server.createFetch(),
      config: { dryRun },
    });

    const snoozed: Array<{ date: string; until: string }> = [];
    const deps: BotDependencies = {
      sessionStore,
      stateStore,
      monevClient,
      transport,
      listRepos: async () => [],
      addRepo: async () => {
        throw new Error("unused");
      },
      toggleRepo: async () => null,
      deleteRepo: async () => null,
      verifyRepo: async () => ({ ok: true, fullName: "a/b" }),
      fetchCommits: async () => [],
      generateDraft: async () => SAMPLE_DRAFT,
      recordAttendanceLog: async () => {},
      hasLocalSubmitted: async () => false,
      transcribeVoice: async () =>
        "Hari ini saya melanjutkan desain tampilan kiosk lobi RS Azra dan diskusi dengan mentor.",
      snoozeReminder: async (date, until) => {
        snoozed.push({ date, until });
      },
    };

    return { deps, calls, snoozed, monevClient, transport };
  }

  it("menampilkan Dashboard 2-Kolom pada /menu dan rekap bulanan pada /riwayat", async () => {
    const server = new MockMonevServer();
    const { deps, calls } = setupDeps(server);

    await handleTelegramMessage(
      { messageId: 1, chatId: "123", text: "/menu" },
      deps,
    );
    const menuMsg = calls.find((c) => c.method === "sendMessage");
    expect(String(menuMsg?.body.text)).toContain("Monev MagangHub Assistant");

    await handleTelegramMessage(
      { messageId: 2, chatId: "123", text: "/riwayat" },
      deps,
    );
    const riwayatMsg = calls.filter((c) => c.method === "sendMessage").at(-1);
    expect(String(riwayatMsg?.body.text)).toContain("Rekap Kehadiran");
    expect(String(riwayatMsg?.body.text)).toContain("Hadir Approved: <b>1</b>");
  });

  it("mendeteksi logbook NEEDS_REVISION di /revisi dan mengirim perbaikan ke PUT /daily-logs/{id}", async () => {
    const server = new MockMonevServer();
    server.dailyLogsData.push({
      id: 555111,
      date: "2026-12-26",
      activity_log: "Isian lama yang terlalu singkat dan perlu dilengkapi.",
      lesson_learned: "Pembelajaran lama.",
      obstacles: "Kendala lama.",
      state: "NEEDS_REVISION",
      reviewer_notes: "Mohon jelaskan lebih detail hasil pengujian mobile.",
    });

    const { deps, calls } = setupDeps(server, false);

    await handleTelegramMessage(
      { messageId: 1, chatId: "123", text: "/revisi" },
      deps,
    );
    const revMsg = calls.find((c) => c.method === "sendMessage");
    expect(String(revMsg?.body.text)).toContain("Mohon jelaskan lebih detail");

    // Klik "Buat Draf Revisi"
    await handleTelegramCallback(
      {
        callbackQueryId: "cb-rev",
        chatId: "123",
        messageId: 1,
        data: "revlog:555111:2026-12-26",
      },
      deps,
    );

    const previewEdit = calls
      .filter((c) => c.method === "editMessageText")
      .at(-1);
    const kb = (
      previewEdit?.body.reply_markup as {
        inline_keyboard: Array<Array<{ callback_data: string }>>;
      }
    ).inline_keyboard;
    const submitRevData = kb[0][0].callback_data;
    expect(submitRevData).toMatch(/^subrev:/);

    // Klik "Kirim Revisi ke MagangHub"
    await handleTelegramCallback(
      {
        callbackQueryId: "cb-subrev",
        chatId: "123",
        messageId: 1,
        data: submitRevData,
      },
      deps,
    );

    expect(server.reviseLogCallCount).toBe(1);
    expect(server.lastSubmittedPayload?.state).toBe("REVISION_SUBMITTED");
  });

  it("mentranskrip Voice Note via Gemini multimodal dan langsung menghasilkan preview Mode 3", async () => {
    const mockAi: GenAiClientLike = {
      models: {
        generateContent: async () => ({
          text: "Hari ini saya mengerjakan desain kiosk rumah sakit dan merapikan layout.",
        }),
      },
    };
    const transcript = await transcribeTelegramVoiceNote(
      { base64Audio: "T2dnUw==", mimeType: "audio/ogg" },
      mockAi,
    );
    expect(transcript).toContain("desain kiosk");

    const server = new MockMonevServer();
    const { deps, calls } = setupDeps(server, true);

    await handleTelegramCallback(
      {
        callbackQueryId: "cb-m3",
        chatId: "123",
        messageId: 1,
        data: "mode:MANUAL_ONLY:2026-12-28",
      },
      deps,
    );

    await handleTelegramMessage(
      {
        messageId: 2,
        chatId: "123",
        text: "",
        voice: { fileId: "voice-file-1", mimeType: "audio/ogg", duration: 12 },
      },
      deps,
    );

    const sentTexts = calls
      .filter((c) => c.method === "sendMessage")
      .map((c) => String(c.body.text));
    expect(sentTexts.some((t) => t.includes("Transkrip Voice Note"))).toBe(true);
    expect(sentTexts.some((t) => t.includes("Preview Absensi"))).toBe(true);
  });

  it("Snooze Reminder: menunda pengingat sampai jam 17:00 WIB dan kembali aktif setelahnya", async () => {
    const server = new MockMonevServer();
    const { deps, snoozed, monevClient, transport } = setupDeps(server, true);

    await handleTelegramCallback(
      {
        callbackQueryId: "cb-snz",
        chatId: "123",
        messageId: 1,
        data: "snooze:2026-12-28:17",
      },
      deps,
    );
    expect(snoozed[0]?.until).toBe("2026-12-28T17:00:00+07:00");

    // Jam 14:00 WIB (07:00 UTC) -> harus SKIPPED karena snooze sampai 17:00 WIB
    const res14 = await runAttendanceReminder({
      now: new Date("2026-12-28T07:00:00Z"),
      chatId: "123",
      monevClient,
      transport,
      getSnoozedUntil: async () => "2026-12-28T17:00:00+07:00",
      getLastRemindedAt: async () => null,
    });
    expect(res14.action).toBe("SKIPPED");
    expect(res14.reason).toContain("snooze");

    // Jam 18:00 WIB (11:00 UTC) -> sudah lewat 17:00 WIB -> SENT
    const res18 = await runAttendanceReminder({
      now: new Date("2026-12-28T11:00:00Z"),
      chatId: "123",
      monevClient,
      transport,
      listRepos: async () => [],
      fetchCommits: async () => [],
      getSnoozedUntil: async () => "2026-12-28T17:00:00+07:00",
      getLastRemindedAt: async () => null,
      markReminded: async () => {},
    });
    expect(res18.action).toBe("SENT");
  });
});
