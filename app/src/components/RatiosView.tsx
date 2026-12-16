"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CompanyData } from "@/lib/types";
import { buildModel } from "@/lib/model";
import { fmt, mmmyy, plabel } from "@/lib/format";
import { Toolbar, usePrefs, visibleIdx } from "./Prefs";
import { METRIC_GROUPS } from "./metrics";
import { ChartModal } from "./ChartModal";
import { RowMenu } from "./RowMenu";
import { buildFields } from "./fields";

export function RatiosView({ d }: { d: CompanyData }) {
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
  const tw = useRef<HTMLDivElement>(null);
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [chart, setChart] = useState<string | null>(null);
  const fields = useMemo(() => buildFields(m), [m]);
  useEffect(() => { if (tw.current) tw.current.scrollLeft = tw.current.scrollWidth; }, [prefs.freq, prefs.range]);
  return (
    <>
      <Toolbar title="Key Ratios" />
      <div className="units">Quarterly returns and turnover are annualized. Growth is versus the same period a year earlier.</div>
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
                const boundary = prefs.freq === "Q" ? [P[i - 1]?.fy !== P[i].fy ? "fy-start" : "", P[i + 1]?.fy !== P[i].fy ? "fy-end" : ""].filter(Boolean).join(" ") : "";
                return <th key={i} className={boundary}>{plabel(P[i])}<span className="d">{mmmyy(P[i].end)}</span></th>;
              })}
            </tr>
          </thead>
          <tbody>
            {METRIC_GROUPS.map((g) => [
              <tr key={g.group} className="hdr"><td className="lab">{g.group}</td>{idx.map((i) => <td key={i} className={prefs.freq === "Q" ? [P[i - 1]?.fy !== P[i].fy ? "fy-start" : "", P[i + 1]?.fy !== P[i].fy ? "fy-end" : ""].filter(Boolean).join(" ") : ""} />)}</tr>,
              ...g.items.map((x) => (
                <tr key={x.id} className={selectedRow === x.id ? "row-sel" : ""}>
                  <td className="lab clk" onClick={(e) => { setSelectedRow(x.id); setMenu({ id: `ratio:${x.id}`, x: e.clientX, y: e.clientY }); }}>{x.label}</td>
                  {idx.map((i) => {
                    const boundary = prefs.freq === "Q" ? [P[i - 1]?.fy !== P[i].fy ? "fy-start" : "", P[i + 1]?.fy !== P[i].fy ? "fy-end" : ""].filter(Boolean).join(" ") : "";
                    return <td key={i} className={`num ${boundary}`} style={{ cursor: "default" }} onClick={() => setSelectedRow(x.id)}>{fmt(x.f(m, i), x.unit)}</td>;
                  })}
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </div>
      <div className="legendnote"><span>Click a ratio name to chart it</span></div>
      {menu && <RowMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[["Chart", () => setChart(menu.id)]]} />}
      {chart && <ChartModal m={m} P={P} idx={idx} fields={fields} initial={chart} onClose={() => setChart(null)} />}
    </>
  );
}
