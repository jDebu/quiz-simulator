/**
 * Genera un eval-md por cada Excel de entrevista real en all_interviews/.
 * Mismo formato que el markdown de "Copiar para evaluar" (menos telemetría:
 * estas entrevistas fueron manuales/presenciales).
 *
 * Uso: node apps-script/build-eval-md.js
 * Salida: ../../prompts/quiz-simulator/eval-mds/<candidato>.md
 */
'use strict'
const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')

const DIR = path.join(__dirname, '../../prompts/quiz-simulator/all_interviews')
const OUT = path.join(__dirname, '../../prompts/quiz-simulator/eval-mds')
const seed = require('../seeds/data_engineer_senior.json')

/** Extrae "PREGUNTA:", "RESPUESTA ESPERADA (Senior):" y "🚩 RED FLAGS:" de la celda col2 */
function parseGuide(cell) {
  const t = String(cell || '')
  const grab = (from, to) => {
    const i = t.indexOf(from); if (i < 0) return ''
    const j = to ? t.indexOf(to, i + from.length) : -1
    return t.slice(i + from.length, j < 0 ? t.length : j)
      .replace(/^[\s"“”]+|[\s"“”]+$/g, '').trim()
  }
  const expected = grab('RESPUESTA ESPERADA (Senior):', '🚩')
  const rfBlock = grab('RED FLAGS:')
  const redFlags = rfBlock.split('\n').map(l => l.replace(/^[^\w'"]+|❌|\s+$/g, '').trim()).filter(Boolean)
  return { expected, redFlags }
}

function candidateName(file) {
  return path.basename(file, '.xlsx')
    .replace(/^Guia_Entrevista_(Completada_|Senior_Data_Engineer[ _]?)/i, '')
    .replace(/_/g, ' ').trim()
}

function build(file) {
  const wb = XLSX.readFile(path.join(DIR, file))
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 })
  const hdr = rows.findIndex(r => r && /CONCEPTO/i.test(String(r[0] ?? '')))
  // filas de pregunta: la col0 empieza con número ("1. Construcción…")
  const qr = rows.slice(hdr + 1).filter(r => r && /^\s*\d+\./.test(String(r[0] ?? '')))

  const L = ['# Evaluación de entrevista técnica', '',
    `**Candidato:** ${candidateName(file)}`,
    `**Quiz:** ${seed.title}`,
    '**Fuente:** transcripción manual del entrevistador (puede resumir/redundar; sin telemetría)', '',
    '## Señales de comportamiento (anti-trampas)', '',
    'Sin telemetría: entrevista presencial/manual. Evalúa solo contenido.', '',
    '## Respuestas del candidato']

  qr.forEach((r, i) => {
    const q = seed.questions[i] || {}
    const g = parseGuide(r[1])
    const answer = String(r[5] ?? '').trim()
    L.push('', `### ${i + 1}. ${q.concept || String(r[0]).split('\n')[0]}`, '',
      `**Pregunta:** ${q.prompt || '(ver guía)'}`)
    if (g.expected) L.push(`**Esperado (senior):** ${g.expected}`)
    if (g.redFlags.length) { L.push('', '**🚩 Red flags:**'); g.redFlags.forEach(f => L.push(`- ${f}`)) }
    L.push('', '**Respuesta del candidato:**', '', answer || '*(sin respuesta)*', '---')
  })
  return L.join('\n')
}

fs.mkdirSync(OUT, { recursive: true })
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.xlsx'))
for (const f of files) {
  const out = path.join(OUT, candidateName(f).replace(/\s+/g, '_') + '.md')
  fs.writeFileSync(out, build(f))
  console.log(`✅ ${out} (${fs.statSync(out).size} bytes)`)
}
console.log(`\n${files.length} eval-mds generados en ${OUT}`)
