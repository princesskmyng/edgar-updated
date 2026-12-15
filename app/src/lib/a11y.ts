// Small keyboard helpers for clickable non-button elements (client components only).
import { useEffect } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/** onKeyDown handler: run `fn` on Enter or Space, but only when the element itself has focus
 *  (so a nested button or toggle keeps its own key handling). */
export const onActivate = (fn: (e: ReactKeyboardEvent<HTMLElement>) => void) => (e: ReactKeyboardEvent<HTMLElement>) => {
  if (e.target !== e.currentTarget) return;
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(e); }
};

/** Call `fn` when Escape is pressed while the component is mounted. */
export function useEscape(fn: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") fn(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [fn]);
}
