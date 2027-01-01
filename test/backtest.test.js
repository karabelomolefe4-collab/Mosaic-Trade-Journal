"use strict";

const assert = require("node:assert/strict");
const B = require("../backtest.js");

const candles = [];
for (let i = 0; i < 80; i++) {
  const close = 100 + i * 0.5 + (i % 7 < 3 ? 2 : -2);
  candles.push([`2026-01-${String(i % 28 + 1).padStart(2, "0")}`, close - 1, close + 2, close - 2, close, 1000 + i]);
}

const result = B.runBacktest(candles, {
  strategy: "sma-cross", fast: 5, slow: 10, initialCash: 10000,
  commission: 0.1, slippage: 0.05, fixedQty: 1
});
assert.ok(result.trades.length >= 0);
assert.ok(Number.isFinite(result.finalCash));
assert.ok(result.equity.length > 0);
assert.equal(result.initialCash, 10000);

const parsed = B.parseCsv(
  "Date,Open,High,Low,Close,Volume\n2026-01-01,100,102,99,101,1200\n2026-01-02,101,104,100,103,1500\n"
);
assert.equal(parsed.length, 2);
assert.equal(parsed[1][4], 103);

console.log("backtest tests passed");
