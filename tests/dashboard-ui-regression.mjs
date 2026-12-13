import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const worker = readFileSync(new URL("../worker/worker.js", import.meta.url), "utf8");
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1].trim())
  .filter(Boolean);

assert.ok(scripts.length, "Dashboard must contain its application script");
for (const source of scripts) new Function(source);
new Function(worker
  .replace('export { AccountRegistry } from "./accounts.mjs";', "")
  .replace("export default {", "const worker = {"));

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
  "function heatMetrics(",
]) assert.ok(html.includes(feature), `Missing dashboard feature: ${feature}`);

await import("../analysis/analytics.test.mjs");
console.log(`Dashboard structure and ${scripts.length} application script(s) passed.`);
