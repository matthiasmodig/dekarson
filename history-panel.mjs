import {createDashboardViews} from "./dashboard-views.mjs";
export function openHistoryPanel(api){
 const views=createDashboardViews(api),d=document.createElement("dialog");
 d.style.cssText="width:min(900px,92vw);max-height:85vh;overflow:auto;background:Canvas;color:CanvasText;border:1px solid GrayText;border-radius:12px;padding:20px";
 const el=(tag,t,parent=d)=>{const n=document.createElement(tag);n.textContent=t;parent.append(n);return n};
 el("h2","Historik v2 – utvecklingsvy");
 const close=el("button","Stäng");close.onclick=()=>d.close();
 const source=el("select",""),period=el("select","");
 for(const [v,t] of [["235","Dekarsön 235"],["236","Dekarsön 236"],["vp","Värmepump"],["climate","Klimat"]]){const o=el("option",t,source);o.value=v;}
 const periods=()=>{period.replaceChildren();for(const [v,t] of source.value==="climate"?[["temperature","Temperatur"],["decision","Styrbeslut"]]:source.value==="vp"?[["quarter","Kvart"],["hour","Timme"]]:[["quarter","Kvart"],["hour","Timme"],["day","Dygn"]]){const o=el("option",t,period);o.value=v;}};
 source.onchange=periods;periods();
 const load=el("button","Hämta historik"),status=el("p",""),out=el("div","");
 const fmt=v=>typeof v==="number"?v.toLocaleString("sv-SE",{maximumFractionDigits:2}):"Saknas";
 load.onclick=async()=>{load.disabled=true;out.replaceChildren();status.textContent="Hämtar…";try{
 const s=source.value,p=period.value;
 const result=s==="vp"?await views.heatPump(p):s==="climate"?await views.climate(p):await views.energy(s,p);
 status.textContent=result.rows.length+" registrerade intervall eller observationer";
 const labels={kwh:"Energi kWh",cost:"Kostnad kr",price:"Pris kr/kWh",electric:"Elenergi kWh",thermal:"Värmeenergi kWh",cop:"COP",houseThermal:"Husvärme kWh",waterThermal:"Varmvatten kWh"};
 for(const [k,v] of Object.entries(result.totals||{}))if(labels[k])el("p",labels[k]+": "+fmt(v),out);
 const key=s==="vp"?"electric":s==="climate"?(p==="temperature"?"temperature":"deviation"):"kwh";
 const rows=result.rows.slice(-96),vals=rows.map(r=>r[key]),finite=vals.filter(Number.isFinite);
 if(finite.length){const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 640 180");svg.style.width="100%";svg.setAttribute("aria-label",key+" – senaste 96 observationer");const lo=Math.min(0,...finite),hi=Math.max(lo+1,...finite);let path="",pen=false;vals.forEach((v,i)=>{if(!Number.isFinite(v)){pen=false;return;}path+=(pen?" L":" M")+(10+i*620/Math.max(1,vals.length-1))+" "+(170-(v-lo)*160/(hi-lo));pen=true;});const line=document.createElementNS(svg.namespaceURI,"path");line.setAttribute("d",path);line.setAttribute("fill","none");line.setAttribute("stroke","currentColor");line.setAttribute("stroke-width","2");svg.append(line);el("p","Senaste "+rows.length+" observationer · "+key,out);out.append(svg);}
 }catch(e){status.textContent="Historiken kunde inte hämtas: "+e.message;}finally{load.disabled=false;}};
 d.addEventListener("close",()=>d.remove(),{once:true});document.body.append(d);d.showModal();
}
