// Run with node --test tests/navigation.test.js. No network or browser is required.
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const script = readFileSync(join(__dirname, "../frontend/navigation.js"), "utf8");

function openPage(path, storage = new Map()) {
  const url = new URL(path, "https://example.test/");
  const board = url.pathname === "/";
  function anchor(market) {
    return {
      hasAttribute: name => name === "data-market" && market,
      addEventListener(type, handler) { this[type] = handler; }
    };
  }
  const logo = anchor(true), market = anchor(true), notices = anchor(false), analysis = anchor(false);
  const context = {
    URLSearchParams, location: url, window: { scrollTo() {} },
    document: {
      querySelectorAll: () => [logo, market],
      querySelector: () => board ? market : url.pathname === "/analysis.html" ? analysis : notices,
      getElementById: id => ({notices, analysis})[id]
    },
    history: { replaceState(_, __, search) { url.search = search; } },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    }
  };
  const nav = runInNewContext(script + "\nstockNav", context);
  return { nav, logo, market, notices, analysis, url };
}

test("analysis carries a stock between all three pages", () => {
  const board = openPage("/");
  board.nav.showQuote("002594");
  assert.equal(board.analysis.href,"./analysis.html?symbol=002594");
  const page = openPage("/analysis.html?symbol=002594");
  assert.equal(page.notices.href, "./announcements.html?q=002594");
  page.nav.showQuote("600036");
  assert.equal(page.market.href,"./?symbol=600036");
  assert.equal(page.notices.href,"./announcements.html?q=600036");
  const list = openPage("/announcements.html?q=002594");
  list.nav.showAnnouncements({mode:"stock", query:"宁德时代", items:[{code:"300750"}]});
  assert.equal(list.analysis.href,"./analysis.html?symbol=300750");
});

test("logo and active tab stay on the same chart, modified clicks keep working", () => {
  const { nav, logo, market, notices } = openPage("/");
  nav.showQuote("600036");
  for (const link of [logo, market]) {
    assert.equal(link.href, "./?symbol=600036");
    let intercepted = 0;
    const event = { button: 0, preventDefault() { intercepted++; } };
    link.click(event);
    link.click({ ...event, ctrlKey: true });
    link.click({ ...event, metaKey: true });
    link.click({ ...event, button: 1 });
    assert.equal(intercepted, 1);
  }
  assert.equal(notices.href, "./announcements.html?q=600036");
});

test("explicit URL, successful quote, favorites and first visit in order", () => {
  const storage = new Map();
  assert.equal(openPage("/", storage).nav.start, "600519");
  storage.set("qp.watch.v3", '["600036","600519"]');
  const { nav } = openPage("/", storage);
  assert.equal(nav.start, "600036");
  nav.showQuote("002594");
  assert.equal(openPage("/?symbol=000001", storage).nav.start, "000001");
  assert.equal(openPage("/", storage).nav.start, "002594");
});

test("announcements keep the stock while loading, after a keyword search and on reload", () => {
  const { nav, logo, market, notices, url } = openPage("/announcements.html?q=600036", null);
  assert.equal(logo.href, "./?symbol=600036");
  nav.showAnnouncements({ mode: "title", query: "回购", items: [{ code: "600519" }] });
  assert.equal(market.href, "./?symbol=600036");
  assert.equal(notices.href, url.href);
  assert.equal(openPage(url.href, null).logo.href, "./?symbol=600036");
  nav.showAnnouncements({ mode: "stock", query: "比亚迪", items: [{ code: "002594" }] });
  assert.equal(logo.href, "./?symbol=002594");
  assert.equal(market.href, logo.href);
  nav.showAnnouncements({ mode: "stock", query: "000001", items: [] });
  assert.equal(market.href, "./?symbol=000001");
});
