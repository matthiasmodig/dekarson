// Dev replay only. All operations return proposals. No Homey or register writes.
const quarter=900000;
export function samplingPlan(samples,now){
 const slot=Math.floor(now/quarter)*quarter;
 const count=samples.filter(x=>x.t===slot).length;
 if(count)return {slot,action:count===1?"committed":"duplicate"};
 // Derive retries from the durable history, never from a cached success flag.
 return {slot,action:now-slot<300000?"sample":"retry",deadline:slot+quarter};
}

export async function collectRooms(rooms,readDevices,now){
 const ids=[...new Set(Object.values(rooms).map(r=>r.id))];
 const devices=await readDevices(ids);
 const values={},missing=[];
 for(const [k,r] of Object.entries(rooms)){
  const d=devices[r.id],cap=d?.capabilitiesObj?.measure_temperature;
  const age=now-Date.parse(cap?.lastUpdated);
  if(d?.available===false||!Number.isFinite(cap?.value)||cap.value<0||cap.value>40||
    !(age>=-60000&&age<=5400000))missing.push(k);
  else values[k]=cap.value;
 }
 return {values,missing};
}

// One owner per simulated bus. Recheck state at execution, not enqueue time.
// A real deployment requires shared ownership across separate Homey scripts.
export function createBusReplay(){
 const pending=[];
 let busy=false;
 async function drain(){
  if(busy)return;
  busy=true;
  try{
   while(pending.length){
    pending.sort((a,b)=>a.priority-b.priority);
    const job=pending.shift();
    try{job.resolve(await job.inspect())}catch(e){job.reject(e)}
   }
  }finally{busy=false}
 }
 return (kind,inspect)=>new Promise((resolve,reject)=>{
  const priority=["restore","verify","control","monitor"].indexOf(kind);
  if(priority<0)throw Error("Unknown request");
  pending.push({priority,inspect,resolve,reject});
  queueMicrotask(drain);
 });
}

export function reviewRegister({actual,verified,second,stopped,restorePending,hold}){
 const valid=x=>Number.isInteger(x)&&Math.abs(x)<=10;
 if(stopped||restorePending)return "existing-safety-path";
 if(!valid(actual)||!valid(verified))return "hold";
 if(actual!==verified)return second===actual?"pause-and-request-confirmation":"recheck";
 return hold?"hold":"consistent";
}
