import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "EDGAR Financials", description: "Company financials from SEC EDGAR XBRL" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body><div className="strip" />{children}</body>
    </html>
  );
}
