/**
 * Prueba de quiz-db.gs en Node, con Drive/Hojas/Caché simulados en memoria.
 *   node apps-script/test-quiz-db.js
 */
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const crypto = require('crypto')

/* ── Simulación mínima de los servicios de Apps Script ── */
let seq = 0
const files = new Map() // id -> file
const folders = new Map() // id -> folder

function mkFolder(name) {
  const f = { id: 'fo' + ++seq, name, folders: [], files: [] }
  f.getId = () => f.id
  f.getUrl = () => 'https://drive/' + f.id
  f.getFoldersByName = n => iter(f.folders.filter(x => x.name === n))
  f.createFolder = n => { const c = mkFolder(n); f.folders.push(c); return c }
  f.getFilesByName = n => iter(f.files.filter(x => x.name === n && !x.trashed))
  f.getFiles = () => iter(f.files.filter(x => !x.trashed))
  f.createFile = (n, content) => { const x = mkFile(n, content); f.files.push(x); return x }
  folders.set(f.id, f)
  return f
}
function mkFile(name, content) {
  const x = { id: 'fi' + ++seq, name, content: String(content), trashed: false }
  x.getName = () => x.name
  x.getBlob = () => ({ getDataAsString: () => x.content })
  x.setContent = c => { x.content = String(c); return x }
  x.setTrashed = t => { x.trashed = t }
  x.getId = () => x.id
  x.moveTo = () => x
  files.set(x.id, x)
  return x
}
function iter(arr) { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] } }

const rootFolder = mkFolder('root')
const sheets = new Map() // ssId -> { name -> rows[][] }
const propsStore = {}
const cacheStore = {}

const DriveApp = {
  getRootFolder: () => rootFolder,
  getFolderById: id => folders.get(id),
  getFileById: id => files.get(id) || mkFile('ss', ''),
}
function mkSheetApi(rows) {
  const api = {
    getLastRow: () => rows.length,
    appendRow: r => { rows.push([...r]); return api },
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => rows.slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc)),
      getValue: () => (rows[r - 1] || [])[c - 1] ?? '',
      setValue: v => { (rows[r - 1] = rows[r - 1] || [])[c - 1] = v; return { setFontWeight: () => {} } },
      setValues: v => { v.forEach((row, i) => { rows[r - 1 + i] = [...row] }); return { setFontWeight: () => {} } },
      setFontWeight: () => {},
    }),
    setFrozenRows: () => {},
  }
  return api
}
const SpreadsheetApp = {
  create: () => { const id = 'ss' + ++seq; sheets.set(id, {}); return { getId: () => id, getUrl: () => 'https://sheet/' + id } },
  openById: id => {
    const tabs = sheets.get(id)
    return {
      getUrl: () => 'https://sheet/' + id,
      getSheetByName: n => (tabs[n] ? mkSheetApi(tabs[n]) : null),
      insertSheet: n => { tabs[n] = []; return mkSheetApi(tabs[n]) },
    }
  },
}
// getRange(1,1,1,n).setValues(headers) devuelve un objeto con setFontWeight: se cubre arriba
const PropertiesService = { getScriptProperties: () => ({ getProperty: k => propsStore[k] ?? null, setProperty: (k, v) => { propsStore[k] = String(v) } }) }
const CacheService = { getScriptCache: () => ({ get: k => cacheStore[k] ?? null, put: (k, v) => { cacheStore[k] = String(v) }, remove: k => { delete cacheStore[k] } }) }
const LockService = { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) }
const Utilities = {
  getUuid: () => crypto.randomUUID(),
  DigestAlgorithm: { SHA_256: 'sha256' },
  computeDigest: (alg, s) => Array.from(new Int8Array(crypto.createHash(alg).update(String(s)).digest())),
}
const ContentService = { createTextOutput: t => ({ text: t, setMimeType() { return this } }), MimeType: { JSON: 'json' } }
const Logger = { log: () => {} }
/* Respuesta Groq enlatada: el test controla qué devuelve el "modelo". */
let groqReply = { nivel: 'mid', recomendacion: 'avanzar con dudas', resumenCorto: 'ok', reporteReclutador: 'r', sospechaApoyo: 'ninguna', porPregunta: [] }
let groqCalls = []
const UrlFetchApp = {
  fetch: (url, opts) => {
    groqCalls.push({ url, payload: JSON.parse(opts.payload) })
    return {
      getResponseCode: () => 200,
      getContentText: () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(groqReply) } }] }),
    }
  },
}
const ScriptApp = { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => ({}) }) }) }) }

const code = fs.readFileSync(path.join(__dirname, 'quiz-db.gs'), 'utf8')
const names = ['DriveApp', 'SpreadsheetApp', 'PropertiesService', 'CacheService', 'LockService', 'Utilities', 'ContentService', 'Logger', 'UrlFetchApp', 'ScriptApp']
const api = new Function(...names, code + '\nreturn { doPost, doGet, setup, CFG, processEvalQueue, buildEvalPrompt_, compactEvalPrompt_ }')(
  DriveApp, SpreadsheetApp, PropertiesService, CacheService, LockService, Utilities, ContentService, Logger, UrlFetchApp, ScriptApp,
)

const call = (action, body = {}, token) => JSON.parse(api.doPost({ postData: { contents: JSON.stringify({ action, token, ...body }) } }).text)
const ok = (r, label) => { assert.strictEqual(r.ok, true, label + ' → ' + r.error); return r }
const fail = (r, re, label) => { assert.strictEqual(r.ok, false, label + ' debía fallar'); assert.match(r.error, re, label) }

let passed = 0
const t = (name, fn) => { fn(); passed++; console.log('  ✓', name) }

/* ── Pruebas ── */
propsStore.ADMIN_PASSWORD = 'clave-segura-1'
api.setup()
api.setup() // idempotente

const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seeds', 'conductor_036_2026.json'), 'utf8'))
let adminTok, quiz

t('login: credenciales incorrectas fallan, correctas devuelven token', () => {
  fail(call('login', { username: 'admin', password: 'nope' }), /incorrectos/, 'login mal')
  const r = ok(call('login', { username: 'admin', password: 'clave-segura-1' }), 'login')
  adminTok = r.token
  assert.strictEqual(r.user.role, 'admin')
  assert.ok(!('hash' in r.user) && !('salt' in r.user))
})

t('rutas de admin exigen sesión', () => {
  fail(call('saveQuiz', { quiz: seed }), /Sesión/, 'sin token')
  fail(call('listUsers'), /Sesión/, 'sin token')
})

t('saveQuiz: guarda el seed (100 preguntas) y versiona', () => {
  seed.published = true
  quiz = ok(call('saveQuiz', { quiz: seed }, adminTok), 'saveQuiz').quiz
  assert.strictEqual(quiz.questions.length, 100)
  assert.strictEqual(quiz.version, 1)
  const v2 = ok(call('saveQuiz', { quiz, baseVersion: 1 }, adminTok), 'v2').quiz
  assert.strictEqual(v2.version, 2)
  fail(call('saveQuiz', { quiz, baseVersion: 1 }, adminTok), /CONFLICT/, 'versión vieja')
  quiz = v2
})

t('saveQuiz: valida (1 sola correcta, no publicar con banco chico)', () => {
  const bad = JSON.parse(JSON.stringify(quiz)); bad.id = 'otro'; bad.questions[0].options.forEach(o => { o.isCorrect = true })
  fail(call('saveQuiz', { quiz: bad }, adminTok), /exactamente 1/, 'varias correctas')
  const small = JSON.parse(JSON.stringify(quiz)); small.id = 'chico'; small.questions = small.questions.slice(0, 3)
  fail(call('saveQuiz', { quiz: small }, adminTok), /banco tiene 3/, 'banco chico publicado')
})

t('listQuizzes (público): sin preguntas ni clave', () => {
  const r = ok(call('listQuizzes'), 'list')
  assert.strictEqual(r.quizzes.length, 1)
  assert.ok(!JSON.stringify(r).includes('isCorrect'))
  assert.ok(!('questions' in r.quizzes[0]))
})

let ex
t('startExam: código único, 20 preguntas y NUNCA envía isCorrect', () => {
  fail(call('startExam', { quizId: quiz.id, name: ' ' }), /nombre/, 'nombre vacío')
  ex = ok(call('startExam', { quizId: quiz.id, name: 'María Pérez' }), 'start')
  assert.match(ex.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  assert.strictEqual(ex.questions.length, quiz.questionsPerExam)
  assert.ok(!JSON.stringify(ex).includes('isCorrect'), 'filtró isCorrect')
  assert.ok(!JSON.stringify(ex).includes('explanation'), 'filtró explicación')
})

t('saveProgress + getExam: se puede retomar con el código', () => {
  const q0 = ex.questions[0]
  ok(call('saveProgress', { code: ex.code, answers: { [q0.id]: q0.options[0].id, fantasma: 'x' } }), 'progress')
  const r = ok(call('getExam', { code: ex.code.toLowerCase() }), 'getExam')
  assert.strictEqual(r.submitted, false)
  assert.deepStrictEqual(Object.keys(r.answers), [q0.id])
  fail(call('getExam', { code: 'ZZZZ-ZZZZ' }), /No existe/, 'código inexistente')
})

t('submitExam: califica en servidor, guarda en hoja y bloquea reenvío', () => {
  const key = {}
  const doc = JSON.parse([...files.values()].find(f => f.name === ex.code + '.json').content)
  doc.snapshot.forEach(q => { key[q.id] = q.options.find(o => o.isCorrect).id })
  const answers = {}
  ex.questions.forEach((q, i) => { if (i < 15) answers[q.id] = key[q.id] }) // 15 correctas
  ex.questions.slice(15, 18).forEach(q => { answers[q.id] = q.options.find(o => o.id !== key[q.id]).id }) // 3 incorrectas
  const r = ok(call('submitExam', { code: ex.code, answers, reason: 'manual' }), 'submit').result
  assert.strictEqual(r.correctCount, 15)
  assert.strictEqual(r.incorrectCount, 3)
  assert.strictEqual(r.unansweredCount, 2)
  assert.strictEqual(r.score, 15 * quiz.pointsPerQuestion)
  assert.strictEqual(r.passed, r.score >= quiz.passingScore)
  const again = ok(call('submitExam', { code: ex.code, answers: {}, reason: 'manual' }), 'reenvío').result
  assert.strictEqual(again.score, r.score, 'el reenvío no debe cambiar el resultado')
  const again2 = ok(call('getExam', { code: ex.code }), 'getExam final')
  assert.strictEqual(again2.submitted, true)
  const ss = [...sheets.values()][0]
  assert.strictEqual(ss.Intentos.length, 2) // cabecera + 1
  assert.strictEqual(ss.Detalle.length, 1 + quiz.questionsPerExam)
})

t('entrega tardía: se ignoran las respuestas nuevas y se usa lo guardado a tiempo', () => {
  const e2 = ok(call('startExam', { quizId: quiz.id, name: '=HYPERLINK("x")' }), 'start2')
  const q0 = e2.questions[0]
  ok(call('saveProgress', { code: e2.code, answers: { [q0.id]: q0.options[0].id } }), 'progress2')
  const f = [...files.values()].find(x => x.name === e2.code + '.json')
  const d = JSON.parse(f.content); d.expiresAt = new Date(Date.now() - 120000).toISOString(); f.content = JSON.stringify(d)
  const answers = {}; e2.questions.forEach(q => { answers[q.id] = q.options[0].id })
  const r = ok(call('submitExam', { code: e2.code, answers, reason: 'manual' }), 'late').result
  assert.strictEqual(r.reason, 'time_expired')
  assert.strictEqual(r.correctCount + r.incorrectCount, 1, 'solo cuenta la respuesta guardada a tiempo')
  const row = [...sheets.values()][0].Intentos.at(-1)
  assert.ok(String(row[3]).startsWith("'="), 'la fórmula debe quedar como texto')
})

let opTok
t('roles: operador solo ve los quizzes asignados y no puede editar', () => {
  fail(call('saveUser', { user: { username: 'op1', role: 'operator', quizIds: [] } }, adminTok), /necesita contraseña/, 'sin clave')
  ok(call('saveUser', { user: { username: 'op1', name: 'Operador 1', role: 'operator', quizIds: [], password: 'operador-123' } }, adminTok), 'crear op')
  opTok = ok(call('login', { username: 'op1', password: 'operador-123' }), 'login op').token
  assert.strictEqual(ok(call('adminListQuizzes', {}, opTok), 'list op').quizzes.length, 0)
  assert.strictEqual(ok(call('listAttempts', {}, opTok), 'attempts op').attempts.length, 0)
  fail(call('exportAttempts', { quizId: quiz.id }, opTok), /Sin acceso/, 'export sin acceso')
  fail(call('saveQuiz', { quiz }, opTok), /administrador/, 'op guarda')
  fail(call('listUsers', {}, opTok), /administrador/, 'op lista usuarios')
  ok(call('saveUser', { user: { username: 'op1', name: 'Operador 1', role: 'operator', quizIds: [quiz.id] } }, adminTok), 'asignar quiz')
  assert.strictEqual(ok(call('adminListQuizzes', {}, opTok), 'list op 2').quizzes.length, 1)
  assert.strictEqual(ok(call('listAttempts', {}, opTok), 'attempts op 2').attempts.length, 2)
  const exp = ok(call('exportAttempts', { quizId: quiz.id }, opTok), 'export')
  assert.strictEqual(exp.attempts.length, 2)
  assert.strictEqual(exp.details.length, 2 * quiz.questionsPerExam)
})

t('usuarios: no se puede dejar el sistema sin admin ni auto-degradarse', () => {
  fail(call('saveUser', { user: { username: 'admin', role: 'operator', quizIds: [] } }, adminTok), /al menos un administrador|propio acceso/, 'degradar')
  fail(call('deleteUser', { username: 'admin' }, adminTok), /a ti mismo/, 'borrarse')
  ok(call('saveUser', { user: { username: 'op1', role: 'operator', quizIds: [], active: false } }, adminTok), 'desactivar')
  fail(call('adminListQuizzes', {}, opTok), /desactivado/, 'sesión de usuario desactivado')
  fail(call('login', { username: 'op1', password: 'operador-123' }), /incorrectos/, 'login desactivado')
})

t('changePassword y logout', () => {
  fail(call('changePassword', { oldPassword: 'x', newPassword: 'nueva-clave-9' }, adminTok), /no coincide/, 'clave actual mala')
  ok(call('changePassword', { oldPassword: 'clave-segura-1', newPassword: 'nueva-clave-9' }, adminTok), 'cambio')
  ok(call('logout', {}, adminTok), 'logout')
  fail(call('me', {}, adminTok), /Sesión/, 'token cerrado')
  adminTok = ok(call('login', { username: 'admin', password: 'nueva-clave-9' }), 'login nuevo').token
})

t('modo interview: preguntas abiertas con respuestas de texto', () => {
  // Quiz entrevista: preguntas abiertas con guía del evaluador (nunca sale al candidato)
  const iq = {
    id: 'entrevista', title: 'Entrevista Data Engineer', entity: 'Test', mode: 'interview',
    timeLimitMinutes: 60, timePerQuestionSeconds: 120, questionsPerExam: 2,
    pointsPerQuestion: 1, passingScore: 0, published: true,
    questions: [
      { id: 'iq1', type: 'open', prompt: '¿Cómo optimizarías un pipeline?', expectedAnswer: 'broadcast join...', concept: 'Spark', probes: [{ when: 'si no mide', question: '¿cómo mediste?', expect: 'métricas' }], redFlags: ['no mide'], reference: 'shuffle...', options: [], isPinned: true, fixedPosition: 1 },
      { id: 'iq2', type: 'open', prompt: '¿Qué es idempotencia?', expectedAnswer: 'correr 2 veces = mismo resultado', options: [], isPinned: true, fixedPosition: 2 },
    ],
  }
  const saved = ok(call('saveQuiz', { quiz: iq }, adminTok), 'save interview').quiz
  assert.strictEqual(saved.mode, 'interview')
  assert.strictEqual(saved.timePerQuestionSeconds, 120)
  assert.strictEqual(saved.questions[0].expectedAnswer, 'broadcast join...')

  // el candidato recibe la pregunta pero NO la guía de evaluación
  const it = ok(call('startExam', { quizId: 'entrevista', name: 'Candidato X' }), 'start interview')
  const json = JSON.stringify(it)
  assert.ok(!json.includes('expectedAnswer'), 'no filtró respuesta esperada')
  assert.ok(!json.includes('redFlags'), 'no filtró red flags')
  assert.ok(!json.includes('probes'), 'no filtró repreguntas')
  assert.strictEqual(it.questions[0].type, 'open')

  // guarda texto libre y lo recupera al retomar
  ok(call('saveProgress', { code: it.code, answers: { iq1: 'Usaría broadcast join y cachearía el DF', iq2: '   ' } }), 'save text')
  const resumed = ok(call('getExam', { code: it.code }), 'resume interview')
  assert.strictEqual(resumed.answers.iq1, 'Usaría broadcast join y cachearía el DF')
  assert.ok(!('iq2' in resumed.answers), 'texto vacío no se guarda')

  // señales anti-trampas: se guardan, se devuelven al retomar y se acumulan al entregar
  ok(call('saveProgress', {
    code: it.code,
    answers: { iq1: 'Usaría broadcast join y cachearía el DF' },
    signals: [{ t: 1000, k: 'tabAway', q: 1 }, { t: 2000, k: 'paste', q: 1, v: '340' }],
    qTimes: { 1: 42000, 2: 5000, 99: 1 },
  }), 'save signals')
  const res2 = ok(call('getExam', { code: it.code }), 'resume con señales')
  assert.strictEqual(res2.signals.length, 2, 'señales guardadas')
  assert.strictEqual(res2.signals[1].v, '340')
  assert.strictEqual(res2.qTimes['1'], 42000, 'tiempo por pregunta')
  assert.ok(!('99' in res2.qTimes), 'pregunta fuera de rango descartada')

  // al entregar queda PENDIENTE de evaluación (sin aprobado/reprobado)
  // (el cliente manda el mapa completo de respuestas, igual que en modo examen)
  const res = ok(call('submitExam', {
    code: it.code,
    answers: { iq1: 'Usaría broadcast join y cachearía el DF', iq2: 'que correr dos veces da lo mismo' },
    reason: 'manual',
    signals: [{ t: 1000, k: 'tabAway', q: 1 }, { t: 2000, k: 'paste', q: 1, v: '340' }, { t: 3000, k: 'winAway', q: 2 }],
    qTimes: { 1: 42000, 2: 60000 },
  }), 'submit interview').result
  assert.strictEqual(res.mode, 'interview')
  assert.strictEqual(res.passed, false)
  assert.strictEqual(res.answeredCount, 2)
  const doc = ok(call('getAttemptDetail', { code: it.code }, adminTok), 'detalle intento').attempt
  assert.strictEqual(doc.signals.length, 3, 'señales fusionadas sin duplicar')
  assert.strictEqual(doc.signals[2].k, 'winAway')
  assert.strictEqual(doc.qTimes['2'], 60000)
  const row = [...sheets.values()][0].Intentos.at(-1)
  assert.strictEqual(row[9], 'PENDIENTE')
  const detail = [...sheets.values()][0].Detalle.at(-1)
  assert.strictEqual(detail[6], 'que correr dos veces da lo mismo', 'la respuesta de texto llega a la hoja')
  assert.strictEqual(detail[8], 'abierta')
  ok(call('setPublished', { id: 'entrevista', published: false }, adminTok), 'despublicar entrevista')
  ok(call('deleteQuiz', { id: 'entrevista' }, adminTok), 'borrar entrevista')
})

t('invites: enlace de candidato de un solo intento + noBack', () => {
  // Quiz con noBack publicado
  ok(call('saveQuiz', { quiz: { ...quiz, published: true, noBack: true } }, adminTok), 'save noBack')
  ok(call('setPublished', { id: quiz.id, published: true }, adminTok), 'publicar')

  // El admin genera el enlace con el nombre ya dentro
  const inv = ok(call('createInvite', { quizId: quiz.id, name: 'Candidato Invitado' }, adminTok), 'crear invite').invite
  assert.ok(/^[A-Z0-9]{16}$/.test(inv.token), 'token de 16 caracteres')
  assert.strictEqual(inv.name, 'Candidato Invitado')
  fail(call('createInvite', { quizId: quiz.id, name: 'Candidato Invitado' }), /[Ss]esi[óo]n|token/, 'invite requiere sesión')
  fail(call('openInvite', { iv: 'XXXX' }), /v[áa]lido/, 'token corto rechazado')
  fail(call('openInvite', { iv: 'ZZZZZZZZZZZZZZZZ' }), /disponible/, 'token inexistente rechazado')

  // Primer acceso crea el intento con el nombre del invite y noBack llega al meta
  const p1 = ok(call('openInvite', { iv: inv.token }), 'abrir invite')
  assert.strictEqual(p1.name, 'Candidato Invitado')
  assert.strictEqual(p1.submitted, false)
  assert.strictEqual(p1.quiz.noBack, true, 'noBack llega al payload del intento')
  assert.ok(p1.questions.length > 0)

  // Reabrir el mismo enlace retoma el MISMO intento (el tiempo siguió corriendo)
  const p2 = ok(call('openInvite', { iv: inv.token }), 'reabrir invite')
  assert.strictEqual(p2.code, p1.code, 'mismo código de intento')
  assert.strictEqual(p2.submitted, false)

  // Al entregar, el enlace deja de servir: devuelve submitted:true con el motivo
  ok(call('submitExam', { code: p1.code, answers: {}, reason: 'manual' }), 'entregar')
  const p3 = ok(call('openInvite', { iv: inv.token }), 'invite tras entregar')
  assert.strictEqual(p3.submitted, true, 'ya no puede re-entrar')
  assert.ok(p3.result, 'devuelve el resultado para el aviso')

  ok(call('setPublished', { id: quiz.id, published: false }, adminTok), 'despublicar para limpieza')
})

t('evaluación IA: cola → trigger → persistencia (modelo mockeado)', () => {
  propsStore.GROQ_API_KEY = 'gsk-test'
  const iq = {
    id: 'iqtest', title: 'Entrevista eval', entity: 'Test', mode: 'interview',
    timeLimitMinutes: 30, timePerQuestionSeconds: 60, questionsPerExam: 2,
    pointsPerQuestion: 1, passingScore: 0, published: true,
    questions: [
      { id: 'q1', type: 'open', prompt: '¿Pipeline lento?', expectedAnswer: 'broadcast join y cache', concept: 'Spark', redFlags: ['no mide'], options: [], isPinned: true, fixedPosition: 1 },
      { id: 'q2', type: 'open', prompt: '¿Idempotencia?', expectedAnswer: 'mismo resultado al repetir', options: [], isPinned: true, fixedPosition: 2 },
    ],
  }
  ok(call('saveQuiz', { quiz: iq }, adminTok), 'save quiz eval')

  const models = ok(call('evalModels', {}, adminTok), 'evalModels').models
  assert.ok(models.some(m => m.id === 'groq/openai/gpt-oss-120b' && m.configured), 'modelo listado como configurado')

  const code1 = ok(call('startExam', { quizId: 'iqtest', name: 'Candidata A' }), 'start').code
  ok(call('submitExam', { code: code1, answers: { q1: 'usaría broadcast join y cache', q2: 'repetir da lo mismo' }, reason: 'manual' }), 'submit')

  fail(call('evaluateAttempt', { code: code1, modelId: 'groq/openai/gpt-oss-120b' }), /Sesión/, 'eval requiere sesión')
  const q1 = ok(call('evaluateAttempt', { code: code1, modelId: 'groq/openai/gpt-oss-120b' }, adminTok), 'encolar')
  assert.strictEqual(q1.queued, true)
  assert.strictEqual(q1.position, 1)
  const st1 = ok(call('evalStatus', { code: code1 }, adminTok), 'status').pending
  assert.strictEqual(st1[0].position, 1, 'posición 1 en cola')
  const dup = ok(call('evaluateAttempt', { code: code1, modelId: 'groq/openai/gpt-oss-120b' }, adminTok), 're-encolar')
  assert.strictEqual(dup.queued, true, 'ya pendiente → no duplica')

  groqReply = { nivel: 'mid', recomendacion: 'avanzar con dudas', resumenCorto: 'resumen', reporteReclutador: 'rep', sospechaApoyo: 'ninguna', porPregunta: [{ n: 1, veredicto: 'correcta', nota: 'bien', senior: true }] }
  groqCalls = []
  api.processEvalQueue()
  const doc1 = ok(call('getAttemptDetail', { code: code1 }, adminTok), 'detalle').attempt
  const ev = doc1.evaluations['groq/openai/gpt-oss-120b']
  assert.strictEqual(ev.status, 'ok')
  assert.strictEqual(ev.nivel, 'mid')
  assert.strictEqual(ev.porPregunta.length, 2, 'completitud: rellena la pregunta sin veredicto')
  assert.strictEqual(ev.porPregunta[1].veredicto, 'sin respuesta')
  assert.strictEqual(groqCalls.length, 1, 'una llamada al modelo')
  const sent = groqCalls[0].payload
  assert.strictEqual(sent.model, 'openai/gpt-oss-120b')
  assert.strictEqual(sent.max_completion_tokens, 3000)
  assert.ok(sent.messages[1].content.includes('broadcast join'), 'prompt lleva la respuesta')
  assert.ok(sent.messages[1].content.includes('Esperado (senior)'), 'prompt lleva la guía')

  const tabs = [...sheets.values()][0]
  assert.strictEqual(tabs.Evaluaciones.length, 2, 'fila en hoja Evaluaciones')
  assert.strictEqual(tabs.Evaluaciones[1][4], 'mid')
  const row = tabs.Intentos.find(r => r[0] === code1)
  assert.strictEqual(row[15], 'mid · avanzar con dudas', 'Veredicto IA en Intentos')

  // Cooldown: re-evaluar de inmediato queda en cola porque EVAL_LAST_groq es reciente
  ok(call('evaluateAttempt', { code: code1, modelId: 'groq/openai/gpt-oss-120b', retry: true }, adminTok), 're-eval')
  api.processEvalQueue()
  assert.strictEqual(ok(call('evalStatus', { code: code1 }, adminTok)).pending.length, 1, 'cooldown la deja en cola')
  propsStore.EVAL_LAST_groq = '0'
  api.processEvalQueue()
  assert.strictEqual(ok(call('getAttemptDetail', { code: code1 }, adminTok)).attempt.evaluations['groq/openai/gpt-oss-120b'].status, 'ok')

  // Tope de cola: 3 pendientes → el cuarto rebota
  const extras = []
  for (let i = 0; i < 3; i++) {
    const c = ok(call('startExam', { quizId: 'iqtest', name: 'Cand ' + i }), 'start ' + i).code
    ok(call('submitExam', { code: c, answers: {}, reason: 'manual' }), 'submit ' + i)
    ok(call('evaluateAttempt', { code: c, modelId: 'groq/openai/gpt-oss-120b' }, adminTok), 'encolar ' + i)
    extras.push(c)
  }
  fail(call('evaluateAttempt', { code: code1, modelId: 'groq/openai/gpt-oss-120b', retry: true }, adminTok), /llena/, 'cola llena rebota')

  fail(call('evaluateAttempt', { code: ex.code, modelId: 'groq/openai/gpt-oss-120b' }, adminTok), /entrevistas/, 'examen MCQ rechazado')

  // Vaciar la cola (cada procesamiento activa cooldown → se fuerza)
  for (let i = 0; i < 4; i++) { propsStore.EVAL_LAST_groq = '0'; api.processEvalQueue() }
  assert.strictEqual(ok(call('evalStatus', { code: code1 }, adminTok)).queueSize, 0, 'cola vacía')

  ok(call('deleteQuiz', { id: 'iqtest' }, adminTok), 'limpieza')
})

t('compactEvalPrompt_: recorta guía, nunca respuestas', () => {
  const doc = {
    name: 'X', quizTitle: 'Q', snapshot: [
      { id: 'a', type: 'open', concept: 'C1', prompt: '¿preg?', expectedAnswer: 'x'.repeat(900), answers: {} },
    ], answers: { a: 'mi respuesta literal' }, signals: [], qTimes: {},
  }
  const md = api.buildEvalPrompt_(doc)
  assert.ok(md.includes('**Pregunta:** ¿preg?') && md.includes('mi respuesta literal'))
  const c = api.compactEvalPrompt_(md)
  assert.ok(!c.includes('**Pregunta:**'), 'quita línea Pregunta')
  assert.ok(c.includes('…'), 'trunca Esperado >700')
  assert.ok(c.includes('mi respuesta literal'), 'respuesta intacta')
})

/* ── Tipos nuevos: multi (varias correctas) y group (sub-ítems) ── */
const oid = n => 'aaaaaaaa-0000-4000-8000-0000000000' + String(n).padStart(2, '0')
const aiQuiz = {
  id: 'ai901-test', title: 'AI-901 prueba tipos', entity: 'Test',
  timeLimitMinutes: 10, questionsPerExam: 3, pointsPerQuestion: 1, passingScore: 3, published: true,
  questions: [
    { id: oid(1), prompt: 'mcq', explanation: '', isPinned: false, fixedPosition: null,
      options: [{ id: oid(11), label: 'A', isCorrect: true }, { id: oid(12), label: 'B', isCorrect: false }] },
    { id: oid(2), type: 'multi', prompt: 'elige 2', explanation: '', isPinned: false, fixedPosition: null,
      options: [{ id: oid(21), label: 'A', isCorrect: true }, { id: oid(22), label: 'B', isCorrect: false }, { id: oid(23), label: 'C', isCorrect: true }] },
    { id: oid(3), type: 'group', prompt: 'Yes/No', explanation: '', isPinned: false, fixedPosition: null, options: [],
      items: [
        { id: oid(31), text: 's1', options: [{ id: oid(311), label: 'Yes', isCorrect: true }, { id: oid(312), label: 'No', isCorrect: false }] },
        { id: oid(32), text: 's2', options: [{ id: oid(321), label: 'Yes', isCorrect: false }, { id: oid(322), label: 'No', isCorrect: true }] },
      ] },
  ],
}
let aiQz, aiEx
t('multi/group: saveQuiz valida y normaliza los tipos', () => {
  const probe = (id, fn) => { const p = JSON.parse(JSON.stringify(aiQuiz)); p.id = id; fn(p); return p }
  ok(call('saveQuiz', { quiz: probe('probe-multi-ok', p => { p.published = false }) }, adminTok), 'multi con 2 correctas OK')
  fail(call('saveQuiz', { quiz: probe('probe-multi-1', p => { p.questions[1].options[0].isCorrect = false }) }, adminTok), /al menos 2/, 'multi con 1 correcta')
  fail(call('saveQuiz', { quiz: probe('probe-item-0', p => { p.questions[2].items[0].options[0].isCorrect = false }) }, adminTok), /1 opción correcta/, 'ítem sin correcta')
  aiQz = ok(call('saveQuiz', { quiz: aiQuiz }, adminTok), 'saveQuiz ai').quiz
  assert.strictEqual(aiQz.questions[1].type, 'multi')
  assert.strictEqual(aiQz.questions[2].type, 'group')
  assert.strictEqual(aiQz.questions[2].items.length, 2)
})

t('multi/group: startExam no filtra isCorrect en items ni opciones', () => {
  aiEx = ok(call('startExam', { quizId: aiQz.id, name: 'Test AI' }), 'start ai')
  assert.strictEqual(aiEx.questions.length, 3)
  assert.ok(!JSON.stringify(aiEx.questions).includes('isCorrect'), 'sin isCorrect')
  const gq = aiEx.questions.find(q => q.type === 'group')
  assert.ok(gq && gq.items.length === 2 && gq.items[0].options.length === 2, 'items seguros')
})

t('multi/group: calificación todo-o-nada por pregunta', () => {
  const doc = JSON.parse([...files.values()].find(f => f.name === aiEx.code + '.json').content)
  const mcqQ = doc.snapshot.find(q => !q.type || q.type === 'mcq')
  const mulQ = doc.snapshot.find(q => q.type === 'multi')
  const grpQ = doc.snapshot.find(q => q.type === 'group')
  assert.strictEqual(doc.maxScore, 3, '3 preguntas × 1 pt')
  const answers = {}
  answers[mcqQ.id] = mcqQ.options.find(o => o.isCorrect).id                    // +1
  answers[mulQ.id] = mulQ.options.filter(o => o.isCorrect).map(o => o.id).join(',') // +1 (todas las correctas)
  const [i1, i2] = grpQ.items
  answers[grpQ.id] = [i1.id + ':' + i1.options.find(o => o.isCorrect).id,
                      i2.id + ':' + i2.options.find(o => !o.isCorrect).id].join(',') // +0 (1 ítem mal = todo mal)
  const r = ok(call('submitExam', { code: aiEx.code, answers, reason: 'manual' }), 'submit ai').result
  assert.strictEqual(r.maxScore, 3)
  assert.strictEqual(r.score, 2)
  assert.strictEqual(r.correctCount, 2)
  assert.strictEqual(r.incorrectCount, 1, 'group con 1 ítem mal cuenta incorrecta entera')
  assert.strictEqual(r.unansweredCount, 0)
})

t('multi/group: acierto total da el punto; parcial o vacío no', () => {
  const e2 = ok(call('startExam', { quizId: aiQz.id, name: 'Test AI 2' }), 'start ai2')
  const doc = JSON.parse([...files.values()].find(f => f.name === e2.code + '.json').content)
  const mulQ = doc.snapshot.find(q => q.type === 'multi')
  const grpQ = doc.snapshot.find(q => q.type === 'group')
  const answers = {}
  // multi: 1 correcta + 1 incorrecta → no es el conjunto exacto → incorrecta
  answers[mulQ.id] = [mulQ.options.find(o => o.isCorrect).id, mulQ.options.find(o => !o.isCorrect).id].join(',')
  // group: TODOS los ítems bien → +1
  answers[grpQ.id] = grpQ.items.map(it => it.id + ':' + it.options.find(o => o.isCorrect).id).join(',')
  const r = ok(call('submitExam', { code: e2.code, answers, reason: 'manual' }), 'submit ai2').result
  assert.strictEqual(r.correctCount, 1, 'solo el group completo suma')
  assert.strictEqual(r.incorrectCount, 1, 'multi con un pick mal cuenta incorrecta')
  assert.strictEqual(r.unansweredCount, 1, 'mcq sin responder')
  ok(call('setPublished', { id: aiQz.id, published: false }, adminTok), 'despublicar ai')
  ok(call('deleteQuiz', { id: aiQz.id }, adminTok), 'delete ai')
  ok(call('deleteQuiz', { id: 'probe-multi-ok' }, adminTok), 'delete probe')
})

t('deleteQuiz / setPublished', () => {
  const un = ok(call('setPublished', { id: quiz.id, published: false }, adminTok), 'despublicar').quiz
  assert.strictEqual(un.published, false)
  assert.strictEqual(ok(call('listQuizzes'), 'list').quizzes.length, 0)
  fail(call('startExam', { quizId: quiz.id, name: 'Ana' }), /no disponible/, 'quiz no publicado')
  ok(call('deleteQuiz', { id: quiz.id }, adminTok), 'delete')
  assert.strictEqual(ok(call('adminListQuizzes', {}, adminTok), 'list').quizzes.length, 0)
})

console.log(`\n${passed} pruebas OK`)
