import type { Period, Unit } from "./types";

const NF = [0, 1, 2, 3, 4].map((d) => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));

export function fmt(v: number | null | undefined, unit?: Unit | string) {
  if (v == null || Number.isNaN(v)) return "–";
  if (unit === "pct") return NF[1].format(v) + "%";
  if (unit === "x") return NF[1].format(v) + "x";
  const d = unit === "per_share" ? (Math.abs(v) < 0.1 && v !== 0 ? 4 : 2) : 1;
  const s = NF[d].format(Math.abs(v));
  if (Number(s.replace(/,/g, "")) === 0) return s;
  return v < 0 ? `(${s})` : s;
}

export const fmt0 = (v: number) => NF[0].format(v);
export const fmtN = (v: number, d: number) => NF[d].format(v);

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2025-09-27" -> "Sep-25". Blank or malformed dates show an en dash instead of "undefined-". */
export function mmmyy(iso?: string | null) {
  const mon = iso && /^\d{4}-\d{2}/.test(iso) ? MON[+iso.slice(5, 7) - 1] : undefined;
  return mon ? `${mon}-${iso!.slice(2, 4)}` : "–";
}
export const monthName = (mm?: string | null) => (mm ? MON[+mm - 1] || mm : "–");
export const plabel = (p: Period) => (p.q ? `Q${p.q} FY${String(p.fy).slice(2)}` : `FY${p.fy}`);
export const filingUrl = (cik: number, accn: string) =>
  `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, "")}/${accn}-index.htm`;
