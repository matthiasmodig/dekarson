// Recovery write authorization: pure, fail-closed, no I/O.
import {createHash} from "node:crypto";
import {climateKey} from "./climate-verifier.mjs";
import {recoveredSource} from "./climate-recovery.mjs";
export function recoveryAuthorization({snapshot,receipt,submittedAt,now=Date.now(),originalKeys=[]}){
 const checked=Date.parse(receipt?.checkedAt),submitted=Date.parse(submittedAt);
 if(!snapshot?.id?.startsWith("climate-recovery-")||receipt?.id!==snapshot.id||receipt.version!==1||!Number.isFinite(checked)||!Number.isFinite(submitted)||checked<submitted||checked>now||now-checked>300000||receipt.sources?.temperatures?.complete!==true||receipt.sources?.decisions?.complete!==true)throw Error("Invalid recovery receipt");
 const rows=snapshot.rows.temperatures,c=receipt.counts;
 if(snapshot.rows.decisions.length||!c||c.unavailable!==0||c.conflict!==0||c.duplicate!==0||c.verified+c.absent!==rows.length||receipt.sources.temperatures.snapshotRows!==rows.length)throw Error("Unsafe recovery receipt");
 const original=new Set(originalKeys),seen=new Set(),write=[],verified=[];
 for(const row of rows){
  const key=climateKey("temperatures",row),t=Date.parse(row[0]);
  if(!key||seen.has(key)||row[6]!==recoveredSource||now-t<7200000||now-t>=86400000||original.has(key))throw Error("Unsafe recovery candidate");
  seen.add(key);
  const slot=t/900000+":"+row[1],hash=createHash("sha256").update(row.map(x=>typeof x==="number"?String(x).replace(".",","):String(x??"").replace(/;/g,"\\u003b")).join(";")).digest("hex");
  const proof=receipt.proofs?.[slot];
  if(proof==="+"+hash)verified.push(key);
  else if(proof==="-"+hash)write.push({key,row});
  else throw Error("Missing exact recovery proof");
 }
 if(write.length!==c.absent||verified.length!==c.verified)throw Error("Receipt count mismatch");
 return {write,verified,checkedAt:checked,writePerformed:false};
}
