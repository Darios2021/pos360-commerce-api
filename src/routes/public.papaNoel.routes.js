// src/routes/public.papaNoel.routes.js
// Se monta en /api/v1/public/papa-noel
//
//   GET  /estado   -> { ok, disponible }   (la página decide si muestra el botón)
//   POST /sesion   -> { ok, signedUrl }    (una por conversación, con límite por IP)
//
// Sin base de datos: no guarda audio, texto ni nombres.

const router = require("express").Router();
const papaNoel = require("../services/papaNoel.service");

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

module.exports = router;
