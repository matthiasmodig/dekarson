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
