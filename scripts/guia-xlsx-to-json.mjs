/**
 * Convierte la guía de entrevista (Excel) en un seed JSON de preguntas ABIERTAS.
 *
 * Formato del Excel (columnas): A=concepto, B=pregunta principal + respuesta
 * esperada + red flags, C/D/E=repreguntas ("si no menciona..."), H=referencia.
 * Las preguntas empiezan en la fila 4 (índice de fila 3).
 *
 * Uso:
 *   node scripts/guia-xlsx-to-json.mjs "Copia de Guia.xlsx" seeds/data_engineer_senior.json
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'

const require = createRequire(import.meta.url)
const XLSX = require('xlsx')

const [xlsxPath, outPath] = process.argv.slice(2)
if (!xlsxPath || !outPath) {
  console.error('Uso: node scripts/guia-xlsx-to-json.mjs <guia.xlsx> <salida.json>')
  process.exit(1)
}

/** Separa "PREGUNTA:", "RESPUESTA ESPERADA" y "RED FLAGS"/"MUY BUENA SEÑAL". */
function parseMain(text) {
  const q = text.match(/PREGUNTA:\s*\n?"([\s\S]*?)"/)
  const ans = text.match(/RESPUESTA ESPERADA[^:]*:\s*\n?"([\s\S]*?)"/)
  const redFlags = [...text.matchAll(/❌\s*([^\n]+)/g)].map(m => m[1].trim())
  const goodSigns = [...text.matchAll(/✅\s*([^\n]+)/g)].map(m => m[1].trim())
  return { prompt: q?.[1]?.trim() ?? '', expectedAnswer: ans?.[1]?.trim() ?? '', redFlags, goodSigns }
}

/** Separa una repregunta en { cuando aplica, qué preguntar, qué esperar }. */
function parseProbe(text) {
  if (!text.trim()) return null
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  const when = lines[0]?.replace(/:$/, '') ?? ''
  const question = text.match(/→\s*'([^']+)'/)?.[1]?.trim() ?? ''
  const expect = text.split('QUÉ ESPERAS:')[1]?.replace(/^:\s*/, '').replace(/^Espera:?\s*/i, '').trim() ?? ''
  return { when, question, expect }
}

function cleanConcept(text) {
  const [title, detail] = text.split('\n')
  return { title: title.trim(), detail: (detail ?? '').replace(/[()]/g, '').trim() }
}

const wb = XLSX.readFile(xlsxPath)
const ws = wb.Sheets[wb.SheetNames[0]]
const range = XLSX.utils.decode_range(ws['!ref'])

const questions = []
for (let r = 3; r <= Math.min(range.e.r, 60); r++) {
  const get = c => ws[XLSX.utils.encode_cell({ r, c })]?.v
  const main = String(get(1) ?? '')
  if (!main.trim()) continue

  const { title, detail } = cleanConcept(String(get(0) ?? ''))
  const { prompt, expectedAnswer, redFlags, goodSigns } = parseMain(main)
  const probes = [get(2), get(3), get(4)].map(c => parseProbe(String(c ?? ''))).filter(Boolean)
  const reference = String(get(7) ?? '').trim()

  if (!prompt) { console.warn(`⚠ fila ${r + 1}: sin pregunta, se omite`); continue }
  if (!expectedAnswer) console.warn(`⚠ fila ${r + 1}: sin respuesta esperada`)

  const n = String(questions.length + 1).padStart(2, '0')
  questions.push({
    id: `de-q${n}`,
    type: 'open',
    concept: title,
    ...(detail ? { conceptDetail: detail } : {}),
    prompt,
    expectedAnswer,
    probes,
    ...(redFlags.length ? { redFlags } : {}),
    ...(goodSigns.length ? { goodSigns } : {}),
    reference,
    options: [],
    isPinned: true, // entrevista: todas entran, no hay sorteo
    fixedPosition: questions.length + 1,
  })
}

const quiz = {
  id: 'data-engineer-senior',
  title: 'Entrevista Data Engineer Senior (deseable software)',
  entity: 'Evaluación técnica',
  mode: 'interview',
  timeLimitMinutes: Math.ceil(questions.length * 2.5), // ~2.5 min por pregunta
  timePerQuestionSeconds: 150,
  questionsPerExam: questions.length,
  pointsPerQuestion: 1,
  passingScore: 0, // la evaluación es cualitativa (revisión del entrevistador)
  published: false,
  questions,
}

fs.mkdirSync(new URL('.', `file://${outPath}`).pathname, { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(quiz, null, 2) + '\n')
console.log(`✓ ${outPath}: ${questions.length} preguntas abiertas`)
const sinRef = questions.filter(q => !q.reference).length
if (sinRef) console.warn(`⚠ ${sinRef} preguntas sin referencia`)
