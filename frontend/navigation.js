// All three pages share one stock selection within a tab.
const stockNav = (() => {
  "use strict";
  const watchKey = "qp.watch.v3";
  const lastKey = "qp.lastStock.v3";
  const defaults = ["600519", "300750", "002594", "601899", "000001"];
  const isCode = value => typeof value === "string" && /^\d{6}$/.test(value);
  let favorites = defaults.slice(), last;
  try {
    last = localStorage.getItem(lastKey);
    const saved = JSON.parse(localStorage.getItem(watchKey));
    if (Array.isArray(saved)) favorites = [...new Set(saved.filter(isCode))].slice(0, 16);
  } catch { /* The URL still carries the active stock when storage is disabled. */ }

  const params = new URLSearchParams(location.search);
  const preferred = isCode(last) ? last : favorites[0] || defaults[0];
  const start = params.get("symbol")?.trim() || preferred;
  const query = params.get("q")?.trim() || start;
  const marketLinks = document.querySelectorAll("a[data-market]");
  const here = document.querySelector("nav a[aria-current='page']");
  const onBoard = here.hasAttribute("data-market");
  let marketCode = isCode(start) ? start : preferred;

  // Leave modified clicks to the browser so opening another tab still works.
  for (const link of onBoard ? marketLinks : [here]) {
    link.addEventListener("click", event => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.altKey) return;
      event.preventDefault();
      window.scrollTo(0, 0);
    });
  }

  function setMarket(code) {
    if (isCode(code)) marketCode = code;
    for (const link of marketLinks) link.href = "./?symbol=" + marketCode;
    const analysis = document.getElementById("analysis");
    if (analysis && analysis !== here) analysis.href = "./analysis.html?symbol=" + marketCode;
    if (analysis === here) document.getElementById("notices").href = "./announcements.html?q=" + marketCode;
  }
  setMarket(!onBoard && isCode(query) ? query : marketCode);
  if (onBoard) {
    document.getElementById("notices").href = "./announcements.html?q=" + encodeURIComponent(start);
  } else {
    here.href = location.href;
  }

  function showQuote(code) {
    if (!isCode(code)) return;
    setMarket(code);
    history.replaceState(null, "", "?symbol=" + code);
    document.getElementById("notices").href = "./announcements.html?q=" + code;
    if (!onBoard) here.href = location.href;
    try { localStorage.setItem(lastKey, code); } catch { /* Storage is optional. */ }
  }

  function showAnnouncements(data) {
    // A title search may contain many companies. Its first result is not a stock selection.
    if (data.mode === "stock") setMarket(data.items[0]?.code || data.query);
    const next = new URLSearchParams({q: data.query});
    if (data.query !== marketCode) next.set("symbol", marketCode);
    history.replaceState(null, "", "?" + next);
    here.href = location.href;
  }

  return {start, query, favorites, watchKey, showQuote, showAnnouncements};
})();
