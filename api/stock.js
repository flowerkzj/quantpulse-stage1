const { CATALOG } = require("./stocks");

// Deterministic PRNG seeded by stock ticker for reproducible mock time series
function hashSymbol(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randn(rng) {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

function buildNews(meta, changePct, rng) {
  const positivePool = [
    `${meta.cnName}（${meta.symbol}）季度营收与毛利率超市场预期，机构上调目标价`,
    `研报：${meta.sector}板块景气度持续回升，${meta.cnName}订单可见度增强`,
    `北向与量化资金连续净流入${meta.cnName}，短期多头情绪占优`
  ];
  const neutralPool = [
    `${meta.cnName}发布最新经营简报，核心业务维持稳健增长节奏`,
    `行业观察：${meta.sector}进入技术迭代窗口期，市场静待财报指引`
  ];
  const negativePool = [
    `受宏观利率预期扰动，${meta.cnName}盘中出现获利回吐与波动放大`,
    `分析提示：${meta.sector}短期估值承压，需关注成交量能否持续配合`
  ];

  const today = new Date();
  const fmt = d => d.toISOString().slice(0, 10);
  const d1 = new Date(today); d1.setDate(d1.getDate() - 1);
  const d2 = new Date(today); d2.setDate(d2.getDate() - 3);
  const d3 = new Date(today); d3.setDate(d3.getDate() - 5);

  const items = [
    {
      date: fmt(d1),
      source: "QuantNews Wire",
      title: changePct >= 0 ? positivePool[0] : negativePool[0],
      sentiment: Number((changePct >= 0 ? 0.58 + rng() * 0.28 : -(0.35 + rng() * 0.35)).toFixed(2))
    },
    {
      date: fmt(d2),
      source: "FinNLP Research",
      title: positivePool[1 + Math.floor(rng() * 2)],
      sentiment: Number((0.25 + rng() * 0.42).toFixed(2))
    },
    {
      date: fmt(d3),
      source: "Market Pulse",
      title: rng() > 0.45 ? neutralPool[Math.floor(rng() * neutralPool.length)] : negativePool[1],
      sentiment: Number(((rng() - 0.42) * 0.7).toFixed(2))
    }
  ];
  return items;
}

function generateStockPayload(rawSymbol, rawDays) {
  const symbol = String(rawSymbol || "").trim().toUpperCase();
  if (!symbol || !/^[A-Z0-9._-]{1,14}$/.test(symbol)) {
    return { error: true, status: 400, code: "INVALID_SYMBOL", message: "股票代码格式无效，请输入如 AAPL、NVDA、600519.SH 等合法代码。" };
  }

  const days = Math.max(15, Math.min(120, parseInt(rawDays, 10) || 30));
  const preset = CATALOG.find(x => x.symbol === symbol);
  const rng = mulberry32(hashSymbol(symbol));

  const isCN = /\.(SH|SZ|BJ)$/.test(symbol) || /^\d{6}$/.test(symbol);
  const meta = preset || {
    symbol,
    name: `${symbol} Holdings`,
    cnName: isCN ? `标的 ${symbol}` : symbol,
    market: isCN ? "A-Share" : "US Equity",
    currency: isCN ? "CNY" : "USD",
    sector: isCN ? "综合权益标的" : "全球科技与成长股",
    basePrice: Number((25 + rng() * 260).toFixed(2)),
    drift: (rng() - 0.42) * 0.003,
    vol: 0.015 + rng() * 0.02
  };

  // Generate extra 25 warmup trading days so MA20 & RSI14 are populated from day 1 of displayed window
  const totalGen = days + 25;
  const dates = [];
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  while (dates.length < totalGen) {
    const dow = cursor.getDay();
    if (dow !== 0 && dow !== 6) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setDate(cursor.getDate() - 1);
  }
  dates.reverse();

  let price = meta.basePrice * (0.90 + rng() * 0.14);
  const fullSeries = [];
  const baseVol = Math.round(1800000 + rng() * 14000000);

  for (let i = 0; i < totalGen; i++) {
    const ret = meta.drift + meta.vol * randn(rng);
    const open = price * (1 + (rng() - 0.5) * meta.vol * 0.35);
    const close = Math.max(1.0, open * Math.exp(ret));
    const spread = Math.abs(close - open) + open * meta.vol * (0.25 + rng() * 0.65);
    const high = Math.max(open, close) + spread * (0.25 + rng() * 0.45);
    const low = Math.max(0.5, Math.min(open, close) - spread * (0.25 + rng() * 0.45));
    const volume = Math.round(baseVol * (0.62 + rng() * 0.85 + Math.abs(ret) * 14));
    fullSeries.push({
      date: dates[i],
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume
    });
    price = close;
  }

  // Compute MA5, MA20, RSI14
  for (let i = 0; i < fullSeries.length; i++) {
    const ma = win => {
      if (i < win - 1) return null;
      let s = 0;
      for (let k = i - win + 1; k <= i; k++) s += fullSeries[k].close;
      return Number((s / win).toFixed(2));
    };
    fullSeries[i].ma5 = ma(5);
    fullSeries[i].ma20 = ma(20);
  }

  const series = fullSeries.slice(fullSeries.length - days);
  const latest = series[series.length - 1];
  const prev = series[series.length - 2] || latest;
  const change = Number((latest.close - prev.close).toFixed(2));
  const changePct = Number(((change / prev.close) * 100).toFixed(2));

  // RSI-14
  let gains = 0, losses = 0;
  for (let i = fullSeries.length - 14; i < fullSeries.length; i++) {
    const diff = fullSeries[i].close - fullSeries[i - 1].close;
    if (diff >= 0) gains += diff; else losses -= diff;
  }
  const rs = gains / (losses || 1e-9);
  const rsi14 = Number((100 - 100 / (1 + rs)).toFixed(1));

  // Annualized volatility over displayed window
  const rets = [];
  for (let i = 1; i < series.length; i++) rets.push(Math.log(series[i].close / series[i - 1].close));
  const meanR = rets.reduce((a, b) => a + b, 0) / Math.max(1, rets.length);
  const varR = rets.reduce((a, b) => a + (b - meanR) ** 2, 0) / Math.max(1, rets.length);
  const annualizedVol = Number((Math.sqrt(varR * 252) * 100).toFixed(1));

  const periodHigh = Number(Math.max(...series.map(d => d.high)).toFixed(2));
  const periodLow = Number(Math.min(...series.map(d => d.low)).toFixed(2));
  const trendSignal = latest.ma5 >= latest.ma20 ? "多头排列 (MA5 ≥ MA20)" : "空头承压 (MA5 < MA20)";

  const news = buildNews(meta, changePct, rng);
  const sentimentScore = Number((news.reduce((s, n) => s + n.sentiment, 0) / news.length).toFixed(2));
  const sentimentLabel = sentimentScore > 0.2 ? "偏乐观" : (sentimentScore < -0.2 ? "偏谨慎" : "中性观望");

  return {
    error: false,
    data: {
      meta: {
        symbol: meta.symbol,
        name: meta.name,
        cnName: meta.cnName,
        market: meta.market,
        currency: meta.currency,
        sector: meta.sector,
        dataSource: "Mock GBM Time-Series Engine (Stage 1)"
      },
      summary: {
        latestClose: latest.close,
        latestOpen: latest.open,
        latestHigh: latest.high,
        latestLow: latest.low,
        latestVolume: latest.volume,
        latestDate: latest.date,
        change,
        changePct,
        periodHigh,
        periodLow,
        ma5: latest.ma5,
        ma20: latest.ma20,
        rsi14,
        annualizedVol,
        trendSignal,
        sentimentScore,
        sentimentLabel
      },
      days,
      series,
      news,
      serverTimestamp: new Date().toISOString()
    }
  };
}

module.exports = (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (req.method === "OPTIONS") return res.status(204).end();

  const symbol = (req.query && req.query.symbol) || "AAPL";
  const days = (req.query && req.query.days) || "30";
  const result = generateStockPayload(symbol, days);
  if (result.error) {
    return res.status(result.status).json({ error: result.code, message: result.message });
  }
  return res.status(200).json(result.data);
};
