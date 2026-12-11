// Ratio definitions shared by the ratios page and the pop-up charts.
import { val, type Model } from "@/lib/model";

type F = (m: Model, i: number) => number | null;
const div = (a: number | null, b: number | null) => (a == null || b == null || b === 0 ? null : a / b);
const pct = (a: number | null, b: number | null) => { const r = div(a, b); return r == null ? null : r * 100; };
const avg = (m: Model, id: string, i: number) => {
  const lag = m.freq === "A" ? 1 : 4, a = val(m, id, i), b = val(m, id, i - lag);
  return a == null ? null : b == null ? a : (a + b) / 2;
};
const growth = (id: string): F => (m, i) => {
  const lag = m.freq === "A" ? 1 : 4, a = val(m, id, i), b = val(m, id, i - lag);
  return a == null || b == null || b === 0 ? null : (a / Math.abs(b) - 1) * 100;
};
const ann = (m: Model) => (m.freq === "Q" ? 4 : 1);
const debt = (m: Model, i: number) => {
  const xs = ["st_borrowings", "curr_ltd", "lt_debt"].map((k) => val(m, k, i));
  return xs.every((x) => x == null) ? null : xs.reduce((s: number, x) => s + (x || 0), 0);
};
const fcf: F = (m, i) => { const a = val(m, "cfo", i); return a == null ? null : a + (val(m, "capex", i) || 0); };

export interface Metric { id: string; label: string; unit: "pct" | "x" | "usd" | "per_share"; f: F }
export const METRIC_GROUPS: { group: string; items: Metric[] }[] = [
  { group: "Profitability", items: [
    { id: "gm", label: "Gross Margin", unit: "pct", f: (m, i) => pct(val(m, "gross_profit", i), val(m, "total_revenue", i)) },
    { id: "ebitdam", label: "EBITDA Margin", unit: "pct", f: (m, i) => pct(val(m, "ebitda", i), val(m, "total_revenue", i)) },
    { id: "om", label: "Operating Margin", unit: "pct", f: (m, i) => pct(val(m, "op_income", i), val(m, "total_revenue", i)) },
    { id: "nm", label: "Net Margin", unit: "pct", f: (m, i) => pct(val(m, "net_income", i), val(m, "total_revenue", i)) },
    { id: "rnd", label: "R&D % of Revenue", unit: "pct", f: (m, i) => pct(val(m, "rnd", i), val(m, "total_revenue", i)) },
    { id: "sga", label: "SG&A % of Revenue", unit: "pct", f: (m, i) => pct(val(m, "sga", i), val(m, "total_revenue", i)) },
  ]},
  { group: "Returns", items: [
    { id: "roa", label: "Return on Assets", unit: "pct", f: (m, i) => { const r = pct(val(m, "net_income", i), avg(m, "total_assets", i)); return r == null ? null : r * ann(m); } },
    { id: "roe", label: "Return on Equity", unit: "pct", f: (m, i) => { const r = pct(val(m, "net_income", i), avg(m, "total_common_equity", i)); return r == null ? null : r * ann(m); } },
    { id: "at", label: "Asset Turnover", unit: "x", f: (m, i) => { const r = div(val(m, "total_revenue", i), avg(m, "total_assets", i)); return r == null ? null : r * ann(m); } },
  ]},
  { group: "Growth (vs. prior year)", items: [
    { id: "g_rev", label: "Revenue Growth", unit: "pct", f: growth("total_revenue") },
    { id: "g_oi", label: "Operating Income Growth", unit: "pct", f: growth("op_income") },
    { id: "g_eps", label: "Diluted EPS Growth", unit: "pct", f: growth("eps_diluted") },
    { id: "g_assets", label: "Asset Growth", unit: "pct", f: growth("total_assets") },
  ]},
  { group: "Cash Flow", items: [
    { id: "fcf", label: "Free Cash Flow ($M)", unit: "usd", f: fcf },
    { id: "fcfm", label: "FCF Margin", unit: "pct", f: (m, i) => pct(fcf(m, i), val(m, "total_revenue", i)) },
    { id: "capex", label: "Capex % of Revenue", unit: "pct", f: (m, i) => { const c = val(m, "capex", i); return c == null ? null : pct(-c, val(m, "total_revenue", i)); } },
    { id: "conv", label: "Cash Conversion (CFO / NI)", unit: "x", f: (m, i) => div(val(m, "cfo", i), val(m, "net_income", i)) },
  ]},
  { group: "Balance Sheet", items: [
    { id: "de", label: "Total Debt / Equity", unit: "x", f: (m, i) => div(debt(m, i), val(m, "total_common_equity", i)) },
    { id: "nd", label: "Net Debt ($M)", unit: "usd", f: (m, i) => { const d = debt(m, i), c = val(m, "total_cash_sti", i); return d == null && c == null ? null : (d || 0) - (c || 0); } },
    { id: "nde", label: "Net Debt / EBITDA", unit: "x", f: (m, i) => { const d = debt(m, i), c = val(m, "total_cash_sti", i), e = val(m, "ebitda", i); return e ? ((d || 0) - (c || 0)) / (e * ann(m)) : null; } },
    { id: "cr", label: "Current Ratio", unit: "x", f: (m, i) => div(val(m, "total_current_assets", i), val(m, "total_current_liab", i)) },
  ]},
  { group: "Per Share", items: [
    { id: "eps", label: "Diluted EPS", unit: "per_share", f: (m, i) => val(m, "eps_diluted", i) },
    { id: "dps", label: "Dividends per Share", unit: "per_share", f: (m, i) => val(m, "dps", i) },
    { id: "payout", label: "Payout Ratio", unit: "pct", f: (m, i) => val(m, "payout_ratio", i) },
  ]},
];
export const METRICS = Object.fromEntries(METRIC_GROUPS.flatMap((g) => g.items).map((x) => [x.id, x]));
export { fcf };
