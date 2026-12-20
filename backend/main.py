"""FastAPI 入口。与标准库服务器共用真实行情、公告和独立的阶段一演示接口。"""
from datetime import datetime, timezone
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

if __package__:
    from .analysis import analysis
    from .stdlib_server import FRONTEND_DIR, announcements, quote, suggestions, CATALOG, build_stock_payload
else:
    from analysis import analysis
    from stdlib_server import FRONTEND_DIR, announcements, quote, suggestions, CATALOG, build_stock_payload

app = FastAPI(title="QuantPulse Financial Time-Series API", version="4.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"], allow_headers=["*"])


def _payload(result):
    code, data = result
    if code != 200:
        raise HTTPException(status_code=code, detail=data.get("detail") or data.get("message", "请求参数错误"))
    return data


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": app.title, "runtime": "Python FastAPI",
            "version": app.version, "timestamp": datetime.now(timezone.utc).isoformat()}


@app.get("/api/stock")
@app.get("/api/market")
def get_stock(symbol: str = "", days: str = "250", kind: str = "stock",
              refresh: str = "0", compact: str = "0"):
    return _payload(quote(symbol, days, kind, refresh, compact))


@app.get("/api/stocks")
def get_stocks(q: str = ""):
    return suggestions(q)


@app.get("/api/analysis")
def get_analysis(symbol: str = "", refresh: str = "0"):
    return _payload(analysis(symbol, refresh))


@app.get("/api/announcements")
def get_announcements(q: str = "", refresh: str = "0"):
    return _payload(announcements(q, refresh == "1"))


@app.get("/api/demo/stocks")
def demos():
    return {"count": len(CATALOG), "stocks": [
        {key: entry[key] for key in ("symbol", "name", "cnName", "market", "currency", "sector")}
        for entry in CATALOG]}


@app.get("/api/demo/stock")
def demo(symbol: str = "AAPL", days: str = "30"):
    return _payload(build_stock_payload(symbol, days))


app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
