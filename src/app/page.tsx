export default function HomePage() {
  const isDryRun = process.env.MONEV_DRY_RUN !== "false";

  return (
    <main style={{ maxWidth: 680, margin: "0 auto", lineHeight: 1.6 }}>
      <h1 style={{ fontSize: 24, marginBottom: 8 }}>Monev MagangHub Bot &amp; REST API</h1>
      <p style={{ color: "#a1a1aa", marginBottom: 24 }}>
        Service aktif untuk Telegram Webhook, pembacaan commit seluruh branch GitHub,
        generator logbook natural (Gemini AI), dan reminder otomatis Senin–Sabtu (08:00–23:00 WIB).
      </p>

      <div style={{ padding: 16, borderRadius: 12, border: "1px solid #27272a", background: "#18181b" }}>
        <p style={{ margin: 0 }}>
          Mode Keamanan Submit: <strong>{isDryRun ? "DRY-RUN (Simulasi Aman)" : "LIVE"}</strong>
        </p>
      </div>
    </main>
  );
}
