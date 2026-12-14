// Shared energy view model; missing costs are never treated as zero.
const num=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
export function energySeries(dataset){
 if(!["235","236"].includes(dataset.source)||!["quarter","hour","day"].includes(dataset.period))throw Error("Invalid energy dataset");
 const day=dataset.period==="day",offset=day?1:0,seen=new Set();
 return dataset.rows.map(r=>{
 const start=r[offset],end=r[offset+1],key=day?r[0]:start;
 if(typeof key!=="string"||seen.has(key))throw Error("Invalid or duplicate energy period");
 seen.add(key);
 return {key,start,end,kwh:num(r[offset+2]),cost:num(r[offset+3]),coverage:num(r[offset+5])};
 }).sort((a,b)=>a.key.localeCompare(b.key));
}
export function energyTotals(rows){
 const sum=k=>rows.length&&rows.every(r=>r[k]!==null)?rows.reduce((s,r)=>s+r[k],0):null;
 const kwh=sum("kwh"),cost=sum("cost");
 return {kwh,cost,price:kwh>0&&cost!==null?cost/kwh:null,periods:rows.length};
}
