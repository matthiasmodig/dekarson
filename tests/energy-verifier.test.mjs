import assert from "node:assert/strict";
import {generateKeyPairSync} from "node:crypto";
import {datasets,queueFromVariables,verifySnapshot} from "../preview/energy-verifier.mjs";
import {verifierConfigured,runGoogleShadow} from "../preview/energy-verifier-google.mjs";
const now=Date.parse("2026-12-19T10:00:00Z");
const attemptAt="2026-12-19T08:00:00.000Z";
const period="2026-12-18T14:15:00.000Z",exp="2026-12-18T14:30:01.000Z";
const d=datasets.find(x=>x.id==="legacy235-quarter"),key=d.prefix+period;
const row=[exp,period,"15,00000000","0,56341234","",0,"Mätning"].join(";");
const q={status:"sent",row,attemptAt};
const sheetRow=[exp,period,15,0.56341234,"",0,"Mätning"];
const check=(rows,item=q,complete=true)=>verifySnapshot({[d.queue]:{[key]:item}},{[d.id]:{rows:[[d.header],...rows],complete}},{now,includeDetails:true}).details[0].status;
assert.equal(check([sheetRow]),"verified");
assert.equal(check([["2026-12-18T14:30:06.000Z",...sheetRow.slice(1)]]),"verifiedPayload");
assert.equal(check([sheetRow,sheetRow]),"duplicate");
assert.equal(check([[...sheetRow.slice(0,3),0.563,...sheetRow.slice(4)]]),"conflict");
assert.equal(check([[...sheetRow.slice(0,4),0,...sheetRow.slice(5)]]),"conflict");
assert.equal(check([]),"absent");
assert.equal(check([],q,false),"unavailable");
assert.equal(check([["bad period"]]),"unavailable");
assert.equal(check([],{...q,attemptAt:"2026-12-19T09:55:00.000Z"}),"pending");
assert.equal(check([],{status:"blocked"}),"blocked");
assert.equal(check([],{status:"verified",rowHash:"0123abcd"}),"archived");
assert.equal(check([],{...q,row:"bad"}),"invalid");
assert.equal(verifySnapshot({[d.queue]:{[key]:q}},{[d.id]:{rows:[["Wrong header"]],complete:true}},{now,includeDetails:true}).details[0].status,"unavailable");
const day=datasets.find(x=>x.id==="v2-235-day"),dq={status:"sent",attemptAt,row:"2026-12-16;2026-12-15T23:00:00.000Z;2026-12-16T23:00:00.000Z;33,53393472"};
assert.equal(verifySnapshot({[day.queue]:{[day.prefix+"2026-12-16"]:dq}},{[day.id]:{rows:[[day.header],[46372,"2026-12-15T23:00:00.000Z","2026-12-16T23:00:00.000Z",33.53393472]],complete:true}},{now,includeDetails:true}).details[0].status,"verified");
const h=datasets.find(x=>x.id==="legacy236-hour"),hk=h.prefix+"2026-12-12T13:00:00.000Z",hr=["2026-12-12T13:03:04.201Z","12-12-2026","14:03","3,498",3498].join(";");
assert.equal(verifySnapshot({[h.queue]:{[hk]:{status:"sent",attemptAt,row:hr}}},{[h.id]:{complete:true,rows:[[h.header],["2026-12-12T13:03:04.201Z",46368,"14:03",3.498,3498]]}},{now,includeDetails:true}).details[0].status,"verified");
const autumn=h.prefix+"2026-10-25T00:00:00.000Z",ah="2026-10-25T00:03:00.000Z;25-10-2026;02:03;3";
assert.equal(verifySnapshot({[h.queue]:{[autumn]:{status:"sent",attemptAt,row:ah}}},{[h.id]:{complete:true,rows:[[h.header],["2026-10-25T00:03:00.000Z",46320,"02:03",3]]}},{now,includeDetails:true}).details[0].status,"conflict");
assert.equal(verifierConfigured({}),false);
assert.deepEqual(queueFromVariables({result:{a:{name:d.queue,value:JSON.stringify({[key]:q})}}})[d.queue][key],q);
const absentConfig=await runGoogleShadow({upstream:"https://preview.invalid",session:"test",env:{},fetcher:()=>{throw Error("must not call")}});
assert.equal(absentConfig.status,503);
// Mock all remote reads, confirm least-privilege scope and that no write calls occur.
const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const env={
 ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT:JSON.stringify({client_email:"test@example.invalid",private_key:privateKey.export({type:"pkcs8",format:"pem"})}),
 ENERGY_VERIFIER_SHEETS:JSON.stringify(Object.fromEntries(["legacy235","legacy236","v2235","v2236"].map(k=>[k,k.padEnd(30,"x")])))
};
const calls=[];
const response=x=>new Response(JSON.stringify(x),{status:200,headers:{"Content-Type":"application/json"}});
const mock=async(u,o)=>{
 calls.push([String(u),o.method||"GET"]);
 if(u==="https://oauth2.googleapis.com/token"){
  const jwt=o.body.get("assertion"),payload=JSON.parse(Buffer.from(jwt.split(".")[1],"base64url").toString("utf8"));
  assert.equal(payload.scope,"https://www.googleapis.com/auth/spreadsheets.readonly");
  return response({access_token:"test-access"});
 }
 if(u==="https://preview.invalid/api/manager/logic/variable/")return response({a:{name:d.queue,value:JSON.stringify({[key]:q})}});
 const url=new URL(u);
 assert.equal(url.hostname,"sheets.googleapis.com");
 assert.equal(o.headers.Authorization,"Bearer test-access");
 const doc=url.pathname.split("/")[3];
 const defs=datasets.filter(x=>doc.startsWith(x.document));
 if(url.pathname.endsWith("/values:batchGet")){
  const ranges=url.searchParams.getAll("ranges");assert.equal(ranges.length,defs.length);
  return response({valueRanges:ranges.map((range,i)=>({range,values:[[defs[i].header],...(defs[i].id===d.id?[sheetRow]:[])]}))});
 }
 return response({sheets:defs.map(x=>({properties:{title:x.tab,gridProperties:{rowCount:1000,columnCount:60}}}))});
};
const report=await runGoogleShadow({upstream:"https://preview.invalid",session:"test-session",env,fetcher:mock});
assert.equal(report.status,200);assert.equal(report.body.totals.verified,1);assert.equal(report.body.mode,"shadow-read-only");
assert.equal(calls.filter(x=>x[1]!=="GET").length,1);assert.equal(calls.find(x=>x[1]!=="GET")[0],"https://oauth2.googleapis.com/token");
assert.equal(JSON.stringify(report).includes("test-access"),false);assert.equal(JSON.stringify(report).includes(row),false);
console.log("Energy export shadow verifier tests passed.");
