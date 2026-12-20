"""Offline checks of extraction, alignment and data leakage safeguards."""
from datetime import date, timedelta
import unittest
from unittest.mock import patch

from backend import analysis as engine
from backend.event_nlp import extract_event
from backend.indicators import features


def item(day, id="1", title="签订重大合同", text="有效正文", code="002594"):
    return dict(published=day, art_code=id, code=code, title=title, cleaned=text,
                url="https://static.cninfo.com.cn/finalpage/" + day + "/" + id + ".PDF")


def batch(*docs):
    return dict(items=docs, state="cached", collected_at="2026-12-20T12:00:00+08:00", source="测试")


def stock():
    days = [date(2026, 11, 2) + timedelta(days=i) for i in range(47)]
    bars = [dict(date=d.isoformat(), close=20+i, high=21+i, low=19+i, open=19+i, volume=100)
            for i, d in enumerate(d for d in days if d.weekday() < 5)]
    return dict(series=features(bars), symbol="002594.SZ", code="002594", name="比亚迪", source="测试",
                fetchedAt="2026-12-18T16:00:00+08:00", state="cached")


class TextTests(unittest.TestCase):
    def test_sales_uses_second_set_of_columns(self):
        columns = "本月 去年同期 本年累计 去年累计 累计同比 "
        text = "单位：辆\n产量 销量\n" + 2 * columns + "\n合计 90 100 960 1000 -4.00% 105 100 990 1,000 -1.00%"
        x = extract_event(item("2026-12-02", title="产销快报", text=text))
        self.assertAlmostEqual(x["score"], 100/3)
        self.assertEqual(x["metrics"]["currentYoY"], 5)
        self.assertEqual(x["metrics"]["ytdYoY"], -1)
        for malformed in (text.replace("1,000", "0"), text.replace("销量", "交付"),
                          text.replace("辆", "万辆"), text.replace("-1.00", "5.00")):
            self.assertEqual(extract_event(item("2026-12-02", title="产销快报", text=malformed))["score"], 0)

    def test_quarter_split_line(self):
        body = "本报告期 比上年同期增减 年初至报告期末\n归属于上市公司股东的净 300 -40% 1400 +11%\n利润（元）"
        x = extract_event(item("2026-11-01", title="三季度报告", text=body))
        self.assertAlmostEqual(x["score"], -100/3)

    def test_notices_with_negation_missing_text_and_boilerplate(self):
        for title in ("终止增持计划", "承诺不减持股份", "回购注销部分限制性股票", "未中标的公告",
                      "投资者关系活动记录表", "不计提资产减值准备", "未签订重大合同"):
            x = extract_event(item("2026-12-01", title=title, text="没有虚假记载，未收到行政处罚。"))
            self.assertEqual(x["score"], 0, title)
        self.assertIsNone(extract_event(item("2026-12-01", text=""))["score"])
        for clause, expected in (("每10股派发现金红利3.5元", 100), ("本期不派发现金红利", 0)):
            x = extract_event(item("2026-12-01", title="利润分配方案", text=clause))
            self.assertEqual(x["score"], expected)


class AlignmentTests(unittest.TestCase):
    def test_weekend_and_same_day_grouping(self):
        q = stock()
        docs = batch(item("2026-12-04"), item("2026-12-04"), item("2026-12-06","2","计提资产减值准备"),
                     item("2026-12-04","3",text=""), item("2026-12-04","4",code="600519"))
        r = engine.build_report(q, docs, q)
        self.assertEqual(r["summary"]["total"], 3)
        self.assertEqual(r["summary"]["readable"], 2)
        self.assertEqual(r["summary"]["valid"], 1)
        g = r["events"][0]
        self.assertEqual(g["date"], "2026-12-07")
        self.assertEqual((g["text"],g["market"],g["score"]), (0,100,50))
        self.assertEqual(g["window"]["start"], "2026-12-04")
        self.assertEqual(g["window"]["end"], "2026-12-09")
        self.assertAlmostEqual(g["window"]["pct"], 300/44)
        self.assertEqual(g["window"]["excess"], 0)

    def test_suspension_and_incomplete_day(self):
        q = stock()
        q["series"][-3]["volume"] = 0
        q["fetchedAt"] = "2026-12-18T14:59:00+08:00"
        r = engine.build_report(q, batch(item("2026-12-15"),item("2026-12-17","2")), None)
        self.assertEqual(r["asOf"],"2026-12-17")
        self.assertEqual(r["events"][0]["date"],"2026-12-17")
        self.assertIsNone(r["events"][0]["window"])
        self.assertEqual(len(r["pending"]), 1)
        self.assertTrue(r["warnings"])

    def test_missing_data_does_not_become_neutral(self):
        q = stock()
        for doc in (item("2026-12-18"),item("2026-10-20"),item("2026-11-03"),item("2026-12-01",text="")):
            r = engine.build_report(q,batch(doc),q)
            self.assertIsNone(r["summary"]["score"])
            self.assertEqual(r["summary"]["valid"], 0)

    def test_future_price_changes_and_missing_benchmark(self):
        q, ref, docs = stock(), stock(), batch(item("2026-12-04"))
        first = engine.build_report(q,docs,ref)["events"][0]
        q["series"] = features([dict(b,close=1) if b["date"] > "2026-12-07" else b for b in q["series"]])
        ref["series"] = [b for b in ref["series"] if b["date"] != "2026-12-09"]
        second = engine.build_report(q,docs,ref)["events"][0]
        self.assertEqual(first["score"],second["score"])
        self.assertNotEqual(first["window"]["pct"], second["window"]["pct"])
        self.assertIsNone(second["window"]["excess"])

    def test_failure_propagation_and_index_selection(self):
        q = stock()
        self.assertEqual(engine.analysis("x","2")[0],400)
        with patch.object(engine,"quote",side_effect=[(200,q),(502,{})]) as quotes, \
                patch.object(engine,"announcements",return_value=(200,batch(item("2026-12-04")))) as notices:
            status, r = engine.analysis("比亚迪","1")
            self.assertEqual(status,200)
            self.assertIsNone(r["benchmark"])
            self.assertEqual(quotes.call_args.args[0], "sz399001")
            notices.assert_called_once_with("002594", True)
        with patch.object(engine,"quote",return_value=(200,q)), \
                patch.object(engine,"announcements",return_value=(502,{"detail":"暂不可用"})):
            self.assertEqual(engine.analysis("002594")[0],502)
