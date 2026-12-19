/* Eitan Pucón · lectura rápida del panel (p454).
   Es SOLO una copia para leer rápido: guarda en la base (Neon) la última respuesta de cada consulta de lectura
   y la devuelve al instante mientras pide la nueva a la planilla (Apps Script) de fondo.
   Nunca escribe en la planilla: los cambios siguen yendo directo a Apps Script, como siempre.
   Si algo falla acá, el panel vuelve solo a leer directo de la planilla. */
import crypto from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GAS = "https://script.google.com/macros/s/AKfycbyhOygdosTCG_wkGsjuXeep7zT9XR4-B5TqfDG6n8coXWBx_tPnEfPrI6rt6VGYsZU-/exec";
/* consultas que solo leen (todo lo demás no pasa por acá) */
const READ = { data: 1, sheet: 1, volc: 1, triplist: 1, vhist: 1, stats: 1, ppl: 1, acc: 1 };
const MAXAGE = 6 * 3600e3; /* una copia más vieja que esto no se muestra */
const REVAL = 2500; /* si la copia tiene más que esto, se pide la nueva de fondo */

let EP = ""; /* forma de la dirección HTTP de Neon que funcionó */
let READY = false;

function cs() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL_UNPOOLED || "";
}
async function sqlAt(url, c, query, params) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Neon-Connection-String": c, "Content-Type": "application/json" },
    body: JSON.stringify({ query, params: params || [] }),
    cache: "no-store",
  });
  if (!r.ok) throw new Error("db " + r.status);
  const j = await r.json();
  return j.rows || [];
}
async function sql(query, params) {
  const c = cs();
  if (!c) throw new Error("nodb");
  const host = new URL(c.replace(/^postgres(ql)?:/, "https:")).hostname;
  const a = "https://" + host.replace(/^[^.]+\./, "api.") + "/sql";
  const b = "https://" + host + "/sql";
  if (EP === "host") return sqlAt(b, c, query, params);
  if (EP === "api") return sqlAt(a, c, query, params);
  try {
    const rows = await sqlAt(a, c, query, params);
    EP = "api";
    return rows;
  } catch (e) {
    const rows = await sqlAt(b, c, query, params);
    EP = "host";
    return rows;
  }
}
async function init() {
  if (READY) return;
  await sql("create table if not exists crm_cache (k text primary key, body text not null, gen bigint not null, at bigint not null, rv bigint not null default 0)");
  await sql("create table if not exists crm_meta (id int primary key, gen bigint not null)");
  await sql("insert into crm_meta (id, gen) values (1, 1) on conflict (id) do nothing");
  READY = true;
}
function later(p) {
  try {
    const ctx = globalThis[Symbol.for("@vercel/request-context")];
    const c = ctx && ctx.get && ctx.get();
    if (c && c.waitUntil) return c.waitUntil(p);
  } catch (e) {}
  p.catch(() => {});
}
function J(o, status) {
  return new Response(JSON.stringify(o), { status: status || 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
function keyOf(o) {
  const s = {};
  Object.keys(o).sort().forEach((k) => { s[k] = o[k]; });
  return crypto.createHash("sha256").update(JSON.stringify(s)).digest("hex");
}
async function refresh(o, k, g) {
  const r = await fetch(GAS, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(o), redirect: "follow", cache: "no-store" });
  const body = await r.text();
  let ok = false;
  try { ok = JSON.parse(body).ok === true; } catch (e) {}
  if (ok) await sql("insert into crm_cache (k, body, gen, at, rv) values ($1, $2, $3, $4, 0) on conflict (k) do update set body = excluded.body, gen = excluded.gen, at = excluded.at, rv = 0", [k, body, g, Date.now()]);
  else await sql("delete from crm_cache where k = $1", [k]).catch(() => {});
  return body;
}

export async function POST(req) {
  let o;
  try { o = JSON.parse(await req.text()); } catch (e) { return J({ ok: false, error: "bad" }, 400); }
  const a = String((o && o.action) || "");
  try {
    await init();
    if (a === "_ping") {
      const m = await sql("select gen from crm_meta where id = 1");
      const n = await sql("select count(*)::int as n from crm_cache");
      return J({ ok: true, gen: +m[0].gen, rows: n[0].n, ep: EP });
    }
    if (a === "_bump") {
      /* alguien guardó un cambio: las copias anteriores dejan de valer */
      await sql("update crm_meta set gen = gen + 1 where id = 1");
      later(sql("delete from crm_cache where at < $1", [Date.now() - 2 * 864e5]));
      return J({ ok: true });
    }
    if (!READ[a] || !o.token) return J({ ok: false, error: "direct" }, 400);
    const fresh = !!o.fresh;
    delete o.fresh;
    const k = keyOf(o), now = Date.now();
    const rows = await sql("select m.gen as mg, c.body, c.gen, c.at, c.rv from crm_meta m left join crm_cache c on c.k = $1 where m.id = 1", [k]);
    const c = rows[0] || {}, g = +c.mg || 1;
    if (!fresh && c.body && +c.gen === g && now - +c.at < MAXAGE) {
      const age = now - +c.at;
      if (age > REVAL && now - +c.rv > 9000) {
        later(sql("update crm_cache set rv = $2 where k = $1", [k, now]).then(() => refresh(o, k, g)));
      }
      return new Response(c.body, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Ep-Cache": "hit", "X-Ep-Age": String(Math.round(age / 1000)) } });
    }
    const body = await refresh(o, k, g);
    return new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Ep-Cache": "miss" } });
  } catch (e) {
    return J({ ok: false, error: "proxy" }, 502);
  }
}
