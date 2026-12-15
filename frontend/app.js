(() => {
  'use strict';

  // Use the same origin by default, or ?api=http://127.0.0.1:8000 for a separate FastAPI service.
  const params = new URLSearchParams(window.location.search);
  const API_BASE = (params.get("api") || "").replace(/\/$/, "");

  const $ = id => document.getElementById(id);

  const state = {
    symbol: (params.get("symbol") || "AAPL").trim().toUpperCase(),
    days: [15, 30, 60, 90].includes(Number(params.get("days"))) ? Number(params.get("days")) : 30,
    chartType: params.get("chart") === "line" ? "line" : "candle",
    payload: null,
    hoverIdx: -1
  };

  function currencySign(curr) {
    return curr === "CNY" ? "¥" : "$";
  }

  function fmtVol(v) {
    if (v >= 1e8) return (v / 1e8).toFixed(2) + "亿";
    if (v >= 1e4) return (v / 1e4).toFixed(1) + "万";
    return String(v);
  }

  async function checkHealth() {
    const t0 = performance.now();
    try {
      const resp = await fetch(`${API_BASE}/api/health`);
      const ms = Math.round(performance.now() - t0);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      $("statusDot").className = "status-dot";
      $("statusLabel").textContent = `API Online · ${ms}ms (${data.runtime || "Backend"})`;
    } catch (err) {
      $("statusDot").className = "status-dot err";
      $("statusLabel").textContent = "API Offline — 请启动后端服务";
    }
  }

  async function loadCatalog() {
    try {
      const resp = await fetch(`${API_BASE}/api/demo/stocks`);
      if (!resp.ok) return;
      const data = await resp.json();
      const bar = $("tickerBar");
      bar.innerHTML = `<span class="ticker-label">热门标的：</span>` +
        data.stocks.map(s => `
          <button type="button" class="ticker-chip ${s.symbol === state.symbol ? "active" : ""}" data-sym="${s.symbol}">
            <code>${s.symbol}</code><span>${s.cnName}</span>
          </button>
        `).join("");
    } catch (_) {}
  }

  async function fetchStock(symbol, days) {
    const cleanSym = String(symbol || "").trim().toUpperCase();
    const url = `${API_BASE}/api/demo/stock?symbol=${encodeURIComponent(cleanSym)}&days=${days}`;
    $("reqUrlText").textContent = `GET /api/demo/stock?symbol=${cleanSym}&days=${days}`;
    $("errBanner").style.display = "none";
    $("queryBtn").disabled = true;
    $("queryBtn").textContent = "请求中...";

    const t0 = performance.now();
    try {
      const resp = await fetch(url);
      const ms = Math.round(performance.now() - t0);
      const data = await resp.json();
      $("latencyTag").textContent = `RTT ${ms} ms`;

      if (!resp.ok) {
        $("httpStatusBadge").className = "http-err";
        $("httpStatusBadge").textContent = `${resp.status} ERROR`;
        $("jsonPreview").textContent = JSON.stringify(data, null, 2);
        $("errBanner").textContent = `⚠️ 后端校验返回 (${resp.status})：${data.message || data.detail?.message || "请求失败"}`;
        $("errBanner").style.display = "block";
        return;
      }

      state.symbol = data.meta.symbol;
      state.days = data.days;
      state.payload = data;
      state.hoverIdx = -1;

      $("symbolInput").value = data.meta.symbol;
      $("httpStatusBadge").className = "http-ok";
      $("httpStatusBadge").textContent = `${resp.status} OK`;
      $("statusDot").className = "status-dot";
      $("statusLabel").textContent = `API Online · ${ms}ms`;

      renderDashboard(data);
      highlightActiveChip(data.meta.symbol);

      // Compact formatted JSON preview (metadata + summary + latest 2 bars)
      const previewObj = {
        meta: data.meta,
        summary: data.summary,
        series_count: data.series.length,
        latest_bars: data.series.slice(-2),
        serverTimestamp: data.serverTimestamp
      };
      $("jsonPreview").textContent = JSON.stringify(previewObj, null, 2);
    } catch (err) {
      $("httpStatusBadge").className = "http-err";
      $("httpStatusBadge").textContent = "NETWORK ERR";
      $("errBanner").textContent = `⚠️ 无法连接到后端接口：${err.message}。请确认已运行 start_local.ps1 或后端服务。`;
      $("errBanner").style.display = "block";
    } finally {
      $("queryBtn").disabled = false;
      $("queryBtn").textContent = "查询标的";
    }
  }

  function highlightActiveChip(sym) {
    document.querySelectorAll(".ticker-chip").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.sym === sym);
    });
  }

  function renderDashboard(data) {
    const { meta, summary, news, series } = data;
    $("noticesLink").href = /^\d{6}\./.test(meta.symbol) ? "./?symbol=" + meta.symbol.slice(0, 6) : "./";
    const cs = currencySign(meta.currency);
    const isUp = summary.change >= 0;

    $("stockHeader").textContent = `${meta.cnName} · ${meta.name} (${meta.symbol})`;
    $("marketBadge").textContent = meta.market;
    $("sectorTag").textContent = meta.sector;

    // KPI 1: Latest Price
    $("kpiDate").textContent = summary.latestDate;
    $("kpiPrice").textContent = `${cs}${summary.latestClose.toFixed(2)}`;
    $("kpiPrice").style.color = isUp ? "#34d399" : "#fb7185";
    $("kpiChangePill").className = isUp ? "pill-up" : "pill-down";
    $("kpiChangePill").textContent = `${isUp ? "+" : ""}${summary.change.toFixed(2)} (${isUp ? "+" : ""}${summary.changePct.toFixed(2)}%)`;
    $("kpiOhlc").textContent = `开 ${cs}${summary.latestOpen.toFixed(2)} · 高 ${cs}${summary.latestHigh.toFixed(2)} · 低 ${cs}${summary.latestLow.toFixed(2)}`;

    // KPI 2: Range & Volatility
    $("kpiWindowTag").textContent = `${data.days}D 窗口`;
    $("kpiVol").textContent = `${summary.annualizedVol.toFixed(1)}%`;
    $("kpiRange").textContent = `区间高 ${cs}${summary.periodHigh.toFixed(2)} · 低 ${cs}${summary.periodLow.toFixed(2)}`;

    // KPI 3: MA & RSI
    $("kpiRsi").textContent = `RSI(14) ${summary.rsi14}`;
    $("kpiTrend").textContent = summary.trendSignal;
    $("kpiTrend").style.color = summary.ma5 >= summary.ma20 ? "#34d399" : "#fb7185";
    $("kpiMaLine").textContent = `MA5 ${cs}${summary.ma5.toFixed(2)} · MA20 ${cs}${summary.ma20.toFixed(2)}`;

    // KPI 4: NLP Sentiment
    const sVal = summary.sentimentScore;
    $("kpiSentScore").textContent = `${sVal > 0 ? "+" : ""}${sVal.toFixed(2)}`;
    $("kpiSentPill").className = sVal > 0.2 ? "pill-up" : (sVal < -0.2 ? "pill-down" : "pill-flat");
    $("kpiSentPill").textContent = summary.sentimentLabel;

    // News list
    $("newsList").innerHTML = news.map(n => {
      const pill = n.sentiment > 0.15 ? "pill-up" : (n.sentiment < -0.15 ? "pill-down" : "pill-flat");
      const label = n.sentiment > 0.15 ? "利好" : (n.sentiment < -0.15 ? "承压" : "中性");
      const sign = n.sentiment > 0 ? "+" : "";
      const tag = `${sign}${n.sentiment.toFixed(2)} ${label}`;
      return `
        <article class="news-item">
          <div class="news-meta">
            <span>${n.source} · ${n.date}</span>
            <span class="${pill}">${tag}</span>
          </div>
          <div class="news-title">${n.title}</div>
        </article>
      `;
    }).join("");

    updateHudBar(series[series.length - 1], cs);
    drawChart();
  }

  function updateHudBar(bar, cs) {
    if (!bar) return;
    $("hDate").textContent = bar.date;
    $("hOpen").textContent = `${cs}${bar.open.toFixed(2)}`;
    $("hHigh").textContent = `${cs}${bar.high.toFixed(2)}`;
    $("hLow").textContent = `${cs}${bar.low.toFixed(2)}`;
    $("hClose").textContent = `${cs}${bar.close.toFixed(2)}`;
    $("hVol").textContent = fmtVol(bar.volume);
    $("hMa5").textContent = bar.ma5 != null ? `${cs}${bar.ma5.toFixed(2)}` : "--";
    $("hMa20").textContent = bar.ma20 != null ? `${cs}${bar.ma20.toFixed(2)}` : "--";
  }

  /* ==================== INTERACTIVE HIGH-DPI FINANCIAL CHART ==================== */
  let barXs = [];

  function drawChart() {
    const canvas = $("chartCanvas");
    if (!canvas || !state.payload) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }

    const w = rect.width, h = rect.height;
    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const series = state.payload.series;
    const cs = currencySign(state.payload.meta.currency);
    const N = series.length;

    const padL = 16, padR = 68, padT = 18, padB = 24;
    const volH = Math.round((h - padT - padB) * 0.22);
    const priceH = (h - padT - padB) - volH - 14;
    const priceBot = padT + priceH;
    const volTop = priceBot + 14;
    const plotW = w - padL - padR;

    let minP = Infinity, maxP = -Infinity, maxV = 1;
    for (const b of series) {
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
      if (b.ma5 && b.ma5 < minP) minP = b.ma5;
      if (b.ma5 && b.ma5 > maxP) maxP = b.ma5;
      if (b.ma20 && b.ma20 < minP) minP = b.ma20;
      if (b.ma20 && b.ma20 > maxP) maxP = b.ma20;
      if (b.volume > maxV) maxV = b.volume;
    }
    const padP = (maxP - minP) * 0.08 || 1;
    minP -= padP; maxP += padP;

    const xOf = i => padL + ((i + 0.5) / N) * plotW;
    const yOf = p => padT + ((maxP - p) / (maxP - minP)) * priceH;

    // Horizontal price grid + right-side price axis
    ctx.strokeStyle = "rgba(148, 163, 184, 0.10)";
    ctx.fillStyle = "#8a9bb5";
    ctx.font = "11px monospace";
    ctx.textAlign = "left";
    for (let g = 0; g <= 4; g++) {
      const y = padT + (g / 4) * priceH;
      const pv = maxP - (g / 4) * (maxP - minP);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillText(`${cs}${pv.toFixed(2)}`, w - padR + 7, y + 4);
    }

    // Divider line between price and volume
    ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
    ctx.beginPath(); ctx.moveTo(padL, volTop - 6); ctx.lineTo(w - padR, volTop - 6); ctx.stroke();
    ctx.fillStyle = "#64748b";
    ctx.font = "10px monospace";
    ctx.fillText("VOL", w - padR + 7, volTop + 8);

    // Date ticks on bottom
    const tickStep = Math.max(1, Math.floor(N / 6));
    ctx.fillStyle = "#8a9bb5";
    ctx.textAlign = "center";
    for (let i = 0; i < N; i += tickStep) {
      ctx.fillText(series[i].date.slice(5), xOf(i), h - 6);
    }

    // Volume bars
    const bw = Math.max(2.5, Math.min(14, (plotW / N) * 0.64));
    barXs = [];
    for (let i = 0; i < N; i++) {
      const b = series[i];
      const cx = xOf(i);
      barXs.push(cx);
      const up = b.close >= b.open;
      const vh = (b.volume / maxV) * volH;
      ctx.fillStyle = up ? "rgba(16, 185, 129, 0.36)" : "rgba(244, 63, 94, 0.36)";
      ctx.fillRect(cx - bw / 2, volTop + (volH - vh), bw, vh);
    }

    // Price chart: Candlesticks OR Glowing Area Line
    if (state.chartType === "candle") {
      for (let i = 0; i < N; i++) {
        const b = series[i];
        const cx = barXs[i];
        const up = b.close >= b.open;
        const col = up ? "#10b981" : "#f43f5e";
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1.4;
        // Wick
        ctx.beginPath();
        ctx.moveTo(cx, yOf(b.high));
        ctx.lineTo(cx, yOf(b.low));
        ctx.stroke();
        // Body
        const yO = yOf(b.open), yC = yOf(b.close);
        const top = Math.min(yO, yC);
        const bh = Math.max(1.8, Math.abs(yC - yO));
        ctx.fillRect(cx - bw / 2, top, bw, bh);
      }
    } else {
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const x = barXs[i], y = yOf(series[i].close);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.lineTo(barXs[N - 1], priceBot);
      ctx.lineTo(barXs[0], priceBot);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, priceBot);
      grad.addColorStop(0, "rgba(56, 189, 248, 0.28)");
      grad.addColorStop(1, "rgba(56, 189, 248, 0.0)");
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // MA5 & MA20 overlays
    function drawMA(key, color) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < N; i++) {
        const v = series[i][key];
        if (v == null) continue;
        const x = barXs[i], y = yOf(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    drawMA("ma5", "#f59e0b");
    drawMA("ma20", "#06b6d4");

    // Hover crosshair
    if (state.hoverIdx >= 0 && state.hoverIdx < N) {
      const i = state.hoverIdx, b = series[i];
      const cx = barXs[i], cy = yOf(b.close);
      ctx.save();
      ctx.strokeStyle = "rgba(226, 232, 240, 0.42)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, h - padB); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(padL, cy); ctx.lineTo(w - padR, cy); ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#38bdf8";
      ctx.beginPath(); ctx.arc(cx, cy, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.stroke();

      // Right axis highlight price tag
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(w - padR + 2, cy - 9, padR - 4, 18);
      ctx.fillStyle = "#041016";
      ctx.font = "700 10.5px monospace";
      ctx.textAlign = "left";
      ctx.fillText(`${cs}${b.close.toFixed(2)}`, w - padR + 6, cy + 3.5);
      ctx.restore();
    }

    ctx.restore();
  }

  /* ==================== EVENTS ==================== */
  $("searchForm").addEventListener("submit", ev => {
    ev.preventDefault();
    fetchStock($("symbolInput").value, state.days);
  });

  $("tickerBar").addEventListener("click", ev => {
    const chip = ev.target.closest(".ticker-chip");
    if (!chip) return;
    fetchStock(chip.dataset.sym, state.days);
  });

  $("daysGroup").addEventListener("click", ev => {
    const b = ev.target.closest("button"); if (!b) return;
    document.querySelectorAll("#daysGroup button").forEach(x => x.classList.toggle("active", x === b));
    fetchStock(state.symbol, Number(b.dataset.days));
  });

  $("chartTypeGroup").addEventListener("click", ev => {
    const b = ev.target.closest("button"); if (!b) return;
    document.querySelectorAll("#chartTypeGroup button").forEach(x => x.classList.toggle("active", x === b));
    state.chartType = b.dataset.type;
    drawChart();
  });

  const chartCanvas = $("chartCanvas");
  chartCanvas.addEventListener("mousemove", ev => {
    if (!state.payload || !barXs.length) return;
    const rect = chartCanvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    let best = 0, bestD = Infinity;
    for (let i = 0; i < barXs.length; i++) {
      const d = Math.abs(barXs[i] - mx);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best !== state.hoverIdx) {
      state.hoverIdx = best;
      updateHudBar(state.payload.series[best], currencySign(state.payload.meta.currency));
      drawChart();
    }
  });
  chartCanvas.addEventListener("mouseleave", () => {
    if (state.hoverIdx !== -1 && state.payload) {
      state.hoverIdx = -1;
      const s = state.payload.series;
      updateHudBar(s[s.length - 1], currencySign(state.payload.meta.currency));
      drawChart();
    }
  });

  window.addEventListener("resize", drawChart);

  /* ==================== BOOTSTRAP ==================== */
  document.querySelectorAll("#daysGroup button").forEach(x => x.classList.toggle("active", Number(x.dataset.days) === state.days));
  document.querySelectorAll("#chartTypeGroup button").forEach(x => x.classList.toggle("active", x.dataset.type === state.chartType));
  checkHealth();
  loadCatalog();
  fetchStock(state.symbol, state.days);
})();
