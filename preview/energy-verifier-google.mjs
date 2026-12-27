import {createSign} from "node:crypto";
import {datasets,queueFromVariables,verifySnapshot} from "./energy-verifier.mjs";
const tokenUrl="https://oauth2.googleapis.com/token";
const scope="https://www.googleapis.com/auth/spreadsheets.readonly";
const copyScope="https://www.googleapis.com/auth/spreadsheets";
// This dedicated private scratch file contains two retained diagnostic copies.
// Neither diagnostic tab is ever a verification source or cleanup target.
const bufferBaselines=new Set([85796992,853005022]);
const legacy235SheetIds={"legacy235-quarter":235030,"legacy235-hour":235001};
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
async function accessToken(account,fetcher,tokenScope=scope){
 const now=Math.floor(Date.now()/1000),head=b64({alg:"RS256",typ:"JWT"}),claim=b64({iss:account.client_email,scope:tokenScope,aud:tokenUrl,iat:now,exp:now+300}),body=head+"."+claim;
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
function valuesParams(literalOnly=false){return new URLSearchParams({valueRenderOption:literalOnly?"FORMULA":"UNFORMATTED_VALUE",dateTimeRenderOption:"SERIAL_NUMBER",majorDimension:"ROWS"});}
function safeLiteralRows(rows){
 return rows.every(row=>Array.isArray(row)&&row.every(v=>typeof v!=="string"||(!v.startsWith("=")&&!/^#(?:REF!|VALUE!|N\/A|ERROR!|DIV\/0!|NAME\?|NUM!|NULL!)/.test(v))));
}
function validRange(v,d,start,end){
 const name=v?.range?.split("!")[0]?.replace(/^'|'$/g,"").replaceAll("''","'");
 const cells=v?.range?.split("!")[1]?.replaceAll("$","");
 return name===d.tab&&cells==="A"+start+":"+column(d.width)+end;
}
async function loadDocument(id,definitions,headers,fetcher,literalOnly=false){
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
     const params=valuesParams(literalOnly);params.append("ranges",quoteName(x.d.tab)+"!A"+start+":"+column(x.d.width)+end);
     try{
      const data=await requestJson(url+"/values:batchGet?"+params,{headers},fetcher,35000);
      const v=data.valueRanges?.[0],rows=v?.values??[];
      if(data.valueRanges?.length!==1||!validRange(v,x.d,start,end)||!Array.isArray(rows)||rows.length>end-start+1||rows.some(r=>!Array.isArray(r)||r.length>x.d.width)){x.failed=true;warn(x.d.id,"invalid-chunk");return;}
      if(literalOnly&&!safeLiteralRows(rows)){x.failed=true;warn(x.d.id,"copied-formula-or-error");return;}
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
 const params=valuesParams(literalOnly);
 for(const x of eligible)params.append("ranges",x.range);
 const data=await requestJson(url+"/values:batchGet?"+params,{headers},fetcher,45000);
 if(!Array.isArray(data.valueRanges)||data.valueRanges.length!==eligible.length)return result;
 eligible.forEach(({d,rowCount},i)=>{
  const v=data.valueRanges[i],name=v?.range?.split("!")[0]?.replace(/^'|'$/g,"").replaceAll("''","'");
  if(name===d.tab&&validRange(v,d,1,rowCount)&&Array.isArray(v.values)&&v.values.length<=rowCount&&v.values.every(r=>Array.isArray(r)&&r.length<=d.width)&&(!literalOnly||safeLiteralRows(v.values)))result[d.id]={rows:v.values,complete:true};
  else{result[d.id]={complete:false};warn(d.id,"invalid-range");}
 });
 return result;
}
// Work around the slow legacy workbook by snapshotting only its two export
// tabs. No energy workbook is writable by the service account. All mutation
// (copy destination and cleanup) is confined to the separate scratch workbook.
async function load235ViaBuffer({sourceId,bufferId,docs,defs,account,headers,fetcher}){
 const result=Object.fromEntries(defs.map(d=>[d.id,{complete:false}]));
 if(!/^[A-Za-z0-9_-]{20,128}$/.test(bufferId)||Object.values(docs).includes(bufferId)){
  for(const d of defs)warn(d.id,"invalid-buffer-id");return result;
 }
 const sourceUrl=sheetsRoot+encodeURIComponent(sourceId),bufferUrl=sheetsRoot+encodeURIComponent(bufferId);
 const fields="?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))";
 const [source,buffer]=await Promise.all([
  requestJson(sourceUrl+fields,{headers},fetcher,45000),
  requestJson(bufferUrl+fields,{headers},fetcher,45000)
 ]);
 const existing=buffer.sheets?.map(s=>s.properties?.sheetId);
 // Stop rather than deleting an unrecognized tab or accumulating scratch copies
 // if an earlier run was interrupted before its cleanup completed.
 if(!Array.isArray(existing)||existing.length!==bufferBaselines.size||!existing.every(id=>bufferBaselines.has(id))||new Set(existing).size!==bufferBaselines.size){
  for(const d of defs)warn(d.id,"buffer-needs-inspection");return result;
 }
 const writeToken=await accessToken(account,fetcher,copyScope);
 const writeHeaders={Authorization:"Bearer "+writeToken,"Content-Type":"application/json"};
 const copied=[],copyDefs=[];
 try{
  // Sequential copies avoid concurrent changes to the destination workbook.
  for(const d of defs){
   const gid=legacy235SheetIds[d.id],p=source.sheets?.find(s=>s.properties?.sheetId===gid)?.properties,g=p?.gridProperties;
   if(p?.title!==d.tab||!Number.isInteger(g?.rowCount)||g.rowCount<1||g.rowCount>maxRows||g.columnCount!==d.width){warn(d.id,"invalid-source-grid");continue;}
   try{
    const c=await requestJson(sourceUrl+"/sheets/"+gid+":copyTo",{method:"POST",headers:writeHeaders,body:JSON.stringify({destinationSpreadsheetId:bufferId})},fetcher,60000);
    if(!Number.isInteger(c.sheetId)||c.sheetId<0||bufferBaselines.has(c.sheetId)||copied.includes(c.sheetId)){warn(d.id,"invalid-copy-id");continue;}
    copied.push(c.sheetId);
    if(typeof c.title!=="string"||!c.title||c.title.includes("!")||!Number.isInteger(c.gridProperties?.rowCount)||c.gridProperties.rowCount<g.rowCount||c.gridProperties.rowCount>maxRows||c.gridProperties.columnCount!==d.width){warn(d.id,"invalid-copy-grid");continue;}
    copyDefs.push({...d,tab:c.title});
   }catch(error){warn(d.id,readFailure(error));}
  }
  if(copyDefs.length){
   // FORMULA rendering returns literal cell values without evaluating formulas.
   // If a copied tab contains a formula or spreadsheet error, fail closed instead
   // of treating changed references or missing values as valid evidence.
   try{Object.assign(result,await loadDocument(bufferId,copyDefs,headers,fetcher,true));}
   catch(error){for(const d of copyDefs)warn(d.id,readFailure(error));}
  }
  console.log("ENERGY_SHADOW_BUFFER_RESULT "+JSON.stringify({copied:copied.length,complete:Object.values(result).filter(x=>x.complete).length}));
 }finally{
  if(copied.length){
   try{
    await requestJson(bufferUrl+":batchUpdate",{method:"POST",headers:writeHeaders,body:JSON.stringify({requests:copied.map(sheetId=>({deleteSheet:{sheetId}}))})},fetcher,60000);
    console.log("ENERGY_SHADOW_BUFFER_CLEANUP "+JSON.stringify({removed:copied.length}));
   }catch(error){console.warn("ENERGY_SHADOW_BUFFER_CLEANUP_FAILED "+JSON.stringify({reason:readFailure(error)}));}
  }
 }
 return result;
}
export async function readGoogleSheets(env=process.env,fetcher=fetch,selectedDatasetIds=null){
 if(!verifierConfigured(env))throw Error("Shadow Google access not configured");
 const docs=parseEnv(env,"ENERGY_VERIFIER_SHEETS");
 const account=parseEnv(env,"ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT");
 const selected=selectedDatasetIds===null?datasets:datasets.filter(d=>selectedDatasetIds.has(d.id));
 if(!selected.length)return {};
 const access=await accessToken(account,fetcher);
 const headers={Authorization:"Bearer "+access};
 const results=await Promise.all(Object.entries(docs).filter(([k])=>selected.some(d=>d.document===k)).map(async ([name,id])=>{
  const defs=selected.filter(d=>d.document===name);
  try{
   if(name==="legacy235"&&env.ENERGY_VERIFIER_235_BUFFER)
    return await load235ViaBuffer({sourceId:id,bufferId:env.ENERGY_VERIFIER_235_BUFFER,docs,defs,account,headers,fetcher});
   return await loadDocument(id,defs,headers,fetcher);
  }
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

// Climate verification is a separate read-only source, not part of energy queue accounting.
export async function readClimateSheets(env=process.env,fetcher=fetch){
 const id=env.CLIMATE_VERIFIER_SHEET_ID,account=parseEnv(env,"ENERGY_VERIFIER_GOOGLE_SERVICE_ACCOUNT");
 if(!/^[A-Za-z0-9_-]{20,128}$/.test(id||"")||!account?.private_key||!account?.client_email)throw Error("Climate read source not configured");
 // Fail closed if configuration points to a different workbook than the climate exporter.
 if(id!=="1Xbpz_J9UvWXbyGjnO-CrsAiSBLrXHYFz_sSkqZY8VMk")throw Error("Climate archive identity mismatch");
 const token=await accessToken(account,fetcher);
 const definitions=[{id:"temperatures",tab:"Temperaturer",width:7},{id:"decisions",tab:"Styrbeslut",width:9}];
 return loadDocument(id,definitions,{Authorization:"Bearer "+token},fetcher);
}

