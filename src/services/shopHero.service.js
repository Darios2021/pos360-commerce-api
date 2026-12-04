// src/services/shopHero.service.js
//
// Banner principal de la tienda (clave `hero` en shop_settings.value_json).
//
// Forma guardada:
//   { slides: [ {
//       id, image_desktop, image_mobile, alt,
//       link: { type: "shop" | "category" | "product" | "url",
//               category_id, subcategory_id, product_id, url, label },
//       active, starts_at, ends_at, order
//   } ] }
//
// - validarHero(): para el PUT del admin. No corrige datos malos: los rechaza
//   con la lista de errores, para que un envío roto no borre el banner.
// - slidesPublicos(): para GET /public/shop/hero. Solo activos y vigentes,
//   ordenados, con los campos que la tienda necesita.

const crypto = require("crypto");

const MAX_SLIDES = 20;
const MAX_URL = 1000;
const MAX_ALT = 160;
const MAX_LABEL = 160;
const LINK_TYPES = new Set(["shop", "category", "product", "url"]);

function esObjeto(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function parseValor(v) {
  if (esObjeto(v)) return v;
  if (typeof v === "string") {
    try {
      const o = JSON.parse(v);
      return esObjeto(o) ? o : null;
    } catch {
      return null;
    }
  }
  return null;
}

function urlHttp(v) {
  const s = String(v ?? "").trim();
  if (!s) return { ok: true, url: "" };
  if (s.length > MAX_URL) return { ok: false };
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false };
    return { ok: true, url: u.toString() };
  } catch {
    return { ok: false };
  }
}

// Acepta null, "" o una fecha ISO (YYYY-MM-DD con hora opcional). Devuelve ISO UTC.
function fechaIso(v) {
  if (v === null || v === undefined || v === "") return { ok: true, iso: null };
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(v.trim())) {
    return { ok: false };
  }
  const d = new Date(v.trim());
  if (Number.isNaN(d.getTime())) return { ok: false };
  return { ok: true, iso: d.toISOString() };
}

function enteroPositivo(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) return NaN;
  return n;
}

function texto(v, max) {
  return String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function idSlide(v) {
  const s = String(v ?? "").trim();
  if (/^[A-Za-z0-9_-]{1,40}$/.test(s)) return s;
  return crypto.randomBytes(6).toString("hex");
}

function validarLink(raw, pref, errores) {
  const l = esObjeto(raw) ? raw : { type: "shop" };
  const type = String(l.type || "shop").trim().toLowerCase();
  if (!LINK_TYPES.has(type)) {
    errores.push(`${pref}: destino inválido.`);
    return null;
  }
  const out = { type, label: texto(l.label, MAX_LABEL) };

  if (type === "category") {
    const cat = enteroPositivo(l.category_id);
    const sub = enteroPositivo(l.subcategory_id);
    if (!cat || Number.isNaN(cat)) errores.push(`${pref}: falta la categoría.`);
    if (Number.isNaN(sub)) errores.push(`${pref}: subcategoría inválida.`);
    out.category_id = cat || null;
    out.subcategory_id = Number.isNaN(sub) ? null : sub;
  } else if (type === "product") {
    const p = enteroPositivo(l.product_id);
    if (!p || Number.isNaN(p)) errores.push(`${pref}: falta el producto.`);
    out.product_id = p || null;
  } else if (type === "url") {
    const u = urlHttp(l.url);
    if (!u.ok || !u.url) errores.push(`${pref}: la dirección tiene que empezar con http:// o https://.`);
    out.url = u.ok ? u.url : "";
  }
  return out;
}

/**
 * Valida el valor que manda el admin.
 * @returns {{ ok: true, value: { slides: object[] } } | { ok: false, errors: string[] }}
 */
function validarHero(raw) {
  const v = parseValor(raw);
  if (!v || !Array.isArray(v.slides)) {
    return { ok: false, errors: ["Falta la lista de slides."] };
  }
  if (v.slides.length > MAX_SLIDES) {
    return { ok: false, errors: [`Máximo ${MAX_SLIDES} slides.`] };
  }

  const errores = [];
  const ids = new Set();
  const slides = [];

  v.slides.forEach((s, i) => {
    const pref = `Slide ${i + 1}`;
    if (!esObjeto(s)) {
      errores.push(`${pref}: formato inválido.`);
      return;
    }

    const desk = urlHttp(s.image_desktop);
    const mob = urlHttp(s.image_mobile);
    if (!desk.ok) errores.push(`${pref}: la imagen de computadora no es una dirección http o https.`);
    if (!mob.ok) errores.push(`${pref}: la imagen de teléfono no es una dirección http o https.`);
    if (desk.ok && !desk.url) errores.push(`${pref}: falta la imagen de computadora.`);

    const desde = fechaIso(s.starts_at);
    const hasta = fechaIso(s.ends_at);
    if (!desde.ok) errores.push(`${pref}: fecha desde inválida.`);
    if (!hasta.ok) errores.push(`${pref}: fecha hasta inválida.`);
    if (desde.ok && hasta.ok && desde.iso && hasta.iso && hasta.iso < desde.iso) {
      errores.push(`${pref}: la fecha hasta es anterior a la fecha desde.`);
    }

    if (s.active !== undefined && typeof s.active !== "boolean") {
      errores.push(`${pref}: activo tiene que ser verdadero o falso.`);
    }

    let order = i;
    if (s.order !== undefined && s.order !== null) {
      const n = Number(s.order);
      if (!Number.isFinite(n)) errores.push(`${pref}: orden inválido.`);
      else order = n;
    }

    const link = validarLink(s.link, pref, errores);

    let id = idSlide(s.id);
    while (ids.has(id)) id = idSlide("");
    ids.add(id);

    slides.push({
      id,
      image_desktop: desk.ok ? desk.url : "",
      image_mobile: mob.ok ? mob.url : "",
      alt: texto(s.alt, MAX_ALT),
      link,
      active: s.active !== false,
      starts_at: desde.ok ? desde.iso : null,
      ends_at: hasta.ok ? hasta.iso : null,
      order,
    });
  });

  if (errores.length) return { ok: false, errors: errores };

  // Orden estable y renumerado 0..n-1.
  slides
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.order - b.s.order || a.i - b.i)
    .forEach(({ s }, i) => {
      s.order = i;
    });
  slides.sort((a, b) => a.order - b.order);

  return { ok: true, value: { slides } };
}

function vigente(s, ahora) {
  if (s.active === false) return false;
  const t = ahora.getTime();
  if (s.starts_at) {
    const d = new Date(s.starts_at).getTime();
    if (Number.isFinite(d) && d > t) return false;
  }
  if (s.ends_at) {
    const h = new Date(s.ends_at).getTime();
    if (Number.isFinite(h) && h < t) return false;
  }
  return true;
}

function linkPublico(l) {
  const type = l && LINK_TYPES.has(l.type) ? l.type : "shop";
  if (type === "category") {
    const cat = enteroPositivo(l.category_id);
    if (!cat || Number.isNaN(cat)) return { type: "shop" };
    const sub = enteroPositivo(l.subcategory_id);
    return { type, category_id: cat, subcategory_id: sub && !Number.isNaN(sub) ? sub : null };
  }
  if (type === "product") {
    const p = enteroPositivo(l.product_id);
    return p && !Number.isNaN(p) ? { type, product_id: p } : { type: "shop" };
  }
  if (type === "url") {
    const u = urlHttp(l.url);
    return u.ok && u.url ? { type, url: u.url } : { type: "shop" };
  }
  return { type: "shop" };
}

/**
 * Slides para la tienda: activos, vigentes a `ahora` y ordenados.
 * Tolera value_json como string u objeto, y datos viejos o rotos.
 */
function slidesPublicos(valueJson, ahora = new Date()) {
  const v = parseValor(valueJson);
  const lista = v && Array.isArray(v.slides) ? v.slides : [];

  return lista
    .filter((s) => esObjeto(s) && vigente(s, ahora))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (Number(a.s.order) || 0) - (Number(b.s.order) || 0) || a.i - b.i)
    .map(({ s }) => {
      const desk = urlHttp(s.image_desktop);
      const mob = urlHttp(s.image_mobile);
      return {
        id: String(s.id || ""),
        image: desk.ok ? desk.url : "",
        image_mobile: mob.ok ? mob.url : "",
        alt: texto(s.alt, MAX_ALT),
        link: linkPublico(s.link),
      };
    })
    .filter((s) => s.image);
}

/** true si alguna slide guardada usa ese nombre de archivo (para no borrarlo de la galería). */
function heroUsaArchivo(valueJson, filename) {
  const fn = String(filename || "").trim().toLowerCase();
  if (!fn) return false;
  const v = parseValor(valueJson);
  const lista = v && Array.isArray(v.slides) ? v.slides : [];
  const base = fn.replace(/\.[a-z0-9]+$/, "");
  return lista.some((s) =>
    [s?.image_desktop, s?.image_mobile].some((u) => {
      const last = String(u || "").split("?")[0].split("/").pop().toLowerCase();
      return last && last.replace(/\.[a-z0-9]+$/, "") === base;
    })
  );
}

module.exports = { validarHero, slidesPublicos, heroUsaArchivo, MAX_SLIDES };
