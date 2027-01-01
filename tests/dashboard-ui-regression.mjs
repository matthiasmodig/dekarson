import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const analytics = readFileSync(new URL("../analysis/analytics.mjs", import.meta.url), "utf8");
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1].trim())
  .filter(Boolean);

assert.ok(scripts.length, "Dashboard must contain its application script");
assert.ok(html.includes('data-tab="rapporter"'), "Reports must have a navigation entry");
assert.ok(html.includes('id="p-rapporter"'), "Reports must have a dedicated page section");
assert.ok(html.includes('id="reportTodayBtn"') && html.includes('id="reportYesterdayBtn"'), "Both daily reports must be available inside Reports");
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
const energyAnalysisStart=html.indexOf("async function renderEnergyCheck(){");
const energyAnalysisEnd=html.indexOf("\nasync function ",energyAnalysisStart+1);
const energyAnalysis=html.slice(energyAnalysisStart,energyAnalysisEnd>energyAnalysisStart?energyAnalysisEnd:undefined);
assert.ok(energyAnalysis.includes("await loadV2Quarters();"), "Energy analysis must load V2 quarter history");
assert.ok(energyAnalysis.includes("...(state.v2Quarters?.[prop]||{})"), "Energy analysis must merge V2 quarters with legacy fallback");
assert.ok(energyAnalysis.includes("const categoryQuarterDayForDay=day=>"), "Daily category costs must be recoverable from quarter history");
assert.ok(energyAnalysis.includes("return count===expected?{energy,costs:Object.fromEntries"), "Daily category cost recovery must require full quarter coverage");
assert.ok(energyAnalysis.includes("!Number.isFinite(rate)"), "Daily category cost recovery must require every quarter price");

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

const {pack,readEnergy,energyPage}=await import("../energy-homey.mjs");
const queueId="478fc3c0-bee7-4f20-bc1b-049aaa399377";
const vars={
 archive:{name:"Energiarkiv v2 235 hour",value:JSON.stringify(pack("235","hour",[[start,end,2]]))},
 [queueId]:{value:JSON.stringify({
  ["235:v2:hour:"+start]:{status:"verified",row:start+";"+end+";2"},
  ["235:v2:hour:"+end]:{status:"sent",row:end+";2026-12-02T01:00:00.000Z;1,45"},
  ["236:v2:hour:"+end]:{status:"sent",row:end+";2026-12-02T01:00:00.000Z;8"}
 })}
};
assert.equal(readEnergy(vars,"235","hour").rows.length,2);
assert.equal(energyPage(vars,"235","hour",3,1).rows[0][2],1.45);
assert.throws(()=>readEnergy(vars,"236","hour"));
console.log("Homey archive and new exports passed");
const {combineHistory,archiveFlow,historyRows}=await import("../archive-c.mjs");
const {gzipSync}=await import("node:zlib");
const payload=gzipSync(JSON.stringify({hours:{[start]:{e:3,minutes:60}},quarters:{},days:{},weeks:{}})).toString("base64");
const climateId="64075419-35b8-467b-b0dc-c6605a419efb",pumpId="73c10670-23b0-4a84-a56e-aa421b770f28";
const data={...vars,
 [climateId]:{value:JSON.stringify({samples:[{t:Date.parse(end),v:{hall:21},correction:1}]})},
 [pumpId]:{value:JSON.stringify({hours:{[end]:{e:4,minutes:60}}})},
 day:{name:"Klimat 235 v2 – arkiv 2026-12-02",value:JSON.stringify({samples:[{t:Date.parse(start),v:{hall:19}},{t:Date.parse(end),v:{hall:20}}]})},
 a:{name:"VP 235 – historik C 1",value:payload.slice(0,20)},b:{name:"VP 235 – historik C 2",value:payload.slice(20)}
};
const save=new Function("Homey","return (async()=>{"+archiveFlow()+"})()");
let count=0;
const logic={getVariables:async()=>structuredClone(data),createVariable:async({variable:v})=>{data[v.name]=v;count++}};
await save({logic});await save({logic});assert.equal(count,2);
delete data[queueId];
const combined=await combineHistory(data);
assert.equal(readEnergy(combined,"235","hour").rows.length,2);
assert.deepEqual(historyRows(combined,"vp","hour").map(r=>r[2]),[3,4]);
assert.deepEqual(historyRows(combined,"climate","temperature").map(r=>r[2]),[19,21]);
assert.equal(historyRows(combined,"climate","decision")[1][2],null);
assert(html.includes("data-climate-log")&&html.includes("data-climate-day"));
console.log("Archive replay, empty queue, heat pump and climate passed");

 // G5: execute actual dashboard comparison and price functions, not replicas.
 const section=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i);assert.ok(i>=0&&j>i);return html.slice(i,j);};
 const compare=new Function("const addDays=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10),diffDays=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000;"+section("function shiftComparisonMonth(","const comparisonKind=")+";return comparisonPeriod")();
 for(const [s,e,kind,ps,pe] of [
 ["2026-12-15","2026-12-15","day","2026-12-14","2026-12-14"],
 ["2026-12-14","2026-12-14","day","2026-12-13","2026-12-13"],
 ["2026-12-14","2026-12-15","week","2026-12-07","2026-12-07"],
 ["2026-12-01","2026-12-15","month","2026-11-01","2026-11-14"],
 ["2026-10-01","2026-12-15","quarter","2026-07-01","2026-09-13"],
 ["2026-01-01","2026-12-15","year","2025-01-01","2025-12-14"],
 ["2026-12-09","2026-12-15","custom","2026-12-02","2026-12-07"]
 ]){const r=compare(s,e,kind,"prev","2026-12-15");assert.equal(r.ps,ps);assert.equal(r.pe,pe);}
 const price=new Function(section("function observedPricePerformance(","function periodPricePerformance(")+";return observedPricePerformance")();
 const p=price([{e:2,m:15,rate:1},{e:1,m:15,rate:3}]);
 assert.equal(p.average,2);assert.ok(Math.abs(p.paid-5/3)<1e-10);assert.equal(p.saved,1);
 assert.equal(price([{e:1,m:15,rate:null}]),null);
 assert.equal(price([{e:1,m:15,rate:-2},{e:1,m:15,rate:2}]).index,null);
 console.log("G5 comparison and price regression passed");

const quarterValue=new Function(section("function energyQuarterValue(","function periodPricePerformance(")+";return energyQuarterValue")();
const sample={total:10,heat:4,house:3,ev:2,other:1,tractor:0.8,mv:0.5,entrance:0.2};
assert.equal(quarterValue("uppv",sample),4);
assert.equal(quarterValue("hush",sample),3);
assert.equal(quarterValue("elbil",sample),2);
assert.equal(quarterValue("entre",sample),0.2);
assert.ok(Math.abs(quarterValue("trl",sample)-0.3)<1e-10);
assert.equal(quarterValue("tvm",sample),null);
assert.equal(quarterValue("tesla",sample),null);
assert.ok(html.includes("h+=energyModalSummary(k,T,R,c)"));
console.log("G6 device energy mapping and shared modal passed");

const laundry=new Function(section("function combinedLaundrySeries(","function energyActivitySummary(")+";return combinedLaundrySeries")();
const laundryResult=laundry({tvm:{kwh:{a:1,b:2},kr:{a:2}},tkt:{kwh:{a:2,b:3},kr:{a:4}},tsk:{kwh:{a:3},kr:{a:6}},tvtork:{kwh:{a:100}}});
assert.equal(laundryResult.kwh.a,6);
assert.equal(laundryResult.kr.a,12);
assert.equal(laundryResult.kwh.b,undefined);
const switchSummary=new Function(section("function summarizeSwitchSegments(","async function energySwitchDetails(")+";return summarizeSwitchSegments")();
const sw=switchSummary([{s:0,e:3600000,on:false},{s:3600000,e:7200000,on:true}],0,10800000);
assert.equal(sw.covered,2);assert.equal(sw.on,1);assert.equal(sw.starts,1);assert.equal(sw.expected,3);
assert.equal(switchSummary([],0,3600000).covered,0);
console.log("G6 laundry and switch coverage regression passed");


await import("./energy-verifier.test.mjs");

await import("./energy-export-feedback.test.mjs");
await import("./report-engine.test.mjs");

// Run report and repair-engine regression tests as part of the DEV build.
await import('./report-engine.test.mjs');

await import("./climate-recovery.mjs");

const historical=new Function(section("const HIST_HEAT_REFERENCE=","let historicalHeatCache=")+";return {historicalHeatExpected,historicalHeatSummary}")();
assert.ok(Math.abs(historical.historicalHeatExpected(509.59933029975434,30)-739.971314795053)<1e-8);
assert.ok(Math.abs(historical.historicalHeatExpected(560.4156528900469,31)-821.9885195624814)<1e-8);
const historicalStep=21600000,historicalStart=Date.UTC(2026,0,1),historicalEnd=historicalStart+86400000;
const historicalSeries=Array.from({length:7},(_,i)=>({t:new Date(historicalStart+(i-1)*historicalStep).toISOString(),v:i}));
const historicalTestLogs=[historicalSeries,historicalSeries,historicalSeries,historicalSeries.map(r=>({...r,v:100})),historicalSeries.map(r=>({...r,v:0}))];
const historicalComplete=historical.historicalHeatSummary(historicalTestLogs,historicalStart,historicalEnd,historicalEnd+2*historicalStep);
assert.ok(Math.abs(historicalComplete.energy-14.4)<1e-9);
assert.equal(historicalComplete.degrees,17);
assert.equal(historicalComplete.coverage,1);
const historicalMissing=historical.historicalHeatSummary([...historicalTestLogs.slice(0,4),historicalTestLogs[4].filter(r=>r.t!==new Date(historicalStart).toISOString())],historicalStart,historicalEnd,historicalEnd+2*historicalStep);
assert.equal(historicalMissing.coverage,.75);
assert.equal(historicalMissing.saving,null);
assert.equal(historicalMissing.pct,null);
assert.ok(html.includes('historicalHeatPanel(R)+flexPolicyHtml()'));
assert.ok(html.includes('historicalHeatPanel({s:histStart,e:histEnd})'));
console.log("Historical weather-normalized NIBE and ventilation regression passed");
