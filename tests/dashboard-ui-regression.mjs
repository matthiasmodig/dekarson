import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const worker=readFileSync(new URL("../worker/worker.js",import.meta.url),"utf8");
const checks=[];
function run(name,fn){fn();checks.push(name)}
const cut=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert(i>=0&&j>i);return html.slice(i,j)};
const fmt=(n,d=0)=>n==null?"–":Number(n).toFixed(d),esc=x=>String(x??"").replaceAll("<","&lt;");
run("Dashboard syntax",()=>{for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(m[1].trim())new Function(m[1])});
run("Worker syntax",()=>new Function(worker.replace('export { AccountRegistry } from "./accounts.mjs";','').replace("export default {","const worker={")));
const state={prop:"235",eaGroups:{"235":{1:false,2:false,3:false}},eaTemperature:true};
const axisCode=cut("function chartTickDigits(","/* Driftoptimering:");
const chart=new Function("state","fmt","esc","let BCID=0;\n"+axisCode+"\n"+cut("function energyAnalysisChart(","function energyClimateIndex(")+"\nreturn energyAnalysisChart;")(state,fmt,esc);
const data=[{label:"Dag 1",shortLabel:"1",total:40,categories:[20,10,5,5],out:-4,status:"Mätt"},{label:"Dag 2",shortLabel:"2",total:30,categories:null,oldOut:-3,status:"Äldre"}];
const names=["Uppvärmning","Hushållsström","ELBIL","Övrigt"],colors=["#e69a40","#4d8bd6","#269b68","#9299a3"];
run("Heating only and no legacy category attribution",()=>{const h=chart(data,names,colors);assert(h.includes("Uppvärmning"));assert(!h.includes("Hushållsström"));assert(!h.includes("ELBIL"));assert(!h.includes("Enbart totalenergi"));assert(h.includes("Energi saknas för urvalet"));assert(h.includes("Utetemperatur"))});
const categories=new Function(cut("function eaCategorySummary(","function energyClimateIndex(")+"\nreturn {eaCategorySummary,eaChartSelection};")();
run("Flagged intervals retain all recorded categories",()=>{const a=categories.eaCategorySummary([{vals:[14.59,9.12,.86,0],bad:true},{vals:[4.28,2.47,2.05,0],bad:true}],4);assert(Math.abs(a.values[0]-18.87)<1e-8);assert(Math.abs(a.values[1]-11.59)<1e-8);assert(Math.abs(a.values[2]-2.91)<1e-8);assert.equal(a.values[3],0);assert(a.partial);const p=categories.eaChartSelection({total:40,categories:[20,null,5,0]},[0,1,2,3],4);assert.equal(p.remainder,15);assert.equal(p.categories[1],null);assert.equal(categories.eaChartSelection({total:40,categories:[20,null,5,0]},[0],4).total,20);});
run("House and conservatory sensors remain separate in heat pump illustration",()=>{const f=new Function("fmt","esc","vpPhasePower","state","cfg","capVal",cut("function hpLiveCop(","function hpReferenceData(")+"\nreturn hpSchematic;")(fmt,esc,()=>1400,{devices:{floor:{available:true,capabilitiesObj:{"measure_temperature.1":{value:30.2},"measure_temperature.2":{value:26.2},"measure_temperature.3":{value:22.3},"measure_temperature.4":{value:23.8}}}}},{ids:{floor:"floor"}},(d,k)=>d.capabilitiesObj?.[k]?.value);const v=f(id=>({value:{"8":35,"10":29,"4":2,"5927":40}[id]}),true);assert(v.includes("VP − hus 4.8 °C"));assert(v.includes("VP − hus 2.8 °C"));assert(v.includes("Uterum · separat krets"));assert(v.includes("Förångare")&&v.includes("Kondensor"));});
run("Temperature toggle",()=>{state.eaTemperature=false;assert(!chart(data,names,colors).includes("Utetemperatur · NIBE BT1"));state.eaTemperature=true});
const norm=new Function("fmt","esc",cut("function normCard(","function hpSchematic(")+"\nreturn normCard;")(fmt,esc);
run("Reference states",()=>{assert(norm("Delta",3,"°C",2,5,"test",true).includes("Inom riktvärde"));assert(norm("Delta",6,"°C",2,5,"test",true).includes("Utanför riktvärde"));assert(norm("Delta",null,"°C",2,5,"test",true).includes("Data saknas"));assert(norm("Delta",3,"°C",2,5,"test",false).includes("Ej bedömt"))});
const idx=new Function(cut("function energyClimateIndex(","function energyPriceExposure(")+"\nreturn energyClimateIndex;")();
run("Matched degree-day calculation",()=>{const x=idx([{vals:[10],out:7,m:1440,om:1440},{vals:[4],out:17,m:1440,om:1440},{vals:[99],out:0,m:1440,om:10},{vals:[20],out:0,m:1440,om:1440,bad:true}],17);assert.equal(x.energy,14);assert.equal(x.degrees,10);assert.equal(x.ratio,1.4);assert.equal(x.minutes,2880);assert.equal(idx([],17).ratio,null)});
run("Group chart functions retained and device details linked",()=>{for(const k of ["renderModal","renderCompare","kortSections","viewElbil","renderDetalj"])assert(html.includes("function "+k+"("));assert(html.includes("await deviceEnergyHtml(d,f,t)"));assert(html.includes('data-card="zoe"'))});
const plusDays=(d,n)=>new Date(Date.parse(d+"T00:00Z")+n*86400000).toISOString().slice(0,10);
const sumDays=(T,m,a,b)=>{let v=0,missing=0;for(let d=a;d<=b;d=plusDays(d,1)){if(Number.isFinite(T[m]?.[d]))v+=T[m][d];else missing++;}return {v,missing}};
const fees=new Function("addDays","sumRange",cut("const MONTHLY_FIXED_FEE_235=","const REFRESH_MS=")+"\nreturn {normalizeComparisonCosts,completeMonthReport,variableHouseDayCost,monthsInRange};")(plusDays,sumDays);
run("Fixed fees removed from house and legacy other exactly once",()=>{
  const S={tibber:{kr:{"2026-12-01":430.69,"2026-12-02":21.47}},ovr:{kr:{"2026-12-01":400.56,"2026-12-02":3},fromDagbok:{"2026-12-01":true}},d236:{kr:{"2026-12-01":76.08}}};
  fees.normalizeComparisonCosts(S);fees.normalizeComparisonCosts(S);
  assert(Math.abs(S.tibber.kr["2026-12-01"]-60.69)<1e-8);
  assert(Math.abs(S.ovr.kr["2026-12-01"]-30.56)<1e-8);
  assert.equal(S.tibber.kr["2026-12-02"],21.47);assert.equal(S.d236.kr["2026-12-01"],76.08);
  assert.equal(fees.variableHouseDayCost("235","2026-12-01",25),null);
  assert(html.includes('normalizeComparisonCosts(S);\n  await buildEvSeries(S,minDate,safe);'));
  assert(html.indexOf('applyCanonicalDayCategories(S,await loadDagbok())')>html.indexOf('await buildEvSeries(S,minDate,safe);'));
});
run("Full-month totals only; missing and partial periods excluded",()=>{
  const M={kwh:{},kr:{}};for(let d="2026-11-01";d<"2026-12-01";d=plusDays(d,1)){M.kwh[d]=10;M.kr[d]=10;}
  assert.equal(fees.completeMonthReport(M,"2026-11","2026-12-06").total,670);
  assert.equal(fees.completeMonthReport(M,"2026-12","2026-12-06"),null);
  assert.equal(fees.monthsInRange({s:"2026-10-25",e:"2026-12-06"}).join(),"2026-11");
  delete M.kr["2026-11-02"];assert.equal(fees.completeMonthReport(M,"2026-11","2026-12-06"),null);
});
run("Month-to-date aligns calendar dates without overflowing short months",()=>{
 const f=new Function("addDays","diffDays","dayArray",cut("function monthComparisonRange(","function calcRange(")+"\nreturn {monthComparisonRange,comparisonArray,comparableTotals};")(plusDays,(a,b)=>(Date.parse(b)-Date.parse(a))/86400000,(T,u,a,n)=>Array.from({length:n},(_,i)=>T[u][plusDays(a,i)]??null));
 assert.equal(f.monthComparisonRange("2026-12-01","2026-12-06").ps,"2026-11-01");
 assert.equal(f.monthComparisonRange("2026-12-01","2026-12-06").pe,"2026-11-06");
 assert.equal(f.monthComparisonRange("2026-12-01","2026-12-06",true).pe,"2025-12-06");
 assert.equal(f.monthComparisonRange("2026-03-01","2026-03-31").pe,"2026-02-28");
 assert.equal(f.comparisonArray({kr:{"2026-02-28":10,"2026-03-01":99}},"kr",{ps:"2026-02-01",pe:"2026-02-28",len:31}).slice(-4).join(","),"10,,,");
 assert(!f.comparableTotals({n:31,missing:0,v:100},{n:28,missing:0,v:100}));
});
const auth=new Function(worker.replace('export { AccountRegistry } from "./accounts.mjs";','').replace("export default {","const worker={")+"\nreturn {canControl,bearer,sessionIdentity};")();
run("Default and optional control permissions",()=>{assert(auth.canControl("household",{}));assert(!auth.canControl("reader",{CONTROL_USERS:"owner"}));assert(auth.canControl("owner",{CONTROL_USERS:"owner"}));assert(auth.canControl("1",{CONTROL_USERS:"owner"}))});
run("Token format validation",()=>{const req=t=>({headers:{get:()=>t}});assert.equal(auth.bearer(req("bad")),null);assert.equal(auth.bearer(req("Bearer "+"a".repeat(64))),"a".repeat(64))});

run("Live COP uses kW to W and rejects missing or zero power",()=>{const f=new Function(cut("function hpLiveCop(","function hpModeLabel(")+"\nreturn hpLiveCop;")();assert.equal(f(4.8,1200),4);assert.equal(f(4.8,0),null);assert.equal(f(null,1200),null);});

run("Canonical completed days, no double-counted conservatory and no fabricated categories",()=>{
 const f=new Function("variableHouseDayCost","todayStr",cut("function canonicalDay235(","/* Dagbok-arket är facit")+"\nreturn {canonicalDay235,applyCanonicalDayCategories};")(fees.variableHouseDayCost,()=>"2026-12-09");
 const row={tibber:{kwh:36.86,kr:28.05},uppv:{kwh:18.39,kr:14.15},hushall:{kwh:11.80,kr:9.15},elbil:{kwh:6.67,kr:4.75},ovrigt:{kwh:0,kr:0}};
 assert.deepEqual(f.canonicalDay235(row,"2026-12-08").vals,[18.39,11.8,6.67,0]);
 assert.deepEqual(f.canonicalDay235(row,"2026-12-08").costs,[14.15,9.15,4.75,0]);
 assert.equal(f.canonicalDay235({...row,elbil:null},"2026-12-08"),null);
 assert.equal(f.canonicalDay235({...row,ovrigt:{kwh:1,kr:0}},"2026-12-08"),null);
 assert.equal(f.canonicalDay235({...row,elbil:{kwh:6.67,kr:null}},"2026-12-08").costs,null);
 const S={};f.applyCanonicalDayCategories(S,{"2026-12-08":row,"2026-12-09":row});
 assert.equal(S.uppv.kwh["2026-12-08"],18.39);assert.equal(S.uppv.kwh["2026-12-09"],undefined);
 const evSource=cut("async function buildEvSeries(","async function loadSeries(");
 assert(evSource.includes("seriesAdd([S.entre,S.trl,S.trm])"));assert(!evSource.includes("seriesAdd([S.entre,S.golv])"));
 const measured={vals:[10],out:7,m:1440,om:1440};
 assert.equal(idx([{daySource:true,measuredRow:measured,vals:[99],out:7,m:1440,om:1440}],17).energy,10);
});

run("Shared numeric chart scales and exact bar geometry",()=>{
 const f=new Function("fmt","esc","let BCID=0;\n"+axisCode+"\n"+cut("function multiLine(","let BCID=0;")+"\n"+cut("function barChart(","function delta(")+"\n"+cut("function dualLine(","async function renderCompare(")+"\nreturn {signedChartScale,chartTick,chartY,barChart,multiLine,dualLine};")(fmt,esc);
 for(const values of [[0],[1.2,3.8],[.001,.002],[-4,-1],[-3,7],[20.1,20.2],[12500,8000]])for(const zero of [true,false]){
  const sc=f.signedChartScale(values,zero);assert(sc.min<=Math.min(...values)+1e-9);assert(sc.max>=Math.max(...values)-1e-9);
  assert.equal(new Set(sc.ticks.map(v=>f.chartTick(v,sc.step))).size,sc.ticks.length);
  for(const v of sc.ticks)assert(Math.abs(f.chartY(v,sc,10,280)-(280-270*(v-sc.min)/(sc.max-sc.min)))<1e-8);
 }
 const vals=[-2,0,3,null],prev=[4,-1,0,1],sc=f.signedChartScale([...vals,...prev]),h=f.barChart(vals,prev,["a","b","c","d"],"kr");
 const bars=[...h.matchAll(/<rect x="[^"]+" y="([^"]+)" width="[^"]+" height="([^"]+)" rx="2"/g)];
 assert.equal(bars.length,3);for(let i=0;i<bars.length;i++){assert(Math.abs(Number(bars[i][1])-Math.min(f.chartY(vals[i],sc,24,272),f.chartY(0,sc,24,272)))<1e-8);assert(Math.abs(Number(bars[i][2])-Math.abs(f.chartY(vals[i],sc,24,272)-f.chartY(0,sc,24,272)))<1e-8);}
 assert(!/NaN|Infinity|height="-/.test(h));
 const dual=f.multiLine([{name:"Heat",unit:"kWh",vals:[1,3,7],color:"blue"},{name:"Temp",unit:"°C",vals:[-8,-2,1],color:"red",axis:"right"}],["a","b","c"]);
 assert(dual.includes("höger, inverterad")&&!/NaN|Infinity/.test(dual));
 assert(!/NaN|Infinity/.test(f.dualLine([{name:"A",vals:[.1],ax:0,color:"red",unit:"kr",dec:2}],["a"],["kr"])));
});
console.log("All "+checks.length+" dashboard regression checks passed.");
