"use strict";

const assert = require("node:assert/strict");
const C = require("../connections.js");

const tradingView = C.normalizeProviderRows(
  "Symbol,Date,Side,Entry,Exit,Quantity,Realized P&L\n" +
  "NQZ2026,2026-12-10,Short,26970.50,26497.25,1,946\n" +
  "ESZ2026,2026-12-11,Long,7000.25,7025.50,2,126.25\n",
  "TradingView"
);
assert.equal(tradingView.length, 2);
assert.equal(tradingView[0].symbol, "NQZ2026");
assert.equal(tradingView[0].side, "Short");
assert.equal(tradingView[0].pnlOverride, 946);

const mt5 = C.normalizeProviderRows(
  "Position,Symbol,Open Time,Close Time,Type,Volume,Open Price,Close Price,Profit\n" +
  "123,EURUSD,2026-12-10 12:00,2026-12-10 13:00,buy,1.0,1.0500,1.0525,250\n",
  "MT5"
);
assert.equal(mt5.length, 1);
assert.equal(mt5[0].side, "Long");
assert.equal(mt5[0].quantity, 1);
assert.equal(mt5[0].pnlOverride, 250);

console.log("connections tests passed");
