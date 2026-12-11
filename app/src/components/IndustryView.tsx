"use client";
import type { CompanyData } from "@/lib/types";
import { Toolbar } from "./Prefs";
import { NotesTable, type NRow } from "./NotesTable";
import type { FUnit } from "./fields";

type Ind = { sections: { id: string; label: string; items: { label: string; unit: string; unitLabel: string; rows: { label: string; level: number; A: (number | null)[]; Q: (number | null)[]; srcA?: any[]; srcQ?: any[] }[] }[] }[] };
const U: Record<string, FUnit> = { usd: "usd", pct: "pct", count: "num", raw: "num" };

export function IndustryView({ d, ind }: { d: CompanyData; ind: Ind | null }) {
  if (!ind || !ind.sections.length) {
    return <><Toolbar title="Industry Specific" showSplit={false} /><div className="note">None of the tracked disclosures are tagged in this company&apos;s filings.</div></>;
  }
  const rows: NRow[] = [];
  for (const s of ind.sections) {
    rows.push({ key: `s_${s.id}`, label: s.label, style: "hdr" });
    s.items.forEach((it, n) => {
      if (!it.rows.some((r) => r.level === 0)) rows.push({ key: `${s.id}|${n}|h`, label: it.label, style: "itemhdr", unitLabel: it.unitLabel });
      it.rows.forEach((r, k) => {
        const total = r.level === 0;
        rows.push({
          key: `${s.id}|${n}|${k}`, label: total ? it.label : r.label, chartLabel: total ? it.label : `${it.label} – ${r.label}`,
          style: total ? "item" : "sub", unit: U[it.unit] || "num", unitLabel: it.unitLabel, A: r.A, Q: r.Q, srcA: r.srcA, srcQ: r.srcQ,
        });
      });
    });
  }
  return (
    <>
      <Toolbar title="Industry Specific" showSplit={false} />
      <div className="units">Disclosures tagged in the notes: backlog, stores, oil &amp; gas, inventory, pensions and others. A section shows only when the company tags it.
        Metrics that appear only in MD&amp;A text (same-store sales, subscribers, units) are not in XBRL.</div>
      <NotesTable d={d} rows={rows} />
      <div className="legendnote"><span>Click a name to chart it · click a number for its XBRL source</span><span>Breakdowns (indented) are as tagged by the company and may not add to the total</span></div>
    </>
  );
}
