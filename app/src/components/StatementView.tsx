"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CompanyData, Line, Src } from "@/lib/types";
import { buildModel, idents, type Model } from "@/lib/model";
import { filingUrl, fmt, mmmyy, plabel } from "@/lib/format";
import { Toolbar, usePrefs, visibleIdx } from "./Prefs";
import { ChartModal } from "./ChartModal";
import { RowMenu } from "./RowMenu";
import { buildFields } from "./fields";

const CALC: Record<string, string> = { R: "Reported", D: "Derived from year-to-date figures", P: "Balancing line", C: "Calculated", M: "Manual entry" };

function srcRows(m: Model, l: Line, idx: number[]) {
  const tags = new Map<string, Record<number, number>>();
  for (const i of idx) {
    const c = m.d.cells[m.freq][l.id]?.[i];
    const seen: Record<string, boolean> = {};
    for (const s of c?.src || []) {
      const k = String(s[0]);
      if (k === "formula" || k === "manual") continue;
      const v = (Number(s[1]) || 1) * Number(s[2]) / (l.unit === "per_share" || l.unit === "pct" ? 1 : 1e6);
      if (!tags.has(k)) tags.set(k, {});
      const row = tags.get(k)!;
      row[i] = (row[i] ?? 0) + (seen[k] ? -v : v);
      seen[k] = true;
    }
  }
  return [...tags.entries()];
}

export function StatementView({ d, st, title }: { d: CompanyData; st: "IS" | "BS" | "CF"; title: string }) {
  const { prefs } = usePrefs();
  const m = useMemo(() => buildModel(d, prefs.freq, prefs.split), [d, prefs.freq, prefs.split]);
  const P = d.periods[prefs.freq];
  const idx = visibleIdx(P.length, prefs.range, prefs.freq);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<{ id: string; i: number } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [chart, setChart] = useState<string | null>(null);
  const fields = useMemo(() => buildFields(m), [m]);
  const tw = useRef<HTMLDivElement>(null);
  useEffect(() => { if (tw.current) tw.current.scrollLeft = tw.current.scrollWidth; }, [prefs.freq, prefs.range, st]);
  useEffect(() => setSel(null), [prefs.freq, st]);
  const lines = d.lines.filter((l) => l.st === st && !l.hidden);
  const checks = d.checks[prefs.freq];

  const csv = () => {
    const q = (s: unknown) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const out = [["Line", ...idx.map((i) => plabel(P[i]))].map(q).join(","), ["Period end", ...idx.map((i) => P[i].end)].map(q).join(",")];
    for (const l of lines) {
      if (l.kind === "header") continue;
      out.push([q(l.label), ...idx.map((i) => (l.kind === "meta" ? q(d.cells[prefs.freq][l.id]?.[i]?.t) : m.cols[i][l.id] ?? ""))].join(","));
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([out.join("\n")], { type: "text/csv" }));
    a.download = `${d.ticker}_${st}_${prefs.freq === "A" ? "annual" : "quarterly"}.csv`;
    a.click();
  };

  return (
    <>
      <Toolbar title={title}><button className="btn ghost" onClick={csv}>Export CSV</button></Toolbar>
      <div className="units">USD millions except per-share data; shares in millions.{d.splits.length ? (prefs.split ? " Per-share data split-adjusted." : " Per-share data on the share basis when first reported.") : ""}</div>
      <div className="tw" ref={tw}>
        <table className="st">
          <thead>
            <tr>
              <th className="lab">{prefs.freq === "A" ? "For the Fiscal Period Ending" : "For the Quarter Ending"}</th>
              {idx.map((i) => {
                const fail = (checks[i] || []).some((c) => c.status === "fail");
                return (
                  <th key={i}>{plabel(P[i])}{fail && <span className="flag" title="A data check failed for this period" />}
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
                <tr key={l.id} className={`${l.bold ? "bold" : ""} ${l.memo ? "memo" : ""}`}>
                  <td className={`lab${l.kind === "meta" ? "" : " clk"}`} title={tip}
                    onClick={(e) => { if (l.kind !== "meta" && !(e.target as HTMLElement).classList.contains("tog")) setMenu({ id: l.id, x: e.clientX, y: e.clientY }); }}>
                    <span className="tog" onClick={canOpen ? toggle : undefined}>{canOpen ? (open ? "⊟" : "⊞") : ""}</span>
                    {l.label}{l.kind === "plug" && <span style={{ color: "var(--muted)" }}> *</span>}
                  </td>
                  {idx.map((i) => {
                    const c = d.cells[prefs.freq][l.id]?.[i];
                    const changed = d.history[`${prefs.freq}|${P[i].id}|${l.id}`];
                    const cls = ["num", c?.c === "D" ? "deriv" : "", c?.c === "M" ? "manual" : "", changed?.some((h) => h.correction) ? "chg" : "",
                      sel && sel.id === l.id && sel.i === i ? "sel" : ""].join(" ");
                    return (
                      <td key={i} className={cls} onClick={() => setSel({ id: l.id, i })}>
                        {l.kind === "meta" ? c?.t || "" : fmt(m.cols[i][l.id], l.unit)}
                        {l.kind !== "meta" && c?.r ? <sup className="r">r</sup> : null}
                      </td>
                    );
                  })}
                </tr>,
                open && (l.kind === "plug"
                  ? <tr key={l.id + "_f"} className="src"><td className="lab">= {l.formula}</td>{idx.map((i) => <td key={i} />)}</tr>
                  : srcRows(m, l, idx).map(([tag, vals]) => (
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
      {sel && <SourcePanel m={m} id={sel.id} i={sel.i} onClose={() => setSel(null)} />}
      {menu && (
        <RowMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          ["Chart", () => setChart(menu.id)],
          ...((["input", "plug"].includes(m.byId.get(menu.id)?.kind || "")) ? [[openRows.has(menu.id) ? "Hide XBRL tags" : "Show XBRL tags", () => {
            const s = new Set(openRows); s.has(menu.id) ? s.delete(menu.id) : s.add(menu.id); setOpenRows(s);
          }] as [string, () => void]] : []),
          ["Source for latest period", () => setSel({ id: menu.id, i: idx[idx.length - 1] })],
        ]} />
      )}
      {chart && <ChartModal m={m} P={P} idx={idx} fields={fields} initial={chart} onClose={() => setChart(null)} />}
    </>
  );
}

function SourcePanel({ m, id, i, onClose }: { m: Model; id: string; i: number; onClose: () => void }) {
  const { d, freq } = m;
  const l = m.byId.get(id)!, p = d.periods[freq][i], c = d.cells[freq][id]?.[i];
  const hist = d.history[`${freq}|${p.id}|${id}`] || [];
  const expr = l.formula || (c?.src?.[0]?.[0] === "formula" ? String(c.src[0][1]) : null);
  const facts = (c?.src || []).filter((s) => s[0] !== "formula");
  const ck = (d.checks[freq][i] || []).filter((x) => x.status !== "na");
  const cikFor = (accn: string) => d.filings[accn] || d.cik;
  const div = l.unit === "per_share" || l.unit === "pct" ? 1 : 1e6;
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
          <table><thead><tr><th>Tag</th><th>As filed</th><th>Filing</th></tr></thead><tbody>
            {facts.map((s: Src, k) => s[0] === "manual" ? (
              <tr key={k}><td>Manual entry{s[8] ? `: ${s[8]}` : ""}</td><td className="n">{fmt(Number(s[2]), "usd")}</td><td>{String(s[3] || "")}</td></tr>
            ) : (
              <tr key={k}>
                <td>{d.tagLabels[String(s[0])] || String(s[0])}<br /><code>{String(s[0])}</code>{s[8] ? <><br />{String(s[8])}</> : null}
                  <br /><span style={{ color: "var(--muted)" }}>{s[6] ? `${s[6]} to ` : "at "}{String(s[7])}</span></td>
                <td className="n">{Number(s[1]) < 0 ? "−" : ""}{fmt(Number(s[2]) / div, l.unit)}</td>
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
