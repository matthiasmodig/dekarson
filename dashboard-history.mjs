import {createHistoryClient} from "./history-client.mjs";
// Explicit read-only integration for dashboard views; no silent legacy fallback.
export function connectDashboardHistory(api){
 const history=createHistoryClient(api);
 return async function load(source,period,{refresh=false,maxRows=50000}={}){
  if(!Number.isSafeInteger(maxRows)||maxRows<1||maxRows>50000)throw Error("Ogiltig historikgräns");
  let start=1,header=null,rows=[];
  while(true){
   const count=Math.min(1000,maxRows+2-start);
   if(count<1)throw Error("Historiken överskrider vald gräns");
   const page=await history(source,period,{start,count,refresh});
   if(page.start!==start)throw Error("Felaktig historiksida");
   const batch=page.rows.slice();
   if(start===1){header=batch.shift();if(!Array.isArray(header)||!header.length)throw Error("Historikrubriker saknas");}
   rows.push(...batch);
   if(rows.length>maxRows)throw Error("Historiken överskrider vald gräns");
   if(page.rows.length<count)break;
   start+=count;
  }
  return {source,period,header,rows};
 };
}

const stockholm=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"});
export function mergeHours(legacy,ds,prop){
 if(!["235","236"].includes(prop)||ds.source!==prop||ds.period!=="hour")throw Error("Fel timserie");
 const out={...legacy},seen=new Set(),hours={};
 for(const [start,end,kwh,,,minutes] of ds.rows){
  const t=Date.parse(start);
  if(!Number.isFinite(t)||Date.parse(end)-t!==3600000||seen.has(t))throw Error("Fel timnyckel");
  seen.add(t);
  if(!Number.isFinite(kwh)||kwh<0||(Number.isFinite(minutes)&&minutes<57))continue;
  const key=stockholm.format(t).replace(" ","T");
  hours[key]=(hours[key]??0)+kwh;
 }
 for(const [key,value] of Object.entries(hours))if(!Number.isFinite(out[key]))out[key]=value;
 return out;
}
