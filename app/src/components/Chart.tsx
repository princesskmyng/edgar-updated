"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { fmtN } from "@/lib/format";

export interface Series { name: string; values: (number | null)[]; color: string; colors?: (string | null)[] }
interface Props { title: string; sub?: string; labels: string[]; series: Series[]; kind?: "bar" | "line"; unit?: "usd" | "pct" | "x" | "per_share" | "shares" | "num"; stacked?: boolean; height?: number }

const niceTicks = (lo: number, hi: number, n = 4) => {
  if (lo === hi) hi = lo + 1;
  const step0 = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= step0)!;
  const out: number[] = [];
  for (let x = Math.floor(lo / step) * step; x <= Math.ceil(hi / step) * step + step / 2; x += step) out.push(+x.toFixed(10));
  return out;
};
// decimals needed so every tick label is exact (2.5 -> 1, 0.25 -> 2)
const dec = (step: number) => { for (let d = 0; d < 4; d++) if (Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-6) return d; return 4; };
function axisFmt(ticks: number[], unit: Props["unit"]) {
  const step = Math.abs(ticks[1] - ticks[0]) || 1, top = Math.max(...ticks.map(Math.abs));
  if (unit === "pct") return (v: number) => `${fmtN(v, dec(step))}%`;
  if (unit === "x") return (v: number) => `${fmtN(v, dec(step))}x`;
  if (unit === "per_share") return (v: number) => `${v < 0 ? "−" : ""}$${fmtN(Math.abs(v), dec(step))}`;
  if (unit === "num") return (v: number) => fmtN(v, dec(step));
  const big = top >= 1000, d = big ? dec(step / 1000) : dec(step);
  const pre = unit === "usd" ? "$" : "";
  return (v: number) => (v === 0 ? `${pre}0` : `${v < 0 ? "−" : ""}${pre}${fmtN(Math.abs(big ? v / 1000 : v), d)}${big ? "B" : unit === "usd" ? "M" : "M"}`);
}
const TIP_W = 190; // approximate tooltip width, used to keep it inside the chart
const tipFmt = (v: number | null, unit: Props["unit"]) =>
  v == null ? "–" : unit === "pct" ? `${fmtN(v, 1)}%` : unit === "x" ? `${fmtN(v, 1)}x` : unit === "per_share" ? `$${fmtN(v, 2)}` : unit === "usd" ? `${v < 0 ? "−" : ""}$${fmtN(Math.abs(v), 0)}M` : unit === "num" ? fmtN(v, Math.abs(v) < 100 && v % 1 ? 2 : 0) : `${fmtN(v, 0)}M`;

export function Chart({ title, sub, labels, series: S, kind = "bar", unit = "usd", stacked = false, height = 230 }: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Width comes from the container, measured before the first paint (no 900px flash), then kept in sync.
  const [W, setW] = useState(0);
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setW(Math.max(200, Math.floor(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height, pad = { l: 52, r: 12, t: 10, b: 24 };
  if (!W) return <div className="chart" ref={box} style={{ minHeight: H }} />;
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b, n = Math.max(1, labels.length);
  let lo = 0, hi = 0;
  labels.forEach((_, i) => {
    if (stacked) {
      let pos = 0, neg = 0;
      S.forEach((s) => { const v = s.values[i]; if (v && v > 0) pos += v; else if (v && v < 0) neg += v; });
      hi = Math.max(hi, pos); lo = Math.min(lo, neg);
    } else S.forEach((s) => { const v = s.values[i]; if (v != null) { hi = Math.max(hi, v); lo = Math.min(lo, v); } });
  });
  const ticks = niceTicks(lo, hi); lo = ticks[0]; hi = ticks[ticks.length - 1];
  const af = axisFmt(ticks, unit);
  const y = (v: number) => pad.t + ih - ((v - lo) / (hi - lo)) * ih;
  const band = iw / n, x = (i: number) => pad.l + band * i + band / 2;
  const groups = stacked ? 1 : S.length;
  const bw = Math.min(46, Math.max(2, (band * 0.62) / groups));
  const rr = Math.min(2, bw / 2);
  const every = Math.ceil(n / 18);
  const bar = (x0: number, y0: number, y1: number, w: number) => {
    const h = Math.abs(y1 - y0); if (h < 0.5) return "";
    const r = Math.min(rr, h), up = y1 < y0;
    return up
      ? `M${x0},${y0}V${y1 + r}Q${x0},${y1} ${x0 + r},${y1}H${x0 + w - r}Q${x0 + w},${y1} ${x0 + w},${y1 + r}V${y0}Z`
      : `M${x0},${y0}V${y1 - r}Q${x0},${y1} ${x0 + r},${y1}H${x0 + w - r}Q${x0 + w},${y1} ${x0 + w},${y1 - r}V${y0}Z`;
  };
  const marks: React.ReactNode[] = [];
  if (kind === "bar") {
    labels.forEach((_, i) => {
      if (stacked) {
        let pos = 0, neg = 0;
        S.forEach((s, k) => {
          const v = s.values[i]; if (!v) return;
          const base = v > 0 ? pos : neg, top = base + v;
          const y0 = y(base) + (base !== 0 ? (v > 0 ? -1 : 1) : 0);
          marks.push(<path key={`${i}-${k}`} d={bar(x(i) - bw / 2, y0, y(top), bw)} fill={s.colors?.[i] || s.color} />);
          if (v > 0) pos = top; else neg = top;
        });
      } else {
        S.forEach((s, k) => {
          const v = s.values[i]; if (v == null) return;
          const x0 = x(i) - (bw * S.length + 2 * (S.length - 1)) / 2 + k * (bw + 2);
          marks.push(<path key={`${i}-${k}`} d={bar(x0, y(0), y(v), bw)} fill={s.colors?.[i] || s.color} />);
        });
      }
    });
  } else {
    S.forEach((s, k) => {
      let d = "", pen = false;
      s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i)},${y(v)}`; pen = true; });
      marks.push(<path key={`l${k}`} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />);
      let li = s.values.length - 1; while (li >= 0 && s.values[li] == null) li--;
      if (li >= 0) marks.push(<circle key={`c${k}`} cx={x(li)} cy={y(s.values[li]!)} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />);
    });
  }
  return (
    <div className="chart" ref={box}>
      {title && <h3>{title}</h3>}
      {sub && <div className="cs">{sub}</div>}
      <div className="plot">
      <svg width={W} height={H} role="img" aria-label={title}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(), mx = e.clientX - r.left;
          if (mx < pad.l || mx > W - pad.r) return setHover(null);
          setHover({ i: Math.max(0, Math.min(n - 1, Math.floor((mx - pad.l) / band))), x: mx, y: e.clientY - r.top });
        }}
        onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={10.5} fill="#666">{af(t)}</text>
          </g>
        ))}
        {labels.map((lab, i) => ((n - 1 - i) % every ? null : (
          <text key={i} x={x(i)} y={H - 7} textAnchor={i === n - 1 && n > 1 ? "end" : "middle"} dx={i === n - 1 && n > 1 ? band / 2 - 2 : 0} fontSize={10.5} fill="#666">{lab}</text>
        )))}
        {hover && kind === "line" && <line x1={x(hover.i)} x2={x(hover.i)} y1={pad.t} y2={pad.t + ih} stroke="var(--axis)" />}
        {hover && kind === "bar" && <rect x={pad.l + band * hover.i} y={pad.t} width={band} height={ih} fill="rgba(0,0,0,0.04)" />}
        {marks}
      </svg>
      {hover && (
        <div className="tip" style={{ left: Math.max(4, hover.x + 14 + TIP_W > W ? hover.x - 14 - TIP_W : hover.x + 14), top: Math.max(0, Math.min(hover.y + 12, H - (22 + 17 * S.length))) }}>
          <b>{labels[hover.i]}</b>
          {S.map((s) => <div className="row" key={s.name}><span>{S.length > 1 && <i style={{ background: s.color }} />}{s.name}</span><span>{tipFmt(s.values[hover.i], unit)}</span></div>)}
        </div>
      )}
      </div>
      {S.length > 1 && <div className="lg">{S.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
    </div>
  );
}
