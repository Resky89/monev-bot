/**
 * Sinkronisasi sesi MagangHub 1x dari IP laptop lokal ke Supabase
 * agar tidak perlu manual copy-paste URL callback di browser.
 *
 * Jalankan: npm.cmd run sync:session
 */
import { MonevClient } from "@/lib/monev/client";
import { performAutomatedMonevLogin } from "@/lib/monev/oauth-login";
import { SupabaseMonevSessionStore } from "@/lib/monev/session-repo";

async function main() {
  const username =
    process.env.MONEV_EMAIL?.trim() || process.env.MONEV_USERNAME?.trim();
  const password = process.env.MONEV_PASSWORD?.trim();

  if (!username || !password) {
    console.error("MONEV_EMAIL dan MONEV_PASSWORD belum diisi di .env");
    process.exit(1);
  }

  console.log("[1/3] Menjalankan login OAuth2 SIAPkerja dari IP lokal...");
  const login = await performAutomatedMonevLogin({
    username,
    password,
    config: {
      apiBaseUrl:
        process.env.MONEV_API_BASE_URL?.trim() ||
        "https://monev-api.maganghub.kemnaker.go.id/api/v1",
      appOrigin:
        process.env.MONEV_APP_ORIGIN?.trim() ||
        "https://monev.maganghub.kemnaker.go.id",
      ssoOrigin: "https://account.kemnaker.go.id",
    },
  });

  if (login.status !== "SUCCESS") {
    console.error(`Login otomatis gagal (${login.status}): ${login.reason}`);
    if (login.status === "NEEDS_BROWSER_CALLBACK") {
      console.error(
        "Cloudflare juga menantang IP lokal Anda. Gunakan opsi Copy as cURL dari Chrome DevTools Network (/users/me) lalu tempel ke /login di Telegram.",
      );
    }
    process.exit(1);
  }

  console.log("[2/3] Menyimpan sesi terenkripsi ke Supabase (Vercel siap pakai)...");
  const store = new SupabaseMonevSessionStore();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

  await store.saveSession({
    accessToken: login.accessToken,
    refreshToken: login.refreshToken,
    cookieJar: login.cookieJar,
    frontendBuildId: login.frontendBuildId,
    credentials: { username, password },
    accessTokenUpdatedAt: new Date().toISOString(),
    refreshTokenExpiresAt: new Date(Date.now() + thirtyDaysMs).toISOString(),
    sessionStatus: "ACTIVE",
  });

  console.log("[3/3] Memverifikasi profil & lokasi magang (read-only)...");
  const client = new MonevClient({ store, config: { dryRun: true } });
  const [profile, home] = await Promise.all([
    client.getParticipantProfile(),
    client.getTodayHomeStatus(),
  ]);

  console.log("✅ Sesi aktif tersimpan!");
  console.log(`   Peserta : ${profile.name} (${profile.internship_company ?? "-"})`);
  console.log(
    `   Lokasi  : ${profile.internship_location_latitude}, ${profile.internship_location_longitude}`,
  );
  console.log(
    `   Hari Ini: ${home.date} | has_attendance=${home.has_attendance}`,
  );
}

main().catch((err) => {
  console.error("Gagal sinkronisasi sesi:", err);
  process.exit(1);
});
