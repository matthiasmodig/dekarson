// Shared VP metrics for charts and KPI cards.
const num=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
export function vpSeries(dataset){
 if(dataset.source!=="vp"||!["quarter","hour"].includes(dataset.period))throw Error("Invalid VP dataset");
 const seen=new Set();
 return dataset.rows.map(r=>{
 if(typeof r[0]!=="string"||seen.has(r[0]))throw Error("Invalid or duplicate VP period");
 seen.add(r[0]);
 return {start:r[0],end:r[1],electric:num(r[2]),thermal:num(r[3]),outdoor:num(r[5]),supply:num(r[6]),returnTemp:num(r[7]),coverage:num(r[12]),cost:num(r[15]),houseThermal:num(r[25]),waterThermal:num(r[26])};
 }).sort((a,b)=>a.start.localeCompare(b.start));
}
export function vpTotals(rows){
 const sum=k=>rows.length&&rows.every(r=>typeof r[k]==="number"&&Number.isFinite(r[k]))?rows.reduce((s,r)=>s+r[k],0):null;
 const electric=sum("electric"),thermal=sum("thermal"),cost=sum("cost");
 return {electric,thermal,cost,cop:electric>0&&thermal!==null?thermal/electric:null,price:electric>0&&cost!==null?cost/electric:null,houseThermal:sum("houseThermal"),waterThermal:sum("waterThermal"),periods:rows.length};
}
