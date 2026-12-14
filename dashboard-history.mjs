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
