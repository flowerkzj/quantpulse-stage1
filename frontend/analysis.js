(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const put = (id, value) => { $(id).textContent = value; };
  const node = (tag, value, cls) => {
    const el = document.createElement(tag);
    el.textContent = value;
    if (cls) el.className = cls;
    return el;
  };
  const sign = v => v > 0 ? "up" : v < 0 ? "down" : "";
  const num = (v, unit = "", signed = true, digits = 2) => v == null ? "—" :
    (signed && v > 0 ? "+" : "") + v.toFixed(digits) + unit;
  const pct = v => num(v, "%");
  const plain = (v, digits) => num(v, "", false, digits);
  const dates = ds => ds.map(d => d.slice(5).replace("-", "/")).join("、");
  const ref = () => data.benchmark?.name || "基准缺失";
  const scoreText = v => v == null ? "暂无评分" : v > 10 ? "偏正" : v < -10 ? "偏负" : "接近中性";
  const stateText = {live: "本次采集", cached: "读取缓存", stale: "历史缓存"};
  const when = s => s.slice(0, 19).replace("T", " ");
  let data, active, chart, request, priceMode = false;

  function showValue(id, value) {
    put(id, num(value));
    $(id).className = sign(value);
  }
  function source(doc) {
    const a = node("a", "查看原公告 ↗");
    a.href = doc.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.title = doc.title;
    return a;
  }

  function draw() {
    if (!data || $("result").hidden) return;
    if (!chart) {
      chart = echarts.init($("timeline"));
      new ResizeObserver(() => chart.resize()).observe($("timeline"));
      chart.on("click", e => {
        const row = data.events.find(g => g.date === e.name);
        if (row) select(row);
      });
    }
    const css = getComputedStyle(document.documentElement);
    const c = key => css.getPropertyValue("--" + key).trim();
    const days = data.timeline;
    // Base both curves on exactly the same date. Never carry an index price forward.
    const base = days.find(v => v.benchmark != null) || days[0];
    const values = key => days.map(d => d.date < base.date || d[key] == null || !base[key] ?
      null : 100 * (d[key] / base[key] - 1));
    const prices = priceMode ? days.map(v => v.close) : values("close");
    const unit = priceMode ? " 元" : "%";
    const byDate = new Map(data.events.map(e => [e.date, e]));
    let lastX = -Infinity, side = -1;
    const marks = days.flatMap((d, i) => {
      const g = byDate.get(d.date);
      if (!g || prices[i] == null) return [];
      const current = active === g;
      const x = (chart.getWidth()-77)*i/Math.max(1,days.length-1);
      side = x - lastX < 27 ? -side : -1;
      lastX = x;
      return [{name: d.date, coord: [i, prices[i]], symbol: "circle", symbolSize: current ? 25 : 20,
        symbolOffset: [0, side*17], label: {formatter: g.key, color: current ? "#fff" : c("accent"),
          fontSize: 11, fontWeight: 650},
        itemStyle: {color: current ? c("press") : c("tint"), borderColor: c("trend"), borderWidth: 1.5}}];
    });
    const series = [{
      type: "line", name: data.stock.name, data: prices, symbol: "circle", showSymbol: false, symbolSize: 6,
      lineStyle: {width: 2.2}, color: c("trend"),
      areaStyle: {origin:"start", color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
        {offset: 0, color: c("trend") + "45"}, {offset: 1, color: c("trend") + "02"}])},
      markPoint: {data: marks}, markLine: {symbol: "none", silent: true, label: {show: false},
        lineStyle: {type: "dashed", color: c("trend"), opacity: 0.65},
        data: active ? [{xAxis: active.date}] : []}
    }];
    const hasRef = data.benchmark && !priceMode && base.benchmark;
    if (hasRef) series.push({type: "line", name: ref(), data: values("benchmark"), showSymbol: false,
      lineStyle: {width: 1.6, type: "dashed"}, color: c("gold"), connectNulls: false});
    $("refName").hidden = !hasRef;
    put("stockName", data.stock.name + (priceMode ? "  ·  元" : "  ·  %"));
    put("refName", ref());
    $("price").setAttribute("aria-pressed", String(priceMode));
    $("relative").setAttribute("aria-pressed", String(!priceMode));
    chart.setOption({
      animation: false, grid: {top: 36, right: 20, bottom: 31, left: 57},
      tooltip: {trigger: "axis", confine: true, renderMode: "richText",
        backgroundColor: c("raised"), borderColor: c("edge"), textStyle: {color: c("ink"), fontSize: 12},
        formatter: list => {
          if (!list.length) return "";
          const day = list[0].axisValue, g = byDate.get(day);
          return [day, ...list.map(p => p.seriesName + "   " + num(p.value, unit, !priceMode)),
            ...(g ? [g.key + "  " + g.docs.map(d => d.kind).join(" / "), "综合分  " + num(g.score)] : [])].join("\n");
        }},
      xAxis: {type: "category", boundaryGap: false, data: days.map(d => d.date),
        axisLine: {show: false}, axisTick: {show: false}, axisLabel: {color: c("axis"), fontSize: 11,
          hideOverlap: true, formatter: d => d.slice(5).replace("-", "/")}},
      yAxis: {type: "value", scale: true, splitNumber: 4, axisLabel: {color:c("axis"), fontSize:11,
        formatter:v => Number(v.toFixed(2)) + (priceMode ? "" : "%")},
        splitLine: {lineStyle: {color:c("grid")}}},
      series
    }, true);
  }

  function chooseDoc(doc) {
    for (const btn of $("choices").children) btn.setAttribute("aria-pressed", String(btn.dataset.doc === doc.id));
    put("reason", doc.reason);
    const m = doc.metrics;
    let quote = doc.evidence || doc.title;
    if (m.current != null) {
      const count = v => v.toLocaleString("zh-CN");
      quote = "本月销量 " + count(m.current) + " 辆，去年同期 " + count(m.prior) +
        " 辆。累计销量 " + count(m.year) + " 辆，去年累计 " + count(m.priorYear) + " 辆。";
    }
    const score = doc.score == null ? "不计分" : doc.label + " " + num(doc.score) + " 分";
    const provenance = node("div", doc.published + "  ·  " + score + "  ·  ");
    provenance.append(source(doc));
    $("evidence").replaceChildren(node("p", quote), provenance);
    $("evidence").title = doc.title + "\n" + doc.evidence;
  }

  function select(row) {
    active = row;
    if (!row) {
      $("detail").hidden = true;
      put("eventDay", "暂无可对齐事件");
      $("relation").hidden = true;
      draw();
      return;
    }
    $("detail").hidden = $("relation").hidden = false;
    put("relation", row.relation);
    put("eventDay", row.key + "  ·  " + row.date);
    $("choices").replaceChildren(...row.docs.map(doc => {
      const btn = node("button", doc.kind);
      btn.append(node("span", num(doc.score), sign(doc.score)));
      btn.dataset.doc = doc.id;
      btn.title = doc.title;
      btn.onclick = () => chooseDoc(doc);
      return btn;
    }));
    chooseDoc(row.docs[0]);
    function value(label, v) {
      const p = node("p", label);
      p.append(node("b", num(v), sign(v)));
      return p;
    }
    $("formula").replaceChildren(value("文本均分 S", row.text), node("span", "× ½"),
      node("span", "+"), value("盘面 M", row.market), node("span", "× ½"), node("span", "="),
      value("综合 F", row.score));
    const b = row.bar;
    put("dayNote", "收盘 " + plain(b.close) + " 元，日涨跌 " + pct(b.pct) + "，MA20 为 " +
      plain(b.ma20) + " 元，MACD 柱 " + num(b.macd,"",true,4) + "。"+
      (row.window ? "三日累计 " + pct(row.window.pct) +
        (row.window.excess != null ? "，相对" + ref() + " " + num(row.window.excess) + " 个百分点。" : "。") :
        "三日窗口尚不完整。"));
    for (const btn of $("steps").children) btn.setAttribute("aria-pressed", String(btn.dataset.id === row.key));
    for (const tr of $("records").children) tr.classList.toggle("selected", tr.dataset.id === row.key);
    draw();
  }

  function ledger() {
    $("steps").replaceChildren(...[...data.events].reverse().map(row => {
      const btn = node("button", dates([row.date]));
      btn.prepend(node("b", row.key));
      btn.dataset.id = row.key;
      btn.onclick = () => select(row);
      return btn;
    }));
    $("records").replaceChildren(...data.events.map(row => {
      const tr = node("tr",""), first = node("td",""), btn = node("button",row.date);
      btn.prepend(node("span", row.key));
      first.append(btn);
      tr.dataset.id = row.key;
      tr.onclick = () => {
        select(row);
        if ($("detail").getBoundingClientRect().top < 0 || innerWidth < 900)
          $("detail").parentElement.scrollIntoView({block:"nearest"});
      };
      tr.append(first, node("td", dates(row.published)), node("td",row.docs.map(d => d.kind).join(" · ")));
      for (const v of [row.text, row.market, row.score]) tr.append(node("td", num(v), sign(v)));
      tr.append(node("td",pct(row.bar.pct),sign(row.bar.pct)),node("td",num(row.bar.volumeRatio,"×",false)),
        node("td",pct(row.window?.pct),sign(row.window?.pct)),node("td",num(row.window?.excess," 个百分点"),sign(row.window?.excess)));
      return tr;
    }));
    put("sample",data.summary.groups + " 个观察日 · " + data.summary.windows + " 个完整三日窗口");
    put("basis","观察日取披露后的首个有效交易日。三日涨跌含观察日，相对表现为同期个股涨跌减去" + ref() +
      "涨跌。缺失值显示为 —。");
    $("pending").hidden = !data.pending.length;
    $("pending").querySelector("div").replaceChildren(...data.pending.map(doc => {
      const p = node("p", doc.published + "  " + doc.title + "  ·  " + doc.status + "  ");
      p.append(source(doc));
      return p;
    }));
  }

  function sources() {
    const q = s => s.source+"（"+stateText[s.state]+"，"+when(s.fetchedAt)+"）";
    return "北京时间。公告来自"+data.notices.source+"（"+stateText[data.notices.state]+"，"+
      when(data.notices.collected_at)+"），个股日线来自"+q(data.stock)+"。"+
      (data.benchmark ? ref()+"来自"+q(data.benchmark)+"。" : "");
  }

  function render() {
    const s = data.summary;
    $("query").value = data.stock.symbol.slice(0,6);
    stockNav.showQuote($("query").value);
    document.title = data.stock.name+" · 综合研判 · QuantPulse";
    put("company", data.stock.name);
    put("symbol", data.stock.symbol);
    put("asof","截至 "+ data.asOf +" 收盘");
    put("lead", data.lead);
    put("explanation", data.explanation);
    put("score",num(s.score));
    put("level",scoreText(s.score));
    const marker = document.querySelector(".scale i");
    marker.hidden = s.score == null;
    marker.style.left = (50 + s.score / 2) + "%";
    showValue("textMean",s.text);
    showValue("marketMean",s.market);
    put("readable", s.readable+" / "+s.total);
    put("span",data.timeline[0].date + " — " + data.asOf);
    put("warning",data.warnings.join(" "));
    $("warning").hidden = !data.warnings.length;
    put("limits",data.limits);
    $("methods").replaceChildren(...[...data.method,["来源",sources()]].map(([name,body]) => {
      const p = node("p",body);
      p.prepend(node("b",name));
      return p;
    }));
    $("status").hidden = true;
    $("result").hidden = false;
    ledger();
    select(data.events.find(g => g.key === data.focus) || data.events[0]);
  }

  function report() {
    const lines = ["# " + data.stock.name+"（"+data.stock.symbol+"）场内外综合分析",
      "行情截至 "+data.asOf+"，生成于 "+when(data.generated)+"（北京时间）。", ...data.warnings,
      "## 综合研判",data.lead,data.explanation,
      "场外均分 "+num(data.summary.text)+"，盘面均分 "+num(data.summary.market)+"，综合均分 "+num(data.summary.score)+"。",
      "## 融合方法", ...data.method.map(([k,v]) => "**"+k+"**　"+v), "## 逐日对照与原文证据"];
    const show = d => ["- "+d.published+" ["+d.title.replace(/[[\]]/g,"") +"]("+d.url+")  "+d.kind+
      "（"+num(d.score)+"） "+d.reason, ...(d.evidence ? ["> "+d.evidence] : [])];
    for (const g of data.events) {
      lines.push("### "+g.key+" · "+g.date+" · "+g.relation, g.insight,
        "当日量比 "+num(g.bar.volumeRatio," 倍",false)+"。"+
        (g.window ? "区间从 "+g.window.start+" 收盘至 "+g.window.end+" 收盘，"+ref()+" "+pct(g.window.benchmark)+"。" : ""),
        ...g.docs.flatMap(show));
    }
    if (data.pending.length) lines.push("## 未纳入评分",...data.pending.flatMap(d => [d.status,...show(d)]));
    lines.push("## 数据与限制",sources(),data.limits);
    return lines.join("\n\n");
  }
  function save(json) {
    const blob = new Blob([json ? JSON.stringify(data,null,2) : report()],
      {type:json?"application/json":"text/markdown;charset=utf-8"});
    const link = node("a","");
    link.href = URL.createObjectURL(blob);
    link.download = data.stock.symbol+"-综合研判-"+data.asOf+(json?".json":".md");
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),2000);
  }
  async function load(symbol, force=false) {
    request?.abort();
    const controller = request = new AbortController();
    const timeout = setTimeout(() => controller.abort(),105000);
    $("result").hidden = true;
    $("status").hidden = false;
    $("retry").hidden = true;
    $("status").firstElementChild.textContent = "正在对齐公告与日线，首次解析 PDF 可能需要一些时间…";
    try {
      const params = new URLSearchParams({symbol, refresh:force?"1":"0"});
      const resp = await fetch("/api/analysis?"+params,{signal:controller.signal,cache:"no-store"});
      const payload = await resp.json();
      if (controller !== request) return;
      if (!resp.ok) throw new Error(payload.detail || "暂时无法生成报告。");
      data = payload;
      render();
    } catch (err) {
      if (controller !== request) return;
      $("result").hidden=true;
      $("status").hidden=false;
      $("retry").hidden=false;
      $("status").firstElementChild.textContent = err.name === "AbortError" ? "采集超时，请稍后再试。" :
        err instanceof TypeError || err instanceof SyntaxError ? "服务暂不可用，请检查连接。" : err.message;
    } finally { clearTimeout(timeout); }
  }
  $("lookup").onsubmit = e => { e.preventDefault(); load($("query").value.trim()); };
  $("refresh").onclick = () => load(data.stock.symbol,true);
  $("retry").onclick = () => load($("query").value.trim(),true);
  $("download").onclick = () => save(false);
  $("json").onclick = () => save(true);
  $("relative").onclick = () => { priceMode=false; draw(); };
  $("price").onclick = () => { priceMode=true; draw(); };
  document.addEventListener("quantpulse:theme",draw);
  $("query").value=stockNav.start;
  load(stockNav.start);
})();
