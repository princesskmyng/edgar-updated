# EDGAR Financials

CapIQ-style statements, ratios and charts built from SEC EDGAR XBRL filings. 10-company beta
(AAPL, NVDA, MSFT, AMZN, GOOGL, META, WMT, JNJ, XOM, PG), annual and quarterly from FY2009.

## Setup (once)

    pip install requests pyyaml
    setx SEC_USER_AGENT "Your Name your@email"      (Windows; open a new terminal after. SEC asks for a contact.)
    npm run setup                                   (from this folder; installs the app)

Needs Node 22.13 or newer (the app reads SQLite with Node's built-in `node:sqlite`).

## Run

    npm run dev            open http://localhost:3000
    npm run data           rebuild the database from cached filings (after a mapping change)
    npm run data:refresh   download the latest filings, then rebuild
    python pipeline/build.py MSFT     rebuild one company

If `python` isn't found on Windows, use `py pipeline/build.py ...`.

## Layout

- `pipeline/` - Python build: SEC downloads (`sec.py`), company-specific tags read from filings (`ext.py`),
  note-level data broken out by segment/product/region/plan (`dims.py`, tables in `notes.py`),
  the engine (`build.py`) and the SQLite store (`db.py`). The first build for a new company reads every 10-K/10-Q
  it has filed since 2009 (cached in `data/raw/dims`), so it takes a few minutes per company; later builds only read new filings.
- `mapping/` - the mapping library:
  - `companies.yaml` - tickers, CIKs, predecessor CIKs (e.g. Google Inc. for Alphabet), splits. Add companies here.
  - `template.yaml` - every line item: label, order, ranked XBRL tags, formulas, checks.
  - `companies/<TICKER>.yaml` - company overrides (tags, year ranges, extra helper lines, `values:` for hand-entered cells).
  - `unusual_items.yaml` - what is pulled out as unusual items, per company.
  - `segments.yaml` - segment views (business / product / geography), metric tags, and per-company merges/moves for
    renamed or reorganized segments.
  - `industry.yaml` - the tagged note disclosures on the Industry Specific page (backlog, stores, oil & gas, inventory,
    pensions, other).
  - `corrections.yaml` - log of data issues reported and how they were fixed.
- `tests/reference_values.yaml` - verified figures every build must reproduce. Each correction adds one.
- `data/edgar.db` - SQLite database the app reads (raw facts, built values, checks, value history, corrections).
- `app/` - Next.js app (nav pane, statements, overview charts, ratios, peers, data checks, change log).

## Corrections workflow

1. Send a note: "XYZ FY2019 R&D is wrong".
2. The fix goes into the mapping (company rule, year-range rule, global rule, or a hand-entered value), plus an entry in
   `corrections.yaml` and a reference value in `tests/reference_values.yaml`.
3. Rebuild. Every changed value is recorded in the database with the correction ID. In the app, changed cells are
   underlined; click one to see was/now and why. The Change Log page lists all changes.

## Front-end updates (16 December 2026)

- Statement rows highlight when selected; clicking a value still opens its source details. The selected-row color was darkened slightly.
- Segments, Industry Specific and Key Ratios rows also highlight when selected.
- Quarterly statement, segment, industry and ratio tables group periods by fiscal year, with thin divider lines between years and Q1/Q4 emphasis where shown.
- Change Log rows highlight when selected, and its tables use simple row rules rather than an outer border.

## How values are picked

- Ranked tag lists per line; first tag with a value wins. Balancing lines (*) make each statement tie to reported totals.
- Quarterly figures come from 10-Qs; Q4 = full year less 9 months. Cash flow quarters come from year-to-date figures.
- Values come from the latest filing that reports the whole statement for that period (restated where restated).
- Automatic clean-up: share counts tagged in thousands, filings that tagged a value with the wrong sign, and facts a
  filing put under the wrong period are detected and fixed or dropped.
- Share counts and per-share data are split-adjusted at fact level by filing date.
