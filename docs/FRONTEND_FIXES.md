# Frontend fixes (QA report, section A: Frontend #1-#8)

Branch: VRD-6142-xbrl-address-frontend-issues-found-during-qa-testing (built on VRD-6143, the backend fixes).
Only `app/src` changed. The database schema and pipeline are untouched.

| QA item | What was wrong | What changed | Files |
|---|---|---|---|
| A#1 Sidebar button disappears | Collapsed sidebar was `overflow:hidden`, which also clipped the reopen button. | The nav element never clips. Only its contents (`.pane-in`) are hidden when collapsed, so the button stays visible and clickable. | globals.css, NavPane.tsx |
| A#2 Chart popup crashes on empty data | Popup read `sel[0]` and `idx[last]` without checking they exist. | Empty-state message when the field or the periods are missing. "Source for latest period" is only offered when a period exists; the source panel returns safely if its line or period is missing. | ChartModal.tsx, StatementView.tsx |
| A#3 Manual numbers overwritten | Browser recalculated subtotal/calc cells marked `M`. | `M` cells keep their stored value (split toggle still applied for share and per-share lines), matching `pipeline/build.py`. | lib/model.ts |
| A#4 Source popup details | Share breakdown was pre-split; manual note not shown; manual rows always formatted as dollars; repeated tags subtracted by position. | Facts are brought onto the same share basis as the cell (also with the split toggle off). The saved `note` is shown as "Manual note". Manual rows use the line's unit. A fact's sign comes from its own dates: a prior year-to-date fact ending before the period is subtracted and shown with a minus. | StatementView.tsx |
| A#5 Missing database / blank dates | A missing `edgar.db` gave a raw 500; blank dates showed `undefined-`. | "No data yet - run the data build" screen (root layout and each data route). `mmmyy` and `monthName` show an en dash for blank values. | lib/db.ts, SetupNeeded.tsx, layout.tsx, page.tsx, [ticker]/layout.tsx, [ticker]/[view]/page.tsx, lib/format.ts, globals.css |
| A#6 Peers quirks | Different growth formula from Ratios; full page reload on ticker click; missing years showed as FY2026. | One shared `growthPct` helper (lib/calc.ts) used by Ratios, Peers and the % change chart. Ticker uses `next/link`. A missing year shows an en dash. | lib/calc.ts, metrics.ts, PeersView.tsx, ChartModal.tsx |
| A#7 Mobile and keyboard | No narrow layout; some clickable items not keyboard reachable; company list didn't close; RowMenu could leak a window listener. | Under 700px: the menu is a drawer with a floating button, label column and popups shrink. Row labels, XBRL toggles, switches, menu items, nav headers and Peers column headers work with Tab/Enter/Space. Company list closes on outside click and Escape. RowMenu cancels its pending timer on close; arrows/Escape work and focus returns to the opener. Escape closes source panels. | globals.css, NavPane.tsx, RowMenu.tsx, Prefs.tsx, NotesTable.tsx, StatementView.tsx, PeersView.tsx, lib/a11y.ts |
| A#8 Chart and CSV cleanup | Unused `horizontal` prop; chart started at 900px; tooltip could leave the chart; CSV object URL never released. | Prop removed. Width is measured from the container before the first paint. The tooltip flips and clamps inside the plot area. `URL.revokeObjectURL` is called after the download starts. | Chart.tsx, StatementView.tsx |

Notes
- Number cells are not individual Tab stops (a statement has ~2,000 of them). The keyboard route to a source panel is: Tab to a row label, Enter, then "Source for latest period".
- The mobile menu button is a floating button at the bottom-left of the screen.
