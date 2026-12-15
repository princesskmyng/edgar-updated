"""Company extension tags (e.g. msft:ImpairmentIntegrationAndRestructuringExpenses).

companyfacts only carries us-gaap/dei tags. When a mapping uses a company tag, this pulls the
XBRL instance for each 10-K/10-Q in the needed date range and caches its non-dimensional
company-prefix facts in data/raw/ext/<accn>.json.
"""
import io, json, pathlib
import xml.etree.ElementTree as ET
from sec import get, filings

XBRLI = "{http://www.xbrl.org/2003/instance}"


def _instance_name(items):
    xs = [i for i in items if i["name"].endswith(".xml")]
    for i in xs:
        if i["name"].endswith("_htm.xml"):
            return i["name"]
    bad = ("_cal.xml", "_def.xml", "_lab.xml", "_pre.xml", "FilingSummary.xml")
    xs = [i for i in xs if not i["name"].endswith(bad)]
    if not xs:
        return None
    return max(xs, key=lambda i: int(i.get("size") or 0))["name"]


def _parse(xml_bytes, prefix, meta):
    ns = {}
    root = None
    for event, elem in ET.iterparse(io.BytesIO(xml_bytes), events=("start", "start-ns")):
        if event == "start-ns":
            p, u = elem
            if p:
                ns[p] = u
        elif root is None:
            root = elem
    uri = ns.get(prefix)
    if not uri or root is None:
        return []
    ctx = {}
    for c in root.iter(XBRLI + "context"):
        dims = c.find(f"{XBRLI}entity/{XBRLI}segment") is not None or c.find(f"{XBRLI}scenario") is not None
        p = c.find(XBRLI + "period")
        inst = p.find(XBRLI + "instant")
        if inst is not None:
            ctx[c.get("id")] = (None, inst.text.strip(), dims)
        else:
            ctx[c.get("id")] = (p.find(XBRLI + "startDate").text.strip(), p.find(XBRLI + "endDate").text.strip(), dims)
    out = []
    for el in root:
        if not el.tag.startswith("{" + uri + "}") or el.get("contextRef") not in ctx:
            continue
        s, e, dims = ctx[el.get("contextRef")]
        if dims or el.text is None:
            continue
        try:
            val = float(el.text.strip())
        except ValueError:
            continue
        unit = (el.get("unitRef") or "").lower()
        unit = "USD" if "usd" in unit and "share" not in unit else ("USD/shares" if "share" in unit and "usd" in unit else ("shares" if "share" in unit else unit))
        f = {"tag": el.tag.split("}")[1], "end": e, "val": val, "unit": unit, **meta}
        if s:
            f["start"] = s
        out.append(f)
    return out


def ext_facts(raw_dir, cik, prefix, date_from, date_to, log=print, refresh=False):
    """Facts for company tags with this prefix from filings whose report date is in [date_from, date_to]."""
    raw_dir = pathlib.Path(raw_dir)
    cache = raw_dir / "ext"
    cache.mkdir(exist_ok=True)
    out = []
    for f in filings(raw_dir, cik):
        if not (date_from <= f["report"] <= date_to):
            continue
        p = cache / f"{f['accn']}_{prefix}.json"
        if refresh or not p.exists():
            nodash = f["accn"].replace("-", "")
            base = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{nodash}"
            items = json.loads(get(f"{base}/index.json"))["directory"]["item"]
            name = _instance_name(items)
            facts = []
            if name:
                log(f"  ext: {f['form']} {f['report']} {name}")
                facts = _parse(get(f"{base}/{name}"), prefix, {"accn": f["accn"], "filed": f["filed"], "form": f["form"]})
            p.write_text(json.dumps(facts), encoding="utf-8")
        out.extend(json.loads(p.read_text(encoding="utf-8")))
    return out
