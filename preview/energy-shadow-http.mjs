import {createHash,timingSafeEqual} from "node:crypto";
import {datasets,verifySnapshot} from "./energy-verifier.mjs";
import {readGoogleSheets,verifierConfigured} from "./energy-verifier-google.mjs";
import {exportFeedback} from "./energy-export-feedback.mjs";

// The production route is deliberately isolated from climate credentials.
// The energy service account retains its existing archive/scratch permissions.
const energyEnv=env=>({ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT:env.ENERGY_SHADOW_GOOGLE_SERVICE_ACCOUNT,ENERGY_VERIFIER_SHEETS:env.ENERGY_VERIFIER_SHEETS,ENERGY_VERIFIER_235_BUFFER:env.ENERGY_VERIFIER_235_BUFFER});
const keyMap=Object.freeze({
 legacy:"Energiexport – verifieringskö 235 och 236",
 v235:"Energi 235 v2 – verifieringskö",
 v236:"Energi 236 v2 – verifieringskö"
});
export function energyAuthorized(header,env=process.env){
 const hash=env.ENERGY_SHADOW_INGEST_TOKEN_HASH||"";
 const token=String(header||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 return !!(token&&/^[a-f0-9]{64}$/.test(hash)&&timingSafeEqual(createHash("sha256").update(token).digest(),Buffer.from(hash,"hex")));
}
export function parseEnergySnapshot(input){
 if(!input||typeof input!=="object"||Array.isArray(input)||input.version!==1||Object.keys(input).sort().join(",")!=="legacy,v235,v236,version")return null;
 const queues=Object.create(null);
 for(const [alias,name] of Object.entries(keyMap)){
  const q=input[alias];
  if(!q||typeof q!=="object"||Array.isArray(q)||Object.keys(q).length>6000)return null;
  const prefixes=datasets.filter(d=>d.queue===name).map(d=>d.prefix);
  for(const [key,item] of Object.entries(q)){
   if(key.length>128||!prefixes.some(p=>key.startsWith(p))||!item||typeof item!=="object"||Array.isArray(item))return null;
   if(typeof item.row==="string"&&item.row.length>65536)return null;
  }
  queues[name]=q;
 }
 return queues;
}
// Only attempt-bound, unacknowledged rows can produce export feedback.
// Archived/blocked/verified rows must not cause expensive source reads.
export function activeEnergyQueues(queues,now=Date.now()){
 const selected=new Set(),active=Object.fromEntries(Object.keys(queues).map(name=>[name,Object.create(null)]));
 for(const d of datasets)for(const [key,entry] of Object.entries(queues[d.queue]||{})){
  if(!key.startsWith(d.prefix)||!["sent","uncertain","retry"].includes(entry?.status)||typeof entry.row!=="string"||entry.row.split(";").length>d.width)continue;
  const attempted=Date.parse(entry.attemptAt);
  if(!Number.isFinite(attempted)||attempted>now)continue;
  active[d.queue][key]=entry;selected.add(d.id);
 }
 return {active,selected};
}
async function requestBody(req){
 const max=2*1024*1024,length=Number(req.headers["content-length"]||0);
 if(!Number.isFinite(length)||length<0||length>max)throw Error("size");
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>max)throw Error("size");chunks.push(chunk);}
 return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
export function createEnergyShadowHandler({env=process.env,readSheets=readGoogleSheets,clock=Date.now,log=console}={}){
 let running=null,feedback=null,lastScheduled=null;
 async function process(queues){
  const now=clock(),{active,selected}=activeEnergyQueues(queues,now);
  const sheets=selected.size?await readSheets(energyEnv(env),fetch,selected):{};
  const report=verifySnapshot(active,sheets,{now:clock(),includeDetails:true});
  feedback=exportFeedback(active,report,datasets);
  // Never log source rows, identifiers or credentials.
  log.info("ENERGY_PROD_RESULT "+JSON.stringify({checkedAt:feedback.checkedAt,requestedDatasets:selected.size,complete:report.summary.filter(s=>s.complete).length,entries:Object.values(feedback.feedback).reduce((n,q)=>n+Object.keys(q).length,0),totals:report.totals}));
 }
 return async function handleEnergy(req,res,url,json){
  if(!["/shadow-feedback","/shadow-ingest"].includes(url.pathname))return false;
  const now=clock();
  if(!energyAuthorized(req.headers.authorization,env)){json(res,401,{error:"Unauthorized"});return true;}
  if(url.pathname==="/shadow-feedback"){
   if(req.method!=="GET")json(res,405,{error:"Method not allowed"});
   else if(running||!feedback||now-Date.parse(feedback.checkedAt)>900000)json(res,409,{error:"Fresh verification not ready"});
   else json(res,200,feedback);
   return true;
  }
  if(req.method!=="POST"){json(res,405,{error:"Method not allowed"});return true;}
  if(!verifierConfigured(energyEnv(env))||!env.ENERGY_VERIFIER_235_BUFFER){json(res,503,{error:"Energy source not configured"});return true;}
  if(running||(lastScheduled!==null&&now-lastScheduled<300000)){json(res,429,{error:"Verification already running or recently accepted"});return true;}
  let queues;try{queues=parseEnergySnapshot(await requestBody(req));}catch{json(res,400,{error:"Invalid or oversized snapshot"});return true;}
  if(!queues){json(res,400,{error:"Invalid snapshot"});return true;}
  if(running||(lastScheduled!==null&&clock()-lastScheduled<300000)){json(res,429,{error:"Verification already running or recently accepted"});return true;}
  lastScheduled=clock();feedback=null;
  running=process(queues).catch(()=>log.warn("ENERGY_PROD_FAILED")).finally(()=>{running=null;});
  json(res,202,{accepted:true,mode:"shadow-read-only"});return true;
 };
}
