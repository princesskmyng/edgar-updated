"""Unit and regression tests for the XBRL pipeline."""
import json
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock
import xml.etree.ElementTree as ET
import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

import build
import db
import dims
import ext
import notes


class TestDimsFetch(unittest.TestCase):
    def test_retries_transient_and_fails_on_permanent_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            cache = tmp_path / "dims"
            raw = tmp_path / "raw"
            raw.mkdir()
            (raw / "submissions_0000000001.json").write_text(
                json.dumps({
                    "filings": {
                        "recent": {
                            "form": ["10-K", "10-Q"],
                            "accessionNumber": ["0000000001-24-000001", "0000000001-24-000002"],
                            "reportDate": ["2024-09-30", "2024-12-31"],
                            "filingDate": ["2024-11-01", "2025-01-30"],
                            "primaryDocument": ["a.htm", "b.htm"],
                        },
                        "files": [],
                    }
                }),
                encoding="utf-8",
            )

            attempts = {"0000000001-24-000001": 0, "0000000001-24-000002": 0}
            xml_ok = (
                b'<?xml version="1.0" encoding="utf-8"?>'
                b'<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance"></xbrli:xbrl>'
            )

            def fake_get(url):
                if "000000000124000001/index.json" in url:
                    attempts["0000000001-24-000001"] += 1
                    if attempts["0000000001-24-000001"] == 1:
                        raise TimeoutError("transient network timeout")
                    return json.dumps({"directory": {"item": [{"name": "r_htm.xml", "size": 100}]}}).encode("utf-8")
                if "000000000124000001/r_htm.xml" in url:
                    return xml_ok
                if "000000000124000002/index.json" in url:
                    attempts["0000000001-24-000002"] += 1
                    raise TimeoutError("persistent failure")
                raise AssertionError(f"Unexpected URL: {url}")

            logs = []
            with (
                mock.patch.object(dims, "RAW", raw),
                mock.patch.object(dims, "CACHE", cache),
                mock.patch.object(dims.sec, "get", side_effect=fake_get),
            ):
                # Filing 1 succeeds on retry, Filing 2 exhausts retries and fails the build
                with self.assertRaises(RuntimeError) as ctx:
                    dims.fetch("TEST", [1], "2024-01-01", log=logs.append, workers=2, max_retries=1)

            self.assertIn("0000000001-24-000002", str(ctx.exception))
            self.assertTrue((cache / "0000000001-24-000001.json").exists())
            self.assertFalse((cache / "0000000001-24-000002.json").exists())
            self.assertTrue(any("0000000001-24-000002" in m and "persistent failure" in m for m in logs))

    def test_xml_error_is_not_silently_ignored(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            cache = tmp_path / "dims"
            raw = tmp_path / "raw"
            raw.mkdir()
            (raw / "submissions_0000000001.json").write_text(
                json.dumps({
                    "filings": {
                        "recent": {
                            "form": ["10-K"],
                            "accessionNumber": ["0000000001-24-000003"],
                            "reportDate": ["2024-09-30"],
                            "filingDate": ["2024-11-01"],
                            "primaryDocument": ["a.htm"],
                        },
                        "files": [],
                    }
                }),
                encoding="utf-8",
            )

            def fake_get(url):
                if "index.json" in url:
                    return json.dumps({"directory": {"item": [{"name": "bad_htm.xml", "size": 100}]}}).encode("utf-8")
                return b"<xbrli:xbrl><unclosed></xbrli:xbrl>"

            logs = []
            with (
                mock.patch.object(dims, "RAW", raw),
                mock.patch.object(dims, "CACHE", cache),
                mock.patch.object(dims.sec, "get", side_effect=fake_get),
            ):
                with self.assertRaises(RuntimeError):
                    dims.fetch("TEST", [1], "2024-01-01", log=logs.append, workers=1)
            self.assertTrue(any("0000000001-24-000003" in m for m in logs))

    def test_refresh_reprocesses_cached_dims(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            cache = tmp_path / "dims"
            cache.mkdir()
            raw = tmp_path / "raw"
            raw.mkdir()
            (raw / "submissions_0000000001.json").write_text(
                json.dumps({
                    "filings": {
                        "recent": {
                            "form": ["10-K"],
                            "accessionNumber": ["0000000001-24-000004"],
                            "reportDate": ["2024-09-30"],
                            "filingDate": ["2024-11-01"],
                            "primaryDocument": ["a.htm"],
                        },
                        "files": [],
                    }
                }),
                encoding="utf-8",
            )
            stale = {"v": dims.VERSION, "accn": "0000000001-24-000004", "filed": "2024-11-01", "form": "10-K", "cik": 1, "facts": [{"c": "us-gaap:Revenues", "e": "2024-09-30", "v": 1.0, "u": "USD"}]}
            (cache / "0000000001-24-000004.json").write_text(json.dumps(stale), encoding="utf-8")

            fresh_xml = (
                b'<?xml version="1.0" encoding="utf-8"?>'
                b'<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" '
                b'xmlns:xbrldi="http://xbrl.org/2006/xbrldi" '
                b'xmlns:us-gaap="http://fasb.org/us-gaap/2024" '
                b'xmlns:co="http://example.com/co">'
                b'<xbrli:context id="c1"><xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">1</xbrli:identifier>'
                b'<xbrli:segment><xbrldi:explicitMember dimension="us-gaap:StatementBusinessSegmentsAxis">co:CloudMember</xbrldi:explicitMember></xbrli:segment>'
                b'</xbrli:entity><xbrli:period><xbrli:startDate>2023-10-01</xbrli:startDate><xbrli:endDate>2024-09-30</xbrli:endDate></xbrli:period></xbrli:context>'
                b'<xbrli:unit id="u1"><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit>'
                b'<us-gaap:Revenues contextRef="c1" unitRef="u1">999000000</us-gaap:Revenues>'
                b'</xbrli:xbrl>'
            )

            def fake_get(url):
                if "index.json" in url:
                    return json.dumps({"directory": {"item": [{"name": "fresh_htm.xml", "size": 100}]}}).encode("utf-8")
                return fresh_xml

            with (
                mock.patch.object(dims, "RAW", raw),
                mock.patch.object(dims, "CACHE", cache),
                mock.patch.object(dims.sec, "get", side_effect=fake_get),
            ):
                # Without refresh, stale value remains
                dims.fetch("TEST", [1], "2024-01-01", log=lambda *_: None, refresh=False)
                facts_no_refresh, _ = dims.load([1], "2024-01-01")
                self.assertEqual(facts_no_refresh[0]["v"], 1.0)

                # With refresh=True, cache is re-downloaded and re-parsed
                dims.fetch("TEST", [1], "2024-01-01", log=lambda *_: None, refresh=True)
                facts_refreshed, _ = dims.load([1], "2024-01-01")
                self.assertEqual(facts_refreshed[0]["v"], 999000000.0)
                self.assertEqual(facts_refreshed[0]["m"], "co:CloudMember")


class TestXmlAndEncoding(unittest.TestCase):
    def test_xml_namespaces_single_quotes_and_nested(self):
        xml_bytes = (
            b"<?xml version='1.0' encoding='utf-8'?>"
            b"<xbrli:xbrl xmlns:xbrli='http://www.xbrl.org/2003/instance' "
            b"xmlns:xbrldi='http://xbrl.org/2006/xbrldi' "
            b"xmlns:us-gaap='http://fasb.org/us-gaap/2024'>"
            b"<xbrli:context id='c1'><xbrli:entity><xbrli:identifier scheme='s'>1</xbrli:identifier></xbrli:entity>"
            b"<xbrli:period><xbrli:startDate>2024-01-01</xbrli:startDate><xbrli:endDate>2024-12-31</xbrli:endDate></xbrli:period></xbrli:context>"
            b"<xbrli:context id='c2'><xbrli:entity><xbrli:identifier scheme='s'>1</xbrli:identifier>"
            b"<xbrli:segment><xbrldi:explicitMember dimension='us-gaap:StatementBusinessSegmentsAxis'>co:AlphaMember</xbrldi:explicitMember></xbrli:segment>"
            b"</xbrli:entity><xbrli:period><xbrli:startDate>2024-01-01</xbrli:startDate><xbrli:endDate>2024-12-31</xbrli:endDate></xbrli:period></xbrli:context>"
            b"<xbrli:unit id='usd'><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit>"
            b"<co:CustomTag xmlns:co='http://example.com/co' contextRef='c1' unitRef='usd'>42000000</co:CustomTag>"
            b"<us-gaap:Revenues contextRef='c2' unitRef='usd'>123000000</us-gaap:Revenues>"
            b"</xbrli:xbrl>"
        )
        ext_out = ext._parse(xml_bytes, "co", {"accn": "0001", "filed": "2025-02-01", "form": "10-K"})
        self.assertEqual(len(ext_out), 1)
        self.assertEqual(ext_out[0]["tag"], "CustomTag")
        self.assertEqual(ext_out[0]["val"], 42000000.0)

        dim_out = dims.parse_instance(
            xml_bytes,
            {"us-gaap:StatementBusinessSegmentsAxis"},
            set(),
            {"accn": "0001", "filed": "2025-02-01", "form": "10-K", "cik": 1},
        )
        self.assertEqual(len(dim_out["facts"]), 1)
        self.assertEqual(dim_out["facts"][0]["c"], "us-gaap:Revenues")
        self.assertEqual(dim_out["facts"][0]["m"], "co:AlphaMember")

    def test_utf8_special_characters_roundtrip(self):
        label_xml = (
            '<?xml version="1.0" encoding="utf-8"?>'
            '<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink">'
            '<link:labelLink xlink:type="extended">'
            '<link:loc xlink:type="locator" xlink:href="x.xsd#co_EuroMember" xlink:label="loc1"/>'
            '<link:label xlink:type="resource" xlink:label="lab1" xlink:role="http://www.xbrl.org/2003/role/label">Europe \u2014 \u20ac Segment</link:label>'
            '<link:labelArc xlink:type="arc" xlink:from="loc1" xlink:to="lab1"/>'
            '</link:labelLink></link:linkbase>'
        ).encode("utf-8")
        labels = dims.parse_labels(label_xml)
        self.assertEqual(labels["co:EuroMember"], "Europe \u2014 \u20ac Segment")

        with tempfile.TemporaryDirectory() as tmp:
            p = pathlib.Path(tmp) / "test.json"
            p.write_text(json.dumps({"labels": labels}, ensure_ascii=False), encoding="utf-8")
            loaded = json.loads(p.read_text(encoding="utf-8"))
            self.assertEqual(loaded["labels"]["co:EuroMember"], "Europe \u2014 \u20ac Segment")

    def test_ext_refresh_reprocesses_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw = pathlib.Path(tmp)
            (raw / "ext").mkdir()
            (raw / "submissions_0000000001.json").write_text(
                json.dumps({
                    "filings": {
                        "recent": {
                            "form": ["10-K"],
                            "accessionNumber": ["0000000001-24-000010"],
                            "reportDate": ["2024-09-30"],
                            "filingDate": ["2024-11-01"],
                            "primaryDocument": ["a.htm"],
                        },
                        "files": [],
                    }
                }),
                encoding="utf-8",
            )
            stale_file = raw / "ext" / "0000000001-24-000010_co.json"
            stale_file.write_text(json.dumps([{"tag": "OldTag", "end": "2024-09-30", "val": 1.0, "unit": "USD"}]), encoding="utf-8")

            fresh_xml = (
                b'<?xml version="1.0" encoding="utf-8"?>'
                b'<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:co="http://example.com/co">'
                b'<xbrli:context id="c1"><xbrli:entity><xbrli:identifier scheme="s">1</xbrli:identifier></xbrli:entity>'
                b'<xbrli:period><xbrli:startDate>2023-10-01</xbrli:startDate><xbrli:endDate>2024-09-30</xbrli:endDate></xbrli:period></xbrli:context>'
                b'<xbrli:unit id="usd"><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit>'
                b'<co:NewTag contextRef="c1" unitRef="usd">77000000</co:NewTag>'
                b'</xbrli:xbrl>'
            )

            def fake_get(url):
                if "index.json" in url:
                    return json.dumps({"directory": {"item": [{"name": "a_htm.xml", "size": 100}]}}).encode("utf-8")
                return fresh_xml

            with mock.patch.object(ext, "get", side_effect=fake_get):
                out_cached = ext.ext_facts(raw, 1, "co", "2024-01-01", "2024-12-31", log=lambda *_: None, refresh=False)
                self.assertEqual(out_cached[0]["tag"], "OldTag")

                out_refreshed = ext.ext_facts(raw, 1, "co", "2024-01-01", "2024-12-31", log=lambda *_: None, refresh=True)
                self.assertEqual(out_refreshed[0]["tag"], "NewTag")
                self.assertEqual(out_refreshed[0]["val"], 77000000.0)


class TestBuildAndNotesEdgeCases(unittest.TestCase):
    def test_empty_annual_history_no_index_error(self):
        facts = build.Facts([])
        annual, quarterly = build.fiscal_calendar(facts, 2009)
        self.assertEqual(annual, [])
        self.assertEqual(quarterly, [])

    def test_multiple_year_range_rules_per_line(self):
        with tempfile.TemporaryDirectory() as tmp:
            map_dir = pathlib.Path(tmp)
            (map_dir / "companies").mkdir()
            (map_dir / "template.yaml").write_text(
                yaml.safe_dump({
                    "lines": [{"id": "revenue", "label": "Revenue", "st": "IS", "kind": "input", "unit": "usd", "tags": [["Revenues"]]}],
                    "checks": [],
                }),
                encoding="utf-8",
            )
            (map_dir / "unusual_items.yaml").write_text("TEST: []\n", encoding="utf-8")
            (map_dir / "companies" / "TEST.yaml").write_text(
                yaml.safe_dump({
                    "lines": {
                        "revenue": [
                            {"from_fy": 2009, "to_fy": 2012, "tags": [["OldRevenueTag"]]},
                            {"from_fy": 2013, "to_fy": 2016, "tags": [["MidRevenueTag"]]},
                        ]
                    }
                }),
                encoding="utf-8",
            )
            with mock.patch.object(build, "MAP", map_dir):
                lines, *_ = build.load_mapping("TEST")
            rev = lines[0]
            self.assertEqual(build.groups_for(rev, {"fy": 2010}), [["OldRevenueTag"]])
            self.assertEqual(build.groups_for(rev, {"fy": 2014}), [["MidRevenueTag"]])
            self.assertEqual(build.groups_for(rev, {"fy": 2020}), [["Revenues"]])

    def test_existing_company_yamls_load_cleanly(self):
        for p in sorted((ROOT / "mapping" / "companies").glob("*.yaml")):
            lines, *_ = build.load_mapping(p.stem)
            self.assertGreater(len(lines), 0)

    def test_notes_recast_filter_ytd_and_explicit_recon_preserved(self):
        periods = {
            "A": [{"id": "FY2021", "fy": 2021, "start": "2021-01-01", "end": "2021-12-31"}],
            "Q": [
                {"id": "FY2021Q1", "fy": 2021, "q": 1, "start": "2021-01-01", "end": "2021-03-31", "fy_start": "2021-01-01", "prev_end": None},
                {"id": "FY2021Q2", "fy": 2021, "q": 2, "start": "2021-04-01", "end": "2021-06-30", "fy_start": "2021-01-01", "prev_end": "2021-03-31"},
            ],
        }
        ax = "us-gaap:StatementBusinessSegmentsAxis"
        facts = [
            # Old segment reported in 2021 Q1 & Q2 (YTD), NOT reported in 2022 recast 10-Q
            {"c": "us-gaap:Revenues", "ax": ax, "m": "co:OldSegMember", "s": "2021-01-01", "e": "2021-03-31", "v": 100e6, "u": "USD", "filed": "2021-05-01", "accn": "A1", "form": "10-Q"},
            {"c": "us-gaap:Revenues", "ax": ax, "m": "co:OldSegMember", "s": "2021-01-01", "e": "2021-06-30", "v": 220e6, "u": "USD", "filed": "2021-08-01", "accn": "A2", "form": "10-Q"},
            # New recast segment reported in 2022 Q1 & Q2 comparative YTD
            {"c": "us-gaap:Revenues", "ax": ax, "m": "co:NewSegMember", "s": "2021-01-01", "e": "2021-03-31", "v": 150e6, "u": "USD", "filed": "2022-05-01", "accn": "B1", "form": "10-Q"},
            {"c": "us-gaap:Revenues", "ax": ax, "m": "co:NewSegMember", "s": "2021-01-01", "e": "2021-06-30", "v": 330e6, "u": "USD", "filed": "2022-08-01", "accn": "B2", "form": "10-Q"},
            # Explicit reconciling item in the recast filing
            {"c": "us-gaap:Revenues", "ax": ax, "m": "us-gaap:CorporateNonSegmentMember", "s": "2021-01-01", "e": "2021-03-31", "v": -10e6, "u": "USD", "filed": "2022-05-01", "accn": "B1", "form": "10-Q"},
            {"c": "us-gaap:Revenues", "ax": ax, "m": "us-gaap:CorporateNonSegmentMember", "s": "2021-01-01", "e": "2021-06-30", "v": -25e6, "u": "USD", "filed": "2022-08-01", "accn": "B2", "form": "10-Q"},
        ]
        cells = {
            "A": {"total_revenue": [None], "rep_op_income": [None], "total_assets": [None], "da_total": [None]},
            "Q": {"total_revenue": [{"v": 140.0}, {"v": 165.0}], "rep_op_income": [None, None], "total_assets": [None, None], "da_total": [None, None]},
        }
        seg = notes.build_segments("TEST", facts, {}, periods, cells, None)
        rev_rows = {r["key"]: r for r in seg["views"][0]["metrics"][0]["rows"]}
        # OldSegMember must NOT leak into YTD-derived Q2
        self.assertNotIn("co:OldSegMember", rev_rows)
        self.assertEqual(rev_rows["co:NewSegMember"]["Q"], [150.0, 180.0])
        # Explicit reconciling row must be preserved
        self.assertIn("us-gaap:CorporateNonSegmentMember", rev_rows)
        self.assertEqual(rev_rows["us-gaap:CorporateNonSegmentMember"]["kind"], "recon")
        self.assertEqual(rev_rows["us-gaap:CorporateNonSegmentMember"]["Q"], [-10.0, -15.0])


class TestChangeLog(unittest.TestCase):
    def test_new_quarter_excluded_from_value_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            con = db.connect(pathlib.Path(tmp) / "test.db")
            lines = [{"id": "revenue", "label": "Revenue", "st": "IS", "kind": "input", "unit": "usd"}]
            facts = build.Facts([])
            base_data = {
                "ticker": "TEST", "cik": 1, "name": "Test Inc", "splits": [], "filings": {}, "tag_labels": {},
                "lines": lines,
                "periods": {"A": [], "Q": [{"id": "FY2025Q1", "fy": 2025, "q": 1, "start": "2025-01-01", "end": "2025-03-31", "fy_start": "2025-01-01"}]},
                "meta": {"A": [], "Q": [{"filed": "2025-05-01", "accn": "A1", "form": "10-Q", "restatement": "Original", "calc": "Reported"}]},
                "cells": {"A": {"revenue": []}, "Q": {"revenue": [{"v": 100.0, "c": "R"}]}},
                "checks": {"A": [], "Q": [[]]},
            }
            b1, ts1 = db.start_build(con, ["TEST"])
            changed1 = db.write_company(con, base_data, facts, b1, ts1, [])
            self.assertEqual(changed1, 0)

            # Second build: FY2025Q1 restated to 105.0, AND brand-new FY2025Q2 added at 200.0
            next_data = {
                **base_data,
                "periods": {
                    "A": [],
                    "Q": [
                        {"id": "FY2025Q1", "fy": 2025, "q": 1, "start": "2025-01-01", "end": "2025-03-31", "fy_start": "2025-01-01"},
                        {"id": "FY2025Q2", "fy": 2025, "q": 2, "start": "2025-04-01", "end": "2025-06-30", "fy_start": "2025-01-01"},
                    ],
                },
                "meta": {
                    "A": [],
                    "Q": [
                        {"filed": "2025-05-01", "accn": "A1", "form": "10-Q", "restatement": "Original", "calc": "Reported"},
                        {"filed": "2025-08-01", "accn": "A2", "form": "10-Q", "restatement": "Original", "calc": "Reported"},
                    ],
                },
                "cells": {"A": {"revenue": []}, "Q": {"revenue": [{"v": 105.0, "c": "R"}, {"v": 200.0, "c": "R"}]}},
                "checks": {"A": [], "Q": [[], []]},
            }
            b2, ts2 = db.start_build(con, ["TEST"])
            changed2 = db.write_company(con, next_data, facts, b2, ts2, [])
            self.assertEqual(changed2, 1)
            hist_rows = con.execute("SELECT period_id, old_v, new_v FROM value_history").fetchall()
            self.assertEqual(hist_rows, [("FY2025Q1", 100.0, 105.0)])
            con.close()


class TestAAPLBugs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (ROOT / "data" / "raw" / "companyfacts_0000320193.json").exists():
            raise unittest.SkipTest("AAPL raw data not cached")
        comp = yaml.safe_load((ROOT / "mapping" / "companies.yaml").read_text(encoding="utf-8"))
        prev = os.environ.get("EDGAR_FETCH_DIMS")
        os.environ["EDGAR_FETCH_DIMS"] = "0"
        try:
            cls.data, _ = build.build("AAPL", comp["companies"]["AAPL"], comp.get("start_fy", 2009), refresh=False, log=lambda *_: None)
        finally:
            if prev is None:
                os.environ.pop("EDGAR_FETCH_DIMS", None)
            else:
                os.environ["EDGAR_FETCH_DIMS"] = prev

    def _cell(self, freq, pid, lid):
        idx = [i for i, p in enumerate(self.data["periods"][freq]) if p["id"] == pid][0]
        c = self.data["cells"][freq][lid][idx]
        return c["v"] if c else None

    def test_bug1_fy2015_da_and_ebitda(self):
        self.assertAlmostEqual(self._cell("A", "FY2015", "da_total"), 11257.0)
        self.assertAlmostEqual(self._cell("A", "FY2015", "dep_amort"), 9957.0)
        self.assertAlmostEqual(self._cell("A", "FY2015", "ebitda"), 82487.0)

    def test_bug2_midyear_debt_cash_flows(self):
        self.assertAlmostEqual(self._cell("Q", "FY2013Q3", "lt_debt_issued"), 16896.0)
        self.assertAlmostEqual(self._cell("Q", "FY2023Q3", "lt_debt_issued"), 5228.0)
        self.assertAlmostEqual(self._cell("Q", "FY2025Q3", "lt_debt_issued"), 4481.0)
        self.assertAlmostEqual(self._cell("Q", "FY2016Q3", "lt_debt_repaid"), -2500.0)
        self.assertAlmostEqual(self._cell("Q", "FY2018Q2", "lt_debt_repaid"), -500.0)
        # Ensure FY2013Q4 common_div wasn't overwritten by full year
        self.assertAlmostEqual(self._cell("Q", "FY2013Q4", "common_div"), -2763.0)

    def test_bug3_fy2018_common_dividends(self):
        self.assertAlmostEqual(self._cell("Q", "FY2018Q1", "common_div"), -3339.0)
        q_sum = sum(self._cell("Q", f"FY2018Q{q}", "common_div") for q in (1, 2, 3, 4))
        self.assertAlmostEqual(q_sum, self._cell("A", "FY2018", "common_div"))

    def test_bug4_fy2021_fy2022_other_op_act(self):
        self.assertAlmostEqual(self._cell("A", "FY2021", "other_op_act"), -4921.0)
        q21_sum = sum(self._cell("Q", f"FY2021Q{q}", "other_op_act") for q in (1, 2, 3, 4))
        self.assertAlmostEqual(q21_sum, -4921.0)

        self.assertAlmostEqual(self._cell("A", "FY2022", "other_op_act"), 1006.0)
        q22_sum = sum(self._cell("Q", f"FY2022Q{q}", "other_op_act") for q in (1, 2, 3, 4))
        self.assertAlmostEqual(q22_sum, 1006.0)

    def test_no_failed_checks(self):
        fails = [
            (freq, self.data["periods"][freq][i]["id"], c["name"], c.get("a"), c.get("b"))
            for freq in ("A", "Q")
            for i, lst in enumerate(self.data["checks"][freq])
            for c in lst
            if c["status"] == "fail"
        ]
        self.assertEqual(fails, [])


if __name__ == "__main__":
    unittest.main()
