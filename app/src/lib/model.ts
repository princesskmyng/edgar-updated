// Formula engine: recomputes subtotals/calcs from inputs in the browser (same rules as pipeline/build.py),
// so a split toggle - and later, edited assumptions - flow through every line.
import type { Cell, CompanyData, Freq, Line } from "./types";

const FUNCS: Record<string, (...a: number[]) => number> = {
  div: (a, b) => (a == null || !b ? NaN : a / b),
  max0: (x) => Math.max(x, 0),
  min0: (x) => Math.min(x, 0),
};
const IDENT = /\b[a-z_][a-z0-9_]*\b/g;
export const idents = (e: string) => (e.match(IDENT) || []).filter((t) => !(t in FUNCS));
const compiled = new Map<string, Function>();

function compile(expr: string) {
  let fn = compiled.get(expr);
  if (!fn) {
    const body = expr.replace(IDENT, (t) => (t in FUNCS ? t : `v.${t}`));
    fn = new Function("v", "div", "max0", "min0", `return (${body});`);
    compiled.set(expr, fn);
  }
  return fn;
}

export function evaluate(expr: string, vals: Record<string, number | null>, mode: string, require?: string[] | null) {
  const ids = idents(expr);
  if (mode === "subtotal") {
    if (ids.every((i) => vals[i] == null)) return null;
  } else if ((require || ids).some((i) => vals[i] == null)) return null;
  const v: Record<string, number> = {};
  for (const i of ids) v[i] = vals[i] == null ? 0 : (vals[i] as number);
  const r = compile(expr)(v, FUNCS.div, FUNCS.max0, FUNCS.min0);
  return Number.isFinite(r) ? (r as number) : null;
}

function topo(lines: Line[]) {
  const by = new Map(lines.map((l) => [l.id, l]));
  const out: string[] = [], seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id) || !by.has(id)) return;
    seen.add(id);
    const l = by.get(id)!;
    idents(l.formula || l.fallback || "").forEach(visit);
    out.push(id);
  };
  lines.forEach((l) => visit(l.id));
  return out;
}

export type Column = Record<string, number | null>;

/** A stored cell value on the share basis being shown (split-adjusted, or as first reported). */
function basis(l: Line, c: Cell, split: boolean) {
  const x = c.v as number;
  if (split || !c.sf) return x;
  return l.unit === "shares" ? x / c.sf : l.unit === "per_share" ? x * c.sf : x;
}
export interface Model { d: CompanyData; freq: Freq; cols: Column[]; byId: Map<string, Line> }

export function buildModel(d: CompanyData, freq: Freq, split: boolean): Model {
  const P = d.periods[freq], C = d.cells[freq];
  const byId = new Map(d.lines.map((l) => [l.id, l]));
  const order = topo(d.lines);
  const cols = P.map((_, i) => {
    const v: Column = {};
    for (const l of d.lines) {
      const c = C[l.id]?.[i];
      if (!c || c.v == null) continue;
      if (l.kind === "input" || l.kind === "plug") v[l.id] = basis(l, c, split);
    }
    for (const id of order) {
      const l = byId.get(id)!;
      if (l.kind === "input" && l.fallback) {
        const c = C[id]?.[i];
        if (c?.src?.[0]?.[0] === "formula") v[id] = evaluate(l.fallback, v, "calc");
      } else if (l.kind === "subtotal" || l.kind === "calc") {
        // A hand-entered value (marked M) wins over the formula, same as pipeline/build.py.
        const mc = C[id]?.[i];
        if (mc?.c === "M" && mc.v != null) { v[id] = basis(l, mc, split); continue; }
        v[id] = evaluate(l.formula!, v, l.kind, l.require);
      }
    }
    return v;
  });
  return { d, freq, cols, byId };
}

export const val = (m: Model, id: string, i: number) => (i < 0 ? null : m.cols[i]?.[id] ?? null);
