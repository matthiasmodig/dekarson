// Shared-lock recovery writer. Dependencies supplied by Homey adapter.
// A durable uncertain record precedes every append. Never retry without a newer exact absence receipt.
export async function executeRecoveryWrites({authorization,adapter,now=Date.now,maxWrites=7}){
 const lease=await adapter.acquireSharedLock();
 if(!lease)return {status:"locked",sent:0};
 let sent=0;
 try{
  for(const candidate of authorization.write.slice(0,maxWrites)){
   if(!await adapter.isLeaseValid(lease)||await adapter.isRateLimited())break;
   const state=await adapter.readState(candidate.key);
   if(state?.status==="verified")continue;
   if(state&&(!["uncertain","sent"].includes(state.status)||state.row!==JSON.stringify(candidate.row)||Date.parse(state.attemptAt)+900000>authorization.checkedAt))continue;
   if(!Number.isFinite(authorization.checkedAt)||now()-authorization.checkedAt>300000||authorization.checkedAt>now())break;
   if(await adapter.hasOriginal(candidate.key))continue;
   await adapter.persistState(candidate.key,{status:"uncertain",row:JSON.stringify(candidate.row),attemptAt:new Date(now()).toISOString()});
   if(!await adapter.isLeaseValid(lease))break;
   await adapter.appendTemperature(candidate.row);
   await adapter.persistState(candidate.key,{status:"sent",row:JSON.stringify(candidate.row),attemptAt:new Date(now()).toISOString()});
   sent++;
  }
  return {status:"awaiting-independent-verification",sent};
 }finally{await adapter.releaseSharedLock(lease);}
}
