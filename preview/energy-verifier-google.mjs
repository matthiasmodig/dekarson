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
async function requestJson(url,options={},fetcher=fetch){
 const res=await fetcher(url,{...options,redirect:"error",signal:AbortSignal.timeout(25000)});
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
async function loadDocument(id,definitions,headers,fetcher){
 const url=sheetsRoot+encodeURIComponent(id);
 const metadata=await requestJson(url+"?fields=sheets(properties(title,gridProperties(rowCount,columnCount)) )".replaceAll(" ",""),{headers},fetcher);
 const result={},eligible=[];
 for(const d of definitions){
  const grid=metadata.sheets?.find(s=>s.properties?.title===d.tab)?.properties?.gridProperties;
  if(!Number.isInteger(grid?.rowCount)||grid.rowCount<1||grid.rowCount>maxRows||grid.columnCount<d.width){result[d.id]={complete:false};continue;}
  eligible.push({d,range:quoteName(d.tab)+"!A1:"+column(d.width)+grid.rowCount});
 }
 if(!eligible.length)return result;
 const params=new URLSearchParams({valueRenderOption:"UNFORMATTED_VALUE",dateTimeRenderOption:"SERIAL_NUMBER",majorDimension:"ROWS"});
 for(const x of eligible)params.append("ranges",x.range);
 const data=await requestJson(url+"/values:batchGet?"+params,{headers},fetcher);
 if(!Array.isArray(data.valueRanges)||data.valueRanges.length!==eligible.length)return result;
 eligible.forEach(({d},i)=>{
  const v=data.valueRanges[i],name=v?.range?.split("!")[0]?.replace(/^'|'$/g,"").replaceAll("''","'");
  if(name===d.tab&&Array.isArray(v.values)&&v.values.length<=maxRows)result[d.id]={rows:v.values,complete:true};
  else result[d.id]={complete:false};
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
  catch{return Object.fromEntries(defs.map(d=>[d.id,{complete:false}]));}
 }));
 return Object.assign({},...results);
}
// The caller must enforce an existing upstream administrator session.
// No credentials, original rows or raw responses are returned in the report.
export async function runGoogleShadow({upstream,session,env=process.env,fetcher=fetch}){
 if(!verifierConfigured(env))return {status:503,body:{mode:"shadow-read-only",configured:false,error:"Privat läsbehörighet för Google Sheets saknas."}};
 const headers={Authorization:"Bearer "+session};
 let vars;
 try{vars=await requestJson(upstream+"/api/manager/logic/variable/",{headers},fetcher);}
 catch{return {status:503,body:{mode:"shadow-read-only",error:"Homeys verifieringskö kunde inte läsas."}};}
 let sheets;
 try{sheets=await readGoogleSheets(env,fetcher);}
 catch{return {status:503,body:{mode:"shadow-read-only",error:"Google Sheets kunde inte autentiseras."}};}
 return {status:200,body:{configured:true,...verifySnapshot(queueFromVariables(vars),sheets)}};
}
