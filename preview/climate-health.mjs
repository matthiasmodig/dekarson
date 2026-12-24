// Use one dashboard snapshot, no network requests or control actions.
export function climateHealth(hist,c,d,m,receipt,watch,devices,now=Date.now()){
 const quarter=900000,end=Math.floor(now/quarter)*quarter;
 const slots=new Map(),duplicate=new Set();
 for(const x of hist.samples||[]){
  if(!Number.isInteger(x.t)||x.t%quarter||x.t<end-96*quarter||x.t>=end)continue;
  if(slots.has(x.t))duplicate.add(x.t);
  slots.set(x.t,x);
 }
 const gaps=[];
 if(Array.isArray(hist.samples))for(let t=end-96*quarter;t<end;t+=quarter){
  if(!slots.has(t))gaps.push(t);
 }
 const age=t=>(now-Date.parse(t))/60000;
 const fresh=(t,max)=>age(t)>=-1&&age(t)<max;
 const rooms=Object.entries(c.rooms||{}).map(([room,r])=>{
  const dev=devices?.[r.id],cap=dev?.capabilitiesObj?.measure_temperature;
  const minutes=age(cap?.lastUpdated);
  const valid=dev?.available!==false&&Number.isFinite(cap?.value)&&cap.value>=0&&cap.value<=40&&minutes>=-1;
  let sum=0,count=0;
  for(const [t,x] of slots){
   if(duplicate.has(t)||!Number.isFinite(x.v?.[room])||!Number.isFinite(x.actual)||!r.weight)continue;
   // Sensitivity with today's weights, only for complete observations.
   const weighted=Object.entries(c.rooms).filter(([,v])=>v.weight>0);
   if(!weighted.every(([k])=>Number.isFinite(x.v[k]))||r.weight>=100)continue;
   const mean=weighted.reduce((a,[k,v])=>a+v.weight*x.v[k],0)/100;
   sum+=(x.v[room]-mean)*r.weight/(100-r.weight);
   count++;
  }
  return {room,weight:r.weight,minutes:valid?Math.max(0,Math.floor(minutes)):null,
   recent:valid&&minutes<=90,impact:count?sum/count:null,count};
 });
 const coverage=rooms.reduce((s,r)=>s+(r.recent?r.weight:0),0);
 const modbus=m.status==="ok"&&fresh(m.at,12)&&Number.isInteger(m.actual)&&Math.abs(m.actual)<=10;
 const mismatch=modbus&&fresh(d.updatedAt,15)&&d.armed===true&&d.phase==="active"&&
  !d.restorePending&&Number.isInteger(d.verified)&&d.verified!==m.actual;
 const exportFresh=fresh(watch.time,20),counts=watch.counts||{};
 const pending=exportFresh?Object.entries(counts).reduce((a,[k,v])=>a+(k==="v"?0:Number(v)||0),0):null;
 const verdict=!fresh(receipt.submittedAt,75)?"Okänd":receipt.status==="verified"&&
  receipt.approvedReceipt&&receipt.approvedReceipt===receipt.report?.checkedAt&&receipt.report?.id===receipt.id&&
  receipt.observedQuarters===96?"Verifierad":["submitted","checking"].includes(receipt.status)?"Väntar":"Spärrad";
 return {rooms,coverage,gaps,duplicate:duplicate.size,total:Array.isArray(hist.samples)?slots.size:null,
  modbus,mismatch,pending,verdict,exportFresh,hold:!modbus||mismatch||coverage<c.minCoverage||
  !fresh(hist.latest?.at,35)||hist.latest?.ready!==true||!rooms.length};
}

function climateHealthHtml(hist,c,d,m){
 const receipt=hpoRead("980a6d22-d497-43f4-b7c5-e4f6075de942")||{};
 const watch=hpoRead("a28ef0c2-c26b-4cb4-b403-5653e41de7eb")||{};
 const a=climateHealth(hist,c,d,m,receipt,watch,state.devices);
 const counts=receipt.report?.counts;
 const summary=counts&&receipt.report.id===receipt.id&&Number.isInteger(counts.verified)?
  '<p class="note">'+counts.verified+' verifierade poster i senaste kontrollen. '+esc(String(counts.absent??"–"))+' saknas i arkivet, '+esc(String(counts.unavailable??"–"))+' kunde inte kontrolleras. Återställda temperaturer i perioden '+esc(String(receipt.report.sources?.temperatures?.recoveredWithinSnapshotWindow??"–"))+'.</p>':'';
 const times=a.gaps.slice(-8).map(t=>new Date(t).toLocaleTimeString("sv-SE",{timeZone:"Europe/Stockholm",hour:"2-digit",minute:"2-digit"}));
 const rows=a.rooms.map(r=>'<tr><td>'+esc(climateRoomName(r.room))+'</td><td>'+esc(String(r.weight))+' %</td><td>'+
  (r.minutes===null?'Okänd':r.minutes+' min')+'</td><td>'+(r.impact===null?'–':fmt(r.impact,2)+' °C')+'</td></tr>').join('');
 return '<section class="grp"><h3>Driftkontroll · senaste 96 avslutade kvartarna</h3><div class="rowN" style="--c:3">'+
 tile("Insamling",a.total===null?"–":a.total+"/96","","Homey · "+a.duplicate+" dubbla tider")+
 tile("Exportkö",a.pending??"–","","Utan bekräftelse vid senaste kontroll")+
 tile("Arkiv",a.verdict,"",esc(String(receipt.guardReason||"Oberoende kontroll via Render")))+
 '</div>'+summary+'<p class="note">'+(times.length?'Senaste luckor i Homey, svensk tid '+times.join(', ')+'. ':'')+
 'Återställda temperaturer i arkivet ersätter inte saknade styrbeslut.</p><p>'+
 (a.mismatch?'Avvikelse mellan Modbus och styrningen. Kontrollera eventuell manuell ändring. ':a.modbus?'Modbus har ett aktuellt värde. ':'Aktuell Modbusavläsning saknas. ')+
 'Givartäckning inom 90 minuter är '+a.coverage+' %. '+(a.hold?'Kontrollförslaget avråder från ytterligare sänkning. ':'')+
 'Den här panelen visar status och ändrar inga inställningar.</p><details><summary>Givarålder och rumsviktning</summary><div style="overflow:auto"><table><thead><tr><th>Rum</th><th>Vikt</th><th>Ålder</th><th>Påverkan</th></tr></thead><tbody>'+
 rows+'</tbody></table></div><p class="note">Påverkan visar hur mycket rummet i snitt höjer eller sänker den viktade temperaturen jämfört med om det utesluts. Beräkningen använder dagens vikter och kompletta mätningar.</p></details></section>';
}

export function installHealth(replace){
 const anchor="let h=climateReviewHtml(c,d,m,hist,q,fresh,actual,status)+";
 replace("function climateControlHtml(){",climateHealth.toString()+"\n"+climateHealthHtml.toString()+"\nfunction climateControlHtml(){");
 replace(anchor,"let h=climateHealthHtml(hist,c,d,m)+climateReviewHtml(c,d,m,hist,q,fresh,actual,status)+");
}
