"use client";
import { useEffect, useMemo, useState } from "react";
import type { Model } from "@/lib/model";
import { val } from "@/lib/model";
import type { Period } from "@/lib/types";
import { fmt, plabel } from "@/lib/format";
import { growthPct } from "@/lib/calc";
import { Chart } from "./Chart";
import type { Field, FUnit } from "./fields";

type Mode = "values" | "yoy" | "pctrev";
const COLORS = ["var(--s1)", "var(--s2)", "var(--s3)"];
const MAX = 3;

/** Pop-up chart for one or more fields (click a row label > Chart). */
export function ChartModal({ m, P, idx, fields, initial, onClose }:
  { m: Model; P: Period[]; idx: number[]; fields: Field[]; initial: string; onClose: () => void }) {
  const [keys, setKeys] = useState<string[]>([initial]);
  const [kind, setKind] = useState<"bar" | "line">("bar");
  const [mode, setMode] = useState<Mode>("values");
  useEffect(() => { setKeys([initial]); setMode("values"); }, [initial]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const byKey = useMemo(() => new Map(fields.map((f) => [f.key, f])), [fields]);
  const sel = keys.map((k) => byKey.get(k)!).filter(Boolean);
  const base = sel[0];
  // Nothing to draw: the field isn't available for this company, or there are no periods (e.g. no quarterly data).
  if (!base || idx.length === 0) {
    return (
      <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="modal" role="dialog" aria-label="Chart">
          <div className="mhead"><b>{m.d.ticker} · Chart</b><button className="btn ghost" onClick={onClose}>Close</button></div>
          <div className="note" style={{ margin: "18px 0 14px", fontSize: 14 }}>
            {!base ? "This field isn't available for this company, so there is nothing to chart." : "There are no periods to chart: this company has no data for the selected frequency or range."}
          </div>
        </div>
      </div>
    );
  }
  const canPctRev = sel.every((f) => f.unit === "usd");
  const canYoy = sel.every((f) => f.unit !== "pct" && f.unit !== "x");
  const effMode: Mode = (mode === "pctrev" && !canPctRev) || (mode === "yoy" && !canYoy) ? "values" : mode;
  const unit: FUnit = effMode === "values" ? base.unit : "pct";
  const fmtUnit = unit === "num" ? undefined : unit;
  const lag = m.freq === "A" ? 1 : 4;
  const value = (f: Field, i: number) => {
    const v = f.get(m, i);
    if (effMode === "values" || v == null) return v;
    if (effMode === "yoy") return growthPct(v, i - lag >= 0 ? f.get(m, i - lag) : null);
    const r = val(m, "total_revenue", i); return r ? (v / r) * 100 : null;
  };
  // fields that can join without a second axis
  const addable = fields.filter((f) => !keys.includes(f.key) && (effMode === "values" ? f.unit === base.unit : effMode === "pctrev" ? f.unit === "usd" : f.unit !== "pct" && f.unit !== "x"));
  const groups = [...new Set(addable.map((f) => f.group))];
  const labels = idx.map((i) => (m.freq === "A" ? String(P[i].fy) : plabel(P[i])));
  const series = sel.map((f, k) => ({ name: f.label, values: idx.map((i) => value(f, i)), color: sel.length > 1 ? COLORS[k] : "var(--blue-bar)" }));
  const sub = { values: base.unit === "usd" ? "USD millions" : base.unit === "shares" ? "Millions of shares" : base.unit === "per_share" ? "USD per share" : (base as Field & { unitLabel?: string }).unitLabel || "", yoy: m.freq === "A" ? "Change vs. prior year, %" : "Change vs. same quarter last year, %", pctrev: "% of total revenue" }[effMode];
  const last = idx[idx.length - 1];
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Chart">
        <div className="mhead">
          <b>{m.d.ticker} · {sel.map((f) => f.label).join(", ")}</b>
          <button className="btn ghost" onClick={onClose}>Close</button>
        </div>
        <div className="mtools">
          <span className="seg">
            <button className={kind === "bar" ? "on" : ""} onClick={() => setKind("bar")}>Bar</button>
            <button className={kind === "line" ? "on" : ""} onClick={() => setKind("line")}>Line</button>
          </span>
          <span className="seg">
            <button className={effMode === "values" ? "on" : ""} onClick={() => setMode("values")}>Values</button>
            <button className={effMode === "yoy" ? "on" : ""} disabled={!canYoy} onClick={() => setMode("yoy")}>% change</button>
            <button className={effMode === "pctrev" ? "on" : ""} disabled={!canPctRev} onClick={() => setMode("pctrev")}>% of revenue</button>
          </span>
          {keys.length < MAX && addable.length > 0 && (
            <select className="sel" value="" onChange={(e) => e.target.value && setKeys([...keys, e.target.value])}>
              <option value="">+ Add field</option>
              {groups.map((g) => (
                <optgroup key={g} label={g}>{addable.filter((f) => f.group === g).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</optgroup>
              ))}
            </select>
          )}
          {keys.length > 1 && keys.map((k, n) => (
            <span key={k} className="chip"><i style={{ background: COLORS[n] }} />{byKey.get(k)?.label}
              <button onClick={() => setKeys(keys.filter((x) => x !== k))} aria-label="Remove">×</button></span>
          ))}
        </div>
        <Chart title="" sub={sub} labels={labels} series={series} kind={kind} unit={unit} height={340} />
        <div className="mfoot">
          {sel.map((f) => (
            <span key={f.key}>{f.label}, latest ({plabel(P[last])}): <b>{fmt(value(f, last), fmtUnit)}</b></span>
          ))}
        </div>
      </div>
    </div>
  );
}
