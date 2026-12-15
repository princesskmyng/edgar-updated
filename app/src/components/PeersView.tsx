"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { fmt, monthName } from "@/lib/format";
import { growthPct } from "@/lib/calc";
import { onActivate } from "@/lib/a11y";
import { Chart } from "./Chart";


type Peer = { ticker: string; name: string; fye: string; byFy: Record<number, Record<string, number | null>> };
const COLS: { id: string; label: string; unit: "usd" | "pct" | "x"; f: (cur: Record<string, number | null>, prev?: Record<string, number | null>) => number | null }[] = [
  { id: "rev", label: "Revenue ($M)", unit: "usd", f: (c) => c.total_revenue ?? null },
  { id: "g", label: "Revenue Growth", unit: "pct", f: (c, p) => growthPct(c.total_revenue, p?.total_revenue) },
  { id: "gm", label: "Gross Margin", unit: "pct", f: (c) => r(c.gross_profit, c.total_revenue) },
  { id: "om", label: "Operating Margin", unit: "pct", f: (c) => r(c.op_income, c.total_revenue) },
  { id: "nm", label: "Net Margin", unit: "pct", f: (c) => r(c.net_income, c.total_revenue) },
  { id: "fcfm", label: "FCF Margin", unit: "pct", f: (c) => (c.cfo == null ? null : r(c.cfo + (c.capex || 0), c.total_revenue)) },
  { id: "rnd", label: "R&D % Revenue", unit: "pct", f: (c) => r(c.rnd, c.total_revenue) },
  { id: "roa", label: "ROA", unit: "pct", f: (c, p) => r(c.net_income, avg(c.total_assets, p?.total_assets)) },
  { id: "roe", label: "ROE", unit: "pct", f: (c, p) => r(c.net_income, avg(c.total_common_equity, p?.total_common_equity)) },
  { id: "de", label: "Debt / Equity", unit: "x", f: (c) => { const d = (c.st_borrowings || 0) + (c.curr_ltd || 0) + (c.lt_debt || 0); return c.total_common_equity ? d / c.total_common_equity : null; } },
];
function r(a?: number | null, b?: number | null) { return a == null || !b ? null : (a / b) * 100; }
function avg(a?: number | null, b?: number | null) { return a == null ? null : b == null ? a : (a + b) / 2; }

export function PeersView({ ticker, peers }: { ticker: string; peers: Peer[] }) {
  const years = useMemo(() => [...new Set(peers.flatMap((p) => Object.keys(p.byFy).map(Number)))].sort((a, b) => b - a), [peers]);
  const [fy, setFy] = useState<string>("latest");
  const [metric, setMetric] = useState("om");
  const rows = peers.map((p) => {
    const ys = Object.keys(p.byFy).map(Number).sort((a, b) => b - a);
    const y = fy === "latest" ? ys[0] : +fy;
    const cur = y != null ? p.byFy[y] : undefined, prev = y != null ? p.byFy[y - 1] : undefined;
    return { p, y: cur ? y : null, vals: Object.fromEntries(COLS.map((c) => [c.id, cur ? c.f(cur, prev) : null])) as Record<string, number | null> };
  });
  const col = COLS.find((c) => c.id === metric)!;
  const sorted = [...rows].sort((a, b) => (b.vals[metric] ?? -Infinity) - (a.vals[metric] ?? -Infinity));
  return (
    <>
      <div className="toolbar">
        <h2>Peer Comparison</h2>
        <label className="sw">Fiscal year{" "}
          <select className="sel" value={fy} onChange={(e) => setFy(e.target.value)}>
            <option value="latest">Latest reported</option>
            {years.map((y) => <option key={y} value={y}>FY{y}</option>)}
          </select>
        </label>
      </div>
      <div className="note">Annual figures. Fiscal years end in different months, so FY labels are each company's own fiscal year. Click a column to chart it.</div>
      <div style={{ overflowX: "auto" }}>
      <table className="grid">
        <thead><tr><th>Company</th><th>FY</th>{COLS.map((c) => (
          <th key={c.id} style={{ cursor: "pointer", color: c.id === metric ? "var(--blue)" : undefined }} onClick={() => setMetric(c.id)}
            role="button" tabIndex={0} aria-pressed={c.id === metric} onKeyDown={onActivate(() => setMetric(c.id))}>{c.label}</th>
        ))}</tr></thead>
        <tbody>
          {rows.map(({ p, y, vals }) => (
            <tr key={p.ticker} className={p.ticker === ticker ? "me" : ""}>
              <td title={p.name}><Link href={`/${p.ticker}/income-statement`}>{p.ticker}</Link></td>
              <td>{y == null ? "–" : <>FY{y} <span style={{ color: "var(--muted)" }}>({monthName(p.fye?.slice(0, 2))})</span></>}</td>
              {COLS.map((c) => <td key={c.id}>{fmt(vals[c.id], c.unit)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <div style={{ maxWidth: 1100, marginTop: 22 }}>
        <Chart title={col.label} sub={fy === "latest" ? "Latest reported fiscal year" : `FY${fy}`} unit={col.unit === "x" ? "x" : col.unit} labels={sorted.map((x) => x.p.ticker)}
          series={[{ name: col.label, values: sorted.map((x) => x.vals[metric]), color: "var(--blue-light)", colors: sorted.map((x) => (x.p.ticker === ticker ? "var(--blue-bar)" : null)) }]} />
      </div>
    </>
  );
}
