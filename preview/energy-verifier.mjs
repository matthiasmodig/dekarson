// Shadow verifier: pure comparison, no writes, no retry decisions executed here.
// The four spreadsheet IDs are supplied only in Render environment configuration.
const legacyQueue="Energiexport – verifieringskö 235 och 236";
const make=(source,period,family,tab,header)=>({
  id:family==="legacy"?"legacy"+source+"-"+period:"v2-"+source+"-"+period,
  document:family+source, queue:family==="legacy"?legacyQueue:"Energi "+source+" v2 – verifieringskö",
  prefix:source+":"+(family==="v2"?"v2:":"")+period+":",source,period,family,tab,header,
  width:family==="legacy"?(source==="235"?(period==="quarter"?28:41):(period==="quarter"?19:10)):(source==="235"?({quarter:29,hour:18,day:19}[period]):({quarter:21,hour:16,day:14}[period]))
});
export const datasets=Object.freeze([
  make("235","quarter","legacy","235 Kvartsvärden","Export UTC"),
  make("235","hour","legacy","235 Timvärden","Timstart UTC"),
  make("236","quarter","legacy","Kvartsvärden","Export UTC"),
  make("236","hour","legacy","Effekt per timme","Registrerat"),
  ...["235","236"].flatMap(s=>[
    make(s,"quarter","v2","Kvart","Period start UTC"),
    make(s,"hour","v2","Timme","Period start UTC"),
    make(s,"day","v2","Dygn","Lokalt datum")
  ])
]);
const blank=v=>v===null||v===undefined||v==="";
const number=v=>typeof v==="number"&&Number.isFinite(v)?v:
  typeof v==="string"&&/^-?\d+(?:[.,]\d+)?$/.test(v)?Number(v.replace(",",".")):null;
const dateOnly=v=>{
  if(typeof v==="number"&&Number.isInteger(v)&&v>20000&&v<100000)
    return new Date(Date.UTC(1899,11,30)+v*86400000).toISOString().slice(0,10);
  if(typeof v!=="string")return null;
  if(/^\d{4}-\d{2}-\d{2}$/.test(v))return v;
  const m=v.match(/^(\d\d)-(\d\d)-(\d{4})$/);
  return m?m[3]+"-"+m[2]+"-"+m[1]:null;
};
const iso=v=>{
  if(typeof v!=="string")return null;
  if(/^UTC \d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v))v=v.slice(4)+":00Z";
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v))return null;
  const t=Date.parse(v);return Number.isFinite(t)?new Date(t).toISOString():null;
};
const stockholm=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"});
const localHour=t=>stockholm.format(new Date(t));
const old236hour=d=>d.family==="legacy"&&d.source==="236"&&d.period==="hour";
const oldQuarter=d=>d.family==="legacy"&&d.period==="quarter";
function rowKey(d,row){
  if(old236hour(d)){
    const day=dateOnly(row[1]),m=typeof row[2]==="string"&&row[2].match(/^(\d\d):\d\d(?::\d\d)?$/);
    return day&&m?day+" "+m[1]:null;
  }
  if(d.period==="day")return dateOnly(row[0]);
  return iso(row[oldQuarter(d)?1:0]);
}
function expectedKey(d,period){
  if(d.period==="day")return dateOnly(period);
  const t=Date.parse(period);if(!Number.isFinite(t)||!iso(period))return null;
  if(old236hour(d))return localHour(t);
  return iso(period);
}
function ambiguousHour(d,period){
  if(!old236hour(d))return false;
  const t=Date.parse(period);
  return localHour(t)===localHour(t-3600000)||localHour(t)===localHour(t+3600000);
}
function sameCell(d,i,a,b){
  if(blank(a)||blank(b))return blank(a)&&blank(b);
  if((d.period==="day"&&i===0)||(old236hour(d)&&i===1)){
    const x=dateOnly(a),y=dateOnly(b);return x!==null&&x===y;
  }
  const x=number(a),y=number(b);
  if(x!==null||y!==null)return x!==null&&y!==null&&Math.abs(x-y)<=Math.max(1e-10,Math.abs(x)*2e-15);
  const u=iso(a),v=iso(b);
  if(u!==null||v!==null)return u!==null&&u===v;
  return String(a)===String(b);
}
function differences(d,expected,actual,ignoreFirst=false){
  const n=Math.max(expected.length,actual.length),indices=[];
  for(let i=ignoreFirst?1:0;i<n;i++)if(!sameCell(d,i,expected[i],actual[i]))indices.push(i);
  return indices;
}
export function queueFromVariables(vars){
  const values=Object.values(vars?.result??vars??{}),out={};
  for(const name of new Set(datasets.map(d=>d.queue))){
    const matching=values.filter(x=>x?.name===name);
    if(matching.length!==1||typeof matching[0].value!=="string")continue;
    try{const parsed=JSON.parse(matching[0].value);if(parsed&&typeof parsed==="object"&&!Array.isArray(parsed))out[name]=parsed;}catch{}
  }
  return out;
}
// "complete" must mean the entire target tab was read, not a bounded sample.
// A missing, incomplete, unrecognisable or ambiguous source cannot prove absence.
export function verifySnapshot(queues,sheets,{now=Date.now(),graceMs=15*60000,includeDetails=false}={}){
  const checkedAt=new Date(now).toISOString(),summary=[],details=[];
  for(const d of datasets){
    const q=queues[d.queue],read=sheets[d.id],rows=read?.rows;
    const sheetAvailable=Array.isArray(rows)&&rows.length>0&&rows[0]?.[0]===d.header;
    let unkeyed=0,index=new Map();
    // Keep only requested 235 periods in memory. Scan the entire source for
    // malformed rows and retain every match so duplicates still block retries.
    const wanted=d.source==="235"?new Set():null;
    if(wanted&&q&&typeof q==="object"&&!Array.isArray(q)){
      for(const key of Object.keys(q)){
        if(!key.startsWith(d.prefix)||typeof q[key]?.row!=="string")continue;
        const periodKey=expectedKey(d,key.slice(d.prefix.length));
        if(periodKey)wanted.add(periodKey);
      }
    }
    if(sheetAvailable)for(let i=1;i<rows.length;i++){
      const r=rows[i];
      if(wanted&&!Array.isArray(r)){unkeyed++;continue;}
      if(!Array.isArray(r)||r.every(blank))continue;
      const k=rowKey(d,r);
      if(!k){unkeyed++;continue;}
      if(wanted&&!wanted.has(k))continue;
      if(!index.has(k))index.set(k,[]);index.get(k).push(r);
    }
    const queueAvailable=!!q&&typeof q==="object"&&!Array.isArray(q);
    const counts={verified:0,verifiedPayload:0,duplicate:0,conflict:0,absent:0,pending:0,unavailable:0,blocked:0,archived:0,invalid:0};
    for(const [key,item] of Object.entries(queueAvailable?q:{})){
      if(!key.startsWith(d.prefix))continue;
      const period=key.slice(d.prefix.length);
      let status,other={};
      if(item?.status==="blocked"){status="blocked";}
      else if(item?.status==="verified"&&typeof item.rowHash==="string"&&typeof item.row!=="string"){status="archived";}
      else if(!item||!["verified","sent","uncertain","retry"].includes(item.status)||typeof item.row!=="string"){status="invalid";}
      else{
        const expected=item.row.split(";"),k=expectedKey(d,period);
        if(!k||rowKey(d,expected)!==k){status="invalid";}
        else if(!sheetAvailable){status="unavailable";}
        else if(ambiguousHour(d,period)){status="conflict";other.reason="Ambiguous local hour";}
        else{
          const matches=index.get(k)||[];
          if(matches.length>1){status="duplicate";other.count=matches.length;}
          else if(matches.length===1){
            const diff=differences(d,expected,matches[0]);
            if(!diff.length)status="verified";
            else if((oldQuarter(d)||old236hour(d))&&diff.length===1&&diff[0]===0)status="verifiedPayload";
            else{status="conflict";other.columns=diff.map(x=>x+1);}
          }else if(read.complete!==true||unkeyed)status="unavailable";
          else if(!Number.isFinite(Date.parse(item.attemptAt))||Date.parse(item.attemptAt)>now-graceMs)status="pending";
          else status="absent";
        }
      }
      counts[status]++;
      if(includeDetails)details.push({dataset:d.id,key,status,originalStatus:item?.status,attemptAt:item?.attemptAt??null,...other});
    }
    summary.push({dataset:d.id,source:d.source,period:d.period,family:d.family,queueAvailable,sheetAvailable,complete:sheetAvailable&&read.complete===true&&!unkeyed,unkeyed,counts});
  }
  const totals=Object.fromEntries(Object.keys(summary[0].counts).map(k=>[k,summary.reduce((n,x)=>n+x.counts[k],0)]));
  return {version:1,mode:"shadow-read-only",checkedAt,summary,totals,...(includeDetails?{details}:{})};
}
