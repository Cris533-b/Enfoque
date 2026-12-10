// Netlify Function programada (ver netlify.toml): cada 5 minutos en la tarde
// revisa la agenda de Enfoque en Firebase y manda los avisos push:
//   - 5 minutos antes del primer bloque
//   - 5 minutos antes del segundo bloque (y te recuerda marcar el primero)
//   - al cierre del día, si te falta marcar algún bloque
// Cada aviso se manda una sola vez por día.
//
// Variables de entorno en Netlify:
//   FIREBASE_DB_URL     URL de tu Realtime Database de Enfoque
//   FIREBASE_SECRET     secreto de la base de datos
//   VAPID_PRIVATE_KEY   clave privada para firmar los avisos (secreta)

const webpush = require("web-push");

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "BCKqY56sOq6npOcLig9WgRv9q4AKrrkJ1V42QKDSzZRcSBMAh92stImRsXP14PSYDEotPvq839klwozm3Eez67w";
const ZONA = "America/Mexico_City";
const DIAS_EN = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

const respuesta = (statusCode, obj) => ({ statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) });

function base() { return String(process.env.FIREBASE_DB_URL || "").replace(/\/+$/, ""); }
async function fb(path, method, body, extra) {
  const res = await fetch(base() + "/" + path + ".json?auth=" + encodeURIComponent(process.env.FIREBASE_SECRET) + (extra || ""), {
    method: method || "GET",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error("Firebase respondió " + res.status);
  return res.json();
}

// ---------- Fecha y hora de México ----------
function tiempoLocal(d) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" });
  const o = {};
  for (const x of f.formatToParts(d)) o[x.type] = x.value;
  return { fecha: o.year + "-" + o.month + "-" + o.day, min: Number(o.hour) * 60 + Number(o.minute), dia: DIAS_EN[o.weekday] };
}
const pad = (n) => String(n).padStart(2, "0");
function sumarDias(fecha, n) {
  const [y, m, d] = fecha.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate());
}
function diasEntre(desde, hasta) {
  const a = desde.split("-").map(Number), b = hasta.split("-").map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 864e5);
}
function hora(min) { let h = Math.floor(min / 60) % 24; const m = min % 60, ap = h >= 12 ? "pm" : "am"; h = h % 12 || 12; return h + ":" + pad(m) + " " + ap; }
const lista = (x) => (Array.isArray(x) ? x : x && typeof x === "object" ? Object.values(x) : []);

// ---------- El mismo reparto de bloques que usa la app ----------
function ordenEf(proyectos, ref) {
  return proyectos.map((p, i) => {
    let pos = i;
    if (p.limite) { const d = diasEntre(ref, p.limite); if (d >= 0 && d <= 7) pos = -1 + i / 100; else if (d >= 0 && d <= 21) pos = i - 2.5; }
    return { id: p.id, pos, i };
  }).sort((a, b) => a.pos - b.pos || a.i - b.i).map((x) => x.id);
}
function generarPlan(ids, dias, porDia) {
  dias = dias || 5; porDia = porDia || 2;
  const n = ids.length, tot = dias * porDia, out = [];
  if (!n) { for (let d = 0; d < dias; d++) out.push([]); return out; }
  const cnt = ids.map((_, i) => (i < tot ? 1 : 0)), tope = n >= porDia ? dias : tot, w = ids.map((_, i) => n - i);
  let resto = tot - Math.min(n, tot);
  while (resto > 0) { let mejor = -1, q = -1; for (let i = 0; i < n; i++) { if (!cnt[i] || cnt[i] >= tope) continue; const v = w[i] / (cnt[i] + 1); if (v > q + 1e-9) { q = v; mejor = i; } } if (mejor < 0) break; cnt[mejor]++; resto--; }
  const suma = cnt.reduce((a, b) => a + b, 0), cur = ids.map(() => 0), quedan = cnt.slice();
  for (let d = 0; d < dias; d++) {
    const dia = [];
    for (let b = 0; b < porDia; b++) {
      for (let i = 0; i < n; i++) cur[i] += cnt[i];
      let el = -1;
      for (const evitar of [true, false]) { for (let i = 0; i < n; i++) { if (quedan[i] <= 0) continue; if (evitar && dia.includes(ids[i])) continue; if (el < 0 || cur[i] > cur[el]) el = i; } if (el >= 0) break; }
      if (el < 0) break;
      cur[el] -= suma; quedan[el]--; dia.push(ids[el]);
    }
    dia.sort((a, b) => ids.indexOf(a) - ids.indexOf(b)); out.push(dia);
  }
  return out;
}
function planVigente(E, lunes) {
  const proyectos = lista(E.proyectos), ids = ordenEf(proyectos, lunes);
  const plan = E.plan && lista(E.plan.dias).map(lista);
  const nb = bloquesPorDia(E);
  if (E.plan && (E.plan.firma === ids.join(",") + "|" + nb || (nb === 2 && E.plan.firma === ids.join(","))) && plan && plan.length === 5) return plan;
  return generarPlan(ids, 5, nb);
}

// ---------- Qué avisos tocan hoy ----------
function ajustes(E) {
  const a = Object.assign({ inicio: 1080, b1: 90, descanso: 15, b2: 75, nb: 2 }, E.ajustes || {});
  for (const k of ["inicio", "b1", "descanso", "b2", "nb"]) a[k] = Number(a[k]);
  return a;
}
function bloquesPorDia(E) { const n = Math.round(ajustes(E).nb); return Number.isFinite(n) ? Math.min(4, Math.max(2, n)) : 2; }
// Mismo horario que la app: el primer bloque dura b1, los demás b2, con el descanso entre ellos.
function tramo(a, b) { let s = a.inicio; if (b > 0) s += a.b1 + a.descanso + (b - 1) * (a.b2 + a.descanso); return [s, s + (b ? a.b2 : a.b1)]; }
function eventos(E, S, ahora, lunes) {
  const a = ajustes(E), nb = bloquesPorDia(E);
  const proyectos = lista(E.proyectos).filter((p) => p && p.id);
  const pj = (id) => proyectos.find((p) => p.id === id);
  let hoy;
  if (S && lista(S.bloques).length) {
    hoy = lista(S.bloques).filter((y) => y && y.dia === ahora.dia && Number.isInteger(y.b)).map((y) => {
      const t = y.x && Number.isFinite(y.ini) ? [y.ini, y.ini + (Number(y.dur) || a.b2)] : tramo(a, y.b);
      return { k: String(y.id || ahora.dia + "-" + y.b), p: y.p || "", e: y.e || "pend", ini: t[0], fin: t[1] };
    });
  } else {
    const dias = planVigente(E, lunes);
    hoy = [];
    for (let b = 0; b < nb; b++) { const t = tramo(a, b); hoy.push({ k: ahora.dia + "-" + b, p: (dias[ahora.dia] && dias[ahora.dia][b]) || "", e: "pend", ini: t[0], fin: t[1] }); }
  }
  hoy.sort((x, y) => x.ini - y.ini);
  const paso = (p) => { const s = lista(p.pasos).find((x) => x && x.t && !x.f); return s ? String(s.t).replace(/[.\s]+$/, "") : ""; };
  const vivo = (x) => x.p && x.e === "pend" && pj(x.p);
  const out = [];
  let previo = null;
  for (const x of hoy) {
    if (vivo(x)) {
      const p = pj(x.p);
      out.push({ k: "b" + x.k, t: x.ini - 5, title: "En 5 min: " + p.nombre, body: hora(x.ini) + (paso(p) ? " · " + paso(p) : "") + (previo && vivo(previo) ? ". Y marca cómo te fue con " + pj(previo.p).nombre + "." : "") });
    }
    if (x.p) previo = x;
  }
  const sin = hoy.filter(vivo).length, fin = hoy.length ? Math.max(...hoy.map((x) => x.fin)) : 0;
  if (sin && fin < 1440) out.push({ k: "cierre", t: fin, title: "Cierre del día", body: (sin === 1 ? "Te falta marcar 1 bloque." : "Te faltan de marcar " + sin + " bloques.") + " Toca para marcar cómo te fue." });
  return out;
}

async function revisarUsuario(uid, ahora) {
  const raiz = "enfoque/" + uid;
  const [E, subs, registro] = await Promise.all([fb(raiz + "/estado"), fb(raiz + "/push"), fb(raiz + "/avisos")]);
  if (!E || !subs || !Object.keys(subs).length) return 0;
  const lunes = sumarDias(ahora.fecha, -ahora.dia);
  const S = await fb(raiz + "/semanas/" + lunes);
  const hechos = registro && registro.fecha === ahora.fecha && registro.enviados ? registro.enviados : {};
  const tocan = eventos(E, S, ahora, lunes).filter((e) => ahora.min >= e.t && ahora.min < e.t + 10 && !hechos[e.k]);
  if (!tocan.length) return 0;
  for (const e of tocan) hechos[e.k] = Date.now();
  await fb(raiz + "/avisos", "PUT", { fecha: ahora.fecha, enviados: hechos });
  let n = 0;
  for (const e of tocan) {
    for (const [id, s] of Object.entries(subs)) {
      if (!s || !s.endpoint || !s.keys) continue;
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify({ title: e.title, body: e.body, tag: "enfoque-" + e.k, url: "/" }), { TTL: 900 });
        n++;
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) await fb(raiz + "/push/" + id, "DELETE").catch(() => {});
      }
    }
  }
  return n;
}

exports.handler = async () => {
  if (!process.env.FIREBASE_DB_URL || !process.env.FIREBASE_SECRET || !process.env.VAPID_PRIVATE_KEY) {
    return respuesta(500, { error: "Faltan FIREBASE_DB_URL, FIREBASE_SECRET o VAPID_PRIVATE_KEY en las variables de entorno de Netlify." });
  }
  const ahora = tiempoLocal(new Date());
  if (ahora.dia > 4) return respuesta(200, { ok: true, nota: "fin de semana" });
  webpush.setVapidDetails(process.env.URL || "https://enfoque.netlify.app", VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  try {
    const usuarios = (await fb("enfoque", "GET", undefined, "&shallow=true")) || {};
    let enviados = 0;
    for (const uid of Object.keys(usuarios)) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) continue;
      try { enviados += await revisarUsuario(uid, ahora); } catch (e) { console.error("usuario", uid, e.message); }
    }
    return respuesta(200, { ok: true, enviados });
  } catch (e) {
    return respuesta(500, { error: e.message });
  }
};

// Para las pruebas
exports._eventos = eventos;
exports._tiempoLocal = tiempoLocal;
