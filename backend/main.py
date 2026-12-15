"""
QuantPulse Financial Time-Series Backend (FastAPI)
课程大作业阶段二 · 真实公告采集与阶段一模拟行情
启动方式：uvicorn main:app --reload --port 8000
"""

from datetime import datetime, timedelta, timezone
import hashlib
import math
from pathlib import Path
import random
import re
from typing import List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

if __package__:
    from .notices import announcements
else:
    from notices import announcements

app = FastAPI(
    title="QuantPulse Financial Time-Series API",
    description="A 股公告采集、文本清洗与模拟行情接口",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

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


class OhlcvBar(BaseModel):
    date: str
    open: float
    high: float
    low: float
    close: float
    volume: int
    ma5: Optional[float]
    ma20: Optional[float]


class NewsItem(BaseModel):
    date: str
    source: str
    title: str
    sentiment: float


class StockResponse(BaseModel):
    meta: dict
    summary: dict
    days: int
    series: List[OhlcvBar]
    news: List[NewsItem]
    serverTimestamp: str


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "service": "QuantPulse Financial Time-Series API",
        "runtime": "Python FastAPI",
        "version": "2.0.0",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/api/announcements")
def get_announcements(q: str = "", refresh: str = "0"):
    status, payload = announcements(q, refresh == "1")
    if status != 200:
        raise HTTPException(status_code=status, detail=payload["detail"])
    return payload


@app.get("/api/stocks")
def list_stocks():
    return {
        "count": len(CATALOG),
        "stocks": [
            {k: item[k] for k in ("symbol", "name", "cnName", "market", "currency", "sector")}
            for item in CATALOG
        ],
    }


@app.get("/api/stock", response_model=StockResponse)
def get_stock(
    symbol: str = Query("AAPL", description="股票代码，如 AAPL / NVDA / 600519.SH"),
    days: int = Query(30, ge=15, le=120, description="返回交易日长度"),
):
    sym = symbol.strip().upper()
    if not sym or not re.match(r"^[A-Z0-9._-]{1,14}$", sym):
        raise HTTPException(
            status_code=400,
            detail={"error": "INVALID_SYMBOL", "message": "股票代码格式无效，请输入如 AAPL、600519.SH 等合法代码。"},
        )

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
    dates: List[str] = []
    cur = datetime.now(timezone.utc).date()
    while len(dates) < total_gen:
        if cur.weekday() < 5:
            dates.append(cur.isoformat())
        cur -= timedelta(days=1)
    dates.reverse()

    price = meta["basePrice"] * (0.90 + rng.random() * 0.14)
    base_vol = int(1_800_000 + rng.random() * 14_000_000)
    full_series = []
    for dt in dates:
        ret = meta["drift"] + meta["vol"] * rng.gauss(0.0, 1.0)
        op = price * (1.0 + (rng.random() - 0.5) * meta["vol"] * 0.35)
        cl = max(1.0, op * math.exp(ret))
        spread = abs(cl - op) + op * meta["vol"] * (0.25 + rng.random() * 0.65)
        hi = max(op, cl) + spread * (0.25 + rng.random() * 0.45)
        lo = max(0.5, min(op, cl) - spread * (0.25 + rng.random() * 0.45))
        vol = int(base_vol * (0.62 + rng.random() * 0.85 + abs(ret) * 14))
        full_series.append(
            {"date": dt, "open": round(op, 2), "high": round(hi, 2), "low": round(lo, 2), "close": round(cl, 2), "volume": vol}
        )
        price = cl

    for i in range(len(full_series)):
        full_series[i]["ma5"] = round(sum(full_series[k]["close"] for k in range(i - 4, i + 1)) / 5, 2) if i >= 4 else None
        full_series[i]["ma20"] = round(sum(full_series[k]["close"] for k in range(i - 19, i + 1)) / 20, 2) if i >= 19 else None

    series = full_series[-days:]
    latest, prev = series[-1], series[-2]
    change = round(latest["close"] - prev["close"], 2)
    change_pct = round((change / prev["close"]) * 100, 2)

    gains = sum(max(0.0, full_series[i]["close"] - full_series[i - 1]["close"]) for i in range(len(full_series) - 14, len(full_series)))
    losses = sum(max(0.0, full_series[i - 1]["close"] - full_series[i]["close"]) for i in range(len(full_series) - 14, len(full_series)))
    rsi14 = round(100.0 - 100.0 / (1.0 + gains / (losses or 1e-9)), 1)

    rets = [math.log(series[i]["close"] / series[i - 1]["close"]) for i in range(1, len(series))]
    mean_r = sum(rets) / max(1, len(rets))
    var_r = sum((r - mean_r) ** 2 for r in rets) / max(1, len(rets))
    ann_vol = round(math.sqrt(var_r * 252) * 100, 1)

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

    return {
        "meta": {
            "symbol": meta["symbol"],
            "name": meta["name"],
            "cnName": meta["cnName"],
            "market": meta["market"],
            "currency": meta["currency"],
            "sector": meta["sector"],
            "dataSource": "FastAPI Mock GBM Engine (Stage 1)",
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


# 挂载独立前端静态目录（放在 /api/* 路由之后，确保接口与页面同端口共存且完全解耦）
FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
if FRONTEND_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
