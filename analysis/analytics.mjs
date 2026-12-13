// Pure read-only analytics. No network, credentials or control calls.
export const finite=Number.isFinite;
export const ratio=(a,b)=>finite(a)&&finite(b)&&b>0?a/b:null;
export const sum=(rows,key)=>rows.length&&rows.every(r=>finite(r[key]))?rows.reduce((s,r)=>s+r[key],0):null;
export function degreeDay(row,base=17){
 const t=ratio(row.outSum,row.outMinutes);
 return t===null?null:Math.max(0,base-t);
}
export function heatMetrics(rows,{base=17,reference=null}={}){
 const valid=rows.filter(r=>finite(r.heat)&&r.heat>=0&&finite(r.minutes)&&r.minutes>0&&finite(r.outMinutes)&&r.outMinutes>0&&degreeDay(r,base)!==null);
 const exact=valid.filter(r=>r.minutes===r.outMinutes&&r.minutes===1440&&r.negativeMinutes===0);
 const calc=rs=>{const heat=sum(rs,'heat'),gd=rs.length?rs.reduce((s,r)=>s+degreeDay(r,base)*Math.min(r.minutes,1440)/1440,0):null;
 const expected=finite(reference)&&reference>=0&&gd!==null?reference*gd:null;
 const saved=expected!==null&&heat!==null?expected-heat:null;
 return {days:rs.length,heat,gd,kwhGD:ratio(heat,gd),expected,saved,savedPct:ratio(saved,expected)===null?null:100*ratio(saved,expected)};};
 return {matched:calc(exact),preliminary:calc(valid),totalDays:rows.length,excluded:rows.length-exact.length};
}
export function cop(rows){const matched=rows.filter(r=>finite(r.nibeEnergy)&&r.nibeEnergy>0&&finite(r.nibeProduction)&&r.nibeProduction>=0&&r.nibeMinutes===r.minutes&&r.minutes>0);return {cop:ratio(sum(matched,'nibeProduction'),sum(matched,'nibeEnergy')),electric:sum(matched,'nibeEnergy'),thermal:sum(matched,'nibeProduction'),days:matched.length,totalDays:rows.length};}
export function costBridge(previous,current){
 const {energy:e0,cost:c0}=previous,{energy:e1,cost:c1}=current;
 if(![e0,c0,e1,c1].every(finite)||e0<=0||e1<=0)return null;
 const p0=c0/e0,p1=c1/e1;
 return {previous:c0,volume:(e1-e0)*p0,price:e1*(p1-p0),current:c1,change:c1-c0};
}
export function pricePerformance({actual,reference,best,verified=false}){
 if(!verified||![actual,reference,best].every(finite)||best>reference)return null;
 const opportunity=reference-best,saved=reference-actual;
 return {opportunity,saved,score:opportunity>0?100*saved/opportunity:null,modelViolation:actual<best-1e-8};
}
export function priceIndex(cost,kwh,timeWeightedPrice){const paid=ratio(cost,kwh);return paid!==null&&finite(timeWeightedPrice)&&timeWeightedPrice>0?100*paid/timeWeightedPrice:null;}
export function scoreLower(value,{best,normal,worst}){if(![value,best,normal,worst].every(finite)||!(best<normal&&normal<worst))return null;return Math.max(0,Math.min(100,value<=normal?50+50*(normal-value)/(normal-best):50-50*(value-normal)/(worst-normal)));}
export function combinedSavings({referenceEnergy,actualEnergy,referencePrice,actualCost,verified=false}){
 if(!verified||![referenceEnergy,actualEnergy,referencePrice,actualCost].every(finite)||referenceEnergy<0||actualEnergy<0)return null;
 const energy=(referenceEnergy-actualEnergy)*referencePrice,price=actualEnergy*referencePrice-actualCost;
 return {energy,price,total:energy+price,referenceCost:referenceEnergy*referencePrice,actualCost};
}
export function forecastLinear(actual,elapsed,total){return finite(actual)&&finite(elapsed)&&finite(total)&&elapsed>0&&total>=elapsed?actual*total/elapsed:null;}
export const flexibility=Object.freeze({tractorHeater:'low',tractorBattery:'low',sunroom:'high',entrySlab:'very-high',laundry:'weekend',ev:'very-high'});
// Calendar dates are local YYYY-MM-DD strings; UTC used only for date arithmetic.
const date=s=>new Date(s+'T00:00:00Z'),iso=d=>d.toISOString().slice(0,10),add=(d,n)=>new Date(d.getTime()+n*86400000);
export function periods(today,kind){
 const d=date(today),y=d.getUTCFullYear(),m=d.getUTCMonth(),week=add(d,-((d.getUTCDay()+6)%7)),month=new Date(Date.UTC(y,m,1)),year=new Date(Date.UTC(y,0,1));
 const mk=(start,end,prevStart,prevEnd)=>({start:iso(start),end:iso(end),previousStart:iso(prevStart),previousEnd:iso(prevEnd),asOf:today,partial:iso(end)>=today});
 if(kind==='today')return mk(d,d,add(d,-1),add(d,-1));
 if(kind==='yesterday')return mk(add(d,-1),add(d,-1),add(d,-2),add(d,-2));
 if(kind==='week')return mk(week,add(week,6),add(week,-7),add(week,-1));
 if(kind==='lastWeek')return mk(add(week,-7),add(week,-1),add(week,-14),add(week,-8));
 if(kind==='month')return mk(month,add(new Date(Date.UTC(y,m+1,1)),-1),new Date(Date.UTC(y,m-1,1)),add(month,-1));
 if(kind==='lastMonth')return mk(new Date(Date.UTC(y,m-1,1)),add(month,-1),new Date(Date.UTC(y,m-2,1)),add(new Date(Date.UTC(y,m-1,1)),-1));
 if(kind==='year')return mk(year,new Date(Date.UTC(y,11,31)),new Date(Date.UTC(y-1,0,1)),new Date(Date.UTC(y-1,11,31)));
 if(kind==='lastYear')return mk(new Date(Date.UTC(y-1,0,1)),new Date(Date.UTC(y-1,11,31)),new Date(Date.UTC(y-2,0,1)),new Date(Date.UTC(y-2,11,31)));
 return null;
}

// Verified feasible price windows for interruptible loads only; no inferred availability.
export function flexibleCost({slots,energy,maxKW,verified=false}){
 if(!verified||!finite(energy)||energy<0||!finite(maxKW)||maxKW<=0||!Array.isArray(slots)||!slots.length)return null;
 if(slots.some(s=>!finite(s.price)||!finite(s.hours)||s.hours<=0||typeof s.allowed!=='boolean'))return null;
 const eligible=slots.filter(s=>s.allowed).map(s=>({...s,capacity:s.hours*maxKW})).sort((a,b)=>a.price-b.price);
 if(eligible.reduce((a,s)=>a+s.capacity,0)+1e-8<energy)return null;
 let remaining=energy,cost=0;const allocation=[];
 for(const s of eligible){const kwh=Math.min(remaining,s.capacity);if(kwh>0){allocation.push({id:s.id,kwh,price:s.price});cost+=kwh*s.price;remaining-=kwh;}}
 return {cost,allocation,energy,remaining};
}
// Exact cost decomposition: weather, energy efficiency, then effective unit price.
export function weatherCostBridge(previous,current){
 const {energy:e0,cost:c0,gd:g0}=previous,{energy:e1,cost:c1,gd:g1}=current;
 if(![e0,c0,g0,e1,c1,g1].every(finite)||e0<=0||e1<=0||g0<=0||g1<0)return null;
 const p0=c0/e0,expected=e0*g1/g0;
 return {previous:c0,weather:(expected-e0)*p0,efficiency:(e1-expected)*p0,price:c1-e1*p0,current:c1};
}
export function forecastWeather({actual,observedGD,remainingGD,reference}){
 if(![actual,observedGD,remainingGD,reference].every(finite)||Math.min(actual,observedGD,remainingGD,reference)<0)return null;
 return {actual,remaining:remainingGD*reference,total:actual+remainingGD*reference,observedGD,remainingGD};
}

// Equal elapsed calendar spans, expressed as exclusive local-date/time boundaries.
// If the previous period is shorter, cap both spans to its length.
export function matchedPeriod(today,kind,minuteOfDay){
 const p=periods(today,kind);
 if(!p||!Number.isInteger(minuteOfDay)||minuteOfDay<0||minuteOfDay>1440)return null;
 const days=(a,b)=>(date(b)-date(a))/86400000;
 const currentLength=(days(p.start,p.end)+1)*1440;
 const previousLength=(days(p.previousStart,p.previousEnd)+1)*1440;
 const elapsed=p.partial?Math.max(0,Math.min(currentLength,days(p.start,today)*1440+minuteOfDay)):currentLength;
 const span=p.partial?Math.min(elapsed,previousLength):currentLength;
 const boundary=(start,minutes)=>({date:iso(add(date(start),Math.floor(minutes/1440))),minute:minutes%1440});
 return {currentStart:p.start,previousStart:p.previousStart,currentEndExclusive:boundary(p.start,span),previousEndExclusive:boundary(p.previousStart,p.partial?span:previousLength),partial:p.partial,capped:span<elapsed,matchedMinutes:p.partial?span:null};
}
