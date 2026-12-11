"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CompanySummary } from "@/lib/types";
import { usePrefs } from "./Prefs";
import { VIEWS } from "@/lib/views";


export function NavPane({ companies, ticker, view }: { companies: CompanySummary[]; ticker: string; view: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [listOpen, setListOpen] = useState(false);
  const [q, setQ] = useState("");
  const { prefs, set } = usePrefs();
  const router = useRouter();
  const shown = companies.filter((c) => `${c.ticker} ${c.name}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <nav className="pane">
      <span className="collapse" title={prefs.navOpen ? "Hide menu" : "Show menu"} onClick={() => set({ navOpen: !prefs.navOpen })}>
        {prefs.navOpen ? "◀" : "▶"}
      </span>
      <div className="index" onClick={() => setListOpen(!listOpen)}>
        Company Index <span style={{ fontSize: 10 }}>{listOpen ? "▲" : "▼"}</span>
      </div>
      {listOpen && (
        <div className="list">
          <input autoFocus placeholder="Search ticker or name" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) { setListOpen(false); router.push(`/${shown[0].ticker}/${view}`); } }} />
          {shown.map((c) => (
            <Link key={c.ticker} href={`/${c.ticker}/${view}`} className={c.ticker === ticker ? "on" : ""} onClick={() => setListOpen(false)}>
              <span>{c.ticker}</span><span>{c.name}</span>
            </Link>
          ))}
        </div>
      )}
      {VIEWS.map((g) => {
        const isOpen = open[g.group] ?? true;
        return (
          <div className="grp" key={g.group}>
            <div className="gh" onClick={() => setOpen({ ...open, [g.group]: !isOpen })}>
              {g.group} <span className="car">{isOpen ? "▲" : "▼"}</span>
            </div>
            {isOpen && g.items.map(([k, label]) => (
              <Link key={k} href={`/${ticker}/${k}`} className={`it${k === view ? " on" : ""}`}>{label}</Link>
            ))}
          </div>
        );
      })}
    </nav>
  );
}

export function Shell({ children, nav }: { children: React.ReactNode; nav: React.ReactNode }) {
  const { prefs } = usePrefs();
  return <div className={`shell${prefs.navOpen ? "" : " collapsed"}`}>{nav}<main className="content">{children}</main></div>;
}
