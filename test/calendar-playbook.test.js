"use strict";

const assert = require("node:assert/strict");
const C = require("../calendar.js");
const P = require("../playbook.js");

const month = C.buildMonth([
  { date: "2026-03-02", pnl: 100 },
  { date: "2026-03-02", pnl: -25 },
  { date: "2026-03-03", pnl: -40 }
], 2026, 2);
assert.equal(month.summary.pnl, 35);
assert.equal(month.summary.trades, 3);
assert.equal(month.summary.tradingDays, 2);
assert.equal(month.summary.winDays, 1);
assert.equal(month.summary.lossDays, 1);

const report = P.adherenceReport([
  { pnl: 100, rules: { setup: true, risk: true } },
  { pnl: 50, rules: { setup: true, risk: false } },
  { pnl: -25, rules: { setup: false, risk: false } }
], [
  { id: "setup", text: "Setup", active: true },
  { id: "risk", text: "Risk", active: true }
]);
assert.equal(report.checkedCount, 3);
assert.equal(report.followedStats.n, 1);
assert.equal(report.brokenStats.n, 2);
assert.equal(report.complianceRate, 1 / 3);
assert.equal(report.expectancyGap, 100 - 12.5);

console.log("calendar/playbook tests passed");
