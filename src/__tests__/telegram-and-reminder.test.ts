import { describe, expect, it } from "vitest";
import type { TrackedRepo } from "@/domain/types";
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

describe("Telegram Bot 3 Mode Preview, Submit Atomic Lock, & Reminder Window", () => {
  it("alur lengkap /absen -> Mode 3 (Tanpa Commit) -> Preview -> Simulasi Dry-Run + anti double-submit", async () => {
    const server = new MockMonevServer();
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
      config: { dryRun: true },
    });

    const repos: TrackedRepo[] = [
      {
        id: "r1",
        owner: "Ahmadr127",
        name: "website-azra",
        fullName: "Ahmadr127/website-azra",
        alias: "website-azra",
        isActive: true,
        createdAt: "2026-12-28T00:00:00Z",
      },
    ];

    const recordedLogs: Array<{ date: string; isDryRun: boolean }> = [];
    const deps: BotDependencies = {
      sessionStore,
      stateStore,
      monevClient,
      transport,
      listRepos: async () => repos,
      addRepo: async (i) => ({ ...repos[0], fullName: i.repo }),
      toggleRepo: async () => repos[0],
      deleteRepo: async () => repos[0],
      verifyRepo: async (o, n) => ({ ok: true, fullName: `${o}/${n}` }),
      fetchCommits: async () => [],
      generateDraft: async () => ({
        activity_log:
          "Hari ini saya menyusun desain antarmuka Kiosk lobi RS Azra menggunakan FigCraft dan merapikan komponen navigasi agar mudah disentuh pengguna.",
        lesson_learned:
          "Saya belajar menentukan ukuran target sentuh dan kontras teks yang nyaman dibaca dari jarak berdiri pada layar kiosk rumah sakit.",
        obstacles:
          "Sempat perlu beberapa penyesuaian posisi kartu menu di layar landscape agar semua informasi utama langsung terlihat tanpa scroll.",
      }),
      recordAttendanceLog: async (e) => {
        recordedLogs.push({ date: e.date, isDryRun: e.isDryRun });
      },
    };

    // 1. User ketik /absen
    await handleTelegramMessage({ messageId: 1, chatId: "123", text: "/absen" }, deps);
    const launcherCall = calls.find((c) => c.method === "sendMessage");
    expect(String(launcherCall?.body.text)).toContain("BELUM ABSEN");

    // 2. User pilih Mode 3 (Tanpa Commit)
    await handleTelegramCallback(
      {
        callbackQueryId: "cb-1",
        chatId: "123",
        messageId: 1,
        data: "mode:MANUAL_ONLY:2026-12-28",
      },
      deps,
    );

    // 3. User ketik kegiatannya -> muncul PREVIEW
    await handleTelegramMessage(
      {
        messageId: 2,
        chatId: "123",
        text: "Desain UI Kiosk RS Azra di FigCraft",
      },
      deps,
    );

    const previewCall = calls
      .filter((c) => c.method === "sendMessage")
      .at(-1);
    expect(String(previewCall?.body.text)).toContain("Preview Absensi");

    const keyboard = (
      previewCall?.body.reply_markup as {
        inline_keyboard: Array<Array<{ callback_data: string }>>;
      }
    ).inline_keyboard;
    const submitCallbackData = keyboard[0][0].callback_data;

    // 4. User tekan Submit 2x berturut-turut (uji atomic lock + dryRun)
    await Promise.all([
      handleTelegramCallback(
        {
          callbackQueryId: "cb-2",
          chatId: "123",
          messageId: 2,
          data: submitCallbackData,
        },
        deps,
      ),
      handleTelegramCallback(
        {
          callbackQueryId: "cb-3",
          chatId: "123",
          messageId: 2,
          data: submitCallbackData,
        },
        deps,
      ),
    ]);

    expect(recordedLogs).toHaveLength(1);
    expect(recordedLogs[0].isDryRun).toBe(true);
    expect(server.submitPresentCallCount).toBe(0);
  });

  it("Reminder Senin-Sabtu 08:00-23:00 WIB: mengirim saat has_attendance=false, skip saat Minggu atau sudah absen", async () => {
    const server = new MockMonevServer({ initialHasAttendance: false });
    const token = server.issueJwt(21600);
    server.activeAccessTokens.add(token);
    const sessionStore = new InMemoryMonevSessionStore({
      accessToken: token,
      sessionStatus: "ACTIVE",
    });
    const client = new MonevClient({
      store: sessionStore,
      fetchImpl: server.createFetch(),
      config: { dryRun: true },
    });
    const { calls, transport } = createSpyTransport();

    // 1. Senin 10:00 WIB (03:00 UTC) & belum absen -> SENT
    const monday10Wib = new Date("2026-12-28T03:00:00Z");
    const res1 = await runAttendanceReminder({
      now: monday10Wib,
      chatId: "123",
      monevClient: client,
      transport,
      listRepos: async () => [],
      fetchCommits: async () => [],
      getLastRemindedAt: async () => null,
      markReminded: async () => {},
    });
    expect(res1.action).toBe("SENT");
    expect(calls.some((c) => c.method === "sendMessage")).toBe(true);

    // 2. Minggu 10:00 WIB -> SKIPPED
    const sunday10Wib = new Date("2026-12-27T03:00:00Z");
    const res2 = await runAttendanceReminder({
      now: sunday10Wib,
      chatId: "123",
      monevClient: client,
      transport,
    });
    expect(res2.action).toBe("SKIPPED");

    // 3. Senin 12:00 WIB tetapi sudah absen -> SKIPPED
    server.hasAttendance = true;
    const monday12Wib = new Date("2026-12-28T05:00:00Z");
    const res3 = await runAttendanceReminder({
      now: monday12Wib,
      chatId: "123",
      monevClient: client,
      transport,
    });
    expect(res3.action).toBe("SKIPPED");
    expect(res3.reason).toContain("has_attendance: true");

    // 4. Sudah kirim absensi via bot (submitted_at tercatat) -> SKIPPED langsung
    server.hasAttendance = false;
    const res4 = await runAttendanceReminder({
      now: monday12Wib,
      chatId: "123",
      monevClient: client,
      transport,
      hasLocalSubmitted: async () => true,
    });
    expect(res4.action).toBe("SKIPPED");
    expect(res4.reason).toContain("Sudah kirim absensi hari ini");
  });

  it("memblokir /absen dan /izin jika user sudah absen hari ini (has_attendance: true)", async () => {
    const server = new MockMonevServer({ initialHasAttendance: true });
    const token = server.issueJwt(21600);
    server.activeAccessTokens.add(token);

    const sessionStore = new InMemoryMonevSessionStore({
      accessToken: token,
      sessionStatus: "ACTIVE",
    });
    const stateStore = new InMemoryPendingStateStore();
    const { calls, transport } = createSpyTransport();
    const monevClient = new MonevClient({
      store: sessionStore,
      fetchImpl: server.createFetch(),
      config: { dryRun: false },
    });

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
      generateDraft: async () => ({
        activity_log: "",
        lesson_learned: "",
        obstacles: "",
      }),
      recordAttendanceLog: async () => {},
      hasLocalSubmitted: async () => false,
    };

    await handleTelegramMessage(
      { messageId: 10, chatId: "123", text: "/absen" },
      deps,
    );
    await handleTelegramMessage(
      { messageId: 11, chatId: "123", text: "/izin" },
      deps,
    );

    const messages = calls.filter((c) => c.method === "sendMessage");
    expect(messages).toHaveLength(2);
    expect(String(messages[0].body.text)).toContain("sudah absen hari ini");
    expect(messages[0].body.reply_markup).toBeUndefined();
    expect(String(messages[1].body.text)).toContain("sudah absen hari ini");
  });
});
