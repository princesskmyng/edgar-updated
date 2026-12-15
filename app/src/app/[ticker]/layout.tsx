import { notFound } from "next/navigation";
import { listCompanies } from "@/lib/data";
import { dbExists } from "@/lib/db";
import { SetupNeeded } from "@/components/SetupNeeded";
import { CompanyHeader } from "@/components/CompanyHeader";
import { PrefsProvider } from "@/components/Prefs";

export const dynamic = "force-dynamic";

export default async function CompanyLayout({ children, params }: { children: React.ReactNode; params: Promise<{ ticker: string }> }) {
  if (!dbExists()) return <SetupNeeded />;
  const { ticker } = await params;
  const c = listCompanies().find((x) => x.ticker === ticker.toUpperCase());
  if (!c) notFound();
  return (
    <PrefsProvider>
      <CompanyHeader c={c} />
      {children}
    </PrefsProvider>
  );
}
