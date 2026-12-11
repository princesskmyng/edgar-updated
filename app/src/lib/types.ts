export type Unit = "usd" | "shares" | "per_share" | "pct" | "date" | "text";
export type Freq = "A" | "Q";

export interface Line {
  id: string; label: string; st: "IS" | "BS" | "CF"; kind: string; unit?: Unit;
  bold?: boolean; hidden?: boolean; memo?: boolean; formula?: string | null;
  require?: string[] | null; fallback?: string | null; note?: string | null;
}
// src entries: [tag, sign, value, accn, filed, form, start, end, note?] or ["formula", expr] or ["manual", ...]
export type Src = (string | number | null)[];
export interface Cell { v?: number | null; t?: string | null; c?: string | null; r?: number | null; sf?: number | null; src?: Src[] | null; note?: string | null }
export interface Period {
  id: string; fy: number; q: number | null; start: string; end: string; fy_start?: string | null;
  filed: string | null; accn: string | null; form: string | null; restatement: string; calc: string; note: string | null;
}
export interface Check { name: string; status: "ok" | "fail" | "na" | "info"; a: number | null; b: number | null }
export interface HistoryRow { ts: string; old: number | null; new: number | null; correction: string | null }
export interface Correction { id: string; date: string; ticker: string; period: string | null; line: string | null; note: string; fix: string; status: string }

export interface CompanySummary {
  ticker: string; name: string; cik: number; sic_description: string | null; fye: string | null; built_at: string;
  last_filing: { form: string; filed: string; report_date: string } | null;
}

export interface CompanyData extends CompanySummary {
  splits: { date: string; ratio: number }[];
  lines: Line[];
  periods: Record<Freq, Period[]>;
  cells: Record<Freq, Record<string, (Cell | null)[]>>;
  checks: Record<Freq, Check[][]>;
  tagLabels: Record<string, string>;
  filings: Record<string, number>; // accn -> cik (for EDGAR links)
  history: Record<string, HistoryRow[]>; // "freq|period|line" -> changes
  corrections: Correction[];
}
