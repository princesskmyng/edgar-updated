"use client";
// Shared table for the Segments and Industry Specific pages: rows of values per period,
// click a name to chart it, click a number to see the XBRL fact behind it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CompanyData, Period } from "@/lib/types";
import { buildModel } from "@/lib/model";
import { filingUrl, fmt, fmtN, mmmyy, plabel } from "@/lib/format";
import { usePrefs, visibleIdx } from "./Prefs";
import { ChartModal } from "./ChartModal";
import { RowMenu } from "./RowMenu";
import { onActivate, useEscape } from "@/lib/a11y";
import type { Field, FUnit } from "./fields";

export interface NRow {
  key: string; label: string; style?: "hdr" | "sub" | "bold" | "muted" | "item" | "itemhdr";
  unit?: FUnit; unitLabel?: string; A?: (number | null)[]; Q?: (number | null)[];
  srcA?: (any[] | null)[]; srcQ?: (any[] | null)[]; chartLabel?: string;
}

const noop = () => {};

export const fmtCell = (v: number | null | undefined, unit?: FUnit) =>
  v == null ? "–" : unit === "num" ? fmtN(v, Math.abs(v) < 100 && v % 1 ? 2 : 0) : unit === "pct" ? `${fmtN(v, 2)}%` : fmt(v, unit);

export function NotesTable({ d, rows }: { d: CompanyData; rows: NRow[] }) {
  const { prefs } = usePrefs();
  const freq = prefs.freq;
  const P: Period[] = d.periods[freq];
  const idx = visibleIdx(P.length, prefs.range, freq);
  const m = useMemo(() => buildModel(d, freq, prefs.split), [d, freq, prefs.split]);
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [chart, setChart] = useState<string | null>(null);
  const [src, setSrc] = useState<{ row: NRow; i: number } | null>(null);
  const tw = useRef<HTMLDivElement>(null);
  const closeSrc = useCallback(() => setSrc(null), []);
  useEscape(src ? closeSrc : noop);
  useEffect(() => { if (tw.current) tw.current.scrollLeft = tw.current.scrollWidth; }, [freq, prefs.range, rows]);
  const data = rows.filter((r) => r[freq]);
  const fields: (Field & { unitLabel?: string })[] = data.map((r) => ({
    key: r.key, label: r.chartLabel || r.label, group: "", unit: r.unit || "usd", unitLabel: r.unitLabel,
    get: (_m, i) => r[freq]?.[i] ?? null,
  }));
  const hasData = (r: NRow) => !!r[freq] && idx.some((i) => r[freq]![i] != null);
  // keep an item heading only when one of its breakdown rows has data
  const visible = rows.filter((r, k) => {
    if (r.style === "hdr") return true;
    if (r.style === "itemhdr") { for (let j = k + 1; j < rows.length && rows[j].style === "sub"; j++) if (hasData(rows[j])) return true; return false; }
    return hasData(r);
  });
  // Chart, plus the source panel for the latest period that has one (also the keyboard route to the panel).
  const menuItems = (key: string): [string, () => void][] => {
    const items: [string, () => void][] = [["Chart", () => setChart(key)]];
    const row = rows.find((r) => r.key === key);
    const srcs = row && (freq === "A" ? row.srcA : row.srcQ);
    const last = srcs ? [...idx].reverse().find((i) => srcs[i]) : undefined;
    if (row && last != null) items.push(["Source for latest period", () => setSrc({ row, i: last })]);
    return items;
  };
  return (
    <>
      <div className="tw" ref={tw}>
        <table className="st">
          <thead><tr>
            <th className="lab">{freq === "A" ? "For the Fiscal Period Ending" : "For the Quarter Ending"}</th>
            {idx.map((i) => <th key={i}>{plabel(P[i])}<span className="d">{mmmyy(P[i].end)}</span></th>)}
          </tr></thead>
          <tbody>
            {visible.map((r) => r.style === "hdr" ? (
              <tr key={r.key} className="hdr"><td className="lab">{r.label}</td>{idx.map((i) => <td key={i} />)}</tr>
            ) : r.style === "itemhdr" ? (
              <tr key={r.key} className="bold"><td className="lab">{r.label}{r.unitLabel ? <span className="ul"> ({r.unitLabel})</span> : null}</td>{idx.map((i) => <td key={i} />)}</tr>
            ) : (
              <tr key={r.key} className={r.style === "bold" || r.style === "item" ? "bold" : ""}>
                <td className={`lab clk${r.style === "sub" ? " ind" : ""}${r.style === "muted" ? " mut" : ""}`} title={r.label}
                  tabIndex={0} aria-haspopup="menu"
                  onClick={(e) => setMenu({ key: r.key, x: e.clientX, y: e.clientY })}
                  onKeyDown={onActivate((e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ key: r.key, x: b.left + 24, y: b.bottom - 4 }); })}>
                  {r.label}{r.unitLabel && r.style === "item" ? <span className="ul"> ({r.unitLabel})</span> : null}
                </td>
                {idx.map((i) => {
                  const v = r[freq]![i], s = (freq === "A" ? r.srcA : r.srcQ)?.[i];
                  return (
                    <td key={i} className={`num${s && s[6] ? " deriv" : ""}${r.style === "muted" ? " mut" : ""}`} onClick={() => s && setSrc({ row: r, i })}>
                      {fmtCell(v, r.unit)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {menu && <RowMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menuItems(menu.key)} />}
      {chart && <ChartModal m={m} P={P} idx={idx} fields={fields} initial={chart} onClose={() => setChart(null)} />}
      {src && (() => {
        const s = (freq === "A" ? src.row.srcA : src.row.srcQ)![src.i]!;
        const p = P[src.i];
        return (
          <aside className="panel">
            <button className="btn ghost x" onClick={() => setSrc(null)}>Close</button>
            <h3>{src.row.chartLabel || src.row.label}</h3>
            <div className="sub">{d.ticker} · {plabel(p)} · {p.start} to {p.end}</div>
            <div className="big">{fmtCell(src.row[freq]![src.i], src.row.unit)}</div>
            <div className="kv">
              <div>How</div><div>{s[6] ? "Derived from year-to-date figures" : "Reported"}</div>
              <div>XBRL tag</div><div><code>{s[0]}</code></div>
              <div>Period</div><div>{s[4] ? `${s[4]} to ${s[5]}` : `at ${s[5]}`}</div>
              <div>Filing</div><div>{s[3]} filed {s[2]} · <a href={filingUrl(s[7] || d.cik, s[1])} target="_blank" rel="noreferrer">{s[1]}</a></div>
            </div>
          </aside>
        );
      })()}
    </>
  );
}
