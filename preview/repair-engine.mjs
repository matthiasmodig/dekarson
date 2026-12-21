const finite=Number.isFinite;
const parseValue=x=>{if(typeof x==="number")return x;if(typeof x==="string"&&x.trim()!=="")return Number(x.replace(",","."));return null;};
const iso=x=>{
 if(typeof x==="string"&&finite(Date.parse(x)))return new Date(x).toISOString();
 if(typeof x==="number"&&finite(x))return new Date(x*60000).toISOString();
 return null;
};
function stockholmMidnight(day){
 const [y,m,d]=day.split("-").map(Number),target=Date.UTC(y,m-1,d);
 const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
 let guess=target;
 for(let i=0;i<4;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x=>[x.type,x.value]));const represented=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second),next=target-(represented-guess);if(next===guess)break;guess=next;}
 return guess;
}
const close=(a,b)=>a!==null&&b!==null&&Math.abs(a-b)<=Math.max(0.00001,Math.abs(b)*0.00001);
// Homey export/period-archive schema: 0 export time, 1 quarter start, 2 minutes,
// 3 total, 4 heat, 5 house (may be negative), 6 EV, 7 other, 18 negative-minute audit.
function validExportRow(row,t){
 if(!Array.isArray(row))return false;
 // v2 queue/archive rows: start, end, total kWh, cost, rate, coverage minutes,
 // heat, household, EV/other components, source, exportedAt, diagnostics..., quality.
 if(row[0]===t){
  if(row.length<29||row[1]!==new Date(Date.parse(t)+900000).toISOString()||parseValue(row[5])!==15)return false;
  const total=parseValue(row[2]),parts=[6,7,8,9,10].map(i=>parseValue(row[i]));
  if(total===null||total<0||parts.some(v=>v===null))return false;
  if(parts[0]<0||parts[2]<0||parts[3]<0||parts[4]<0||!close(parts.reduce((a,v)=>a+v,0),total))return false;
  const rate=parseValue(row[4]);
  return rate!==null&&rate>=0&&typeof row[28]==="string"&&row[28].length>0;
 }
 // Legacy rows: export time, quarter start, minutes, total, heat, house, EV, other...
 if(row.length<28||row[1]!==t||parseValue(row[2])!==15)return false;
 const total=parseValue(row[3]),parts=[4,5,6,7].map(i=>parseValue(row[i]));
 if(total===null||total<0||parts.some(v=>v===null))return false;
 if(parts[0]<0||parts[2]<0||parts[3]<0||!close(parts.reduce((a,v)=>a+v,0),total))return false;
 const negativeMinutes=parseValue(row[18]),rate=parseValue(row[19]);
 return negativeMinutes!==null&&negativeMinutes>=0&&rate!==null&&rate>=0&&typeof row[27]==="string"&&row[27].length>0;
}
function validRawQuarter(t,r){
 if(!r||typeof r!=="object"||Array.isArray(r))return {ok:false,reason:"raw-record-missing"};
 const start=Date.parse(t);if(!finite(start)||start%900000!==0)return {ok:false,reason:"invalid-quarter-timestamp"};
 if(parseValue(r.minutes)!==15)return {ok:false,reason:"coverage-not-15-min"};
 // negativeMinutes is a diagnostic count of minutes with negative household energy,
 // not a missing-data flag. Household energy may legitimately be negative.
 const negativeMinutes=parseValue(r.negativeMinutes)??0;
 if(negativeMinutes<0)return {ok:false,reason:"invalid-negative-minute-audit"};
 const total=parseValue(r.total);if(total===null||total<0)return {ok:false,reason:"invalid-total-energy"};
 const parts=["heat","house","ev","other"].map(k=>parseValue(r[k]));
 if(parts.some(v=>v===null))return {ok:false,reason:"energy-components-missing-or-invalid"};
 if(parts[0]<0||parts[2]<0||parts[3]<0)return {ok:false,reason:"invalid-energy-components"};
 if(!close(parts.reduce((a,v)=>a+v,0),total))return {ok:false,reason:"energy-balance-mismatch"};
 return {ok:true,total,recoveredMinutes:parseValue(r.recoveredMinutes)||0};
}
function inferPrice(t,quarters){
 const hour=Math.floor(Date.parse(t)/3600000)*3600000;
 const sameHour=Object.entries(quarters||{}).filter(([key,p])=>key!==t&&Date.parse(key)>=hour&&Date.parse(key)<hour+3600000&&parseValue(p?.base)!==null&&parseValue(p?.rate235)!==null&&typeof p.quality==="string"&&p.quality.startsWith("Tibber Homey")&&typeof p.observedAt==="string"&&finite(Date.parse(p.observedAt)));
 if(sameHour.length<2)return null;
 const first=sameHour[0][1],base=parseValue(first.base),rate235=parseValue(first.rate235);
 if(!sameHour.every(([,p])=>parseValue(p.base)===base&&parseValue(p.rate235)===rate235))return null;
 // Fee must be supported by contemporaneous price observations; no silent write.
 if(Math.abs(rate235-base-0.448)>1e-8)return null;
 return {base,rate235,quality:"Tibber Homey – same-hour consensus",sourceKeys:sameHour.map(([key])=>key).sort()};
}
export function buildRepairPlan({now=new Date().toISOString(),rawHistory={},archive={},queue={},priceHistory={},exportedRows=[]}={}){
 const dayFmt=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"});
 const today=dayFmt.format(new Date(now)),todayStart=stockholmMidnight(today);
 const [ty,tm,td]=today.split("-").map(Number),day=new Date(Date.UTC(ty,tm-1,td)-86400000).toISOString().slice(0,10);
 const start=stockholmMidnight(day),end=todayStart,expectedCount=Math.round((end-start)/900000),rows=new Map();
 for(const r of Array.isArray(exportedRows)?exportedRows:[]){const t=iso(Array.isArray(r)?r[1]:null);if(t)rows.set(t,r);}
 const raw=rawHistory?.quarters&&typeof rawHistory.quarters==="object"?rawHistory.quarters:{},archived=archive&&typeof archive==="object"?archive:{},queued=queue&&typeof queue==="object"?queue:{};
 const expected=[];
 for(let i=0;i<expectedCount;i++){
  const t=new Date(start+i*900000).toISOString(),existing=rows.has(t);
  const a=Object.entries(archived).find(([k])=>k.endsWith(t))?.[1],q=queued["235:quarter:"+t]||queued["235:v2:quarter:"+t];
  const rawItem=raw[t],archiveValid=!!a&&validExportRow(a,t);let source=null,record=null,check={ok:false,reason:"no-recovery-source"};
  // Period archive is an export snapshot, not an independent raw measurement source.
  // Never use it to create a fresh export candidate when the queue audit is absent.
  if(rawItem){source="raw-homey-history";record=rawItem;check=validRawQuarter(t,rawItem);}
  else if(a){source="period-archive";record=a;check={ok:false,reason:archiveValid?"archive-without-queue-audit":"archive-row-check"};}
  const price=priceHistory?.quarters?.[t],rate=parseValue(price?.rate235);
  const priceOk=rate!==null&&rate>=0&&typeof price?.quality==="string"&&price.quality.length>0;
  const inferredPrice=priceOk?null:inferPrice(t,priceHistory?.quarters);
  const qrow=typeof q?.row==="string"?q.row.split(";"):null;
  const queueRowOk=qrow&&validExportRow(qrow,t);
  let status="missing",reason="no-recovery-source";
  if(existing){status="already-exported";reason="verified-export-exists";}
  else if(q?.status==="verified"&&queueRowOk){status="already-exported";reason="verified-export-audit";}
  else if(q&&["sent","uncertain","retry"].includes(q.status)&&queueRowOk){status="awaiting-verification";reason="export-attempt-awaiting-independent-verification";}
  else if(q){status="needs-review";reason="export-audit-not-verified-or-row-invalid";}
  else if(a){status="needs-review";reason=archiveValid?"archive-without-queue-audit":"archive-row-check";}
  else if(source&&check.ok&&priceOk){status="recoverable-candidate";reason="source-and-price-records-pass-basic-checks";}
  else if(source&&check.ok&&inferredPrice){status="price-reconstruction-candidate";reason="two-or-more-same-hour-price-observations-agree";}
  else if(source){status="needs-review";reason=priceOk?check.reason:"price-source-missing-or-invalid";}
  expected.push({timestamp:t,status,reason,source,queueStatus:q?.status||null,totalKwh:source==="period-archive"?parseValue(record?.[3]):source==="raw-homey-history"?parseValue(record?.total):null,recoveredMinutes:source==="raw-homey-history"?(check.recoveredMinutes||0):0,priceStatus:priceOk?"verified":inferredPrice?"same-hour-consensus-candidate":"missing",inferredPrice});
 }
 const counts=expected.reduce((a,x)=>(a[x.status]=(a[x.status]||0)+1,a),{});
 return {property:"235",day,generatedAt:now,expected:expectedCount,counts,missing:expected.filter(x=>x.status!=="already-exported"),candidates:expected.filter(x=>x.status==="recoverable-candidate"),priceCandidates:expected.filter(x=>x.status==="price-reconstruction-candidate"),awaitingVerification:expected.filter(x=>x.status==="awaiting-verification"),readOnly:true,writePerformed:false,policy:"Read-only diagnosis. Negative-minute audit values do not invalidate a quarter; negative household energy is permitted when component totals reconcile. No values are written or overwritten. Price reconstruction remains a candidate only and requires a separately approved source write and independent verification; exports use the existing Homey lock and verifier."};
}
