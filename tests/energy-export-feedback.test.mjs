import assert from "node:assert/strict";
import {datasets,verifySnapshot} from "../preview/energy-verifier.mjs";
import {exportFeedback} from "../preview/energy-export-feedback.mjs";
const d=datasets.find(x=>x.id==="legacy235-quarter"), qid="a330cf44-f013-4760-9b75-b41a61c85689";
const time="2026-12-19T13:00:00.000Z",key=d.prefix+time,now=Date.parse("2026-12-19T16:00:00.000Z"),row="2026-12-19T13:16:00.000Z;"+time+";15;1";
const entry={status:"sent",row,attemptAt:"2026-12-19T13:16:00.000Z"};
function feedback(e,rows,complete=true){
 const queues={[d.queue]:{[key]:e}},sheets={[d.id]:{rows:[[d.header],...rows],complete}};
 return exportFeedback(queues,verifySnapshot(queues,sheets,{now,includeDetails:true}),datasets).feedback[qid]?.[key];
}
assert.equal(feedback(entry,[]).status,"retry");
assert.equal(feedback(entry,[row.split(";")]).status,"verified");
assert.equal(feedback(entry,[],false),undefined);
assert.equal(feedback(entry,[row.split(";"),row.split(";")]),undefined);
assert.equal(feedback(entry,[[...row.split(";").slice(0,3),"2"]]),undefined);
assert.equal(feedback({...entry,attemptAt:"2026-12-19T15:40:00.000Z"},[]),undefined);
assert.equal(feedback({...entry,autoRetryCount:3},[]),undefined);
assert.equal(feedback({...entry,status:"blocked"},[]),undefined);
assert.equal(feedback({...entry,status:"retry"},[]),undefined);
assert.equal(feedback(entry,[]).row,row);
console.log("Export feedback tests passed.");

const v2=datasets.find(x=>x.id==="v2-235-quarter"),v2key=v2.prefix+time;
const v2row=Array(v2.width).fill("");v2row[0]=time;v2row[1]="2026-12-19T13:15:00.000Z";v2row[2]="1,0";
const v2entry={status:"sent",row:v2row.join(";"),attemptAt:"2026-12-19T13:16:00.000Z"};
const v2queues={[v2.queue]:{[v2key]:v2entry}};
const v2sheets={[v2.id]:{rows:[[v2.header]],complete:true}};
const v2report=verifySnapshot(v2queues,v2sheets,{now,includeDetails:true});
const v2feedback=exportFeedback(v2queues,v2report,datasets).feedback["478fc3c0-bee7-4f20-bc1b-049aaa399377"]?.[v2key];
assert.equal(v2feedback.status,"retry");
assert.equal(v2feedback.row,v2entry.row);
assert.equal(v2feedback.attemptAt,v2entry.attemptAt);
console.log("235 v2 quarter retry feedback tests passed.");
