#!/usr/bin/env node
/**
 * Convierte un seed SQL del proyecto (supabase/seeds/*.sql) al JSON que importa el admin
 * («Importar quiz (JSON)»). Uso:
 *   node scripts/seed-sql-to-json.mjs supabase/seeds/seed_conductor_036_2026.sql seeds/conductor_036_2026.json
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const [src, dst] = process.argv.slice(2)
if (!src || !dst) {
  console.error('Uso: node scripts/seed-sql-to-json.mjs <seed.sql> <salida.json>')
  process.exit(1)
}

const sql = readFileSync(src, 'utf8')
const unq = s => s.replace(/''/g, "'")

const qm = /INSERT INTO quizzes[\s\S]*?VALUES\s*\(\s*'([^']+)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*(\d+)[^\n]*\n\s*(\d+)[^\n]*\n\s*(\d+)[^\n]*\n\s*(\d+)/.exec(sql)
if (!qm) throw new Error('No se encontró el INSERT INTO quizzes')

const quiz = {
  id: qm[1],
  title: unq(qm[2]),
  entity: unq(qm[3]),
  timeLimitMinutes: +qm[4],
  questionsPerExam: +qm[5],
  pointsPerQuestion: +qm[6],
  passingScore: +qm[7],
  published: false,
  questions: [],
}

const byId = new Map()
const qre = /INSERT INTO questions[^;]*?VALUES\s*\(\s*'([0-9a-f-]+)',\s*'[0-9a-f-]+',\s*\$\$([\s\S]*?)\$\$,\s*\$\$([\s\S]*?)\$\$,\s*(true|false),\s*(NULL|\d+)/g
for (let m; (m = qre.exec(sql));) {
  const q = {
    id: m[1],
    prompt: m[2].trim(),
    explanation: m[3].trim(),
    isPinned: m[4] === 'true',
    fixedPosition: m[5] === 'NULL' ? null : +m[5],
    options: [],
  }
  byId.set(q.id, q)
  quiz.questions.push(q)
}

const ore = /INSERT INTO options[^;]*?VALUES\s*\(\s*'([0-9a-f-]+)',\s*'([0-9a-f-]+)',\s*\$\$([\s\S]*?)\$\$,\s*(true|false),\s*(\d+)\)/g
for (let m; (m = ore.exec(sql));) {
  const q = byId.get(m[2])
  if (q) q.options.push({ id: m[1], label: m[3].trim(), isCorrect: m[4] === 'true', _pos: +m[5] })
}
for (const q of quiz.questions) {
  q.options.sort((a, b) => a._pos - b._pos).forEach(o => delete o._pos)
}

const bad = quiz.questions.filter(q => q.options.length < 2 || q.options.filter(o => o.isCorrect).length !== 1)
if (bad.length) console.warn(`⚠ ${bad.length} pregunta(s) sin exactamente 1 correcta o con <2 opciones:`, bad.map(q => q.id))

mkdirSync(dirname(dst), { recursive: true })
writeFileSync(dst, JSON.stringify(quiz, null, 2) + '\n')
console.log(`OK · ${quiz.questions.length} preguntas, ${quiz.questions.reduce((n, q) => n + q.options.length, 0)} opciones → ${dst}`)
