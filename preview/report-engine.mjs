const stockholmDate = new Intl.DateTimeFormat("sv-SE", { timeZone:"Europe/Stockholm", year:"numeric", month:"2-digit", day:"2-digit" });
const stockholmParts = new Intl.DateTimeFormat("en-GB", { timeZone:"Europe/Stockholm", hour:"2-digit", minute:"2-digit", hourCycle:"h23" });
const localDay = value => stockholmDate.format(new Date(value));
const localMinute = value => { const p=stockholmParts.formatToParts(new Date(value)); return Number(p.find(x=>x.type==="hour").value)*60+Number(p.find(x=>x.type==="minute").value); };
const finite = Number.isFinite;
const num = x => typeof x==="number"&&finite(x)?x:null;
const iso = x => typeof x==="string"&&finite(Date.parse(x))?Date.parse(x):null;
function cleanRows(rows){return (Array.isArray(rows)?rows:[]).filter(r=>Array.isArray(r)&&iso(r[0])!==null);}
function quarterSet(rows,day,endMinute,vpRows=[]){
 const selected=cleanRows(rows).filter(r=>localDay(r[0])===day&&localMinute(r[0])<endMinute&&iso(r[0])%900000===0&&iso(r[1])===iso(r[0])+900000);
 const byTime=new Map();let duplicates=0;
 for(const r of selected){const k=new Date(iso(r[0])).toISOString();if(byTime.has(k)){duplicates++;continue;}byTime.set(k,r);}
 const expected=Math.floor(endMinute/15),missing=Math.max(0,expected-byTime.size);
 const ordered=[...byTime.values()].sort((a,b)=>iso(a[0])-iso(b[0]));
 const complete=expected>0&&missing===0&&duplicates===0&&ordered.every(r=>num(r[5])!==null&&r[5]>=14.25);
 const sum=(i)=>{const vals=ordered.map(r=>num(r[i]));return complete&&vals.every(v=>v!==null)?vals.reduce((a,b)=>a+b,0):null;};
 const vpByTime=new Map(cleanRows(vpRows).map(r=>[new Date(iso(r[0])).toISOString(),r]));
 const weather=ordered.map(r=>({energy:r,vp:vpByTime.get(new Date(iso(r[0])).toISOString())}));
 const weatherComplete=complete&&weather.length===expected&&weather.every(x=>x.vp&&num(x.vp[5])!==null&&num(x.vp[12])!==null&&x.vp[12]>=14.25);
 const degreeDays=weatherComplete?weather.reduce((a,x)=>a+Math.max(0,17-x.vp[5])*15/1440,0):null;
 const heating=sum(6);
 return {day,expected,found:byTime.size,missing,duplicates,complete,minutes:ordered.reduce((a,r)=>a+(num(r[5])||0),0),totalKwh:sum(2),costKr:sum(3),heatingKwh:heating,householdKwh:sum(7),teslaKwh:sum(8),zoeKwh:sum(9),otherKwh:sum(10),weatherComplete,degreeDays,kwhPerGd:degreeDays>0&&heating!==null?heating/degreeDays:null,lastTimestamp:ordered.at(-1)?.[0]||null};
}
function climateSummary(temperatures,decisions,day,now){
 const ts=cleanRows(temperatures).filter(r=>localDay(r[0])===day);
 const ds=cleanRows(decisions).filter(r=>localDay(r[0])===day);
 const latest=(rows)=>rows.sort((a,b)=>iso(b[0])-iso(a[0]))[0]||null;
 const t=latest([...ts]),d=latest([...ds]),rooms={};
 for(const row of ts){
  if(typeof row[1]!=="string"||num(row[2])===null)continue;
  const prior=rooms[row[1]];
  if(!prior||iso(row[0])>iso(prior.at))rooms[row[1]]={value:row[2],at:row[0]};
 }
 const values=Object.fromEntries(Object.entries(rooms).map(([k,v])=>[k,v.value]));
 const age=t&&now?Math.max(0,Math.round((Date.parse(now)-iso(t[0]))/60000)):null;
 return {temperatureAt:t?.[0]||null,rooms:values,roomTimestamps:Object.fromEntries(Object.entries(rooms).map(([k,v])=>[k,v.at])),temperatureAgeMinutes:age,decisionAt:d?.[0]||null,desiredStep:d?num(d[1]):null,actualStep:d?num(d[2]):null,weightedDeviation:d?num(d[3]):null,coveragePct:d?num(d[4]):null,reason:d?.[5]||null};
}
function copSummary(rows,day){
 const r=cleanRows(rows).filter(x=>localDay(x[0])===day&&num(x[12])!==null&&x[12]>=14.25);
 const valid=r.filter(x=>num(x[2])!==null&&num(x[3])!==null&&x[2]>0&&x[12]>=14.25);
 const electric=valid.reduce((a,x)=>a+x[2],0),thermal=valid.reduce((a,x)=>a+x[3],0);
 return {cop:valid.length&&electric>0?thermal/electric:null,matchedQuarters:valid.length};
}
export function buildTodayReport({now=new Date().toISOString(),quarters=[],temperatures=[],decisions=[],vpQuarters=[]}={}){
 const today=localDay(now),minute=localMinute(now),end=Math.floor(minute/15)*15,yesterday=new Date(Date.parse(today+"T12:00:00Z")-86400000).toISOString().slice(0,10);
 const current=quarterSet(quarters,today,end,vpQuarters),previous=quarterSet(quarters,yesterday,end,vpQuarters);
 return {kind:"today",property:"235",generatedAt:now,comparison:"Samma antal avslutade kvartstimmar fram till nu jämfört med igår.",current,previous,climate:climateSummary(temperatures,decisions,today,now),cop:copSummary(vpQuarters,today),readOnly:true};
}
export function buildYesterdayReport({now=new Date().toISOString(),quarters=[],temperatures=[],decisions=[],vpQuarters=[]}={}){
 const today=localDay(now),yesterday=new Date(Date.parse(today+"T12:00:00Z")-86400000).toISOString().slice(0,10);
 const energy=quarterSet(quarters,yesterday,1440,vpQuarters);
 return {kind:"yesterday",property:"235",generatedAt:now,day:yesterday,energy,climate:climateSummary(temperatures,decisions,yesterday),cop:copSummary(vpQuarters,yesterday),readOnly:true,expectedQuarterHours:96};
}
