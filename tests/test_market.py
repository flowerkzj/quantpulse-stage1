"""Run from the project root with python -m unittest discover -s tests."""
from datetime import date, timedelta
import math
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from backend import quotes
from backend.indicators import features


def sample(count=75):
    return [((date(2020, 1, 1) + timedelta(days=i)).isoformat(), i+1, i+1, i+2, i+1, 100)
            for i in range(count)]


class IndicatorTests(unittest.TestCase):
    def test_moving_averages_and_bands(self):
        rows = features(quotes._validate(sample()))
        self.assertIsNone(rows[3]["ma5"])
        self.assertIsNone(rows[18]["bollUpper"])
        self.assertIsNone(rows[58]["ma60"])
        self.assertEqual(rows[4]["ma5"], 3)
        self.assertEqual(rows[9]["ma10"], 5.5)
        self.assertEqual(rows[59]["ma60"], 30.5)
        self.assertEqual(rows[19]["ma20"], 10.5)
        for key, sign in (("bollUpper", 1), ("bollLower", -1)):
            self.assertAlmostEqual(rows[19][key], 10.5 + sign * 2 * math.sqrt(33.25), places=4)

    def test_macd_initialization_and_no_lookahead(self):
        bars = quotes._validate(sample())
        rows = features(bars)
        self.assertEqual(features(bars[:22]), rows[:22])
        self.assertIsNone(rows[0]["pct"])
        self.assertEqual(rows[0]["macd"], 0)
        dif = 2 / 13 - 2 / 27
        self.assertAlmostEqual(rows[1]["dif"], dif, places=5)
        self.assertAlmostEqual(rows[1]["dea"], dif / 5, places=5)
        self.assertAlmostEqual(rows[1]["macd"], 1.6 * dif, places=5)

    def test_volume_reference_excludes_current_day(self):
        bars = quotes._validate(sample(7))
        bars[5]["volume"] = 200
        bars[6]["volume"] = 239
        rows = features(bars)
        self.assertIsNone(rows[4]["volumeRatio"])
        self.assertEqual(rows[5]["volumeRatio"], 2)
        self.assertEqual(rows[5]["volMa5"], 120)
        self.assertTrue(rows[5]["volumeSpike"])
        self.assertFalse(rows[6]["volumeSpike"])


class MarketTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        db = patch.object(quotes, "DB", Path(work.name) / "quotes.sqlite3")
        db.start()
        self.addCleanup(db.stop)

    def test_sort_deduplicate_and_filter(self):
        a, b = sample(2)
        bad = [("2020-01-03", 5, 6, 4, 1, 99), ("2020-01-04", 1, 1, 2, 1, -1),
               ("2020-01-05", 1, float("nan"), 2, 1, 1)]
        rows = quotes._validate([b, a, b, *bad])
        self.assertEqual([r["date"] for r in rows], [a[0], b[0]])

    def test_invalid_queries_do_not_fetch(self):
        for symbol, days in (("12", "20"), ("600519.SZ", "20"), ("600519", "501")):
            self.assertEqual(quotes.quote(symbol, days)[0], 400)
        self.assertEqual(quotes._resolve("000001", "stock")[0], "sz000001")
        self.assertEqual(quotes._resolve("sh000001", "index")[0], "sh000001")

    @patch.object(quotes, "_sina", return_value=sample())
    def test_cache_and_window(self, sina):
        status, first = quotes.quote("SH600519", "75")
        self.assertEqual(status, 200)
        _, short = quotes.quote("600519.SH", "20")
        self.assertEqual(short["state"], "cached")
        self.assertEqual(short["series"], first["series"][-20:])
        self.assertIsNotNone(short["last"]["ma60"])
        sina.assert_called_once_with("sh600519")

    @patch.object(quotes, "_json")
    def test_fallback_units_stale_and_empty_cache(self, fetch):
        raw = {"data": {"sh600519": {"day": [["2020-01-01", "1", "2", "3", "1", "12.5"]]}}}
        fetch.side_effect = [OSError(), raw]
        with self.assertLogs(level="WARNING"):
            _, data = quotes.quote("600519")
        self.assertEqual(data["source"], "腾讯证券")
        self.assertEqual(data["last"]["volume"], 1250)
        self.assertTrue(data["volumeEstimated"])
        fetch.side_effect = OSError()
        with self.assertLogs(level="WARNING"):
            _, old = quotes.quote("600519", refresh="1")
            error, _ = quotes.quote("300750")
        self.assertEqual(old["state"], "stale")
        self.assertEqual(old["last"], data["last"])
        self.assertEqual(error, 502)
