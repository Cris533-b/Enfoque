// Netlify Function: manda un aviso de prueba al dispositivo que lo pide
// (botón "Probar aviso" en Prioridades). Solo funciona con dispositivos que
// ya activaron los avisos y una vez por minuto.
const webpush = require("web-push");

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "BCKqY56sOq6npOcLig9WgRv9q4AKrrkJ1V42QKDSzZRcSBMAh92stImRsXP14PSYDEotPvq839klwozm3Eez67w";
// La app vive en GitHub Pages; solo esas direcciones pueden pedir la prueba.
const ORIGENES = ["https://cris533-b.github.io", "https://enfoqueorganization.netlify.app"];
let origen = ORIGENES[0];
const cors = () => ({ "Access-Control-Allow-Origin": origen, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" });
const respuesta = (statusCode, obj) => ({ statusCode, headers: Object.assign({ "Content-Type": "application/json" }, cors()), body: JSON.stringify(obj) });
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

exports.handler = async (event) => {
  const o = (event.headers && (event.headers.origin || event.headers.Origin)) || "";
  origen = ORIGENES.includes(o) ? o : ORIGENES[0];
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: cors(), body: "" };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers: cors(), body: "Method Not Allowed" };
  if (!process.env.FIREBASE_DB_URL || !process.env.FIREBASE_SECRET || !process.env.VAPID_PRIVATE_KEY) {
    return respuesta(500, { error: "Faltan variables en Netlify (FIREBASE_DB_URL, FIREBASE_SECRET o VAPID_PRIVATE_KEY)." });
  }
  let endpoint = "";
  try { endpoint = JSON.parse(event.body || "{}").endpoint || ""; } catch (e) {}
  if (typeof endpoint !== "string" || !/^https:\/\//.test(endpoint) || endpoint.length > 1000) return respuesta(400, { error: "Falta el dispositivo." });
  webpush.setVapidDetails(process.env.URL || "https://enfoque.netlify.app", VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  try {
    const usuarios = (await fb("enfoque", "GET", undefined, "&shallow=true")) || {};
    for (const uid of Object.keys(usuarios)) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) continue;
      const subs = (await fb("enfoque/" + uid + "/push")) || {};
      for (const [id, s] of Object.entries(subs)) {
        if (!s || s.endpoint !== endpoint) continue;
        if (Date.now() - (Number(s.prueba) || 0) < 60000) return respuesta(429, { error: "Espera un minuto para otra prueba." });
        await fb("enfoque/" + uid + "/push/" + id + "/prueba", "PUT", Date.now());
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify({ title: "Enfoque", body: "Así te van a llegar tus avisos.", tag: "enfoque-prueba", url: "/" }), { TTL: 300 });
          return respuesta(200, { ok: true });
        } catch (err) {
          if (err && (err.statusCode === 404 || err.statusCode === 410)) {
            await fb("enfoque/" + uid + "/push/" + id, "DELETE").catch(() => {});
            return respuesta(410, { error: "Este dispositivo ya no está suscrito. Vuelve a activar los avisos." });
          }
          return respuesta(502, { error: "El servicio de avisos no respondió. Intenta en un rato." });
        }
      }
    }
    return respuesta(404, { error: "Este dispositivo no está registrado. Activa los avisos otra vez." });
  } catch (e) {
    return respuesta(500, { error: "No pude leer Firebase: revisa FIREBASE_DB_URL y FIREBASE_SECRET." });
  }
};
