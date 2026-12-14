import {energyTotals} from "./energy-view.mjs";
// Explicit equal-duration comparison windows; caller supplies local calendar boundaries.
export function compareEnergy(rows,{start,end,previousStart,previousEnd,asOf}){
 const times=[start,end,previousStart,previousEnd,asOf].map(v=>Date.parse(v));
 if(!times.every(Number.isFinite))throw Error("Invalid comparison dates");
 const [s,e,p,q,n]=times;if(e<=s||q<=p||q>s||n<s)throw Error("Invalid comparison windows");
 const complete=n>=e,stop=Math.min(n,e),prevStop=complete?q:Math.min(q,p+stop-s);
 const select=(a,b)=>rows.filter(r=>Date.parse(r.start)>=a&&Date.parse(r.end)<=b);
 const current=energyTotals(select(s,stop)),previous=energyTotals(select(p,prevStop));
 const delta=k=>current[k]===null||previous[k]===null?null:current[k]-previous[k];
 return {current,previous,complete,currentEnd:new Date(stop).toISOString(),previousEnd:new Date(prevStop).toISOString(),delta:{kwh:delta("kwh"),cost:delta("cost"),price:delta("price")}};
}
