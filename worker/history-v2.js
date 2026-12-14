// Read-only private Google Sheets v2 adapter. No credentials in client code.
const sources=Object.freeze({
  "235":{id:"1BuCIQq9WZM-mllSC6NZzZVhA_4KRb7TCk__j-rVePV4",tabs:{quarter:["Kvart",29],hour:["Timme",18],day:["Dygn",19]}},
  "236":{id:"1MxZV7cSbdgdeeAAS8B4kjKTt_kD5Gr2TfnFbmtUU8iM",tabs:{quarter:["Kvart",21],hour:["Timme",16],day:["Dygn",14]}},
  vp:{id:"1mG7exSw7mmxSH-m6arq0yhAUcD-Cy5XNbwbhCiOLKzQ",tabs:{quarter:["Kvart",28],hour:["Timme",28],day:["Dygn slut",15],week:["Vecka slut",15],month:["Månad slut",15],year:["År slut",15]}},
  climate:{id:"1Xbpz_J9UvWXbyGjnO-CrsAiSBLrXHYFz_sSkqZY8VMk",tabs:{temperature:["Temperaturer",7],decision:["Styrbeslut",9]}}
});
export function resolveHistory(source,period){if(!Object.hasOwn(sources,source)||!Object.hasOwn(sources[source].tabs,period))throw Error("Invalid history source");const s=sources[source], [tab,columns]=s.tabs[period];return {id:s.id,tab,columns}}
function col(n){let s="";while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26)}return s}
export async function readHistoryPage({source,period,start=1,count=500,accessToken,fetcher=fetch}){
 const {id,tab,columns}=resolveHistory(source,period);
 if(!Number.isSafeInteger(start)||start<1||!Number.isSafeInteger(count)||count<1||count>1000)throw Error("Invalid page");
 if(!accessToken)throw Error("Private history credentials unavailable");
 const range="'"+tab.replace(/'/g,"''")+"'!A"+start+":"+col(columns)+(start+count-1);
 const url="https://sheets.googleapis.com/v4/spreadsheets/"+id+"/values/"+encodeURIComponent(range)+"?valueRenderOption=UNFORMATTED_VALUE";
 const r=await fetcher(url,{headers:{Authorization:"Bearer "+accessToken}});
 if(!r.ok)throw Error("History upstream HTTP "+r.status);
 const j=await r.json();if(j.values!==undefined&&!Array.isArray(j.values))throw Error("Invalid history response");
 return {source,period,start,requested:count,rows:j.values??[],fetchedAt:new Date().toISOString()};
}
