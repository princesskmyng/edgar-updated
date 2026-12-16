import { notFound } from "next/navigation";
import { getChangeLog, getCompany, getExtras, getPeerData, listCompanies } from "@/lib/data";
import { dbExists } from "@/lib/db";
import { SetupNeeded } from "@/components/SetupNeeded";
import { NavPane, Shell } from "@/components/NavPane";
import { VIEWS, PEER_LINES } from "@/lib/views";
import { StatementView } from "@/components/StatementView";
import { RatiosView } from "@/components/RatiosView";
import { PeersView } from "@/components/PeersView";
import { ChecksView } from "@/components/ChecksView";
import { ChangeLogView } from "@/components/ChangeLogView";
import { SegmentsView } from "@/components/SegmentsView";
import { IndustryView } from "@/components/IndustryView";

export const dynamic = "force-dynamic";

const STATEMENTS: Record<string, ["IS" | "BS" | "CF", string]> = {
  "income-statement": ["IS", "Income Statement"],
  "balance-sheet": ["BS", "Balance Sheet"],
  "cash-flow": ["CF", "Cash Flow"],
};

export default async function ViewPage({ params }: { params: Promise<{ ticker: string; view: string }> }) {
  if (!dbExists()) return <SetupNeeded />;
  const { ticker: t, view } = await params;
  const ticker = t.toUpperCase();
  if (!VIEWS.some((g) => g.items.some(([k]) => k === view))) notFound();
  const companies = listCompanies();
  const nav = <NavPane companies={companies} ticker={ticker} view={view} />;
  let body: React.ReactNode;
  if (view === "peers") {
    body = <PeersView ticker={ticker} peers={getPeerData(PEER_LINES)} />;
  } else if (view === "changes") {
    const d = getCompany(ticker);
    if (!d) notFound();
    const changes = getChangeLog(ticker).map((row) => ({ ...row }));
    body = <ChangeLogView rows={changes} corrections={d.corrections} />;
  } else {
    const d = getCompany(ticker);
    if (!d) notFound();
    if (STATEMENTS[view]) body = <StatementView d={d} st={STATEMENTS[view][0]} title={STATEMENTS[view][1]} />;
    else if (view === "ratios") body = <RatiosView d={d} />;
    else if (view === "segments") body = <SegmentsView d={d} seg={getExtras(ticker, "segments")} />;
    else if (view === "industry") body = <IndustryView d={d} ind={getExtras(ticker, "industry")} />;
    else body = <ChecksView d={d} />;
  }
  return <Shell nav={nav}>{body}</Shell>;
}
