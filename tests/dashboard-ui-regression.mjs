import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const analytics = readFileSync(new URL("../analysis/analytics.mjs", import.meta.url), "utf8");
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1].trim())
  .filter(Boolean);

assert.ok(scripts.length, "Dashboard must contain its application script");
for (const source of scripts) new Function(source);
await import("../worker/worker.js");
for (const feature of [
  'data-tab="energi"',
  'data-tab="energianalys"',
  'data-tab="varmepump"',
  'data-tab="driftoptimering"',
  "function energyAnalysisChart(",
  "function energyClimateNote(",
  "function observedCostBridgeHtml(",
  "function costBridgeChart(",
  "function comparisonLabel(",
  "function comparableTotals(",
]) assert.ok(html.includes(feature), `Missing dashboard feature: ${feature}`);
assert.ok(analytics.includes("export function heatMetrics("), "Missing heat analysis module");

await import("../analysis/analytics.test.mjs");
console.log(`Dashboard structure and ${scripts.length} application script(s) passed.`);

const {mergeHours,connectDashboardHistory}=await import("../dashboard-history.mjs");
const {mergeQuarters}=await import("../quarter-history-merge.mjs");
const {mergeDailyHistory}=await import("../daily-history-merge.mjs");
process.env.PREVIEW_TEST="1";
const {readAllowed}=await import("../preview/server.mjs");
assert.ok(readAllowed("GET","/history-v2"));
assert.ok(!readAllowed("POST","/history-v2"));
const start="2026-12-01T23:00:00.000Z",end="2026-12-02T00:00:00.000Z";
const hours={period:"hour",source:"235",rows:[[start,end,2]]};
assert.deepEqual(mergeHours({},hours,"235"),{"2026-12-02T00":2});
assert.equal(mergeHours({"2026-12-02T00":0},hours,"235")["2026-12-02T00"],0);
assert.throws(()=>mergeHours({},hours,"236"));
const day="2026-12-02";
const daily=mergeDailyHistory({},["235","236"].map((source,i)=>({source,period:"day",rows:[[day,start,end,i+1]]})),"2026-12-03");
assert.equal(daily[day].tibber.kwh,1);
assert.equal(daily[day].d236.kwh,2);
const quarters={source:"236",period:"quarter",rows:[[start,null,2,null,null,15]]};
assert.equal(mergeQuarters({},quarters)[start].e,2);
assert.throws(()=>mergeQuarters({},{...quarters,rows:quarters.rows.concat(quarters.rows)}));
await assert.rejects(connectDashboardHistory(async()=>({...hours,source:"236",start:1}))("235","hour"));
console.log("Energy history tests passed");
