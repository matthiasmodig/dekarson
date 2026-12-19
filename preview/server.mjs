import http from "node:http";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { runGoogleShadow } from "./energy-verifier-google.mjs";
const upstream="https://dekarson-api.matthias-modig.workers.dev", prefix="/preview-api";
const sessions=new Map(), attempts=new Map();
let shadowRunning=null,shadowCache=null;
let page=readFileSync(new URL("../index.html",import.meta.url),"utf8");
function replace(a,b){if(!page.includes(a))throw Error("Preview anchor missing: "+a);page=page.replace(a,b);}
replace('let cfg=activeCfg();','let cfg=activeCfg();cfg.mode="cloud";cfg.workerUrl=location.origin+"/preview-api";cfg.demo=false;');
replace('function base(){','function base(){return location.origin+"/preview-api";}\nfunction originalBase(){');
replace('async function setCap(id,cap,value){','async function setCap(id,cap,value){throw new Error("Testmiljö – endast läsning.");}\nasync function originalSetCap(id,cap,value){');
replace('async function runFlow(id){','async function runFlow(id){throw new Error("Testmiljö – endast läsning.");}\nasync function originalRunFlow(id){');
replace('if(t.dataset.cfg){','if(t.dataset.cfg&&["mode","workerUrl","ip","key"].includes(t.dataset.cfg)){showErr("Anslutningen är låst i testmiljön.");draw();return;}\n    if(t.dataset.cfg){');
replace('const need=isCloud()&&!cfg.session;','const need=!cfg.session;');
replace('</body>','<div style="position:fixed;bottom:0;left:0;right:0;z-index:9999;background:#9a5410;color:white;text-align:center;padding:5px;font:600 12px system-ui;pointer-events:none">TESTMILJÖ · ENDAST LÄSNING · INGA HOMEY-KOMMANDON</div></body>');
for(const m of page.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(m[1].trim())new Function(m[1]);
const common={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"};
function json(res,status,body){res.writeHead(status,{...common,"Content-Type":"application/json; charset=utf-8"});res.end(JSON.stringify(body));}
async function body(req){let s="",n=0;for await(const chunk of req){n+=chunk.length;if(n>8192)throw Error("too large");s+=chunk;}return JSON.parse(s);}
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
    if(result.status===200)shadowCache={at:Date.now(),result};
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
if(process.env.PREVIEW_TEST!=="1")server.listen(Number(process.env.PORT)||10000,"0.0.0.0");

