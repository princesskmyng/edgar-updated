import { redirect } from "next/navigation";
import { listCompanies } from "@/lib/data";
import { dbExists } from "@/lib/db";
import { SetupNeeded } from "@/components/SetupNeeded";

export const dynamic = "force-dynamic";

export default function Home() {
  if (!dbExists()) return <SetupNeeded />;
  const cs = listCompanies();
  redirect(`/${cs[0]?.ticker ?? "AAPL"}/income-statement`);
}
