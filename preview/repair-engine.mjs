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
 return {ok:true,total};
}
export function buildRepairPlan({now=new Date().toISOString(),rawHistory={},archive={},queue={},exportedRows=[]}={}){
 const dayFmt=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"});
 const today=dayFmt.format(new Date(now));
 const todayStart=stockholmMidnight(today);
 const dayFmtPrev=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"});
 const day=dayFmtPrev.format(new Date(todayStart-86400000));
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
  const q=queued["235:v2:quarter:"+t];
  const rawItem=raw[t];
  let source=null,record=null;
  if(a){source="period-archive";record=a;}
  else if(rawItem){source="raw-homey-history";record=rawItem;}
  const check=source==="period-archive"
   ? {ok:Array.isArray(record)&&record[0]===t&&record[1]===new Date(Date.parse(t)+900000).toISOString()&&parseValue(record[2])!==null&&parseValue(record[2])>=0,reason:"archive-row-check"}
   : validRawQuarter(t,record);
  let status="missing",reason="no-recovery-source";
  if(existing){status="already-exported";reason="verified-export-exists";}
  else if(q?.status==="verified"&&typeof q.row==="string"){status="queue-verified";reason="verified-queue-row-available";}
  else if(source&&check.ok){status="recoverable-candidate";reason="source-record-passes-basic-checks";}
  else if(source){status="needs-review";reason:check.reason;}
  expected.push({timestamp:t,status,reason,source,queueStatus:q?.status||null,totalKwh:source==="period-archive"?parseValue(record?.[2]):source==="raw-homey-history"?parseValue(record?.total):null});
 }
 const counts=expected.reduce((a,x)=>(a[x.status]=(a[x.status]||0)+1,a),{});
 return {property:"235",day,generatedAt:now,expected:expectedCount,counts,missing:expected.filter(x=>x.status!=="already-exported"),candidates:expected.filter(x=>["recoverable-candidate","queue-verified"].includes(x.status)),readOnly:true,writePerformed:false,policy:"No values are written or overwritten. Candidate rows require full source and energy-balance validation before re-export."};
}
