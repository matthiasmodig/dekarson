// Browser-side read-only history client. Caller supplies existing authenticated request.
export function createHistoryClient(request){
 if(typeof request!=="function")throw Error("Authenticated request required");
 const cache=new Map();
 return async function history(source,period,{start=1,count=500,refresh=false}={}){
  const params=new URLSearchParams({source,period,start:String(start),count:String(count)});
  const key=params.toString(),hit=cache.get(key);
  if(!refresh&&hit&&Date.now()-hit.at<60000)return hit.data;
  const data=await request("/history-v2?"+key);
  if(!data||data.source!==source||data.period!==period||!Array.isArray(data.rows))throw Error("Historik kunde inte läsas");
  cache.set(key,{at:Date.now(),data});if(cache.size>32)cache.delete(cache.keys().next().value);
  return data;
 };
}
