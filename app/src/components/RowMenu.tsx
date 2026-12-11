"use client";
import { useEffect, useRef } from "react";

/** Small menu that opens where a row label was clicked. */
export function RowMenu({ x, y, items, onClose }: { x: number; y: number; items: [string, () => void][]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const off = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    setTimeout(() => window.addEventListener("mousedown", off), 0);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", off); window.removeEventListener("keydown", esc); };
  }, [onClose]);
  return (
    <div className="rowmenu" ref={ref} style={{ left: Math.min(x, window.innerWidth - 190), top: Math.min(y + 4, window.innerHeight - 40 * items.length) }}>
      {items.map(([label, fn]) => <div key={label} onClick={() => { fn(); onClose(); }}>{label}</div>)}
    </div>
  );
}
