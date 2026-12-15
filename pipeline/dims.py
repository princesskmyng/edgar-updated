"""Note-level XBRL data that companyfacts leaves out: facts broken out by segment, product, geography, plan type...

For each 10-K/10-Q since start_fy this reads the filing's XBRL instance and keeps
  - facts with one dimension on an axis we use (segments.yaml / industry.yaml), and
  - undimensioned facts for the industry.yaml tags.
Results are cached per filing in data/raw/dims/<accn>.json; member labels come from the filing's label file.

    python pipeline/dims.py MSFT AAPL --budget 150   # fetch for up to 150 s (resumable), used when time-limited
"""
import argparse, io, json, pathlib, re, time
import xml.etree.ElementTree as ET
from collections import defaultdict
import requests
import yaml

import sec
from ext import _instance_name

ROOT = pathlib.Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
CACHE = RAW / "dims"
XBRLI = "{http://www.xbrl.org/2003/instance}"
XBRLDI = "{http://xbrl.org/2006/xbrldi}"
CONSOL_AXIS = "srt:ConsolidationItemsAxis"
VERSION = 2  # bump to re-parse cached filings


def wanted():
    seg = yaml.safe_load((ROOT / "mapping" / "segments.yaml").read_text(encoding="utf-8"))
    ind = yaml.safe_load((ROOT / "mapping" / "industry.yaml").read_text(encoding="utf-8"))
    axes = {a["axis"] for a in seg["axes"]}
    for c in (seg.get("companies") or {}).values():
        axes |= {a["axis"] for a in (c or {}).get("axes", [])}
    concepts = set()
    for s in ind["sections"]:
        for it in s["items"]:
            concepts |= set(it["concepts"])
            axes |= set(it.get("axes", []))
    return axes, concepts


def _local(q):
    return q.split(":")[-1]


def _unit(u):
    meas = [m.text.strip() for m in u.iter(XBRLI + "measure")]
    div = u.find(XBRLI + "divide")
    if div is not None:
        num = [m.text.strip() for m in div.find(XBRLI + "unitNumerator").iter(XBRLI + "measure")]
        den = [m.text.strip() for m in div.find(XBRLI + "unitDenominator").iter(XBRLI + "measure")]
        n, d = _local(num[0]), _local(den[0])
        return "USD/shares" if n.upper() == "USD" and d == "shares" else f"{n}/{d}"
    m = _local(meas[0]) if meas else ""
    return "USD" if m.upper() == "USD" else m


def parse_instance(xml_bytes, axes, concepts, meta):
    pref = {}
    root = None
    for event, elem in ET.iterparse(io.BytesIO(xml_bytes), events=("start", "start-ns")):
        if event == "start-ns":
            p, u = elem
            if p:
                pref[u] = p
        elif root is None:
            root = elem
    if root is None:
        return {"v": VERSION, **meta, "facts": []}
    ctx, units = {}, {}
    for c in root.iter(XBRLI + "context"):
        if c.find(f".//{XBRLDI}typedMember") is not None:
            continue
        dims = [(m.get("dimension"), (m.text or "").strip()) for m in c.iter(XBRLDI + "explicitMember")]
        dims = [d for d in dims if not (d[0] == CONSOL_AXIS and _local(d[1]) == "OperatingSegmentsMember")]
        if len(dims) > 1:
            continue
        p = c.find(XBRLI + "period")
        inst = p.find(XBRLI + "instant")
        if inst is not None:
            per = (None, inst.text.strip())
        else:
            per = (p.find(XBRLI + "startDate").text.strip(), p.find(XBRLI + "endDate").text.strip())
        ctx[c.get("id")] = (per, dims[0] if dims else None)
    for u in root.iter(XBRLI + "unit"):
        units[u.get("id")] = _unit(u)
    out = []
    for el in root:
        cref = el.get("contextRef")
        if cref not in ctx or el.get("unitRef") is None or not el.text:
            continue
        ns, local = el.tag[1:].split("}")
        qn = f"{pref.get(ns, ns)}:{local}"
        (start, end), dim = ctx[cref]
        if dim is None:
            if local not in concepts:
                continue
        elif dim[0] not in axes:
            continue
        try:
            val = float(el.text.strip())
        except ValueError:
            continue
        f = {"c": qn, "e": end, "v": val, "u": units.get(el.get("unitRef"), "")}
        if start:
            f["s"] = start
        if dim:
            f["ax"], f["m"] = dim
        out.append(f)
    return {"v": VERSION, **meta, "facts": out}


def parse_labels(xml_bytes):
    """member qname -> standard label, from a filing's label linkbase."""
    root = ET.fromstring(xml_bytes)
    XL = "{http://www.w3.org/1999/xlink}"
    locs, labels, arcs = {}, {}, []
    for el in root.iter():
        t = el.tag.split("}")[-1]
        if t == "loc":
            href = el.get(XL + "href", "")
            frag = href.split("#")[-1]
            locs[el.get(XL + "label")] = frag
        elif t == "label" and el.get(XL + "role", "").endswith("/role/label"):
            labels[el.get(XL + "label")] = (el.text or "").strip()
        elif t == "labelArc":
            arcs.append((el.get(XL + "from"), el.get(XL + "to")))
    out = {}
    for fr, to in arcs:
        if fr in locs and to in labels and labels[to]:
            frag = locs[fr]
            if "_" in frag:
                p, name = frag.split("_", 1)
                out[f"{p}:{name}"] = labels[to]
    return out


def _fetch_one(ticker, cik, f, axes, concepts, log):
    base = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{f['accn'].replace('-', '')}"
    items = json.loads(sec.get(f"{base}/index.json"))["directory"]["item"]
    name = _instance_name(items)
    meta = {"accn": f["accn"], "filed": f["filed"], "form": f["form"], "cik": int(cik)}
    data = {"v": VERSION, **meta, "facts": []}
    if name:
        data = parse_instance(sec.get(f"{base}/{name}"), axes, concepts, meta)
        lab = [i["name"] for i in items if i["name"].endswith("_lab.xml")]
        if lab:
            try:
                data["labels"] = parse_labels(sec.get(f"{base}/{lab[0]}"))
            except Exception as e:  # noqa: BLE001
                log(f"  {ticker}: failed to parse labels for {f['accn']} ({lab[0]}): {e}")
                data["labels"] = {}
    log(f"  {ticker}: {f['form']} {f['report']} -> {len(data['facts'])} facts")
    (CACHE / f"{f['accn']}.json").write_text(json.dumps(data), encoding="utf-8")


_TRANSIENT = (requests.RequestException, TimeoutError, ConnectionError, OSError, RuntimeError)


def fetch(ticker, ciks, start_date, budget=None, log=print, workers=4, refresh=False, max_retries=2):
    """Download and parse every 10-K/10-Q instance from start_date (cached). Returns True when complete."""
    from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
    CACHE.mkdir(parents=True, exist_ok=True)
    axes, concepts = wanted()
    todo = []
    for cik in ciks:
        for f in sec.filings(RAW, cik):
            if f["report"] < start_date:
                continue
            p = CACHE / f"{f['accn']}.json"
            if not refresh and p.exists():
                try:
                    if json.loads(p.read_text(encoding="utf-8")).get("v") == VERSION:
                        continue
                except (json.JSONDecodeError, OSError):
                    pass
            todo.append((cik, f, 0))
    t0 = time.time()
    failed = []
    with ThreadPoolExecutor(workers) as ex:
        running = {}
        while todo or running:
            while todo and len(running) < workers and not (budget and time.time() - t0 > budget):
                cik, f, attempt = todo.pop(0)
                fut = ex.submit(_fetch_one, ticker, cik, f, axes, concepts, log)
                running[fut] = (cik, f, attempt)
            if not running:
                break
            done, _ = wait(running, return_when=FIRST_COMPLETED)
            for fut in done:
                cik, f, attempt = running.pop(fut)
                try:
                    fut.result()
                except Exception as e:  # noqa: BLE001
                    log(f"  {ticker}: error fetching {f['form']} {f['accn']} ({f['report']}) [attempt {attempt + 1}]: {e}")
                    if isinstance(e, _TRANSIENT) and attempt < max_retries:
                        todo.append((cik, f, attempt + 1))
                    else:
                        failed.append(f"{f['form']} {f['accn']} ({f['report']}): {e}")
    if failed:
        raise RuntimeError(f"{ticker}: failed to fetch {len(failed)} filing(s): {'; '.join(failed)}")
    return not todo


def load(ciks, start_date):
    """All cached dimensional facts and member labels for these registrants."""
    facts, labels = [], {}
    for cik in ciks:
        for f in sec.filings(RAW, cik):
            if f["report"] < start_date:
                continue
            p = CACHE / f"{f['accn']}.json"
            if not p.exists():
                continue
            d = json.loads(p.read_text(encoding="utf-8"))
            for x in d["facts"]:
                x["accn"], x["filed"], x["form"], x["cik"] = d["accn"], d["filed"], d["form"], d["cik"]
                facts.append(x)
            for k, v in (d.get("labels") or {}).items():
                labels[k] = v  # filings are loaded oldest first, so the latest label wins
    return facts, labels


COUNTRY = {"US": "United States", "CN": "China", "JP": "Japan", "GB": "United Kingdom", "DE": "Germany", "FR": "France",
           "IN": "India", "CA": "Canada", "IE": "Ireland", "TW": "Taiwan", "KR": "South Korea", "SG": "Singapore",
           "MX": "Mexico", "BR": "Brazil", "AU": "Australia", "NL": "Netherlands", "CH": "Switzerland", "HK": "Hong Kong"}


def member_label(qn, labels):
    if qn in labels:
        lab = re.sub(r"\s*\[(Member|Domain|Axis)\]\s*$", "", labels[qn]).strip()
        lab = re.sub(r"\s+(Segment\s+)?Member$", "", lab)
        if lab.isupper() and len(lab) > 3 and lab not in ("EMEA", "APAC", "LATAM", "EMEIA", "AMEA"):  # e.g. "UNITED STATES"
            lab = " ".join(w.capitalize() if len(w) > 2 else w for w in lab.split())
        return lab
    pre, name = qn.split(":", 1)
    if pre == "country":
        return COUNTRY.get(name, name)
    name = re.sub(r"Member$", "", name)
    name = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", name)
    return name.replace(" And ", " and ").replace(" Of ", " of ")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("tickers", nargs="+")
    ap.add_argument("--budget", type=float, default=None)
    ap.add_argument("--refresh", action="store_true")
    a = ap.parse_args()
    comp = yaml.safe_load((ROOT / "mapping" / "companies.yaml").read_text(encoding="utf-8"))
    for t in a.tickers:
        c = comp["companies"][t]
        done = fetch(t, [c["cik"]] + list(c.get("predecessors") or []), f"{comp.get('start_fy', 2009) - 1}-01-01", a.budget, refresh=a.refresh)
        print(t, "complete" if done else "partial (run again)")
        if not done:
            break
