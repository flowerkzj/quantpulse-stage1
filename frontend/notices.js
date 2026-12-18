(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const put = (id, value) => { $(id).textContent = value; };
  const number = n => n.toLocaleString("zh-CN");
  let batch, selected, controller, toastTimer;
  let descending = true;
  let lastQuery = stockNav.query;

  function notify(message) {
    clearTimeout(toastTimer);
    put("toast", message);
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2200);
  }

  function displayTitle(item) {
    const prefix = item.title.split(/[:：]/, 1)[0];
    return prefix === item.name && item.title.length > prefix.length + 1
      ? item.title.slice(prefix.length + 1).trim() : item.title;
  }

  function showMessage(message, description, loading = false, retry = false) {
    $("workspace").hidden = true;
    $("empty").hidden = false;
    $("spinner").hidden = !loading;
    $("retry").hidden = !retry;
    put("message", message);
    put("description", description);
  }

  function showNotice(item) {
    selected = item;
    for (const btn of $("items").children) {
      btn.setAttribute("aria-pressed", String(btn.dataset.art === item.art_code));
    }
    put("title", displayTitle(item));
    put("security", item.name + "  " + item.code);
    put("date", item.published);
    put("category", item.category);
    $("sourceLink").href = item.url;
    const unavailable = Boolean(item.text_unavailable);
    $("unavailable").hidden = !unavailable;
    $("reader").querySelector(".comparison").hidden = unavailable;
    $("reader").querySelector("footer").hidden = unavailable;
    $("save").disabled = unavailable;
    if (unavailable) {
      put("raw", "");
      put("cleaned", "");
      put("excerpt", "仅原公告可用");
      $("excerpt").classList.add("partial");
      return;
    }
    put("excerpt", item.complete ? "PDF 共 " + item.pages + " 页" :
      "节选前 " + item.stats.pages_read + " 页 / 共 " + item.pages + " 页");
    $("excerpt").classList.toggle("partial", !item.complete);
    const s = item.stats;
    put("rawCount", number(s.raw_chars) + " 字符");
    put("cleanCount", number(s.clean_chars) + " 字符");
    put("blank", number(s.blank_lines));
    put("spaces", number(s.spaces_removed));
    put("joins", number(s.lines_joined));
    put("width", number(s.width_normalized));
    for (const field of ["raw", "cleaned"]) {
      put(field, item[field].replace(/\f/g, "\n\n"));
      $(field).scrollTop = 0;
    }
  }

  function renderList() {
    const items = [...batch.items].sort((a, b) => (descending ? -1 : 1) * a.published.localeCompare(b.published));
    const nodes = items.map(item => {
      const btn = document.createElement("button");
      btn.className = "item";
      btn.dataset.art = item.art_code;
      btn.setAttribute("aria-pressed", String(item.art_code === selected?.art_code));
      const label = document.createElement("span");
      label.className = "item-meta";
      const date = document.createElement("time");
      date.textContent = item.published;
      const category = document.createElement("span");
      category.textContent = batch.mode === "stock" ? item.category : item.name + " " + item.code;
      if (item.text_unavailable) category.textContent += " · 仅原件";
      label.append(date, category);
      const title = document.createElement("span");
      title.className = "item-title";
      title.textContent = displayTitle(item);
      btn.title = item.title;
      btn.append(label, title);
      btn.onclick = () => {
        showNotice(item);
        if (matchMedia("(max-width: 800px)").matches) $("reader").scrollIntoView({block: "start"});
      };
      return btn;
    });
    $("items").replaceChildren(...nodes);
    $("items").scrollTop = 0;
    put("sortLabel", descending ? "最新优先" : "最早优先");
    $("sortOrder").title = descending ? "切换为最早优先" : "切换为最新优先";
    $("sortOrder").classList.toggle("asc", !descending);
    put("count", items.length);
  }

  function renderBatch(data) {
    batch = data;
    const first = data.items[0];
    const stock = data.mode === "stock";
    const date = data.collected_at.slice(0, 19).replace("T", " ");
    put("company", stock ? (first?.name || data.query) : data.query);
    $("symbol").hidden = stock && !first;
    put("symbol", stock ? first?.symbol : "标题检索");
    put("collected", "采集于 " + date);
    put("state", {live: "已更新", cached: "读取缓存", stale: "历史记录"}[data.state]);
    put("sourceName", data.source);
    $("sourceDot").className = data.state === "stale" ? "warn" : "active";
    $("state").className = data.state;
    for (const stat of ["fetched", "inserted", "duplicates"]) put(stat, data.summary[stat]);
    $("summary").hidden = false;
    $("warning").hidden = !data.warning;
    put("warning", data.warning);
    for (const button of $("quick").querySelectorAll("button")) {
      button.classList.toggle("chosen", [button.dataset.q, button.textContent].includes(data.query));
    }
    stockNav.showAnnouncements(data);
    document.title = $("company").textContent + " · A 股公告采集 · QuantPulse";
    if (!first) {
      showMessage("没有匹配的公告", "请检查股票代码，或换一个更短的标题关键词。");
      return;
    }
    $("empty").hidden = true;
    $("workspace").hidden = false;
    descending = true;
    renderList();
    showNotice(data.items.find(item => item.art_code === selected?.art_code) || first);
  }

  async function collect(value, refresh = false) {
    const q = value.trim();
    if (!q) {
      $("query").focus();
      notify("请输入股票代码、简称或关键词");
      return;
    }
    lastQuery = q;
    $("query").value = q;
    controller?.abort();
    const current = new AbortController();
    controller = current;
    const timeout = setTimeout(() => current.abort(), 80000);
    $("summary").hidden = $("warning").hidden = true;
    $("sourceDot").className = "";
    $("submit").disabled = true;
    showMessage("正在采集公告", "查询巨潮资讯网公告目录，提取 PDF 正文并清洗入库…", true);
    try {
      const params = new URLSearchParams({q, refresh: refresh ? "1" : "0"});
      const response = await fetch("/api/announcements?" + params, {signal: current.signal, cache: "no-store"});
      const data = await response.json();
      if (current !== controller) return;
      if (!response.ok) {
        $("sourceDot").className = "warn";
        showMessage(response.status === 400 ? "请检查输入" : "采集未完成", data.detail, false, response.status !== 400);
        return;
      }
      renderBatch(data);
    } catch (error) {
      if (current !== controller) return;
      $("sourceDot").className = "warn";
      showMessage(error.name === "AbortError" ? "采集超时" : "暂时无法读取公告",
        "请确认已连接课程服务器，然后重试。", false, true);
    } finally {
      clearTimeout(timeout);
      if (current === controller) $("submit").disabled = false;
    }
  }

  $("form").onsubmit = event => {
    event.preventDefault();
    collect($("query").value);
  };
  $("quick").onclick = event => {
    if (event.target.dataset.q) collect(event.target.dataset.q);
  };
  $("retry").onclick = () => collect(lastQuery, true);
  $("refresh").onclick = () => collect(batch.query, true);
  $("sortOrder").onclick = () => { descending = !descending; renderList(); };
  $("save").onclick = () => {
    const item = {source: batch.source, query: batch.query, ...selected};
    const blob = new Blob([JSON.stringify(item, null, 2)], {type: "application/json;charset=utf-8"});
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = item.code + "-" + item.art_code + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  };
  for (const button of document.querySelectorAll(".copy")) {
    button.onclick = async () => {
      const field = button.dataset.field;
      try {
        await navigator.clipboard.writeText(selected[field]);
        notify(field === "raw" ? "原文已复制" : "清洗后文本已复制");
      } catch {
        const range = document.createRange();
        range.selectNodeContents($(field));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        notify("已选中文本，请按 Ctrl+C 复制");
      }
    };
  }
  collect(lastQuery);
})();
