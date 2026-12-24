import assert from "node:assert/strict";
import {planTemperatureRecovery,recoveredSource} from "../preview/climate-recovery.mjs";
const t="2026-12-24T00:00:00.000Z",ms=Date.parse(t),now=ms+3600000;
const header=["Tid UTC","Rum","Temperatur °C"];
const samples=[23,24,25].map((v,i)=>({t:new Date(ms+i*300000).toISOString(),v}));
const args={archive:{complete:true,rows:[header]},missingQuarters:[t,t],readings:{allrum:samples},now};
const plan=planTemperatureRecovery(args);
assert.equal(plan.candidates.length,1);assert.equal(plan.blocked.length,6);
assert.deepEqual(plan.candidates[0].row,[t,"allrum",24,"","","",recoveredSource]);
assert.equal(plan.writePerformed,false);
assert.equal(planTemperatureRecovery({...args,archive:{complete:true,rows:[header,[t,"allrum",22]]}}).candidates.length,0);
for(const invalid of [samples.slice(0,2),[...samples,samples[0]],samples.map(x=>({...x,v:null})),samples.map(x=>({...x,v:41}))]){
 assert.equal(planTemperatureRecovery({...args,readings:{allrum:invalid}}).candidates.length,0);
}
assert.throws(()=>planTemperatureRecovery({...args,archive:{complete:false,rows:[header]}}));
assert.throws(()=>planTemperatureRecovery({...args,now:ms+600000}));
console.log("Climate recovery planner tests passed");

const {normalizeClimateSnapshot,verifyClimateSnapshot}=await import("../preview/climate-verifier.mjs");
const recovery={version:1,id:"climate-recovery-test",rows:{temperatures:[plan.candidates[0].row],decisions:[]}};
assert.equal(normalizeClimateSnapshot(recovery,ms+3600000),null);
const normalized=normalizeClimateSnapshot(recovery,ms+7200000);
assert.ok(normalized);
assert.equal(normalizeClimateSnapshot({...recovery,id:"climate-original-test"},ms+7200000),null);
const read={temperatures:{complete:true,rows:[header]},decisions:{complete:true,rows:[["Tid UTC","Önskat steg","Verkligt steg","Viktad avvikelse °C","Datatäckning %","Orsak","Källa","Simulerad korrigering","Rå historik JSON"]]}};
assert.equal(verifyClimateSnapshot(normalized,read,ms+7200000).counts.absent,1);
read.temperatures.rows.push(plan.candidates[0].row);
assert.equal(verifyClimateSnapshot(normalized,read,ms+7200000).counts.verified,1);
read.temperatures.rows[1]=[t,"allrum",24,"","","","Homey komfortsimulering"];
assert.equal(verifyClimateSnapshot(normalized,read,ms+7200000).counts.conflict,1);
console.log("Recovery receipt isolation tests passed");

const {recoveryAuthorization}=await import("../preview/climate-recovery-authorization.mjs");
const at=ms+7200000,submittedAt=new Date(at-1000).toISOString();
read.temperatures.rows=[header];
const absentReceipt=verifyClimateSnapshot(normalized,read,at);
const authorization={snapshot:normalized,receipt:absentReceipt,submittedAt,now:at};
assert.equal(recoveryAuthorization(authorization).write.length,1);
read.temperatures.rows.push(plan.candidates[0].row);
const verifiedReceipt=verifyClimateSnapshot(normalized,read,at);
assert.equal(recoveryAuthorization({...authorization,receipt:verifiedReceipt}).write.length,0);
assert.equal(recoveryAuthorization({...authorization,receipt:verifiedReceipt}).verified.length,1);
assert.throws(()=>recoveryAuthorization({...authorization,now:at+300001}));
assert.throws(()=>recoveryAuthorization({...authorization,originalKeys:[plan.candidates[0].key]}));
assert.throws(()=>recoveryAuthorization({...authorization,receipt:{...absentReceipt,proofs:{}}}));
assert.throws(()=>recoveryAuthorization({...authorization,receipt:{...absentReceipt,id:"wrong"}}));
assert.throws(()=>recoveryAuthorization({...authorization,receipt:{...absentReceipt,counts:{...absentReceipt.counts,conflict:1}}}));
console.log("Recovery write authorization tests passed");
