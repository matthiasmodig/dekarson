import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { normalizeClimateSnapshot, verifyClimateSnapshot } from "./preview/climate-verifier.mjs";
import { createEnergyShadowHandler } from "./preview/energy-shadow-http.mjs";
import { createNibeHandler } from "./preview/nibe-bridge.mjs";
const handleEnergy=createEnergyShadowHandler(),handleNibe=createNibeHandler();
let climateRunning=null,climateReport=null,climateLast=0;
const common={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"};
function json(res,status,body){res.writeHead(status,{...common,"Content-Type":"application/json; charset=utf-8"});res.end(JSON.stringify(body));}
export function shadowAuthorized(header,env=process.env){
 const hash=env.CLIMATE_TOKEN_HASH||"";
 const token=String(header||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 return !!(token&&/^[a-f0-9]{64}$/.test(hash)&&timingSafeEqual(createHash("sha256").update(token).digest(),Buffer.from(hash,"hex")));
}
async function snapshotBody(req){
 const max=2*1024*1024,length=Number(req.headers["content-length"]||0);
 if(!Number.isFinite(length)||length<0||length>max)throw Error("size");
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>max)throw Error("size");chunks.push(chunk);}
 return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
import { readClimateSheets } from "./preview/energy-verifier-google.mjs";
let weekly=null,weeklyBusy=false,weeklyLast=0;
export function auditWeek(snapshot,data,end){
 const report=verifyClimateSnapshot(snapshot,data);
 if(!Object.values(report.sources).every(s=>s.complete))throw Error("Incomplete source");
 const start=end-672*900000;
 const result={id:snapshot.id,checkedAt:report.checkedAt,end,counts:report.counts,sourceRows:snapshot.rows.decisions.length};
 for(const kind of ["temperatures","decisions"]){
  const map=new Map();
  for(const row of data[kind].rows.slice(1)){
   const t=Date.parse(row[0]);
   if(!(t>=start&&t<end))continue;
   const key=kind==="temperatures"?row[0]+"|"+row[1]:row[0];
   map.set(key,(map.get(key)||0)+1);
  }
  result[kind]={missing:(kind==="temperatures"?4704:672)-map.size,duplicates:[...map.values()].reduce((n,k)=>n+k-1,0)};
 }
 return result;
}
async function weekRequest(req,res,url,now){
 if(!shadowAuthorized(req.headers.authorization))return json(res,401,{error:"Unauthorized"});
 if(req.method==="GET"){
  if(!weekly||weekly.id!==url.searchParams.get("id")||now-Date.parse(weekly.checkedAt)>1200000)return json(res,409,{ready:false});
  return json(res,200,weekly);
 }
 if(req.method!=="POST")return json(res,405,{});
 let snapshot,end;
 try{
  const body=await snapshotBody(req);
  end=body.end;
  snapshot=normalizeClimateSnapshot(body,now);
 }catch{return json(res,400,{})}
 if(!snapshot||!/^week-[0-9]{13}$/.test(snapshot.id)||!Number.isSafeInteger(end)||end%900000||end>now||now-end>7200000||
    !snapshot.rows.decisions.length||Object.values(snapshot.rows).some(rows=>rows.some(r=>Date.parse(r[0])<end-604800000||Date.parse(r[0])>=end)))return json(res,400,{});
 if(weeklyBusy||Date.now()-weeklyLast<240000)return json(res,429,{});
 weeklyBusy=true;weeklyLast=Date.now();weekly=null;
 readClimateSheets().then(data=>{weekly=auditWeek(snapshot,data,end);console.log("CLIMATE_WEEK",JSON.stringify(weekly))})
 .catch(()=>console.warn("CLIMATE_WEEK_FAILED")).finally(()=>{weeklyBusy=false});
 return json(res,202,{accepted:true,id:snapshot.id});
}
http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,"http://localhost"),now=Date.now();
  if(url.pathname==="/climate-week")return await weekRequest(req,res,url,now);
  if(url.pathname==="/health")return json(res,200,{ok:true});
  if(await handleEnergy(req,res,url,json))return;
  if(await handleNibe(req,res,url,json))return;
  if(url.pathname==="/climate-verification"&&req.method==="GET"){
   if(!shadowAuthorized(req.headers.authorization))return json(res,401,{error:"Unauthorized"});
   if(climateRunning||!climateReport||now-Date.parse(climateReport.checkedAt)>900000)return json(res,409,{error:"Fresh climate verification not ready",state:climateRunning?"running":"unavailable"});
   const requestedId=url.searchParams.get("id");
   if(requestedId&&requestedId!==climateReport.id)return json(res,409,{error:"Snapshot receipt does not match",state:"snapshot-mismatch"});
   return json(res,200,climateReport);
  }
  if(url.pathname==="/climate-verification"&&req.method==="POST"){
   if(!shadowAuthorized(req.headers.authorization))return json(res,401,{error:"Unauthorized"});
   if(!process.env.ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT||!process.env.CLIMATE_VERIFIER_SHEET_ID)return json(res,503,{error:"Climate source not configured"});
   if(climateRunning||now-climateLast<300000)return json(res,429,{error:"Climate verification already running or recently accepted"});
   let snapshot;try{snapshot=normalizeClimateSnapshot(await snapshotBody(req));}catch{return json(res,400,{error:"Invalid climate snapshot"});}
   if(!snapshot)return json(res,400,{error:"Invalid climate snapshot"});
   if(climateRunning||Date.now()-climateLast<300000)return json(res,429,{error:"Climate verification already running or recently accepted"});
   climateLast=Date.now();climateReport=null;
   climateRunning=(async()=>{try{
    climateReport=verifyClimateSnapshot(snapshot,await readClimateSheets());
    console.log("CLIMATE_VERIFICATION_RESULT "+JSON.stringify({id:snapshot.id,checkedAt:climateReport.checkedAt,counts:climateReport.counts,sources:climateReport.sources}));
   }catch(error){const status=String(error?.message||"").match(/^Read source returned (\d{3})$/)?.[1];console.warn("CLIMATE_VERIFICATION_FAILED "+JSON.stringify({reason:status?"http-"+status:"unavailable"}));}
   finally{climateRunning=null;}})();
   return json(res,202,{accepted:true,id:snapshot.id,mode:"read-only"});
  }
  return json(res,404,{error:"Not found"});
 }catch{return json(res,500,{error:"Verification failed"});}
}).listen(Number(process.env.PORT)||10000,"0.0.0.0");

