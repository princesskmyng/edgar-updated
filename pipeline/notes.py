"""Segment and industry-specific tables from dimensional facts (see dims.py), aligned to the company's periods."""
import datetime as dt
import re
from collections import defaultdict
import yaml

import dims

D = dt.date.fromisoformat


def nd(a, b):
    return (D(b) - D(a)).days


class Idx:
    """(concept local name, axis, member) -> end -> start -> facts (oldest filing first)."""

    def __init__(self, facts):
        self.i = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
        for f in sorted(facts, key=lambda x: (x["filed"], x["accn"])):
            self.i[(f["c"].split(":")[-1], f.get("ax"), f.get("m"))][f["e"]][f.get("s")].append(f)

    def _ends(self, key, end):
        byend = self.i.get(key)
        if not byend:
            return []
        out = []
        for off in (0, -1, 1, -2, 2, -3, 3):
            e = (D(end) + dt.timedelta(days=off)).isoformat()
            if e in byend:
                out.append(byend[e])
        return out

    def inst(self, key, end, unit=None):
        for byend in self._ends(key, end):
            lst = [f for f in byend.get(None, []) if unit is None or f["u"] == unit]
            if lst:
                return lst[-1]
        return None

    def dur(self, key, end, lo, hi, start=None, unit=None):
        best = None
        for byend in self._ends(key, end):
            for s, lst in byend.items():
                if s is None or not (lo <= nd(s, end) <= hi) or (start and abs(nd(start, s)) > 4):
                    continue
                lst = [f for f in lst if unit is None or f["u"] == unit]
                if lst and (best is None or lst[-1]["filed"] > best["filed"]):
                    best = lst[-1]
            if best:
                return best
        return None


def value(ix, key, period, freq, instant, unit):
    """(value, [facts], derived) for one period."""
    if instant:
        f = ix.inst(key, period["end"], unit)
        return (f["v"], [f], False) if f else None
    if freq == "A":
        f = ix.dur(key, period["end"], 350, 380, period["start"], unit)
        return (f["v"], [f], False) if f else None
    f = ix.dur(key, period["end"], 80, 100, None, unit)
    if f:
        return f["v"], [f], False
    if period["q"] == 1 or not period.get("prev_end"):
        return None
    cur = ix.dur(key, period["end"], 150, 380, period["fy_start"], unit)
    prev = ix.dur(key, period["prev_end"], 80, 290, period["fy_start"], unit)
    if cur and prev:
        return cur["v"] - prev["v"], [cur, prev], True
    return None


def _src(r):
    if not r:
        return None
    f = r[1][0]
    return [f["c"], f["accn"], f["filed"], f["form"], f.get("s"), f["e"], 1 if r[2] else 0, f.get("cik")]


SEG_AXIS, GEO_AXIS = "us-gaap:StatementBusinessSegmentsAxis", "srt:StatementGeographicalAxis"


def _norm(member):
    """Name used to join the same segment across renamed prefixes/suffixes (fb: -> meta:, XSegmentMember -> XMember)."""
    n = member.split(":")[-1]
    n = re.sub(r"(Member|Domain)$", "", n)
    n = re.sub(r"(Segment|Seg)$", "", n)
    n = re.sub(r"And|and", "", n)
    return re.sub(r"[^a-z0-9]", "", n.lower())


def build_segments(ticker, facts, labels, periods, cells, consolidated_ids):
    cfg = yaml.safe_load((dims.ROOT / "mapping" / "segments.yaml").read_text(encoding="utf-8"))
    ccfg = (cfg.get("companies") or {}).get(ticker) or {}
    merge, exclude = dict(ccfg.get("merge") or {}), set(ccfg.get("exclude") or [])
    move = ccfg.get("move") or {}
    recon_pat = re.compile("|".join(cfg.get("reconciling") or []), re.I)
    total_pat = re.compile("^(" + "|".join(cfg.get("totals") or ["OperatingSegmentsMember"]) + ")$")
    # Countries tagged on the business-segment axis belong in the geography view; config `move` does the same for others.
    moved = []
    for f in facts:
        m, a = f.get("m"), f.get("ax")
        tgt = move.get(m) or (GEO_AXIS if a == SEG_AXIS and m and m.startswith("country:") else None)
        if tgt and a != tgt:
            moved.append({**f, "ax": tgt})
            f["_drop"] = True
    facts = [f for f in facts if not f.get("_drop")] + moved
    ix = Idx(facts)
    latest = defaultdict(str)
    for (c, a, m), byend in ix.i.items():
        for bystart in byend.values():
            for lst in bystart.values():
                latest[(a, m)] = max(latest[(a, m)], lst[-1]["filed"])
    views, checks = [], []
    for ax in ccfg.get("axes") or cfg["axes"]:
        axis = ax["axis"]
        metrics_out = []
        members_all = {m for (c, a, m) in ix.i if a == axis}
        members_all = {m for m in members_all if m not in exclude and not total_pat.search(m.split(":")[-1])}
        # join members with the same normalized name onto the most recently reported one
        groups = defaultdict(list)
        for m in members_all:
            if m not in merge:
                groups[_norm(m)].append(m)
        for g in groups.values():
            if len(g) > 1:
                keep = max(g, key=lambda m: latest[(axis, m)])
                for m in g:
                    if m != keep:
                        merge[m] = keep
        # follow chains (a -> b -> c)
        def final(m, seen=()):
            return final(merge[m], seen + (m,)) if m in merge and merge[m] not in seen else m
        merge_ax = {m: final(m) for m in members_all}
        targets = sorted({merge_ax[m] for m in members_all})
        for met in cfg["metrics"]:
            concepts = (ccfg.get(f"{met['id']}_concepts") or []) + met["concepts"]
            # raw results per member and period
            res = {}
            for tgt in targets:
                sources = [tgt] + sorted((m for m in members_all if merge_ax[m] == tgt and m != tgt), key=lambda m: latest[(axis, m)], reverse=True)
                for freq, plist in periods.items():
                    for i, p in enumerate(plist):
                        r = None
                        for c in concepts:
                            for m in sources:
                                r = value(ix, (c, axis, m), p, freq, met.get("instant"), "USD")
                                if r:
                                    break
                            if r:
                                break
                        res[(tgt, freq, i)] = r
            # Per period, keep only members reported in the latest filing that covers it, so a recast
            # (segment reorganization) replaces the old structure instead of adding to it.
            for freq, plist in periods.items():
                for i, p in enumerate(plist):
                    present = [res[(t, freq, i)] for t in targets if res[(t, freq, i)]]
                    if not present:
                        continue
                    anchor_filed = max(r[1][0]["filed"] for r in present)
                    anchor_accns = {r[1][0]["accn"] for r in present if r[1][0]["filed"] == anchor_filed}
                    for t in targets:
                        r = res[(t, freq, i)]
                        if not r or r[1][0]["filed"] >= anchor_filed:
                            continue
                        sources_t = [m for m in members_all if merge_ax[m] == t]
                        in_anchor = any(
                            any(f["accn"] in anchor_accns for lst in bystart.values() for f in lst)
                            for c in concepts for m in sources_t
                            for bystart in ix._ends((c, axis, m), p["end"])
                        )
                        if not in_anchor:
                            res[(t, freq, i)] = None
            rows = []
            for tgt in targets:
                row = {"key": tgt, "label": dims.member_label(tgt, labels), "kind": "recon" if recon_pat.search(tgt.split(":")[-1]) else "member"}
                has = False
                for freq, plist in periods.items():
                    rs = [res[(tgt, freq, i)] for i in range(len(plist))]
                    row[freq] = [round(r[0] / 1e6, 3) if r else None for r in rs]
                    row["src" + freq] = [_src(r) for r in rs]
                    has = has or any(rs)
                if has:
                    rows.append(row)
            if not rows:
                continue
            seg_rows = [r for r in rows if r["kind"] == "member"]
            recon_rows = [r for r in rows if r["kind"] == "recon"]
            last_a = lambda r: next((v for v in reversed(r["A"]) if v is not None), float("-inf"))
            seg_rows.sort(key=lambda r: (-(r["A"][-1] if r["A"] and r["A"][-1] is not None else float("-inf")), -last_a(r)))
            recon_rows.sort(key=lambda r: (-(r["A"][-1] if r["A"] and r["A"][-1] is not None else float("-inf")), -last_a(r)))
            out = list(seg_rows)
            cid = met.get("consolidated")
            if ax.get("total") and seg_rows:
                tot = {"key": "_total", "label": "Total of segments", "kind": "total"}
                for freq in periods:
                    tot[freq] = [None if all(r[freq][i] is None for r in seg_rows) else round(sum(r[freq][i] or 0 for r in seg_rows), 3)
                                 for i in range(len(periods[freq]))]
                out.append(tot)
                out.extend(recon_rows)
                if cid:
                    con = {"key": "_consol", "label": f"Consolidated (as reported)", "kind": "consol"}
                    rec = {"key": "_recon", "label": "Corporate, eliminations & other", "kind": "recon"}
                    for freq in periods:
                        cv = [(c or {}).get("v") for c in cells[freq].get(cid, [None] * len(periods[freq]))]
                        con[freq] = cv
                        rec[freq] = [None if cv[i] is None or tot[freq][i] is None else round(cv[i] - tot[freq][i], 3) for i in range(len(cv))]
                        if met["id"] == "revenue":
                            for i, p in enumerate(periods[freq]):
                                if cv[i] and tot[freq][i] is not None and abs(rec[freq][i]) > 0.02 * abs(cv[i]):
                                    checks.append({"period": p["id"], "freq": freq, "view": ax["label"],
                                                   "msg": f"Segment revenue {tot[freq][i]:,.0f} vs consolidated {cv[i]:,.0f}"})
                    out += [rec, con]
            else:
                out.extend(recon_rows)
                if cid and out:
                    con = {"key": "_consol", "label": "Consolidated (as reported)", "kind": "consol"}
                    for freq in periods:
                        con[freq] = [(c or {}).get("v") for c in cells[freq].get(cid, [None] * len(periods[freq]))]
                    out.append(con)
            metrics_out.append({"id": met["id"], "label": met["label"], "rows": out})
        if metrics_out:
            views.append({"axis": axis, "label": ax["label"], "total": bool(ax.get("total")), "metrics": metrics_out})
    return {"views": views, "checks": checks}


AXIS_LABEL = {"StatementBusinessSegmentsAxis": "Segment", "ProductOrServiceAxis": "Product", "StatementGeographicalAxis": "Region",
              "RetirementPlanTypeAxis": "Plan type", "RetirementPlanSponsorLocationAxis": "Location", "RetirementPlanNameAxis": "Plan"}


def build_industry(ticker, facts, labels, periods):
    cfg = yaml.safe_load((dims.ROOT / "mapping" / "industry.yaml").read_text(encoding="utf-8"))
    ix = Idx(facts)
    sections = []
    for sec_ in cfg["sections"]:
        items = []
        for it in sec_["items"]:
            unit = it["unit"]
            want_unit = "USD" if unit == "usd" else None
            inst_first = it.get("instant", False)

            def series(axis, member):
                row, units, has = {}, set(), False
                for freq, plist in periods.items():
                    vals, srcs = [], []
                    for p in plist:
                        r = None
                        for c in it["concepts"]:
                            for inst in ((True, False) if inst_first else (False, True)):
                                r = value(ix, (c, axis, member), p, freq, inst, want_unit)
                                if r:
                                    break
                            if r:
                                break
                        if r:
                            has = True
                            units.add(r[1][0]["u"])
                            v = r[0] / 1e6 if unit == "usd" else r[0] * 100 if unit == "pct" else r[0]
                            vals.append(round(v, 4))
                        else:
                            vals.append(None)
                        srcs.append(_src(r))
                    row[freq], row["src" + freq] = vals, srcs
                return (row, units) if has else (None, units)

            rows = []
            tot, units = series(None, None)
            if tot:
                rows.append({"label": "Total", "level": 0, **tot})
            for axis in it.get("axes", []):
                mems = sorted({m for (c, a, m) in ix.i if a == axis and c in it["concepts"]})
                sub = []
                for m in mems:
                    r, u = series(axis, m)
                    if r:
                        units |= u
                        sub.append({"label": f"{AXIS_LABEL.get(axis.split(':')[-1], axis.split(':')[-1])}: {dims.member_label(m, labels)}", "level": 1, **r})
                sub.sort(key=lambda r: -(next((v for v in reversed(r["A"]) if v is not None), 0) or 0))
                rows += sub
            if rows:
                fixed = {"usd": "$M", "pct": "%", "count": ""}
                ulabel = fixed[unit] if unit in fixed else ", ".join(sorted(u for u in units if u))
                items.append({"label": it["label"], "unit": unit, "unitLabel": ulabel, "rows": rows})
        if items:
            sections.append({"id": sec_["id"], "label": sec_["label"], "items": items})
    return {"sections": sections}
