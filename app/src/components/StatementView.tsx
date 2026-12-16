"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Cell, CompanyData, Line, Period, Src } from "@/lib/types";
import { buildModel, idents, type Model } from "@/lib/model";
import { filingUrl, fmt, mmmyy, plabel } from "@/lib/format";
import { Toolbar, usePrefs, visibleIdx } from "./Prefs";
import { ChartModal } from "./ChartModal";
import { RowMenu } from "./RowMenu";
import { buildFields } from "./fields";
import { onActivate, useEscape } from "@/lib/a11y";

const CALC: Record<string, string> = { R: "Reported", D: "Derived from year-to-date figures", P: "Balancing line", C: "Calculated", M: "Manual entry" };

const unitScale = (l: Line) => (l.unit === "per_share" || l.unit === "pct" ? 1 : 1e6);

/** The sign a fact carries in the cell's value. Derived cells (Q4 = full year less nine months) include a
 *  prior year-to-date fact that ends before the period does, and that one is subtracted. The sign comes from
 *  the fact's own dates, so a tag that appears twice isn't blindly treated as "second one is minus". */
function factSign(s: Src, p: Period, c: Cell | null | undefined) {
  const prior = c?.c === "D" && s[7] != null && String(s[7]) < p.end;
  return (Number(s[1]) || 1) * (prior ? -1 : 1);
}

/** Facts are stored as filed. Bring a share or per-share fact onto the same basis as the cell
 *  (split-adjusted by the fact's filing date, then back to the first-reported basis if the toggle is off). */
function factValue(d: CompanyData, l: Line, s: Src, c: Cell | null | undefined, split: boolean) {
  let x = Number(s[2]) / unitScale(l);
  if (l.unit !== "shares" && l.unit !== "per_share") return x;
  const ref = String(s[0]).startsWith("dei:") ? String(s[7] ?? "") : String(s[4] ?? "");
  let f = 1;
  for (const sp of d.splits) if (sp.date > ref) f *= sp.ratio;
  x = l.unit === "shares" ? x * f : x / f;
  if (!split && c?.sf) x = l.unit === "shares" ? x / c.sf : x * c.sf;
  return x;
}

function srcRows(m: Model, l: Line, idx: number[], split: boolean) {
  const tags = new Map<string, Record<number, number>>();
  for (const i of idx) {
    const c = m.d.cells[m.freq][l.id]?.[i], p = m.d.periods[m.freq][i];
    for (const s of c?.src || []) {
      const k = String(s[0]);
      if (k === "formula" || k === "manual") continue;
      const v = factSign(s, p, c) * factValue(m.d, l, s, c, split);
      if (!tags.has(k)) tags.set(k, {});
      const row = tags.get(k)!;
      row[i] = (row[i] ?? 0) + v;
    }
  }
  return [...tags.entries()];
}

export function StatementView({ d, st, title }: { d: CompanyData; st: "IS" | "BS" | "CF"; title: string }) {
  const { prefs } = usePrefs();
  const m = useMemo(() => buildModel(d, prefs.freq, prefs.split), [d, prefs.freq, prefs.split]);
  const P = d.periods[prefs.freq];
  const idx = visibleIdx(P.length, prefs.range, prefs.freq);
  const fyGroups: { fy: number; count: number }[] = [];
  if (prefs.freq === "Q") for (const i of idx) {
    const fy = P[i].fy, last = fyGroups[fyGroups.length - 1];
    if (last?.fy === fy) last.count++;
    else fyGroups.push({ fy, count: 1 });
  }
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
  const [sel, setSel] = useState<{ id: string; i: number } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [chart, setChart] = useState<string | null>(null);
  const fields = useMemo(() => buildFields(m), [m]);
  const tw = useRef<HTMLDivElement>(null);
  useEffect(() => { if (tw.current) tw.current.scrollLeft = tw.current.scrollWidth; }, [prefs.freq, prefs.range, st]);
  useEffect(() => { setSel(null); setSelectedRow(null); }, [prefs.freq, st]);
  const lines = d.lines.filter((l) => l.st === st && !l.hidden);
  const checks = d.checks[prefs.freq];

  const closeSel = useCallback(() => setSel(null), []);

  const csv = () => {
    const q = (s: unknown) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const out = [["Line", ...idx.map((i) => plabel(P[i]))].map(q).join(","), ["Period end", ...idx.map((i) => P[i].end)].map(q).join(",")];
    for (const l of lines) {
      if (l.kind === "header") continue;
      out.push([q(l.label), ...idx.map((i) => (l.kind === "meta" ? q(d.cells[prefs.freq][l.id]?.[i]?.t) : m.cols[i][l.id] ?? ""))].join(","));
    }
    const a = document.createElement("a");
    const url = URL.createObjectURL(new Blob([out.join("\n")], { type: "text/csv" }));
    a.href = url;
    a.download = `${d.ticker}_${st}_${prefs.freq === "A" ? "annual" : "quarterly"}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); // release the generated file once the download has started
  };

  return (
    <>
      <Toolbar title={title}><button className="btn ghost" onClick={csv}>Export CSV</button></Toolbar>
      <div className="units">USD millions except per-share data; shares in millions.{d.splits.length ? (prefs.split ? " Per-share data split-adjusted." : " Per-share data on the share basis when first reported.") : ""}</div>
      {idx.length === 0 && <div className="note" style={{ margin: "14px 0" }}>No {prefs.freq === "A" ? "annual" : "quarterly"} data for this company yet.</div>}
      <div className="tw" ref={tw}>
        <table className="st">
          <thead>
            {prefs.freq === "Q" && <tr className="fy-groups">
              <th className="lab">Fiscal year</th>
              {fyGroups.map(({ fy, count }) => <th key={fy} colSpan={count}>FY{String(fy).slice(2)}</th>)}
            </tr>}
            <tr className={prefs.freq === "Q" ? "quarters" : undefined}>
              <th className="lab">{prefs.freq === "A" ? "For the Fiscal Period Ending" : "For the Quarter Ending"}</th>
              {idx.map((i) => {
                const fail = (checks[i] || []).some((c) => c.status === "fail");
                const boundary = prefs.freq === "Q" ? [P[i - 1]?.fy !== P[i].fy ? "fy-start" : "", P[i + 1]?.fy !== P[i].fy ? "fy-end" : ""].filter(Boolean).join(" ") : "";
                const quarterClass = [boundary, prefs.freq === "Q" && (P[i].q === 1 || P[i].q === 4) ? `q${P[i].q}` : ""].filter(Boolean).join(" ");
                return (
                  <th key={i} className={quarterClass}>{plabel(P[i])}{fail && <span className="flag" title="A data check failed for this period" />}
                    <span className="d">{mmmyy(P[i].end)}</span></th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              if (l.kind === "header") return <tr key={l.id} className="hdr"><td className="lab">{l.label}</td>{idx.map((i) => <td key={i} />)}</tr>;
              const canOpen = l.kind === "input" || l.kind === "plug";
              const open = openRows.has(l.id);
              const toggle = () => { const s = new Set(openRows); open ? s.delete(l.id) : s.add(l.id); setOpenRows(s); };
              const tip = l.kind === "plug" ? "Balancing line: reported total less the other lines." : l.note || "";
              return [
                <tr key={l.id} className={`${l.bold ? "bold" : ""} ${l.memo ? "memo" : ""} ${selectedRow === l.id ? "row-sel" : ""}`}>
                  <td className={`lab${l.kind === "meta" ? "" : " clk"}`} title={tip}
                    tabIndex={l.kind === "meta" ? undefined : 0} aria-haspopup={l.kind === "meta" ? undefined : "menu"}
                    onClick={(e) => { if (l.kind !== "meta" && !(e.target as HTMLElement).classList.contains("tog")) { setSelectedRow(l.id); setMenu({ id: l.id, x: e.clientX, y: e.clientY }); } }}
                    onKeyDown={l.kind === "meta" ? undefined : onActivate((e) => { setSelectedRow(l.id); const b = e.currentTarget.getBoundingClientRect(); setMenu({ id: l.id, x: b.left + 24, y: b.bottom - 4 }); })}>
                    <span className="tog" onClick={canOpen ? toggle : undefined} role={canOpen ? "button" : undefined} tabIndex={canOpen ? 0 : undefined}
                      aria-expanded={canOpen ? open : undefined} aria-label={canOpen ? `${open ? "Hide" : "Show"} XBRL tags for ${l.label}` : undefined}
                      onKeyDown={canOpen ? onActivate(toggle) : undefined}>{canOpen ? (open ? "⊟" : "⊞") : ""}</span>
                    {l.label}{l.kind === "plug" && <span style={{ color: "var(--muted)" }}> *</span>}
                  </td>
                  {idx.map((i) => {
                    const c = d.cells[prefs.freq][l.id]?.[i];
                    const changed = d.history[`${prefs.freq}|${P[i].id}|${l.id}`];
                    const boundary = prefs.freq === "Q" ? [P[i - 1]?.fy !== P[i].fy ? "fy-start" : "", P[i + 1]?.fy !== P[i].fy ? "fy-end" : ""].filter(Boolean).join(" ") : "";
                    const quarterClass = [boundary, prefs.freq === "Q" && (P[i].q === 1 || P[i].q === 4) ? `q${P[i].q}` : ""].filter(Boolean).join(" ");
                    const cls = ["num", quarterClass, c?.c === "D" ? "deriv" : "", c?.c === "M" ? "manual" : "", changed?.some((h) => h.correction) ? "chg" : "",
                      sel && sel.id === l.id && sel.i === i ? "sel" : ""].join(" ");
                    return (
                      <td key={i} className={cls} onClick={() => { setSelectedRow(l.id); setSel({ id: l.id, i }); }}>
                        {l.kind === "meta" ? c?.t || "" : fmt(m.cols[i][l.id], l.unit)}
                        {l.kind !== "meta" && c?.r ? <sup className="r">r</sup> : null}
                      </td>
                    );
                  })}
                </tr>,
                open && (l.kind === "plug"
                  ? <tr key={l.id + "_f"} className="src"><td className="lab">= {l.formula}</td>{idx.map((i) => <td key={i} />)}</tr>
                  : srcRows(m, l, idx, prefs.split).map(([tag, vals]) => (
                    <tr key={l.id + tag} className="src">
                      <td className="lab" title={tag}>{d.tagLabels[tag] || tag} <span style={{ color: "var(--muted)" }}>{tag.split(":")[0]}</span></td>
                      {idx.map((i) => <td key={i} className="num">{vals[i] == null ? "" : fmt(vals[i], l.unit)}</td>)}
                    </tr>
                  ))),
              ];
            })}
          </tbody>
        </table>
      </div>
      <div className="legendnote">
        <span><i>Italic</i> = derived from year-to-date figures (Q4 = full year less 9 months)</span>
        <span>* = balancing line</span>
        <span><span className="manual">Dotted underline</span> = manual entry</span>
        <span><span className="chg">Gold underline</span> = changed by a correction</span>
        <span><sup>r</sup> = restated by a later filing</span>
        <span>Click a line name to chart it · click a number for its source</span>
      </div>
      {sel && <SourcePanel m={m} id={sel.id} i={sel.i} onClose={closeSel} />}
      {menu && (
        <RowMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          ["Chart", () => setChart(menu.id)],
          ...((["input", "plug"].includes(m.byId.get(menu.id)?.kind || "")) ? [[openRows.has(menu.id) ? "Hide XBRL tags" : "Show XBRL tags", () => {
            const s = new Set(openRows); s.has(menu.id) ? s.delete(menu.id) : s.add(menu.id); setOpenRows(s);
          }] as [string, () => void]] : []),
          ...(idx.length > 0 ? [["Source for latest period", () => setSel({ id: menu.id, i: idx[idx.length - 1] })] as [string, () => void]] : []),
        ]} />
      )}
      {chart && <ChartModal m={m} P={P} idx={idx} fields={fields} initial={chart} onClose={() => setChart(null)} />}
    </>
  );
}

function SourcePanel({ m, id, i, onClose }: { m: Model; id: string; i: number; onClose: () => void }) {
  const { d, freq } = m;
  const { prefs } = usePrefs();
  useEscape(onClose);
  const l = m.byId.get(id), p = d.periods[freq][i];
  if (!l || !p) return null; // the line or period isn't there (e.g. no data for this frequency): nothing to show
  const c = d.cells[freq][id]?.[i];
  const hist = d.history[`${freq}|${p.id}|${id}`] || [];
  const expr = l.formula || (c?.src?.[0]?.[0] === "formula" ? String(c.src[0][1]) : null);
  const facts = (c?.src || []).filter((s) => s[0] !== "formula");
  const ck = (d.checks[freq][i] || []).filter((x) => x.status !== "na");
  const cikFor = (accn: string) => d.filings[accn] || d.cik;
  const corr = (cid: string | null) => d.corrections.find((x) => x.id === cid);
  return (
    <aside className="panel">
      <button className="btn ghost x" onClick={onClose}>Close</button>
      <h3>{l.label}</h3>
      <div className="sub">{d.ticker} · {plabel(p)} · {p.start} to {p.end}</div>
      <div className="big">{l.kind === "meta" ? c?.t || "–" : fmt(m.cols[i][id], l.unit)}</div>
      <div className="kv">
        <div>How</div><div>{CALC[c?.c || ""] || (l.kind === "subtotal" || l.kind === "calc" ? "Calculated" : "–")}{c?.r ? " · restated by a later filing" : ""}</div>
        {c?.sf ? <><div>Splits since</div><div>{c.sf}:1 since this period was first reported</div></> : null}
        {l.note ? <><div>Note</div><div>{l.note}</div></> : null}
        {c?.note ? <><div>Manual note</div><div>{c.note}</div></> : null}
        {p.filed && p.accn ? <><div>Period filing</div><div>{p.form} filed {p.filed} · <a href={filingUrl(cikFor(p.accn), p.accn)} target="_blank" rel="noreferrer">EDGAR</a></div></>
          : p.note ? <><div>Period filing</div><div>{p.note}</div></> : null}
      </div>
      {expr && (
        <>
          <h4>Formula</h4>
          <code>{expr}</code>
          <table><tbody>
            {[...new Set(idents(expr))].map((x) => (
              <tr key={x}><td>{m.byId.get(x)?.label || x}</td><td className="n">{fmt(m.cols[i][x], m.byId.get(x)?.unit)}</td></tr>
            ))}
          </tbody></table>
        </>
      )}
      {facts.length > 0 && (
        <>
          <h4>XBRL facts used</h4>
          <table><thead><tr><th>Tag</th><th>Amount used</th><th>Filing</th></tr></thead><tbody>
            {facts.map((s: Src, k) => s[0] === "manual" ? (
              <tr key={k}><td>Manual entry{s[8] ? `: ${s[8]}` : ""}</td><td className="n">{fmt(Number(s[2]), l.unit)}</td><td>{String(s[3] || "")}</td></tr>
            ) : (
              <tr key={k}>
                <td>{d.tagLabels[String(s[0])] || String(s[0])}<br /><code>{String(s[0])}</code>{s[8] ? <><br />{String(s[8])}</> : null}
                  <br /><span style={{ color: "var(--muted)" }}>{s[6] ? `${s[6]} to ` : "at "}{String(s[7])}</span></td>
                <td className="n">{factSign(s, p, c) < 0 ? "−" : ""}{fmt(factValue(d, l, s, c, prefs.split), l.unit)}
                  {(l.unit === "shares" || l.unit === "per_share") && Math.abs(factValue(d, l, s, c, prefs.split) - Number(s[2]) / unitScale(l)) > 1e-9
                    ? <><br /><span style={{ color: "var(--muted)" }}>as filed {fmt(Number(s[2]) / unitScale(l), l.unit)}</span></> : null}</td>
                <td>{String(s[5])}<br />{String(s[4])}<br /><a href={filingUrl(cikFor(String(s[3])), String(s[3]))} target="_blank" rel="noreferrer">{String(s[3])}</a></td>
              </tr>
            ))}
          </tbody></table>
        </>
      )}
      {hist.length > 0 && (
        <>
          <h4>Change history</h4>
          <table><tbody>
            {hist.map((h, k) => {
              const cr = corr(h.correction);
              return (
                <tr key={k}><td>{h.ts.slice(0, 10)}{cr ? <><br /><b>{cr.id}</b>: {cr.note}<br /><span style={{ color: "var(--muted)" }}>{cr.fix}</span></> : null}</td>
                  <td className="n">{fmt(h.old, l.unit)} → {fmt(h.new, l.unit)}</td></tr>
              );
            })}
          </tbody></table>
        </>
      )}
      {ck.length > 0 && (
        <>
          <h4>Checks for {plabel(p)}</h4>
          <table><tbody>{ck.map((x, k) => <tr key={k}><td>{x.name}</td><td className={`st-${x.status}`}>{x.status}</td></tr>)}</tbody></table>
        </>
      )}
    </aside>
  );
}
