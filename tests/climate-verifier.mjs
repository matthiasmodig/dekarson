import assert from "node:assert/strict";
import {normalizeClimateSnapshot,verifyClimateSnapshot} from "../preview/climate-verifier.mjs";
const now=Date.parse("2026-01-02T01:00:00Z"),t="2026-01-02T00:00:00.000Z",raw=JSON.stringify({t:Date.parse(t),correction:-2}),temp=[t,"hall",21,"","","","Homey komfortsimulering"],decision=[t,"","",1,100,"test","Homey komfortsimulering",-2,raw];
const snap=normalizeClimateSnapshot({version:1,id:"test_1",rows:{temperatures:[temp],decisions:[decision]}},now);assert(snap);
const head=["Tid UTC","Rum","Temperatur °C"],dhead=["Tid UTC","Önskat steg","Verkligt steg","Viktad avvikelse °C","Datatäckning %","Orsak","Källa","Simulerad korrigering","Rå historik JSON"];
const read=(rows,complete=true)=>({temperatures:{complete,rows:[head,...rows]},decisions:{complete:true,rows:[dhead,decision]}});
let a=verifyClimateSnapshot(snap,read([temp]),now);assert.equal(a.counts.verified,2);
a=verifyClimateSnapshot(snap,read([]),now);assert.equal(a.missing.length,1);assert.equal(a.counts.absent,1);
a=verifyClimateSnapshot(snap,read([temp,temp]),now);assert.equal(a.counts.duplicate,1);assert.equal(a.missing.length,0);
a=verifyClimateSnapshot(snap,read([[t,"hall",22,"","","","Homey komfortsimulering"]]),now);assert.equal(a.counts.conflict,1);
a=verifyClimateSnapshot(snap,read([],false),now);assert.equal(a.counts.unavailable,1);assert.equal(a.missing.length,0);
a=verifyClimateSnapshot(snap,read([["invalid","hall"]]),now);assert.equal(a.counts.unavailable,1);
assert.equal(normalizeClimateSnapshot({version:1,id:"dupe",rows:{temperatures:[temp,temp],decisions:[]}},now),null);
assert.equal(normalizeClimateSnapshot({version:1,id:"wrong",rows:{temperatures:[[t,"unknown",21,"","","","Homey komfortsimulering"]],decisions:[]}},now),null);
assert.equal(normalizeClimateSnapshot({version:1,id:"future",rows:{temperatures:[temp],decisions:[]}},Date.parse(t)),null);
const tk="temp:"+t+":hall",dk="decision:"+t;
for(const [label,dataset,expected] of [
 ["exact",read([temp]),[tk,dk]],
 ["absent",read([]),[dk]],
 ["duplicate",read([temp,temp]),[dk]],
 ["conflict",read([[t,"hall",22,"","","","Homey komfortsimulering"]]),[dk]],
 ["incomplete",read([],false),[dk]],
 ["invalid",read([["invalid","hall"]]),[dk]]
]){
 const report=verifyClimateSnapshot(snap,dataset,now);
 assert.deepEqual(report.verifiedKeys,expected,label);
 assert.equal(report.verifiedKeys.length,report.counts.verified,label);
}
const old=new Date(now-6*86400000).toISOString();
const oldTemp=[old,"hall",21,"","","","Homey komfortsimulering"];
const historical=normalizeClimateSnapshot({version:1,id:"historical",rows:{temperatures:[oldTemp],decisions:[]}},now);
assert(historical);
assert.deepEqual(verifyClimateSnapshot(historical,read([oldTemp]),now).verifiedKeys,["temp:"+old+":hall"]);
console.log("Climate verifier: exact match, absent, duplicate, conflict, unavailable, invalid target and payload checks passed.");
