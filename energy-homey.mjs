const periods=['quarter','hour','day'];
const queues={'235':'478fc3c0-bee7-4f20-bc1b-049aaa399377','236':'d5b939b5-8e2d-4c82-9f4f-1ac4748e54f3'};
function columns(source,period){
 if(!Object.hasOwn(queues,source)||!periods.includes(period))throw Error('Fel energiserie');
 return period==='day'?(source==='235'?[3,4,7,8,9,10,11,12,13,14,15,16]:[3,4]):period==='hour'?[2,5]:source==='235'?[2,3,4,5,6,7,8,9,10,21,22,23,24,25]:[2,3,4,5,11,12];
}
export function pack(source,period,rows){
 const cols=columns(source,period);
 return {source,period,rows:rows.map(r=>[period==='day'?r[0]:Date.parse(r[0])/60000,...cols.map(i=>Number.isFinite(r[i])?r[i]:null)])};
}
function unpack(ds){
 const {source,period}=ds;
 const cols=columns(source,period);
 return ds.rows.map(([key,...values])=>{
  const r=period==='day'?[key]:[new Date(key*60000).toISOString(),new Date((key+(period==='hour'?60:15))*60000).toISOString()];
  cols.forEach((c,i)=>r[c]=values[i]);return r;
 });
}
export function readEnergy(vars,source,period){
 if(!Object.hasOwn(queues,source)||!periods.includes(period))throw Error('Fel fastighet eller period');
 const list=Object.values(vars||{}),byKey=new Map();
 const v=list.find(x=>x.name==='Energiarkiv v2 '+source+' '+period);
 const ds=JSON.parse(v?.value||'null');
 if(!ds||ds.source!==source||ds.period!==period)throw Error('Energiarkiv saknas för '+source);
 for(const r of unpack(ds)){
  if(byKey.has(r[0]))throw Error('Dubbel period');
  byKey.set(r[0],r);
 }
 const id=queues[source],raw=vars[id]||list.find(x=>x.id===id);

 const prefix=source+':v2:'+period+':';
 for(const x of list.filter(x=>x.name?.startsWith('Periodarkiv C '+source+' '))){
  for(const [key,row] of Object.entries(JSON.parse(x.value))){
   if(key===prefix+row[0]&&Number.isFinite(row[period==='day'?3:2])&&!byKey.has(row[0]))byKey.set(row[0],row);
  }
 }
 for(const [key,item] of Object.entries(JSON.parse(raw?.value||'{}'))){
  if(!key.startsWith(prefix)||!['sent','verified'].includes(item.status)||typeof item.row!=='string')continue;
  const r=item.row.split(';').map(s=>/^-?\d+([.,]\d+)?$/.test(s)?Number(s.replace(',','.')):s);
  if(prefix+r[0]!==key||!Number.isFinite(r[period==='day'?3:2])||byKey.has(r[0]))continue;
  byKey.set(r[0],r);
 }
 // Non-destructive historical supplements; measured rows take precedence.
 for(const x of list.filter(x=>x.name?.startsWith('Energiarkiv v2 – historikkomplettering '))){
  const patch=JSON.parse(x.value);if(patch.version!==1)continue;
  for(const item of patch.datasets?.[source]?.[period]||[]){
   if(!Array.isArray(item.row))continue;
   const r=[...item.row],key=r[0],energyIndex=period==='day'?3:2,costIndex=period==='day'?4:3;
   if(typeof key!=='string'||!Number.isFinite(Date.parse(key))||!Number.isFinite(r[energyIndex])||r[energyIndex]<0)continue;
   const prior=byKey.get(key);
   const meta={estimated:item.estimated===true,source:item.source,extra:item.extra||null,costQuality:item.costQuality||null};
   if(!prior){r[31]=meta;byKey.set(key,r);continue;}
   if(period==='day'&&source==='236'&&item.costQuality==='legacy-reported'&&!Number.isFinite(prior[costIndex])&&Number.isFinite(r[costIndex])&&Math.abs(prior[energyIndex]-r[energyIndex])<=0.001){
    const fixed=[...prior];fixed[costIndex]=r[costIndex];fixed[31]=meta;byKey.set(key,fixed);
   }
  }
 }
 return {source,period,rows:[...byKey.values()]};
}

export function energyPage(vars,source,period,start,count){
 const ds=readEnergy(vars,source,period);
 const rows=ds.rows.sort((a,b)=>a[0].localeCompare(b[0]));
 const header=period==='day'?['Lokalt datum','Period start UTC','Period slut UTC','Energi kWh','Rörlig kostnad kr']:['Period start UTC','Period slut UTC','Energi kWh','Rörlig kostnad kr','Viktat pris kr/kWh','Täckning minuter'];
 return {source,period,start,requested:count,rows:[header,...rows].slice(start-1,start-1+count),fetchedAt:new Date().toISOString()};
}
