"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { CompanySummary } from "@/lib/types";
import { usePrefs } from "./Prefs";
import { VIEWS } from "@/lib/views";
import { onActivate } from "@/lib/a11y";


export function NavPane({ companies, ticker, view }: { companies: CompanySummary[]; ticker: string; view: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [listOpen, setListOpen] = useState(false);
  const [q, setQ] = useState("");
  const { prefs, set } = usePrefs();
  const router = useRouter();
  const indexRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const shown = companies.filter((c) => `${c.ticker} ${c.name}`.toLowerCase().includes(q.toLowerCase()));

  // The company list closes on a click anywhere else, and on Escape.
  useEffect(() => {
    if (!listOpen) return;
    const off = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !indexRef.current?.contains(t)) setListOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setListOpen(false); indexRef.current?.focus(); } };
    window.addEventListener("mousedown", off);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", off); window.removeEventListener("keydown", esc); };
  }, [listOpen]);

  // On a phone the menu is a drawer over the page, so close it after choosing something.
  const closeOnPhone = () => { if (window.matchMedia("(max-width: 700px)").matches) set({ navOpen: false }); };

  return (
    <nav className="pane">
      {/* The toggle sits on the nav element itself, outside .pane-in, so it stays visible when the menu is collapsed. */}
      <button type="button" className="collapse" title={prefs.navOpen ? "Hide menu" : "Show menu"} aria-label={prefs.navOpen ? "Hide menu" : "Show menu"}
        aria-expanded={prefs.navOpen} onClick={() => set({ navOpen: !prefs.navOpen })}>
        {prefs.navOpen ? "◀" : "▶"}
      </button>
      <div className="pane-in">
        <div className="index" ref={indexRef} role="button" tabIndex={0} aria-expanded={listOpen} onClick={() => setListOpen(!listOpen)}
          onKeyDown={onActivate(() => setListOpen(!listOpen))}>
          Company Index <span style={{ fontSize: 10 }}>{listOpen ? "▲" : "▼"}</span>
        </div>
        {listOpen && (
          <div className="list" ref={listRef}>
            <input autoFocus placeholder="Search ticker or name" aria-label="Search ticker or name" value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) { setListOpen(false); closeOnPhone(); router.push(`/${shown[0].ticker}/${view}`); } }} />
            {shown.map((c) => (
              <Link key={c.ticker} href={`/${c.ticker}/${view}`} className={c.ticker === ticker ? "on" : ""} onClick={() => { setListOpen(false); closeOnPhone(); }}>
                <span>{c.ticker}</span><span>{c.name}</span>
              </Link>
            ))}
          </div>
        )}
        {VIEWS.map((g) => {
          const isOpen = open[g.group] ?? true;
          const toggle = () => setOpen({ ...open, [g.group]: !isOpen });
          return (
            <div className="grp" key={g.group}>
              <div className="gh" role="button" tabIndex={0} aria-expanded={isOpen} onClick={toggle} onKeyDown={onActivate(toggle)}>
                {g.group} <span className="car">{isOpen ? "▲" : "▼"}</span>
              </div>
              {isOpen && g.items.map(([k, label]) => (
                <Link key={k} href={`/${ticker}/${k}`} className={`it${k === view ? " on" : ""}`} onClick={closeOnPhone}>{label}</Link>
              ))}
            </div>
          );
        })}
      </div>
    </nav>
  );
}

export function Shell({ children, nav }: { children: React.ReactNode; nav: React.ReactNode }) {
  const { prefs } = usePrefs();
  return <div className={`shell${prefs.navOpen ? "" : " collapsed"}`}>{nav}<main className="content">{children}</main></div>;
}
