/* Central account registry. This Durable Object is not publicly routed.
   USERS is imported once from the existing hashed secret, never sent to clients.
   ADMIN_USERS is an explicit comma-separated bootstrap list; the verified Homey
   owner is always a recovery administrator. All roles currently cover both homes. */
const TTL=30*86400000, WINDOW=15*60000, ITER=100000;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const normalize=x=>String(x??"").normalize("NFKC").trim().toLowerCase();
const validName=x=>typeof x==="string"&&x!=="1"&&x!=="constructor"&&x!=="prototype"&&/^[\p{L}\p{N}][\p{L}\p{N}._-]{2,63}$/u.test(x);
const validPass=x=>typeof x==="string"&&x.length>=4&&x.length<=1024;
const roles=new Set(["admin","controller","viewer"]);
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
const unhex=s=>Uint8Array.from(s.match(/../g)||[],v=>parseInt(v,16));
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const list=v=>String(v??"").split(",").map(normalize).filter(Boolean);
const publicUser=(name,r)=>({user:name,role:r.role,disabled:!!r.disabled});
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const err=(error,status=400)=>({status,body:{error}});
const ok=body=>({status:200,body:{ok:true,...body}});
const DUMMY="pbkdf2$100000$"+"00".repeat(16)+"$"+"00".repeat(32);
async function derive(pw,salt,it){
  const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:unhex(salt),iterations:it},k,256));
}
async function verify(pw,rec){
  if(typeof pw!=="string"||pw.length>1024)return false;
  const m=String(rec||"").match(/^pbkdf2\$(\d+)\$([0-9a-f]{2,128})\$([0-9a-f]{64})$/i);
  if(!m||+m[1]<1||+m[1]>ITER||m[2].length%2)return false;
  const got=await derive(pw,m[2],+m[1]);let diff=0;
  for(let i=0;i<64;i++)diff|=got.charCodeAt(i)^m[3].toLowerCase().charCodeAt(i);
  return diff===0;
}
async function hashPassword(pw){
  const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
  return "pbkdf2$"+ITER+"$"+salt+"$"+await derive(pw,salt,ITER);
}
export class AccountRegistry {
  constructor(ctx,env){
    this.storage=ctx.storage;
    this.ready=ctx.blockConcurrencyWhile(async()=>{
      if(await this.storage.get("registry"))return;
      const raw=JSON.parse(env.USERS||"{}");
      if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid legacy USERS");
      const users=Object.create(null),admins=list(env.ADMIN_USERS),control=list(env.CONTROL_USERS);
      for(const [name,hash] of Object.entries(raw)){
        const key=normalize(name);
        if(!key||key==="1"||own(users,key)||typeof hash!=="string")throw Error("Invalid legacy account");
        users[key]={hash,role:admins.includes(key)?"admin":env.CONTROL_USERS===undefined||control.includes(key)?"controller":"viewer",version:0,disabled:false};
      }
      if(!Object.values(users).some(r=>r.role==="admin"))throw Error("ADMIN_USERS must match an existing USERS account before migration");
      await this.storage.put("registry",users);
    });
  }
  async attempt(key){
    return this.storage.transaction(async tx=>{
      const k="rate:"+key,now=Date.now(),old=await tx.get(k);
      const n=old&&old.until>now?old.n:0;
      if(n>=8)return false;
      await tx.put(k,{n:n+1,until:old&&old.until>now?old.until:now+WINDOW});return true;
    });
  }
  async identity(store,token,legacy){
    if(typeof token!=="string"||!/^[a-f0-9]{64}$/.test(token))return {known:true,identity:null};
    const s=await store.get("session:"+token);
    if(s&&(s.revoked||s.expires<=Date.now()))return {known:true,identity:null};
    if(!s&&!legacy)return {known:false,identity:null};
    const user=s?s.user:legacy;
    if(user==="1")return {known:true,identity:{user:"1",role:"admin",owner:true,issued:s?.issued||0,version:0}};
    const users=await store.get("registry"),r=own(users,user)?users[user]:null;
    if(!r||r.disabled||r.deleted||r.version!==(s?s.version:0))return {known:true,identity:null};
    return {known:true,identity:{user,role:r.role,owner:false,issued:s?.issued||0,version:r.version}};
  }
  async issue(tx,user,version){
    const token=random(),now=Date.now();
    await tx.put("session:"+token,{user,version,issued:now,expires:now+TTL});
    return token;
  }
  async login(b){
    if(typeof b.user!=="string"||b.user.length>128||typeof b.pass!=="string"||b.pass.length>1024)return err("Ogiltig inloggning.");
    const ip=String(b.ip||"unknown").slice(0,100),rate="login:"+ip;
    const name=normalize(b.user),users=await this.storage.get("registry"),r=own(users,name)?users[name]:null;
    if(!await this.attempt(rate))return err("För många försök. Vänta 15 minuter.",429);
    if(r&&!await this.attempt("login-user:"+name))return err("För många försök. Vänta 15 minuter.",429);
    const verified=await verify(b.pass,r?.hash||DUMMY);
    if(!r||r.disabled||r.deleted||!verified)return err("Fel användarnamn eller lösenord.",401);
    return this.storage.transaction(async tx=>{
      const current=await tx.get("registry"),c=own(current,name)?current[name]:null;
      if(!c||c.disabled||c.deleted||c.version!==r.version||c.hash!==r.hash)return err("Kontot ändrades. Logga in igen.",401);
      const token=await this.issue(tx,name,c.version);
      await tx.delete("rate:"+rate);
      await tx.delete("rate:login-user:"+name);
      return ok({session:token,user:name,role:c.role});
    });
  }
  async overview(b){
    const {identity:i}=await this.identity(this.storage,b.token,b.legacy);
    if(!i)return err("Inte inloggad.",401);
    const users=await this.storage.get("registry"),admin=i.role==="admin";
    return ok({accountVersion:1,user:i.owner?"Homey":i.user,role:i.role,owner:i.owner,canAdmin:admin,canControl:i.role!=="viewer",scope:"both",needsOwnerLogin:i.owner&&Date.now()-i.issued>WINDOW,
      users:admin?Object.entries(users).filter(([,r])=>!r.deleted).map(([n,r])=>publicUser(n,r)).sort((a,b)=>a.user.localeCompare(b.user)):[]});
  }
  async mutate(b){
    const {identity:i}=await this.identity(this.storage,b.token,b.legacy);
    if(!i)return err("Inte inloggad.",401);
    const a=String(b.action||"");
    const self=a==="self",manage=["create","reset","role","disable","enable","delete","revoke"].includes(a);
    if(!self&&!manage)return err("Okänd åtgärd.");
    if(manage&&i.role!=="admin")return err("Administratörsbehörighet krävs.",403);
    if(self&&i.owner)return err("Homey-ägarens uppgifter ändras hos Homey.",403);
    const users=await this.storage.get("registry"),actor=own(users,i.user)?users[i.user]:null;
    if(i.owner){
      if(Date.now()-i.issued>WINDOW)return err("Logga in på nytt med Homey för att ändra användare.",403);
    }else{
      const rate="reauth:"+i.user;
      if(!await this.attempt(rate))return err("För många lösenordsförsök. Vänta 15 minuter.",429);
      if(!actor||!await verify(b.currentPassword,actor.hash))return err("Fel nuvarande lösenord.",403);
      await this.storage.delete("rate:"+rate);
    }
    const target=self?normalize(b.newUser||i.user):normalize(b.target);
    if(!target||target==="1"||target==="constructor"||target==="prototype"||target==="__proto__")return err("Ogiltigt användarnamn.");
    const needsPassword=a==="create"||a==="reset"||self&&b.newPassword!==undefined&&b.newPassword!=="";
    if(needsPassword&&!validPass(b.newPassword))return err("Nytt lösenord måste vara minst 4 och högst 1024 tecken.");
    if((a==="create"||self&&target!==i.user)&&!validName(target))return err("Användarnamn måste vara 3–64 tecken: bokstäver, siffror, punkt, bindestreck eller understreck.");
    if((a==="create"||a==="role")&&!roles.has(b.role))return err("Ogiltig behörighet.");
    if(self&&target===i.user&&!needsPassword)return err("Ange nytt användarnamn eller lösenord.");
    if(manage&&!i.owner&&target===i.user)return err("Ändra ditt eget konto via Mitt konto.");
    const newHash=needsPassword?await hashPassword(b.newPassword):null;
    return this.storage.transaction(async tx=>{
      const {identity:now}=await this.identity(tx,b.token,b.legacy);
      if(!now||now.user!==i.user||now.version!==i.version||now.role!==i.role)return err("Kontot ändrades. Logga in igen.",401);
      const all=await tx.get("registry");
      if(self){
        const old=all[i.user];
        if(target!==i.user&&own(all,target))return err("Användarnamnet är redan reserverat.",409);
        const next={...old,hash:newHash||old.hash,version:old.version+1};
        if(target!==i.user)all[i.user]={role:old.role,version:next.version,disabled:true,deleted:true,hash:null};
        all[target]=next;
      }else if(a==="create"){
        if(own(all,target))return err("Användarnamnet är redan reserverat.",409);
        if(Object.keys(all).length>=200)return err("Kontoregistret är fullt.",409);
        all[target]={hash:newHash,role:b.role,version:1,disabled:false};
      }else{
        const r=own(all,target)?all[target]:null;
        if(!r||r.deleted)return err("Användaren hittades inte.",404);
        const next={...r,version:r.version+1};
        if(a==="reset")next.hash=newHash;
        if(a==="role")next.role=b.role;
        if(a==="disable")next.disabled=true;
        if(a==="enable")next.disabled=false;
        if(a==="delete"){next.disabled=true;next.deleted=true;next.hash=null;}
        all[target]=next;
      }
      if(!Object.values(all).some(r=>r.role==="admin"&&!r.disabled&&!r.deleted))return err("Minst en aktiv administratör måste finnas.",409);
      await tx.put("registry",all);
      return ok({accountVersion:1,signedOut:self});
    });
  }
  async fetch(req){
    await this.ready;
    if(req.method!=="POST")return reply({error:"Method not allowed"},405);
    let b;try{b=await req.json();}catch{return reply({error:"Ogiltig begäran"},400);}
    if(!b||typeof b!=="object")return reply({error:"Ogiltig begäran"},400);
    const path=new URL(req.url).pathname;
    let result;
    if(path==="/health"){const users=await this.storage.get("registry");result=ok({accountVersion:1,ready:Object.values(users).some(r=>r.role==="admin"&&!r.disabled&&!r.deleted)});}
    else if(path==="/auth")result=await this.login(b);
    else if(path==="/session")return reply(await this.identity(this.storage,b.token,b.legacy));
    else if(path==="/owner")result=await this.storage.transaction(async tx=>ok({session:await this.issue(tx,"1",0)}));
    else if(path==="/logout"){
      if(typeof b.token==="string"&&/^[a-f0-9]{64}$/.test(b.token)){
        await this.storage.put("session:"+b.token,{revoked:true,expires:Date.now()+TTL});
      }
      result=ok({});
    }else if(path==="/overview")result=await this.overview(b);
    else if(path==="/mutate")result=await this.mutate(b);
    else result=err("Okänd funktion.",404);
    return reply(result.body,result.status);
  }
}
