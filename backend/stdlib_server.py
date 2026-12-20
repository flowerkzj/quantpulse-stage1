#!/usr/bin/env python3
"""
QuantPulse Python 3 Full-Stack Runner (Linux / Windows, requires pypdf)
当课程服务器环境未安装 FastAPI / Uvicorn 时自动启用，接口契约与 backend/main.py 完全一致。
用法: python3 backend/stdlib_server.py --host 127.0.0.1 --port 13019
"""

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import random
import re
from urllib.parse import parse_qs, urlparse

if __package__:
    from .analysis import analysis
    from .notices import announcements
    from .quotes import quote, suggestions
else:
    from analysis import analysis
    from notices import announcements
    from quotes import quote, suggestions

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

CATALOG = [
    {"symbol": "AAPL", "name": "Apple Inc.", "cnName": "苹果", "market": "NASDAQ", "currency": "USD", "sector": "消费电子与AI生态", "basePrice": 228.5, "drift": 0.0012, "vol": 0.017},
    {"symbol": "NVDA", "name": "NVIDIA Corp.", "cnName": "英伟达", "market": "NASDAQ", "currency": "USD", "sector": "AI 算力芯片", "basePrice": 136.4, "drift": 0.0022, "vol": 0.029},
    {"symbol": "TSLA", "name": "Tesla Inc.", "cnName": "特斯拉", "market": "NASDAQ", "currency": "USD", "sector": "新能源汽车与自动驾驶", "basePrice": 254.2, "drift": 0.0010, "vol": 0.034},
    {"symbol": "MSFT", "name": "Microsoft Corp.", "cnName": "微软", "market": "NASDAQ", "currency": "USD", "sector": "云计算与企业软件", "basePrice": 426.8, "drift": 0.0011, "vol": 0.015},
    {"symbol": "600519.SH", "name": "Kweichow Moutai", "cnName": "贵州茅台", "market": "SSE", "currency": "CNY", "sector": "高端白酒消费", "basePrice": 1568.0, "drift": 0.0007, "vol": 0.016},
    {"symbol": "300750.SZ", "name": "CATL", "cnName": "宁德时代", "market": "SZSE", "currency": "CNY", "sector": "动力电池与储能", "basePrice": 262.5, "drift": 0.0014, "vol": 0.025},
    {"symbol": "000001.SZ", "name": "Ping An Bank", "cnName": "平安银行", "market": "SZSE", "currency": "CNY", "sector": "商业银行", "basePrice": 11.42, "drift": 0.0005, "vol": 0.014},
    {"symbol": "601318.SH", "name": "Ping An Insurance", "cnName": "中国平安", "market": "SSE", "currency": "CNY", "sector": "综合金融保险", "basePrice": 54.8, "drift": 0.0009, "vol": 0.018},
]

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
}


def build_stock_payload(raw_symbol: str, raw_days: str):
    sym = (raw_symbol or "").strip().upper()
    if not sym or not re.match(r"^[A-Z0-9._-]{1,14}$", sym):
        return 400, {
            "error": "INVALID_SYMBOL",
            "message": "股票代码格式无效，请输入如 AAPL、NVDA、600519.SH 等合法代码。",
        }

    try:
        days = max(15, min(120, int(raw_days)))
    except (TypeError, ValueError):
        days = 30

    seed = int(hashlib.md5(sym.encode("utf-8")).hexdigest()[:8], 16)
    rng = random.Random(seed)
    preset = next((x for x in CATALOG if x["symbol"] == sym), None)
    is_cn = bool(re.search(r"\.(SH|SZ|BJ)$", sym) or re.match(r"^\d{6}$", sym))

    meta = preset or {
        "symbol": sym,
        "name": f"{sym} Holdings",
        "cnName": f"标的 {sym}" if is_cn else sym,
        "market": "A-Share" if is_cn else "US Equity",
        "currency": "CNY" if is_cn else "USD",
        "sector": "综合权益标的" if is_cn else "全球科技与成长股",
        "basePrice": round(25 + rng.random() * 260, 2),
        "drift": (rng.random() - 0.42) * 0.003,
        "vol": 0.015 + rng.random() * 0.02,
    }

    total_gen = days + 25
    dates = []
    cur = datetime.now(timezone.utc).date()
    while len(dates) < total_gen:
        if cur.weekday() < 5:
            dates.append(cur.isoformat())
        cur -= timedelta(days=1)
    dates.reverse()

    price = meta["basePrice"] * (0.90 + rng.random() * 0.14)
    base_vol = int(1_800_000 + rng.random() * 14_000_000)
    raw = []
    for dt in dates:
        u1 = max(1e-9, rng.random())
        u2 = rng.random()
        z = math.sqrt(-2.0 * math.log(u1)) * math.cos(2.0 * math.pi * u2)
        ret = meta["drift"] + meta["vol"] * z
        op = price * (1.0 + (rng.random() - 0.5) * meta["vol"] * 0.35)
        cl = max(1.0, op * math.exp(ret))
        sp = abs(cl - op) + op * meta["vol"] * (0.25 + rng.random() * 0.65)
        hi = max(op, cl) + sp * (0.25 + rng.random() * 0.45)
        lo = max(0.5, min(op, cl) - sp * (0.25 + rng.random() * 0.45))
        vol = int(base_vol * (0.62 + rng.random() * 0.85 + abs(ret) * 14))
        raw.append({
            "date": dt,
            "open": round(op, 2),
            "high": round(hi, 2),
            "low": round(lo, 2),
            "close": round(cl, 2),
            "volume": vol,
            "ma5": None,
            "ma20": None,
        })
        price = cl

    for i in range(total_gen):
        if i >= 4:
            raw[i]["ma5"] = round(sum(raw[k]["close"] for k in range(i - 4, i + 1)) / 5.0, 2)
        if i >= 19:
            raw[i]["ma20"] = round(sum(raw[k]["close"] for k in range(i - 19, i + 1)) / 20.0, 2)

    series = raw[-days:]
    latest, prev = series[-1], series[-2]
    change = round(latest["close"] - prev["close"], 2)
    change_pct = round((change / prev["close"]) * 100.0, 2)

    gains, losses = 0.0, 0.0
    for i in range(total_gen - 14, total_gen):
        diff = raw[i]["close"] - raw[i - 1]["close"]
        if diff >= 0:
            gains += diff
        else:
            losses -= diff
    rsi14 = round(100.0 - 100.0 / (1.0 + gains / (losses or 1e-9)), 1)

    log_rets = [math.log(series[i]["close"] / series[i - 1]["close"]) for i in range(1, len(series))]
    mean_r = sum(log_rets) / len(log_rets)
    var_r = sum((r - mean_r) ** 2 for r in log_rets) / len(log_rets)
    ann_vol = round(math.sqrt(var_r * 252.0) * 100.0, 1)

    today = datetime.now(timezone.utc).date()
    news = [
        {
            "date": (today - timedelta(days=1)).isoformat(),
            "source": "QuantNews Wire",
            "title": f"{meta['cnName']}（{sym}）最新阶段业绩表现与机构一致预期跟踪",
            "sentiment": round(0.55 + rng.random() * 0.28 if change_pct >= 0 else -(0.35 + rng.random() * 0.30), 2),
        },
        {
            "date": (today - timedelta(days=3)).isoformat(),
            "source": "FinNLP Research",
            "title": f"研报：{meta['sector']}板块景气度演进，{meta['cnName']}基本面指标更新",
            "sentiment": round(0.22 + rng.random() * 0.40, 2),
        },
        {
            "date": (today - timedelta(days=5)).isoformat(),
            "source": "Market Pulse",
            "title": f"宏观与成交结构观察：{meta['cnName']}量价波动率处于历史合理区间",
            "sentiment": round((rng.random() - 0.42) * 0.65, 2),
        },
    ]
    sent_score = round(sum(n["sentiment"] for n in news) / len(news), 2)
    sent_lbl = "偏乐观" if sent_score > 0.2 else ("偏谨慎" if sent_score < -0.2 else "中性观望")

    return 200, {
        "meta": {
            "symbol": meta["symbol"],
            "name": meta["name"],
            "cnName": meta["cnName"],
            "market": meta["market"],
            "currency": meta["currency"],
            "sector": meta["sector"],
            "dataSource": "BUPT Server Python REST Engine (Stage 1)",
        },
        "summary": {
            "latestClose": latest["close"],
            "latestOpen": latest["open"],
            "latestHigh": latest["high"],
            "latestLow": latest["low"],
            "latestVolume": latest["volume"],
            "latestDate": latest["date"],
            "change": change,
            "changePct": change_pct,
            "periodHigh": round(max(d["high"] for d in series), 2),
            "periodLow": round(min(d["low"] for d in series), 2),
            "ma5": latest["ma5"],
            "ma20": latest["ma20"],
            "rsi14": rsi14,
            "annualizedVol": ann_vol,
            "trendSignal": "多头排列 (MA5 ≥ MA20)" if latest["ma5"] >= latest["ma20"] else "空头承压 (MA5 < MA20)",
            "sentimentScore": sent_score,
            "sentimentLabel": sent_lbl,
        },
        "days": days,
        "series": series,
        "news": news,
        "serverTimestamp": datetime.now(timezone.utc).isoformat(),
    }


class QuantPulseHandler(BaseHTTPRequestHandler):
    def _send_cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")

    def _send_json(self, code: int, obj: dict):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self._send_cors()
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(200)
        self._send_cors()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/api/health":
            return self._send_json(200, {
                "status": "ok",
                "service": "QuantPulse Financial Time-Series API",
                "runtime": "Python 3 REST Server",
                "version": "4.0.0",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            })

        if path == "/api/analysis":
            return self._send_json(*analysis(qs.get("symbol", [""])[0], qs.get("refresh", ["0"])[0]))

        if path == "/api/announcements":
            code, payload = announcements(qs.get("q", [""])[0], qs.get("refresh", ["0"])[0] == "1")
            return self._send_json(code, payload)

        if path in ("/api/stock", "/api/market"):
            args = {k: qs[k][0] for k in ("days", "kind", "refresh", "compact") if k in qs}
            return self._send_json(*quote(qs.get("symbol", [""])[0], **args))

        if path == "/api/stocks":
            return self._send_json(200, suggestions(qs.get("q", [""])[0]))

        if path == "/api/demo/stocks":
            return self._send_json(200, {
                "count": len(CATALOG),
                "stocks": [
                    {k: item[k] for k in ("symbol", "name", "cnName", "market", "currency", "sector")}
                    for item in CATALOG
                ],
            })

        if path == "/api/demo/stock":
            sym = qs.get("symbol", ["AAPL"])[0]
            days = qs.get("days", ["30"])[0]
            code, payload = build_stock_payload(sym, days)
            return self._send_json(code, payload)

        rel = "index.html" if path in ("", "/") else path.lstrip("/")
        try:
            target = (FRONTEND_DIR / rel).resolve()
            root = FRONTEND_DIR.resolve()
            if root in target.parents and target.is_file():
                data = target.read_bytes()
                mime = MIME_TYPES.get(target.suffix.lower(), "application/octet-stream")
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(data)))
                self._send_cors()
                self.end_headers()
                self.wfile.write(data)
                return
        except Exception:
            pass

        self.send_response(404)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self._send_cors()
        self.end_headers()
        self.wfile.write(b"Not Found")


def main():
    parser = argparse.ArgumentParser(description="QuantPulse Python 3 Full-Stack Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=13019)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), QuantPulseHandler)
    print(f"QuantPulse server listening on http://{args.host}:{args.port}/", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
