/**
 * Prueba 2 del plan de evaluación IA: envía el markdown de "Copiar para evaluar"
 * a Groq (openai/gpt-oss-120b) con response_format json_object y valida el contrato.
 *
 * Uso:  GROQ_API_KEY=gsk_... node apps-script/test-groq-eval.js [archivo.md]
 */
'use strict'
const fs = require('fs')
const path = require('path')

const KEY = process.env.GROQ_API_KEY
if (!KEY) { console.error('Falta GROQ_API_KEY'); process.exit(1) }
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b'
const mdFile = process.argv[2] || path.join(__dirname, '../../prompts/quiz-simulator/5JGJ-VDWP.md')
if (mdFile.endsWith('.compact.md')) { console.error('Pasa el .md original, no el .compact.md'); process.exit(1) }
const raw = fs.readFileSync(mdFile, 'utf8')

/** Compacta el markdown para no reventar el TPM del free tier:
 *  - quita "## Instrucciones para el evaluador" (el system prompt ya las da)
 *  - acorta las frases repetidas de las señales por pregunta */
function compact(input) {
  return input
    .replace(/## Instrucciones para el evaluador[\s\S]*?(?=## )/, '')
    // detalle de señales por pregunta: el resumen global ya lo cubre
    .replace(/### Por pregunta[\s\S]*?(?=## )/, '')
    // repreguntas para el entrevistador: el LLM evalúa con Esperado + Red flags
    .replace(/\*\*Repreguntas sugeridas:\*\*[\s\S]*?(?=\*\*🚩|\*\*Respuesta)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Pasada 2 si el tokenizer de Groq infla el texto (visto: ~40% más que o200k
 *  en mds con muchas listas/saltos). Recorta guía, NUNCA respuestas. */
function compact2(input) {
  return input
    .replace(/\*\*Pregunta:\*\*[^\n]*\n/g, '')           // el concepto ya la nombra
    .replace(/\*\*Esperado \(senior\):\*\* ([\s\S]*?)(?=\n\n|\n\*\*|$)/g,
      (m, t) => t.length > 700 ? `**Esperado (senior):** ${t.slice(0, 700)}…` : m)
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
let md = compact(raw)
if (tok(md) > 5400) md = compact2(md)

function tok(s) {
  try {
    const { get_encoding } = require('@dqbd/tiktoken')
    const enc = get_encoding('o200k_base')
    const n = enc.encode(s).length
    enc.free()
    return n
  } catch { return Math.round(s.length / 4) }
}

/* Conteo real de tokens: tiktoken (local, gratis). gpt-oss usa la familia o200k;
   en Apps Script no hay tokenizer — ahí se estima chars/4 y se deja margen. */
let tokCount = Math.round(md.length / 4)
try {
  const { get_encoding } = require('@dqbd/tiktoken')
  const enc = get_encoding('o200k_base')
  tokCount = enc.encode(md).length
  enc.free()
} catch { /* sin tiktoken: estimación chars/4 */ }

const compactFile = mdFile.replace(/\.md$/, '') + '.compact.md'
fs.writeFileSync(compactFile, md)
console.log(`📄 ${path.basename(mdFile)}: ${raw.length} → ${md.length} chars · ${tokCount} tokens reales`)
console.log(`💾 compactado → ${compactFile}`)

/* System prompt = contrato del plan (docs/plan-evaluacion-ia.md §2) */
const SYSTEM = `Eres un evaluador técnico senior. Evalúas entrevistas con preguntas abiertas.
Recibirás: por cada pregunta, la guía (respuesta esperada senior, repreguntas, red flags, buenas señales),
la respuesta literal del candidato, el tiempo que estuvo en esa pregunta y señales de comportamiento.

Reglas:
- Evalúa contra la guía, no contra "suena bien". Una respuesta honesta ("no lo he usado") vale más que humo genérico.
- Respuesta vacía o de menos de ~10 palabras → veredicto "sin respuesta"; no penalices el estilo por eso.
- sospechaApoyo: cruza señales (pegados, foco de ventana perdido, cambios de pestaña) con el estilo
  (texto muy pulido en tiempo muy corto, vocabulario genérico sin ejemplos propios). Sé conservador:
  sospechar no es probar — reporta el nivel y la evidencia.
- resumenCorto: 2-3 frases estilo «Sobre X: lo veo como …», máx 450 caracteres, para mandar por chat.
- reporteReclutador: markdown con secciones **Fortalezas**, **Puntos por reforzar**, **Conclusión**
  (nivel + recomendación), en español, directo, sin relleno.
- porPregunta: un item POR CADA pregunta numerada del documento (no omitas ninguna).

Devuelve SOLO un JSON con esta forma exacta:
{
  "nivel": "junior" | "mid" | "semi-senior" | "senior" | "no-evaluable",
  "recomendacion": "avanzar" | "avanzar con dudas" | "no avanzar",
  "resumenCorto": "string",
  "reporteReclutador": "string (markdown)",
  "sospechaApoyo": "ninguna" | "leve" | "alta",
  "evidenciaSospecha": "string — por qué, citando señales concretas",
  "porPregunta": [ { "n": 1, "veredicto": "correcta" | "parcial" | "incorrecta" | "sin respuesta",
                     "nota": "string", "senior": true } ]
}`

const MAX_OUT = 3000 // las respuestas reales usan ~2000-2600; reservar menos baja el TPM "requested"
const RETRY_WAIT_S = Number(process.env.RETRY_WAIT_S || 65)
const sleep = s => new Promise(r => setTimeout(r, s * 1000))

async function callGroq() {
  return fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: md },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.2,
      max_completion_tokens: MAX_OUT,
    }),
  })
}

async function main() {
  const t0 = Date.now()
  let res = await callGroq()
  // 413/429 = TPM por minuto saturado: esperar ventana completa y reintentar 1 vez
  if (res.status === 413 || res.status === 429) {
    console.log(`⏳ HTTP ${res.status} (TPM) — esperando ${RETRY_WAIT_S}s y reintentando…`)
    await sleep(RETRY_WAIT_S)
    res = await callGroq()
  }
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1)
  const data = await res.json()
  if (!res.ok) { console.error('❌ HTTP', res.status, JSON.stringify(data).slice(0, 500)); process.exit(1) }

  const msg = data.choices?.[0]?.message
  console.log(`⏱ ${elapsed}s — finish: ${data.choices[0].finish_reason} — tokens: ${data.usage?.total_tokens} (prompt ${data.usage?.prompt_tokens}, completion ${data.usage?.completion_tokens})`)

  let ev
  try { ev = JSON.parse(msg.content) } catch { console.error('❌ JSON inválido:\n', msg.content?.slice(0, 800)); process.exit(1) }

  // Validación del contrato
  const reqs = ['nivel', 'recomendacion', 'resumenCorto', 'reporteReclutador', 'sospechaApoyo', 'porPregunta']
  const missing = reqs.filter(k => !(k in ev))
  if (missing.length) console.error('⚠️ faltan claves:', missing.join(', '))
  if (!Array.isArray(ev.porPregunta)) console.error('⚠️ porPregunta no es array')
  else {
    const expectedN = (md.match(/^### \d+\./gm) || []).length
    const missing = expectedN && ev.porPregunta.length !== expectedN
      ? ` ⚠️ ${expectedN - ev.porPregunta.length} preguntas sin veredicto` : ''
    console.log(`✅ contrato OK — ${ev.porPregunta.length}/${expectedN || '?'} items porPregunta${missing}`)
  }

  console.log('\n═══ EVALUACIÓN ═══')
  console.log(`Nivel: ${ev.nivel} · Recomendación: ${ev.recomendacion} · Sospecha: ${ev.sospechaApoyo}`)
  console.log(`\nresumenCorto:\n${ev.resumenCorto}`)
  console.log(`\nreporteReclutador:\n${ev.reporteReclutador}`)
  console.log('\nporPregunta (primeras 5):')
  for (const p of (ev.porPregunta || []).slice(0, 5)) console.log(`  P${p.n}: ${p.veredicto} ${p.senior ? '(senior)' : ''} — ${String(p.nota).slice(0, 90)}…`)

  const out = mdFile.replace(/\.md$/, '') + '.eval.json'
  fs.writeFileSync(out, JSON.stringify(ev, null, 2))
  console.log(`\n💾 guardado en ${out}`)
}
main().catch(e => { console.error('❌', e.message); process.exit(1) })
