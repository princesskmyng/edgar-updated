import "server-only";
import { withDb } from "./db";
import type { CompanyData, CompanySummary, Correction, Freq, HistoryRow, Line, Period } from "./types";

type Row = Record<string, any>;

function summary(db: any, c: Row): CompanySummary {
  const last = db.prepare(
    "SELECT form, filed, report_date FROM filings WHERE ticker = ? AND cik = ? ORDER BY filed DESC LIMIT 1"
  ).get(c.ticker, c.cik) as Row | undefined;
  return {
    ticker: c.ticker, name: c.name, cik: c.cik, sic_description: c.sic_description, fye: c.fye, built_at: c.built_at,
    last_filing: last ? { form: last.form, filed: last.filed, report_date: last.report_date } : null,
  };
}

export function listCompanies(): CompanySummary[] {
  return withDb((db) => (db.prepare("SELECT * FROM companies ORDER BY ticker").all() as Row[]).map((c) => summary(db, c)));
}

export function getCompany(ticker: string): CompanyData | null {
  return withDb((db) => {
    const c = db.prepare("SELECT * FROM companies WHERE ticker = ?").get(ticker) as Row | undefined;
    if (!c) return null;
    const lines: Line[] = (db.prepare("SELECT * FROM lines WHERE ticker = ? ORDER BY ord").all(ticker) as Row[]).map((l) => ({
      id: l.id, label: l.label, st: l.st, kind: l.kind, unit: l.unit, bold: !!l.bold, hidden: !!l.hidden, memo: !!l.memo,
      formula: l.formula, require: l.require ? JSON.parse(l.require) : null, fallback: l.fallback, note: l.note,
    }));
    const periods = { A: [] as Period[], Q: [] as Period[] };
    for (const p of db.prepare('SELECT * FROM periods WHERE ticker = ? ORDER BY freq, idx').all(ticker) as Row[]) {
      periods[p.freq as Freq].push({
        id: p.id, fy: p.fy, q: p.q, start: p.start, end: p.end, fy_start: p.fy_start, filed: p.filed, accn: p.accn,
        form: p.form, restatement: p.restatement, calc: p.calc, note: p.note,
      });
    }
    const pidx = { A: new Map(periods.A.map((p, i) => [p.id, i])), Q: new Map(periods.Q.map((p, i) => [p.id, i])) };
    const cells: CompanyData["cells"] = { A: {}, Q: {} };
    for (const f of ["A", "Q"] as Freq[]) for (const l of lines) cells[f][l.id] = new Array(periods[f].length).fill(null);
    for (const r of db.prepare("SELECT * FROM cells WHERE ticker = ?").all(ticker) as Row[]) {
      const f = r.freq as Freq, i = pidx[f].get(r.period_id);
      if (i === undefined || !cells[f][r.line_id]) continue;
      cells[f][r.line_id][i] = { v: r.v, t: r.t, c: r.c, r: r.r, sf: r.sf, src: r.src ? JSON.parse(r.src) : null, note: r.note };
    }
    const checks: CompanyData["checks"] = { A: periods.A.map(() => []), Q: periods.Q.map(() => []) };
    for (const r of db.prepare("SELECT * FROM checks WHERE ticker = ?").all(ticker) as Row[]) {
      const f = r.freq as Freq, i = pidx[f].get(r.period_id);
      if (i !== undefined) checks[f][i].push({ name: r.name, status: r.status, a: r.a, b: r.b });
    }
    const tags = new Set<string>();
    for (const f of ["A", "Q"] as Freq[]) for (const col of Object.values(cells[f])) for (const x of col) for (const s of x?.src || []) tags.add(String(s[0]));
    const tagLabels: Record<string, string> = {};
    for (const r of db.prepare("SELECT tag, label FROM tag_labels").all() as Row[]) if (tags.has(r.tag)) tagLabels[r.tag] = r.label;
    const filings: Record<string, number> = {};
    for (const r of db.prepare("SELECT accn, cik FROM filings WHERE ticker = ?").all(ticker) as Row[]) filings[r.accn] = r.cik;
    const history: Record<string, HistoryRow[]> = {};
    for (const r of db.prepare(
      "SELECT ts, freq, period_id, line_id, old_v, new_v, correction_id FROM value_history WHERE ticker = ? ORDER BY ts"
    ).all(ticker) as Row[]) {
      (history[`${r.freq}|${r.period_id}|${r.line_id}`] ||= []).push({ ts: r.ts, old: r.old_v, new: r.new_v, correction: r.correction_id });
    }
    const corrections = db.prepare("SELECT * FROM corrections WHERE ticker = ? ORDER BY date DESC").all(ticker) as unknown as Correction[];
    return {
      ...summary(db, c), splits: JSON.parse(c.splits || "[]"), lines, periods, cells, checks, tagLabels, filings, history, corrections,
    };
  });
}

/** Annual key figures for every company, for the peer comparison page. */
export function getPeerData(lineIds: string[]) {
  return withDb((db) => {
    const companies = db.prepare("SELECT ticker, name, fye FROM companies ORDER BY ticker").all() as Row[];
    const q = db.prepare(
      `SELECT c.period_id, p.fy, p."end", c.line_id, c.v FROM cells c JOIN periods p
       ON p.ticker = c.ticker AND p.freq = c.freq AND p.id = c.period_id
       WHERE c.ticker = ? AND c.freq = 'A' AND c.line_id IN (${lineIds.map(() => "?").join(",")})`
    );
    return companies.map((c) => {
      const byFy: Record<number, Record<string, number | null>> = {};
      for (const r of q.all(c.ticker, ...lineIds) as Row[]) (byFy[r.fy] ||= { _end: r.end })[r.line_id] = r.v;
      return { ticker: c.ticker as string, name: c.name as string, fye: c.fye as string, byFy };
    });
  });
}

/** Recent changes across all companies (change log page). */
export function getChangeLog(ticker: string, limit = 500) {
  return withDb((db) => db.prepare(
    `SELECT h.ts, h.freq, h.period_id, h.line_id, l.label, h.old_v, h.new_v, h.correction_id
     FROM value_history h LEFT JOIN lines l ON l.ticker = h.ticker AND l.id = h.line_id
     WHERE h.ticker = ? AND (l.hidden IS NULL OR l.hidden = 0) ORDER BY h.ts DESC, h.line_id LIMIT ?`
  ).all(ticker, limit) as Row[]);
}

/** Segment or industry-specific tables built by the pipeline (stored as JSON per company). */
export function getExtras(ticker: string, kind: "segments" | "industry"): any {
  return withDb((db) => {
    const r = db.prepare("SELECT json FROM extras WHERE ticker = ? AND kind = ?").get(ticker, kind) as Row | undefined;
    return r ? JSON.parse(r.json) : null;
  });
}
