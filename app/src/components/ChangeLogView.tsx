"use client";
import { useState } from "react";
import type { Correction } from "@/lib/types";
import { fmt } from "@/lib/format";

export function ChangeLogView({ rows, corrections }: { rows: Record<string, any>[]; corrections: Correction[] }) {
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
  return (
    <>
      <div className="toolbar"><h2>Change Log</h2></div>
      <h3>Corrections</h3>
      {corrections.length === 0 ? <div className="note">No corrections logged for this company yet (mapping/corrections.yaml).</div> : (
        <div className="grid-wrap"><table className="grid">
          <thead><tr><th>ID</th><th className="l">Date</th><th className="l">Period</th><th className="l">Line</th><th className="l">What was wrong</th><th className="l">Fix</th></tr></thead>
          <tbody>{corrections.map((c) => (
            <tr key={c.id} className={selectedRow === `correction:${c.id}` ? "row-sel" : ""} onClick={() => setSelectedRow(`correction:${c.id}`)}>
              <td>{c.id}</td><td className="l">{c.date}</td><td className="l">{c.period || "all"}</td><td className="l">{c.line || "all"}</td>
              <td style={{ textAlign: "left", whiteSpace: "normal" }}>{c.note}</td><td style={{ textAlign: "left", whiteSpace: "normal" }}>{c.fix}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      <h3 style={{ marginTop: 24 }}>Value changes between builds</h3>
      {rows.length === 0 ? <div className="note">No values have changed since the first build.</div> : (
        <div className="grid-wrap"><table className="grid">
          <thead><tr><th>Build</th><th className="l">Period</th><th className="l">Line</th><th>Was</th><th>Now</th><th className="l">Correction</th></tr></thead>
          <tbody>{rows.map((r, k) => (
            <tr key={k} className={selectedRow === `change:${k}` ? "row-sel" : ""} onClick={() => setSelectedRow(`change:${k}`)}>
              <td>{String(r.ts).replace("T", " ")}</td><td className="l">{r.period_id}</td><td className="l">{r.label || r.line_id}</td>
              <td>{fmt(r.old_v)}</td><td>{fmt(r.new_v)}</td><td className="l">{r.correction_id || ""}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  );
}
