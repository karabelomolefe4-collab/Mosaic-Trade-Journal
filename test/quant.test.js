"use strict";
const assert = require("node:assert/strict");
const Q = require("../quant.js");
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

// 6 trades: +100 -50 +100 -50 -50 +100  (net +150)
const rec = [100, -50, 100, -50, -50, 100].map((pnl, i) => ({
  date: `2026-03-0${i + 1}`, pnl, symbol: i % 2 ? "EURUSD" : "GBPUSD", side: i < 3 ? "Long" : "Short", risk: 50
}));
const a = Q.analyze(rec);
close(a.net, 150);
close(a.winRate, 0.5);
close(a.expectancy, 25);
close(a.payoff, 2);
close(a.profitFactor, 2);
close(a.kelly, 0.5 - 0.5 / 2);                    // 0.25
// equity: 0,100,50,150,100,50,150 -> peak 150 at idx3, trough 50 -> maxDD 100
close(a.maxDrawdown, 100);
close(a.recoveryFactor, 1.5);
assert.equal(a.streaks.maxLossStreak, 2);
assert.equal(a.streaks.maxWinStreak, 1);
// sample sd of [100,-50,100,-50,-50,100]: mean 25, dev^2 = 5625*3 + 5625*3 = 33750 /5 = 6750
close(a.stdev, Math.sqrt(6750));
close(a.sharpePerTrade, 25 / Math.sqrt(6750));
// downside dev = sqrt((3*2500)/6)
close(a.sortinoPerTrade, 25 / Math.sqrt(7500 / 6));
// R: [2,-1,2,-1,-1,2] mean .5333? -> (6-3)/6 = 0.5 ; sd same shape as pnl/50
close(a.expectancyR, 0.5);
close(a.sqn, Math.sqrt(6) * 0.5 / (Math.sqrt(6750) / 50));
// CI uses t(5)=2.571
const se = Math.sqrt(6750) / Math.sqrt(6);
close(a.ci[0], 25 - 2.571 * se); close(a.ci[1], 25 + 2.571 * se);
assert.equal(a.pValue, null);                     // n < 30
// normal cdf sanity
close(Q.normalCdf(0), 0.5, 1e-7); close(Q.normalCdf(1.96), 0.975, 1e-3);
// weekday grouping: 2026-03-01 is a Sunday
assert.equal(a.byWeekday.find(g => g.label === "Sun").count, 1);
const surface = Q.volumeSurface([
  { date: "2026-03-01", entry: 100, exit: 105, quantity: 2 },
  { date: "2026-03-02", entry: 102, exit: 107, quantity: 4 },
  { date: "2026-03-03", entry: 99, exit: 104, quantity: 3 }
]);
assert.ok(surface);
assert.equal(surface.cells.flat().reduce((sum, value) => sum + value, 0), 9);

// Monte Carlo: deterministic and sane
const m1 = Q.monteCarlo([100, -50, 100, -50, -50, 100]), m2 = Q.monteCarlo([100, -50, 100, -50, -50, 100]);
assert.deepEqual(m1.bands, m2.bands);
close(m1.finalP50 > 0 ? 1 : 0, 1);
assert.ok(m1.finalP5 <= m1.finalP50 && m1.finalP50 <= m1.finalP95);
assert.ok(m1.drawdownP95 >= m1.drawdownP50);
// all-winners journal -> always profitable, zero drawdown
const w = Q.monteCarlo([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
close(w.probProfit, 1); close(w.drawdownP95, 0);
// empty
assert.equal(Q.analyze([]), null);
// perf: 3000 trades
const big = Array.from({ length: 3000 }, (_, i) => ({ date: "2026-01-05", pnl: Math.sin(i) * 80 + 6, symbol: "X", side: "Long" }));
const t0 = Date.now(); Q.analyze(big); console.log("3000-trade analyze ms:", Date.now() - t0);
console.log("all quant tests passed");
