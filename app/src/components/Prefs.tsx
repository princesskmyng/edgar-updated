"use client";
import { createContext, useContext, useEffect, useState } from "react";
import type { Freq } from "@/lib/types";
import { onActivate } from "@/lib/a11y";

export interface Prefs { freq: Freq; split: boolean; range: string; navOpen: boolean }
const DEFAULT: Prefs = { freq: "A", split: true, range: "all", navOpen: true };
const Ctx = createContext<{ prefs: Prefs; set: (p: Partial<Prefs>) => void }>({ prefs: DEFAULT, set: () => {} });

/** View settings shared across pages and remembered between visits. */
export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT);
  useEffect(() => {
    let saved: Partial<Prefs> = {};
    try { const s = localStorage.getItem("edgar-prefs"); if (s) saved = JSON.parse(s); } catch {}
    // On a phone the menu is a drawer over the page, so start with it closed (not saved).
    const narrow = window.matchMedia("(max-width: 700px)").matches;
    setPrefs({ ...DEFAULT, ...saved, ...(narrow ? { navOpen: false } : {}) });
  }, []);
  const set = (p: Partial<Prefs>) =>
    setPrefs((cur) => {
      const next = { ...cur, ...p };
      try { localStorage.setItem("edgar-prefs", JSON.stringify(next)); } catch {}
      return next;
    });
  return <Ctx.Provider value={{ prefs, set }}>{children}</Ctx.Provider>;
}
export const usePrefs = () => useContext(Ctx);

export function Switch({ left, right, on, onChange }: { left: string; right: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <span className={`sw${on ? " on" : ""}`} onClick={() => onChange(!on)} role="switch" aria-checked={on} aria-label={`${left} / ${right}`} tabIndex={0}
      onKeyDown={onActivate(() => onChange(!on))}>
      <span className="off-l">{left}</span>
      <span className="track"><span className="knob" /></span>
      <span>{right}</span>
    </span>
  );
}

/** Annual/Quarterly, period range and split controls. */
export function Toolbar({ title, showSplit = true, showFreq = true, children }: { title: string; showSplit?: boolean; showFreq?: boolean; children?: React.ReactNode }) {
  const { prefs, set } = usePrefs();
  const a = prefs.freq === "A";
  return (
    <div className="toolbar">
      <h2>{title}</h2>
      {children}
      {showFreq && <Switch left="Annual" right="Quarterly" on={!a} onChange={(q) => set({ freq: q ? "Q" : "A", range: prefs.range })} />}
      <label className="sw">
        Show{" "}
        <select className="sel" value={prefs.range} onChange={(e) => set({ range: e.target.value })}>
          <option value="all">All</option>
          <option value="10">{a || !showFreq ? "10 years" : "40 quarters"}</option>
          <option value="5">{a || !showFreq ? "5 years" : "20 quarters"}</option>
          <option value="2">{a || !showFreq ? "2 years" : "8 quarters"}</option>
        </select>
      </label>
      {showSplit && <Switch left="Original basis" right="Split-adjusted" on={prefs.split} onChange={(v) => set({ split: v })} />}
    </div>
  );
}

export function visibleIdx(n: number, range: string, freq: Freq) {
  const k = range === "all" ? n : freq === "A" ? +range : +range * 4;
  return [...Array(n).keys()].slice(Math.max(0, n - k));
}
