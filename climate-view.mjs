const num=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
export function climateSeries(dataset){
 if(dataset.source!=="climate"||!["temperature","decision"].includes(dataset.period))throw Error("Invalid climate dataset");
 const temp=dataset.period==="temperature",seen=new Set();
 return dataset.rows.map(r=>{
 const key=temp?JSON.stringify([r[0],r[1]]):r[0];
 if(typeof r[0]!=="string"||seen.has(key))throw Error("Invalid or duplicate climate observation");
 seen.add(key);
 return temp?{time:r[0],room:r[1],temperature:num(r[2]),target:num(r[3]),minimum:num(r[4]),weight:num(r[5]),source:r[6]}:{time:r[0],requested:num(r[1]),actual:num(r[2]),deviation:num(r[3]),coverage:num(r[4]),reason:r[5],source:r[6],simulated:num(r[7])};
 }).sort((a,b)=>a.time.localeCompare(b.time));
}
export function temperatureDifference(supply,ret){return num(supply)===null||num(ret)===null?null:supply-ret;}
export function degreeDays(rows,base){
 if(!Number.isFinite(base))throw Error("Explicit degree-day base required");
 if(!rows.length||rows.some(r=>num(r.outdoor)===null||num(r.coverage)===null||r.coverage<=0||r.coverage!==((Date.parse(r.end)-Date.parse(r.start))/60000)))return null;
 return rows.reduce((s,r)=>s+Math.max(0,base-r.outdoor)*r.coverage/1440,0);
}
export function energyPerDegreeDay(kwh,gd){return num(kwh)!==null&&num(gd)!==null&&gd>0?kwh/gd:null;}
