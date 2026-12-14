const num=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
export function mergeDailyHistory(legacy,datasets,today){
 const out={...legacy};
 for(const ds of datasets){
 if(ds.period!=="day"||!["235","236"].includes(ds.source))throw Error("Invalid daily dataset");
 const seen=new Set();
 for(const r of ds.rows){
 const day=r[0];if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||seen.has(day))throw Error("Invalid or duplicate daily key");
 seen.add(day);if(day>=today)continue;
 const old=out[day]||{},row={...old};
 const put=(key,e,c)=>{const kwh=num(e),kr=num(c);if(kwh===null)return;const prior=row[key];if(prior?.kwh!=null)return;row[key]={kwh,kr};};
 if(ds.source==="235"){put("tibber",r[3],r[4]);put("uppv",r[7],r[12]);put("hushall",r[8],r[13]);put("tesla",r[9],r[14]);put("zoe",r[10],r[15]);put("ovrigt",r[11],r[16]);if(num(r[9])!==null&&num(r[10])!==null)put("elbil",r[9]+r[10],num(r[14])!==null&&num(r[15])!==null?r[14]+r[15]:null);}
 else put("d236",r[3],r[4]);
 out[day]=row;
 }
 }
 return out;
}
