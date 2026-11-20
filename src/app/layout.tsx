import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Customer Agent",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Locale and direction become dynamic in Task 12 (i18n).
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
