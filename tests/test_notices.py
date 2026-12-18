"""Offline regression tests for announcement text extraction and cached results."""
from contextlib import closing
from importlib.util import find_spec
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from backend import notices, pdf_reader


# Glyph identifiers interpreted as Unicode by a reader without the Adobe-GB1 map.
BAD = "\u0722\u067a\u1ee9\u0f9b\u0ca6\u0823\u06f4\u1fcc"


def example_pdf():
    """One page of Identity-H text with Adobe-GB1 CIDs and no ToUnicode CMap."""
    from io import BytesIO
    from pypdf import PdfWriter
    from pypdf.generic import NameObject, DecodedStreamObject, read_object

    writer = PdfWriter()
    page = writer.add_blank_page(595, 842)
    page[NameObject("/Resources")] = read_object(BytesIO(b"""
        << /Font << /F1 << /Type /Font /Subtype /Type0 /BaseFont /AdobeHeitiStd-Regular
           /Encoding /Identity-H /DescendantFonts [
           << /Type /Font /Subtype /CIDFontType0 /BaseFont /AdobeHeitiStd-Regular
              /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 5 >> >>
           ] >> >> >>
    """.strip()), writer)
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 40 730 Td <0722067A1EE90F9B0CA6082306F41FCC> Tj ET")
    page.replace_contents(stream)
    buf = BytesIO()
    writer.write(buf)
    return buf.getvalue()


class PdfTextTests(unittest.TestCase):
    @unittest.skipUnless(find_spec("pypdf") and find_spec("pypdfium2"), "需要 PDF 阅读依赖")
    def test_identity_h_without_unicode_map(self):
        parsed = pdf_reader.extract(example_pdf())
        self.assertEqual(parsed["text"].strip(), "股份發行人及根據")
        self.assertEqual(parsed["read"], 1)

    def test_quality_is_checked_per_page(self):
        normal = "股份變動月報表\n上月底結存 3,683,400,000 RMB 1\nA 股 002594\n" * 30
        self.assertFalse(pdf_reader.garbled(normal + "\fFF301\n1 2 3 4 5 6"))
        self.assertTrue(pdf_reader.garbled(normal + "\fFF301\n" + BAD))
        self.assertTrue(pdf_reader.garbled("公司名稱 \ufffd\ufffd\ufffd"))
        self.assertTrue(pdf_reader.garbled("(cid:222)(cid:871)(cid:493)"))

    def test_page_and_table_boundaries(self):
        heading = "股份發行人及根據《上市規則》發行的證券變動月報表"
        label = "截至月份: 2026年11月30日"
        raw = f"{heading}\n{label}\n第 1 頁 共 2 頁 v 1.2.1\f{heading}\n上月底結存 3,683,400,000\fFF301"
        text, stats = notices.clean_text(raw)
        self.assertEqual(text, f"{heading}\n{label}\n{heading}\n上月底結存 3,683,400,000\nFF301")
        self.assertEqual(stats["lines_joined"], 0)
        self.assertEqual(stats["raw_chars"], len(raw))


class NoticeCacheTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        db_path = Path(tmp.name) / "notices.sqlite3"
        db_patch = patch.object(notices, "DB", db_path)
        db_patch.start()
        self.addCleanup(db_patch.stop)
        self.records = [
            dict(code="002594", art_code=art, name="比亚迪", title="公告" + art,
                 published="2026-12-02", category="公司公告",
                 url=f"https://static.cninfo.com.cn/finalpage/2026-12-02/{art}.PDF")
            for art in ("101", "102")
        ]
        # Reproduce a batch captured by the previous extractor.
        with closing(sqlite3.connect(db_path)) as db, \
                patch.object(notices, "_catalog", return_value=self.records), \
                patch.object(notices, "_download", side_effect=lambda r: self.detail(
                    r, BAD if r["art_code"] == "101" else "原有正常公告")):
            notices._init(db)
            notices._collect(db, "002594", "stock")

    @staticmethod
    def detail(record, text):
        return dict(record, raw=text, cleaned=text, digest=text, complete=1, pages=1,
                    source=notices.SOURCE, captured_at="2026-12-02", stats=json.dumps({}))

    def test_cached_repair_preserves_ids_and_survives_refresh(self):
        with patch.object(notices, "_catalog", return_value=self.records), \
                patch.object(notices, "_download", side_effect=lambda r: self.detail(r, "正常正文")) as download:
            for refresh in (False, True, False):
                status, result = notices.announcements("002594", refresh)
                self.assertEqual(status, 200)
                self.assertEqual(result["state"], "live" if refresh else "cached")
                self.assertEqual([(row["id"], row["cleaned"]) for row in result["items"]],
                                 [(1, "正常正文"), (2, "原有正常公告")])
                if refresh:
                    self.assertEqual(result["summary"]["inserted"], 0)
            download.assert_called_once()
            self.assertEqual(download.call_args.args[0]["art_code"], "101")

    def test_failed_repair_keeps_original_link_and_allows_retry(self):
        with patch.object(notices, "_download", return_value=None):
            status, result = notices.announcements("002594")
        self.assertEqual(status, 200)
        self.assertTrue(result["warning"])
        item = result["items"][0]
        self.assertTrue(item["text_unavailable"])
        self.assertEqual(item["url"], self.records[0]["url"])
        self.assertEqual((item["raw"], item["cleaned"]), ("", ""))
        with patch.object(notices, "_download", side_effect=lambda r: self.detail(r, "恢复成功")):
            _, result = notices.announcements("002594")
        self.assertEqual(result["items"][0]["cleaned"], "恢复成功")
        self.assertFalse(result["warning"])

    def test_unreadable_new_pdf_retains_link_without_indexing_empty_text(self):
        scan = dict(self.records[0], art_code="103", url=self.records[0]["url"].replace("101", "103"))
        with patch.object(notices, "_catalog", return_value=[scan, self.records[1]]), \
                patch.object(notices, "_download", return_value=None):
            for refresh in (True, False, True):
                status, data = notices.announcements("002594", refresh)
                self.assertEqual(status, 200)
                self.assertEqual(data["summary"]["skipped"], 1)
                self.assertEqual(data["summary"]["inserted"], 0)
                self.assertEqual([i["art_code"] for i in data["items"]], ["103", "102"])
                self.assertTrue(data["items"][0]["text_unavailable"])
                self.assertEqual(data["items"][0]["url"], scan["url"])
        with closing(sqlite3.connect(notices.DB)) as db:
            self.assertIsNone(notices._find(db, scan))
        with patch.object(notices, "_catalog", return_value=[scan, self.records[1]]), \
                patch.object(notices, "_download", return_value=self.detail(scan, "成功获取正文")):
            _, data = notices.announcements("002594", True)
            self.assertEqual(data["summary"]["inserted"], 1)
            self.assertEqual(data["summary"]["shown"], 2)
            self.assertFalse(data["warning"])
            self.assertEqual(data["items"][0]["cleaned"], "成功获取正文")


if __name__ == "__main__":
    unittest.main()
