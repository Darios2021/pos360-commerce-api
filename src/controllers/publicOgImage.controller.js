// src/controllers/publicOgImage.controller.js
// Imagen para compartir un producto (WhatsApp, Facebook): JPG 1200x630 con la
// primera foto del producto centrada sobre blanco. Las fotos se guardan en
// .webp y WhatsApp no siempre muestra la vista previa con ese formato; el edge
// apunta og:image acá (2026-12-08).

const sharp = require("sharp");
const PublicService = require("../services/public.service");

const ANCHO = 1200;
const ALTO = 630;
const CACHE_MAX = 200;
const cache = new Map(); // url de la foto -> Buffer jpg

function guardar(clave, buf) {
  cache.set(clave, buf);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

async function armarJpg(urlFoto) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(urlFoto, { signal: ctl.signal });
    if (!r.ok) throw new Error(`foto ${r.status}`);
    const original = Buffer.from(await r.arrayBuffer());
    // La foto ocupa el alto con un margen; el resto queda en blanco.
    const foto = await sharp(original, { failOnError: false })
      .resize({ width: ANCHO - 120, height: ALTO - 60, fit: "inside", withoutEnlargement: false })
      .flatten({ background: "#ffffff" })
      .toBuffer();
    return await sharp({ create: { width: ANCHO, height: ALTO, channels: 3, background: "#ffffff" } })
      .composite([{ input: foto, gravity: "center" }])
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
  } finally {
    clearTimeout(t);
  }
}

async function getProductOgImage(req, res) {
  try {
    const id = parseInt(String(req.params.id || ""), 10);
    if (!id) return res.status(400).end();

    const media = await PublicService.getProductMedia({ product_id: id });
    const urlFoto = String(media?.image_url || "").trim();
    if (!/^https:\/\//i.test(urlFoto)) return res.status(404).end();

    let jpg = cache.get(urlFoto);
    if (!jpg) {
      jpg = await armarJpg(urlFoto);
      guardar(urlFoto, jpg);
    }

    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.send(jpg);
  } catch (err) {
    console.error("PUBLIC_PRODUCT_OG_IMAGE_ERROR", err?.message || err);
    return res.status(502).end();
  }
}

module.exports = { getProductOgImage };
