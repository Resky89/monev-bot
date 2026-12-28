/**
 * Smoke test koneksi LIVE ke server monev-api.maganghub.kemnaker.go.id
 * dalam mode 100% READ-ONLY (hard-block semua POST/PUT absensi).
 *
 * Jalankan: npm run test:monev-readonly
 */
import { MonevClient } from "@/lib/monev/client";
import { performAutomatedMonevLogin } from "@/lib/monev/oauth-login";
import { InMemoryMonevSessionStore } from "@/lib/monev/session-repo";

function createReadOnlyGuardedFetch(baseFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const urlStr = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();

    const isAttendanceWrite =
      method !== "GET" &&
      (urlStr.includes("/attendances") || urlStr.includes("/daily-logs"));

    if (isAttendanceWrite) {
      throw new Error(
        `[HARD-GUARD BLOCKED] Percobaan ${method} ke ${urlStr} diblokir oleh mode read-only!`,
      );
    }

    return baseFetch(input, init);
  };
}

async function main() {
  const username =
    process.env.MONEV_EMAIL?.trim() || process.env.MONEV_USERNAME?.trim();
  const password = process.env.MONEV_PASSWORD?.trim();

  if (!username || !password) {
    console.error(
      "Harap set MONEV_EMAIL dan MONEV_PASSWORD di environment untuk uji live read-only.",
    );
    process.exit(1);
  }

  const guardedFetch = createReadOnlyGuardedFetch(fetch);
  console.log("[1/4] Menguji OAuth2 login read-only ke SIAPkerja -> Monev...");

  const login = await performAutomatedMonevLogin({
    username,
    password,
    config: {
      apiBaseUrl: "https://monev-api.maganghub.kemnaker.go.id/api/v1",
      appOrigin: "https://monev.maganghub.kemnaker.go.id",
      ssoOrigin: "https://account.kemnaker.go.id",
    },
    fetchImpl: guardedFetch,
  });

  if (login.status !== "SUCCESS") {
    console.log("Hasil login:", login.status, login.reason);
    process.exit(login.status === "NEEDS_BROWSER_CALLBACK" ? 0 : 1);
  }

  const store = new InMemoryMonevSessionStore({
    accessToken: login.accessToken,
    refreshToken: login.refreshToken,
    cookieJar: login.cookieJar,
    frontendBuildId: login.frontendBuildId,
    sessionStatus: "ACTIVE",
  });

  const client = new MonevClient({
    store,
    fetchImpl: guardedFetch,
    config: { dryRun: true },
  });

  console.log("[2/4] Mengambil profil peserta (GET /users/me)...");
  const profile = await client.getParticipantProfile();
  console.log("  -> Peserta:", profile.name, "| Instansi:", profile.internship_company);

  console.log("[3/4] Mengecek status hari ini (GET /users/me/home)...");
  const home = await client.getTodayHomeStatus();
  console.log("  -> Tanggal:", home.date, "| has_attendance:", home.has_attendance);

  console.log("[4/4] Mengecek survei pemblokir (GET /surveys)...");
  const blocking = await client.getBlockingSurveys();
  console.log("  -> Blocking surveys:", blocking.length);
  console.log("✅ Verifikasi live read-only selesai tanpa menyentuh absensi hari ini.");
}

main().catch((err) => {
  console.error("Smoke test gagal:", err);
  process.exit(1);
});
