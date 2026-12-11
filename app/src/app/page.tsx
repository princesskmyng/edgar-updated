import { redirect } from "next/navigation";
import { listCompanies } from "@/lib/data";

export const dynamic = "force-dynamic";

export default function Home() {
  const cs = listCompanies();
  redirect(`/${cs[0]?.ticker ?? "AAPL"}/income-statement`);
}
