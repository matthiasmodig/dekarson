// Homey executes this pure function as part of the archive flow as well.
export function collectPeriods(vars){
 const buckets={};
 for(const [id,source] of Object.entries({'478fc3c0-bee7-4f20-bc1b-049aaa399377':'235','d5b939b5-8e2d-4c82-9f4f-1ac4748e54f3':'236','49b907fe-6e70-4059-a1ae-be283cc55368':'vp'})){
  const v=vars[id]||Object.values(vars).find(x=>x.id===id);
  if(!v)continue;
  for(const [key,item] of Object.entries(JSON.parse(v.value))){
   if(!['verified','sent'].includes(item.status)||typeof item.row!=='string')continue;
   const parts=item.row.split(';'),t=parts[0];
   if(!/^\d{4}(-\d\d(-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?Z)?)?)?$/.test(t)||!Number.isFinite(Date.parse(t)))continue;
   if(t<'2026-12-14'&&source==='vp'&&/^(Dygn slut|Vecka slut):/.test(key))continue;
   const group=source==='vp'?key.split(':')[0]:key.split(':')[2];
   if(key!==(source==='vp'?group:source+':v2:'+group)+':'+t)continue;
   let value;
   if(source==='vp'){
    if(!['Kvart','Timme','Dygn slut','Vecka slut','Månad slut','År slut'].includes(group))continue;
    value=JSON.parse(parts[group==='Kvart'||group==='Timme'?27:9]);
    if(!Number.isFinite(value.e)||!Number.isFinite(value.minutes))continue;
   }else{
    if(!['day','hour','quarter'].includes(group))continue;
    value=parts.map(x=>/^-?\d+([.,]\d+)?$/.test(x)?Number(x.replace(',','.')):x);
    if(!Number.isFinite(value[group==='day'?3:2]))continue;
   }
   const name='Periodarkiv C '+source+' '+t.slice(0,10);
   (buckets[name]??={})[key]=value;
  }
 }
 return buckets;
}
export function archiveFlow(){
 return 'const collectPeriods='+collectPeriods.toString()+';\n'+`
 const vars=await Homey.logic.getVariables(),list=Object.values(vars);
 const groups=collectPeriods(vars);
 for(const [name,items] of Object.entries(groups)){
  const old=list.find(x=>x.name===name);
  const prior=old?JSON.parse(old.value):{};
  const value=JSON.stringify({...prior,...items});
  if(old?.value===value)continue;
  if(old)await Homey.logic.updateVariable({id:old.id,variable:{value}});
  else await Homey.logic.createVariable({variable:{name,type:"string",value}});
  const check=Object.values(await Homey.logic.getVariables()).find(x=>x.name===name);
  if(check?.value!==value)throw Error('Arkivkontroll misslyckades '+name);
 }
 return true;`;
}
const vpId='73c10670-23b0-4a84-a56e-aa421b770f28',clId='64075419-35b8-467b-b0dc-c6605a419efb';
const tabs={'Kvart':'quarters','Timme':'hours','Dygn slut':'days','Vecka slut':'weeks','Månad slut':'months','År slut':'years'};
export async function combineHistory(vars){
 const list=Object.values(vars),get=id=>vars[id]||list.find(x=>x.id===id);
 const vp=get(vpId),cl=get(clId);
 if(!vp||!cl)throw Error('Periodhistorik saknas');
 const parts=[0,1].map(i=>list.find(x=>x.name==='VP 235 – historik C '+(i+1))?.value);
 if(!parts.every(Boolean))throw Error('VP-arkivet är ofullständigt');
 const bytes=Uint8Array.from(atob(parts.join('')),c=>c.charCodeAt(0));
 const seed=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
 const live=JSON.parse(vp.value),data={...live};
 for(const k of Object.values(tabs))data[k]={...seed[k]};
 const add=(k,t,r)=>{
  if(k==='hours'||k==='quarters')t=new Date(t).toISOString();
  if(k==='hours')t=t.slice(0,16)+'Z';
  data[k][t]=r;
 };
 data.hours={};
 for(const [t,r] of Object.entries(seed.hours))add('hours',t,r);
 const batches=list.filter(x=>x.name?.startsWith('Periodarkiv C vp ')).map(x=>JSON.parse(x.value));
 batches.push(...Object.entries(collectPeriods(vars)).filter(([k])=>k.startsWith('Periodarkiv C vp ')).map(x=>x[1]));
 for(const batch of batches)for(const [key,r] of Object.entries(batch)){
  const i=key.indexOf(':'),k=tabs[key.slice(0,i)];if(k)add(k,key.slice(i+1),r);
 }
 for(const k of Object.values(tabs))for(const [t,r] of Object.entries(live[k]||{}))add(k,t,r);
 const history=JSON.parse(cl.value),samples=new Map();
 for(const x of list.filter(x=>x.name?.startsWith('Klimat 235 v2 – arkiv ')))for(const r of JSON.parse(x.value).samples)samples.set(r.t,r);
 for(const r of history.samples||[])samples.set(r.t,r);
 history.samples=[...samples.values()].sort((a,b)=>a.t-b.t);
 const merged=Array.isArray(vars)?[...vars]:{...vars};
 for(const [key,v] of Object.entries(vars))if(v===vp||v===cl)merged[key]={...v,value:JSON.stringify(v===vp?data:history)};
 return merged;
}

export function historyRows(vars,source,period){
 const get=id=>JSON.parse((vars[id]||Object.values(vars).find(x=>x.id===id)).value);
 if(source==='climate'){
  const samples=get(clId).samples;
  if(period==='temperature')return samples.flatMap(r=>Object.entries(r.v||{}).filter(([,n])=>Number.isFinite(n)).map(([room,n])=>[new Date(r.t).toISOString(),room,n,null,null,null,'Homey']));
  if(period==='decision')return samples.map(r=>[new Date(r.t).toISOString(),r.desired??null,null,r.deviation,r.coverage,r.reason,'Homey',r.correction,JSON.stringify(r)]);
 }
 if(source!=='vp'||!['quarter','hour','day','week','month','year'].includes(period))throw Error('Fel serie');
 const key=period+'s',data=get(vpId)[key]||{};
 return Object.entries(data).sort(([a],[b])=>a.localeCompare(b)).map(([t,r])=>{
  const a=r.alloc||{},b=r.allocCost||{};
  if(!['quarter','hour'].includes(period))return [t,r.e,r.c,r.minutes,r.priced,a.heat,a.water,a.unknown,a.aux,JSON.stringify(r),null,null,null,null,null];
  const start=Date.parse(t),total=Number.isFinite(r.hi)&&Number.isFinite(r.vi)?r.hi+r.vi:null;
  const avg=k=>r.stats?.[k]?.minutes>0?r.stats[k].sum/r.stats[k].minutes:null;
  return [new Date(start).toISOString(),new Date(start+(period==='hour'?3600000:900000)).toISOString(),r.e,total,total!==null&&r.e>0?total/r.e:null,avg(4),avg(8),avg(10),avg(13),avg(14),avg(5927),null,r.minutes,'Homey',null,r.c,r.priced,a.heat,a.water,a.unknown,a.aux,b.heat,b.water,b.unknown,b.aux,r.hi,r.vi,JSON.stringify(r)];
 });
}

export const headers={"quarter":["Period start UTC","Period slut UTC","Elenergi kWh","Värmeenergi kWh","COP","Utetemp °C","Framledning °C","Retur °C","Köldbärare in °C","Köldbärare ut °C","Kompressor Hz","Driftläge","Täckning minuter","Källa","Exporterad UTC","Rörlig kostnad kr","Prissatt el kWh","Husvärme el kWh","Varmvatten el kWh","Oklassificerad el kWh","Tillsats el kWh","Husvärme kostnad kr","Varmvatten kostnad kr","Oklassificerad kostnad kr","Tillsats kostnad kr","Värmeenergi hus kWh","Värmeenergi varmvatten kWh","Rå period JSON"],"hour":["Period start UTC","Period slut UTC","Elenergi kWh","Värmeenergi kWh","COP","Utetemp °C","Framledning °C","Retur °C","Köldbärare in °C","Köldbärare ut °C","Kompressor Hz","Driftläge","Täckning minuter","Källa","Exporterad UTC","Rörlig kostnad kr","Prissatt el kWh","Husvärme el kWh","Varmvatten el kWh","Oklassificerad el kWh","Tillsats el kWh","Husvärme kostnad kr","Varmvatten kostnad kr","Oklassificerad kostnad kr","Tillsats kostnad kr","Värmeenergi hus kWh","Värmeenergi varmvatten kWh","Rå period JSON"],"day":["Period","Elenergi kWh","Rörlig kostnad kr","Täckning minuter","Prissatt el kWh","Husvärme el kWh","Varmvatten el kWh","Oklassificerad el kWh","Tillsats el kWh","Rå period JSON","Exporterad UTC","Status","Period start UTC","Period slut UTC","Förväntade minuter"],"week":["Period","Elenergi kWh","Rörlig kostnad kr","Täckning minuter","Prissatt el kWh","Husvärme el kWh","Varmvatten el kWh","Oklassificerad el kWh","Tillsats el kWh","Rå period JSON","Exporterad UTC","Status","Period start UTC","Period slut UTC","Förväntade minuter"],"month":["Period","Elenergi kWh","Rörlig kostnad kr","Täckning minuter","Prissatt el kWh","Husvärme el kWh","Varmvatten el kWh","Oklassificerad el kWh","Tillsats el kWh","Rå period JSON","Exporterad UTC","Status","Period start UTC","Period slut UTC","Förväntade minuter"],"year":["Period","Elenergi kWh","Rörlig kostnad kr","Täckning minuter","Prissatt el kWh","Husvärme el kWh","Varmvatten el kWh","Oklassificerad el kWh","Tillsats el kWh","Rå period JSON","Exporterad UTC","Status","Period start UTC","Period slut UTC","Förväntade minuter"],"temperature":["Tid UTC","Rum","Temperatur °C","Mål °C","Min °C","Vikt","Källa"],"decision":["Tid UTC","Önskat steg","Verkligt steg","Viktad avvikelse °C","Datatäckning %","Orsak","Källa","Simulerad korrigering","Rå historik JSON"]};
