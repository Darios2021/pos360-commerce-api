// src/routes/public.papaNoel.routes.js
// Se monta en /api/v1/public/papa-noel
//
//   GET  /estado   -> { ok, disponible }   (la página decide si muestra el botón)
//   POST /sesion   -> { ok, signedUrl }    (una por conversación, con límite por IP)
//   POST /llamada  -> { ok, voz:{signedUrl}, avatar:{...}, ticket }  videollamada de /navidad, mismo límite por IP
//   POST /saludo   { ticket, nombre } -> { ok, voces:[mp3 base64] }  duendes que saludan, 3 por llamada
//
// Sin base de datos: no guarda audio, texto ni nombres.

const router = require("express").Router();
const papaNoel = require("../services/papaNoel.service");
const llamada = require("../services/papaNoelLlamada.service");

function sinCache(res) {
  res.set("Cache-Control", "no-store");
}

router.get("/estado", (req, res) => {
  sinCache(res);
  res.json({ ok: true, disponible: papaNoel.configurado() });
});

router.post("/sesion", async (req, res) => {
  sinCache(res);
  if (!papaNoel.configurado()) {
    return res.status(503).json({ ok: false, code: "NO_DISPONIBLE" });
  }

  const ip = papaNoel.ipCliente(req);
  const limite = papaNoel.revisarLimite(ip);
  if (limite) {
    res.set("Retry-After", String(limite.reintentarEnSeg));
    return res.status(429).json({ ok: false, code: "LIMITE", motivo: limite.motivo, reintentarEnSeg: limite.reintentarEnSeg });
  }

  try {
    const signedUrl = await papaNoel.pedirSignedUrl();
    papaNoel.registrar(ip);
    return res.json({ ok: true, signedUrl });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn("⚠️ [papa-noel] signed url:", e?.status || "", e?.message || e);
    return res.status(502).json({ ok: false, code: "SERVICIO_DE_VOZ" });
  }
});

router.post("/llamada", async (req, res) => {
  sinCache(res);
  if (!papaNoel.configurado() || !llamada.configurado()) {
    return res.status(503).json({ ok: false, code: "NO_DISPONIBLE" });
  }
  const ip = papaNoel.ipCliente(req);
  const limite = papaNoel.revisarLimite(ip);
  if (limite) {
    res.set("Retry-After", String(limite.reintentarEnSeg));
    return res.status(429).json({ ok: false, code: "LIMITE", motivo: limite.motivo, reintentarEnSeg: limite.reintentarEnSeg });
  }
  // Se cuenta antes de crear: dos pedidos simultáneos de la misma IP no pasan los dos.
  papaNoel.registrar(ip);
  let avatar = null;
  try {
    avatar = await llamada.crearAvatar();
    const signedUrl = await papaNoel.pedirSignedUrl();
    return res.json({ ok: true, voz: { signedUrl }, avatar, ticket: llamada.nuevoTicket() });
  } catch (e) {
    if (avatar) llamada.terminarAvatar(avatar.sesion);
    // eslint-disable-next-line no-console
    console.warn("⚠️ [papa-noel] llamada:", e?.status || "", e?.message || e);
    return res.status(502).json({ ok: false, code: "SERVICIO" });
  }
});

router.post("/saludo", async (req, res) => {
  sinCache(res);
  const nombre = llamada.limpiarNombre(req.body?.nombre);
  if (!nombre) return res.status(400).json({ ok: false });
  if (!llamada.usarTicket(req.body?.ticket)) return res.status(429).json({ ok: false, code: "SIN_TICKET" });
  try {
    return res.json({ ok: true, voces: await llamada.saludoDuendes(nombre) });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn("⚠️ [papa-noel] saludo:", e?.message || e); // sin el nombre
    return res.status(502).json({ ok: false });
  }
});

module.exports = router;
