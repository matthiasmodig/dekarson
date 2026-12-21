// Turn a complete independent verification into tightly scoped, attempt-bound feedback.
// No writing to a spreadsheet is performed by Render.
const ids=Object.freeze({
 "Energiexport – verifieringskö 235 och 236":"a330cf44-f013-4760-9b75-b41a61c85689",
 "Energi 235 v2 – verifieringskö":"478fc3c0-bee7-4f20-bc1b-049aaa399377",
 "Energi 236 v2 – verifieringskö":"d5b939b5-8e2d-4c82-9f4f-1ac4748e54f3"
});
export function exportFeedback(queues,report,datasets,{minRetryAge=60*60000,maxEntries=200}={}){
 const checkedAt=report.checkedAt,now=Date.parse(checkedAt),out={};
 if(!Number.isFinite(now))return {version:1,checkedAt:null,feedback:out};
 const defs=new Map(datasets.map(d=>[d.id,d])),summaries=new Map(report.summary.map(s=>[s.dataset,s]));
 const candidates=[];
 for(const detail of report.details||[]){
  const d=defs.get(detail.dataset),summary=summaries.get(detail.dataset);
  if(!d||!ids[d.queue]||!summary?.complete||!summary.queueAvailable)continue;
  const entry=queues[d.queue]?.[detail.key];
  if(!entry||!["sent","uncertain","retry"].includes(entry.status)||typeof entry.row!=="string"||!Number.isFinite(Date.parse(entry.attemptAt))||Date.parse(entry.attemptAt)>now)continue;
  if(!detail.key.startsWith(d.prefix)||entry.row.split(";").length>d.width)continue;
  // Only legacy 235 quarter export is approved for automated retry in this stage.
  // Never synthesize blocked source data or retry an ambiguous/partial read.
  const verified=detail.status==="verified"||detail.status==="verifiedPayload";
  const retry=detail.status==="absent"&&["legacy235-quarter","v2-235-quarter"].includes(d.id)&&entry.status!=="retry"&&now-Date.parse(entry.attemptAt)>=minRetryAge&&(entry.autoRetryCount||0)<3;
  if(!verified&&!retry)continue;
  candidates.push({id:ids[d.queue],key:detail.key,priority:retry?0:1,attemptAt:entry.attemptAt,row:entry.row,status:verified?"verified":"retry",checkedAt});
 }
 candidates.sort((a,b)=>a.priority-b.priority||a.attemptAt.localeCompare(b.attemptAt));
 for(const {id,key,priority,...entry} of candidates.slice(0,maxEntries))(out[id]??={})[key]=entry;
 return {version:1,checkedAt,feedback:out};
}
