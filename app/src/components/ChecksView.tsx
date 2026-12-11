"use client";
import type { CompanyData, Freq } from "@/lib/types";
import { fmt, plabel } from "@/lib/format";

export function ChecksView({ d }: { d: CompanyData }) {
  const rows: { f: Freq; p: string; name: string; status: string; a: number | null; b: number | null }[] = [];
  let total = 0, fails = 0;
  for (const f of ["A", "Q"] as Freq[]) {
    d.checks[f].forEach((list, i) => list.forEach((c) => {
      if (c.status !== "na") total++;
      if (c.status === "fail") fails++;
      if (c.status === "fail" || c.status === "info") rows.push({ f, p: plabel(d.periods[f][i]), ...c });
    }));
  }
  const refs = (["A", "Q"] as Freq[]).flatMap((f) => d.checks[f].flatMap((l, i) => l.filter((c) => c.name.startsWith("Reference")).map((c) => ({ p: plabel(d.periods[f][i]), ...c }))));
  return (
    <>
      <div className="toolbar"><h2>Data Checks</h2></div>
      <div className="cards">
        <div className="card"><div className="l">Checks run</div><div className="v">{total.toLocaleString()}</div></div>
        <div className="card"><div className="l">Failed</div><div className={`v ${fails ? "st-fail" : "st-ok"}`}>{fails}</div></div>
        <div className="card"><div className="l">Years / quarters</div><div className="v">{d.periods.A.length} / {d.periods.Q.length}</div></div>
      </div>
      <div className="note">Each period is checked: net income, gross profit and diluted EPS tie to reported figures; assets equal liabilities plus equity; net change in cash ties; balancing lines are not negative; quarters add up to the year; reference values are reproduced.</div>
      {rows.length > 0 && (
        <table className="grid">
          <thead><tr><th>Period</th><th className="l">Check</th><th className="l">Status</th><th>Value</th><th>Compared to</th></tr></thead>
          <tbody>{rows.map((r, k) => (
            <tr key={k}><td>{r.p}</td><td className="l">{r.name}</td>
              <td className={`l st-${r.status}`}>{r.status === "info" ? "info: annual restated later, quarters not" : r.status}</td>
              <td>{fmt(r.a, "usd")}</td><td>{fmt(r.b, "usd")}</td></tr>
          ))}</tbody>
        </table>
      )}
      {refs.length > 0 && (
        <>
          <h3 style={{ marginTop: 24 }}>Reference values</h3>
          <div className="note">Verified figures every build must reproduce (tests/reference_values.yaml).</div>
          <table className="grid">
            <thead><tr><th>Period</th><th className="l">Line</th><th className="l">Status</th><th>Built</th><th>Reference</th></tr></thead>
            <tbody>{refs.map((r, k) => <tr key={k}><td>{r.p}</td><td className="l">{r.name.replace("Reference value: ", "")}</td><td className={`l st-${r.status}`}>{r.status}</td><td>{fmt(r.a, "usd")}</td><td>{fmt(r.b, "usd")}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </>
  );
}
