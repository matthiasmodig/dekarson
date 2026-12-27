import assert from "node:assert/strict";
import {normalizeClimateSnapshot,verifyClimateSnapshot} from "../preview/climate-verifier.mjs";
const now=Date.parse("2026-01-02T01:00:00Z"),t="2026-01-02T00:00:00.000Z",raw=JSON.stringify({t:Date.parse(t),correction:-2}),temp=[t,"hall",21,"","","","Homey komfortsimulering"],decision=[t,"","",1,100,"test","Homey komfortsimulering",-2,raw];
const snap=normalizeClimateSnapshot({version:1,id:"test_1",rows:{temperatures:[temp],decisions:[decision]}},now);assert(snap);
const head=["Tid UTC","Rum","Temperatur °C"],dhead=["Tid UTC","Önskat steg","Verkligt steg","Viktad avvikelse °C","Datatäckning %","Orsak","Källa","Simulerad korrigering","Rå historik JSON"];
const read=(rows,complete=true)=>({temperatures:{complete,rows:[head,...rows]},decisions:{complete:true,rows:[dhead,decision]}});
const missingCount=r=>Object.values(r.proofs).filter(v=>v.startsWith("-")).length;
let a=verifyClimateSnapshot(snap,read([temp]),now);assert.equal(a.counts.verified,2);
a=verifyClimateSnapshot(snap,read([]),now);assert.equal(missingCount(a),1);assert.equal(a.counts.absent,1);
a=verifyClimateSnapshot(snap,read([temp,temp]),now);assert.equal(a.counts.duplicate,1);assert.equal(missingCount(a),0);
a=verifyClimateSnapshot(snap,read([[t,"hall",22,"","","","Homey komfortsimulering"]]),now);assert.equal(a.counts.conflict,1);
a=verifyClimateSnapshot(snap,read([],false),now);assert.equal(a.counts.unavailable,1);assert.equal(missingCount(a),0);
a=verifyClimateSnapshot(snap,read([["invalid","hall"]]),now);assert.equal(a.counts.unavailable,1);
assert.equal(normalizeClimateSnapshot({version:1,id:"dupe",rows:{temperatures:[temp,temp],decisions:[]}},now),null);
assert.equal(normalizeClimateSnapshot({version:1,id:"wrong",rows:{temperatures:[[t,"unknown",21,"","","","Homey komfortsimulering"]],decisions:[]}},now),null);
assert.equal(normalizeClimateSnapshot({version:1,id:"future",rows:{temperatures:[temp],decisions:[]}},Date.parse(t)),null);
console.log("Climate verifier: exact match, absent, duplicate, conflict, unavailable, invalid target and payload checks passed.");

