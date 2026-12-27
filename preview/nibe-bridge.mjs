import {timingSafeEqual} from "node:crypto";
const BASE="https://api.myuplink.com";
const MAX_AGE=180000,MIN_REFRESH=55000,DEVICE_TTL=3600000,FAIL_BACKOFF=60000,MAX_RESPONSE=2*1024*1024;
function authorized(header,secret){
 if(typeof secret!=="string"||secret.length<32)return false;
 const a=Buffer.from(String(header||"")),b=Buffer.from("Bearer "+secret);
 return a.length===b.length&&timingSafeEqual(a,b);
}
function httpError(status,retryAfter){
 const error=Error("myUplink read failed");error.status=status;error.retryAfter=retryAfter;return error;
}
export function createNibeCollector({env=process.env,fetcher=fetch,clock=Date.now,log=console}={}){
 let tokenCache=null,pendingToken=null,device=null,snapshot=null,running=null,nextAttempt=0;
 async function json(path,options){
  const response=await fetcher(BASE+path,{...options,redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!response.ok){
   const retry=Number(response.headers.get("retry-after"));
   const parsed=Date.parse(response.headers.get("retry-after")||"");
   const retryAfter=Number.isFinite(retry)&&retry>0?retry*1000:Number.isFinite(parsed)?Math.max(0,parsed-clock()):0;
   throw httpError(response.status,retryAfter);
  }
  const length=Number(response.headers.get("content-length")||0);
  if(length>MAX_RESPONSE)throw Error("response too large");
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength>MAX_RESPONSE)throw Error("response too large");
  return JSON.parse(Buffer.from(bytes).toString("utf8"));
 }
 async function token(){
  if(tokenCache&&clock()<tokenCache.expires)return tokenCache.value;
  if(pendingToken)return pendingToken;
  pendingToken=(async()=>{
   const id=env.MYUPLINK_CLIENT_ID,secret=env.MYUPLINK_CLIENT_SECRET;
   if(!id||!secret)throw Error("myUplink credentials missing");
   const data=await json("/oauth/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"client_credentials",client_id:id,client_secret:secret,scope:"READSYSTEM"})});
   const expires=Number(data?.expires_in);
   if(typeof data?.access_token!=="string"||!data.access_token||!Number.isFinite(expires)||expires<=0)throw Error("Invalid token response");
   tokenCache={value:data.access_token,expires:clock()+Math.max(0,expires-60)*1000};
   return tokenCache.value;
  })();
  try{return await pendingToken;}finally{pendingToken=null;}
 }
 async function read(path){
  for(let attempt=0;attempt<2;attempt++){
   try{return await json(path,{headers:{Authorization:"Bearer "+await token(),Accept:"application/json","Accept-Language":"sv-SE"}});}
   catch(error){if(error.status===401&&attempt===0){tokenCache=null;continue;}throw error;}
  }
  throw Error("myUplink authorization failed");
 }
 async function getDevice(){
  if(device&&clock()<device.until)return device.id;
  const data=await read("/v2/systems/me?page=1&itemsPerPage=100");
  const devices=(Array.isArray(data?.systems)?data.systems:[]).flatMap(s=>Array.isArray(s?.devices)?s.devices:[]);
  if(devices.length!==1)throw Error("Expected exactly one myUplink device");
  const id=devices[0]?.deviceId??devices[0]?.id;
  if(typeof id!=="string"||!id.trim())throw Error("Invalid device ID");
  device={id:id.trim(),until:clock()+DEVICE_TTL};return device.id;
 }
 async function collect(){
  const id=await getDevice(),path="/devices/"+encodeURIComponent(id).replace(/%3A/gi,":")+"/points";
  let data;
  try{data=await read("/v3"+path);}
  catch(error){
   if(error.status!==400&&error.status!==404)throw error;
   // Same read-only compatibility fallback as the previous bridge.
   device=null;data=await read("/v2"+path+"?parameters=4,8");
  }
  const rows=(Array.isArray(data)?data:Array.isArray(data?.points)?data.points:[]).filter(p=>p&&typeof p==="object");
  if(rows.length<20)throw Error("Incomplete myUplink snapshot");
  snapshot={collectedAt:new Date(clock()).toISOString(),points:rows.map(p=>({id:String(p.parameterId),name:p.parameterName,value:p.value,display:p.strVal,unit:p.parameterUnit,timestamp:p.timestamp}))};
  log.info("NIBE_PROD_SNAPSHOT "+JSON.stringify({count:rows.length,collectedAt:snapshot.collectedAt}));
 }
 function usable(max){return snapshot&&clock()-Date.parse(snapshot.collectedAt)>=0&&clock()-Date.parse(snapshot.collectedAt)<=max;}
 return async function getSnapshot(){
  if(usable(MIN_REFRESH))return snapshot;
  if(!running&&clock()>=nextAttempt){
   running=collect().catch(error=>{
    nextAttempt=clock()+Math.max(FAIL_BACKOFF,Number(error.retryAfter)||0);
    log.warn("NIBE_PROD_READ_FAILED "+(Number.isInteger(error.status)?"http-"+error.status:"unavailable"));
   }).finally(()=>{running=null;});
  }
  if(running)await running;
  return usable(MAX_AGE)?snapshot:null;
 };
}
export function createNibeHandler({env=process.env,collector=createNibeCollector({env})}={}){
 return async function handleNibe(req,res,url,json){
  if(url.pathname!=="/api/private/nibe-snapshot")return false;
  if(!authorized(req.headers.authorization,env.NIBE_BRIDGE_TOKEN)){json(res,401,{error:"unauthorized"});return true;}
  if(req.method!=="GET"){json(res,405,{error:"method"});return true;}
  if(!env.MYUPLINK_CLIENT_ID||!env.MYUPLINK_CLIENT_SECRET){json(res,503,{error:"snapshot unavailable"});return true;}
  const snapshot=await collector();
  if(!snapshot)json(res,503,{error:"snapshot unavailable"});
  else json(res,200,snapshot);
  return true;
 };
}
