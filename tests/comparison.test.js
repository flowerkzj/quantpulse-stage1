// Load the pure chart calculation without requiring canvas or a network.
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const script = readFileSync(join(__dirname, "../frontend/charts.js"), "utf8");
const returns = runInNewContext(script + "\nintervalReturns");

test("each visible window starts at its own first close", () => {
  const prices = [80, 100, 50, 125];
  assert.deepEqual(returns(prices), [0, 25, -37.5, 56.25]);
  assert.deepEqual(returns(prices.slice(1)), [0, -50, 25]);
  assert.deepEqual(returns(prices.slice(-1)), [0]);
});

test("missing benchmark quotes are never borrowed from another date", () => {
  assert.deepEqual(returns([undefined, 100, 125]), [null, null, null]);
  assert.deepEqual(returns([80, undefined, 100]), [0, null, 25]);
  assert.deepEqual(returns([80, 100, undefined]), [0, 25, null]);
  assert.deepEqual(returns([0, 80, 100]), [null, null, null]);
});
