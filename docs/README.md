# EDGAR Financials: how it works

Standardized financial statements built only from public SEC filings. The data can be redistributed because nothing in it comes from CapIQ or any other licensed source.

The data is not audited. It is built by rules and published as built. There is no analyst review step.

## What it is

- A database of income statement, balance sheet and cash flow data, plus segments and note data, for US filers.
- One CapIQ-style template (about 130 lines), annual and quarterly, from FY2009 (the first year of XBRL) to the latest filing.
- A web app that shows the data: statements, click-a-line charts, segments, industry-specific note data, ratios and peers.
- Beta: 11 companies (AAPL, NVDA, MSFT, AMZN, GOOGL, META, WMT, JNJ, XOM, PG, NVEC). Banks, insurers and REITs are not covered.

## How the data is built

1. **Fetch.** Four SEC calls per company (free, no API key):
   - `www.sec.gov/files/company_tickers.json`: ticker to CIK
   - `data.sec.gov/submissions/CIK##########.json`: list of 10-K and 10-Q filings
   - `data.sec.gov/api/xbrl/companyfacts/CIK##########.json`: every standard-tag number the company has filed
   - `www.sec.gov/Archives/edgar/data/{cik}/{accession}/index.json`: each filing's own XBRL, for company-specific tags and segment, product and region breakdowns

   Everything is cached in `data/raw`. A filing never changes, so each one is downloaded once.
2. **Clean.** For each period, use the latest filing that reports it (so restatements win). Derive Q4 as full year minus nine months. Split-adjust shares and per-share values. Fix common filing errors automatically: share counts filed in thousands, wrong signs, numbers filed under the wrong period.
3. **Map.** Each template line has a ranked list of XBRL tags; the first one with a value wins. Anything not mapped goes to a balancing line (marked *), so totals always match what the company reported.
4. **Publish.** Results are written to `data/edgar.db` (SQLite). The app reads that file.

## Run it

One-time setup:

    pip install requests pyyaml
    setx SEC_USER_AGENT "Your Name your@email"    (the SEC requires a contact)
    npm run setup

Needs Node 22.13 or newer.

Commands, from the project folder:

    npm run data:refresh             download the latest filings, then rebuild every company
    npm run data                     rebuild from cached filings (after a mapping change)
    python pipeline/build.py MSFT    rebuild one company
    npm run dev                      open the app at http://localhost:3000

To add a company, put its ticker, CIK and any stock splits in `mapping/companies.yaml` and rebuild. The first build reads every filing since 2009, which takes a few minutes per company.

## Folder layout

- `pipeline/`: the build, in Python
  - `sec.py`: SEC downloads (throttled to under 10 requests per second)
  - `ext.py`, `dims.py`: read company tags and breakdowns from each filing's XBRL
  - `build.py`: the engine (clean, map, derive)
  - `notes.py`: segment and note tables
  - `db.py`: the SQLite store
- `mapping/`: the rules, as YAML
  - `companies.yaml`: tickers, CIKs, earlier registrants, splits
  - `template.yaml`: every line, its ranked tags and formulas
  - `companies/<TICKER>.yaml`: company overrides, only where needed
  - `unusual_items.yaml`, `segments.yaml`, `industry.yaml`
- `data/`: `raw/` (SEC cache), `out/` (one JSON per company), `edgar.db`
- `app/`: the Next.js app
- `docs/`: this file and the build brief deck (`EDGAR_Data_Build_Brief.pptx`)

## Data model

- Raw, as filed: `companies`, `filings`, `facts`. Facts are never edited.
- Rules: the files in `mapping/`.
- Built, what users see: `periods`, `cells` (one value per company, period and line, with the facts behind it), segment and note tables.

The built tables are regenerated from facts plus rules on every run. Only the facts and the rules need protecting.

## Not built yet

- A scheduler. Today `npm run data:refresh` is run by hand and rebuilds every company. Next step: a job that runs nightly (or weekly), finds new 10-K and 10-Q filings from EDGAR's daily index, fetches and rebuilds only those companies, and writes them to the database.
- The SEC's nightly bulk zips (`companyfacts.zip`, `submissions.zip`) in place of per-company calls, for 1,500 companies.
- Facts reported on two axes at once (e.g. segment by region).
- Separate templates for banks, insurers and REITs.
- History before 2009.

See `EDGAR_Data_Build_Brief.pptx` for the full walkthrough and the developer reference.
