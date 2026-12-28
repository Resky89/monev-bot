import { describe, expect, it } from "vitest";
import { MonevApiError, MonevClient } from "@/lib/monev/client";
import { InMemoryMonevSessionStore } from "@/lib/monev/session-repo";
import { MockMonevServer } from "./mocks/mock-monev-server";

const VALID_TEXT_120 =
  "Hari ini saya mengerjakan penyesuaian tampilan jadwal dokter pada aplikasi web agar lebih rapi di perangkat mobile dan desktop.";

describe("Monev Submit Contract & MONEV_DRY_RUN Safety Guard", () => {
  async function createAuthenticatedClient(
    server: MockMonevServer,
    dryRun: boolean,
  ) {
    const token = server.issueJwt(21600);
    server.activeAccessTokens.add(token);
    const store = new InMemoryMonevSessionStore({
      accessToken: token,
      sessionStatus: "ACTIVE",
      frontendBuildId: server.buildId,
    });
    return new MonevClient({
      store,
      fetchImpl: server.createFetch(),
      config: { dryRun },
    });
  }

  it("MONEV_DRY_RUN=true: memvalidasi payload penuh tetapi TIDAK mengirim POST ke server Monev", async () => {
    const server = new MockMonevServer();
    const client = await createAuthenticatedClient(server, true);

    const res = await client.submitPresentWithDailyLog({
      date: server.todayDate,
      activity_log: VALID_TEXT_120,
      lesson_learned: VALID_TEXT_120,
      obstacles: VALID_TEXT_120,
      latitude: -6.579,
      longitude: 106.807,
    });

    expect(res.dryRun).toBe(true);
    expect(res.attendanceId).toBeNull();
    expect(server.submitPresentCallCount).toBe(0);
    expect(server.hasAttendance).toBe(false);
  });

  it("menolak teks di bawah 100 karakter sebelum memanggil API", async () => {
    const server = new MockMonevServer();
    const client = await createAuthenticatedClient(server, false);

    await expect(
      client.submitPresentWithDailyLog({
        date: server.todayDate,
        activity_log: "Terlalu pendek",
        lesson_learned: VALID_TEXT_120,
        obstacles: VALID_TEXT_120,
      }),
    ).rejects.toThrow(MonevApiError);

    expect(server.submitPresentCallCount).toBe(0);
  });

  it("Live mode ke Mock Monev Server: mengirim POST /attendances/with-daily-log dan mengubah has_attendance menjadi true", async () => {
    const server = new MockMonevServer();
    const client = await createAuthenticatedClient(server, false);

    const res = await client.submitPresentWithDailyLog({
      date: server.todayDate,
      activity_log: VALID_TEXT_120,
      lesson_learned: VALID_TEXT_120,
      obstacles: VALID_TEXT_120,
      latitude: -6.579,
      longitude: 106.807,
    });

    expect(res.dryRun).toBe(false);
    expect(res.attendanceId).toBe(99887766);
    expect(server.submitPresentCallCount).toBe(1);
    expect(server.lastSubmittedPayload?.status).toBe("PRESENT");

    const homeAfter = await client.getTodayHomeStatus();
    expect(homeAfter.has_attendance).toBe(true);
  });

  it("Live mode ke Mock Monev Server: mendukung pengajuan izin ON_LEAVE ke POST /attendances", async () => {
    const server = new MockMonevServer();
    const client = await createAuthenticatedClient(server, false);

    const res = await client.submitLeaveAttendance({
      date: server.todayDate,
      leave_reason: VALID_TEXT_120,
      participant_id: server.participantId,
    });

    expect(res.dryRun).toBe(false);
    expect(res.attendanceId).toBe(99887767);
    expect(server.submitLeaveCallCount).toBe(1);
    expect(server.lastSubmittedPayload?.participant_id).toBe(server.participantId);
  });
});
