import { installHealth } from "./climate-health.mjs";
import http from "node:http";
import { readFileSync } from "node:fs";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { runGoogleShadow, readGoogleSheets, verifierConfigured, readClimateSheets } from "./energy-verifier-google.mjs";
import { datasets, verifySnapshot } from "./energy-verifier.mjs";
import { exportFeedback } from "./energy-export-feedback.mjs";
import { normalizeClimateSnapshot, verifyClimateSnapshot } from "./climate-verifier.mjs";
import { buildTodayReport, buildYesterdayReport } from "./report-engine.mjs";
import { buildRepairPlan } from "./repair-engine.mjs";
const upstream="https://dekarson-api.matthias-modig.workers.dev", prefix="/preview-api";
const sessions=new Map(), attempts=new Map();
let shadowRunning=null,shadowCache=null,lastScheduled=0,scheduledFeedback=null;
let climateRunning=null,climateReport=null,climateLast=0;
let page=readFileSync(new URL("../index.html",import.meta.url),"utf8");
function replace(a,b){if(!page.includes(a))throw Error("Preview anchor missing: "+a);page=page.replace(a,b);}
installHealth(replace);
replace('let cfg=activeCfg();','let cfg=activeCfg();cfg.mode="cloud";cfg.workerUrl=location.origin+"/preview-api";cfg.demo=false;');
replace('function base(){','function base(){return location.origin+"/preview-api";}\nfunction originalBase(){');
replace('async function setCap(id,cap,value){','async function setCap(id,cap,value){throw new Error("Testmiljö – endast läsning.");}\nasync function originalSetCap(id,cap,value){');
replace('async function runFlow(id){','async function runFlow(id){throw new Error("Testmiljö – endast läsning.");}\nasync function originalRunFlow(id){');
replace('if(t.dataset.cfg){','if(t.dataset.cfg&&["mode","workerUrl","ip","key"].includes(t.dataset.cfg)){showErr("Anslutningen är låst i testmiljön.");draw();return;}\n    if(t.dataset.cfg){');
replace('const need=isCloud()&&!cfg.session;','const need=!cfg.session;');
replace('</body>',"<div style=\"position:fixed;bottom:0;left:0;right:0;z-index:9999;background:#9a5410;color:white;display:flex;align-items:center;justify-content:center;gap:12px;padding:5px;font:600 12px system-ui;flex-wrap:wrap\">TESTMILJÖ · ENDAST LÄSNING <button id=\"previewShadowOpen\" style=\"border:1px solid white;border-radius:6px;padding:5px 9px;background:#fff;color:#6b3907;cursor:pointer;font:inherit\">Verifiera energiexport (test)</button></div><dialog id=\"previewShadowDialog\" style=\"max-width:min(91vw,640px);width:100%;border:1px solid #9a5410;border-radius:12px;padding:20px\"><h2>Skuggverifiering – Dekarsön 235 och 236</h2><p>Jämför Homeys köer med Google Sheets utan att skriva, återexportera eller ändra något i Homey.</p><div id=\"previewShadowResult\" role=\"status\" aria-live=\"polite\" style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-height:55vh;overflow:auto\"></div><p><button id=\"previewShadowRun\">Starta lästest</button> <button id=\"previewShadowClose\">Stäng</button></p></dialog><script>\n(function(){\nconst dialog=document.getElementById(\'previewShadowDialog\'),result=document.getElementById(\'previewShadowResult\'),run=document.getElementById(\'previewShadowRun\');\ndocument.getElementById(\'previewShadowOpen\').onclick=()=>{dialog.showModal();};\ndocument.getElementById(\'previewShadowClose\').onclick=()=>dialog.close();\nrun.onclick=async()=>{\n if(!cfg.session){result.textContent=\'Logga in i testmiljön som administratör först.\';return;}\n run.disabled=true;result.textContent=\'Läser verifieringsköer och energivärden…\';\n try{\n  const x=await api(\'/energy-verification\',{signal:AbortSignal.timeout(90000)});\n  const labels={verified:\'Exakta träffar\',verifiedPayload:\'Mätvärden matchar\',archived:\'Arkiverade (utan komplett rad)\',absent:\'Saknas\',pending:\'Inväntar verifiering\',conflict:\'Avvikelser\',duplicate:\'Dubbletter\',unavailable:\'Källa ej verifierbar\',blocked:\'Blockerade\',invalid:\'Ogiltiga\'};\n  result.textContent=\'Kontrollerad: \'+new Date(x.checkedAt).toLocaleString(\'sv-SE\')+\'\\nTillgängliga flikar: \'+x.summary.filter(s=>s.sheetAvailable).length+\'/\'+x.summary.length+\'\\nFullständigt lästa: \'+x.summary.filter(s=>s.complete).length+\'/\'+x.summary.length+\'\\n\\n\'+Object.entries(labels).map(([k,v])=>v+\': \'+(x.totals[k]||0)).join(\'\\n\')+\'\\n\\nIngen skrivning utförd. Arkiverade, blockerade och otillgängliga poster är inte nya verifierade träffar.\';\n }catch(e){result.textContent=String(e.message||\'Verifieringen misslyckades.\');}finally{run.disabled=false;}\n};\n})();\n</script></body>");
for(const m of page.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(m[1].trim())new Function(m[1]);
const common={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"};
function json(res,status,body){res.writeHead(status,{...common,"Content-Type":"application/json; charset=utf-8"});res.end(JSON.stringify(body));}
async function body(req){let s="",n=0;for await(const chunk of req){n+=chunk.length;if(n>8192)throw Error("too large");s+=chunk;}return JSON.parse(s);}
// Separate credential: only permits submitting a bounded copy for read-only comparison.
const snapshotKeyMap=Object.freeze({
 legacy:"Energiexport – verifieringskö 235 och 236",
 v235:"Energi 235 v2 – verifieringskö",
 v236:"Energi 236 v2 – verifieringskö"
});
export function shadowAuthorized(header,env=process.env){
 const hash=env.ENERGY_SHADOW_INGEST_TOKEN_HASH||"";
 const token=String(header||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 return !!(token&&/^[a-f0-9]{64}$/.test(hash)&&timingSafeEqual(createHash("sha256").update(token).digest(),Buffer.from(hash,"hex")));
}
export function parseShadowPayload(input){
 if(!input||typeof input!=="object"||Array.isArray(input)||input.version!==1||Object.keys(input).sort().join(",")!=="legacy,v235,v236,version")return null;
 const queues=Object.create(null);
 for(const [alias,name] of Object.entries(snapshotKeyMap)){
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
async function snapshotBody(req){
 const max=2*1024*1024,length=Number(req.headers["content-length"]||0);
 if(!Number.isFinite(length)||length<0||length>max)throw Error("size");
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>max)throw Error("size");chunks.push(chunk);}
 return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
async function processScheduled(queues){
 const sheets=await readGoogleSheets();
 const report=verifySnapshot(queues,sheets,{includeDetails:true});
 scheduledFeedback=exportFeedback(queues,report,datasets);
 console.log("ENERGY_EXPORT_FEEDBACK_READY "+JSON.stringify({checkedAt:scheduledFeedback.checkedAt,entries:Object.values(scheduledFeedback.feedback).reduce((n,q)=>n+Object.keys(q).length,0)}));
 const sourceSummary=report.summary.map(s=>({dataset:s.dataset,available:s.sheetAvailable,complete:s.complete,counts:s.counts}));
 const missing=report.details.filter(d=>d.status==="absent").map(d=>({dataset:d.dataset,key:d.key}));
 console.log("ENERGY_SHADOW_SCHEDULED_RESULT "+JSON.stringify({checkedAt:report.checkedAt,totals:report.totals,available:report.summary.filter(s=>s.sheetAvailable).length,complete:report.summary.filter(s=>s.complete).length,sourceSummary,missing:missing.slice(0,200),missingTruncated:missing.length>200}));
}
export function readAllowed(method,path){
 if(method==="POST")return path==="/cal";
 return method==="GET"&&!/%2f|%5c|%2e|\\|\.\./i.test(path)&&[/^\/history-v2$/, /^\/api\/manager\/devices\/device\/?$/, /^\/api\/manager\/zones\/zone\/?$/, /^\/api\/manager\/logic\/variable\/?$/, /^\/api\/manager\/flow\/(flow|advancedflow)\/?$/, /^\/api\/manager\/insights\/log(?:\/[A-Za-z0-9_%:./-]*)?\/?$/, /^\/api\/manager\/images\/image\/?$/, /^\/api\/image\/[a-zA-Z0-9-]{8,64}$/, /^\/tibber$/, /^\/me$/].some(re=>re.test(path));
}
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,"http://preview.invalid"),now=Date.now();
  if(req.method==="GET"&&url.pathname==="/healthz")return json(res,200,{ok:true,mode:"read-only",revision:process.env.RENDER_GIT_COMMIT||"local"});
  if(req.method==="GET"&&["/","/index.html"].includes(url.pathname)){
   res.writeHead(200,{...common,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://docs.google.com https://*.googleusercontent.com; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});return res.end(page);
  }
  if(req.method==="GET"&&["/archive-c.mjs","/energy-homey.mjs","/dashboard-history.mjs","/quarter-history-merge.mjs","/daily-history-merge.mjs","/history-client.mjs"].includes(url.pathname)){
   const js=readFileSync(new URL(".."+url.pathname,import.meta.url));
   res.writeHead(200,{...common,"Content-Type":"text/javascript; charset=utf-8"});return res.end(js);
  }
  if(url.pathname==="/shadow-feedback"&&req.method==="GET"){
   if(!shadowAuthorized(req.headers.authorization))return json(res,401,{error:"Unauthorized"});
   if(shadowRunning||!scheduledFeedback||now-Date.parse(scheduledFeedback.checkedAt)>900000)return json(res,409,{error:"Fresh verification not ready"});
   return json(res,200,scheduledFeedback);
  }
  if(url.pathname==="/shadow-ingest"&&req.method==="POST"){
   if(!shadowAuthorized(req.headers.authorization))return json(res,401,{error:"Unauthorized"});
   if(!verifierConfigured())return json(res,503,{error:"Read source not configured"});
   if(shadowRunning||now-lastScheduled<300000)return json(res,429,{error:"Verification already running or recently accepted"});
   let queues;try{queues=parseShadowPayload(await snapshotBody(req));}catch{return json(res,400,{error:"Invalid or oversized snapshot"});}
   if(!queues)return json(res,400,{error:"Invalid snapshot"});
   if(shadowRunning||Date.now()-lastScheduled<300000)return json(res,429,{error:"Verification already running or recently accepted"});
   lastScheduled=Date.now();scheduledFeedback=null;
   console.log("ENERGY_SHADOW_SCHEDULED_START "+JSON.stringify({receivedAt:new Date(lastScheduled).toISOString(),entries:Object.values(queues).map(q=>Object.keys(q).length)}));
   shadowRunning=processScheduled(queues).catch(()=>console.log("ENERGY_SHADOW_SCHEDULED_FAILED")).finally(()=>{shadowRunning=null;});
   return json(res,202,{accepted:true,mode:"shadow-read-only"});
  }
  // This route only reads Google Sheets; it cannot change Homey or the heat pump.
  if(url.pathname==="/climate-verification"&&req.method==="GET"){
   if(!shadowAuthorized(req.headers.authorization))return json(res,401,{error:"Unauthorized"});
   if(climateRunning||!climateReport||now-Date.parse(climateReport.checkedAt)>900000)return json(res,409,{error:"Fresh climate verification not ready",state:climateRunning?"running":"unavailable"});
   const requestedId=url.searchParams.get("id");
   if(requestedId&&requestedId!==climateReport.id)return json(res,409,{error:"Snapshot receipt does not match",state:"snapshot-mismatch"});
   return json(res,200,climateReport);
  }
  if(url.pathname==="/climate-verification"&&req.method==="POST"){
   if(!shadowAuthorized(req.headers.authorization))return json(res,401,{error:"Unauthorized"});
   if(!process.env.CLIMATE_VERIFIER_SHEET_ID)return json(res,503,{error:"Climate source not configured"});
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
  if(!url.pathname.startsWith(prefix+"/"))return json(res,404,{error:"Sidan finns inte"});
  const path=url.pathname.slice(prefix.length),method=req.method;
  for(const [k,v] of sessions)if(v.expires<=now)sessions.delete(k);
  for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k);
  if(path==="/auth"&&method==="POST"){
   const ip=String(req.headers["x-forwarded-for"]||req.socket.remoteAddress||"").split(",")[0].trim();
   const a=attempts.get(ip)||{count:0,until:now+900000};if(a.count>=8)return json(res,429,{error:"För många försök"});
   if(attempts.size>=10000||sessions.size>=500)return json(res,503,{error:"För många anslutningar"});
   a.count++;attempts.set(ip,a);
   const b=await body(req);if(typeof b.user!=="string"||typeof b.pass!=="string"||b.user.length>128||b.pass.length>1024)return json(res,400,{error:"Ogiltig inloggning"});
   const r=await fetch(upstream+"/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({user:b.user,pass:b.pass}),redirect:"error",signal:AbortSignal.timeout(15000)});
   if(!r.ok)return json(res,r.status===429?429:r.status===401?401:502,{error:r.status===429?"För många inloggningsförsök":r.status===401?"Fel användarnamn eller lösenord":"Inloggningstjänsten svarar inte"});
   const j=await r.json();if(!/^[a-f0-9]{64}$/.test(j.session||""))return json(res,502,{error:"Ogiltigt svar från inloggningen"});
   const token=randomBytes(32).toString("hex");sessions.set(token,{upstream:j.session,expires:now+43200000});attempts.delete(ip);
   return json(res,200,{session:token,user:j.user});
  }
  const token=(req.headers.authorization||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1],session=token&&sessions.get(token);
  if(!session)return json(res,401,{error:"Logga in i testmiljön"});
  if(path==="/reports/repair-plan"&&method==="GET"){
   try{
    const read=async(p)=>{const r=await fetch(upstream+p,{headers:{Authorization:"Bearer "+session.upstream},redirect:"error",signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error("source-"+r.status);return r.json();};
    const vr=await read("/api/manager/logic/variable/");
    const vars=Array.isArray(vr)?vr:Object.values(vr.variables||vr);
    const get=(name)=>{const x=vars.find(v=>v.name===name);if(!x)throw Error("missing-"+name);return typeof x.value==="string"?JSON.parse(x.value):x.value;};
    const now=new Date(),today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"}).format(now),day=new Date(Date.UTC(...today.split("-").map(Number).map((v,i)=>i===1?v-1:v))-86400000).toISOString().slice(0,10);
    const raw=get("235 – Kvartshistorik energi"),queue=get("Energiexport – verifieringskö 235 och 236");
    const priceHistory=get("Gemensam – Kvartsprishistorik");
    const archive=get("Periodarkiv C 235 "+day);
    const plan=buildRepairPlan({now:now.toISOString(),rawHistory:raw,archive,queue,priceHistory,exportedRows:[]});
    return json(res,200,plan);
   }catch(error){console.warn("ENERGY_REPAIR_PLAN_FAILED "+JSON.stringify({reason:String(error?.message||"failed").slice(0,120)}));return json(res,503,{error:"Reparationskontrollen kunde inte läsa alla historikkällor. Ingen data har ändrats."});}
  }
  if((path==="/reports/today"||path==="/reports/yesterday")&&method==="GET"){
   const readHistory=async(source,period)=>{
    const rows=[];let start=1,complete=false;
    for(let page=0;page<50;page++){
     const u=upstream+"/history-v2?"+new URLSearchParams({source,period,start:String(start),count:"1000"});
     const rr=await fetch(u,{headers:{Authorization:"Bearer "+session.upstream},redirect:"error",signal:AbortSignal.timeout(30000)});
     if(!rr.ok)throw Error("history-"+source+"-"+period+"-"+rr.status);
     const data=await rr.json();if(data.source!==source||data.period!==period||!Array.isArray(data.rows))throw Error("invalid-history");
     const batch=data.rows.slice();if(start===1)batch.shift();
     rows.push(...batch);
     if(data.rows.length<1000){complete=true;break;}
     start+=1000;
    }
    return {rows,complete};
   };
   try{
    const q=await readHistory("235","quarter");
    const optional=async(source,period)=>{try{return {...await readHistory(source,period),available:true};}catch{return {rows:[],complete:false,available:false};}};
    const [t,d,v]=await Promise.all([optional("climate","temperature"),optional("climate","decision"),optional("vp","quarter")]);
    const input={now:new Date().toISOString(),quarters:q.rows,temperatures:t.rows,decisions:d.rows,vpQuarters:v.rows};
    const report=path.endsWith("/today")?buildTodayReport(input):buildYesterdayReport(input);
    report.sources={energyComplete:q.complete,temperatureComplete:t.complete,temperatureAvailable:t.available,decisionsComplete:d.complete,decisionsAvailable:d.available,heatPumpComplete:v.complete,heatPumpAvailable:v.available};
    report.dataQuality={energyRows:q.rows.length,temperatureRows:t.rows.length,decisionRows:d.rows.length,heatPumpRows:v.rows.length};
    return json(res,200,report);
   }catch(error){console.warn("DAILY_REPORT_READ_FAILED "+JSON.stringify({kind:path.endsWith("/today")?"today":"yesterday",reason:String(error?.message||"read-failed").slice(0,100)}));return json(res,503,{error:"Rapportens historik kunde inte läsas fullständigt. Inga värden har ändrats."});}
  }
  if(path==="/energy-verification"&&method==="GET"){
   // Existing upstream administrator authentication is required. No command or write API.
   const me=await fetch(upstream+"/me",{headers:{Authorization:"Bearer "+session.upstream},redirect:"error",signal:AbortSignal.timeout(10000)});
   if(!me.ok)return json(res,me.status===401?401:503,{error:"Inloggningen kunde inte verifieras."});
   const identity=await me.json();
   if(identity.role!=="admin"||identity.canAdmin!==true)return json(res,403,{error:"Endast administratör får starta energiverifieringen."});
   if(shadowCache&&now-shadowCache.at<120000)return json(res,shadowCache.result.status,shadowCache.result.body);
   if(shadowRunning)return json(res,429,{mode:"shadow-read-only",error:"Verifiering pågår redan."});
   shadowRunning=runGoogleShadow({upstream,session:session.upstream});
   try{
    const result=await shadowRunning;
    if(result.status===200){
     shadowCache={at:Date.now(),result};
     console.log("ENERGY_SHADOW_RESULT "+JSON.stringify({checkedAt:result.body.checkedAt,totals:result.body.totals,available:result.body.summary.filter(s=>s.sheetAvailable).length,complete:result.body.summary.filter(s=>s.complete).length,queuesAvailable:result.body.summary.filter(s=>s.queueAvailable).length}));
    }else console.log("ENERGY_SHADOW_RESULT_FAILED "+result.status);
    return json(res,result.status,result.body);
   }finally{shadowRunning=null;}
  }
  if(path==="/logout"&&method==="POST"){sessions.delete(token);try{await fetch(upstream+"/logout",{method:"POST",headers:{Authorization:"Bearer "+session.upstream},redirect:"error",signal:AbortSignal.timeout(5000)});}catch{}return json(res,200,{ok:true});}
  if(path==="/account"&&method==="GET"){
   const r=await fetch(upstream+"/me",{headers:{Authorization:"Bearer "+session.upstream},redirect:"error",signal:AbortSignal.timeout(10000)});
   if(!r.ok)return json(res,r.status,{error:"Inloggningen kunde inte verifieras."});
   const j=await r.json();return json(res,200,{accountVersion:1,user:j.user||"Inloggad",role:"viewer",owner:false,canAdmin:false,canControl:false,scope:"both",preview:true,users:[]});
  }
  if(path==="/account"&&method==="POST")return json(res,403,{error:"Testmiljön tillåter inga verkliga kontoändringar."});
  if(!readAllowed(method,path))return json(res,403,{error:"Testmiljön tillåter endast läsning. Inget kommando skickades."});
  const options={method,headers:{Authorization:"Bearer "+session.upstream},redirect:"error",signal:AbortSignal.timeout(25000)};
  if(method==="POST"){
   const input=await body(req);
   if(typeof input?.url!=="string")return json(res,400,{error:"Ogiltig kalenderadress"});
   options.headers["Content-Type"]="application/json";
   options.body=JSON.stringify({url:input.url});
  }
  const r=await fetch(upstream+path+url.search,options);
  if(r.status===401)sessions.delete(token);
  if(!r.ok)return json(res,r.status,{error:"Datakällan svarade "+r.status});
  res.writeHead(r.status,{...common,"Content-Type":r.headers.get("content-type")||"application/json"});res.end(Buffer.from(await r.arrayBuffer()));
 }catch(e){if(!res.headersSent)json(res,502,{error:"Testmiljön kunde inte läsa datakällan"});else res.end();}
});
async function googleStartupCheck(){
 const configured=verifierConfigured();
 if(!configured){console.log("ENERGY_SHADOW_GOOGLE_SMOKE "+JSON.stringify({configured:false}));return;}
 if(/^[a-f0-9]{64}$/.test(process.env.ENERGY_SHADOW_INGEST_TOKEN_HASH||"")){console.log("ENERGY_SHADOW_SCHEDULED_READY");return;}
 try{
  const sheets=await readGoogleSheets();
  const report=verifySnapshot({},sheets);
  console.log("ENERGY_SHADOW_GOOGLE_SMOKE "+JSON.stringify({configured:true,authenticated:true,available:report.summary.filter(s=>s.sheetAvailable).length,complete:report.summary.filter(s=>s.complete).length,total:datasets.length,datasets:report.summary.map(s=>({id:s.dataset,available:s.sheetAvailable,complete:s.complete,rows:s.sheetAvailable?Math.max(0,sheets[s.dataset].rows.length-1):0,unkeyed:s.unkeyed}))}));
 }catch(e){const status=String(e?.message||"").match(/^Read source returned (\d{3})$/)?.[1];console.log("ENERGY_SHADOW_GOOGLE_SMOKE "+JSON.stringify({configured:true,authenticated:false,...(status?{httpStatus:Number(status)}:{})}));}
}
replace("document.addEventListener(\"visibilitychange\",()=>{if(!document.hidden&&state.tab!==\"admin\"&&Date.now()-(state.lastRefresh||0)>REFRESH_MS)refresh({quiet:true});});","document.addEventListener(\"visibilitychange\",()=>{if(!document.hidden&&state.tab!==\"admin\"&&Date.now()-(state.lastRefresh||0)>REFRESH_MS)refresh({quiet:true});});\ndocument.addEventListener('DOMContentLoaded',()=>{\n(function(){\n const dialog=document.getElementById('dailyReportDialog'),title=document.getElementById('dailyReportTitle'),status=document.getElementById('dailyReportStatus'),out=document.getElementById('dailyReportBody');\n const fmt=(v,d=1)=>Number.isFinite(v)?v.toLocaleString('sv-SE',{minimumFractionDigits:d,maximumFractionDigits:d}):'Ej verifierat';\n const coverage=x=>x.complete?'Komplett':('Ofullständigt: '+x.found+'/'+x.expected+' kvartstimmar, '+x.missing+' saknas, '+x.duplicates+' dubbletter');\n const delta=(a,b)=>a.complete&&b.complete?['Skillnad idag mot igår:','Total el: '+fmt(a.totalKwh-b.totalKwh)+' kWh','Uppvärmning: '+fmt(a.heatingKwh-b.heatingKwh)+' kWh','Hushållsel: '+fmt(a.householdKwh-b.householdKwh)+' kWh','Rörlig kostnad: '+fmt(a.costKr-b.costKr)+' kr'].join('\\n'):'Skillnad kan inte beräknas eftersom minst en period är ofullständig.';\n const energy=(label,x)=>[label,coverage(x),'Total el: '+fmt(x.totalKwh)+' kWh','Uppvärmning: '+fmt(x.heatingKwh)+' kWh','Hushållsel: '+fmt(x.householdKwh)+' kWh','Rörlig kostnad: '+fmt(x.costKr)+' kr','Uppvärmning: '+fmt(x.kwhPerGd,2)+' kWh/GD (bas 17 °C)'].join('\\n');\n const climate=x=>{const rooms=Object.entries(x.rooms||{}).map(([k,v])=>k+': '+fmt(v,2)+' °C');return ['Klimat senast: '+(x.temperatureAt?new Date(x.temperatureAt).toLocaleString('sv-SE'):'Saknas'),'Senaste temperaturvärde: '+fmt(x.temperatureAgeMinutes,0)+' minuter gammalt',...(rooms.length?rooms:['Rumstemperaturer saknas']), 'Styrbeslut: '+(x.decisionAt?new Date(x.decisionAt).toLocaleString('sv-SE'):'Saknas'),'Önskat/verkligt steg: '+fmt(x.desiredStep,0)+' / '+fmt(x.actualStep,0),'Viktad avvikelse: '+fmt(x.weightedDeviation,2)+' °C','Datatäckning: '+fmt(x.coveragePct,1)+' %'];};\n async function run(kind){\n  title.textContent=kind==='today'?'Idag till nu jämfört med igår · 235':'Gårdagens kompletta rapport · 235';\n  status.textContent='Läser historik från Dekarsön 235…';out.textContent='';dialog.showModal();\n  const a=document.getElementById('reportTodayBtn'),b=document.getElementById('reportYesterdayBtn');a.disabled=b.disabled=true;\n  try{\n   const r=await api('/reports/'+kind,{signal:AbortSignal.timeout(120000)});\n   const lines=['Skapad: '+new Date(r.generatedAt).toLocaleString('sv-SE'),'Fastighet: '+r.property,'Endast läsning: Ja',''];\n   if(kind==='today'){lines.push('JÄMFÖRELSE – SAMMA AVSLUTADE KVARTAR',energy('Idag',r.current),'',energy('Igår samma tid',r.previous),'',delta(r.current,r.previous));}\n   else lines.push('ENERGI – GÅRDAGEN',energy(r.day,r.energy),'', 'Förväntat: 96 kvartstimmar.');\n   lines.push('','KLIMAT',...climate(r.climate),'','VÄRMEPUMP', 'COP: '+fmt(r.cop?.cop,2)+' ('+(r.cop?.matchedQuarters||0)+' matchade kvartstimmar)','','DATATILLGÅNG','Energihistorik: '+(r.sources.energyComplete?'Fullständigt hämtad':'Hämtningen nådde gränsen'),'Klimattemperaturer: '+(!r.sources.temperatureAvailable?'Ej tillgänglig':r.sources.temperatureComplete?'Fullständigt hämtade':'Hämtningen nådde gränsen'),'Styrbeslut: '+(!r.sources.decisionsAvailable?'Ej tillgänglig':r.sources.decisionsComplete?'Fullständigt hämtade':'Hämtningen nådde gränsen'),'Värmepumpshistorik: '+(!r.sources.heatPumpAvailable?'Ej tillgänglig':r.sources.heatPumpComplete?'Fullständigt hämtad':'Hämtningen nådde gränsen'),'','Rapporten ändrar inte Homey, NIBE eller historiken.');\n   out.textContent=lines.join('\\n');status.textContent='Rapporten är klar. Saknade eller ofullständiga värden visas som ej verifierade.';\n  }catch(e){status.textContent='Rapporten kunde inte hämtas.';out.textContent=String(e.message||'Okänt fel');}\n  finally{a.disabled=b.disabled=false;}\n }\n document.getElementById('reportTodayBtn').onclick=()=>run('today');\n document.getElementById('reportYesterdayBtn').onclick=()=>run('yesterday');\n document.getElementById('reportQualityBtn').onclick=async()=>{const b=document.getElementById('reportQualityBtn'),o=document.getElementById('reportQualityResult');b.disabled=true;o.textContent='Läser Homey-råhistorik, arkiv och verifieringskö…';try{const p=await api('/reports/repair-plan',{signal:AbortSignal.timeout(90000)});const c=p.counts||{};const lines=['Gårdagen '+p.day+' · Dekarsön 235','Kontrollerade '+p.expected+' kvartstimmar.','Redan exporterade: '+(c['already-exported']||0),'Återhämtningsbara energikandidater: '+(c['recoverable-candidate']||0),'Möjliga prisrekonstruktioner: '+(c['price-reconstruction-candidate']||0),'Väntar på exportverifiering: '+(c['awaiting-verification']||0),'Kräver granskning: '+(c['needs-review']||0),'Saknar återhämtningskälla: '+(c.missing||0)];if(p.candidates?.length)lines.push('','Energikandidater (svensk tid):',...p.candidates.map(x=>new Date(x.timestamp).toLocaleTimeString('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit'})+' · '+x.status+' · '+(x.source||'kö')));if(p.priceCandidates?.length)lines.push('','PRISER SOM KAN REKONSTRUERAS (kräver separat verifierad komplettering):',...p.priceCandidates.map(x=>new Date(x.timestamp).toLocaleTimeString('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit'})+' · '+x.inferredPrice.rate235.toFixed(4)+' kr/kWh · underlag: '+x.inferredPrice.sourceKeys.length+' samstämmiga observationer'));if(p.awaitingVerification?.length)lines.push('','VÄNTAR PÅ OBEROENDE EXPORTKONTROLL:',...p.awaitingVerification.map(x=>new Date(x.timestamp).toLocaleTimeString('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit'})+' · '+x.queueStatus));const review=(p.missing||[]).filter(x=>x.status==='needs-review');if(review.length)lines.push('','DETALJER – KRÄVER GRANSKNING:',...review.map(x=>{const time=new Date(x.timestamp).toLocaleTimeString('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit'});const why=({'export-audit-not-verified-or-row-invalid':'Verifieringsposten saknar godkänd exportkontroll eller innehåller en ogiltig rad.','archive-row-check':'Arkivraden klarar inte kontrollen av tidsstämplar eller energivärden.','price-source-missing-or-invalid':'Kvartens prisunderlag saknas eller är ogiltigt.','two-or-more-same-hour-price-observations-agree':'Pris kan rekonstrueras från samstämmiga observationer under samma timme.','raw-record-missing':'Råhistorik saknas.','coverage-not-15-min':'Råhistoriken täcker inte exakt 15 minuter.','negative-energy-minutes':'Råhistoriken innehåller negativa energiminuter.','invalid-total-energy':'Total energi saknas eller är ogiltig.','energy-components-missing-or-invalid':'En eller flera energikomponenter saknas eller är ogiltiga.','energy-balance-mismatch':'Summan av energikomponenterna stämmer inte med totalenergin.','export-attempt-awaiting-independent-verification':'Exporten är skickad eller under återförsök och inväntar oberoende kontroll.'})[x.reason]||x.reason||'Okänd orsak';return time+' · '+why+' · källa: '+(x.source||'saknas')+' · kö: '+(x.queueStatus||'ingen');}));lines.push('','Endast analys utförd. Inga värden har skrivits eller skrivits över.');o.textContent=lines.join('\\n');}catch(e){o.textContent='Kontrollen misslyckades: '+String(e.message||e);}finally{b.disabled=false;}};\n document.getElementById('dailyReportClose').onclick=()=>dialog.close();\n})();\n});\n");

if(process.env.PREVIEW_TEST!=="1")server.listen(Number(process.env.PORT)||10000,"0.0.0.0",()=>{void googleStartupCheck();});

