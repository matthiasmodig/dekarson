import {createSign} from "node:crypto";
import {datasets,queueFromVariables,verifySnapshot} from "./energy-verifier.mjs";
const tokenUrl="https://oauth2.googleapis.com/token";
const scope="https://www.googleapis.com/auth/spreadsheets.readonly";
const sheetsRoot="https://sheets.googleapis.com/v4/spreadsheets/";
const maxRows=20000,maxBytes=16*1024*1024;
const b64=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
const parseEnv=(env,key)=>{try{return JSON.parse(env[key]||"null");}catch{return null;}};
export function verifierConfigured(env=process.env){
 const account=parseEnv(env,"ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT"),docs=parseEnv(env,"ENERGY_VERIFIER_SHEETS");
 return !!(typeof account?.client_email==="string"&&typeof account?.private_key==="string"&&
  docs&&["legacy235","legacy236","v2235","v2236"].every(k=>typeof docs[k]==="string"&&/^[A-Za-z0-9_-]{20,128}$/.test(docs[k])));
}
async function requestJson(url,options={},fetcher=fetch,timeoutMs=25000){
 const res=await fetcher(url,{...options,redirect:"error",signal:AbortSignal.timeout(timeoutMs)});
 if(!res.ok)throw Error("Read source returned "+res.status);
 const length=Number(res.headers.get("content-length")||0);
 if(length>maxBytes)throw Error("Read source too large");
 const bytes=await res.arrayBuffer();if(bytes.byteLength>maxBytes)throw Error("Read source too large");
 return JSON.parse(Buffer.from(bytes).toString("utf8"));
}
async function accessToken(account,fetcher){
 const now=Math.floor(Date.now()/1000),head=b64({alg:"RS256",typ:"JWT"}),claim=b64({iss:account.client_email,scope,aud:tokenUrl,iat:now,exp:now+300}),body=head+"."+claim;
 const sig=createSign("RSA-SHA256").update(body).end().sign(account.private_key).toString("base64url");
 const token=await requestJson(tokenUrl,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:body+"."+sig})},fetcher);
 if(typeof token.access_token!=="string")throw Error("Google authentication failed");
 return token.access_token;
}
function column(n){let out="";for(;n>0;n=Math.floor((n-1)/26))out=String.fromCharCode(65+(n-1)%26)+out;return out;}
const quoteName=s=>"'"+s.replaceAll("'","''")+"'";
// Diagnostics contain only fixed dataset IDs and safe error categories.
function readFailure(error){
 const status=String(error?.message||"").match(/^Read source returned (\d{3})$/)?.[1];
 return status?"http-"+status:error?.name==="TimeoutError"||error?.name==="AbortError"?"timeout":"read-failed";
}
const warn=(id,reason)=>console.warn("ENERGY_SHADOW_SOURCE "+JSON.stringify({dataset:id,reason}));
function valuesParams(){return new URLSearchParams({valueRenderOption:"UNFORMATTED_VALUE",dateTimeRenderOption:"SERIAL_NUMBER",majorDimension:"ROWS"});}
function validRange(v,d,start,end){
 const name=v?.range?.split("!")[0]?.replace(/^'|'$/g,"").replaceAll("''","'");
 const cells=v?.range?.split("!")[1]?.replaceAll("$","");
 return name===d.tab&&cells==="A"+start+":"+column(d.width)+end;
}
async function loadDocument(id,definitions,headers,fetcher){
 const url=sheetsRoot+encodeURIComponent(id);
 const metadata=await requestJson(url+"?fields=sheets(properties(title,gridProperties(rowCount,columnCount)))",{headers},fetcher,45000);
 const result={},eligible=[];
 for(const d of definitions){
  const grid=metadata.sheets?.find(s=>s.properties?.title===d.tab)?.properties?.gridProperties;
  if(!Number.isInteger(grid?.rowCount)||grid.rowCount<1||grid.rowCount>maxRows||grid.columnCount<d.width){result[d.id]={complete:false};warn(d.id,"invalid-grid");continue;}
  eligible.push({d,rowCount:grid.rowCount,range:quoteName(d.tab)+"!A1:"+column(d.width)+grid.rowCount});
 }
 if(!eligible.length)return result;
 // Large documents are read in bounded rectangles. Every rectangle must succeed
 // before absence can be established. Small documents keep the existing batch path.
 if(eligible.reduce((n,x)=>n+x.rowCount*x.d.width,0)>100000){
  const tasks=[];
  for(const x of eligible){
   x.parts=[];x.failed=false;
   const step=Math.max(1,Math.floor(50000/x.d.width));
   for(let start=1;start<=x.rowCount;start+=step){
    const end=Math.min(x.rowCount,start+step-1),i=x.parts.length;x.parts.push(null);
    tasks.push(async()=>{
     if(x.failed)return;
     const params=valuesParams();params.append("ranges",quoteName(x.d.tab)+"!A"+start+":"+column(x.d.width)+end);
     try{
      const data=await requestJson(url+"/values:batchGet?"+params,{headers},fetcher,35000);
      const v=data.valueRanges?.[0],rows=v?.values??[];
      if(data.valueRanges?.length!==1||!validRange(v,x.d,start,end)||!Array.isArray(rows)||rows.length>end-start+1||rows.some(r=>!Array.isArray(r)||r.length>x.d.width)){x.failed=true;warn(x.d.id,"invalid-chunk");return;}
      if(start===1&&!rows.length){x.failed=true;warn(x.d.id,"empty-header");return;}
      x.parts[i]=rows;
     }catch(error){x.failed=true;warn(x.d.id,readFailure(error));}
    });
   }
  }
  let next=0;
  await Promise.all(Array.from({length:Math.min(4,tasks.length)},async()=>{while(next<tasks.length){const i=next++;await tasks[i]();}}));
  for(const x of eligible)result[x.d.id]=!x.failed&&x.parts.every(Array.isArray)?{rows:x.parts.flat(),complete:true}:{complete:false};
  return result;
 }
 const params=valuesParams();
 for(const x of eligible)params.append("ranges",x.range);
 const data=await requestJson(url+"/values:batchGet?"+params,{headers},fetcher,45000);
 if(!Array.isArray(data.valueRanges)||data.valueRanges.length!==eligible.length)return result;
 eligible.forEach(({d},i)=>{
  const v=data.valueRanges[i],name=v?.range?.split("!")[0]?.replace(/^'|'$/g,"").replaceAll("''","'");
  if(name===d.tab&&Array.isArray(v.values)&&v.values.length<=maxRows)result[d.id]={rows:v.values,complete:true};
  else{result[d.id]={complete:false};warn(d.id,"invalid-range");}
 });
 return result;
}
export async function readGoogleSheets(env=process.env,fetcher=fetch){
 if(!verifierConfigured(env))throw Error("Shadow Google access not configured");
 const docs=parseEnv(env,"ENERGY_VERIFIER_SHEETS");
 const access=await accessToken(parseEnv(env,"ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT"),fetcher);
 const headers={Authorization:"Bearer "+access};
 const results=await Promise.all(Object.entries(docs).filter(([k])=>["legacy235","legacy236","v2235","v2236"].includes(k)).map(async ([name,id])=>{
  const defs=datasets.filter(d=>d.document===name);
  try{return await loadDocument(id,defs,headers,fetcher);}
  catch(error){for(const d of defs)warn(d.id,readFailure(error));return Object.fromEntries(defs.map(d=>[d.id,{complete:false}]));}
 }));
 return Object.assign({},...results);
}
// The caller must enforce an existing upstream administrator session.
// No credentials, original rows or raw responses are returned in the report.
export async function runGoogleShadow({upstream,session,env=process.env,fetcher=fetch}){
 if(!verifierConfigured(env))return {status:503,body:{mode:"shadow-read-only",configured:false,error:"Privat läsbehörighet för Google Sheets saknas."}};
 const headers={Authorization:"Bearer "+session};
 const [homeyRead,googleRead]=await Promise.allSettled([
  requestJson(upstream+"/api/manager/logic/variable/",{headers},fetcher),
  readGoogleSheets(env,fetcher)
 ]);
 if(homeyRead.status!=="fulfilled")return {status:503,body:{mode:"shadow-read-only",error:"Homeys verifieringskö kunde inte läsas."}};
 if(googleRead.status!=="fulfilled")return {status:503,body:{mode:"shadow-read-only",error:"Google Sheets kunde inte autentiseras."}};
 const vars=homeyRead.value,sheets=googleRead.value;
 return {status:200,body:{configured:true,...verifySnapshot(queueFromVariables(vars),sheets)}};
}
