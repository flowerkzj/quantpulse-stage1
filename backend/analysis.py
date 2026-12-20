"""按公告可观察日聚合文本，测量同期盘面，单独列示事后表现。"""
from bisect import bisect_right
from datetime import datetime
from statistics import fmean

if __package__:
    from .event_nlp import extract_event, sign
    from .notices import announcements, CHINA
    from .quotes import quote
    from .indicators import features
else:
    from event_nlp import extract_event, sign
    from notices import announcements, CHINA
    from quotes import quote
    from indicators import features

METHOD = [
    ("披露日与交易日", "巨潮资讯按披露日期提供公告，缺少可靠的盘中发布时间。T 取披露日之后首个有成交且已收盘的个股交易日。停牌和周末顺延，历史不足或尚未收盘的事件不参与融合。"),
    ("公告文本 S", "每份公告从清洗后的正文和标题提取事件。明确正向、负向、中性分别记 +100、−100、0 分。产销和季报按 100 × (2 × 当期同比方向 + 累计同比方向) ÷ 3 计分。方向取 +1、0、−1，近期变化权重较高。同一 T 的可读公告取均值，仅原件不计。"),
    ("盘面信号 M", "T 日涨跌、收盘价与 MA20 的差、MACD 柱各取方向，三项均值乘 100。任一缺失则不计。量比为当日成交量除以前 5 个交易日均量，仅供解释。"),
    ("综合分 F", "每组 F = (S + M) ÷ 2。各有效交易日等权平均，范围 −100 至 +100。均分在 −10 到 +10 之间视为接近中性。权重与阈值为预设的教学参数。分数描述历史方向，不代表涨跌概率。"),
    ("后续表现", "三日涨跌从 T 前一交易日收盘算至 T 后第二个交易日收盘。相对表现为个股涨跌减去基准在相同起止日的涨跌，单位为百分点。缺少任一端点时留空。三日表现不进入评分。"),
]
LIMITS = "只分析最近一批公告，每份最多取前 8 页。规则可能漏掉复杂语义，未命中按中性处理。日线不复权，除权、同期消息和窗口重叠都可能影响结果。时间先后不能证明因果，结果仅用于课程研究。"


def fmt(value, suffix="", digits=2, signed=True):
    if value is None:
        return "—"
    return (f"{value:+.{digits}f}" if signed and value else f"{value:.{digits}f}") + suffix


def _mean(values):
    valid = [v for v in values if v is not None]
    if not valid:
        return None
    average = fmean(valid)
    return 0.0 if abs(average) < 1e-10 else average


def _closed(stock):
    # 按数据自身的抓取时刻剔除未收盘日线，盘中缓存跨过收盘时刻也不作收盘价使用。
    stamp = datetime.fromisoformat(stock["fetchedAt"]).astimezone(CHINA)
    day = stamp.date().isoformat()
    rows = [r for r in stock["series"] if r["volume"] > 0 and
            (r["date"] < day or (r["date"] == day and stamp.hour >= 15))]
    if len(rows) != len(stock["series"]):
        rows = features(rows)
    return rows


def _movement(bar):
    if any(bar[k] is None for k in ("pct", "ma20", "macd")):
        return None
    return 100 * (sign(bar["pct"]) + sign(bar["close"] - bar["ma20"]) + sign(bar["macd"])) / 3


def _window(bars, index, i):
    if not i or i + 2 >= len(bars):
        return None
    base, end = bars[i-1], bars[i+2]
    b1, b2 = index.get(base["date"]), index.get(end["date"])
    r = (end["close"] / base["close"] - 1) * 100
    ref = (b2 / b1 - 1) * 100 if b1 and b2 else None
    return dict(start=base["date"], end=end["date"], startClose=base["close"], endClose=end["close"],
                indexStart=b1, indexEnd=b2, pct=r, benchmark=ref, excess=r-ref if ref is not None else None)


def _relationship(s, m):
    if m is None or s is None:
        return "资料不足"
    if not s:
        return "文本中性"
    if not m:
        return "盘面中性"
    if s * m < 0:
        return "方向背离"
    return "同向偏正" if s > 0 else "同向偏负"


def _event(item):
    stats = item.get("stats", {})
    return dict(id=item["art_code"], published=item["published"], title=item["title"], url=item["url"],
                read=stats.get("pages_read"), pages=item.get("pages"), digest=item.get("digest"),
                **extract_event(item))


def _group(day, docs, bars, i, index):
    docs.sort(key=lambda d: (d["score"] is None, -abs(d["score"] or 0), d["published"], d["id"]))
    bar = bars[i]
    s, m = _mean(d["score"] for d in docs), _movement(bar)
    f = (s + m) / 2 if s is not None and m is not None else None
    return dict(date=day, published=sorted({d["published"] for d in docs}), docs=docs,
                bar=bar, text=s, market=m, score=f, relation=_relationship(s, m),
                window=_window(bars, index, i))


def _insight(g):
    b, w = g["bar"], g["window"]
    market = f"{g['date']} 收盘 {b['close']:.2f} 元，日涨跌 {fmt(b['pct'], '%')}"
    if b["ma20"] is not None:
        pos = "高于" if b["close"] > b["ma20"] else "低于" if b["close"] < b["ma20"] else "等于"
        market += f"，{pos} MA20（{b['ma20']:.2f} 元）"
    market += f"，MACD 柱 {fmt(b['macd'], digits=4)}。"
    if g["score"] is None:
        return market + "缺少可用文本或完整指标，暂不融合。"
    note = f"文本 {fmt(g['text'])} 分，盘面 {fmt(g['market'])} 分，综合 {fmt(g['score'])} 分。"
    if w:
        note += f"随后三个交易日（含当日）累计 {fmt(w['pct'], '%')}"
        if w["excess"] is not None:
            note += f"，相对基准 {fmt(w['excess'])} 个百分点"
        note += "。"
    else:
        note += "暂缺完整的三日窗口。"
    return market + note


def _narrative(stock, summary, focus):
    if not focus:
        return "暂无同时具备公告正文和完整行情指标的交易日，暂不生成综合分。", ""
    score = summary["score"]
    direction = "偏负" if score < -10 else "偏正" if score > 10 else "接近中性"
    doc = focus["docs"][0]
    intro = (f"{stock['name']}的 {summary['valid']} 个有效观察日综合均分为 {fmt(score)}，整体{direction}。"
             f"其中 {summary['opposite']} 组文本与盘面方向相反，{summary['same']} 组同向，"
             f"{summary['neutral']} 组至少一侧中性。")
    detail = (f"{doc['published']} 披露的{doc['kind']}中，" if doc["rule"] == "periods" else
              f"{doc['published']} 的{doc['kind']}按{doc['label']}处理。")
    detail += (doc["reason"] + f"{focus['date']} 组内文本 {fmt(focus['text'])} 分，"
               f"盘面 {fmt(focus['market'])} 分，{focus['relation']}。")
    return intro, detail


def build_report(stock, notices, benchmark, generated=None):
    bars = _closed(stock)
    if not bars:
        raise ValueError("暂无已收盘且有成交的日线。")
    dates = [b["date"] for b in bars]
    index = {b["date"]: b["close"] for b in _closed(benchmark)} if benchmark else {}
    groups, pending, seen = {}, [], set()
    for item in notices["items"]:
        key = item["art_code"]
        if item["code"] != stock["code"] or key in seen:
            continue
        seen.add(key)
        doc = _event(item)
        i = bisect_right(dates, doc["published"])
        if i == 0 or i == len(dates):
            doc["status"] = "缺少更早日线" if i == 0 else "等待下一交易日收盘"
            pending.append(doc)
            continue
        groups.setdefault(i, []).append(doc)
    rows = [_group(dates[i], groups[i], bars, i, index) for i in sorted(groups, reverse=True)]
    for number, row in enumerate(reversed(rows)):
        row["key"] = chr(65 + number)
        row["insight"] = _insight(row)
    valid = [r for r in rows if r["score"] is not None]
    same = sum(r["text"] * r["market"] > 0 for r in valid)
    diff = sum(r["text"] * r["market"] < 0 for r in valid)
    summary = dict(total=len(seen), readable=sum(d["score"] is not None for r in rows for d in r["docs"])
                   + sum(d["score"] is not None for d in pending), valid=len(valid), groups=len(rows),
                   pending=len(pending), same=same, opposite=diff, neutral=len(valid)-same-diff,
                   windows=sum(bool(r["window"]) for r in valid),
                   **{k: _mean(r[k] for r in valid) for k in ("text", "market", "score")})
    # 优先展示最近一次有量化证据的事件，不按事后回报挑选。
    focus = next((r for r in valid if any(d["metrics"] for d in r["docs"])), None)
    if not focus:
        focus = next((r for r in valid if r["text"]), valid[0] if valid else None)
    lead, explanation = _narrative(stock, summary, focus)
    warnings = [notices.get("warning", "")]
    if stock["state"] == "stale":
        warnings.append("个股行情源暂不可用，沿用历史缓存。")
    if not benchmark or not index:
        warnings.append("基准暂不可用，未计算相对表现。")
    elif benchmark["state"] == "stale":
        warnings.append("基准行情使用历史缓存。")
    if rows and any(r["window"] and r["window"]["excess"] is None for r in rows) and index:
        warnings.append("部分基准日期缺失，对应相对表现留空。")
    start = max(0, min(len(bars)-30, min(groups, default=len(bars))-5))
    timeline = [dict(date=d["date"], close=d["close"], benchmark=index.get(d["date"]))
                for d in bars[start:]]
    def meta(q):
        return {k: q[k] for k in ("symbol", "name", "source", "fetchedAt", "state")}

    return dict(version="4.0", stock=meta(stock), benchmark=meta(benchmark) if benchmark else None,
                notices={k: notices[k] for k in ("collected_at", "source", "state")},
                asOf=dates[-1], generated=generated or datetime.now(CHINA).isoformat(timespec="seconds"),
                latest=bars[-1], summary=summary, focus=focus["key"] if focus else None,
                rangeStart=rows[-1]["date"] if rows else None, rangeEnd=rows[0]["date"] if rows else None,
                lead=lead, explanation=explanation, events=rows, pending=pending, timeline=timeline,
                method=METHOD, limits=LIMITS, warnings=[w for w in warnings if w])


def analysis(symbol, refresh="0"):
    if refresh not in ("0", "1"):
        return 400, {"detail": "refresh 仅支持 0 或 1。"}
    status, stock = quote(symbol, days="500", refresh=refresh)
    if status != 200:
        return status, stock
    status, batch = announcements(stock["code"], refresh == "1")
    if status != 200:
        return status, batch
    ref = "sz399001" if stock["symbol"].endswith(".SZ") else "sh000001"
    code, index = quote(ref, days="500", kind="index", refresh=refresh)
    try:
        return 200, build_report(stock, batch, index if code == 200 else None)
    except ValueError as exc:
        return 422, {"detail": str(exc)}
