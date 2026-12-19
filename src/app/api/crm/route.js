/* Eitan Pucón · lectura rápida del panel (p454).
   Es SOLO una copia para leer rápido: guarda en la base (Neon) la última respuesta de cada consulta de lectura
   y la devuelve al instante mientras pide la nueva a la planilla (Apps Script) de fondo.
   Nunca escribe en la planilla: los cambios siguen yendo directo a Apps Script, como siempre.
   Si algo falla acá, el panel vuelve solo a leer directo de la planilla.
   p465: después de un cambio las copias NO se tiran: se muestran al instante (marcadas como viejas) y se renuevan de fondo;
   además se van renovando solas las pantallas que esa sesión usó en los últimos minutos, para que pasar de una agencia a otra sea inmediato. */
import crypto from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GAS = "https://script.google.com/macros/s/AKfycbyhOygdosTCG_wkGsjuXeep7zT9XR4-B5TqfDG6n8coXWBx_tPnEfPrI6rt6VGYsZU-/exec";
/* consultas que solo leen (todo lo demás no pasa por acá) */
const READ = { data: 1, sheet: 1, volc: 1, triplist: 1, vhist: 1, stats: 1, ppl: 1, acc: 1 };
const MAXAGE = 6 * 3600e3; /* una copia más vieja que esto no se muestra */
const REVAL = 2500; /* si la copia tiene más que esto, se pide la nueva de fondo */
const WARM_WIN = 15 * 60e3; /* se mantienen al día las pantallas usadas en este tiempo */
const WARM_AGE = 90e3; /* ...cuando su copia tiene más que esto (o es de antes de un cambio) */
const WARM_N = 5; /* cuántas a la vez, para no cargar la planilla */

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
  await sql("alter table crm_cache add column if not exists q text");
  await sql("alter table crm_cache add column if not exists tk text");
  await sql("alter table crm_cache add column if not exists la bigint not null default 0");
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
const tkOf = (t) => crypto.createHash("sha256").update(String(t || "")).digest("hex").slice(0, 32);
/* renueva de fondo las otras pantallas que esta sesión usó hace poco */
async function warm(tk, except, g, n) {
  const now = Date.now();
  const rows = await sql("select k, q from crm_cache where tk = $1 and k <> $2 and q is not null and la > $3 and rv < $4 and (gen <> $5 or at < $6) order by la desc limit " + (n || WARM_N), [tk, except || "", now - WARM_WIN, now - 9000, g, now - WARM_AGE]);
  await Promise.all(rows.map(async (r) => {
    try {
      const o = JSON.parse(r.q);
      await sql("update crm_cache set rv = $2 where k = $1", [r.k, Date.now()]);
      await refresh(o, r.k, g, true);
    } catch (e) {}
  }));
}
async function refresh(o, k, g, bg) {
  const r = await fetch(GAS, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(o), redirect: "follow", cache: "no-store" });
  const body = await r.text();
  let ok = false;
  try { ok = JSON.parse(body).ok === true; } catch (e) {}
  /* bg = renovación de fondo: no cuenta como "la usó recién" */
  if (ok) await sql("insert into crm_cache (k, body, gen, at, rv, q, tk, la) values ($1, $2, $3, $4, 0, $5, $6, $7) on conflict (k) do update set body = excluded.body, gen = excluded.gen, at = excluded.at, rv = 0, q = excluded.q, tk = excluded.tk" + (bg ? "" : ", la = excluded.la"), [k, body, g, Date.now(), JSON.stringify(o), tkOf(o.token), bg ? 0 : Date.now()]);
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
      const m2 = await sql("update crm_meta set gen = gen + 1 where id = 1 returning gen");
      later(sql("delete from crm_cache where at < $1", [Date.now() - 2 * 864e5]));
      /* las pantallas que venía usando quien guardó se renuevan ya, de fondo */
      if (o.token && m2[0]) later(warm(tkOf(o.token), "", +m2[0].gen, 8));
      return J({ ok: true });
    }
    if (!READ[a] || !o.token) return J({ ok: false, error: "direct" }, 400);
    const fresh = !!o.fresh;
    delete o.fresh;
    const k = keyOf(o), now = Date.now();
    const rows = await sql("select m.gen as mg, c.body, c.gen, c.at, c.rv from crm_meta m left join crm_cache c on c.k = $1 where m.id = 1", [k]);
    const c = rows[0] || {}, g = +c.mg || 1;
    if (!fresh && c.body && now - +c.at < MAXAGE) {
      const age = now - +c.at, old = +c.gen !== g; /* old = copia de antes del último cambio: se muestra igual y se avisa que es vieja */
      const tk = tkOf(o.token);
      later((async () => {
        await sql("update crm_cache set la = $2" + ((old || age > REVAL) && now - +c.rv > 9000 ? ", rv = $2" : "") + " where k = $1", [k, now]);
        if ((old || age > REVAL) && now - +c.rv > 9000) await refresh(o, k, g, true);
        await warm(tk, k, g);
      })());
      return new Response(c.body, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Ep-Cache": "hit", "X-Ep-Age": String(Math.max(old ? 30 : 0, Math.round(age / 1000))), "X-Ep-Old": old ? "1" : "0" } });
    }
    const body = await refresh(o, k, g);
    later(warm(tkOf(o.token), k, g));
    return new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Ep-Cache": "miss" } });
  } catch (e) {
    return J({ ok: false, error: "proxy" }, 502);
  }
}
