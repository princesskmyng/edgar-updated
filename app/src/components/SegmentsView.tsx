"use client";
import { useState } from "react";
import type { CompanyData } from "@/lib/types";
import { Toolbar, usePrefs } from "./Prefs";
import { NotesTable, type NRow } from "./NotesTable";

type SegRow = { key: string; label: string; kind: string; A: (number | null)[]; Q: (number | null)[]; srcA?: any[]; srcQ?: any[] };
type Seg = { views: { axis: string; label: string; total: boolean; metrics: { id: string; label: string; rows: SegRow[] }[] }[]; checks: { period: string; freq: string; view: string; msg: string }[] };

export function SegmentsView({ d, seg }: { d: CompanyData; seg: Seg | null }) {
  const { prefs } = usePrefs();
  const [v, setV] = useState(0);
  if (!seg || !seg.views.length) {
    return <><Toolbar title="Segments" showSplit={false} /><div className="note">No segment data is tagged in this company's filings.</div></>;
  }
  const view = seg.views[Math.min(v, seg.views.length - 1)];
  const rows: NRow[] = [];
  for (const met of view.metrics) {
    rows.push({ key: `h_${met.id}`, label: met.label, style: "hdr" });
    for (const r of met.rows) {
      rows.push({
        key: `${met.id}|${r.key}`, label: r.label, chartLabel: `${r.label} – ${met.label}`, unit: "usd",
        style: r.kind === "total" || r.kind === "consol" ? "bold" : r.kind === "recon" ? "muted" : undefined,
        A: r.A, Q: r.Q, srcA: r.srcA, srcQ: r.srcQ,
      });
    }
  }
  const checks = seg.checks.filter((c) => c.view === view.label && c.freq === prefs.freq);
  return (
    <>
      <Toolbar title="Segments" showSplit={false}>
        <span className="seg">
          {seg.views.map((x, k) => <button key={x.axis} className={x === view ? "on" : ""} onClick={() => setV(k)}>{x.label}</button>)}
        </span>
      </Toolbar>
      <div className="units">USD millions. Segment names are the company&apos;s own labels from each filing; renamed segments are joined into one history.
        Notes were not fully tagged before about FY2011, so early years are thin.</div>
      <NotesTable d={d} rows={rows} />
      <div className="legendnote"><span>Click a name to chart it · click a number for its XBRL source</span>
        {view.total && <span>Corporate, eliminations &amp; other = consolidated less the sum of segments</span>}</div>
      {checks.length > 0 && (
        <div className="note" style={{ marginTop: 10 }}>
          <b>Segment checks:</b> {checks.slice(0, 8).map((c) => `${c.period}: ${c.msg}`).join(" · ")}{checks.length > 8 ? ` · and ${checks.length - 8} more` : ""}
        </div>
      )}
    </>
  );
}
