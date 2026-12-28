import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Monev MagangHub Bot API",
  description: "Telegram Webhook & REST API untuk otomatisasi absensi MagangHub Kemnaker.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: 32, background: "#09090b", color: "#fafafa" }}>
        {children}
      </body>
    </html>
  );
}
