"use client";
import { useEffect, useRef } from "react";

/** Small menu that opens where a row label was clicked. Works with the keyboard too:
 *  arrows move, Enter or Space picks, Escape closes and focus goes back to where it was. */
export function RowMenu({ x, y, items, onClose }: { x: number; y: number; items: [string, () => void][]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const off = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current(); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    // Attach the outside-click listener after the click that opened the menu has finished. If the menu
    // closes before that, the cleanup cancels the timer, so no listener is left on the window.
    const timer = setTimeout(() => window.addEventListener("mousedown", off), 0);
    window.addEventListener("keydown", esc);
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      clearTimeout(timer);
      window.removeEventListener("mousedown", off);
      window.removeEventListener("keydown", esc);
      opener?.focus?.();
    };
  }, []);
  const move = (e: React.KeyboardEvent<HTMLDivElement>, fn: () => void) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(e.currentTarget);
    if (e.key === "ArrowDown") { e.preventDefault(); all[(at + 1) % all.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); all[(at - 1 + all.length) % all.length]?.focus(); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); closeRef.current(); }
  };
  return (
    <div className="rowmenu" role="menu" ref={ref} style={{ left: Math.min(x, window.innerWidth - 190), top: Math.min(y + 4, window.innerHeight - 40 * items.length) }}>
      {items.map(([label, fn]) => (
        <div key={label} role="menuitem" tabIndex={0} onClick={() => { fn(); onClose(); }} onKeyDown={(e) => move(e, fn)}>{label}</div>
      ))}
    </div>
  );
}
