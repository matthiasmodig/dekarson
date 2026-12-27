import test from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync} from "node:crypto";
import {Readable} from "node:stream";
import {activeEnergyQueues,parseEnergySnapshot,createEnergyShadowHandler} from "../preview/energy-shadow-http.mjs";
import {readGoogleSheets} from "../preview/energy-verifier-google.mjs";
import {datasets} from "../preview/energy-verifier.mjs";
import {createNibeCollector,createNibeHandler} from "../preview/nibe-bridge.mjs";

const now=Date.parse("2026-12-27T07:00:00Z");
const period="2026-12-27T06:00:00.000Z",attemptAt="2026-12-27T06:15:00.000Z";
const d=datasets.find(x=>x.id==="v2-235-quarter"),key=d.prefix+period,row=period+";1;2";
const token="a".repeat(64),hash=createHash("sha256").update(token).digest("hex");
const empty=()=>({version:1,legacy:{},v235:{},v236:{}});
const env={
 ENERGY_SHADOW_INGEST_TOKEN_HASH:hash,
 ENERGY_SHADOW_GOOGLE_SERVICE_ACCOUNT:JSON.stringify({client_email:"test@example.invalid",private_key:"mock"}),
 ENERGY_VERIFIER_SHEETS:JSON.stringify(Object.fromEntries(["legacy235","legacy236","v2235","v2236"].map(k=>[k,k.padEnd(30,"x")]))),
 ENERGY_VERIFIER_235_BUFFER:"scratch".padEnd(30,"x"),
};
const logger={info(){},warn(){}};
async function call(handler,path,method="GET",value=undefined,authorization="Bearer "+token){
 const payload=value===undefined?"":JSON.stringify(value);
 const req=Readable.from([Buffer.from(payload)]);req.headers={authorization,"content-length":Buffer.byteLength(payload)};req.method=method;
 let response;const handled=await handler(req,{},new URL("http://test"+path),(_,status,body)=>{response={status,body};});
 return {handled,...response};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test("only unacknowledged, attempt-bound rows select energy sources",()=>{
 const input=empty();input.v235[key]={status:"sent",row,attemptAt};
 input.v235[d.prefix+"2026-12-27T05:30:00.000Z"]={status:"verified",row,attemptAt};
 input.v235[d.prefix+"2026-12-27T05:45:00.000Z"]={status:"blocked",row,attemptAt};
 input.v236["236:v2:quarter:"+period]={status:"sent",row,attemptAt:"invalid"};
 const out=activeEnergyQueues(parseEnergySnapshot(input),now);
 assert.deepEqual([...out.selected],[d.id]);assert.deepEqual(Object.keys(out.active[d.queue]),[key]);
 assert.equal(parseEnergySnapshot({...input,unexpected:true}),null);
});
test("energy routes refuse wrong credentials, missing config, invalid body and unauthorized methods",async()=>{
 let reads=0;
 const handler=createEnergyShadowHandler({env,clock:()=>now,log:logger,readSheets:async()=>{reads++;return{};}});
 assert.equal((await call(handler,"/shadow-ingest","POST",empty(),"Bearer wrong")).status,401);
 assert.equal((await call(handler,"/shadow-ingest","GET")).status,405);
 assert.equal((await call(handler,"/shadow-ingest","POST",{bad:true})).status,400);
 const unconfigured=createEnergyShadowHandler({env:{ENERGY_SHADOW_INGEST_TOKEN_HASH:hash},log:logger});
 assert.equal((await call(unconfigured,"/shadow-ingest","POST",empty())).status,503);
 assert.equal(reads,0);
});
test("empty queue does not read Google, feedback remains fresh",async()=>{
 let reads=0;
 const handler=createEnergyShadowHandler({env,clock:()=>now,log:logger,readSheets:async()=>{reads++;return{};}});
 assert.equal((await call(handler,"/shadow-ingest","POST",empty())).status,202);
 await tick();const feedback=await call(handler,"/shadow-feedback");
 assert.equal(feedback.status,200);assert.deepEqual(feedback.body.feedback,{});assert.equal(reads,0);
});
test("energy source selection preserves verified feedback, cooldown and expiry",async()=>{
 let reads=0,time=now;
 const handler=createEnergyShadowHandler({env,clock:()=>time,log:logger,readSheets:async(e,_f,selected)=>{
  reads++;assert.equal(e.ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT,env.ENERGY_SHADOW_GOOGLE_SERVICE_ACCOUNT);assert.deepEqual([...selected],[d.id]);
  return {[d.id]:{complete:true,rows:[[d.header],[period,1,2]]}};
 }});
 const input=empty();input.v235[key]={status:"sent",row,attemptAt};
 assert.equal((await call(handler,"/shadow-ingest","POST",input)).status,202);
 await tick();const feedback=await call(handler,"/shadow-feedback");
 assert.equal(feedback.status,200);const entry=Object.values(feedback.body.feedback)[0][key];
 assert.equal(entry.status,"verified");assert.equal(entry.row,row);assert.equal(entry.attemptAt,attemptAt);
 assert.equal((await call(handler,"/shadow-ingest","POST",input)).status,429);assert.equal(reads,1);
 time+=900001;assert.equal((await call(handler,"/shadow-feedback")).status,409);
});
test("Google subset reads only the document/tab selected, no token request when none",async()=>{
 const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const config={...env,ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT:JSON.stringify({client_email:"test@example.invalid",private_key:privateKey.export({type:"pkcs8",format:"pem"})})};
 const calls=[];const mock=async(u,o)=>{
  calls.push(u);
  if(u.includes("oauth2.googleapis.com"))return Response.json({access_token:"test-access"});
  assert.ok(u.includes(JSON.parse(env.ENERGY_VERIFIER_SHEETS).v2235));
  if(u.includes("values:batchGet")){
   const ranges=new URL(u).searchParams.getAll("ranges");assert.equal(ranges.length,1);
   return Response.json({valueRanges:[{range:ranges[0],values:[[d.header],[period,1,2]]}]});
  }
  return Response.json({sheets:[{properties:{title:d.tab,gridProperties:{rowCount:100,columnCount:d.width}}}]});
 };
 assert.deepEqual(await readGoogleSheets(config,mock,new Set()),{});assert.equal(calls.length,0);
 const result=await readGoogleSheets(config,mock,new Set([d.id]));
 assert.equal(result[d.id].complete,true);assert.equal(Object.keys(result).length,1);assert.equal(calls.length,3);
});
const nibeEnv={MYUPLINK_CLIENT_ID:"mock-id",MYUPLINK_CLIENT_SECRET:"mock-secret",NIBE_BRIDGE_TOKEN:"b".repeat(48)};
function nibeMock({time=()=>now}={}){
 const calls=[];let failure=null;
 const fetcher=async(u,opts)=>{
  calls.push({url:u,method:opts.method||"GET"});assert.equal(opts.redirect,"error");
  if(u.endsWith("/oauth/token"))return Response.json({access_token:"mock-token",expires_in:3600});
  assert.equal(opts.headers.Authorization,"Bearer mock-token");
  if(u.includes("/systems/me"))return Response.json({systems:[{devices:[{deviceId:"device:1"}]}]});
  if(failure)return new Response("",{status:failure.status,headers:failure.headers||{}});
  return Response.json(Array.from({length:20},(_,i)=>({parameterId:i+1,parameterName:"Point",value:i,strVal:String(i),parameterUnit:"°C",timestamp:new Date(time()).toISOString()})));
 };
 return {fetcher,calls,fail:f=>{failure=f;}};
}
test("NIBE bridge uses on-demand single-flight, cached auth and device discovery",async()=>{
 let time=now;const m=nibeMock({time:()=>time}),collect=createNibeCollector({env:nibeEnv,fetcher:m.fetcher,clock:()=>time,log:logger});
 assert.equal(m.calls.length,0);
 const snapshots=await Promise.all([collect(),collect(),collect()]);assert.equal(snapshots[0].points.length,20);
 assert.equal(m.calls.length,3);assert.equal(snapshots[1].collectedAt,snapshots[0].collectedAt);
 time+=30000;await collect();assert.equal(m.calls.length,3);
 time+=30000;await collect();assert.equal(m.calls.length,4);assert.ok(m.calls.at(-1).url.includes("/v3/devices/device:1/points"));
 assert.equal(m.calls.filter(c=>c.url.includes("systems/me")).length,1);
 time=now+3600001;await collect();assert.equal(m.calls.filter(c=>c.url.includes("systems/me")).length,2);
});
test("NIBE cached measurements expire, failures respect upstream backoff",async()=>{
 let time=now;const m=nibeMock({time:()=>time}),collect=createNibeCollector({env:nibeEnv,fetcher:m.fetcher,clock:()=>time,log:logger});
 const first=await collect();m.fail({status:429,headers:{"retry-after":"360"}});
 time+=60000;assert.equal((await collect()).collectedAt,first.collectedAt);assert.equal(m.calls.length,4);
 time+=121000;assert.equal(await collect(),null);assert.equal(m.calls.length,4);
 time=now+420001;await collect();assert.equal(m.calls.length,5);
});
test("NIBE bridge never fetches on unauthenticated or non-GET traffic",async()=>{
 let calls=0;const handler=createNibeHandler({env:nibeEnv,collector:async()=>{calls++;return{collectedAt:new Date(now).toISOString(),points:[]};}});
 assert.equal((await call(handler,"/api/private/nibe-snapshot","GET")).status,401);
 assert.equal((await call(handler,"/api/private/nibe-snapshot","POST",undefined,"Bearer "+nibeEnv.NIBE_BRIDGE_TOKEN)).status,405);
 assert.equal(calls,0);
 assert.equal((await call(handler,"/api/private/nibe-snapshot","GET",undefined,"Bearer "+nibeEnv.NIBE_BRIDGE_TOKEN)).status,200);
 assert.equal(calls,1);
});
test("energy incomplete source never authorizes feedback",async()=>{
 const handler=createEnergyShadowHandler({env,clock:()=>now,log:logger,readSheets:async()=>({[d.id]:{complete:false,rows:[[d.header],[period,1,2]]}})});
 const input=empty();input.v235[key]={status:"sent",row,attemptAt};
 assert.equal((await call(handler,"/shadow-ingest","POST",input)).status,202);
 await tick();const feedback=await call(handler,"/shadow-feedback");assert.equal(feedback.status,200);assert.deepEqual(feedback.body.feedback,{});
});
test("legacy scratch only copies selected tab and deletes only its own temporary copy",async()=>{
 const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const config={...env,ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT:JSON.stringify({client_email:"test@example.invalid",private_key:privateKey.export({type:"pkcs8",format:"pem"})})};
 const legacy=datasets.find(x=>x.id==="legacy235-quarter"),sourceId=JSON.parse(env.ENERGY_VERIFIER_SHEETS).legacy235,bufferId=env.ENERGY_VERIFIER_235_BUFFER;
 const actions=[];const mock=async(u,o)=>{
  const url=new URL(u),method=o.method||"GET";
  if(url.hostname==="oauth2.googleapis.com")return Response.json({access_token:"test-access"});
  if(url.pathname.endsWith(":copyTo")){
   assert.ok(url.pathname.includes(sourceId+"/sheets/235030"));assert.equal(method,"POST");actions.push("copy-quarter");
   assert.deepEqual(JSON.parse(o.body),{destinationSpreadsheetId:bufferId});
   return Response.json({sheetId:12345,title:"TEMP",gridProperties:{rowCount:100,columnCount:legacy.width}});
  }
  if(url.pathname.endsWith(":batchUpdate")){
   assert.ok(url.pathname.includes(bufferId));assert.equal(method,"POST");actions.push("cleanup");
   assert.deepEqual(JSON.parse(o.body),{requests:[{deleteSheet:{sheetId:12345}}]});return Response.json({});
  }
  if(url.pathname.endsWith("/values:batchGet")){
   assert.ok(url.pathname.includes(bufferId));const ranges=url.searchParams.getAll("ranges");assert.equal(ranges.length,1);assert.match(ranges[0],/^'TEMP'!/);
   return Response.json({valueRanges:[{range:ranges[0],values:[[legacy.header]]}]});
  }
  if(url.pathname.includes(sourceId))return Response.json({sheets:[{properties:{sheetId:235030,title:legacy.tab,gridProperties:{rowCount:100,columnCount:legacy.width}}}]});
  if(url.pathname.includes(bufferId)){
   if(url.searchParams.get("fields").includes("sheetId"))return Response.json({sheets:[{properties:{sheetId:85796992}},{properties:{sheetId:853005022}}]});
   return Response.json({sheets:[{properties:{title:"TEMP",gridProperties:{rowCount:100,columnCount:legacy.width}}}]});
  }
  throw Error("Unexpected request");
 };
 const result=await readGoogleSheets(config,mock,new Set([legacy.id]));
 assert.equal(result[legacy.id].complete,true);assert.deepEqual(actions,["copy-quarter","cleanup"]);
});
