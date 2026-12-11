// Everything that can be charted: statement lines plus ratios.
import type { Model } from "@/lib/model";
import { val } from "@/lib/model";
import { METRIC_GROUPS } from "./metrics";

export type FUnit = "usd" | "pct" | "x" | "per_share" | "shares" | "num";
export interface Field { key: string; label: string; group: string; unit: FUnit; get: (m: Model, i: number) => number | null }

const ST = { IS: "Income Statement", BS: "Balance Sheet", CF: "Cash Flow" } as const;

export function buildFields(m: Model): Field[] {
  const out: Field[] = [];
  for (const l of m.d.lines) {
    if (l.hidden || l.kind === "header" || l.kind === "meta" || !l.unit || l.unit === "date" || l.unit === "text") continue;
    out.push({ key: l.id, label: l.label, group: ST[l.st], unit: l.unit as FUnit, get: (mm, i) => val(mm, l.id, i) });
  }
  for (const g of METRIC_GROUPS) for (const x of g.items) {
    out.push({ key: `ratio:${x.id}`, label: x.label, group: `Ratios: ${g.group}`, unit: x.unit, get: x.f });
  }
  return out;
}
