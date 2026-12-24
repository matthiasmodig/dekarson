import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { normalizeClimateSnapshot, verifyClimateSnapshot } from "./preview/climate-verifier.mjs";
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
http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,"http://localhost"),now=Date.now();
  if(url.pathname==="/health")return json(res,200,{ok:true});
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
