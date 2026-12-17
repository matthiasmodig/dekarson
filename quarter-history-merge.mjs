const n=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
export function mergeQuarters(legacy,dataset){
 const out={...legacy},seen=new Set(),prop=dataset.source;
 if(!["235","236"].includes(prop)||dataset.period!=="quarter")throw Error("Invalid quarter dataset");
 for(const r of dataset.rows){
 const t=Date.parse(r[0]);if(!Number.isFinite(t))throw Error("Invalid quarter timestamp");
 const key=new Date(t).toISOString();if(seen.has(key))throw Error("Duplicate quarter");seen.add(key);
 if(n(r[2])===null||n(r[5])===null||r[5]<14.25)continue;
 const row=prop==="235"?{total:n(r[2]),minutes:n(r[5]),heat:n(r[6]),house:n(r[7]),tesla:n(r[8]),zoe:n(r[9]),other:n(r[10]),ev:n(r[8])!==null&&n(r[9])!==null?r[8]+r[9]:null,vent:n(r[21]),floor:n(r[22]),entrance:n(r[23]),tractor:n(r[24]),mv:n(r[25])}:{e:n(r[2]),minutes:n(r[5]),hp:n(r[11]),hpMinutes:n(r[12])};
 const quality=r[31]&&typeof r[31]==="object"?r[31]:null;
 if(n(r[4])!==null)row.rate=r[4];
 if(quality){row.estimated=quality.estimated===true;row.source=quality.source;if(prop==="235"){row.vp1=n(r[17]);row.vp2=n(r[18]);row.vp3=n(r[19]);}}
 const prior=out[key];
 out[key]=prior&&prior.minutes>=14.25&&!prior.estimated?{...row,...prior}:{...prior,...row};
 }
 return out;
}
