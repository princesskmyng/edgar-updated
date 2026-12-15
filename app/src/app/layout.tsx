import "./globals.css";
import type { Metadata } from "next";
import { dbExists } from "@/lib/db";
import { SetupNeeded } from "@/components/SetupNeeded";

export const metadata: Metadata = { title: "EDGAR Financials", description: "Company financials from SEC EDGAR XBRL" };
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body><div className="strip" />{dbExists() ? children : <SetupNeeded />}</body>
    </html>
  );
}
