import assert from "node:assert/strict";
import {buildTodayReport,buildYesterdayReport} from "../preview/report-engine.mjs";
const dayRows=(start,count)=>Array.from({length:count},(_,i)=>{
 const t=new Date(Date.parse(start)+i*900000).toISOString();
 return [t,new Date(Date.parse(t)+900000).toISOString(),1,2,2,15,0.5,0.3,0.1,0.05,0.05];
});
const yesterday=dayRows("2026-12-19T23:00:00.000Z",96);
const today=dayRows("2026-12-20T23:00:00.000Z",52);
const now="2026-12-21T12:00:00.000Z";
const all=[...yesterday,...today];
const daily=buildYesterdayReport({now,quarters:all});
assert.equal(daily.property,"235");
assert.equal(daily.day,"2026-12-20");
assert.equal(daily.energy.expected,96);
assert.equal(daily.energy.found,96);
assert.equal(daily.energy.complete,true);
assert.equal(daily.energy.totalKwh,96);
const vpRows=all.map(r=>[r[0],r[1],1,2,2,5,null,null,null,null,null,null,15]);
const weathered=buildYesterdayReport({now,quarters:yesterday,vpQuarters:vpRows.slice(0,96)});
assert.equal(weathered.energy.weatherComplete,true);
assert.equal(weathered.energy.degreeDays,12);
assert.equal(weathered.energy.kwhPerGd,4);
const live=buildTodayReport({now,quarters:all});
assert.equal(live.current.expected,52);
assert.equal(live.current.totalKwh,52);
assert.equal(live.previous.expected,52);
assert.equal(live.previous.totalKwh,52);
assert.equal(live.current.complete,true);
const offGrid=[...yesterday];offGrid[0]=[new Date(Date.parse(offGrid[0][0])+1000).toISOString(),offGrid[0][1],...offGrid[0].slice(2)];
const invalid=buildYesterdayReport({now,quarters:offGrid});
assert.equal(invalid.energy.complete,false);
assert.equal(invalid.energy.missing,1);
const broken=buildYesterdayReport({now,quarters:yesterday.slice(1)});
assert.equal(broken.energy.complete,false);
assert.equal(broken.energy.missing,1);
console.log("Daily report engine tests passed.");

import {buildRepairPlan} from "../preview/repair-engine.mjs";
const plan=buildRepairPlan({now:"2026-12-21T12:00:00.000Z",rawHistory:{quarters:{"2026-12-19T23:00:00.000Z":{minutes:15,negativeMinutes:0,total:1,heat:0.4,house:0.3,ev:0.2,other:0.1}}},archive:{},queue:{},priceHistory:{quarters:{"2026-12-19T23:00:00.000Z":{rate235:2.1,quality:"test"}}},exportedRows:[]});
assert.equal(plan.property,"235");
assert.equal(plan.expected,96);
assert.equal(plan.candidates.length,1);
assert.equal(plan.candidates[0].status,"recoverable-candidate");
assert.equal(plan.writePerformed,false);
const bad=buildRepairPlan({now:"2026-12-21T12:00:00.000Z",rawHistory:{quarters:{"2026-12-19T23:00:00.000Z":{minutes:14,negativeMinutes:0,total:1,heat:0.4,house:0.3,ev:0.2,other:0.1}}},archive:{},queue:{},priceHistory:{quarters:{"2026-12-19T23:00:00.000Z":{rate235:2.1,quality:"test"}}},exportedRows:[]});
assert.equal(bad.candidates.length,0);
assert.equal(bad.missing[0].status,"needs-review");
console.log("Energy repair planner tests passed.");

const priceQuarter=(base=2.1)=>({base,rate235:base+0.448,quality:"Tibber Homey – timprisbaserad uppskattning",observedAt:"2026-12-20T11:00:00.000Z"});
const priceRecovery=buildRepairPlan({now:"2026-12-21T12:00:00.000Z",rawHistory:{quarters:{"2026-12-20T11:30:00.000Z":{minutes:15,negativeMinutes:0,total:1,heat:0.4,house:0.3,ev:0.2,other:0.1}}},archive:{},queue:{},priceHistory:{quarters:{"2026-12-20T11:00:00.000Z":priceQuarter(),"2026-12-20T11:15:00.000Z":priceQuarter(),"2026-12-20T11:45:00.000Z":priceQuarter()}},exportedRows:[]});
assert.equal(priceRecovery.priceCandidates.length,1);
assert.equal(priceRecovery.priceCandidates[0].timestamp,"2026-12-20T11:30:00.000Z");
assert.equal(priceRecovery.priceCandidates[0].inferredPrice.rate235,2.548);
assert.equal(priceRecovery.writePerformed,false);
const waiting=buildRepairPlan({now:"2026-12-21T12:00:00.000Z",rawHistory:{quarters:{"2026-12-20T11:30:00.000Z":{minutes:15,negativeMinutes:0,total:1,heat:0.4,house:0.3,ev:0.2,other:0.1}}},archive:{},queue:{"235:quarter:2026-12-20T11:30:00.000Z":{status:"sent",row:["a","2026-12-20T11:30:00.000Z","15","1","0.4","0.3","0.2","0.1",...Array(10).fill("0"),"0","2.1",...Array(7).fill("0"),"test"].join(";")}},priceHistory:{quarters:{}},exportedRows:[]});
assert.equal(waiting.awaitingVerification.length,1);
assert.equal(waiting.awaitingVerification[0].status,"awaiting-verification");
console.log("Energy repair recovery classification tests passed.");

// Regression: the real Homey export schema has negativeMinutes at field 18.
// A non-zero value is an audit metric, not a missing-data condition.
const realQuarter="2026-12-20T22:30:00.000Z";
const realExportRow=["2026-12-20T22:45:23.949Z",realQuarter,"15","0.16119462","0.12312329","0.03807133","0","0","0","0","0.03939168","0.03236952","0.03336952","0.01799258","0","0","0","0","4.98868333","2.098","0.33818631","0.07987365","0","0","0","0","0","Tibber Homey – timprisbaserad uppskattning"].join(";");
const actualAudit=buildRepairPlan({
 now:"2026-12-21T12:00:00.000Z",
 rawHistory:{quarters:{}},
 archive:{["235:v2:quarter:"+realQuarter]:["2026-12-20T22:45:23.949Z",realQuarter,15,0.16119462,0.12312329,0.03807133,0,0,0,0,0.03939168,0.03236952,0.03336952,0.01799258,0,0,0,0,4.98868333,2.098,0.33818631,0.07987365,0,0,0,0,0,"Tibber Homey – timprisbaserad uppskattning"]},
 queue:{["235:quarter:"+realQuarter]:{status:"verified",row:realExportRow}},
 priceHistory:{quarters:{[realQuarter]:{rate235:2.098,quality:"Tibber Homey – timprisbaserad uppskattning"}}},
 exportedRows:[]
});
assert.equal(actualAudit.expected,96);
assert.equal(actualAudit.counts["already-exported"],1);
assert.equal(actualAudit.missing.some(x=>x.timestamp===realQuarter),false);
assert.equal(actualAudit.writePerformed,false);
// Raw source also remains eligible when negative household energy was audited.
const negativeHouse=buildRepairPlan({
 now:"2026-12-21T12:00:00.000Z",
 rawHistory:{quarters:{"2026-12-20T22:30:00.000Z":{minutes:15,negativeMinutes:4.9,total:0.1,heat:0.12,house:-0.02,ev:0,other:0}}},
 archive:{},queue:{},
 priceHistory:{quarters:{"2026-12-20T22:30:00.000Z":{rate235:2.098,quality:"Tibber Homey – test"}}}
});
assert.equal(negativeHouse.candidates.length,1);
console.log("Real Homey audit-schema regression tests passed.");

// An archive is an export snapshot, not an independent raw source for re-export.
const archiveOnly=buildRepairPlan({
 now:"2026-12-21T12:00:00.000Z",
 rawHistory:{quarters:{}},
 archive:{["235:v2:quarter:"+realQuarter]:["2026-12-20T22:45:23.949Z",realQuarter,15,0.16119462,0.12312329,0.03807133,0,0,0,0,0.03939168,0.03236952,0.03336952,0.01799258,0,0,0,0,4.98868333,2.098,0.33818631,0.07987365,0,0,0,0,0,"Tibber Homey – timprisbaserad uppskattning"]},
 queue:{},priceHistory:{quarters:{[realQuarter]:{rate235:2.098,quality:"Tibber Homey – test"}}}
});
assert.equal(archiveOnly.candidates.length,0);
assert.equal(archiveOnly.missing.find(x=>x.timestamp===realQuarter).reason,"archive-without-queue-audit");
console.log("Archive-only no-reexport guard tests passed.");

const v2Timestamp="2026-12-20T22:30:00.000Z";
const v2Row=[
 v2Timestamp,"2026-12-20T22:45:00.000Z","0,16119462","0,33818631","2,09800000","15,00000000",
 "0,12312329","0,03807133","0,00000000","0,00000000","0,00000000",
 "0,12312329","0,03807133","0,00000000","0,00000000","0,00000000",
 "Homey 235 v2","2026-12-20T22:45:23.949Z","4,98868333","0,00000000","0,00000000",
 "0,00000000","0,00000000","0,00000000","0,00000000","0,00000000","0,00000000","","Tibber Homey – timprisbaserad uppskattning"
].join(";");
const v2Verified=buildRepairPlan({
 now:"2026-12-21T12:00:00.000Z",
 rawHistory:{quarters:{}},
 archive:{["235:v2:quarter:"+v2Timestamp]:v2Row.split(";")},
 queue:{["235:v2:quarter:"+v2Timestamp]:{status:"verified",row:v2Row}},
 priceHistory:{quarters:{[v2Timestamp]:{rate235:2.098,quality:"Tibber Homey – timprisbaserad uppskattning"}}}
});
assert.equal(v2Verified.counts["already-exported"],1);
assert.equal(v2Verified.missing.some(x=>x.timestamp===v2Timestamp),false);
assert.equal(v2Verified.writePerformed,false);
console.log("V2 export queue/archive validation tests passed.");

