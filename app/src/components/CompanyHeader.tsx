import type { CompanySummary } from "@/lib/types";
import { monthName } from "@/lib/format";

export function CompanyHeader({ c }: { c: CompanySummary }) {
  return (
    <div className="chead">
      <div>
        <div><span className="nm">{c.name}</span><span className="tk">({c.ticker}:USA)</span></div>
        <div className="sic">{c.sic_description || ""} · CIK {c.cik}</div>
      </div>
      <div className="meta">
        <span>FISCAL YEAR END: <b>{c.fye ? monthName(c.fye.slice(0, 2)).toUpperCase() : "–"}</b></span>
        {c.last_filing && <span>LATEST FILING: <b>{c.last_filing.form} {c.last_filing.filed}</b></span>}
        <span>DATA BUILT: <b>{c.built_at.slice(0, 10)}</b></span>
      </div>
    </div>
  );
}
