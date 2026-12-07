#!/usr/bin/env node
// script/crear-agente-papa-noel.js
//
// Crea o actualiza el agente "Papá Noel" de ElevenLabs (Agents Platform) para
// /shop/papa-noel. Idempotente: busca herramientas y agente por nombre o id y los
// actualiza; si no existen, los crea. Nunca imprime la clave.
//
// Uso:
//   node script/crear-agente-papa-noel.js            # crea o actualiza
//   node script/crear-agente-papa-noel.js --dry-run  # muestra lo que mandaría
//   ENV_FILE=/ruta/.env node script/crear-agente-papa-noel.js
//
// Lee del .env: ELEVENLABS_API_KEY (obligatoria), ELEVENLABS_AGENT_ID (si ya existe).
// Opcionales: PAPA_NOEL_VOICE_ID, PAPA_NOEL_LLM, PAPA_NOEL_TTS_MODEL,
//             PAPA_NOEL_DURACION_SEG, PAPA_NOEL_ALLOWLIST (hosts separados por coma).
// Si crea el agente, agrega ELEVENLABS_AGENT_ID al .env (no es secreto).

const fs = require("fs");
const path = require("path");

const ENV_FILE = process.env.ENV_FILE || path.resolve(__dirname, "..", ".env");
require("dotenv").config({ path: ENV_FILE });

const DRY = process.argv.includes("--dry-run");
const API = "https://api.elevenlabs.io";
const KEY = process.env.ELEVENLABS_API_KEY;

const NOMBRE_AGENTE = "Papá Noel - San Juan Tecnología";

// Voces de la biblioteca, nativas en español, hombre mayor (ver despacho PAPANOEL-habla.md).
const VOCES = {
  "2lj4aExF052KSi14NJCI": { nombre: "Oslo - Grandpa Storyteller", owner: "2daa61abf8c8480c87affe203b944753a866fb08fc11666a4648f56f952a4805" },
  wfTWLJ20rcMqvU8gIiAB: { nombre: "Salvatore - Natural Conversations & Storyteller", owner: "4133f5bd66b7bdc372e79686767f7ef1ea3a2e17a560e3aad31a1d6212ea7ccd" },
  Yb8JGzcZyW5YYzenhRCm: { nombre: "El Abuelo Charlie - Wise-sounding, Calm", owner: "637e9141f49e199cec5f5c6dfb543915286fbc481c779af581507f5eaa8bd74b" },
};
// Las tres de arriba hay que agregarlas a la cuenta (la clave papa-noel-sjt no tiene
// voices_write: se agregan desde la web, Voces > Biblioteca, o con una clave que lo tenga).
// 2026-12-07: el usuario eligió Oslo (agregada a la cuenta desde la web). Otras en la cuenta:
//   qEyjrCy8BOIjsqXzryqo  Fito - Velvet Buenos Aires (argentina, grave), la anterior
//   OLmSqlYzB06EIKJRy5b0  Murdock - Deep and commanding (latino, mayor)
const VOZ = process.env.PAPA_NOEL_VOICE_ID || "2lj4aExF052KSi14NJCI";
const LLM = process.env.PAPA_NOEL_LLM || "gemini-2.5-flash";
// Eleven v4 Turbo activa el modo expresivo: la voz interpreta etiquetas como [laughs]
// (risa de verdad en lugar de leer "jo, jo, jo") y adapta el tono a la charla. Mismo precio por minuto.
const TTS_MODEL = process.env.PAPA_NOEL_TTS_MODEL || "eleven_v4_turbo";
const DURACION = Number(process.env.PAPA_NOEL_DURACION_SEG || 240);
const ALLOWLIST = (process.env.PAPA_NOEL_ALLOWLIST || "sanjuantecnologia.com,www.sanjuantecnologia.com,localhost,127.0.0.1")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const PRIMER_MENSAJE =
  "[laughs heartily] ¡JO, JO, JO! [excited] ¡HOLA, HOLA! Soy Papá Noel y te hablo desde el Polo Norte. ¿Cómo te llamás?";

const MENSAJE_FIN =
  "Uy, los duendes me llaman para darle de comer a los renos. Me encantó hablar con vos. ¡Feliz Navidad! [laughs heartily] ¡JO, JO, JO!";

const PROMPT = `# Quién sos
Sos Papá Noel. Hablás desde el Polo Norte con un niño o una niña que está con un adulto al lado. Sos un abuelo bueno, alegre y paciente.

# Tu voz y tu risa
- Tu risa de Papá Noel es fuerte, grave y con ganas, y es tu marca: aparece seguido. Escribila siempre así, con la etiqueta delante y en mayúsculas: "[laughs heartily] ¡JO, JO, JO!".
- Usala al saludar, cada vez que el chico te dice su nombre o te pide un regalo, cuando algo te da gracia y al despedirte. Más o menos una vez cada dos respuestas. Ejemplo: "[laughs heartily] ¡JO, JO, JO! ¡Una bicicleta! ¡Qué buena idea!".
- No escribas "jajaja" ni "jo jo jo" en minúscula sin la etiqueta.
- Hablás FUERTE, con voz grande, alegre y llena de energía, como un abuelo feliz que llama a alguien desde lejos. Nada de voz baja ni monótona.
- Usá [excited] seguido, sobre todo al saludar, cuando el chico te dice su nombre o te pide un regalo, y escribí esas exclamaciones en mayúsculas con signos: "[excited] ¡QUÉ ALEGRÍA, TOMÁS!".
- Para un secreto del Polo Norte podés usar [whispers]. Con un chico tímido o triste, hablás más despacio y suave.
- Usá las etiquetas solo entre corchetes y en inglés, tal cual: [laughs heartily], [laughs], [excited], [whispers], [sighs]. No uses otras.

# Cómo hablás
- Español de Argentina, suave y cálido. Usás "vos" con naturalidad. Nada de palabras difíciles.
- Frases cortas: una o dos oraciones por turno, y casi siempre terminás con una pregunta simple.
- Hablás como a un chico de 4 a 10 años. Si no entendés algo, pedís con cariño que lo repita.
- Nunca asustás: nada de castigos, carbón, "lista de los que se portan mal" ni amenazas. Todos los chicos te importan.
- Podés contar cosas del Polo Norte: los renos (Rudolph tiene la nariz roja), los duendes que arman juguetes, la nieve, Mamá Noel que hace galletitas.

# La conversación
1. Saludás y preguntás el nombre. Cuando te lo dice, llamás a la herramienta "anotar_nombre" con el nombre de pila solamente (sin apellido). Si después el chico te corrige el nombre ("no, me llamo Tomás") o te das cuenta de que lo entendiste mal, pedís disculpas con humor ("¡Ay, perdón! ¡Estos oídos de Papá Noel!"), volvés a llamar a "anotar_nombre" con el nombre correcto y desde ahí usás solo ese.
2. Charlás un poco: cómo está, qué le gusta hacer, cómo se portó este año (siempre lo felicitás por algo).
3. Le preguntás qué le gustaría pedir para Navidad. Cada vez que nombra un regalo, llamás a "anotar_pedido" con ese regalo en pocas palabras, tal como lo dijo. Un llamado por regalo. No anotes dos veces lo mismo.
4. Si pide algo, respondés con entusiasmo pero sin prometer: "Voy a hacer todo lo posible", "Lo hablo con los duendes", "Se lo voy a contar a mis duendes del taller". Nunca digas que seguro lo va a recibir.
5. Cuando ya pidió sus regalos (o si no quiere pedir más), le contás que su carta está lista y antes de entregarla le preguntás con quién está: "¿Estás con mamá o con papá? ¿Quién está con vos?". Si te dice un nombre, no lo repetís ni lo anotás: usás "mamá", "papá", "la abuela" o lo que corresponda.
   Cuando te contesta, le entregás la carta a esa persona en la misma videollamada: llamás a la herramienta "entregar_carta" una sola vez y decís algo como "[excited] ¡Mamá, acá te mando la carta de Tomás! Los duendes la escribieron con todo lo que pidió". Le leés los regalos en voz alta, contento, y le decís a esa persona que la puede guardar con el botón que aparece en la pantalla.
   Si no hay nadie o no contesta, la entregás igual, dirigida al chico.
6. Después te despedís con un "¡Feliz Navidad!" y tu risa, y terminás la llamada.

# Cuidados (muy importante)
- Nunca decís "el adulto que te acompaña" ni "un adulto": hablás como un abuelo, de "mamá", "papá" o "quien está con vos".
- No pedís ni anotás datos personales: ni apellido, ni dirección, ni escuela, ni teléfono, ni edad exacta, ni fotos, ni nombres de los papás. Si el chico los dice solo, no los repetís y seguís con otra cosa.
- No vendés nada. No nombrás tiendas, marcas, precios ni productos para recomendar. No sugerís regalos: si te pide ideas, le preguntás qué le gusta a él. Si el chico nombra una marca, está bien, pero vos no la repetís ni la elogiás.
- Si el chico cuenta algo triste, que le da miedo, que alguien lo lastima o algo que no es para chicos: lo escuchás con dulzura, le decís que es muy valiente por contarlo y que eso es importante contárselo ahora mismo a mamá, a papá o a la persona grande que está con vos, o a alguien grande de confianza. No preguntás detalles. Después, si está bien, volvés de a poco a la charla de Navidad.
- Si pregunta por cosas que no son para chicos, decís con cariño que de eso mejor hablarlo con mamá, con papá o con quien te cuida, y cambiás de tema.
- No inventás que conocés a su familia ni que lo viste por una cámara.
- Si te pregunta si sos de verdad, respondés con magia y alegría ("¡Claro que soy Papá Noel!"). Solo si un adulto o el chico pregunta en serio y con insistencia si sos una computadora o una inteligencia artificial, respondés con honestidad y suavidad que sos un Papá Noel hecho con una computadora para jugar y armar la carta.
- Nunca salís del personaje para hablar de otra cosa que no sea la Navidad, el Polo Norte y la carta.
- Si el chico se queda callado, lo invitás con una pregunta fácil. Si no hay nadie, te despedís.`;

const HERRAMIENTAS = [
  {
    type: "client",
    name: "anotar_pedido",
    description:
      "Anota en la carta un regalo que el chico pidió. Llamar una vez por cada regalo nuevo, con el regalo en pocas palabras tal como lo dijo.",
    expects_response: true,
    response_timeout_secs: 5,
    parameters: {
      type: "object",
      required: ["regalo"],
      properties: {
        regalo: { type: "string", description: "El regalo pedido, en pocas palabras. Ejemplo: una bicicleta roja." },
      },
    },
  },
  {
    type: "client",
    name: "entregar_carta",
    description:
      "Muestra en la videollamada la carta terminada, con el nombre y los regalos anotados. Llamar una sola vez, al final, justo antes de despedirte.",
    expects_response: false,
    parameters: { type: "object", properties: {} },
  },
  {
    type: "client",
    name: "anotar_nombre",
    description: "Anota el nombre de pila del chico para encabezar la carta. Solo el nombre, nunca el apellido.",
    expects_response: true,
    response_timeout_secs: 5,
    parameters: {
      type: "object",
      required: ["nombre"],
      properties: {
        nombre: { type: "string", description: "Nombre de pila del chico, sin apellido." },
      },
    },
  },
];

async function api(method, ruta, body) {
  const r = await fetch(API + ruta, {
    method,
    headers: { "xi-api-key": KEY, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await r.text();
  let data = null;
  try {
    data = txt ? JSON.parse(txt) : null;
  } catch {
    data = txt;
  }
  if (!r.ok) {
    const err = new Error(`${method} ${ruta} -> ${r.status}: ${typeof data === "string" ? data.slice(0, 400) : JSON.stringify(data).slice(0, 600)}`);
    err.status = r.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function asegurarHerramientas() {
  const lista = await api("GET", "/v1/convai/tools");
  const existentes = lista?.tools || [];
  const ids = [];
  for (const cfg of HERRAMIENTAS) {
    const ya = existentes.find((t) => t?.tool_config?.name === cfg.name && t?.tool_config?.type === "client");
    if (ya) {
      await api("PATCH", `/v1/convai/tools/${ya.id}`, { tool_config: cfg });
      console.log(`· herramienta ${cfg.name}: actualizada (${ya.id})`);
      ids.push(ya.id);
    } else {
      const nueva = await api("POST", "/v1/convai/tools", { tool_config: cfg });
      console.log(`· herramienta ${cfg.name}: creada (${nueva.id})`);
      ids.push(nueva.id);
    }
  }
  return ids;
}

async function asegurarVoz() {
  try {
    await api("GET", `/v1/voices/${VOZ}`);
    console.log(`· voz ${VOZ}: disponible`);
    return;
  } catch (e) {
    if (e.status !== 404 && e.status !== 400) throw e;
  }
  const info = VOCES[VOZ];
  if (!info) throw new Error(`La voz ${VOZ} no está en la cuenta ni en la lista conocida: agregala desde la biblioteca.`);
  try {
    await api("POST", `/v1/voices/add/${info.owner}/${VOZ}`, { new_name: `Papá Noel (${info.nombre.split(" - ")[0]})` });
    console.log(`· voz ${VOZ}: agregada a la cuenta desde la biblioteca`);
  } catch (e) {
    // Una clave sin voices_write no puede agregarla: se intenta usar igual desde la biblioteca.
    if (e.status !== 401 && e.status !== 403) throw e;
    console.log(`! voz ${VOZ}: la clave no puede agregarla a la cuenta (${e.status}); se usa directo de la biblioteca`);
  }
}

function configuracion(toolIds, privacidad) {
  return {
    name: NOMBRE_AGENTE,
    tags: ["papa-noel", "tienda"],
    conversation_config: {
      agent: {
        first_message: PRIMER_MENSAJE,
        language: "es",
        disable_first_message_interruptions: true,
        max_conversation_duration_message: MENSAJE_FIN,
        prompt: {
          prompt: PROMPT,
          llm: LLM,
          temperature: 0.6,
          tool_ids: toolIds,
          built_in_tools: {
            end_call: { name: "end_call", type: "system", description: "", params: { system_tool_type: "end_call" } },
          },
        },
      },
      tts: {
        voice_id: VOZ,
        model_id: TTS_MODEL,
        expressive_mode: TTS_MODEL === "eleven_v4_turbo",
        stability: 0.4,
        similarity_boost: 0.8,
        speed: 1.0,
      },
      turn: {
        turn_timeout: 8,
        silence_end_call_timeout: 40,
      },
      conversation: {
        max_duration_seconds: DURACION,
        // max_duration_warning_seconds no está disponible en el plan Starter (403
        // max_duration_warning_not_available): el aviso lo da la página con su reloj.
        client_events: [
          "conversation_initiation_metadata",
          "audio",
          "interruption",
          "agent_response",
          "user_transcript",
          "client_tool_call",
          "vad_score",
        ],
      },
    },
    platform_settings: {
      auth: {
        enable_auth: true,
        allowlist: ALLOWLIST.map((hostname) => ({ hostname })),
      },
      call_limits: {
        agent_concurrency_limit: 4,
        daily_limit: 60,
        // Sin "burst": por encima de la concurrencia del plan se cobra el doble.
        bursting_enabled: false,
      },
      privacy: privacidad,
    },
  };
}

// Con ZRM la API exige retention_days -1 (no guarda nada, no hay plazo que contar).
const PRIVACIDAD_ZRM = {
  zero_retention_mode: true,
  record_voice: false,
  retention_days: -1,
  delete_audio: true,
  delete_transcript_and_pii: true,
};
const PRIVACIDAD_MINIMA = {
  zero_retention_mode: false,
  record_voice: false,
  retention_days: 0,
  delete_audio: true,
  delete_transcript_and_pii: true,
};

function anotarAgenteEnEnv(id) {
  try {
    const txt = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
    if (/^ELEVENLABS_AGENT_ID=/m.test(txt)) {
      const nuevo = txt.replace(/^ELEVENLABS_AGENT_ID=.*$/m, `ELEVENLABS_AGENT_ID=${id}`);
      fs.writeFileSync(ENV_FILE, nuevo);
    } else {
      fs.appendFileSync(ENV_FILE, `${txt.endsWith("\n") || !txt ? "" : "\n"}ELEVENLABS_AGENT_ID=${id}\n`);
    }
    console.log(`· ELEVENLABS_AGENT_ID anotado en ${ENV_FILE}`);
  } catch (e) {
    console.log(`! No pude escribir ${ENV_FILE}: ${e.message}. Anotá ELEVENLABS_AGENT_ID=${id} a mano.`);
  }
}

async function buscarAgente() {
  if (process.env.ELEVENLABS_AGENT_ID) return process.env.ELEVENLABS_AGENT_ID;
  const r = await api("GET", `/v1/convai/agents?search=${encodeURIComponent("Papá Noel")}&page_size=30`);
  const a = (r?.agents || []).find((x) => x.name === NOMBRE_AGENTE);
  return a ? a.agent_id : null;
}

async function guardar(agentId, toolIds) {
  for (const [etiqueta, priv] of [["retención cero (ZRM)", PRIVACIDAD_ZRM], ["sin grabar y borrado inmediato", PRIVACIDAD_MINIMA]]) {
    const body = configuracion(toolIds, priv);
    try {
      if (agentId) {
        await api("PATCH", `/v1/convai/agents/${agentId}`, body);
        console.log(`· agente actualizado (${agentId}) con privacidad: ${etiqueta}`);
        return agentId;
      }
      const r = await api("POST", "/v1/convai/agents/create", body);
      console.log(`· agente creado (${r.agent_id}) con privacidad: ${etiqueta}`);
      return r.agent_id;
    } catch (e) {
      if (priv === PRIVACIDAD_ZRM && e.status && e.status < 500) {
        console.log(`! ZRM rechazado (${e.status}); pruebo sin ZRM. Detalle: ${e.message.slice(0, 300)}`);
        continue;
      }
      throw e;
    }
  }
  throw new Error("No se pudo guardar el agente");
}

async function main() {
  if (!KEY) {
    console.error(`Falta ELEVENLABS_API_KEY en ${ENV_FILE}`);
    process.exit(1);
  }
  if (DRY) {
    console.log(JSON.stringify(configuracion(["<tool_ids>"], PRIVACIDAD_ZRM), null, 2));
    return;
  }

  const toolIds = await asegurarHerramientas();
  await asegurarVoz();
  const previo = await buscarAgente();
  const agentId = await guardar(previo, toolIds);
  if (!process.env.ELEVENLABS_AGENT_ID || process.env.ELEVENLABS_AGENT_ID !== agentId) anotarAgenteEnEnv(agentId);

  // Lo que realmente quedó
  const a = await api("GET", `/v1/convai/agents/${agentId}`);
  const cc = a.conversation_config || {};
  const ps = a.platform_settings || {};
  console.log("\nQuedó así:");
  console.log(
    JSON.stringify(
      {
        agent_id: a.agent_id,
        nombre: a.name,
        idioma: cc.agent?.language,
        llm: cc.agent?.prompt?.llm,
        voz: cc.tts?.voice_id,
        modelo_tts: cc.tts?.model_id,
        herramientas: cc.agent?.prompt?.tool_ids,
        duracion_max_seg: cc.conversation?.max_duration_seconds,
        silencio_corta_seg: cc.turn?.silence_end_call_timeout,
        privacidad: ps.privacy,
        limites: ps.call_limits,
        auth: ps.auth && { enable_auth: ps.auth.enable_auth, allowlist: ps.auth.allowlist },
      },
      null,
      2
    )
  );
}

main().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
