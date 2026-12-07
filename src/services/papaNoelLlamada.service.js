// src/services/papaNoelLlamada.service.js
//
// Videollamada con Papá Noel (sanjuantecnologia.com/navidad).
// Arma todo lo que el navegador necesita para una llamada, en un solo pedido:
//   - la sesión del avatar en LemonSlice (video de Papá Noel por una sala de LiveKit),
//   - un token de LiveKit SOLO para mirar (el navegador no publica micrófono ni cámara),
//   - la signed URL del agente de voz de ElevenLabs (papaNoel.service),
//   - un ticket para que los duendes saluden al chico por su nombre (tope por llamada).
// Las claves nunca llegan al navegador. No se guarda audio, texto ni nombres.
//
// Variables:
//   LEMONSLICE_API_KEY, LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET
//   ELEVENLABS_API_KEY, ELEVENLABS_AGENT_ID (las mismas de papaNoel.service)
//   PAPA_NOEL_LLAMADA_MAX_SEG  corte duro de la sesión del avatar (default 240)

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const IMAGEN = fs.readFileSync(path.join(__dirname, "..", "assets", "papa-noel", "papa-noel-1x1-verde.jpg")).toString("base64");
const VOCES_DUENDE = ["5YaMW22WvBjq5HuNa7B8", "qvUNuDUiE9GEiJ4Emk0A", "IO8DyFIFJ6qRMQTHUklD"];
const SALUDOS_POR_LLAMADA = 3;
const TICKET_VIDA = 10 * 60 * 1000;

function configurado() {
  return !!(process.env.LEMONSLICE_API_KEY && process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET);
}

// ---------- LiveKit: JWT HS256 sin dependencias ----------
function tokenLiveKit(identidad, sala, publicar) {
  const ahora = Math.floor(Date.now() / 1000);
  const cuerpo = {
    iss: process.env.LIVEKIT_API_KEY, sub: identidad, name: identidad, nbf: ahora - 5, exp: ahora + 15 * 60,
    video: { room: sala, roomJoin: true, canPublish: publicar, canSubscribe: true, canPublishData: publicar },
    roomConfig: { syncStreams: true },
  };
  const b = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const a = b({ alg: "HS256", typ: "JWT" }) + "." + b(cuerpo);
  return a + "." + crypto.createHmac("sha256", process.env.LIVEKIT_API_SECRET).update(a).digest("base64url");
}

async function conCorte(url, opc, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opc, signal: ctrl.signal }); } finally { clearTimeout(t); }
}

function terminarAvatar(sesion) {
  return conCorte(`https://lemonslice.com/api/liveai/sessions/${sesion}/control`, {
    method: "POST",
    headers: { "X-API-Key": process.env.LEMONSLICE_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ event: "terminate" }),
  }).catch(() => {});
}

// ---------- Avatar ----------
async function crearAvatar() {
  const sala = "papa-noel-" + crypto.randomBytes(6).toString("hex");
  const r = await conCorte("https://lemonslice.com/api/liveai/sessions", {
    method: "POST",
    headers: { "X-API-Key": process.env.LEMONSLICE_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      transport_type: "websocket-livekit",
      agent_image_base64: IMAGEN,
      edit_image: false,
      aspect_ratio: "1x1",
      audio_sample_rate: 16000,
      idle_timeout: 30,
      response_done_timeout: 1,
      // Movimientos de persona real: respiración, hombros, manos, inclinarse a la cámara. Sin gestos de dibujo animado.
      agent_prompt: "a real jolly Santa Claus on a live video call with a child, moving exactly like a real person filmed by a webcam: natural breathing that moves his chest and shoulders, leaning slightly toward the camera when he gets excited, both gloved hands gesturing naturally and resting back on his round belly, patting his belly when he laughs, his body shaking a little with laughter, small nods and head tilts, natural blinking, warm eyes looking at the camera, smooth believable weight shifts, never robotic or repetitive",
      agent_idle_prompt: "a real Santa Claus listening carefully on a live video call: calm visible breathing, chest rising and falling, small natural posture shifts in his chair, hands resting on his belly with tiny finger movements, gentle nods, occasional head tilt, natural blinking, warm attentive smile, subtle realistic movement",
      livekit_properties: { livekit_url: process.env.LIVEKIT_URL, livekit_token: tokenLiveKit("papa-noel-avatar", sala, true) },
    }),
  }, 30000);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.websocket_address) {
    const e = new Error(`LemonSlice respondió ${r.status}`);
    e.status = r.status;
    throw e;
  }
  // Corte duro: aunque el navegador no avise, la sesión no sigue gastando.
  const maxSeg = Number(process.env.PAPA_NOEL_LLAMADA_MAX_SEG) || 240;
  setTimeout(() => terminarAvatar(j.session_id), maxSeg * 1000).unref();
  return {
    sesion: j.session_id,
    websocket: j.websocket_address,
    livekitUrl: process.env.LIVEKIT_URL,
    tokenVisor: tokenLiveKit("visor-" + crypto.randomBytes(4).toString("hex"), sala, false),
    maxSeg,
  };
}

// ---------- Tickets para el saludo de los duendes ----------
const tickets = new Map(); // ticket -> { vence, usados }
function nuevoTicket() {
  const ahora = Date.now();
  for (const [k, v] of tickets) if (v.vence < ahora) tickets.delete(k);
  const t = crypto.randomBytes(16).toString("hex");
  tickets.set(t, { vence: ahora + TICKET_VIDA, usados: 0 });
  return t;
}
function usarTicket(t) {
  const v = tickets.get(String(t || ""));
  if (!v || v.vence < Date.now() || v.usados >= SALUDOS_POR_LLAMADA) return false;
  v.usados++;
  return true;
}

// ---------- Saludo de los duendes ----------
function limpiarNombre(crudo) {
  const n = String(crudo || "").normalize("NFC").replace(/[^\p{L} ]/gu, "").trim().split(/\s+/)[0]?.slice(0, 20) || "";
  return n ? n[0].toLocaleUpperCase("es") + n.slice(1).toLocaleLowerCase("es") : "";
}
async function tts(voz, texto) {
  const r = await conCorte(`https://api.elevenlabs.io/v1/text-to-speech/${voz}?output_format=mp3_44100_64`, {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ text: texto, model_id: "eleven_v3", voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
  });
  if (!r.ok) throw new Error(`tts ${r.status}`);
  return Buffer.from(await r.arrayBuffer()).toString("base64");
}
async function saludoDuendes(nombre) {
  const textos = [`[excited] ¡Hola, ${nombre}!`, `¡Hola, ${nombre}! [giggles] ¡Hola!`, `[excited] ¡${nombre}! ¡Qué alegría!`];
  return Promise.all(VOCES_DUENDE.map((v, i) => tts(v, textos[i])));
}

module.exports = { configurado, crearAvatar, terminarAvatar, nuevoTicket, usarTicket, limpiarNombre, saludoDuendes, _tickets: tickets };
