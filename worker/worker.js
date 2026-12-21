import {energyPage} from "../energy-homey.mjs";
import { resolveHistory } from "./history-v2.js";
import { combineHistory, historyRows, headers } from "../archive-c.mjs";
import { buildTodayReport, buildYesterdayReport } from "../preview/report-engine.mjs";
import { buildRepairPlan } from "../preview/repair-engine.mjs";
/* Kontoregister v1 – produktionspublicering.
   Dekarson energicentral: inloggning mot Homey via Athom-molnet och säker proxy.
   Hemligheter (Cloudflare secrets): CLIENT_ID, CLIENT_SECRET, ALLOWED_EMAIL, USERS
   USERS = JSON med användare till inloggningssidan: {"matthias":"pbkdf2$100000$salt$hash","anna":"..."}; skapa varje värde med: node worker/hash.js "lösenord"
   Variabel: SITE_ORIGIN (t.ex. https://dekarson.matthiasmodig.se)
   KV-bindning: KV */
const ATHOM = "https://api.athom.com";
export { AccountRegistry } from "./accounts.mjs";

const ALLOWED = [
  ["GET", /^\/api\/manager\/devices\/device\/?$/],
  ["GET", /^\/api\/manager\/zones\/zone\/?$/],
  ["GET", /^\/api\/manager\/insights\/log\/.*$/],
  ["GET", /^\/api\/manager\/logic\/variable\/?$/],
  ["GET", /^\/api\/manager\/flow\/(flow|advancedflow)\/?$/],
  ["GET", /^\/api\/image\/[0-9a-zA-Z-]{8,64}$/],
  ["GET", /^\/api\/manager\/images\/image\/?$/],
  ["POST", /^\/api\/manager\/flow\/flowcardaction\/homey(:|%3A)device(:|%3A)[0-9a-f-]{36}\/(homey(:|%3A)device(:|%3A)[0-9a-f-]{36}(:|%3A))?action_CMD_SNAPSHOT\/run$/],
  ["PUT", /^\/api\/manager\/devices\/device\/[0-9a-f-]{36}\/capability\/[A-Za-z0-9_.]+$/],
  ["POST", /^\/api\/manager\/flow\/(flow|advancedflow)\/[0-9a-f-]{36}\/trigger$/],
];

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = {
      "Access-Control-Allow-Origin": env.SITE_ORIGIN,
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (url.pathname === "/account-health" && req.method === "GET") { const r=await registryCall(env,"/health",{});return json(r.body,r.status,cors); }
      if (url.pathname === "/auth" && req.method === "POST") return await auth(req, env, cors);
      if (url.pathname === "/login") return await login(url, env);
      if (url.pathname === "/callback") return await callback(url, env, req);
      if (url.pathname === "/logout" && req.method === "POST") {
        const s = bearer(req);
        if (s) { await registryCall(env,"/logout",{token:s}); await env.KV.delete("sess:" + s); }
        return json({ ok: true }, 200, cors);
      }
      if (url.pathname === "/me" && req.method === "GET") {
        const {identity:i}=await accountContext(req,env);
        return json(i?{ok:true,user:i.owner?"Homey":i.user,canControl:i.role!=="viewer",canAdmin:i.role==="admin",role:i.role}:{ok:false},i?200:401,cors);
      }
      if (url.pathname === "/account" && ["GET","POST"].includes(req.method)) {
        const c=await accountContext(req,env);
        if(!c.identity)return json({error:"Inte inloggad."},401,cors);
        let b={};if(req.method==="POST"){
          const raw=await req.text();if(raw.length>12000)return json({error:"För stor begäran."},413,cors);
          try{b=JSON.parse(raw);}catch{return json({error:"Ogiltig begäran."},400,cors);}
          if(!b||typeof b!=="object"||Array.isArray(b))return json({error:"Ogiltig begäran."},400,cors);
        }
        const rr=await registryCall(env,req.method==="GET"?"/overview":"/mutate",{...b,token:c.token,legacy:c.legacy});
        return json(rr.body,rr.status,cors);
      }
      if (url.pathname === "/cal" && req.method === "POST") {
        if (!(await sessionOk(req, env))) return json({ error: "Inte inloggad" }, 401, cors);
        let target;
        try { target = new URL((await req.json()).url); } catch (e) { return json({ error: "Ogiltig adress" }, 400, cors); }
        if (target.protocol !== "https:" || target.hostname !== "calendar.google.com" || !/\.ics$/.test(target.pathname))
          return json({ error: "Bara iCal-adresser från calendar.google.com tillåts" }, 403, cors);
        const r = await fetch(target.toString(), { cf: { cacheTtl: 300, cacheEverything: true } });
        return new Response(await r.text(), { status: r.status, headers: { "Content-Type": "text/calendar; charset=utf-8", ...cors } });
      }
      if (url.pathname === "/sport" && req.method === "GET") {
        if (!(await sessionOk(req, env))) return json({ error: "Inte inloggad" }, 401, cors);
        try { return json(await sportData(env, url.searchParams.get("k") || ""), 200, cors); }
        catch (e) { return json({ error: e.message }, 502, cors); }
      }
      if (url.pathname === "/tibber" && req.method === "GET") {
        if (!(await sessionOk(req, env))) return json({ error: "Inte inloggad" }, 401, cors);
        if (url.searchParams.get("history")) {
          const hit = await env.KV.get("tp:hist", "json");
          if (hit && Date.now() - hit.at < 10 * 60e3) return json(hit, 200, cors);
          const ks = (await env.KV.list({ prefix: "tp:day:" })).keys.map((k) => k.name).sort().slice(-400);
          const days = [];
          for (const k of ks) {
            const d = await env.KV.get(k, "json");
            if (!d || !d.intervals || !d.intervals.length) continue;
            const t = d.intervals.map((x) => x.t);
            days.push({ day: d.day, n: t.length, avg: t.reduce((a, b) => a + b, 0) / t.length, min: Math.min(...t), max: Math.max(...t) });
          }
          const out = { at: Date.now(), days };
          await env.KV.put("tp:hist", JSON.stringify(out), { expirationTtl: 3600 });
          return json(out, 200, cors);
        }
        const day = url.searchParams.get("day");
        if (day) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ error: "Ogiltigt datum" }, 400, cors);
          return json((await env.KV.get("tp:day:" + day, "json")) || { day, intervals: [] }, 200, cors);
        }
        return json(await tibberCurrent(env, false), 200, cors);
      }
      if (url.pathname === "/history-v2" && req.method === "GET") {
        const {identity:i}=await accountContext(req,env);
        if(!i)return json({error:"Inte inloggad"},401,cors);
        const source=url.searchParams.get("source"),period=url.searchParams.get("period");
        const start=Number(url.searchParams.get("start")??1),count=Number(url.searchParams.get("count")??500);
        try {resolveHistory(source,period);if(!Number.isSafeInteger(start)||start<1||!Number.isSafeInteger(count)||count<1||count>1000)throw Error("page");}
        catch{return json({error:"Ogiltig historikbegäran"},400,cors);}
        const r=await proxy(req,new URL("/api/manager/logic/variable/",url),env,cors);
        if(!r.ok)return json({error:"Energihistorik kunde inte läsas"},503,cors);
        const data=await r.json(),vars=data.result??data,privateHeaders={...cors,"Cache-Control":"private, no-store"};
        if(source==="235"||source==="236")return json(energyPage(vars,source,period,start,count),200,privateHeaders);
        const records=historyRows(await combineHistory(vars),source,period);
        return json({source,period,start,requested:count,rows:[headers[period],...records].slice(start-1,start-1+count),fetchedAt:new Date().toISOString()},200,privateHeaders);
      }
      if (url.pathname === "/reports/repair-plan" && req.method === "GET") {
        const { identity } = await accountContext(req, env);
        if (!identity) return json({ error: "Inte inloggad" }, 401, cors);
        try {
          const vr = await proxy(req, new URL("/api/manager/logic/variable/", url), env, cors);
          if (!vr.ok) throw new Error("Homey variables unavailable");
          const payload = await vr.json(), vars = payload.result ?? payload;
          const list = Array.isArray(vars) ? vars : Object.values(vars.variables || vars);
          const read = (name, required = true) => {
            const item = list.find(x => x && x.name === name);
            if (!item) { if (required) throw new Error("Missing variable: " + name); return {}; }
            if (typeof item.value !== "string") return item.value ?? {};
            try { return JSON.parse(item.value); } catch { throw new Error("Invalid JSON variable: " + name); }
          };
          const now = new Date();
          const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
          const [y, m, d] = today.split("-").map(Number);
          const day = new Date(Date.UTC(y, m - 1, d) - 86400000).toISOString().slice(0, 10);
          const rawHistory = read("235 – Kvartshistorik energi");
          const queue = read("Energi 235 v2 – verifieringskö");
          const priceHistory = read("Gemensam – Kvartsprishistorik");
          const archive = read("Periodarkiv C 235 " + day, false);
          const plan = buildRepairPlan({ now: now.toISOString(), rawHistory, archive, queue, priceHistory, exportedRows: [] });
          return json(plan, 200, { ...cors, "Cache-Control": "private, no-store" });
        } catch (e) {
          console.warn("ENERGY_REPAIR_PLAN_FAILED " + String(e?.message || "failed").slice(0, 120));
          return json({ error: "Reparationskontrollen kunde inte läsa alla historikkällor. Ingen data har ändrats." }, 503, cors);
        }
      }
      if ((url.pathname === "/reports/today" || url.pathname === "/reports/yesterday") && req.method === "GET") {
        const { identity } = await accountContext(req, env);
        if (!identity) return json({ error: "Inte inloggad" }, 401, cors);
        try {
          const vr = await proxy(req, new URL("/api/manager/logic/variable/", url), env, cors);
          if (!vr.ok) throw new Error("Homey variables unavailable");
          const payload = await vr.json(), vars = payload.result ?? payload;
          const readEnergyRows = (source, period) => {
            const rows = [];
            let start = 1, complete = false;
            for (let page = 0; page < 50; page++) {
              const data = energyPage(vars, source, period, start, 1000);
              if (!Array.isArray(data.rows)) throw new Error("Invalid energy history");
              const batch = data.rows.slice();
              if (start === 1) batch.shift();
              rows.push(...batch);
              if (data.rows.length < 1000) { complete = true; break; }
              start += 1000;
            }
            return { rows, complete };
          };
          const q = readEnergyRows("235", "quarter");
          const combinedPromise = combineHistory(vars);
          const optionalHistory = async (source, period) => {
            try {
              const records = historyRows(await combinedPromise, source, period);
              return { rows: records, complete: true, available: true };
            } catch {
              return { rows: [], complete: false, available: false };
            }
          };
          const [t, dec, vp] = await Promise.all([
            optionalHistory("climate", "temperature"),
            optionalHistory("climate", "decision"),
            optionalHistory("vp", "quarter")
          ]);
          const input = { now: new Date().toISOString(), quarters: q.rows, temperatures: t.rows, decisions: dec.rows, vpQuarters: vp.rows };
          const report = url.pathname.endsWith("/today") ? buildTodayReport(input) : buildYesterdayReport(input);
          report.sources = {
            energyComplete: q.complete,
            temperatureComplete: t.complete, temperatureAvailable: t.available,
            decisionsComplete: dec.complete, decisionsAvailable: dec.available,
            heatPumpComplete: vp.complete, heatPumpAvailable: vp.available
          };
          report.dataQuality = { energyRows: q.rows.length, temperatureRows: t.rows.length, decisionRows: dec.rows.length, heatPumpRows: vp.rows.length };
          return json(report, 200, { ...cors, "Cache-Control": "private, no-store" });
        } catch (e) {
          console.warn("DAILY_REPORT_READ_FAILED " + String(e?.message || "read-failed").slice(0, 100));
          return json({ error: "Rapportens historik kunde inte läsas fullständigt. Inga värden har ändrats." }, 503, cors);
        }
      }
      if (url.pathname.startsWith("/api/")) {
        const mutation=req.method!=="GET",{identity:i}=await accountContext(req,env);
        if (!i) return json({ error: "Inte inloggad" }, 401, cors);
        if (mutation && i.role==="viewer") return json({error:"Kontot saknar styrbehörighet"},403,cors);
        const allowed = ALLOWED.some(([m, re]) => m === req.method && re.test(url.pathname));
        if (!allowed) return json({ error: "Anropet är inte tillåtet" }, 403, cors);
        return await proxy(req, url, env, cors);
      }
      return json({ ok: true, service: "dekarson-energicentral" }, 200, cors);
    } catch (e) {
      return json({ error: "Datakällan eller servern kunde inte slutföra anropet." }, 502, cors);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(tibberCurrent(env, true).catch(() => {}));
  },
};

/* ---------- Tibber elpriser (Dekarsön 235), 15-minutersupplösning ----------
   Secrets: TIBBER_API_TOKEN (obligatorisk), TIBBER_HOME_ID (krävs om kontot har fler än ett hem).
   Priserna sparas permanent per dag i KV (tp:day:YYYY-MM-DD), nyckel = startsAt, så inga dubbletter uppstår.
   Token skickas aldrig till webbläsaren och ingår aldrig i svar. */
const TIBBER_Q = `query GetTibberPrices { viewer { homes { id appNickname timeZone currentSubscription { priceInfo(resolution: QUARTER_HOURLY) {
  current { startsAt energy tax total currency level } today { startsAt energy tax total currency level } tomorrow { startsAt energy tax total currency level } } } } } }`;
const stockholmDay = (iso) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const stockholmHour = () => +new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", hour: "numeric", hourCycle: "h23" }).format(new Date());

async function tibberCurrent(env, fromCron) {
  const cached = (await env.KV.get("tp:cur", "json")) || null;
  const now = Date.now(), today = stockholmDay(new Date()), age = cached ? now - cached.fetchedAt : Infinity;
  const hasTomorrow = !!(cached && cached.intervals.some((x) => stockholmDay(x.s) > today));
  const wantTomorrow = stockholmHour() >= 13 && !hasTomorrow;
  const dayChanged = cached && cached.today !== today;
  const stale = !cached || dayChanged || age > 6 * 3600e3 || (wantTomorrow && age > 60e3);
  if (!stale) return { ...cached, cached: true };
  const lastTry = +(await env.KV.get("tp:lastTry")) || 0;
  if (now - lastTry < (wantTomorrow ? 60e3 : 5 * 60e3) && cached) return { ...cached, cached: true };
  await env.KV.put("tp:lastTry", String(now), { expirationTtl: 3600 });
  try {
    if (!env.TIBBER_API_TOKEN) throw new Error("TIBBER_API_TOKEN saknas som secret i Cloudflare-workern dekarson-api.");
    const r = await fetch("https://api.tibber.com/v1-beta/gql", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.TIBBER_API_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ query: TIBBER_Q }),
    });
    if (!r.ok) throw new Error("Tibber svarade " + r.status);
    const j = await r.json();
    if (j.errors) throw new Error("Tibber: " + String(j.errors[0] && j.errors[0].message).slice(0, 120));
    const homes = (j.data && j.data.viewer && j.data.viewer.homes) || [];
    const home = env.TIBBER_HOME_ID ? homes.find((h) => h.id === env.TIBBER_HOME_ID) : homes.length === 1 ? homes[0] : null;
    if (!home) throw new Error(env.TIBBER_HOME_ID ? "Hittade inte hemmet TIBBER_HOME_ID hos Tibber." : "Kontot har flera hem. Sätt secret TIBBER_HOME_ID till rätt id: " + homes.map((h) => h.id + " (" + h.appNickname + ")").join(", "));
    const pi = home.currentSubscription && home.currentSubscription.priceInfo;
    if (!pi) throw new Error("Hemmet saknar prisinformation.");
    const map = new Map();
    for (const x of [...(pi.today || []), ...(pi.tomorrow || [])]) map.set(x.startsAt, { s: x.startsAt, e: x.energy, x: x.tax, t: x.total, l: x.level, c: x.currency });
    const intervals = [...map.values()].sort((a, b) => (a.s < b.s ? -1 : 1));
    const cur = pi.current ? { s: pi.current.startsAt, e: pi.current.energy, x: pi.current.tax, t: pi.current.total } : null;
    const byDay = {};
    for (const x of intervals) (byDay[stockholmDay(x.s)] = byDay[stockholmDay(x.s)] || []).push(x);
    for (const [d, arr] of Object.entries(byDay)) {
      const old = (await env.KV.get("tp:day:" + d, "json")) || { day: d, intervals: [] };
      const m = new Map(old.intervals.map((x) => [x.s, x]));
      arr.forEach((x) => m.set(x.s, x));
      await env.KV.put("tp:day:" + d, JSON.stringify({ day: d, intervals: [...m.values()].sort((a, b) => (a.s < b.s ? -1 : 1)) }));
    }
    const out = { fetchedAt: now, today, homeId: home.id, tz: home.timeZone, resolution: "QUARTER_HOURLY", current: cur, intervals };
    await env.KV.put("tp:cur", JSON.stringify(out));
    return { ...out, cached: false };
  } catch (e) {
    if (fromCron) throw e;
    if (cached) return { ...cached, cached: true, error: String(e.message || e) };
    return { error: String(e.message || e), intervals: [] };
  }
}

const json = (o, status = 200, headers = {}) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", ...headers } });
const bearer = (req) => (req.headers.get("Authorization") || "").match(/^Bearer\s+([a-f0-9]{64})$/i)?.[1] || null;
const rand = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");

/* Sessioner kontrolleras mot det centrala registret på varje anrop. Äldre KV-sessioner
   godtas endast för oförändrade konton, tills de löper ut eller återkallas. */
let HS=null;
async function registryCall(env,path,body){
  if(!env.ACCOUNT_REGISTRY)throw Error("Account registry binding missing");
  const stub=env.ACCOUNT_REGISTRY.get(env.ACCOUNT_REGISTRY.idFromName("accounts-v1"));
  const r=await stub.fetch("https://accounts.internal"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  return {status:r.status,body:await r.json()};
}
async function accountContext(req,env){
  const token=bearer(req);if(!token)return {token:null,identity:null};
  const r=await registryCall(env,"/session",{token});
  if(r.status!==200)throw Error("Session validation failed");
  return {token,legacy:null,identity:r.body.identity||null};
}
async function sessionIdentity(req,env){return (await accountContext(req,env)).identity?.user||null;}
async function sessionOk(req,env){return !!(await sessionIdentity(req,env));}
/* Valfri serverstyrd behörighet: lämna CONTROL_USERS odefinierad för oförändrad hushållsstyrning.
   Om listan aktiveras har endast angivna användarnamn och det verifierade Homey-ägarkontot styrbehörighet. */
function canControl(user,env){
  if(!user)return false;
  if(user==="1")return true;
  if(env.CONTROL_USERS===undefined)return true;
  return String(env.CONTROL_USERS).split(",").map(x=>x.trim().toLowerCase()).filter(Boolean).includes(String(user).toLowerCase());
}

/* Inloggning och lösenordskontroll sker i kontoregistret. */
async function auth(req,env,cors){
  let b;try{const raw=await req.text();if(raw.length>12000)return json({error:"För stor begäran."},413,cors);b=JSON.parse(raw);}catch{return json({error:"Ogiltig begäran"},400,cors);}
  if(!b||typeof b!=="object")return json({error:"Ogiltig begäran"},400,cors);
  const rr=await registryCall(env,"/auth",{user:b.user,pass:b.pass,ip:req.headers.get("CF-Connecting-IP")||"unknown"});
  return json(rr.body,rr.status,cors);
}
function login(url, env) {
  const redirect = url.origin + "/callback";
  const state = rand().slice(0, 24);
  const u = new URL(ATHOM + "/oauth2/authorise");
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", env.CLIENT_ID);
  u.searchParams.set("redirect_uri", redirect);
  u.searchParams.set("state", state);
  return new Response(null, {
    status: 302,
    headers: { Location: u.toString(), "Cache-Control":"no-store", "Referrer-Policy":"no-referrer", "Set-Cookie": `st=${state}; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax` },
  });
}

async function tokenCall(env, params) {
  const r = await fetch(ATHOM + "/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + btoa(env.CLIENT_ID + ":" + env.CLIENT_SECRET),
    },
    body: new URLSearchParams(params),
  });
  if (!r.ok) throw new Error("Athom token " + r.status + ": " + (await r.text()).slice(0, 200));
  const t = await r.json();
  return { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in || 3600) * 1000 - 60000 };
}

async function callback(url, env, req) {
  const code = url.searchParams.get("code");
  if (!code) return new Response("Ingen kod från Homey.", { status: 400 });
  const state = url.searchParams.get("state");
  const cookie = (req.headers.get("Cookie") || "").match(/(?:^|;\s*)st=([a-f0-9]+)/);
  if (!state || !cookie || cookie[1] !== state) return new Response("Ogiltig inloggning (state). Försök igen.", { status: 400 });
  const tok = await tokenCall(env, { grant_type: "authorization_code", code, redirect_uri: url.origin + "/callback" });
  const me = await (await fetch(ATHOM + "/user/me", { headers: { Authorization: "Bearer " + tok.access } })).json();
  if (!me.email || me.email.toLowerCase() !== String(env.ALLOWED_EMAIL).toLowerCase()) {
    return new Response("Det här kontot har inte åtkomst.", { status: 403 });
  }
  await env.KV.put("athom", JSON.stringify(tok));
  const issued=await registryCall(env,"/owner",{});
  if(issued.status!==200||!issued.body.session)throw Error("Owner session unavailable");
  const sess=issued.body.session;
  return new Response(null, { status: 302, headers: { Location: env.SITE_ORIGIN + "/#session=" + sess, "Cache-Control":"no-store", "Referrer-Policy":"no-referrer", "Set-Cookie":"st=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax" } });
}

async function athomAccess(env) {
  let tok = JSON.parse((await env.KV.get("athom")) || "null");
  if (!tok) throw new Error("Ingen Homey-inloggning sparad. Logga in igen.");
  if (Date.now() > tok.exp) {
    const n = await tokenCall(env, { grant_type: "refresh_token", refresh_token: tok.refresh });
    tok = { access: n.access, refresh: n.refresh || tok.refresh, exp: n.exp };
    await env.KV.put("athom", JSON.stringify(tok));
  }
  return tok.access;
}

async function homeySession(env, force) {
  if (!force) {
    if (HS && Date.now() < HS.exp) return HS;
    const c = JSON.parse((await env.KV.get("homey")) || "null");
    if (c && Date.now() < c.exp) { HS = c; return c; }
  }
  const access = await athomAccess(env);
  const me = await (await fetch(ATHOM + "/user/me", { headers: { Authorization: "Bearer " + access } })).json();
  const h = (me.homeys || [])[0];
  if (!h || !h.remoteUrl) throw new Error("Hittade ingen Homey med fjärradress.");
  const deleg = await (await fetch(ATHOM + "/delegation/token?audience=homey", { method: "POST", headers: { Authorization: "Bearer " + access } })).json();
  const lr = await fetch(h.remoteUrl + "/api/manager/users/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: deleg }),
  });
  if (!lr.ok) throw new Error("Homey-inloggning " + lr.status);
  const s = { remote: h.remoteUrl, token: await lr.json(), exp: Date.now() + 50 * 60 * 1000 };
  await env.KV.put("homey", JSON.stringify(s));
  HS = s;
  return s;
}

async function proxy(req, url, env, cors) {
  const body = req.method === "GET" ? undefined : await req.text();
  const call = async (s) =>
    fetch(s.remote + url.pathname + url.search, {
      method: req.method,
      headers: { Authorization: "Bearer " + s.token, "Content-Type": "application/json" },
      body,
    });
  let r = await call(await homeySession(env, false));
  if (r.status === 401) r = await call(await homeySession(env, true));
  return new Response(r.body, { status: r.status, headers: { "Content-Type": r.headers.get("Content-Type") || "application/json", ...cors } });
}


/* ---- Idrott: tabeller och spelschema via API-Sports (api-football / api-hockey) ----
   Secret: APISPORTS_KEY (gratiskonto på api-sports.io räcker; samma nyckel för fotboll och hockey).
   Svaren cachas i KV (1 h) och återanvänds vid fel, så gratisgränsen (100 anrop/dygn) räcker. */
const SPORT = {
  ishockey: { host: "v1.hockey.api-sports.io", hockey: true, name: /hockeyallsvenskan/i, team: /modo/i },
  allsvenskan: { host: "v3.football.api-sports.io", name: /^allsvenskan$/i },
  superettan: { host: "v3.football.api-sports.io", name: /^superettan$/i },
  "ettan-norra": { host: "v3.football.api-sports.io", name: /^ettan.*norra/i },
  "ettan-sodra": { host: "v3.football.api-sports.io", name: /^ettan.*s(ö|o)dra/i },
  damallsvenskan: { host: "v3.football.api-sports.io", name: /^(obos )?damallsvenskan$/i },
  elitettan: { host: "v3.football.api-sports.io", name: /^elitettan$/i },
};
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));
let LASTCALL = 0;
async function apis(env, host, path, retry = 1) {
  /* Gratisplanen har en låg gräns per minut: håll minst 1,5 s mellan anrop och försök en gång till efter en paus. */
  const wait = LASTCALL + 1500 - Date.now();
  if (wait > 0) await SLEEP(wait);
  LASTCALL = Date.now();
  if (!env.APISPORTS_KEY) throw new Error("APISPORTS_KEY saknas som secret i Cloudflare-workern dekarson-api.");
  const r = await fetch("https://" + host + path, { headers: { "x-apisports-key": env.APISPORTS_KEY } });
  if (!r.ok) throw new Error("API-Sports svarade " + r.status);
  const j = await r.json();
  const er = j.errors && (Array.isArray(j.errors) ? j.errors[0] : Object.values(j.errors)[0]);
  if (er) {
    if (retry > 0 && /too many requests|rate limit/i.test(String(er))) { await SLEEP(20000); return apis(env, host, path, retry - 1); }
    throw new Error("API-Sports: " + String(er).slice(0, 140));
  }
  return j.response || [];
}
async function sportData(env, k) {
  const cfg = SPORT[k];
  if (!cfg) throw new Error("Okänd serie");
  const ck = "sp:" + k, now = Date.now();
  const hit = await env.KV.get(ck, "json");
  if (hit && now - hit.at < 3600e3) return { ...hit, cached: true };
  if (hit && now - (hit.tried || 0) < 120e3) return { ...hit, cached: true };
  const bad = await env.KV.get(ck + ":err", "json");
  if (!hit && bad && now - bad.at < 90e3) throw new Error(bad.msg + " (försöker igen om en stund)");
  try {
    const d = new Date(), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    const season = cfg.hockey ? (m >= 7 ? y : y - 1) : y;
    const lgs = (await env.KV.get("sp:lg:" + cfg.host + ":" + season, "json")) || [];
    let lg = lgs.find((x) => cfg.name.test(x.name));
    if (!lg) {
      const all = await apis(env, cfg.host, "/leagues?country=Sweden&season=" + season);
      const list = all.map((x) => ({ id: x.league ? x.league.id : x.id, name: x.league ? x.league.name : x.name }));
      await env.KV.put("sp:lg:" + cfg.host + ":" + season, JSON.stringify(list), { expirationTtl: 7 * 86400 });
      lg = list.find((x) => cfg.name.test(x.name));
    }
    if (!lg) throw new Error("Hittade inte serien hos API-Sports för säsongen " + season);
    let out;
    if (cfg.hockey) {
      const st = await apis(env, cfg.host, "/standings?league=" + lg.id + "&season=" + season);
      /* En serie kan ha flera steg/grupper (grundserie, slutspel ...): ta första gruppen i grundserien och inga dubbletter. */
      let rows = st.flat();
      const stages = [...new Set(rows.map((r) => r.stage || ""))];
      const stg = stages.find((x) => /regular|grund|season/i.test(x)) ?? stages[0];
      rows = rows.filter((r) => (r.stage || "") === stg);
      const g0 = rows[0] && rows[0].group && rows[0].group.name;
      rows = rows.filter((r) => !g0 || (r.group && r.group.name) === g0);
      const seen = new Set();
      rows = rows.filter((r) => (seen.has(r.team.id) ? false : seen.add(r.team.id)));
      const table = rows.map((r) => ({
        pos: r.position, id: r.team.id, team: r.team.name, p: r.games.played,
        w: (r.games.win && r.games.win.total) || 0, otw: (r.games.win_overtime && r.games.win_overtime.total) || 0,
        otl: (r.games.lose_overtime && r.games.lose_overtime.total) || 0, l: (r.games.lose && r.games.lose.total) || 0,
        gf: r.goals && r.goals.for, ga: r.goals && r.goals.against, pts: r.points,
      })).sort((a, b) => a.pos - b.pos);
      const modo = table.find((t) => cfg.team.test(t.team));
      let games = [];
      if (modo) {
        games = (await apis(env, cfg.host, "/games?league=" + lg.id + "&season=" + season + "&team=" + modo.id)).map((g) => ({
          id: g.id, ts: g.timestamp * 1000, home: g.teams.home.name, away: g.teams.away.name,
          hs: g.scores.home, as: g.scores.away, st: g.status && g.status.short,
        }));
      }
      out = { league: lg.name, season, table, games, team: modo ? modo.team : "MODO Hockey" };
    } else {
      const st = await apis(env, cfg.host, "/standings?league=" + lg.id + "&season=" + season);
      const grp = st[0] && st[0].league && st[0].league.standings && st[0].league.standings[0] || [];
      const table = grp.map((r) => ({
        pos: r.rank, id: r.team.id, team: r.team.name, p: r.all.played, w: r.all.win, d: r.all.draw, l: r.all.lose,
        gf: r.all.goals.for, ga: r.all.goals.against, pts: r.points, form: r.form || "",
      }));
      const games = (await apis(env, cfg.host, "/fixtures?league=" + lg.id + "&season=" + season)).map((g) => ({
        id: g.fixture.id, ts: g.fixture.timestamp * 1000, home: g.teams.home.name, away: g.teams.away.name,
        hs: g.goals.home, as: g.goals.away, st: g.fixture.status && g.fixture.status.short,
      })).sort((a, b) => a.ts - b.ts);
      out = { league: lg.name, season, table, games };
    }
    out.at = now;
    await env.KV.put(ck, JSON.stringify(out));
    return { ...out, cached: false };
  } catch (e) {
    if (hit) { await env.KV.put(ck, JSON.stringify({ ...hit, tried: now })); return { ...hit, cached: true, stale: true, error: e.message }; }
    await env.KV.put(ck + ":err", JSON.stringify({ at: Date.now(), msg: e.message }), { expirationTtl: 120 });
    throw e;
  }
}
