const finite=Number.isFinite;
const parseValue=x=>{if(typeof x==="number")return x;if(typeof x==="string"&&x.trim()!=="")return Number(x.replace(",","."));return null;};
const iso=x=>{
 if(typeof x==="string"&&finite(Date.parse(x)))return new Date(x).toISOString();
 if(typeof x==="number"&&finite(x))return new Date(x*60000).toISOString();
 return null;
};
function stockholmMidnight(day){
 const [y,m,d]=day.split("-").map(Number);
 const target=Date.UTC(y,m-1,d);
 const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
 let guess=target;
 for(let i=0;i<4;i++){
  const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x=>[x.type,x.value]));
  const represented=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute),Number(p.second));
  const offset=represented-guess;
  const next=target-offset;
  if(next===guess)break;
  guess=next;
 }
 return guess;
}
function validRawQuarter(t,r){
 if(!r||typeof r!=="object"||Array.isArray(r))return {ok:false,reason:"raw-record-missing"};
 const start=Date.parse(t);
 if(!finite(start)||start%900000!==0)return {ok:false,reason:"invalid-quarter-timestamp"};
 if(r.minutes!==15)return {ok:false,reason:"coverage-not-15-min"};
 if((parseValue(r.negativeMinutes)??0)!==0)return {ok:false,reason:"negative-energy-minutes"};
 const total=parseValue(r.total);
 if(total===null||total<0)return {ok:false,reason:"invalid-total-energy"};
 const parts=["heat","house","ev","other"].map(k=>parseValue(r[k]));
 if(parts.some(v=>v===null||v<0))return {ok:false,reason:"energy-components-missing-or-invalid"};
 const sum=parts.reduce((a,v)=>a+v,0);
 if(Math.abs(sum-total)>Math.max(0.00001,total*0.00001))return {ok:false,reason:"energy-balance-mismatch"};
 return {ok:true,total,recoveredMinutes:parseValue(r.recoveredMinutes)||0};
}
function inferPrice(t,quarters){
 const hour=Math.floor(Date.parse(t)/3600000)*3600000;
 const sameHour=Object.entries(quarters||{}).filter(([key,p])=>
  key!==t&&Date.parse(key)>=hour&&Date.parse(key)<hour+3600000&&
  Number.isFinite(p?.base)&&Number.isFinite(p?.rate235)&&
  typeof p.quality==="string"&&p.quality.startsWith("Tibber Homey")&&
  typeof p.observedAt==="string"&&finite(Date.parse(p.observedAt)));
 if(sameHour.length<2)return null;
 const first=sameHour[0][1];
 const consistent=sameHour.every(([,p])=>p.base===first.base&&p.rate235===first.rate235);
 if(!consistent||Math.abs(first.rate235-first.base-0.448)>1e-8)return null;
 return {base:first.base,rate235:first.rate235,quality:"Tibber Homey – same-hour consensus",sourceKeys:sameHour.map(([key])=>key).sort()};
}
export function buildRepairPlan({now=new Date().toISOString(),rawHistory={},archive={},queue={},priceHistory={},exportedRows=[]}={}){
 const dayFmt=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"});
 const today=dayFmt.format(new Date(now));
 const todayStart=stockholmMidnight(today);
 const [ty,tm,td]=today.split("-").map(Number);
 const day=new Date(Date.UTC(ty,tm-1,td)-86400000).toISOString().slice(0,10);
 const start=stockholmMidnight(day);
 const end=todayStart;
 const expectedCount=Math.round((end-start)/900000);
 const rows=new Map();
 for(const r of Array.isArray(exportedRows)?exportedRows:[]){
  const t=iso(Array.isArray(r)?r[0]:null);if(t)rows.set(t,r);
 }
 const raw=rawHistory?.quarters&&typeof rawHistory.quarters==="object"?rawHistory.quarters:{};
 const archived=archive&&typeof archive==="object"?archive:{};
 const queued=queue&&typeof queue==="object"?queue:{};
 const expected=[];
 for(let i=0;i<expectedCount;i++){
  const t=new Date(start+i*900000).toISOString();
  const existing=rows.has(t);
  const a=Object.entries(archived).find(([k])=>k.endsWith(t))?.[1];
  const q=queued["235:quarter:"+t]||queued["235:v2:quarter:"+t];
  const rawItem=raw[t];
  let source=null,record=null;
  if(a){source="period-archive";record=a;}
  else if(rawItem){source="raw-homey-history";record=rawItem;}
  const price=priceHistory?.quarters?.[t];
  const check=source==="period-archive"
   ? {ok:Array.isArray(record)&&record[0]===t&&record[1]===new Date(Date.parse(t)+900000).toISOString()&&parseValue(record[2])!==null&&parseValue(record[2])>=0&&parseValue(record[3])!==null&&parseValue(record[3])>=0&&parseValue(record[4])!==null&&parseValue(record[4])>=0&&parseValue(record[5])===15,reason:"archive-row-check"}
   : validRawQuarter(t,record);
  const priceOk=Number.isFinite(price?.rate235)&&price.rate235>=0&&typeof price.quality==="string"&&price.quality.length>0;
  const inferredPrice=priceOk?null:inferPrice(t,priceHistory?.quarters);
  const recoveredMinutes=source==="raw-homey-history"?(check.recoveredMinutes||0):0;
  let status="missing",reason="no-recovery-source";
  if(existing){status="already-exported";reason="verified-export-exists";}
  else if(q?.status==="verified"&&typeof q.row==="string"&&q.row.split(";")[1]===t&&parseValue(q.row.split(";")[2])===15&&parseValue(q.row.split(";")[3])!==null&&parseValue(q.row.split(";")[3])>=0&&parseValue(q.row.split(";")[18])===0){status="already-exported";reason="verified-export-audit";}
  else if(q&&["sent","uncertain","retry"].includes(q.status)){status="awaiting-verification";reason="export-attempt-awaiting-independent-verification";}
  else if(q){status="needs-review";reason="export-audit-not-verified-or-row-invalid";}
  else if(source&&check.ok&&priceOk){status="recoverable-candidate";reason="source-and-price-records-pass-basic-checks";}
  else if(source&&check.ok&&inferredPrice){status="price-reconstruction-candidate";reason="two-or-more-same-hour-price-observations-agree";}
  else if(source){status="needs-review";reason=priceOk?check.reason:"price-source-missing-or-invalid";}
  expected.push({timestamp:t,status,reason,source,queueStatus:q?.status||null,totalKwh:source==="period-archive"?parseValue(record?.[2]):source==="raw-homey-history"?parseValue(record?.total):null,recoveredMinutes,priceStatus:priceOk?"verified":inferredPrice?"same-hour-consensus-candidate":"missing",inferredPrice});
 }
 const counts=expected.reduce((a,x)=>(a[x.status]=(a[x.status]||0)+1,a),{});
 return {property:"235",day,generatedAt:now,expected:expectedCount,counts,missing:expected.filter(x=>x.status!=="already-exported"),candidates:expected.filter(x=>x.status==="recoverable-candidate"),priceCandidates:expected.filter(x=>x.status==="price-reconstruction-candidate"),awaitingVerification:expected.filter(x=>x.status==="awaiting-verification"),readOnly:true,writePerformed:false,policy:"No values are written or overwritten. Price reconstruction candidates require a separate source write and independent verification; export attempts remain under the existing Homey verifier and retry lock."};
}
