"""巨潮资讯 A 股公告检索、PDF 原文留存、清洗与按批次查询。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta, timezone
import hashlib
import html
from http.client import HTTPException
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import threading
import time
import unicodedata
from urllib.parse import urlencode
from urllib.request import Request, urlopen

if __package__:
    from .pdf_reader import garbled
else:
    from pdf_reader import garbled


SITE = "https://www.cninfo.com.cn"
LIST_API = SITE + "/new/hisAnnouncement/query"
STOCKS_API = SITE + "/new/data/szse_stock.json"
SOURCE = "巨潮资讯网 · 上市公司公告"
PDF_READER = Path(__file__).with_name("pdf_reader.py")
MAX_PDF_BYTES = 12 * 1024 * 1024
DB = Path(os.getenv("QUANTPULSE_DB", Path(__file__).resolve().parents[1] / "data" / "cninfo.sqlite3"))
CHINA = timezone(timedelta(hours=8))
LIMIT, CACHE_SECONDS = 8, 600
_workers = ThreadPoolExecutor(max_workers=4, thread_name_prefix="notice")
_locks = [threading.Lock() for _ in range(16)]
_catalog_lock = threading.Lock()
_directory = {}
_directory_updated = 0
_width = {i: i - 0xFEE0 for low, high in (("０", "９"), ("Ａ", "Ｚ"), ("ａ", "ｚ"))
          for i in range(ord(low), ord(high) + 1)}
_heading = re.compile(r"^(?:[一二三四五六七八九十百]+、|[（(][一二三四五六七八九十百\d]+[）)]|\d+[、.．](?!\d)|[●◆■○•]|第.{1,5}[章节条])")


class SourceError(Exception):
    """网络错误或者上游响应不符合约定。"""


def clean_text(raw):
    """保留数值、标点和段落，保守地合并疑似 PDF 版面导致的中文硬换行。"""
    text = re.sub(r"<br\s*/?>|</(?:p|div|tr)>", "\n", raw, flags=re.I)
    text = html.unescape(re.sub(r"</?[a-zA-Z][^<>\n]{0,500}>", "", text))
    # Keep form feeds until after the page-level cleanup.
    text = re.sub(r"[\x00-\x08\x0b\x0e-\x1f\x7f\u200b-\u200f\ufeff]", "", text)
    width = sum(ord(ch) in _width for ch in text)
    # PDF 中的 Wingdings 项目符号常被编码成私用区的 U+F06C。
    text = text.translate(_width).replace("\uf06c", "•")
    result = []
    empty = joins = spaces = 0
    for idx, page in enumerate(text.split("\f"), start=1):
        prev = ""
        gap = 0
        block = page.splitlines()
        nonempty = [i for i, line in enumerate(block) if line.strip()]
        if nonempty:
            for i in {nonempty[0], nonempty[-1]}:
                if re.fullmatch(rf"[-—\s]*{idx}[-—\s]*", block[i]):
                    block[i] = ""
            for i in nonempty[:2] + nonempty[-2:]:
                if re.fullmatch(rf"第\s*{idx}\s*[页頁]\s*共\s*\d+\s*[页頁](?:\s*v\s*[\d.]+)?",
                                block[i].strip(), re.I):
                    block[i] = ""
        for line in block:
            compact = " ".join(line.split())
            spaces += len(line) - len(compact)
            if not compact:
                empty += 1
                gap += 1
                continue
            # 版式提取常在相邻两行之间留一空行。避免跨页、表格和标题拼接。
            if (gap <= 1 and len(prev) >= 24 and re.search(r"[\u3400-\u9fff，、（]$", prev)
                    and re.match(r"^[\u3400-\u9fff，。；）]", compact)
                    and not _heading.match(compact) and not prev.endswith(("公司", "公告"))
                    and not re.match(r"^[\u3400-\u9fff]{1,12}\s*[:：]", compact)
                    and not re.search(r"\d,\d{3}", compact)
                    and compact.count(" ") < 5 and prev.count(" ") < 5):
                result[-1] += compact
                joins += 1
            else:
                result.append(compact)
            prev = compact
            gap = 0
    cleaned = "\n".join(result)
    return cleaned, {"raw_chars": len(raw), "clean_chars": len(cleaned),
                     "blank_lines": empty, "spaces_removed": spaces,
                     "lines_joined": joins, "width_normalized": width}


def _request(url, form=None, pdf=False):
    req = Request(url, data=urlencode(form).encode() if form else None, headers={
        "User-Agent": "Mozilla/5.0 (compatible; QuantPulse/2.0)",
        "Referer": SITE + "/new/commonUrl/pageOfSearch?url=disclosure/list/search",
        "Accept": "application/pdf" if pdf else "application/json",
    })
    for attempt in range(2):
        try:
            with urlopen(req, timeout=6) as r:
                if pdf:
                    document = r.read(MAX_PDF_BYTES + 1)
                    if len(document) > MAX_PDF_BYTES or not document.startswith(b"%PDF-"):
                        raise SourceError("无法读取 PDF")
                    return document
                data = json.loads(r.read(4_000_000))
            if not isinstance(data, dict):
                raise SourceError("上游数据格式异常")
            return data
        except (OSError, HTTPException, ValueError, SourceError) as exc:
            if attempt:
                raise SourceError("获取公告失败") from exc
            time.sleep(0.35)


def _stocks():
    """用证券主数据区分股票简称和标题关键词，缓存一天。"""
    global _directory, _directory_updated
    with _catalog_lock:
        if time.monotonic() - _directory_updated > 86400 or not _directory:
            try:
                rows = _request(STOCKS_API)["stockList"]
                stocks = {r["code"]: r for r in rows if _a_share(r["code"]) and r.get("orgId")}
                if not stocks:
                    raise SourceError("证券目录为空")
                _directory = stocks
                _directory_updated = time.monotonic()
            except (SourceError, KeyError, TypeError):
                if not _directory:
                    raise SourceError("证券目录暂时不可用")
        return _directory


def _parse_query(query):
    q = " ".join(unicodedata.normalize("NFKC", query).split())
    if not 1 <= len(q) <= 40 or not re.search(r"[\w\u3400-\u9fff]", q):
        raise ValueError("请输入 6 位 A 股代码、股票简称或 1 至 40 字的标题关键词。")
    stock = re.fullmatch(r"(?:(SH|SZ|BJ)\.?)?([0-9]{6})(?:\.(SH|SZ|BJ))?", q.upper())
    if stock:
        prefix, code, suffix = stock.groups()
        if any(part and part != _exchange(code) for part in (prefix, suffix)) or not _a_share(code):
            raise ValueError("请确认 A 股代码和交易所是否匹配，例如 600519.SH。")
        return code, "stock"
    if q.isdecimal() or re.fullmatch(r"(?:SH|SZ|BJ)?\d+(?:\.[A-Z]+)?", q.upper()):
        raise ValueError("股票代码需为 6 位，例如 600519 或 000001.SZ。")
    return q, "title"


def _a_share(code):
    return bool(re.fullmatch(r"(?:[03468]\d{5}|92\d{4})", code))


def _exchange(code):
    return "SH" if code.startswith("6") else ("SZ" if code[0] in "03" else "BJ")


def _category(title):
    # 巨潮返回的类别编号因交易所而异，这里仅按标题生成展示标签。
    for word, label in (
        ("权益分派", "权益分派"), ("利润分配", "利润分配"), ("回购", "回购相关"), ("业绩预告", "业绩预告"),
        ("业绩说明", "业绩说明会"), ("第三季度", "三季度报告"), ("第一季度", "一季度报告"),
        ("半年度报告", "半年报"), ("年度报告", "年报"), ("股东会", "股东会"),
        ("董事会", "董事会"), ("担保", "对外担保"), ("法律意见", "法律意见"),
        ("关联交易", "关联交易"), ("增持", "增持"), ("减持", "减持"),
    ):
        if word in title:
            return label
    return "公司公告"


def _catalog(q, mode):
    directory = _stocks()
    stock = directory.get(q) if mode == "stock" else next(
        (r for r in directory.values() if r["zwjc"].casefold() == q.casefold()), None)
    if mode == "stock" and not stock:
        return []
    form = dict(pageNum=1, pageSize=LIMIT if stock else 24, column="szse", tabName="fulltext",
                plate="", stock=stock["code"] + "," + stock["orgId"] if stock else "",
                searchkey="" if stock else q, secid="", category="", trade="", seDate="",
                sortName="", sortType="", isHLtitle="true")
    data = _request(LIST_API, form)
    if data.get("totalAnnouncement") == 0:
        return []
    if not isinstance(data.get("announcements"), list):
        raise SourceError("缺少公告目录")
    records = []
    for item in data["announcements"]:
        code = str(item.get("secCode", ""))
        if code not in directory or (stock and stock["code"] != code):
            continue
        path = item.get("adjunctUrl") or ""
        match = re.fullmatch(r"finalpage/(\d{4}-\d{2}-\d{2})/(\d+)\.pdf", path, re.I)
        if not match or match[2] != str(item.get("announcementId")):
            continue
        title = html.unescape(re.sub(r"<[^>]*>", "", item.get("announcementTitle") or "")).strip()
        if not title:
            continue
        records.append(dict(art_code=match[2], code=code, name=directory[code]["zwjc"],
                            title=title, published=match[1], category=_category(title),
                            url="https://static.cninfo.com.cn/" + path))
        if len(records) == LIMIT:
            break
    if stock and data["announcements"] and not records:
        raise SourceError("未能解析公告目录")
    return records


def _download(record):
    try:
        if not re.fullmatch(r"https://static\.cninfo\.com\.cn/finalpage/\d{4}-\d{2}-\d{2}/\d+\.pdf",
                            record["url"], re.I):
            raise SourceError("公告链接无效")
        document = _request(record["url"], pdf=True)
        # 在独立进程中解析，限制大文件的耗时，保留未经清洗的版式文本。
        parsed = subprocess.run([sys.executable, str(PDF_READER)], input=document,
                                capture_output=True, timeout=12, check=True)
        result = json.loads(parsed.stdout)
        raw = result["text"]
        cleaned, stats = clean_text(raw)
        if len(cleaned) < 20 or garbled(raw) or garbled(cleaned):
            return None
        stats["total_pages"] = result["pages"]
        stats["pages_read"] = result["read"]
        stats["pdfium_pages"] = result["pdfium_pages"]
        digest = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()
        return dict(record, raw=raw, cleaned=cleaned, pages=result["pages"], digest=digest,
                    complete=int(result["read"] == result["pages"]), source=SOURCE,
                    stats=json.dumps(stats), captured_at=datetime.now(CHINA).isoformat(timespec="seconds"))
    except (SourceError, OSError, TypeError, ValueError, subprocess.SubprocessError) as exc:
        logging.warning("未能获取正文 %s (%s)", record["art_code"], type(exc).__name__)
        return None


def _init(db):
    db.row_factory = sqlite3.Row
    db.executescript("""
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS notices (
            id INTEGER PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL,
            art_code TEXT NOT NULL, title TEXT NOT NULL, published TEXT NOT NULL,
            category TEXT NOT NULL, url TEXT NOT NULL, pages INTEGER NOT NULL,
            raw TEXT NOT NULL, cleaned TEXT NOT NULL, stats TEXT NOT NULL,
            digest TEXT NOT NULL, captured_at TEXT NOT NULL, source TEXT NOT NULL,
            complete INTEGER NOT NULL, UNIQUE(code, art_code)
        );
        -- 长公告若只采集前几页，不能仅凭相同的封面认定全文相同。
        CREATE UNIQUE INDEX IF NOT EXISTS full_body ON notices(code, digest) WHERE complete=1;
        CREATE TABLE IF NOT EXISTS notice_keys (
            code TEXT, art_code TEXT, notice_id INTEGER NOT NULL REFERENCES notices(id),
            PRIMARY KEY(code, art_code)
        );
        CREATE TABLE IF NOT EXISTS batches (
            query TEXT PRIMARY KEY, updated REAL NOT NULL, ids TEXT NOT NULL,
            fetched INTEGER NOT NULL, inserted INTEGER NOT NULL, skipped INTEGER NOT NULL
        );
        -- Keep links to image-only PDFs out of the corpus and its deduplication index.
        CREATE TABLE IF NOT EXISTS batch_originals (
            query TEXT PRIMARY KEY REFERENCES batches(query) ON DELETE CASCADE,
            links TEXT NOT NULL
        );
    """)


def _find(db, record):
    row = db.execute("SELECT notice_id FROM notice_keys WHERE code=:code AND art_code=:art_code",
                     record).fetchone()
    return row[0] if row else None


def _collect(db, q, mode):
    records = _catalog(q, mode)
    pending = {}
    for record in records:
        key = record["code"], record["art_code"]
        if key not in pending and not _find(db, record):
            pending[key] = _workers.submit(_download, record)
    # 等网络请求结束后才占用数据库写锁。
    downloads = {key: future.result() for key, future in pending.items()}
    ids = []
    originals = []
    inserted = 0
    with db:
        db.execute("BEGIN IMMEDIATE")
        for record in records:
            code, art = record["code"], record["art_code"]
            row_id = _find(db, record)
            if not row_id:
                detail = downloads.get((code, art))
                if not detail:
                    originals.append((len(ids) + len(originals), record))
                    continue
                cursor = db.execute("""
                    INSERT INTO notices(code,name,art_code,title,published,category,url,pages,
                                        raw,cleaned,stats,digest,captured_at,complete,source)
                    VALUES (:code,:name,:art_code,:title,:published,:category,:url,:pages,
                            :raw,:cleaned,:stats,:digest,:captured_at,:complete,:source)
                    ON CONFLICT DO NOTHING
                """, detail)
                if cursor.rowcount:
                    inserted += 1
                    row_id = cursor.lastrowid
                else:
                    row_id = db.execute(
                        "SELECT id FROM notices WHERE code=? AND digest=? AND complete=1",
                        (code, detail["digest"])).fetchone()[0]
                db.execute("INSERT INTO notice_keys VALUES (?,?,?)", (code, art, row_id))
            if row_id not in ids:
                ids.append(row_id)
        if records and not ids and db.execute(
                "SELECT 1 FROM batches WHERE query=? AND ids!='[]'", (q,)).fetchone():
            raise SourceError("本批无可用正文，保留此前已提取的缓存")
        # Replacing the batch also removes its previous links via ON DELETE CASCADE.
        db.execute("INSERT OR REPLACE INTO batches VALUES (?,?,?,?,?,?)",
                   (q, time.time(), json.dumps(ids), len(records), inserted, len(originals)))
        if originals:
            db.execute("INSERT INTO batch_originals VALUES (?,?)", (q, json.dumps(originals)))


def _unreadable(item):
    return garbled(item["raw"]) or garbled(item["cleaned"])


def _batch_rows(db, batch):
    """Repair legacy bad extractions even on a cache hit, retaining all batch references."""
    def read(row_id):
        return dict(db.execute("SELECT * FROM notices WHERE id=?", (row_id,)).fetchone())

    rows = [read(row_id) for row_id in json.loads(batch["ids"])]
    pending = [(item, _workers.submit(_download, item)) for item in rows if _unreadable(item)]
    for old, future in pending:
        replacement = future.result()
        if replacement and not _unreadable(replacement):
            # Do not overwrite a newer repair or violate full-text deduplication.
            with db:
                db.execute("""
                    UPDATE OR IGNORE notices SET raw=:raw, cleaned=:cleaned, stats=:stats,
                        pages=:pages, complete=:complete, digest=:digest, captured_at=:captured_at
                    WHERE id=:id AND digest=:old_digest
                """, dict(replacement, id=old["id"], old_digest=old["digest"]))
            old.update(read(old["id"]))
        if _unreadable(old):
            # Keep the original link available without serving corrupt text or a false success.
            old.update(raw="", cleaned="", stats="{}", text_unavailable=True)
    return rows


def _result(db, q, mode, batch, state):
    rows = _batch_rows(db, batch)
    originals = db.execute("SELECT links FROM batch_originals WHERE query=?", (q,)).fetchone()
    if originals:
        for index, record in json.loads(originals["links"]):
            rows.insert(index, dict(record, raw="", cleaned="", stats="{}", text_unavailable=True))
    for item in rows:
        item["stats"] = json.loads(item["stats"])
        item["symbol"] = item["code"] + "." + _exchange(item["code"])
    warnings = []
    if state == "stale":
        warnings.append("暂时无法获取最新公告，正在展示上次成功采集的记录。")
    if batch["skipped"] and not originals:
        warnings.append(f"有 {batch['skipped']} 条公告未能可靠提取正文，已跳过，可稍后重新采集。")
    missing = sum(bool(item.get("text_unavailable")) for item in rows)
    if missing:
        warnings.append(f"{missing} 份公告暂时无法提取正文，已保留原公告链接。")
    if rows and rows[0]["name"].casefold() == q.casefold():
        mode = "stock"
    return {
        "query": q, "mode": mode, "source": SOURCE, "state": state,
        "collected_at": datetime.fromtimestamp(batch["updated"], CHINA).isoformat(timespec="seconds"),
        "summary": {"fetched": batch["fetched"], "inserted": batch["inserted"],
                    "duplicates": batch["fetched"] - batch["inserted"] - batch["skipped"],
                    "skipped": batch["skipped"], "shown": len(rows)},
        "warning": " ".join(warnings), "items": rows,
    }


def announcements(query, refresh=False):
    """两个 HTTP 入口共用此函数。缓存命中时统计仍表示上次实际采集的批次。"""
    try:
        q, mode = _parse_query(query)
    except ValueError as exc:
        return 400, {"detail": str(exc)}
    try:
        DB.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        # 同一查询的首次请求只采集一次，跨关键词的重复项由数据库约束拦截。
        with _locks[hash(q) % len(_locks)], closing(sqlite3.connect(DB, timeout=10)) as db:
            _init(db)
            sql = "SELECT * FROM batches WHERE query=?"
            batch = db.execute(sql, (q,)).fetchone()
            state = "cached"
            if refresh or not batch or time.time() - batch["updated"] >= CACHE_SECONDS:
                try:
                    _collect(db, q, mode)
                    batch = db.execute(sql, (q,)).fetchone()
                    state = "live"
                except (SourceError, KeyError, AttributeError, TypeError, ValueError):
                    logging.exception("公告采集失败")
                    if not batch or (batch["ids"] == "[]" and not batch["skipped"]):
                        return 502, {"detail": "暂时无法取得公告正文，且没有可用的历史记录，请稍后重试。"}
                    state = "stale"
            return 200, _result(db, q, mode, batch, state)
    except (sqlite3.Error, OSError):
        logging.exception("SQLite 读写失败")
        return 500, {"detail": "暂时无法读写公告数据库，请检查服务端存储。"}
