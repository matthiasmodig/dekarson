import {createHash} from "node:crypto";
// Independent read-only verifier for the climate export; no control or write APIs.
const rooms=new Set(["allrum","hall","sovrum","sov2","sov3","matplats","kok"]);
const source="Homey komfortsimulering";
const widths={temperatures:7,decisions:9};
const headers={temperatures:["Tid UTC","Rum","Temperatur °C"],decisions:["Tid UTC","Önskat steg","Verkligt steg","Viktad avvikelse °C","Datatäckning %","Orsak","Källa","Simulerad korrigering","Rå historik JSON"]};
const blank=x=>x===""||x===null||x===undefined;
const n=x=>typeof x==="number"&&Number.isFinite(x)?x:typeof x==="string"&&/^-?\d+(?:[.,]\d+)?$/.test(x)?Number(x.replace(",",".")):null;
const stamp=x=>typeof x==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x&&Date.parse(x)%900000===0?x:null;
export function climateKey(kind,row){
 if(!Array.isArray(row))return null;
 const t=stamp(row[0]);if(!t)return null;
 return kind==="temperatures"?(rooms.has(row[1])?"temp:"+t+":"+row[1]:null):"decision:"+t;
}
function validExpected(kind,row,now){
 if(!Array.isArray(row)||row.length!==widths[kind]||!climateKey(kind,row)||Date.parse(row[0])+900000>now||Date.parse(row[0])<now-8*86400000)return false;
 if(kind==="temperatures")return n(row[2])!==null&&n(row[2])>=0&&n(row[2])<=40&&row.slice(3,6).every(blank)&&(row[6]===source||(row[6]==="Homey Insights – återställt kvartmedel (3 × 5 min)"&&now-Date.parse(row[0])>=7200000));
 if(!row.slice(1,3).every(blank)||!blank(row[3])&&n(row[3])===null||!blank(row[4])&&(n(row[4])===null||n(row[4])<0||n(row[4])>100)||typeof row[5]!=="string"||row[5].length>1000||row[6]!==source||!Number.isInteger(n(row[7]))||Math.abs(n(row[7]))>10||typeof row[8]!=="string"||row[8].length>16000)return false;
 try{const x=JSON.parse(row[8]);return x.t===Date.parse(row[0])&&x.correction===n(row[7])}catch{return false}
}
export function normalizeClimateSnapshot(input,now=Date.now()){
 if(input?.version!==1||typeof input.id!=="string"||!/^[a-zA-Z0-9_-]{1,80}$/.test(input.id)||!input.rows)return null;
 const output={version:1,id:input.id,rows:{}};
 const recovery=input.id.startsWith("climate-recovery-");
 if(recovery&&(!Array.isArray(input.rows.decisions)||input.rows.decisions.length!==0))return null;
 for(const kind of Object.keys(widths)){
  const rows=input.rows[kind];if(!Array.isArray(rows)||rows.length>(kind==="temperatures"?4704:672))return null;
  const seen=new Set();for(const row of rows){if(!validExpected(kind,row,now)||kind==="temperatures"&&(recovery?row[6]===source:row[6]!==source))return null;const key=climateKey(kind,row);if(seen.has(key))return null;seen.add(key)}
  output.rows[kind]=rows;
 }
 return output;
}
// Compare JSON structure, including the serialized sensor key, without ignoring actual values.
function canonicalClimateJson(value){
 const normalize=(v,key)=>{
  if(key==="sensorKey"&&typeof v==="string"){try{return normalize(JSON.parse(v),"")}catch{return v}}
  if(Array.isArray(v))return v.map(x=>normalize(x,""));
  if(v!==null&&typeof v==="object")return Object.fromEntries(Object.keys(v).sort().map(k=>[k,normalize(v[k],k)]));
  return v;
 };
 return JSON.stringify(normalize(value,""));
}
function equalCell(a,b,i,kind){
 if(blank(a)||blank(b))return blank(a)&&blank(b);
 if((kind==="temperatures"?[2]:[3,4,7]).includes(i)){const x=n(a),y=n(b);return x!==null&&y!==null&&Math.abs(x-y)<1e-8}
 if(kind==="decisions"&&i===8){try{return canonicalClimateJson(JSON.parse(a))===canonicalClimateJson(JSON.parse(b))}catch{return false}}
 return a===b;
}
export function verifyClimateSnapshot(snapshot,read,now=Date.now()){
 const counts={verified:0,absent:0,duplicate:0,conflict:0,unavailable:0},problems=[],sources={},proofs={};
 for(const kind of Object.keys(widths)){
  const dataset=read[kind],rows=dataset?.rows;
  const complete=dataset?.complete===true&&Array.isArray(rows)&&headers[kind].every((x,i)=>rows[0]?.[i]===x);
  const keys=new Map();let invalid=0;
  if(complete)for(const row of rows.slice(1)){if(row.every(blank))continue;const key=climateKey(kind,row);if(!key){invalid++;continue;}const hits=keys.get(key)||[];hits.push(row);keys.set(key,hits)}
  const fullyRead=complete&&!invalid;
  const snapRows=snapshot.rows[kind];
  const archiveRows=complete?rows.slice(1).filter(row=>!row.every(blank)):[];
  const unique=(values)=>[...new Set(values.filter(x=>typeof x==="string"&&x.length>0))].slice(0,12);
  const times=values=>values.map(row=>stamp(row[0])).filter(Boolean);
  const snapTimes=times(snapRows).sort(),archiveTimes=times(archiveRows).sort();
  const snapKeys=snapRows.map(row=>climateKey(kind,row)).filter(Boolean);
  const archiveKeys=[...keys.keys()];
  const archiveKeySet=new Set(archiveKeys);
  const matchedKeys=snapKeys.filter(key=>archiveKeySet.has(key)).length;
  sources[kind]={complete:fullyRead,invalid,rows:complete?rows.length-1:0,
   snapshotRows:snapRows.length,snapshotFirst:snapTimes[0]||null,snapshotLast:snapTimes.at(-1)||null,
   snapshotRooms:kind==="temperatures"?unique(snapRows.map(row=>row[1])):[],
   snapshotSources:unique(snapRows.map(row=>row[6])),
   archiveFirst:archiveTimes[0]||null,archiveLast:archiveTimes.at(-1)||null,
   archiveRooms:kind==="temperatures"?unique(archiveRows.map(row=>row[1])):[],
   archiveSources:unique(archiveRows.map(row=>row[6])),
   keyMatches:matchedKeys,archiveKeys:archiveKeys.length};
  // Recovered readings are archive coverage, never proof of an original Homey sample.
  if(kind==="temperatures"){
   const recoveredSource="Homey Insights – återställt kvartmedel (3 × 5 min)";
   const recovered=[...keys.entries()].filter(([key,hits])=>hits.length===1&&hits[0][6]===recoveredSource&&n(hits[0][2])!==null&&n(hits[0][2])>=0&&n(hits[0][2])<=40&&hits[0].slice(3,6).every(blank)&&hits[0].slice(7).every(blank));
   const snapshotKeySet=new Set(snapKeys);
   const first=snapTimes[0],last=snapTimes.at(-1);
   sources[kind].recoveredArchiveKeys=recovered.length;
   sources[kind].recoveredWithinSnapshotWindow=recovered.filter(([key,hits])=>!snapshotKeySet.has(key)&&hits[0][0]>=first&&hits[0][0]<=last).length;
  }
  for(const row of snapshot.rows[kind]){
   const key=climateKey(kind,row),matches=keys.get(key)||[];
   let status;
   if(!fullyRead)status="unavailable";
   else if(matches.length===0)status="absent";
   // Require exactly one match. A duplicate cannot authorize an export or a clean receipt.
   else if(matches.every(match=>row.every((x,i)=>equalCell(x,match[i],i,kind))&&match.slice(row.length).every(blank)))status=matches.length===1?"verified":"duplicate";
   else status="conflict";
   counts[status]++;
   // Compact quarter/room slots keep a full day within Homey's string budget.
   if(status==="verified"||status==="absent"){
    const slot=Date.parse(row[0])/900000+":"+(kind==="temperatures"?row[1]:"decision");
    proofs[slot]=(status==="verified"?"+":"-")+createHash("sha256").update(row.map(x=>typeof x==="number"?String(x).replace(".",","):String(x??"").replace(/;/g,"\\u003b")).join(";").replace(/\[\[/g,"[ [").replace(/\]\]/g,"] ]")).digest("hex");}
   if(status!=="absent"&&status!=="verified"&&problems.length<100)problems.push({key,status});
  }
 }
 return {version:1,id:snapshot.id,checkedAt:new Date(now).toISOString(),counts,sources,problems,proofs};
}
