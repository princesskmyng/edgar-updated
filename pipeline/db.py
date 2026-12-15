"""SQLite store (data/edgar.db). One file, no server. Same schema can move to Postgres later."""
import json, sqlite3, datetime as dt

SCHEMA = """
CREATE TABLE IF NOT EXISTS companies (
  ticker TEXT PRIMARY KEY, cik INTEGER, name TEXT, sic TEXT, sic_description TEXT, fye TEXT,
  exchanges TEXT, predecessors TEXT, splits TEXT, built_at TEXT, build_id INTEGER);
CREATE TABLE IF NOT EXISTS filings (
  accn TEXT PRIMARY KEY, cik INTEGER, ticker TEXT, form TEXT, report_date TEXT, filed TEXT);
CREATE TABLE IF NOT EXISTS periods (
  ticker TEXT, freq TEXT, idx INTEGER, id TEXT, fy INTEGER, q INTEGER, start TEXT, "end" TEXT,
  fy_start TEXT, filed TEXT, accn TEXT, form TEXT, restatement TEXT, calc TEXT, note TEXT,
  PRIMARY KEY (ticker, freq, id));
CREATE TABLE IF NOT EXISTS lines (
  ticker TEXT, ord INTEGER, id TEXT, label TEXT, st TEXT, kind TEXT, unit TEXT, bold INTEGER,
  hidden INTEGER, memo INTEGER, formula TEXT, require TEXT, fallback TEXT, note TEXT,
  PRIMARY KEY (ticker, id));
CREATE TABLE IF NOT EXISTS cells (
  ticker TEXT, freq TEXT, period_id TEXT, line_id TEXT, v REAL, t TEXT, c TEXT, r INTEGER,
  sf REAL, src TEXT, note TEXT, PRIMARY KEY (ticker, freq, period_id, line_id));
CREATE TABLE IF NOT EXISTS checks (
  ticker TEXT, freq TEXT, period_id TEXT, name TEXT, status TEXT, a REAL, b REAL);
CREATE INDEX IF NOT EXISTS checks_t ON checks (ticker, freq);
CREATE TABLE IF NOT EXISTS tag_labels (tag TEXT PRIMARY KEY, label TEXT);
CREATE TABLE IF NOT EXISTS facts (
  ticker TEXT, cik INTEGER, tax TEXT, tag TEXT, unit TEXT, start TEXT, "end" TEXT, val REAL,
  accn TEXT, filed TEXT, form TEXT, fy INTEGER, fp TEXT, frame TEXT);
CREATE INDEX IF NOT EXISTS facts_tag ON facts (ticker, tag, "end");
CREATE TABLE IF NOT EXISTS builds (build_id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, tickers TEXT);
CREATE TABLE IF NOT EXISTS value_history (
  build_id INTEGER, ts TEXT, ticker TEXT, freq TEXT, period_id TEXT, line_id TEXT,
  old_v REAL, new_v REAL, correction_id TEXT);
CREATE INDEX IF NOT EXISTS hist_t ON value_history (ticker, line_id, period_id);
CREATE TABLE IF NOT EXISTS extras (ticker TEXT, kind TEXT, json TEXT, PRIMARY KEY (ticker, kind));
CREATE TABLE IF NOT EXISTS corrections (
  id TEXT PRIMARY KEY, date TEXT, ticker TEXT, period TEXT, line TEXT, note TEXT, fix TEXT, status TEXT);
"""


def connect(path):
    con = sqlite3.connect(path)
    con.executescript(SCHEMA)
    return con


def start_build(con, tickers):
    ts = dt.datetime.now().isoformat(timespec="seconds")
    cur = con.execute("INSERT INTO builds (ts, tickers) VALUES (?, ?)", (ts, ",".join(tickers)))
    return cur.lastrowid, ts


def load_corrections(con, corrections):
    con.execute("DELETE FROM corrections")
    con.executemany("INSERT INTO corrections VALUES (?,?,?,?,?,?,?,?)",
                    [(c["id"], str(c.get("date", "")), c.get("ticker"), c.get("period"), c.get("line"),
                      c.get("note"), c.get("fix"), c.get("status", "fixed")) for c in corrections])


def _matching_correction(corrections, ticker, period_id, line_id):
    for c in corrections:
        if c.get("ticker") != ticker:
            continue
        if c.get("line") and c["line"] != line_id:
            continue
        p = c.get("period")
        if p and not (period_id == p or period_id.startswith(p + "Q")):
            continue
        return c["id"]
    return None


def write_company(con, data, facts, build_id, ts, corrections):
    t = data["ticker"]
    # previous periods and values, for history
    old_periods = {(f, p) for f, p in con.execute(
        "SELECT freq, id FROM periods WHERE ticker = ?", (t,))}
    old = {(f, p, l): v for f, p, l, v in con.execute(
        "SELECT freq, period_id, line_id, v FROM cells WHERE ticker = ?", (t,))}
    for tbl in ("periods", "lines", "cells", "checks", "facts", "filings"):
        con.execute(f"DELETE FROM {tbl} WHERE ticker = ?", (t,))
    con.execute("INSERT OR REPLACE INTO companies VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
        t, data["cik"], data["name"], data.get("sic"), data.get("sic_description"), data.get("fye"),
        json.dumps(data.get("exchanges")), json.dumps(data.get("predecessors")), json.dumps(data["splits"]), ts, build_id))
    con.executemany("INSERT OR REPLACE INTO filings VALUES (?,?,?,?,?,?)",
                    [(a, v[0], t, v[1], v[2], v[3]) for a, v in data["filings"].items()])
    for freq, plist in data["periods"].items():
        rows = []
        for i, p in enumerate(plist):
            m = data["meta"][freq][i]
            rows.append((t, freq, i, p["id"], p["fy"], p.get("q"), p["start"], p["end"], p.get("fy_start"),
                         m["filed"], m["accn"], m["form"], m["restatement"], m["calc"], m.get("note")))
        con.executemany("INSERT INTO periods VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    con.executemany("INSERT INTO lines VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [
        (t, k, l["id"], l["label"], l["st"], l["kind"], l.get("unit"), int(bool(l.get("bold"))),
         int(bool(l.get("hidden"))), int(bool(l.get("memo"))), l.get("formula"),
         json.dumps(l.get("require")) if l.get("require") else None, l.get("fallback"), l.get("note"))
        for k, l in enumerate(data["lines"])])
    rows, hist = [], []
    kinds = {l["id"]: l["kind"] for l in data["lines"]}
    for freq, cells in data["cells"].items():
        pids = [p["id"] for p in data["periods"][freq]]
        for lid, col in cells.items():
            for i, c in enumerate(col):
                key = (freq, pids[i], lid)
                existed = (freq, pids[i]) in old_periods
                if c is None:
                    if existed and old.get(key) is not None:
                        hist.append((build_id, ts, t, freq, pids[i], lid, old[key], None,
                                     _matching_correction(corrections, t, pids[i], lid)))
                    continue
                v = c.get("v")
                rows.append((t, freq, pids[i], lid, v, c.get("t"), c.get("c"), c.get("r"), c.get("sf"),
                             json.dumps(c["src"]) if c.get("src") else None, c.get("note")))
                if existed and kinds.get(lid) not in ("meta", "header") and v is not None:
                    ov = old.get(key)
                    if ov is None or abs(ov - v) > 0.05:
                        hist.append((build_id, ts, t, freq, pids[i], lid, ov, v, _matching_correction(corrections, t, pids[i], lid)))
    con.executemany("INSERT INTO cells VALUES (?,?,?,?,?,?,?,?,?,?,?)", rows)
    con.executemany("INSERT INTO value_history VALUES (?,?,?,?,?,?,?,?,?)", hist)
    crow = []
    for freq, plist in data["checks"].items():
        pids = [p["id"] for p in data["periods"][freq]]
        for i, res in enumerate(plist):
            crow += [(t, freq, pids[i], r["name"], r["status"], r.get("a"), r.get("b")) for r in res]
    con.executemany("INSERT INTO checks VALUES (?,?,?,?,?,?,?)", crow)
    con.executemany("INSERT OR REPLACE INTO tag_labels VALUES (?,?)", list(data["tag_labels"].items()))
    frows = []
    for (tax, tag, unit), byend in facts.idx.items():
        for end, bystart in byend.items():
            for start, lst in bystart.items():
                for f in lst:
                    frows.append((t, f.get("cik"), tax, tag, unit, start, end, f["val"], f["accn"], f["filed"],
                                  f.get("form"), f.get("fy"), f.get("fp"), f.get("frame")))
    con.executemany("INSERT INTO facts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", frows)
    for kind in ("segments", "industry"):
        con.execute("INSERT OR REPLACE INTO extras VALUES (?,?,?)", (t, kind, json.dumps(data.get(kind) or {}, separators=(",", ":"))))
    return len(hist)
