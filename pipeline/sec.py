"""SEC download helpers. Set SEC_USER_AGENT to "Your Name your@email" (SEC asks for a real contact)."""
import os, time, json, pathlib, threading
import requests

UA = os.environ.get("SEC_USER_AGENT", "XBRLProject research-contact@example.com")
_last = [0.0]
_lock = threading.Lock()


def get(url):
    """GET with SEC-friendly throttling (<10 req/s, safe across threads) and retries. Returns bytes."""
    for attempt in range(5):
        with _lock:
            wait = 0.12 - (time.time() - _last[0])
            if wait > 0:
                time.sleep(wait)
            _last[0] = time.time()
        try:
            r = requests.get(url, headers={"User-Agent": UA}, timeout=60)
            if r.status_code == 200:
                return r.content
            if r.status_code in (403, 429, 500, 502, 503):
                time.sleep(2 * (attempt + 1))
                continue
            r.raise_for_status()
        except requests.RequestException:
            if attempt == 4:
                raise
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"failed: {url}")


def cik10(cik):
    return f"{int(cik):010d}"


def fetch_company(raw_dir, cik):
    """Download companyfacts + all submissions pages for one company into raw_dir."""
    raw_dir = pathlib.Path(raw_dir)
    raw_dir.mkdir(parents=True, exist_ok=True)
    c = cik10(cik)
    (raw_dir / f"companyfacts_{c}.json").write_bytes(get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{c}.json"))
    sub = get(f"https://data.sec.gov/submissions/CIK{c}.json")
    (raw_dir / f"submissions_{c}.json").write_bytes(sub)
    for f in json.loads(sub)["filings"].get("files", []):
        (raw_dir / f["name"]).write_bytes(get(f"https://data.sec.gov/submissions/{f['name']}"))


def filings(raw_dir, cik):
    """All 10-K/10-Q filings (incl. amendments) for a company: list of dicts."""
    raw_dir = pathlib.Path(raw_dir)
    c = cik10(cik)
    main = json.loads((raw_dir / f"submissions_{c}.json").read_text(encoding="utf-8"))
    pages = [main["filings"]["recent"]]
    for f in main["filings"].get("files", []):
        p = raw_dir / f["name"]
        if p.exists():
            pages.append(json.loads(p.read_text(encoding="utf-8")))
    out = []
    for r in pages:
        for i, form in enumerate(r["form"]):
            if form in ("10-K", "10-K/A", "10-Q", "10-Q/A"):
                out.append({"accn": r["accessionNumber"][i], "form": form, "report": r["reportDate"][i],
                            "filed": r["filingDate"][i], "doc": r["primaryDocument"][i]})
    return sorted(out, key=lambda x: x["filed"])
