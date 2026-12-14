import {connectDashboardHistory} from "./dashboard-history.mjs";
import {energySeries,energyTotals} from "./energy-view.mjs";
import {compareEnergy} from "./energy-comparison.mjs";
import {vpSeries,vpTotals} from "./vp-view.mjs";
import {climateSeries,temperatureDifference} from "./climate-view.mjs";
export function createDashboardViews(api){
 const load=connectDashboardHistory(api);
 return {
 async energy(source,period,options={}){
 const rows=energySeries(await load(source,period,options));
 return {rows,totals:energyTotals(rows),comparison:options.window?compareEnergy(rows,options.window):null};
 },
 async heatPump(period,options={}){
 const rows=vpSeries(await load("vp",period,options)).map(r=>({...r,deltaT:temperatureDifference(r.supply,r.returnTemp)}));
 return {rows,totals:vpTotals(rows)};
 },
 async climate(period,options={}){
 return {rows:climateSeries(await load("climate",period,options))};
 }
 };
}
