"""Build standardized statements from SEC XBRL data.

    python pipeline/build.py              # build all companies from cached raw data
    python pipeline/build.py --refresh    # re-download from the SEC first
    python pipeline/build.py MSFT         # one company

Mapping lives in mapping/ (template.yaml, companies/<TICKER>.yaml, unusual_items.yaml).
Output: data/out/<TICKER>.json and web/data/<TICKER>.js
"""
import argparse, json, math, os, pathlib, re, shutil, tempfile, datetime as dt
from collections import defaultdict
import yaml

import sec, ext, db, dims, notes

ROOT = pathlib.Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
MAP = ROOT / "mapping"
UNIT = {"usd": "USD", "shares": "shares", "per_share": "USD/shares", "pct": "pure"}
SCALE = {"usd": 1e6, "shares": 1e6, "per_share": 1, "pct": 1}
STD_TAX = {"us-gaap", "dei", "srt", "ifrs-full"}


def D(s):
    return dt.date.fromisoformat(s)


def ndays(s, e):
    return (D(e) - D(s)).days


# ---------------------------------------------------------------- facts

class Facts:
    """Index of XBRL facts: (tax, tag, unit) -> end -> list of (start, [facts sorted by filed])."""

    def __init__(self, companyfacts_list, extra=()):
        self.idx = defaultdict(lambda: defaultdict(dict))
        self.labels = {}
        for companyfacts in companyfacts_list:
            cik = int(companyfacts.get("cik") or 0)
            for tax, tags in companyfacts["facts"].items():
                for tag, v in tags.items():
                    self.labels.setdefault(f"{tax}:{tag}", v.get("label") or tag)
                    for unit, arr in v["units"].items():
                        for f in arr:
                            f["cik"] = cik
                            self._add(tax, tag, unit, f)
        for tax, f in extra:
            self.labels.setdefault(f"{tax}:{f['tag']}", f["tag"])
            self._add(tax, f["tag"], f["unit"], f)
        for k in self.idx.values():
            for byend in k.values():
                for lst in byend.values():
                    lst.sort(key=lambda f: (f["filed"], f["accn"]))
        self._fix_share_scale()
        self._fix_sign_errors()
        self._drop_swapped_periods()

    def _drop_swapped_periods(self):
        """Drop a fact whose value disagrees with every other filing for its period but matches a different
        period of the same length (a filing that tagged one period's number under another period's dates)."""
        close = lambda a, b: abs(a - b) <= max(0.5, abs(b) * 1e-4)
        for key, byend in self.idx.items():
            periods = [(start, end, lst) for end, bystart in byend.items() for start, lst in bystart.items()]
            if len(periods) < 2:
                continue
            dur = lambda st, e: ndays(st, e) if st else 0
            def elsewhere(val, start, end, accn):
                d0 = dur(start, end)
                for s2, e2, l2 in periods:
                    if (s2, e2) != (start, end) and abs(dur(s2, e2) - d0) <= 5:
                        if any(close(g["val"], val) for g in l2 if g["accn"] != accn):
                            return True
                return False

            for start, end, lst in periods:
                if len(lst) < 2:
                    continue
                bad = []
                for f in lst:
                    others = [g["val"] for g in lst if g["accn"] != f["accn"]]
                    if not others or not all(close(o, others[0]) for o in others) or close(f["val"], others[0]):
                        continue
                    if elsewhere(f["val"], start, end, f["accn"]) and not elsewhere(others[0], start, end, f["accn"]):
                        bad.append(f)
                for f in bad:
                    lst.remove(f)

    def _fix_sign_errors(self):
        """A filing that tagged a value with the wrong sign: every one of its facts for this tag is the
        negative of what other filings reported for the same period. Flip that filing's facts back."""
        for key, byend in self.idx.items():
            groups = defaultdict(list)
            for end, bystart in byend.items():
                for start, lst in bystart.items():
                    for f in lst:
                        groups[f["accn"]].append((start, end, f))
            if len(groups) < 2:
                continue
            for accn, fs in groups.items():
                opp = same = 0
                for start, end, f in fs:
                    for g in byend[end][start]:
                        if g["accn"] == accn or not f["val"] or not g["val"]:
                            continue
                        if abs(abs(f["val"]) - abs(g["val"])) <= 0.02 * abs(g["val"]):
                            if (f["val"] > 0) != (g["val"] > 0):
                                opp += 1
                            else:
                                same += 1
                if opp and not same:
                    for _, _, f in fs:
                        f["val"] = -f["val"]
                        f["sign_fix"] = 1

    def _fix_share_scale(self):
        """Some early filings tagged share counts in thousands. Scale those back up."""
        for (tax, tag, unit), byend in self.idx.items():
            if unit != "shares":
                continue
            vals = sorted(f["val"] for b in byend.values() for l in b.values() for f in l if f["val"] > 0)
            if len(vals) < 5:
                continue
            med = vals[len(vals) // 2]
            for b in byend.values():
                for l in b.values():
                    for f in l:
                        if 0 < f["val"] < med / 100 and med / 20 <= f["val"] * 1000 <= med * 20:
                            f["val"] *= 1000
                            f["scale_fix"] = 1000

    def _add(self, tax, tag, unit, f):
        form = str(f.get("form", ""))
        if not form.startswith(("10-K", "10-Q")):
            return
        # Quarterly figures come from 10-Qs; Q4 is derived (full year less 9 months). The "selected quarterly
        # data" tables in older 10-Ks are where period mix-ups happen, so their 3-month facts are skipped.
        if form.startswith("10-K") and f.get("start") and 80 <= ndays(f["start"], f["end"]) <= 100:
            return
        self.idx[(tax, tag, unit)][f["end"]].setdefault(f.get("start"), []).append(f)

    def find(self, tax, tag, unit, end, lo=None, hi=None, start=None):
        """Facts for an end date. Instant if lo is None, else a duration of lo..hi days (start within 4 days if given)."""
        tagidx = self.idx.get((tax, tag, unit))
        if not tagidx:
            return None
        for off in (0, -1, 1, -2, 2, -3, 3):
            e = end if off == 0 else (D(end) + dt.timedelta(days=off)).isoformat()
            if e in tagidx:
                r = self._find_end(tagidx[e], e, lo, hi, start)
                if r:
                    return r
        return None

    def _find_end(self, byend, end, lo, hi, start):
        best = None
        for s, lst in byend.items():
            if lo is None:
                if s is None:
                    return lst
                continue
            if s is None:
                continue
            n = ndays(s, end)
            if not (lo <= n <= hi):
                continue
            if start is not None and abs(ndays(start, s)) > 4:
                continue
            if best is None or lst[-1]["filed"] > best[-1]["filed"]:
                best = lst
        return best

    def has_tag(self, tax, tag):
        return any(k[0] == tax and k[1] == tag for k in self.idx)

    def has_10q(self, tax, tag, unit):
        for bystart in self.idx.get((tax, tag, unit), {}).values():
            for lst in bystart.values():
                if any(str(f.get("form", "")).startswith("10-Q") for f in lst):
                    return True
        return False


# ---------------------------------------------------------------- calendar

def fiscal_calendar(facts, start_fy):
    years = {}
    for tag in ("NetIncomeLoss", "ProfitLoss", "NetCashProvidedByUsedInOperatingActivities"):
        for end, byend in facts.idx.get(("us-gaap", tag, "USD"), {}).items():
            for s, lst in byend.items():
                # fiscal years come from 10-Ks only (some 10-Qs carry trailing-twelve-month figures)
                if s and 350 <= ndays(s, end) <= 380 and any(f["form"].startswith("10-K") for f in lst):
                    years.setdefault(end, s)
    fys = sorted((e, s) for e, s in years.items())
    # Fiscal year label = end year, except 52/53-week years ending in the first days of January
    # belong to the prior year (e.g. J&J's year ended Jan 1, 2017 is FY2016).
    clean = {}
    for e, s in fys:
        clean[D(e).year - (1 if D(e).month == 1 and D(e).day <= 10 else 0)] = (s, e)
    annual = []
    for fy in sorted(clean):
        s, e = clean[fy]
        annual.append({"id": f"FY{fy}", "fy": fy, "start": s, "end": e})
    if not annual:
        return [], []
    # open (current) fiscal year
    last = annual[-1]
    open_start = (D(last["end"]) + dt.timedelta(days=1)).isoformat()
    spans = [(a["fy"], a["start"], a["end"]) for a in annual] + [(last["fy"] + 1, open_start, None)]
    quarterly = []
    flow_tags = ("NetIncomeLoss", "ProfitLoss", "NetCashProvidedByUsedInOperatingActivities", "Revenues",
                 "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet")
    for fy, s, e in spans:
        ends = set()
        for tag in flow_tags:
            for end, byend in facts.idx.get(("us-gaap", tag, "USD"), {}).items():
                if end <= s or (e and end >= e):
                    continue
                for st in byend:
                    if st and (abs(ndays(s, st)) <= 4 or 80 <= ndays(st, end) <= 100) and 80 <= ndays(s, end) <= 300:
                        ends.add(end)
        qs = {}
        for end in sorted(ends):
            q = round(ndays(s, end) / 91.3)
            if 1 <= q <= 3:
                qs.setdefault(q, end)
        if e:
            qs[4] = e
        prev = None
        for q in sorted(qs):
            quarterly.append({"id": f"FY{fy}Q{q}", "fy": fy, "q": q, "start": prev and (D(prev) + dt.timedelta(days=1)).isoformat() or s,
                              "end": qs[q], "fy_start": s, "prev_end": qs.get(q - 1)})
            prev = qs[q]
    annual = [a for a in annual if a["fy"] >= start_fy]
    quarterly = [q for q in quarterly if q["fy"] >= start_fy]
    return annual, quarterly


# ---------------------------------------------------------------- terms

TERM_TOKEN = re.compile(r"([+-]?)\s*([A-Za-z][\w-]*:)?([A-Za-z]\w*)")


def parse_term(term):
    term = term.strip()
    parts = []
    for sign, prefix, tag in TERM_TOKEN.findall(term):
        tax = prefix[:-1] if prefix else "us-gaap"
        parts.append((-1 if sign == "-" else 1, tax, tag))
    return parts


class Ctx:
    def __init__(self, facts, splits, unit_key):
        self.facts, self.splits, self.unit_key = facts, splits, unit_key

    def split_factor(self, f, use_end=False):
        """Multiplier to bring a share count from this fact onto today's share basis."""
        ref = f["end"] if use_end else f["filed"]
        m = 1
        for sp in self.splits:
            if str(sp["date"]) > ref:
                m *= sp["ratio"]
        return m

    def fact_value(self, f, tax):
        v = f["val"]
        if self.unit_key == "shares":
            return v * self.split_factor(f, use_end=(tax == "dei"))
        if self.unit_key == "per_share":
            return v / self.split_factor(f)
        return v


ANCH = {}


def _restated(f, lst):
    o = lst[0]
    return f["accn"] != o["accn"] and abs(f["val"] - o["val"]) > max(1e-6, abs(o["val"]) * 1e-6)


def _pick(lst, accn=None, strict=False):
    if accn:
        m = [f for f in lst if f["accn"] == accn]
        if m:
            return m[-1]
        if strict:
            return None
    return lst[-1]


def _pair(prev_lst, cur_lst, accns=None, strict=False):
    """Pick a prior-YTD fact and a YTD fact from the same vintage (so restatements don't get mixed)."""
    if accns:
        p = [f for f in prev_lst if f["accn"] == accns[0]]
        c = [f for f in cur_lst if f["accn"] == accns[1]]
        if p and c:
            return p[-1], c[-1]
        if strict:
            return None
    prev = prev_lst[-1]
    later = [f for f in cur_lst if f["filed"] >= prev["filed"]]
    return prev, (later[0] if later else cur_lst[-1])


def anchors(F, period, freq):
    """Which filing each period's values should come from: latest filing that reports the whole statement."""
    key = (freq, period["id"], period["start"], period["end"])
    if key in ANCH:
        return ANCH[key]

    def ni(end, lo, hi, start=None):
        for tag in ("NetIncomeLoss", "ProfitLoss"):
            l = F.find("us-gaap", tag, "USD", end, lo, hi, start)
            if l:
                return l
        return None

    a = {"pair": None}
    lst = F.find("us-gaap", "Assets", "USD", period["end"])
    a["inst"] = lst[-1]["accn"] if lst else None
    if freq == "A":
        l = ni(period["end"], 350, 380, period["start"])
        if l:
            l = [f for f in l if f["form"].startswith("10-K")] or l
        a["flow"] = l[-1]["accn"] if l else None
    else:
        l = ni(period["end"], 80, 100)
        a["flow"] = l[-1]["accn"] if l else None
        s = period["fy_start"]
        if period["q"] > 1 and period["prev_end"]:
            cur = ni(period["end"], 80, 380, s)
            prev = ni(period["prev_end"], 80, 290, s)
            if cur and prev:
                p, c = _pair(prev, cur)
                a["pair"] = (p["accn"], c["accn"])
    ANCH[key] = a
    return a


def tag_value(ctx, tax, tag, period, freq, derive, strict=False, group_tags=()):
    """Value of one tag for one period. Returns (value, calc, [facts], restated) or None."""
    unit = UNIT[ctx.unit_key]
    F = ctx.facts
    an = anchors(F, period, freq)

    def one(lst, accn):
        f = _pick(lst, accn, strict)
        if f is None:
            return None
        return ctx.fact_value(f, tax), "R", [f], _restated(f, lst)

    if derive == "instant":
        lst = F.find(tax, tag, unit, period["end"])
        return one(lst, an["inst"]) if lst and (not strict or an["inst"]) else None
    if freq == "A":
        lst = F.find(tax, tag, unit, period["end"], 350, 380, period["start"])
        if not lst or (strict and not an["flow"]):
            return None
        k = [f for f in lst if f["form"].startswith("10-K")]  # full-year figures come from 10-Ks when available
        return one(k or lst, an["flow"])
    if derive == "ytd":  # cash flow: 10-Qs report year-to-date, so build quarters from YTD first
        r = _from_ytd(ctx, tax, tag, unit, period, an, one, derive=derive, strict=strict, group_tags=group_tags)
        if r:
            return r
    lst = F.find(tax, tag, unit, period["end"], 80, 100)
    if lst:
        if strict and not an["flow"]:
            return None
        r = one(lst, an["flow"])
        if r:
            return r
    if derive in ("none", "avg"):
        return None
    return _from_ytd(ctx, tax, tag, unit, period, an, one, derive=derive, strict=strict, group_tags=group_tags)


def _from_ytd(ctx, tax, tag, unit, period, an, one, derive="flow", strict=False, group_tags=()):
    F = ctx.facts
    s = period["fy_start"]
    cur = F.find(tax, tag, unit, period["end"], 80, 380, s)
    if not cur:
        return None
    if period["q"] == 1:
        if strict and not an["flow"]:
            return None
        return one(cur, an["flow"])
    prev = F.find(tax, tag, unit, period["prev_end"], 80, 290, s) if period["prev_end"] else None
    if not prev:
        if derive != "ytd":
            return None
        # Prefer a direct 3-month fact if available (e.g. when prior quarters reported 3-month instead of YTD).
        if F.find(tax, tag, unit, period["end"], 80, 100):
            return None
        # If prior quarter had a 3-month fact or another tag in this group had a prior YTD fact, don't treat prior YTD as 0.
        if period["prev_end"] and (
            F.find(tax, tag, unit, period["prev_end"], 80, 100)
            or any(
                F.find(ot_tax, ot_tag, unit, period["prev_end"], 80, 290, s)
                for ot_tax, ot_tag in group_tags if (ot_tax, ot_tag) != (tax, tag)
            )
        ):
            return None
        target_accn = an["pair"][1] if an.get("pair") else an["flow"]
        if strict and not target_accn:
            return None
        c = _pick(cur, target_accn, strict)
        if c is None:
            return None
        if period["q"] == 4:
            if not F.has_10q(tax, tag, unit) or (an.get("pair") and c["accn"] != an["pair"][1]):
                return None
        return (ctx.fact_value(c, tax), "D", [c], _restated(c, cur))
    if strict and not an.get("pair"):
        return None
    pair = _pair(prev, cur, an.get("pair"), strict)
    if not pair:
        return None
    p, c = pair
    return (ctx.fact_value(c, tax) - ctx.fact_value(p, tax), "D", [c, p],
            _restated(c, cur) or _restated(p, prev))


def term_value(ctx, term, period, freq, derive, strict=False, group_tags=()):
    parts = parse_term(term)
    if len(parts) > 1 and not strict:
        r = term_value(ctx, term, period, freq, derive, strict=True, group_tags=group_tags)
        if r is not None:
            return r
    total, calc, src, restated = 0.0, "R", [], False
    cur_accns = set()
    for sign, tax, tag in parts:
        r = tag_value(ctx, tax, tag, period, freq, derive, strict=strict, group_tags=group_tags)
        if r is None:
            return None
        cur_accns.add(r[2][0]["accn"])
        if len(parts) > 1 and len(cur_accns) > 1:
            return None
        total += sign * r[0]
        calc = "D" if r[1] == "D" else calc
        restated = restated or r[3]
        for f in r[2]:
            src.append([f"{tax}:{tag}", sign, f["val"], f["accn"], f["filed"], f["form"], f.get("start"), f["end"]])
    return total, calc, src, restated


# ---------------------------------------------------------------- formulas

IDENT = re.compile(r"\b[a-z_][a-z0-9_]*\b")
FUNCS = {"div", "max0", "min0"}


def idents(expr):
    return [t for t in IDENT.findall(expr) if t not in FUNCS]


def _div(a, b):
    if a is None or b in (None, 0):
        raise ZeroDivisionError
    return a / b


def evaluate(expr, vals, mode="calc", require=None):
    ids = idents(expr)
    if mode == "subtotal":
        if all(vals.get(i) is None for i in ids):
            return None
    else:
        req = ids if require is None else require
        if any(vals.get(i) is None for i in req):
            return None
    ns = {i: (vals.get(i) if vals.get(i) is not None else 0.0) for i in ids}
    ns.update(div=_div, max0=lambda x: max(x, 0.0), min0=lambda x: min(x, 0.0))
    try:
        return float(eval(expr, {"__builtins__": {}}, ns))
    except (ZeroDivisionError, TypeError):
        return None


def topo(lines):
    deps = {}
    for l in lines:
        expr = l.get("formula") or l.get("fallback") or ""
        deps[l["id"]] = set(idents(expr))
    order, seen, temp = [], set(), set()

    def visit(n):
        if n in seen:
            return
        if n in temp:
            raise ValueError(f"cycle at {n}")
        temp.add(n)
        for m in deps.get(n, ()):
            if m in deps:
                visit(m)
        temp.discard(n)
        seen.add(n)
        order.append(n)

    for l in lines:
        visit(l["id"])
    return order


# ---------------------------------------------------------------- mapping

def load_mapping(ticker):
    tpl = yaml.safe_load((MAP / "template.yaml").read_text(encoding="utf-8"))
    lines = [dict(l) for l in tpl["lines"]]
    checks = tpl.get("checks", [])
    ov_path = MAP / "companies" / f"{ticker}.yaml"
    overrides = (yaml.safe_load(ov_path.read_text(encoding="utf-8")) or {}) if ov_path.exists() else {}
    lines += [dict(l) for l in (overrides.get("add_lines") or [])]
    byid = {l["id"]: l for l in lines}
    for lid, ov in (overrides.get("lines") or {}).items():
        if lid not in byid:
            raise KeyError(f"{ticker}.yaml: unknown line {lid}")
        byid[lid].setdefault("period_overrides", [])
        rules = ov if isinstance(ov, list) else (ov.get("rules") or []) if isinstance(ov, dict) and "rules" in ov else [ov]
        if isinstance(ov, dict) and "rules" in ov:
            for k in ("label", "hidden", "formula", "note", "kind", "require", "fallback", "derive"):
                if k in ov:
                    byid[lid][k] = ov[k]
        for rule in rules:
            has_range = rule.get("from_fy") is not None or rule.get("to_fy") is not None
            if "tags" in rule and not has_range:
                byid[lid]["tags"] = rule["tags"]
            elif "tags" in rule:
                byid[lid]["period_overrides"].append(rule)
            if not has_range:
                for k in ("label", "hidden", "formula", "note", "kind", "require", "fallback", "derive"):
                    if k in rule:
                        byid[lid][k] = rule[k]
            elif "note" in rule and "note" not in byid[lid]:
                byid[lid]["note"] = rule["note"]
    manual = overrides.get("values") or []
    unusual_all = yaml.safe_load((MAP / "unusual_items.yaml").read_text(encoding="utf-8")) or {}
    unusual = unusual_all.get(ticker) or []
    return lines, checks, manual, unusual


def groups_for(line, period):
    for ov in line.get("period_overrides", []):
        lo = ov.get("from_fy") if ov.get("from_fy") is not None else 0
        hi = ov.get("to_fy") if ov.get("to_fy") is not None else 9999
        if lo <= period["fy"] <= hi:
            return ov["tags"]
    return line.get("tags") or []


# ---------------------------------------------------------------- build

def build(ticker, cfg, start_fy, refresh=False, log=print):
    cik = cfg["cik"]
    ciks = [cik] + list(cfg.get("predecessors") or [])  # predecessors: earlier registrants (e.g. Google Inc. before Alphabet)
    ANCH.clear()
    cfs = []
    for c in ciks:
        c10 = sec.cik10(c)
        if refresh or not (RAW / f"companyfacts_{c10}.json").exists():
            log(f"{ticker}: downloading CIK {c} from SEC")
            sec.fetch_company(RAW, c)
        cfs.append(json.loads((RAW / f"companyfacts_{c10}.json").read_text(encoding="utf-8")))
    cf = cfs[0]
    sub = json.loads((RAW / f"submissions_{sec.cik10(cik)}.json").read_text(encoding="utf-8"))
    lines, checks, manual, unusual = load_mapping(ticker)
    refs = [r for r in (yaml.safe_load((ROOT / "tests" / "reference_values.yaml").read_text(encoding="utf-8")) or [])
            if r["ticker"] == ticker] if (ROOT / "tests" / "reference_values.yaml").exists() else []

    base_facts = Facts(cfs)
    annual, quarterly = fiscal_calendar(base_facts, start_fy)
    fy_span = {a["fy"]: (a["start"], a["end"]) for a in annual}

    # company extension tags used anywhere in the mapping
    extra = []
    wanted = defaultdict(lambda: [None, None])
    uses = [(u.get("term", ""), u.get("from_fy"), u.get("to_fy")) for u in unusual]
    for l in lines:
        for g in l.get("tags") or []:
            uses += [(t, None, None) for t in g]
        for ov in l.get("period_overrides", []):
            for g in ov.get("tags") or []:
                uses += [(t, ov.get("from_fy"), ov.get("to_fy")) for t in g]
    if fy_span:
        lo_fy, hi_fy = min(fy_span), max(fy_span)
        for term, lo, hi in uses:
            for _, tax, _tag in parse_term(term):
                if tax not in STD_TAX:
                    lo2 = max(lo or start_fy, lo_fy)
                    hi2 = min(hi or hi_fy + 1, hi_fy + 1)
                    lo_date = next((fy_span[y][0] for y in sorted(fy_span) if y >= lo2), fy_span[lo_fy][0])
                    hi_date = fy_span[hi2][1] if hi2 in fy_span else "9999-12-31"
                    w = wanted[tax]
                    w[0] = min(w[0] or "9999", lo_date)
                    w[1] = max(w[1] or "0000", hi_date)
    for tax, (lo, hi) in wanted.items():
        log(f"{ticker}: company tags ({tax}:) from filings {lo} to {hi}")
        for c in ciks:
            for f in ext.ext_facts(RAW, c, tax, lo, hi, log=log, refresh=refresh):
                f["cik"] = int(c)
                extra.append((tax, f))
    facts = Facts(cfs, extra) if extra else base_facts

    byid = {l["id"]: l for l in lines}
    order = topo(lines)
    splits = cfg.get("splits") or []
    out_cells, out_checks, out_meta = {}, {}, {}

    for freq, periods in (("A", annual), ("Q", quarterly)):
        cells = {l["id"]: [None] * len(periods) for l in lines}
        for pi, period in enumerate(periods):
            vals = {}
            # ---- inputs
            for l in lines:
                if l["kind"] != "input" or l.get("source") == "unusual":
                    continue
                uk = l.get("unit", "usd")
                ctx = Ctx(facts, splits, uk)
                derive = "instant" if l["st"] == "BS" else l.get("derive", ("ytd" if l["st"] == "CF" else "flow") if uk == "usd" else "none")
                if derive == "instant" and l.get("source") != "cover" and not anchors(facts, period, freq)["inst"]:
                    continue  # no balance sheet filed for this date
                if l.get("source") == "cover":
                    cell = cover_shares(ctx, facts, period, freq, quarterly, annual)
                else:
                    cell = input_cell(ctx, l, period, freq, derive, cells, periods, pi)
                if cell:
                    used = cell.pop("_used", None)
                    skip = l.get("skip_if_used")
                    if skip:
                        (other, tag), = skip.items()
                        oc = cells[other][pi]
                        if oc and any(s[0] == f"us-gaap:{tag}" for s in oc.get("src", [])):
                            cell = None
                if cell:
                    cell["v"] = cell["v"] / SCALE[uk]
                    cells[l["id"]][pi] = cell
                    vals[l["id"]] = cell["v"]
            # ---- unusual items
            for lid, cell in unusual_cells(facts, unusual, period, freq, periods, pi).items():
                cells[lid][pi] = cell
                vals[lid] = cell["v"]
            # ---- manual values
            for m in manual:
                if m.get("period") == period["id"]:
                    cells[m["line"]][pi] = {"v": m["value"], "c": "M", "note": m.get("note", "")}
                    vals[m["line"]] = m["value"]
            # ---- formulas in dependency order
            for lid in order:
                l = byid[lid]
                k = l["kind"]
                if k == "input" and l.get("fallback") and vals.get(lid) is None:
                    v = evaluate(l["fallback"], vals)
                    if v is not None:
                        cells[lid][pi] = {"v": v, "c": "D", "src": [["formula", l["fallback"]]]}
                        vals[lid] = v
                elif k in ("subtotal", "calc", "plug"):
                    if cells[lid][pi] and cells[lid][pi].get("c") == "M":
                        continue
                    v = evaluate(l["formula"], vals, "subtotal" if k == "subtotal" else "calc", l.get("require"))
                    vals[lid] = v
                    if v is not None:
                        cells[lid][pi] = {"v": v, "c": "P" if k == "plug" else "C"}
                        if k == "plug":
                            cells[lid][pi]["src"] = [["formula", l["formula"]]]
            # ---- checks
            res = []
            for ch in checks:
                if "nonneg" in ch:
                    v = vals.get(ch["nonneg"])
                    st = "na" if v is None else ("ok" if v >= -2 else "fail")
                    res.append({"name": ch["name"], "status": st, "a": v})
                    continue
                a = evaluate(ch["a"], vals)
                b = evaluate(ch["b"], vals)
                st = "na" if a is None or b is None else ("ok" if abs(a - b) <= ch["tol"] else "fail")
                for alt in (ch.get("b_alt") or []) if st == "fail" else []:
                    b2 = evaluate(alt, vals)
                    if b2 is not None and abs(a - b2) <= ch["tol"]:
                        st, b = "ok", b2
                        break
                res.append({"name": ch["name"], "status": st, "a": a, "b": b})
            for ref in refs:
                if ref["period"] == period["id"]:
                    v = vals.get(ref["line"])
                    st = "fail" if v is None or abs(v - ref["value"]) > ref.get("tol", 1) else "ok"
                    res.append({"name": f"Reference value: {ref['line']}", "status": st, "a": v, "b": ref["value"]})
            out_checks.setdefault(freq, []).append(res)
            # ---- meta
            out_meta.setdefault(freq, []).append(period_meta(facts, period, freq, cells, lines, pi))
        out_cells[freq] = cells

    # quarters vs annual
    qsum = quarter_sum_checks(out_cells, out_meta, annual, quarterly, ["total_revenue", "net_income", "cfo"])
    for qi, extra_res in qsum.items():
        out_checks["Q"][qi].extend(extra_res)

    # split factor per share-based cell, measured from the period's original filing
    # (lets the page show figures on the share basis that applied when first reported)
    for freq in ("A", "Q"):
        for l in lines:
            if l.get("unit") not in ("shares", "per_share"):
                continue
            for pi, c in enumerate(out_cells[freq][l["id"]]):
                if not c:
                    continue
                m = out_meta[freq][pi]
                ref = m["filed"] or (annual if freq == "A" else quarterly)[pi]["end"]
                f = 1
                for sp in splits:
                    if str(sp["date"]) > ref:
                        f *= sp["ratio"]
                c.pop("sf", None)
                if f != 1:
                    c["sf"] = f

    # meta lines into cells
    for freq in ("A", "Q"):
        for pi, m in enumerate(out_meta[freq]):
            out_cells[freq]["filing_date"][pi] = {"t": m["filed"] or "", "c": "R"}
            out_cells[freq]["restatement_type"][pi] = {"t": m["restatement"], "c": "R"}
            out_cells[freq]["calc_type"][pi] = {"t": m["calc"], "c": "R"}

    # segment and industry tables from note-level (dimensional) facts
    start_date = f"{start_fy - 1}-01-01"
    if refresh or os.environ.get("EDGAR_FETCH_DIMS", "1") == "1":
        dims.fetch(ticker, ciks, start_date, log=log, refresh=refresh)
    dfacts, dlabels = dims.load(ciks, start_date)
    periods_all = {"A": annual, "Q": quarterly}
    segments = notes.build_segments(ticker, dfacts, dlabels, periods_all, out_cells, None)
    industry = notes.build_industry(ticker, dfacts, dlabels, periods_all)

    used_tags = set()
    for freq in out_cells.values():
        for col in freq.values():
            for c in col:
                for s in (c or {}).get("src", []):
                    if s[0] != "formula":
                        used_tags.add(s[0])
    keep = ("id", "label", "st", "kind", "unit", "bold", "hidden", "formula", "require", "memo", "note", "derive", "fallback")
    data = {
        "ticker": ticker, "name": cfg.get("name") or cf.get("entityName"), "cik": cik,
        "sic": sub.get("sic"), "sic_description": sub.get("sicDescription"), "fye": sub.get("fiscalYearEnd"),
        "exchanges": sub.get("exchanges"), "predecessors": list(cfg.get("predecessors") or []),
        "filings": {f["accn"]: [int(c), f["form"], f["report"], f["filed"]] for c in ciks for f in sec.filings(RAW, c)},
        "generated": dt.datetime.now().isoformat(timespec="seconds"),
        "splits": [{"date": str(s["date"]), "ratio": s["ratio"]} for s in splits],
        "lines": [{k: l[k] for k in keep if k in l} for l in lines],
        "periods": {"A": annual, "Q": quarterly},
        "meta": out_meta,
        "cells": out_cells,
        "checks": out_checks,
        "tag_labels": {t: facts.labels.get(t, t) for t in sorted(used_tags)},
        "segments": segments,
        "industry": industry,
    }
    return data, facts


def _group_tags(g):
    return [(tax, tag) for term in g for _, tax, tag in parse_term(term)]


def _eval_group(ctx, g, l, period, freq, derive, cells, periods, pi, strict=False):
    g_tags = _group_tags(g)
    for term in g:
        if derive == "avg" and freq == "Q":
            r = term_value(ctx, term, period, freq, "none", strict=strict, group_tags=g_tags)
            if r is None and period["q"] == 4:
                r = avg_q4(ctx, term, period, cells, l["id"], periods, pi)
        else:
            r = term_value(ctx, term, period, freq, derive, strict=strict, group_tags=g_tags)
        if r is not None:
            return r
    return None


def input_cell(ctx, l, period, freq, derive, cells, periods, pi):
    groups = groups_for(l, period)
    if not groups:
        return None
    if len(groups) == 1:
        results = [_eval_group(ctx, groups[0], l, period, freq, derive, cells, periods, pi, strict=False)]
    else:
        an = anchors(ctx.facts, period, freq)
        results = [_eval_group(ctx, g, l, period, freq, derive, cells, periods, pi, strict=True) for g in groups]
        if any(r is not None for r in results):
            if derive == "ytd" and freq == "Q" and period["q"] > 1 and an.get("pair"):
                unit = UNIT[ctx.unit_key]
                cur_accn = an["pair"][1]
                for gi, (g, r) in enumerate(zip(groups, results)):
                    if r is not None:
                        continue
                    in_anchor = any(
                        any(f["accn"] == cur_accn for f in (ctx.facts.find(tax, tag, unit, period["end"], 80, 380, period["fy_start"]) or ()))
                        for tax, tag in _group_tags(g)
                    )
                    if in_anchor:
                        results[gi] = _eval_group(ctx, g, l, period, freq, derive, cells, periods, pi, strict=False)
        else:
            results = [_eval_group(ctx, g, l, period, freq, derive, cells, periods, pi, strict=False) for g in groups]
            cur_filings = [(r[2][0][4], r[2][0][3]) for r in results if r is not None and r[2]]
            if len({accn for _, accn in cur_filings}) > 1:
                keep_accn = max(cur_filings)[1]
                results = [r if (r is not None and r[2] and r[2][0][3] == keep_accn) else None for r in results]
    total, calc, src, restated, any_found = 0.0, "R", [], False, False
    for r in results:
        if r is not None:
            any_found = True
            total += r[0]
            calc = "D" if r[1] == "D" else calc
            src += r[2]
            restated = restated or r[3]
    if not any_found:
        return None
    cell = {"v": total, "c": calc, "src": src}
    if restated:
        cell["r"] = 1
    if l.get("unit") in ("shares", "per_share") and src:
        f = src[0]
        fake = {"filed": f[4], "end": f[7]}
        m = 1
        ref = fake["end"] if f[0].startswith("dei:") else fake["filed"]
        for sp in ctx.splits:
            if str(sp["date"]) > ref:
                m *= sp["ratio"]
        if m != 1:
            cell["sf"] = m
    return cell


def avg_q4(ctx, term, period, cells, lid, periods, pi):
    """Q4 weighted shares = 4 x FY - (Q1 + Q2 + Q3)."""
    fy = term_value(ctx, term, {**period, "start": period["fy_start"]}, "A", "none")
    if fy is None:
        return None
    qs = []
    for j in range(pi - 1, max(pi - 4, -1), -1):
        p = periods[j]
        if p["fy"] == period["fy"] and p["q"] in (1, 2, 3):
            c = cells[lid][j]
            if c is None:
                return None
            qs.append(c["v"] * SCALE[ctx.unit_key])
    if len(qs) != 3:
        return None
    return 4 * fy[0] - sum(qs), "D", fy[2], fy[3]


def cover_shares(ctx, facts, period, freq, quarterly, annual):
    accn = own_filing(facts, period, freq)
    if not accn:
        return None
    lst = []
    for end, byend in facts.idx.get(("dei", "EntityCommonStockSharesOutstanding", "shares"), {}).items():
        for s, fl in byend.items():
            lst += [f for f in fl if f["accn"] == accn["accn"]]
    if not lst:
        return None
    total = sum(ctx.fact_value(f, "dei") for f in lst)
    cell = {"v": total, "c": "R", "src": [["dei:EntityCommonStockSharesOutstanding", 1, f["val"], f["accn"], f["filed"], f["form"], None, f["end"]] for f in lst]}
    m = 1
    for sp in ctx.splits:
        if str(sp["date"]) > lst[0]["end"]:
            m *= sp["ratio"]
    if m != 1:
        cell["sf"] = m
    return cell


def own_filing(facts, period, freq):
    """The filing that originally reported this period (earliest 10-K/10-Q filed within 120 days of period end)."""
    want = "10-K" if (freq == "A" or period.get("q") == 4) else "10-Q"
    best = None
    for tag in ("NetIncomeLoss", "ProfitLoss", "Assets", "NetCashProvidedByUsedInOperatingActivities"):
        for unit_end, byend in [(period["end"], facts.idx.get(("us-gaap", tag, "USD"), {}).get(period["end"], {}))]:
            for s, lst in byend.items():
                for f in lst:
                    if f["form"].startswith(want) and ndays(period["end"], f["filed"]) <= 120:
                        if best is None or f["filed"] < best["filed"]:
                            best = f
    return best


def unusual_cells(facts, unusual, period, freq, periods, pi):
    sums = defaultdict(lambda: {"v": 0.0, "c": "R", "src": []})
    for u in unusual:
        if not (u.get("from_fy", 0) <= period["fy"] <= u.get("to_fy", 9999)):
            continue
        val, src, calc = None, [], "R"
        if "manual" in u:
            for m in u["manual"]:
                hit = (freq == "Q" and m["period"] == period["id"]) or (freq == "A" and m["period"].startswith(period["id"] + "Q"))
                if hit:
                    val = (val or 0.0) + m["value"]
                    src.append(["manual", 1, m["value"], m.get("source", ""), "", "", None, m["period"]])
                    calc = "M"
            if val is not None:
                val *= 1e6
        else:
            ctx = Ctx(facts, [], "usd")
            r = term_value(ctx, u["term"], period, freq, "flow")
            if r is None and freq == "Q" and period["q"] == 4:
                # Q4 = FY less whatever Q1-Q3 had (quarters with nothing tagged count as 0)
                fy = term_value(ctx, u["term"], {**period, "start": period["fy_start"]}, "A", "flow")
                if fy is not None:
                    q13 = 0.0
                    for j in range(pi - 1, max(pi - 4, -1), -1):
                        p = periods[j]
                        if p["fy"] == period["fy"]:
                            rq = term_value(ctx, u["term"], p, "Q", "flow")
                            q13 += rq[0] if rq else 0.0
                    r = (fy[0] - q13, "D", fy[2], fy[3])
            if r is None or abs(r[0]) < 1:
                continue
            val, calc, src = r[0], r[1], r[2]
        if val is None:
            continue
        for lid in [u["line"]] + (["unusual_op"] if u.get("location", "operating") == "operating" else []):
            c = sums[lid]
            c["v"] += val / 1e6
            c["src"] += [s + [u.get("note", "")] for s in src]
            c["c"] = "M" if calc == "M" or c["c"] == "M" else ("D" if calc == "D" else c["c"])
    return dict(sums)


def period_meta(facts, period, freq, cells, lines, pi):
    f = own_filing(facts, period, freq)
    restated = any((cells[l["id"]][pi] or {}).get("r") for l in lines if l["kind"] == "input")
    ni = (cells.get("rep_net_income") or [None] * (pi + 1))[pi]
    calc = "Reported"
    if freq == "Q" and ni and ni.get("c") == "D":
        calc = "Derived"
    return {"filed": f["filed"] if f else None, "accn": f["accn"] if f else None, "form": f["form"] if f else None,
            "restatement": "Restated" if restated else "Original", "calc": calc,
            "note": None if f else "Not in an XBRL filing of its own; values come from comparatives in later filings"}


def quarter_sum_checks(out_cells, out_meta, annual, quarterly, line_ids):
    res = defaultdict(list)
    for ai, a in enumerate(annual):
        qi = [i for i, q in enumerate(quarterly) if q["fy"] == a["fy"]]
        if len(qi) != 4:
            continue
        for lid in line_ids:
            av = (out_cells["A"][lid][ai] or {}).get("v")
            qv = [(out_cells["Q"][lid][i] or {}).get("v") for i in qi]
            if av is None or any(v is None for v in qv):
                st, s = "na", None
            elif out_meta["A"][ai]["restatement"] == "Restated" and abs(sum(qv) - av) > 2:
                st, s = "info", sum(qv)  # annual restated later; quarters were not
            else:
                s = sum(qv)
                st = "ok" if abs(s - av) <= 2 else "fail"
            res[qi[-1]].append({"name": f"Quarters sum to FY: {lid}", "status": st, "a": s, "b": av})
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tickers", nargs="*")
    ap.add_argument("--refresh", action="store_true", help="re-download from SEC")
    args = ap.parse_args()
    comp = yaml.safe_load((MAP / "companies.yaml").read_text(encoding="utf-8"))
    tickers = args.tickers or list(comp["companies"])
    corrections = yaml.safe_load((MAP / "corrections.yaml").read_text(encoding="utf-8")) or [] if (MAP / "corrections.yaml").exists() else []
    (ROOT / "data" / "out").mkdir(parents=True, exist_ok=True)
    # Build in a temp copy, then move it into place (atomic for the app; also works on synced/network folders).
    final = pathlib.Path(os.environ.get("EDGAR_DB") or ROOT / "data" / "edgar.db")
    work = pathlib.Path(tempfile.gettempdir()) / f"edgar_build_{os.getpid()}.db"
    if final.exists():
        shutil.copyfile(final, work)
    con = db.connect(work)
    build_id, ts = db.start_build(con, tickers)
    db.load_corrections(con, corrections)
    for t in tickers:
        data, facts = build(t, comp["companies"][t], comp.get("start_fy", 2009), args.refresh)
        (ROOT / "data" / "out" / f"{t}.json").write_text(json.dumps(data, separators=(",", ":"), default=str), encoding="utf-8")
        changed = db.write_company(con, data, facts, build_id, ts, corrections)
        con.commit()
        fails = sum(1 for f in data["checks"].values() for p in f for c in p if c["status"] == "fail")
        print(f"{t}: {len(data['periods']['A'])} years, {len(data['periods']['Q'])} quarters, "
              f"{fails} failed checks, {changed} values changed since last build")
    con.close()
    shutil.copyfile(work, final)
    work.unlink()


if __name__ == "__main__":
    main()
