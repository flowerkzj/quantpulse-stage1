export const CATALOG = [
  { symbol: "AAPL", name: "Apple Inc.", cnName: "苹果", market: "NASDAQ", currency: "USD", sector: "消费电子与AI生态", basePrice: 228.5, drift: 0.0012, vol: 0.017 },
  { symbol: "NVDA", name: "NVIDIA Corp.", cnName: "英伟达", market: "NASDAQ", currency: "USD", sector: "AI 算力芯片", basePrice: 136.4, drift: 0.0022, vol: 0.029 },
  { symbol: "TSLA", name: "Tesla Inc.", cnName: "特斯拉", market: "NASDAQ", currency: "USD", sector: "新能源汽车与自动驾驶", basePrice: 254.2, drift: 0.0010, vol: 0.034 },
  { symbol: "MSFT", name: "Microsoft Corp.", cnName: "微软", market: "NASDAQ", currency: "USD", sector: "云计算与企业软件", basePrice: 426.8, drift: 0.0011, vol: 0.015 },
  { symbol: "600519.SH", name: "Kweichow Moutai", cnName: "贵州茅台", market: "SSE", currency: "CNY", sector: "高端白酒消费", basePrice: 1568.0, drift: 0.0007, vol: 0.016 },
  { symbol: "300750.SZ", name: "CATL", cnName: "宁德时代", market: "SZSE", currency: "CNY", sector: "动力电池与储能", basePrice: 262.5, drift: 0.0014, vol: 0.025 },
  { symbol: "000001.SZ", name: "Ping An Bank", cnName: "平安银行", market: "SZSE", currency: "CNY", sector: "商业银行", basePrice: 11.42, drift: 0.0005, vol: 0.014 },
  { symbol: "601318.SH", name: "Ping An Insurance", cnName: "中国平安", market: "SSE", currency: "CNY", sector: "综合金融保险", basePrice: 54.8, drift: 0.0009, vol: 0.018 }
];

const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "no-store"
};

export function onRequest(context) {
  if (context.request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: HEADERS });
  }
  return new Response(
    JSON.stringify({
      count: CATALOG.length,
      stocks: CATALOG.map(({ symbol, name, cnName, market, currency, sector }) => ({
        symbol, name, cnName, market, currency, sector
      }))
    }),
    { status: 200, headers: HEADERS }
  );
}
