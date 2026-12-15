"""真实 A 股日线和指数服务，独立于演示行情。"""
from contextlib import closing
from datetime import date, datetime
from http.client import HTTPException
import json
import logging
import math
from pathlib import Path
import re
import sqlite3
import threading
import time
import unicodedata
from urllib.parse import urlencode
from urllib.request import Request, urlopen

if __package__:
    from .indicators import features
    from .notices import CHINA, SourceError, _exchange, _parse_query, _stocks
else:
    from indicators import features
    from notices import CHINA, SourceError, _exchange, _parse_query, _stocks


SINA = "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData"
TENCENT = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
DB = Path(__file__).resolve().parents[1] / "data" / "quotes.sqlite3"
TTL = 300
BENCHMARKS = {"sh000001": "上证指数", "sz399001": "深证成指", "sz399006": "创业板指"}
# 名称仅作目录临时离线时的检索提示，价格始终来自行情源或上次真实采集。
FAVORITES = {"600519": "贵州茅台", "300750": "宁德时代", "002594": "比亚迪",
             "601318": "中国平安", "000001": "平安银行", "600036": "招商银行",
             "601899": "紫金矿业", "600900": "长江电力", "688981": "中芯国际"}
MARKETS = {"sh": "上交所", "sz": "深交所", "bj": "北交所"}
_locks = [threading.Lock() for _ in range(32)]
_slots = threading.BoundedSemaphore(4)


def _directory():
    try:
        return _stocks()
    except (SourceError, ValueError, AttributeError):
        return {}


def _normalize(value):
    return "".join(unicodedata.normalize("NFKC", value).lower().split())


def suggestions(query):
    pattern = _normalize(query)[:32]
    directory = _directory() if pattern else {}
    universe = directory or {k: {"zwjc": v} for k, v in FAVORITES.items()}
    matched = []
    for code, record in universe.items():
        name = record["zwjc"]
        fields = [code, _normalize(name), _normalize(record.get("pinyin") or ""),
                  _exchange(code).lower() + code, code + "." + _exchange(code).lower()]
        ranks = [0 if pattern == s else 1 if s.startswith(pattern) else 2 for s in fields if pattern in s]
        if ranks:
            matched.append((min(ranks), {"code": code, "name": name, "symbol": code + "." + _exchange(code)}))
    matched.sort(key=lambda item: item[0])
    return {"items": [entry for _, entry in matched[:8]]}


def _resolve(symbol, kind):
    if kind == "index":
        key = symbol.lower()
        if key not in BENCHMARKS:
            raise ValueError("不支持该指数。")
        return key, BENCHMARKS[key]
    if kind != "stock":
        raise ValueError("不支持该标的类型。")
    term, mode = _parse_query(symbol)
    if mode == "stock" and term in FAVORITES:
        return _exchange(term).lower() + term, FAVORITES[term]
    catalog = _directory()
    if mode == "stock":
        code = term
        if catalog and code not in catalog:
            raise ValueError("未找到该 A 股代码，请检查后重试。")
        name = catalog.get(code, {}).get("zwjc", code)
    else:
        names = {k: v["zwjc"] for k, v in catalog.items()} if catalog else FAVORITES
        code = next((k for k, name in names.items() if _normalize(name) == _normalize(term)), "")
        if not code:
            raise ValueError("未匹配到股票，请输入 6 位 A 股代码或从搜索建议中选择。")
        name = names[code]
    return _exchange(code).lower() + code, name


def _json(url, params):
    req = Request(url + "?" + urlencode(params, safe=","), headers={
        "User-Agent": "Mozilla/5.0 (compatible; QuantPulse/3.0)", "Accept": "application/json"})
    with urlopen(req, timeout=6) as response:
        return json.loads(response.read(2_000_000))


def _sina(key):
    rows = _json(SINA, dict(symbol=key, scale=240, ma="no", datalen=500))
    if not isinstance(rows, list):
        raise SourceError("新浪日线暂不可用")
    return [(r["day"], r["open"], r["close"], r["high"], r["low"], r["volume"]) for r in rows]


def _tencent(key):
    data = _json(TENCENT, {"param": f"{key},day,,,500,"})["data"][key]
    # 腾讯日 K 数组顺序为日期、开、收、高、低、手数。股数为按手折算的近似值。
    return [(*r[:5], round(float(r[5]) * 100)) for r in data["day"]]


def _validate(rows):
    today = datetime.now(CHINA).date()
    valid = {}
    for timestamp, o, c, h, l, v in rows:
        day = date.fromisoformat(timestamp)
        o, c, h, l, v = map(float, (o, c, h, l, v))
        if not all(math.isfinite(n) for n in (o, c, h, l, v)):
            continue
        if day > today or v < 0 or l <= 0 or l > min(o, c) or h < max(o, c):
            continue
        valid[day] = dict(date=day.isoformat(), open=o, close=c, high=h, low=l, volume=round(v))
    if not valid:
        raise SourceError("行情源缺少有效日线")
    return [valid[d] for d in sorted(valid)]


def _load(key, name, force):
    DB.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with _locks[hash(key) % len(_locks)], closing(sqlite3.connect(DB, timeout=10)) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS daily (
            symbol TEXT PRIMARY KEY, name TEXT, provider TEXT, fetched_at REAL, bars TEXT NOT NULL)""")
        cached = db.execute("SELECT name, provider, fetched_at, bars FROM daily WHERE symbol=?", (key,)).fetchone()
        previous = json.loads(cached[3]) if cached else []
        if cached and not force and time.time() - cached[2] < TTL:
            return cached[0], cached[1], cached[2], previous, "cached"
        with _slots:
            for provider, reader in (("新浪财经", _sina), ("腾讯证券", _tencent)):
                try:
                    bars = _validate(reader(key))
                    if previous and bars[-1]["date"] < previous[-1]["date"]:
                        raise SourceError("行情源返回了更旧的交易日期")
                except (ValueError, OSError, HTTPException, KeyError, TypeError, IndexError,
                        OverflowError, SourceError) as exc:
                    logging.warning("日线读取失败 %s %s %s", key, provider, type(exc).__name__)
                    continue
                stamp = time.time()
                with db:
                    db.execute("INSERT OR REPLACE INTO daily VALUES (?,?,?,?,?)",
                               (key, name, provider, stamp, json.dumps(bars, separators=(",", ":"))))
                return name, provider, stamp, bars, "live"
        if cached:
            return cached[0], cached[1], cached[2], previous, "stale"
        raise SourceError("两个行情源都未能返回可用日线，请稍后重试。")


def quote(symbol, days="250", kind="stock", refresh="0", compact="0"):
    try:
        if not re.fullmatch(r"\d{1,3}", days) or not 1 <= int(days) <= 500:
            raise ValueError("日线条数需在 1 至 500 之间。")
        key, name = _resolve(symbol.strip(), kind)
        name, provider, stamp, bars, state = _load(key, name, refresh == "1")
    except ValueError as exc:
        return 400, {"detail": str(exc)}
    except SourceError as exc:
        return 502, {"detail": str(exc)}
    except (sqlite3.Error, OSError):
        logging.exception("行情存储不可用")
        return 500, {"detail": "无法读写行情缓存，请稍后重试。"}
    series = features(bars)[-int(days):]
    payload = {
        "code": key[2:], "symbol": key[2:] + "." + key[:2].upper(), "name": name,
        "exchange": MARKETS[key[:2]], "kind": kind, "source": provider, "state": state,
        "adjustment": "不复权", "volumeUnit": "股", "volumeEstimated": provider == "腾讯证券",
        "fetchedAt": datetime.fromtimestamp(stamp, CHINA).isoformat(timespec="seconds"),
        "last": series[-1], "count": len(series),
        "series": [[r["date"], r["close"]] for r in series] if compact == "1" else series,
    }
    return 200, payload
