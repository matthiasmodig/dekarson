import test from "node:test";
import assert from "node:assert/strict";
import {normalizeClimateSnapshot,verifyClimateSnapshot} from "./climate-verifier.mjs";
const t="2026-12-24T00:00:00.000Z", now=Date.parse(t)+900000;
const source="Homey komfortsimulering";
const th=["Tid UTC","Rum","Temperatur °C"], dh=["Tid UTC","Önskat steg","Verkligt steg","Viktad avvikelse °C","Datatäckning %","Orsak","Källa","Simulerad korrigering","Rå historik JSON"];
const temp=[t,"hall",21,"","","",source];
const decision=[t,"","",0,100,"test",source,0,JSON.stringify({t:Date.parse(t),correction:0,sensorKey:"[[1,2]]"})];
const snap=normalizeClimateSnapshot({version:1,id:"test",rows:{temperatures:[temp],decisions:[decision]}},now);
const read=(ts=[temp],ds=[decision],complete=true)=>({temperatures:{complete,rows:[th,...ts]},decisions:{complete,rows:[dh,...ds]}});
test("exact match",()=>assert.equal(verifyClimateSnapshot(snap,read(),now).counts.verified,2));
test("JSON formatting is not a conflict",()=>{const d=[...decision];d[8]=JSON.stringify({sensorKey:"[ [1,2] ]",correction:0,t:Date.parse(t)});assert.equal(verifyClimateSnapshot(snap,read([temp],[d]),now).counts.verified,2)});
test("changed sensor value is a conflict",()=>{const d=[...decision];d[8]=JSON.stringify({t:Date.parse(t),correction:0,sensorKey:"[[1,3]]"});assert.equal(verifyClimateSnapshot(snap,read([temp],[d]),now).counts.conflict,1)});
test("missing and duplicate are distinct",()=>{const r=verifyClimateSnapshot(snap,read([], [decision,decision]),now);assert.equal(r.counts.absent,1);assert.equal(r.counts.duplicate,1)});
test("incomplete read never proves absence",()=>assert.equal(verifyClimateSnapshot(snap,read([],[],false),now).counts.unavailable,2));
test("duplicate snapshot keys rejected",()=>assert.equal(normalizeClimateSnapshot({version:1,id:"test",rows:{temperatures:[temp,temp],decisions:[]}},now),null));

import {createHash} from "node:crypto";
test("bind both receipt types to the original wire row",()=>{
 const slot=Date.parse(t)/900000+":hall";
 const hash=createHash("sha256").update(t+";hall;21;;;;"+source).digest("hex");
 assert.equal(verifyClimateSnapshot(snap,read(),now).proofs[slot],"+"+hash);
 assert.equal(verifyClimateSnapshot(snap,read([]),now).proofs[slot],"-"+hash);
 for(const dataset of [read([temp,temp]),read([[t,"hall",19]]),read([],[],false)])
  assert.equal(verifyClimateSnapshot(snap,dataset,now).proofs[slot],undefined);
});
test("96 quarters fit in a Homey receipt even when all are missing",()=>{
 const rows={temperatures:[],decisions:[]};
 for(let i=0;i<96;i++){
  const at=new Date(now-(i+1)*900000).toISOString();
  for(const room of ["hall","allrum","kok","sovrum","sov2","sov3","matplats"])rows.temperatures.push([at,room,...temp.slice(2)]);
  rows.decisions.push([at,...decision.slice(1,8),JSON.stringify({t:Date.parse(at),correction:0})]);
 }
 const full=normalizeClimateSnapshot({version:1,id:"day",rows},now);
 for(const ds of [read([],[]),read(rows.temperatures,rows.decisions)]){
  const report=verifyClimateSnapshot(full,ds,now);
  assert.equal(Object.keys(report.proofs).length,768);
  assert.ok(JSON.stringify(report).length<80000);
 }
});
