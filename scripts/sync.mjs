// Sincroniza el catálogo de la Vitrina Delex con la API oficial de Mercado Libre.
// Lee las publicaciones activas con stock y escribe site/products.json.
// Secretos (GitHub Actions): ML_CLIENT_ID, ML_CLIENT_SECRET (TOKEN_KEY opcional).
// Primera vez: ejecutar el workflow a mano con el código de autorización (input "code").
import fs from "node:fs";
import crypto from "node:crypto";

const API = process.env.ML_API || "https://api.mercadolibre.com";
const REDIRECT_URI = process.env.ML_REDIRECT_URI || "https://www.delex.cl/";
const { ML_CLIENT_ID, ML_CLIENT_SECRET, TOKEN_KEY, ML_AUTH_CODE } = process.env;
const TOKEN_FILE = "data/token.enc";
const CACHE_FILE = "data/cache.json";
const OUT_FILE = "site/products.json";
const DESC_MAX_AGE_DAYS = 7;

for (const [k, v] of Object.entries({ ML_CLIENT_ID, ML_CLIENT_SECRET })) {
  if (!v) { console.error(`Falta el secreto ${k}`); process.exit(1); }
}

// ---------- token cifrado en el repositorio ----------
const key = crypto.createHash("sha256").update(TOKEN_KEY || `vitrina:${ML_CLIENT_SECRET}`).digest();
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}
function open(b64) {
  const buf = Buffer.from(b64, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8"));
}

async function oauth(params) {
  const r = await fetch(`${API}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ client_id: ML_CLIENT_ID, client_secret: ML_CLIENT_SECRET, ...params }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`OAuth ${r.status}: ${j.message || j.error || "error"}`);
  return { access: j.access_token, refresh: j.refresh_token, user: j.user_id, exp: Date.now() + (j.expires_in - 600) * 1000 };
}

async function getToken() {
  let tok = null;
  if (ML_AUTH_CODE) {
    tok = await oauth({ grant_type: "authorization_code", code: ML_AUTH_CODE.trim(), redirect_uri: REDIRECT_URI });
    console.log("Autorización inicial completada.");
  } else {
    if (!fs.existsSync(TOKEN_FILE)) throw new Error("No hay token guardado: ejecuta el workflow con el código de autorización.");
    tok = open(fs.readFileSync(TOKEN_FILE, "utf8").trim());
    if (Date.now() < tok.exp) return tok;
    tok = await oauth({ grant_type: "refresh_token", refresh_token: tok.refresh });
    console.log("Token renovado.");
  }
  fs.writeFileSync(TOKEN_FILE, seal(tok) + "\n");
  return tok;
}

// ---------- API ----------
let TOKEN;
async function api(path, tries = 3) {
  for (let i = 0; ; i++) {
    const r = await fetch(API + path, { headers: { authorization: `Bearer ${TOKEN.access}`, accept: "application/json" } });
    if (r.ok) return r.json();
    if (r.status === 404) return null;
    if (i + 1 >= tries || ![429, 500, 502, 503, 504].includes(r.status)) {
      throw new Error(`GET ${path.split("?")[0]} → ${r.status}`);
    }
    await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
  }
}
async function pool(list, n, fn) {
  const q = [...list];
  await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); }));
}

// ---------- categorías → grupos de la vitrina ----------
const GROUPS = [
  ["ropa", "Ropa y calzado", ["Vestuario y Calzado", "Ropa Interior", "Lencería"]],
  ["belleza", "Belleza", ["Belleza y Cuidado Personal", "Salud y Equipamiento Médico"]],
  ["juguetes", "Juguetes y colección", ["Juegos y Juguetes", "Antigüedades y Colecciones", "Consolas y Videojuegos", "Souvenirs, Cotillón y Fiestas"]],
  ["joyas", "Relojes y joyas", ["Relojes y Joyas"]],
  ["bebes", "Bebés", ["Bebés"]],
  ["tecno", "Tecnología", ["Celulares y Telefonía", "Electrónica, Audio y Video", "Computación", "Cámaras y Accesorios"]],
  ["hogar", "Hogar y deporte", ["Hogar y Muebles", "Deportes y Fitness", "Camping, Caza y Pesca", "Mascotas", "Construcción", "Agro", "Alimentos y Bebidas", "Herramientas"]],
  ["libros", "Libros, música y cine", ["Libros, Revistas y Comics", "Música y Películas", "Arte, Librería y Cordonería", "Instrumentos Musicales"]],
  ["autos", "Autos", ["Accesorios para Vehículos", "Repuestos Autos y Camionetas"]],
];
const KW = [
  ["ropa", /polera|poler[oó]n|conjunto|pantal|short|vestido|zapatill|chaqueta|calz|bolso|cartera|ri[ñn]onera|mochila|jockey|gorro|calcet|pijama|buzo|sandalia|bikini|traje/i],
  ["belleza", /crema|perfume|labial|maquillaje|jab[oó]n|loci[oó]n|shampoo|body|splash/i],
  ["juguetes", /funko|figura|lego|peluche|juguete|mu[ñn]ec/i],
  ["bebes", /beb[eé]|mamadera|chupete/i],
  ["hogar", /botella|termo|taza|vaso|stanley/i],
  ["joyas", /reloj|aros|collar|pulsera|anillo/i],
];
function groupOf(path, title) {
  for (const c of path.slice(0, 2)) {
    for (const [k, , names] of GROUPS) if (names.some((n) => c.startsWith(n) || c.includes(n))) return k;
  }
  for (const [k, rx] of KW) if (rx.test(title)) return k;
  return "otros";
}

const SKIP_ATTR = /GTIN|SKU|EAN|UPC|ITEM_CONDITION|PACKAGE|SHIPMENT|IS_|_ID$|SELLER|WARRANTY|LINE$|MPN|PRODUCT_DATA_SOURCE/;

// ---------- principal ----------
async function main() {
  TOKEN = await getToken();
  const userId = TOKEN.user || (await api("/users/me")).id;
  const cache = fs.existsSync(CACHE_FILE) ? JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) : {};
  cache.cats ||= {}; cache.desc ||= {};

  // 1) ids de publicaciones activas (scan permite más de 1000)
  const ids = [];
  let scroll = null;
  for (let guard = 0; guard < 200; guard++) {
    const qs = `status=active&search_type=scan&limit=100${scroll ? `&scroll_id=${encodeURIComponent(scroll)}` : ""}`;
    const r = await api(`/users/${userId}/items/search?${qs}`);
    const got = (r && r.results) || [];
    if (!got.length) break;
    ids.push(...got);
    scroll = r.scroll_id;
    if (!scroll) break;
  }
  console.log(`Publicaciones activas: ${ids.length}`);

  // 2) detalle en grupos de 20
  const ATTRS = "id,title,price,original_price,available_quantity,pictures,permalink,category_id,shipping,status,attributes,last_updated,seller_custom_field";
  const items = [];
  const chunks = [];
  for (let i = 0; i < ids.length; i += 20) chunks.push(ids.slice(i, i + 20));
  await pool(chunks, 4, async (ch) => {
    const r = await api(`/items?ids=${ch.join(",")}&attributes=${ATTRS}`);
    for (const x of r || []) if (x.code === 200 && x.body) items.push(x.body);
  });
  const live = items.filter((it) => it.status === "active" && it.available_quantity > 0 && it.price > 0);

  // 3) categorías (con caché)
  const catIds = [...new Set(live.map((it) => it.category_id).filter((c) => c && !cache.cats[c]))];
  await pool(catIds, 4, async (c) => {
    const r = await api(`/categories/${c}`);
    cache.cats[c] = r ? (r.path_from_root || []).map((p) => p.name) : [];
  });

  // 4) descripciones (con caché de 7 días)
  const now = Date.now();
  const needDesc = live.filter((it) => {
    const d = cache.desc[it.id];
    return !d || now - d.at > DESC_MAX_AGE_DAYS * 864e5;
  });
  await pool(needDesc, 4, async (it) => {
    let text = "";
    try { const r = await api(`/items/${it.id}/description`); text = (r && r.plain_text) || ""; } catch { /* sin descripción */ }
    cache.desc[it.id] = { t: text.replace(/\s+/g, " ").trim().slice(0, 700), at: now };
  });
  for (const k of Object.keys(cache.desc)) if (!live.some((it) => it.id === k)) delete cache.desc[k];

  // 5) armar el archivo de la vitrina
  const used = new Map();
  const out = live.map((it) => {
    const digits = it.id.replace(/\D/g, "");
    const path = cache.cats[it.category_id] || [];
    const feat = (it.attributes || [])
      .filter((a) => a.value_name && !SKIP_ATTR.test(a.id))
      .slice(0, 6).map((a) => `${a.name}: ${a.value_name}`);
    return {
      id: it.id, c: digits.slice(-5), t: it.title, p: Math.round(it.price),
      o: it.original_price && it.original_price > it.price ? Math.round(it.original_price) : null,
      g: groupOf(path, it.title), s: path[path.length - 1] || "",
      d: (cache.desc[it.id] || {}).t || "", f: feat,
      i: (it.pictures || []).map((p) => p.id).filter(Boolean).slice(0, 6),
      q: it.available_quantity, e: it.shipping && it.shipping.free_shipping ? 1 : 0,
      u: it.permalink || `https://articulo.mercadolibre.cl/MLC-${digits}`,
      k: ((it.attributes || []).find((a) => a.id === "SELLER_SKU") || {}).value_name || it.seller_custom_field || "",
    };
  });
  for (const p of out) used.set(p.c, (used.get(p.c) || 0) + 1);
  for (const p of out) if (used.get(p.c) > 1) p.c = p.id.replace(/\D/g, "").slice(-6);

  const prev = fs.existsSync(OUT_FILE) ? JSON.parse(fs.readFileSync(OUT_FILE, "utf8")) : { items: [] };
  const same = JSON.stringify(prev.items) === JSON.stringify(out);
  const data = {
    updated: same && prev.updated ? prev.updated : new Date().toISOString(),
    groups: [...GROUPS.map(([k, n]) => [k, n]), ["otros", "Otros"]],
    items: out,
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(data));
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
  console.log(`Vitrina: ${out.length} productos con stock${same ? " (sin cambios)" : " (actualizada)"}.`);
}

main().catch((e) => { console.error("Error:", e.message); process.exit(1); });
