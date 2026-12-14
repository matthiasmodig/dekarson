// Server-only service account authentication, read-only scope.
let cached;
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
const enc = s => b64url(new TextEncoder().encode(s));
export async function historyToken(env, fetcher=fetch) {
 const email=env.GOOGLE_HISTORY_CLIENT_EMAIL, pem=env.GOOGLE_HISTORY_PRIVATE_KEY;
 if(!email||!pem) throw Error("History credentials not configured");
 if(cached?.email===email && cached.expires>Date.now()+60000) return cached.token;
 const raw=Uint8Array.from(atob(pem.replace(/\\n/g,"\n").replace(/-----[^-]+-----/g,"").replace(/\s/g,"")),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey("pkcs8",raw,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
 const now=Math.floor(Date.now()/1000);
 const body=enc(JSON.stringify({alg:"RS256",typ:"JWT"}))+"."+enc(JSON.stringify({iss:email,scope:"https://www.googleapis.com/auth/spreadsheets.readonly",aud:"https://oauth2.googleapis.com/token",iat:now,exp:now+3600}));
 const signature=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,new TextEncoder().encode(body));
 const r=await fetcher("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:body+"."+b64url(new Uint8Array(signature))})});
 if(!r.ok)throw Error("History authentication failed");
 const j=await r.json();if(typeof j.access_token!=="string"||!Number.isFinite(j.expires_in))throw Error("Invalid token response");
 cached={email,token:j.access_token,expires:Date.now()+Math.min(j.expires_in,3600)*1000};return cached.token;
}
