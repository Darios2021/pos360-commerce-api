// src/services/papaNoel.service.js
//
// Papá Noel que habla (tienda, /shop/papa-noel).
// El navegador NUNCA ve la clave de ElevenLabs: este servicio pide una signed URL
// de un solo uso para el agente y el front se conecta con eso.
//
// Variables (se leen en cada pedido, ninguna es obligatoria para arrancar la API):
//   ELEVENLABS_API_KEY        clave con permiso de Agents (convai)
//   ELEVENLABS_AGENT_ID       agente creado con script/crear-agente-papa-noel.js
//   PAPA_NOEL_POR_IP_HORA     conversaciones por IP por hora (default 3)
//   PAPA_NOEL_POR_IP_DIA      conversaciones por IP por día (default 6)
//   PAPA_NOEL_MAX_DIA         tope global por día, todas las IP (default 40)
//   PAPA_NOEL_PROXIES         saltos de proxy delante de la API (default 2:
//                             nginx de CapRover + pos360-edge)
//   PAPA_NOEL_APAGADO         "1" apaga el servicio sin desplegar código
//
// No se guarda audio, texto ni nombre: solo contadores en memoria por IP.

const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;

function num(name, def) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : def;
}

// ---------- IP del cliente ----------
// Detrás de CapRover (nginx) y pos360-edge el X-Forwarded-For llega como
// "<lo que mandó el cliente>, <cliente real>, <ip del nginx>". La IP real es la
// que está PAPA_NOEL_PROXIES lugares desde la derecha. Si la cadena es más corta
// (por ejemplo, entrando directo por pos360-commerce-api.cingulado.org) se usa
// la primera. Es falsificable en ese camino: el tope global cubre ese caso.
function ipCliente(req) {
  const xff = String(req.headers["x-forwarded-for"] || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const saltos = num("PAPA_NOEL_PROXIES", 2);
  if (xff.length >= saltos && saltos > 0) return xff[xff.length - saltos];
  if (xff.length) return xff[0];
  return req.socket?.remoteAddress || "desconocida";
}

// ---------- límites en memoria ----------
const porIp = new Map(); // ip -> [timestamps]
let global = []; // timestamps del último día

function limpiar(ahora) {
  global = global.filter((t) => ahora - t < DIA);
  if (porIp.size > 5000) {
    for (const [ip, lista] of porIp) {
      const vivos = lista.filter((t) => ahora - t < DIA);
      if (vivos.length) porIp.set(ip, vivos);
      else porIp.delete(ip);
    }
  }
}

// Devuelve null si puede, o { motivo, reintentarEnSeg }.
function revisarLimite(ip, ahora = Date.now()) {
  limpiar(ahora);
  const lista = (porIp.get(ip) || []).filter((t) => ahora - t < DIA);
  porIp.set(ip, lista);

  const maxDia = num("PAPA_NOEL_MAX_DIA", 40);
  if (global.length >= maxDia) {
    return { motivo: "tope_global", reintentarEnSeg: Math.ceil((global[0] + DIA - ahora) / 1000) };
  }
  const ultimaHora = lista.filter((t) => ahora - t < HORA);
  if (ultimaHora.length >= num("PAPA_NOEL_POR_IP_HORA", 3)) {
    return { motivo: "tope_ip_hora", reintentarEnSeg: Math.ceil((ultimaHora[0] + HORA - ahora) / 1000) };
  }
  if (lista.length >= num("PAPA_NOEL_POR_IP_DIA", 6)) {
    return { motivo: "tope_ip_dia", reintentarEnSeg: Math.ceil((lista[0] + DIA - ahora) / 1000) };
  }
  return null;
}

function registrar(ip, ahora = Date.now()) {
  const lista = porIp.get(ip) || [];
  lista.push(ahora);
  porIp.set(ip, lista);
  global.push(ahora);
}

// Solo para pruebas
function _reiniciar() {
  porIp.clear();
  global = [];
}

// ---------- ElevenLabs ----------
function configurado() {
  if (String(process.env.PAPA_NOEL_APAGADO || "") === "1") return false;
  return !!(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_AGENT_ID);
}

async function pedirSignedUrl() {
  const url = new URL("https://api.elevenlabs.io/v1/convai/conversation/get-signed-url");
  url.searchParams.set("agent_id", process.env.ELEVENLABS_AGENT_ID);
  const ctrl = new AbortController();
  const corte = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, {
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY },
      signal: ctrl.signal,
    });
    if (!r.ok) {
      const err = new Error(`ElevenLabs respondió ${r.status}`);
      err.status = r.status;
      throw err;
    }
    const data = await r.json();
    if (!data?.signed_url) throw new Error("ElevenLabs no devolvió signed_url");
    return data.signed_url;
  } finally {
    clearTimeout(corte);
  }
}

module.exports = { ipCliente, revisarLimite, registrar, configurado, pedirSignedUrl, _reiniciar };
