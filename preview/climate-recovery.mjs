// Pure recovery planner. No I/O, no control commands, no writes.
import {climateKey} from "./climate-verifier.mjs";
export const recoveredSource="Homey Insights – återställt kvartmedel (3 × 5 min)";
const rooms=["allrum","hall","sovrum","sov2","sov3","matplats","kok"];
export function planTemperatureRecovery({archive,missingQuarters,readings,now=Date.now()}){
 if(archive?.complete!==true||!Array.isArray(archive.rows)||!["Tid UTC","Rum","Temperatur °C"].every((v,i)=>archive.rows[0]?.[i]===v))throw Error("Incomplete archive");
 if(!Array.isArray(missingQuarters)||missingQuarters.length>96)throw Error("Invalid missing quarters");
 const keys=new Set();
 for(const row of archive.rows.slice(1)){if(row.every(v=>v===""||v==null))continue;const key=climateKey("temperatures",row);if(!key)throw Error("Invalid archive key");keys.add(key);}
 const candidates=[],blocked=[];
 for(const t of new Set(missingQuarters)){
  const ms=Date.parse(t);
  if(!Number.isFinite(ms)||new Date(ms).toISOString()!==t||ms%900000!==0||ms+1800000>now||ms<now-86400000)throw Error("Invalid recovery quarter");
  for(const room of rooms){
   const key="temp:"+t+":"+room;if(keys.has(key))continue;
   const samples=readings?.[room];
   const slots=[0,300000,600000].map(offset=>Array.isArray(samples)?samples.filter(x=>Date.parse(x?.time)===ms+offset):[]);
   if(slots.some(a=>a.length!==1||typeof a[0].value!=="number"||!Number.isFinite(a[0].value)||a[0].value<0||a[0].value>40)){blocked.push(key);continue;}
   const value=Math.round(slots.reduce((sum,a)=>sum+a[0].value,0)/3*100)/100;
   candidates.push({key,row:[t,room,value,"","","",recoveredSource]});
  }
 }
 return {candidates,blocked,writePerformed:false};
}
