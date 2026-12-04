// src/routes/public.shopConfig.routes.js
// ✅ COPY-PASTE FINAL COMPLETO
// Se monta en /api/v1/public/shop/...

const router = require("express").Router();
const ctrl = require("../controllers/public.shopConfig.controller");

function mustFn(fn, name) {
  if (typeof fn !== "function") {
    console.error(`❌ public.shopConfig: handler inválido "${name}" ->`, typeof fn);
    throw new Error(`INVALID_HANDLER_${name}`);
  }
}

mustFn(ctrl.getPaymentsConfig, "getPaymentsConfig");
mustFn(ctrl.getHero, "getHero");

router.get("/shop/payment-config", ctrl.getPaymentsConfig);
// Banner principal de la home (slides activos y vigentes)
router.get("/shop/hero", ctrl.getHero);

module.exports = router;
