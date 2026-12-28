"use strict";

const assert = require("node:assert/strict");
const M = require("../market.js");

assert.equal(M.symbolToProvider("EURUSD").symbol, "EURUSD=X");
assert.equal(M.symbolToProvider("BTCUSDT").provider, "binance");
assert.deepEqual(M.currenciesFromSymbol("EURUSD"), ["EUR", "USD"]);

const candles = M.parseCandlesCsv(
  "Date,Open,High,Low,Close,Volume\n" +
  "2026-03-01,100,102,99,101,1200\n" +
  "2026-03-02,101,104,100,103,1500\n"
);
assert.equal(candles.length, 2);
assert.deepEqual(candles[1], ["2026-03-02", 101, 104, 100, 103, 1500]);

const yahoo = M.parseYahoo({
  chart: {
    result: [{
      meta: { gmtoffset: 0 },
      timestamp: [Date.UTC(2026, 2, 1) / 1000],
      indicators: { quote: [{ open: [100], high: [102], low: [99], close: [101], volume: [1200] }] }
    }]
  }
});
assert.equal(yahoo.length, 1);
assert.deepEqual(yahoo[0], ["2026-03-01", 100, 102, 99, 101, 1200]);

assert.equal(M.barIndexOnOrBefore(candles, "2026-03-02"), 1);
assert.equal(M.barIndexOnOrBefore(candles, "2026-02-28"), -1);

console.log("market tests passed");
