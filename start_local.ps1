param(
  [int]$Port = 8080,
  [switch]$NoBrowser
)

$cs = @"
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public class LocalQuantServer {
    class StockMeta {
        public string Symbol, Name, CnName, Market, Currency, Sector;
        public double BasePrice, Drift, Vol;
    }

    static readonly List<StockMeta> CATALOG = new List<StockMeta> {
        new StockMeta { Symbol="AAPL", Name="Apple Inc.", CnName="苹果", Market="NASDAQ", Currency="USD", Sector="消费电子与AI生态", BasePrice=228.5, Drift=0.0012, Vol=0.017 },
        new StockMeta { Symbol="NVDA", Name="NVIDIA Corp.", CnName="英伟达", Market="NASDAQ", Currency="USD", Sector="AI 算力芯片", BasePrice=136.4, Drift=0.0022, Vol=0.029 },
        new StockMeta { Symbol="TSLA", Name="Tesla Inc.", CnName="特斯拉", Market="NASDAQ", Currency="USD", Sector="新能源汽车与自动驾驶", BasePrice=254.2, Drift=0.0010, Vol=0.034 },
        new StockMeta { Symbol="MSFT", Name="Microsoft Corp.", CnName="微软", Market="NASDAQ", Currency="USD", Sector="云计算与企业软件", BasePrice=426.8, Drift=0.0011, Vol=0.015 },
        new StockMeta { Symbol="600519.SH", Name="Kweichow Moutai", CnName="贵州茅台", Market="SSE", Currency="CNY", Sector="高端白酒消费", BasePrice=1568.0, Drift=0.0007, Vol=0.016 },
        new StockMeta { Symbol="300750.SZ", Name="CATL", CnName="宁德时代", Market="SZSE", Currency="CNY", Sector="动力电池与储能", BasePrice=262.5, Drift=0.0014, Vol=0.025 },
        new StockMeta { Symbol="000001.SZ", Name="Ping An Bank", CnName="平安银行", Market="SZSE", Currency="CNY", Sector="商业银行", BasePrice=11.42, Drift=0.0005, Vol=0.014 },
        new StockMeta { Symbol="601318.SH", Name="Ping An Insurance", CnName="中国平安", Market="SSE", Currency="CNY", Sector="综合金融保险", BasePrice=54.8, Drift=0.0009, Vol=0.018 }
    };

    static string Esc(string s) {
        return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
    }

    static string F(double v, int dec) {
        return v.ToString("F" + dec, CultureInfo.InvariantCulture);
    }

    static uint HashSym(string s) {
        uint h = 2166136261u;
        foreach (char c in s) { h ^= (uint)c; h *= 16777619u; }
        return h;
    }

    static double NextRng(ref uint a) {
        a = unchecked(a + 0x6D2B79F5u);
        uint t = unchecked((a ^ (a >> 15)) * (1u | a));
        t = unchecked((t + (t ^ (t >> 7)) * (61u | t)) ^ t);
        return (double)(t ^ (t >> 14)) / 4294967296.0;
    }

    static double RandN(ref uint a) {
        double u1 = Math.Max(1e-9, NextRng(ref a));
        double u2 = NextRng(ref a);
        return Math.Sqrt(-2.0 * Math.Log(u1)) * Math.Cos(2.0 * Math.PI * u2);
    }

    static string BuildStockJson(string rawSymbol, string rawDays, out int statusCode) {
        statusCode = 200;
        string sym = (rawSymbol ?? "").Trim().ToUpperInvariant();
        if (string.IsNullOrEmpty(sym) || !Regex.IsMatch(sym, @"^[A-Z0-9._-]{1,14}$")) {
            statusCode = 400;
            return "{\"error\":\"INVALID_SYMBOL\",\"message\":\"股票代码格式无效，请输入如 AAPL、NVDA、600519.SH 等合法代码。\"}";
        }
        int days = 30;
        int parsed;
        if (int.TryParse(rawDays, out parsed)) days = Math.Max(15, Math.Min(120, parsed));

        uint rng = HashSym(sym);
        StockMeta meta = CATALOG.Find(x => x.Symbol == sym);
        bool isCn = Regex.IsMatch(sym, @"\.(SH|SZ|BJ)$") || Regex.IsMatch(sym, @"^\d{6}$");
        if (meta == null) {
            meta = new StockMeta {
                Symbol = sym,
                Name = sym + " Holdings",
                CnName = isCn ? ("标的 " + sym) : sym,
                Market = isCn ? "A-Share" : "US Equity",
                Currency = isCn ? "CNY" : "USD",
                Sector = isCn ? "综合权益标的" : "全球科技与成长股",
                BasePrice = Math.Round(25.0 + NextRng(ref rng) * 260.0, 2),
                Drift = (NextRng(ref rng) - 0.42) * 0.003,
                Vol = 0.015 + NextRng(ref rng) * 0.02
            };
        }

        int totalGen = days + 25;
        var dates = new List<string>();
        DateTime cur = DateTime.UtcNow.Date;
        while (dates.Count < totalGen) {
            if (cur.DayOfWeek != DayOfWeek.Saturday && cur.DayOfWeek != DayOfWeek.Sunday)
                dates.Add(cur.ToString("yyyy-MM-dd"));
            cur = cur.AddDays(-1);
        }
        dates.Reverse();

        double price = meta.BasePrice * (0.90 + NextRng(ref rng) * 0.14);
        long baseVol = (long)(1800000 + NextRng(ref rng) * 14000000);
        double[] opens = new double[totalGen], highs = new double[totalGen], lows = new double[totalGen], closes = new double[totalGen];
        long[] vols = new long[totalGen];
        double[] ma5 = new double[totalGen], ma20 = new double[totalGen];

        for (int i = 0; i < totalGen; i++) {
            double ret = meta.Drift + meta.Vol * RandN(ref rng);
            double op = price * (1.0 + (NextRng(ref rng) - 0.5) * meta.Vol * 0.35);
            double cl = Math.Max(1.0, op * Math.Exp(ret));
            double sp = Math.Abs(cl - op) + op * meta.Vol * (0.25 + NextRng(ref rng) * 0.65);
            double hi = Math.Max(op, cl) + sp * (0.25 + NextRng(ref rng) * 0.45);
            double lo = Math.Max(0.5, Math.Min(op, cl) - sp * (0.25 + NextRng(ref rng) * 0.45));
            long v = (long)(baseVol * (0.62 + NextRng(ref rng) * 0.85 + Math.Abs(ret) * 14.0));
            opens[i] = Math.Round(op, 2); highs[i] = Math.Round(hi, 2); lows[i] = Math.Round(lo, 2); closes[i] = Math.Round(cl, 2); vols[i] = v;
            price = cl;
        }
        for (int i = 0; i < totalGen; i++) {
            if (i >= 4) { double s = 0; for (int k = i - 4; k <= i; k++) s += closes[k]; ma5[i] = Math.Round(s / 5.0, 2); }
            if (i >= 19) { double s = 0; for (int k = i - 19; k <= i; k++) s += closes[k]; ma20[i] = Math.Round(s / 20.0, 2); }
        }

        int start = totalGen - days;
        int last = totalGen - 1;
        double change = Math.Round(closes[last] - closes[last - 1], 2);
        double changePct = Math.Round((change / closes[last - 1]) * 100.0, 2);
        double pHi = -1, pLo = 1e18;
        for (int i = start; i < totalGen; i++) { if (highs[i] > pHi) pHi = highs[i]; if (lows[i] < pLo) pLo = lows[i]; }

        double gains = 0, losses = 0;
        for (int i = totalGen - 14; i < totalGen; i++) {
            double d = closes[i] - closes[i - 1];
            if (d >= 0) gains += d; else losses -= d;
        }
        double rsi14 = Math.Round(100.0 - 100.0 / (1.0 + gains / (losses > 1e-9 ? losses : 1e-9)), 1);

        var rets = new List<double>();
        for (int i = start + 1; i < totalGen; i++) rets.Add(Math.Log(closes[i] / closes[i - 1]));
        double meanR = 0; foreach (double r in rets) meanR += r; meanR /= Math.Max(1, rets.Count);
        double varR = 0; foreach (double r in rets) varR += (r - meanR) * (r - meanR); varR /= Math.Max(1, rets.Count);
        double annVol = Math.Round(Math.Sqrt(varR * 252.0) * 100.0, 1);

        double s1 = Math.Round(changePct >= 0 ? (0.58 + NextRng(ref rng) * 0.28) : -(0.35 + NextRng(ref rng) * 0.35), 2);
        double s2 = Math.Round(0.25 + NextRng(ref rng) * 0.42, 2);
        double s3 = Math.Round((NextRng(ref rng) - 0.42) * 0.7, 2);
        double sentScore = Math.Round((s1 + s2 + s3) / 3.0, 2);
        string sentLbl = sentScore > 0.2 ? "偏乐观" : (sentScore < -0.2 ? "偏谨慎" : "中性观望");
        string trend = ma5[last] >= ma20[last] ? "多头排列 (MA5 ≥ MA20)" : "空头承压 (MA5 < MA20)";
        DateTime today = DateTime.UtcNow.Date;
        string t1 = changePct >= 0
            ? (meta.CnName + "（" + meta.Symbol + "）季度营收与毛利率超市场预期，机构上调目标价")
            : ("受宏观利率预期扰动，" + meta.CnName + "盘中出现获利回吐与波动放大");
        string t2 = "研报：" + meta.Sector + "板块景气度持续回升，" + meta.CnName + "订单可见度增强";
        string t3 = meta.CnName + "发布最新经营简报，核心业务维持稳健增长节奏";

        var sb = new StringBuilder();
        sb.Append("{");
        sb.Append("\"meta\":{");
        sb.Append("\"symbol\":\"").Append(Esc(meta.Symbol)).Append("\",");
        sb.Append("\"name\":\"").Append(Esc(meta.Name)).Append("\",");
        sb.Append("\"cnName\":\"").Append(Esc(meta.CnName)).Append("\",");
        sb.Append("\"market\":\"").Append(Esc(meta.Market)).Append("\",");
        sb.Append("\"currency\":\"").Append(Esc(meta.Currency)).Append("\",");
        sb.Append("\"sector\":\"").Append(Esc(meta.Sector)).Append("\",");
        sb.Append("\"dataSource\":\"Local REST API · Mock GBM Engine (Stage 1)\"},");

        sb.Append("\"summary\":{");
        sb.Append("\"latestClose\":").Append(F(closes[last], 2)).Append(",");
        sb.Append("\"latestOpen\":").Append(F(opens[last], 2)).Append(",");
        sb.Append("\"latestHigh\":").Append(F(highs[last], 2)).Append(",");
        sb.Append("\"latestLow\":").Append(F(lows[last], 2)).Append(",");
        sb.Append("\"latestVolume\":").Append(vols[last]).Append(",");
        sb.Append("\"latestDate\":\"").Append(dates[last]).Append("\",");
        sb.Append("\"change\":").Append(F(change, 2)).Append(",");
        sb.Append("\"changePct\":").Append(F(changePct, 2)).Append(",");
        sb.Append("\"periodHigh\":").Append(F(pHi, 2)).Append(",");
        sb.Append("\"periodLow\":").Append(F(pLo, 2)).Append(",");
        sb.Append("\"ma5\":").Append(F(ma5[last], 2)).Append(",");
        sb.Append("\"ma20\":").Append(F(ma20[last], 2)).Append(",");
        sb.Append("\"rsi14\":").Append(F(rsi14, 1)).Append(",");
        sb.Append("\"annualizedVol\":").Append(F(annVol, 1)).Append(",");
        sb.Append("\"trendSignal\":\"").Append(Esc(trend)).Append("\",");
        sb.Append("\"sentimentScore\":").Append(F(sentScore, 2)).Append(",");
        sb.Append("\"sentimentLabel\":\"").Append(Esc(sentLbl)).Append("\"},");

        sb.Append("\"days\":").Append(days).Append(",\"series\":[");
        for (int i = start; i < totalGen; i++) {
            if (i > start) sb.Append(",");
            sb.Append("{\"date\":\"").Append(dates[i]).Append("\",");
            sb.Append("\"open\":").Append(F(opens[i], 2)).Append(",");
            sb.Append("\"high\":").Append(F(highs[i], 2)).Append(",");
            sb.Append("\"low\":").Append(F(lows[i], 2)).Append(",");
            sb.Append("\"close\":").Append(F(closes[i], 2)).Append(",");
            sb.Append("\"volume\":").Append(vols[i]).Append(",");
            sb.Append("\"ma5\":").Append(F(ma5[i], 2)).Append(",");
            sb.Append("\"ma20\":").Append(F(ma20[i], 2)).Append("}");
        }
        sb.Append("],\"news\":[");
        sb.Append("{\"date\":\"").Append(today.AddDays(-1).ToString("yyyy-MM-dd")).Append("\",\"source\":\"QuantNews Wire\",\"title\":\"").Append(Esc(t1)).Append("\",\"sentiment\":").Append(F(s1, 2)).Append("},");
        sb.Append("{\"date\":\"").Append(today.AddDays(-3).ToString("yyyy-MM-dd")).Append("\",\"source\":\"FinNLP Research\",\"title\":\"").Append(Esc(t2)).Append("\",\"sentiment\":").Append(F(s2, 2)).Append("},");
        sb.Append("{\"date\":\"").Append(today.AddDays(-5).ToString("yyyy-MM-dd")).Append("\",\"source\":\"Market Pulse\",\"title\":\"").Append(Esc(t3)).Append("\",\"sentiment\":").Append(F(s3, 2)).Append("}");
        sb.Append("],\"serverTimestamp\":\"").Append(DateTime.UtcNow.ToString("o")).Append("\"}");
        return sb.ToString();
    }

    static string BuildCatalogJson() {
        var sb = new StringBuilder();
        sb.Append("{\"count\":").Append(CATALOG.Count).Append(",\"stocks\":[");
        for (int i = 0; i < CATALOG.Count; i++) {
            var m = CATALOG[i];
            if (i > 0) sb.Append(",");
            sb.Append("{\"symbol\":\"").Append(Esc(m.Symbol)).Append("\",\"name\":\"").Append(Esc(m.Name)).Append("\",\"cnName\":\"").Append(Esc(m.CnName)).Append("\",\"market\":\"").Append(Esc(m.Market)).Append("\",\"currency\":\"").Append(Esc(m.Currency)).Append("\",\"sector\":\"").Append(Esc(m.Sector)).Append("\"}");
        }
        sb.Append("]}");
        return sb.ToString();
    }

    static string ParseQueryParam(string query, string key) {
        if (string.IsNullOrEmpty(query)) return null;
        string[] parts = query.TrimStart('?').Split('&');
        foreach (string p in parts) {
            int eq = p.IndexOf('=');
            if (eq < 0) continue;
            string k = Uri.UnescapeDataString(p.Substring(0, eq).Replace('+', ' '));
            if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase)) {
                return Uri.UnescapeDataString(p.Substring(eq + 1).Replace('+', ' '));
            }
        }
        return null;
    }

    static string StatusText(int code) {
        if (code == 200) return "OK";
        if (code == 400) return "Bad Request";
        if (code == 404) return "Not Found";
        return "Internal Server Error";
    }

    static void HandleClient(TcpClient client, string frontendDir) {
        using (client) {
            client.ReceiveTimeout = 5000;
            client.SendTimeout = 5000;
            NetworkStream stream = client.GetStream();
            var reader = new StreamReader(stream, Encoding.ASCII, false, 4096, true);
            string reqLine;
            try { reqLine = reader.ReadLine(); } catch { return; }
            if (string.IsNullOrEmpty(reqLine)) return;
            // Drain request headers
            string hdr;
            try { while (!string.IsNullOrEmpty(hdr = reader.ReadLine())) {} } catch {}

            string[] tok = reqLine.Split(' ');
            string method = tok.Length > 0 ? tok[0].ToUpperInvariant() : "GET";
            string rawTarget = tok.Length > 1 ? tok[1] : "/";
            int qIdx = rawTarget.IndexOf('?');
            string path = qIdx >= 0 ? rawTarget.Substring(0, qIdx) : rawTarget;
            string query = qIdx >= 0 ? rawTarget.Substring(qIdx + 1) : "";

            int statusCode = 200;
            string contentType = "application/json; charset=utf-8";
            byte[] bodyBytes = new byte[0];

            try {
                if (method == "OPTIONS") {
                    statusCode = 200;
                    bodyBytes = new byte[0];
                } else if (path == "/api/health") {
                    string body = "{\"status\":\"ok\",\"service\":\"QuantPulse Financial Time-Series API\",\"runtime\":\"Local .NET REST Runner\",\"version\":\"1.0.0\",\"timestamp\":\"" + DateTime.UtcNow.ToString("o") + "\"}";
                    bodyBytes = Encoding.UTF8.GetBytes(body);
                } else if (path == "/api/stocks") {
                    bodyBytes = Encoding.UTF8.GetBytes(BuildCatalogJson());
                } else if (path == "/api/stock") {
                    string sym = ParseQueryParam(query, "symbol") ?? "AAPL";
                    string days = ParseQueryParam(query, "days") ?? "30";
                    string body = BuildStockJson(sym, days, out statusCode);
                    bodyBytes = Encoding.UTF8.GetBytes(body);
                } else {
                    string rel = path == "/" ? "index.html" : path.TrimStart('/');
                    string fullRoot = Path.GetFullPath(frontendDir);
                    string fp = Path.GetFullPath(Path.Combine(fullRoot, rel));
                    if (fp.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase) && File.Exists(fp)) {
                        string ext = Path.GetExtension(fp).ToLowerInvariant();
                        contentType = ext == ".css" ? "text/css; charset=utf-8"
                            : (ext == ".js" ? "application/javascript; charset=utf-8" : "text/html; charset=utf-8");
                        bodyBytes = File.ReadAllBytes(fp);
                    } else {
                        statusCode = 404;
                        contentType = "text/plain; charset=utf-8";
                        bodyBytes = Encoding.UTF8.GetBytes("Not Found");
                    }
                }
            } catch (Exception ex) {
                statusCode = 500;
                contentType = "application/json; charset=utf-8";
                bodyBytes = Encoding.UTF8.GetBytes("{\"error\":\"INTERNAL\",\"message\":\"" + Esc(ex.Message) + "\"}");
            }

            string header = "HTTP/1.1 " + statusCode + " " + StatusText(statusCode) + "\r\n" +
                "Content-Type: " + contentType + "\r\n" +
                "Content-Length: " + bodyBytes.Length + "\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Access-Control-Allow-Methods: GET, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: Content-Type\r\n" +
                "Cache-Control: no-store\r\n" +
                "Connection: close\r\n\r\n";
            byte[] headerBytes = Encoding.ASCII.GetBytes(header);
            try {
                stream.Write(headerBytes, 0, headerBytes.Length);
                if (bodyBytes.Length > 0) stream.Write(bodyBytes, 0, bodyBytes.Length);
                stream.Flush();
            } catch {}
        }
    }

    public static void Serve(string frontendDir, int port) {
        var listener = new TcpListener(IPAddress.Loopback, port);
        listener.Start();
        Console.WriteLine("QuantPulse Full-Stack Server running at http://127.0.0.1:" + port + "/");
        Console.WriteLine("  Frontend : " + frontendDir);
        Console.WriteLine("  API      : GET /api/health | GET /api/stocks | GET /api/stock?symbol=AAPL&days=30");
        Console.WriteLine("Press Ctrl+C to stop.");

        while (true) {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); } catch { break; }
            ThreadPool.QueueUserWorkItem(_ => HandleClient(client, frontendDir));
        }
    }
}
"@

Add-Type -TypeDefinition $cs
$frontDir = Join-Path $PSScriptRoot "frontend"
if (-not $NoBrowser) {
  Start-Job -ScriptBlock { param($u) Start-Sleep -Milliseconds 700; Start-Process $u } -ArgumentList "http://127.0.0.1:$Port/" | Out-Null
}
[LocalQuantServer]::Serve($frontDir, $Port)
