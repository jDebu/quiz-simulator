/**
 * Simulador CAS · Base de datos en Google Drive (Apps Script)
 * ───────────────────────────────────────────────────────────
 * Reemplaza a Supabase. Todo vive en TU Drive y el script corre con TU cuenta:
 *
 *   Quiz Simulator/
 *     index.json                lista liviana de quizzes (la lee la pantalla de inicio)
 *     usuarios.json             admins y operadores (contraseñas con sal + hash, nunca en claro)
 *     quizzes/<id>.json         quiz + banco de preguntas CON la clave de respuestas (nunca sale al postulante)
 *     intentos/<CODIGO>.json    un intento por postulante: preguntas sorteadas, respuestas y resultado
 *     Resultados (hoja)         pestañas «Intentos» (1 fila por intento) y «Detalle» (1 fila por pregunta)
 *
 * Instalación (una sola vez):
 *   1. script.google.com → Proyecto nuevo → pega este archivo.
 *   2. Configuración del proyecto → Propiedades de la secuencia de comandos:
 *        ADMIN_USER       usuario del primer admin (por defecto «admin»)
 *        ADMIN_PASSWORD   contraseña inicial (8+ caracteres). Bórrala después de entrar.
 *   3. Ejecuta setup() y acepta los permisos. Crea la carpeta, la hoja y el primer admin.
 *   4. Implementar → Nueva implementación → Aplicación web:
 *        Ejecutar como: Yo · Quién tiene acceso: Cualquier persona. Copia la URL en VITE_QUIZ_API_URL.
 *   Cada vez que cambies este archivo: Implementar → Administrar → Editar → Nueva versión.
 *
 * Roles:
 *   admin     todo: quizzes, preguntas, usuarios, resultados.
 *   operator  solo VER los quizzes que le asignes y los resultados de esos quizzes.
 */

const CFG = {
  FOLDER_NAME: 'Quiz Simulator',
  SHEET_NAME: 'Resultados',
  TZ: 'America/Lima',
  SESSION_SECONDS: 6 * 3600,          // máximo que permite CacheService
  GRACE_MS: 30 * 1000,                // margen de red al entregar
  HASH_ROUNDS: 300,
  MAX_QUESTIONS: 1000,
  MAX_OPTIONS: 6,
  MAX_QUIZZES: 200,
  CODE_CHARS: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', // sin 0/O/1/I para dictarlo sin confusión
  ID_RE: /^[A-Za-z0-9_-]{1,64}$/,
  CODE_RE: /^[A-Z2-9]{4}-[A-Z2-9]{4}$/,
  USER_RE: /^[a-z0-9._-]{3,32}$/,
  ROLES: ['admin', 'operator'],
}

const ATTEMPT_HEADERS = ['Código', 'Inicio', 'Entrega', 'Nombre', 'QuizId', 'Quiz', 'Puntaje', 'Máximo', 'Mínimo', 'Aprobado', 'Correctas', 'Incorrectas', 'Sin responder', 'Motivo', 'Minutos', 'Veredicto IA']
const DETAIL_HEADERS = ['Código', 'Nombre', 'QuizId', 'N°', 'PreguntaId', 'Pregunta', 'Respuesta', 'Correcta', 'Resultado']
const EVAL_HEADERS = ['Código', 'Nombre', 'QuizId', 'Modelo', 'Nivel', 'Recomendación', 'Resumen', 'Sospecha apoyo', 'Evaluado']

/* ── Evaluación IA: registro de proveedores ──
 * Cada modelo declara su endpoint, la Script Property con su key, cuánto
 * esperar entre llamadas (cooldown por TPM del tier) y si aplica la
 * compactación profunda del prompt (solo la necesita Groq free tier).
 * Para agregar otro modelo: una entrada aquí + su key en Script Properties. */
const EVAL_MODELS = {
  'groq/openai/gpt-oss-120b': {
    label: 'Groq · gpt-oss-120b',
    provider: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-120b',
    keyProp: 'GROQ_API_KEY',
    maxCompletionTokens: 3000,
    cooldownS: 65,
    deep: true,                    // tokenizer de Groq infla ~40% → pasada 2
    promptBudgetChars: 20000,      // chars/4 ≤ ~5000 tok o200k ≈ <8k en Groq
  },
}
const EVAL_QUEUE_MAX = 3           // anti-saturación: a lo más 3 pendientes
const EVAL_SYSTEM_PROMPT = 'Eres un evaluador técnico senior. Evalúas entrevistas con preguntas abiertas.\n' +
  'Recibirás: por cada pregunta, la guía (respuesta esperada senior, red flags, buenas señales),\n' +
  'la respuesta literal del candidato, el tiempo que estuvo en esa pregunta y señales de comportamiento.\n\n' +
  'Reglas:\n' +
  '- Evalúa contra la guía, no contra "suena bien". Una respuesta honesta ("no lo he usado") vale más que humo genérico.\n' +
  '- Respuesta vacía o de menos de ~10 palabras → veredicto "sin respuesta"; no penalices el estilo por eso.\n' +
  '- sospechaApoyo: cruza señales (pegados, foco de ventana perdido, cambios de pestaña) con el estilo\n' +
  '  (texto muy pulido en tiempo muy corto, vocabulario genérico sin ejemplos propios). Sé conservador:\n' +
  '  sospechar no es probar — reporta el nivel y la evidencia.\n' +
  '- resumenCorto: 2-3 frases estilo «Sobre X: lo veo como …», máx 450 caracteres, para mandar por chat.\n' +
  '- reporteReclutador: markdown con secciones **Fortalezas**, **Puntos por reforzar**, **Conclusión**\n' +
  '  (nivel + recomendación), en español, directo, sin relleno.\n' +
  '- porPregunta: un item POR CADA pregunta numerada del documento (no omitas ninguna).\n\n' +
  'Devuelve SOLO un JSON con esta forma exacta:\n' +
  '{\n' +
  '  "nivel": "junior" | "mid" | "semi-senior" | "senior" | "no-evaluable",\n' +
  '  "recomendacion": "avanzar" | "avanzar con dudas" | "no avanzar",\n' +
  '  "resumenCorto": "string",\n' +
  '  "reporteReclutador": "string (markdown)",\n' +
  '  "sospechaApoyo": "ninguna" | "leve" | "alta",\n' +
  '  "evidenciaSospecha": "string — por qué, citando señales concretas",\n' +
  '  "porPregunta": [ { "n": 1, "veredicto": "correcta" | "parcial" | "incorrecta" | "sin respuesta",\n' +
  '                     "nota": "string", "senior": true } ]\n' +
  '}'

/* ═════════ Configuración inicial (ejecutar a mano) ═════════ */

function setup() {
  const p = props_()
  let root
  const saved = p.getProperty('FOLDER_ID')
  if (saved) { try { root = DriveApp.getFolderById(saved) } catch (_) { root = null } }
  if (!root) {
    root = getOrCreate_(DriveApp.getRootFolder(), CFG.FOLDER_NAME)
    p.setProperty('FOLDER_ID', root.getId())
  }
  getOrCreate_(root, 'quizzes')
  getOrCreate_(root, 'intentos')
  getOrCreate_(root, 'eval_queue')
  if (!p.getProperty('PEPPER')) p.setProperty('PEPPER', Utilities.getUuid() + Utilities.getUuid())

  if (!p.getProperty('SHEET_ID')) {
    const ss = SpreadsheetApp.create(CFG.SHEET_NAME)
    DriveApp.getFileById(ss.getId()).moveTo(root)
    p.setProperty('SHEET_ID', ss.getId())
  }
  sheet_('Intentos', ATTEMPT_HEADERS)
  sheet_('Detalle', DETAIL_HEADERS)

  if (!readJson_(root, 'usuarios.json')) {
    const pw = p.getProperty('ADMIN_PASSWORD')
    if (!pw || pw.length < 8) throw new Error('Define la propiedad ADMIN_PASSWORD (8+ caracteres) y vuelve a ejecutar setup()')
    const username = (p.getProperty('ADMIN_USER') || 'admin').toLowerCase()
    if (!CFG.USER_RE.test(username)) throw new Error('ADMIN_USER inválido (3-32: letras minúsculas, números . _ -)')
    writeJson_(root, 'usuarios.json', { users: [newUser_(username, 'Administrador', 'admin', pw, [])] })
    Logger.log('Admin «' + username + '» creado. Borra la propiedad ADMIN_PASSWORD.')
  }
  if (!readJson_(root, 'index.json')) writeJson_(root, 'index.json', { quizzes: [] })
  Logger.log('Listo · carpeta: ' + root.getUrl())
  Logger.log('Resultados: ' + SpreadsheetApp.openById(p.getProperty('SHEET_ID')).getUrl())
}

/* ═════════ Web app ═════════ */

function doGet(e) {
  const a = (e && e.parameter && e.parameter.action) || ''
  try {
    if (a === 'listQuizzes') return json_({ ok: true, quizzes: listPublic_() })
  } catch (err) { return json_({ ok: false, error: msg_(err) }) }
  return json_({ ok: true, service: 'quiz-db', v: 1 })
}

const PUBLIC_ = {
  listQuizzes: function () { return { quizzes: listPublic_() } },
  login: function (b) { return login_(b) },
  startExam: function (b) { return startExam_(b) },
  getExam: function (b) { return getExam_(b) },
  saveProgress: function (b) { return saveProgress_(b) },
  submitExam: function (b) { return submitExam_(b) },
  openInvite: function (b) { return openInvite_(b) },
}

const SESSION_ = {
  me: function (b, u) { return { user: pubUser_(u) } },
  logout: function (b, u, token) { CacheService.getScriptCache().remove('s_' + token); return {} },
  changePassword: function (b, u) { return changePassword_(b, u) },
  adminListQuizzes: function (b, u) { return { quizzes: adminListQuizzes_(u) } },
  listAttempts: function (b, u) { return { attempts: listAttempts_(b, u) } },
  exportAttempts: function (b, u) { return exportAttempts_(b, u) },
  getAttemptDetail: function (b, u) { return getAttemptDetail_(b, u) },
  evaluateAttempt: function (b, u) { return evaluateAttempt_(b, u) },
  evalStatus: function (b, u) { return evalStatus_(b, u) },
  evalModels: function () { return { models: evalModelList_() } },
  createInvite: function (b) { return createInvite_(b) },
}

const ADMIN_ = {
  saveQuiz: function (b) { return { quiz: saveQuiz_(b.quiz, b.baseVersion) } },
  deleteQuiz: function (b) { return deleteQuiz_(b.id) },
  setPublished: function (b) { return { quiz: setPublished_(b.id, b.published) } },
  listUsers: function () { return { users: readUsers_().map(pubUser_) } },
  saveUser: function (b, u) { return { user: saveUser_(b.user, u) } },
  deleteUser: function (b, u) { return deleteUser_(b.username, u) },
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents)
    const action = String(body.action || '')
    let out
    if (Object.prototype.hasOwnProperty.call(PUBLIC_, action)) {
      out = PUBLIC_[action](body)
    } else if (Object.prototype.hasOwnProperty.call(SESSION_, action) || Object.prototype.hasOwnProperty.call(ADMIN_, action)) {
      const user = sessionUser_(body.token)
      if (Object.prototype.hasOwnProperty.call(ADMIN_, action)) {
        if (user.role !== 'admin') throw new Error('Solo un administrador puede hacer esto')
        out = ADMIN_[action](body, user)
      } else {
        out = SESSION_[action](body, user, body.token)
      }
    } else {
      throw new Error('Acción desconocida')
    }
    out = out || {}
    out.ok = true
    return json_(out)
  } catch (err) {
    return json_({ ok: false, error: msg_(err) })
  }
}

/* ═════════ Usuarios y sesiones ═════════ */

function login_(b) {
  const username = String(b.username || '').trim().toLowerCase()
  const password = String(b.password || '')
  const cache = CacheService.getScriptCache()
  const fk = 'f_' + username
  if (Number(cache.get(fk) || 0) >= 6) throw new Error('Demasiados intentos. Espera 10 minutos.')
  const user = readUsers_().filter(function (u) { return u.username === username })[0]
  // Se calcula el hash aunque el usuario no exista, para no revelar qué usuarios hay por el tiempo de respuesta
  const h = hash_(password, user ? user.salt : 'x')
  if (!user || !user.active || h !== user.hash) {
    cache.put(fk, String(Number(cache.get(fk) || 0) + 1), 600)
    throw new Error('Usuario o contraseña incorrectos')
  }
  cache.remove(fk)
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '')
  cache.put('s_' + token, user.username, CFG.SESSION_SECONDS)
  return { token: token, user: pubUser_(user) }
}

function sessionUser_(token) {
  const name = token ? CacheService.getScriptCache().get('s_' + String(token)) : null
  if (!name) throw new Error('Sesión expirada. Vuelve a iniciar sesión.')
  const user = readUsers_().filter(function (u) { return u.username === name })[0]
  if (!user || !user.active) throw new Error('Usuario desactivado')
  return user
}

function changePassword_(b, u) {
  const nw = String(b.newPassword || '')
  if (nw.length < 8) throw new Error('La contraseña nueva debe tener 8+ caracteres')
  if (hash_(String(b.oldPassword || ''), u.salt) !== u.hash) throw new Error('La contraseña actual no coincide')
  withLock_(function () {
    const users = readUsers_()
    const t = users.filter(function (x) { return x.username === u.username })[0]
    const fresh = newUser_(t.username, t.name, t.role, nw, t.quizIds)
    t.salt = fresh.salt; t.hash = fresh.hash
    writeUsers_(users)
  })
  return {}
}

function saveUser_(d, me) {
  if (!d || typeof d !== 'object') throw new Error('Usuario inválido')
  const username = String(d.username || '').trim().toLowerCase()
  if (!CFG.USER_RE.test(username)) throw new Error('Usuario: 3-32 caracteres (minúsculas, números . _ -)')
  const role = String(d.role || '')
  if (CFG.ROLES.indexOf(role) < 0) throw new Error('Rol inválido')
  const name = String(d.name || username).trim().slice(0, 60)
  const active = d.active !== false
  const ids = (Array.isArray(d.quizIds) ? d.quizIds : []).map(String).filter(function (x) { return CFG.ID_RE.test(x) }).slice(0, CFG.MAX_QUIZZES)
  const pw = d.password ? String(d.password) : ''
  if (pw && pw.length < 8) throw new Error('La contraseña debe tener 8+ caracteres')

  return withLock_(function () {
    const users = readUsers_()
    const cur = users.filter(function (x) { return x.username === username })[0]
    if (!cur && !pw) throw new Error('Un usuario nuevo necesita contraseña')
    const next = cur || newUser_(username, name, role, pw, ids)
    if (cur) {
      cur.name = name; cur.role = role; cur.active = active; cur.quizIds = role === 'admin' ? [] : ids
      if (pw) { const f = newUser_(username, name, role, pw, ids); cur.salt = f.salt; cur.hash = f.hash }
    } else {
      next.active = active
      users.push(next)
    }
    const admins = users.filter(function (x) { return x.role === 'admin' && x.active })
    if (!admins.length) throw new Error('Debe quedar al menos un administrador activo')
    if (username === me.username && (role !== 'admin' || !active)) throw new Error('No puedes quitarte tu propio acceso de administrador')
    writeUsers_(users)
    return pubUser_(cur || next)
  })
}

function deleteUser_(username, me) {
  username = String(username || '').toLowerCase()
  if (username === me.username) throw new Error('No puedes eliminarte a ti mismo')
  withLock_(function () {
    const users = readUsers_()
    const left = users.filter(function (x) { return x.username !== username })
    if (left.length === users.length) throw new Error('Usuario no encontrado')
    if (!left.some(function (x) { return x.role === 'admin' && x.active })) throw new Error('Debe quedar al menos un administrador activo')
    writeUsers_(left)
  })
  return {}
}

function newUser_(username, name, role, password, quizIds) {
  const salt = Utilities.getUuid()
  return { username: username, name: name, role: role, active: true, quizIds: role === 'admin' ? [] : quizIds, salt: salt, hash: hash_(password, salt) }
}

function hash_(password, salt) {
  const pepper = props_().getProperty('PEPPER') || ''
  let h = salt + '|' + password + '|' + pepper
  for (let i = 0; i < CFG.HASH_ROUNDS; i++) h = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt))
  return h
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2) }).join('')
}

function pubUser_(u) {
  return { username: u.username, name: u.name, role: u.role, active: u.active !== false, quizIds: u.quizIds || [] }
}

function readUsers_() {
  const cache = CacheService.getScriptCache()
  const hit = cache.get('users')
  if (hit) { try { return JSON.parse(hit) } catch (_) { /* sigue */ } }
  const d = readJson_(root_(), 'usuarios.json')
  const users = d && Array.isArray(d.users) ? d.users : []
  try { cache.put('users', JSON.stringify(users), 300) } catch (_) { /* no cabe */ }
  return users
}

function writeUsers_(users) {
  writeJson_(root_(), 'usuarios.json', { users: users })
  CacheService.getScriptCache().remove('users')
}

function canSee_(user, quizId) {
  return user.role === 'admin' || (user.quizIds || []).indexOf(quizId) >= 0
}

/* ═════════ Quizzes ═════════ */

function summary_(q) {
  return {
    id: q.id, title: q.title, entity: q.entity, mode: q.mode || 'exam', timeLimitMinutes: q.timeLimitMinutes,
    questionsPerExam: q.questionsPerExam, pointsPerQuestion: q.pointsPerQuestion, passingScore: q.passingScore,
    published: !!q.published, questionCount: q.questions.length, version: q.version, updatedAt: q.updatedAt,
  }
}

function readIndex_() {
  const cache = CacheService.getScriptCache()
  const hit = cache.get('idx')
  if (hit) { try { return JSON.parse(hit) } catch (_) { /* sigue */ } }
  const d = readJson_(root_(), 'index.json')
  const list = d && Array.isArray(d.quizzes) ? d.quizzes : []
  try { cache.put('idx', JSON.stringify(list), 60) } catch (_) { /* no cabe */ }
  return list
}

function writeIndex_(list) {
  writeJson_(root_(), 'index.json', { quizzes: list })
  CacheService.getScriptCache().remove('idx')
}

function listPublic_() {
  return readIndex_().filter(function (s) { return s.published }).map(function (s) {
    return { id: s.id, title: s.title, entity: s.entity, mode: s.mode || 'exam', timeLimitMinutes: s.timeLimitMinutes, questionsPerExam: s.questionsPerExam,
             pointsPerQuestion: s.pointsPerQuestion, passingScore: s.passingScore, published: true }
  })
}

function readQuiz_(id) {
  if (!CFG.ID_RE.test(String(id))) return null
  return readJson_(sub_('quizzes'), id + '.json')
}

function adminListQuizzes_(user) {
  return readIndex_()
    .filter(function (s) { return canSee_(user, s.id) })
    .map(function (s) { return readQuiz_(s.id) })
    .filter(Boolean)
}

const str_ = function (v, max) { return String(v == null ? '' : v).trim().slice(0, max) }
const int_ = function (v, min, max, label) {
  const n = Math.floor(Number(v))
  if (!(n >= min && n <= max)) throw new Error(label + ': debe estar entre ' + min + ' y ' + max)
  return n
}

function cleanQuiz_(q) {
  if (!q || typeof q !== 'object') throw new Error('Quiz inválido')
  const id = q.id ? String(q.id) : Utilities.getUuid()
  if (!CFG.ID_RE.test(id)) throw new Error('Id de quiz inválido')
  const title = str_(q.title, 150)
  if (!title) throw new Error('El título es obligatorio')
  const mode = q.mode === 'interview' ? 'interview' : 'exam'
  const out = {
    id: id, title: title, entity: str_(q.entity, 200), mode: mode,
    timeLimitMinutes: int_(q.timeLimitMinutes, 1, 480, 'Tiempo'),
    questionsPerExam: int_(q.questionsPerExam, 1, 500, 'Preguntas por examen'),
    pointsPerQuestion: int_(q.pointsPerQuestion, 1, 100, 'Puntos por pregunta'),
    passingScore: int_(q.passingScore, mode === 'interview' ? 0 : 1, 100000, 'Puntaje mínimo'),
    published: !!q.published, noBack: !!q.noBack,
    questions: [],
  }
  // Modo interview: segundos por pregunta (opcional; el timer por pregunta corre en el cliente)
  const tps = q.timePerQuestionSeconds == null || q.timePerQuestionSeconds === '' ? null : Math.floor(Number(q.timePerQuestionSeconds))
  if (tps !== null) {
    if (!(tps >= 15 && tps <= 3600)) throw new Error('Segundos por pregunta: debe estar entre 15 y 3600')
    out.timePerQuestionSeconds = tps
  }
  const src = Array.isArray(q.questions) ? q.questions : []
  if (src.length > CFG.MAX_QUESTIONS) throw new Error('Máximo ' + CFG.MAX_QUESTIONS + ' preguntas por quiz')
  const seenQ = {}
  const seenPos = {}
  src.forEach(function (x, i) {
    const n = 'Pregunta ' + (i + 1) + ': '
    let qid = x && x.id ? String(x.id) : Utilities.getUuid()
    if (!CFG.ID_RE.test(qid) || seenQ[qid]) qid = Utilities.getUuid()
    seenQ[qid] = 1
    const prompt = str_(x && x.prompt, 2000)
    if (!prompt) throw new Error(n + 'enunciado vacío')
    const qtype = ['open', 'multi', 'group'].indexOf(x && x.type) >= 0 ? x.type : 'mcq'
    let fp = x.fixedPosition == null || x.fixedPosition === '' ? null : Math.floor(Number(x.fixedPosition))
    if (fp !== null && !(fp >= 1 && fp <= out.questionsPerExam)) throw new Error(n + 'posición fuera del rango del examen')
    if (fp !== null) { if (seenPos[fp]) throw new Error(n + 'la posición ' + fp + ' ya está ocupada'); seenPos[fp] = 1 }
    const pinned = !!x.isPinned || fp !== null

    if (qtype === 'open') {
      // Pregunta abierta: sin opciones, con guía de evaluación para el entrevistador
      const cq = {
        id: qid, type: 'open', prompt: prompt,
        concept: str_(x.concept, 200), conceptDetail: str_(x.conceptDetail, 300),
        expectedAnswer: str_(x.expectedAnswer, 4000),
        isPinned: pinned, fixedPosition: fp, options: [],
        explanation: str_(x.explanation, 2000), reference: str_(x.reference, 4000),
      }
      if (Array.isArray(x.probes)) {
        cq.probes = x.probes.slice(0, 5).map(function (p) {
          return { when: str_(p && p.when, 500), question: str_(p && p.question, 500), expect: str_(p && p.expect, 1000) }
        }).filter(function (p) { return p.question })
      }
      if (Array.isArray(x.redFlags)) cq.redFlags = x.redFlags.slice(0, 15).map(function (f) { return str_(f, 500) }).filter(Boolean)
      if (Array.isArray(x.goodSigns)) cq.goodSigns = x.goodSigns.slice(0, 15).map(function (f) { return str_(f, 500) }).filter(Boolean)
      out.questions.push(cq)
      return
    }

    if (qtype === 'group') {
      // Pregunta compuesta: sub-ítems single-choice (Yes/No, matching, huecos de código)
      const rawItems = x && Array.isArray(x.items) ? x.items : []
      if (rawItems.length < 1 || rawItems.length > 10) throw new Error(n + 'debe tener de 1 a 10 sub-ítems')
      const seenI = {}
      const items = rawItems.map(function (it, j) {
        const t = str_(it && it.text, 1000)
        if (!t) throw new Error(n + 'sub-ítem ' + (j + 1) + ' sin texto')
        let iid = it && it.id ? String(it.id) : Utilities.getUuid()
        if (!CFG.ID_RE.test(iid) || seenI[iid]) iid = Utilities.getUuid()
        seenI[iid] = 1
        const seenO = {}
        const iopts = (Array.isArray(it && it.options) ? it.options : []).map(function (o) {
          let oid = o && o.id ? String(o.id) : Utilities.getUuid()
          if (!CFG.ID_RE.test(oid) || seenO[oid]) oid = Utilities.getUuid()
          seenO[oid] = 1
          const label = str_(o && o.label, 500)
          if (!label) throw new Error(n + 'opción vacía en sub-ítem ' + (j + 1))
          return { id: oid, label: label, isCorrect: !!(o && o.isCorrect) }
        })
        if (iopts.length < 2 || iopts.length > CFG.MAX_OPTIONS) throw new Error(n + 'sub-ítem ' + (j + 1) + ' debe tener de 2 a ' + CFG.MAX_OPTIONS + ' opciones')
        if (iopts.filter(function (o) { return o.isCorrect }).length !== 1) throw new Error(n + 'sub-ítem ' + (j + 1) + ' debe tener 1 opción correcta')
        return { id: iid, text: t, options: iopts }
      })
      out.questions.push({ id: qid, type: 'group', prompt: prompt, explanation: str_(x.explanation, 2000), isPinned: pinned, fixedPosition: fp, options: [], items: items, code: str_(x.code, 6000), image: str_(x.image, 500) })
      return
    }

    const rawOpts = x && Array.isArray(x.options) ? x.options : []
    if (rawOpts.length < 2 || rawOpts.length > CFG.MAX_OPTIONS) throw new Error(n + 'debe tener de 2 a ' + CFG.MAX_OPTIONS + ' opciones')
    const seenO = {}
    const options = rawOpts.map(function (o) {
      let oid = o && o.id ? String(o.id) : Utilities.getUuid()
      if (!CFG.ID_RE.test(oid) || seenO[oid]) oid = Utilities.getUuid()
      seenO[oid] = 1
      const label = str_(o && o.label, 500)
      if (!label) throw new Error(n + 'opción vacía')
      return { id: oid, label: label, isCorrect: !!(o && o.isCorrect) }
    })
    const nCorrect = options.filter(function (o) { return o.isCorrect }).length
    if (qtype === 'multi') {
      // Multi-selección: ≥2 correctas; cada acierto suma 1 punto, cada error resta 1 (mín. 0)
      if (nCorrect < 2) throw new Error(n + 'multi-selección necesita al menos 2 opciones correctas')
      out.questions.push({ id: qid, type: 'multi', prompt: prompt, explanation: str_(x.explanation, 2000), isPinned: pinned, fixedPosition: fp, options: options, code: str_(x.code, 6000), image: str_(x.image, 500) })
      return
    }
    if (nCorrect !== 1) throw new Error(n + 'debe tener exactamente 1 opción correcta')
    out.questions.push({ id: qid, prompt: prompt, explanation: str_(x.explanation, 2000), isPinned: pinned, fixedPosition: fp, options: options, code: str_(x.code, 6000), image: str_(x.image, 500) })
  })
  if (mode === 'exam' && out.questions.length >= out.questionsPerExam) {
    // Máximo posible: las unidades de las preguntas con más unidades que quepan en el examen
    const topUnits = out.questions.map(unitsOf_).sort(function (a, b) { return b - a }).slice(0, out.questionsPerExam)
    const maxPossible = topUnits.reduce(function (s, u) { return s + u }, 0) * out.pointsPerQuestion
    if (out.passingScore > maxPossible) throw new Error('El mínimo supera el puntaje máximo')
  }
  return out
}

function publishError_(q) {
  const reserved = q.questions.filter(function (x) { return x.isPinned || x.fixedPosition !== null }).length
  if (q.questions.length < q.questionsPerExam) return 'El banco tiene ' + q.questions.length + ' preguntas y el examen pide ' + q.questionsPerExam + '.'
  if (reserved > q.questionsPerExam) return 'Hay ' + reserved + ' fijas/con posición, pero el examen solo lleva ' + q.questionsPerExam + '.'
  return ''
}

function saveQuiz_(input, baseVersion) {
  const q = cleanQuiz_(input)
  if (q.published) { const pe = publishError_(q); if (pe) throw new Error(pe) }
  return withLock_(function () {
    const index = readIndex_()
    const cur = readQuiz_(q.id)
    if (cur && baseVersion != null && Number(baseVersion) !== cur.version) {
      throw new Error('CONFLICT: el quiz fue modificado por otra persona. Recarga la página.')
    }
    if (!cur && index.length >= CFG.MAX_QUIZZES) throw new Error('Límite de quizzes alcanzado')
    q.version = (cur ? cur.version : 0) + 1
    q.updatedAt = new Date().toISOString()
    writeJson_(sub_('quizzes'), q.id + '.json', q)
    const s = summary_(q)
    const i = index.map(function (x) { return x.id }).indexOf(q.id)
    if (i >= 0) index[i] = s; else index.push(s)
    writeIndex_(index)
    return q
  })
}

function setPublished_(id, published) {
  const cur = readQuiz_(id)
  if (!cur) throw new Error('Quiz no encontrado')
  cur.published = !!published
  return saveQuiz_(cur, cur.version)
}

function deleteQuiz_(id) {
  if (!CFG.ID_RE.test(String(id))) throw new Error('Id inválido')
  withLock_(function () {
    const it = sub_('quizzes').getFilesByName(id + '.json')
    while (it.hasNext()) it.next().setTrashed(true)
    writeIndex_(readIndex_().filter(function (s) { return s.id !== id }))
  })
  return {}
}

/* ═════════ Examen (público) ═════════ */

function shuffle_(arr) {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t
  }
  return a
}

/** Unidades calificables de una pregunta: group = sub-ítems, multi = nº de correctas, resto = 1. */
function unitsOf_(q) {
  if (q.type === 'group') return (q.items || []).length
  if (q.type === 'multi') return q.options.filter(function (o) { return o.isCorrect }).length
  return 1
}

/** Mismo algoritmo que drawQuestions() del cliente: posiciones fijas → fijas aleatorias → resto. */
function draw_(quiz) {
  const n = quiz.questionsPerExam
  const ordered = quiz.questions.filter(function (q) { return q.fixedPosition !== null && q.fixedPosition <= n })
    .sort(function (a, b) { return a.fixedPosition - b.fixedPosition })
  const pinned = shuffle_(quiz.questions.filter(function (q) { return q.fixedPosition === null && q.isPinned }))
  const random = shuffle_(quiz.questions.filter(function (q) { return q.fixedPosition === null && !q.isPinned }))
  const slots = []
  for (let i = 0; i < n; i++) slots.push(null)
  ordered.forEach(function (q) { slots[q.fixedPosition - 1] = q })
  const pool = pinned.concat(random)
  for (let i = 0; i < n; i++) if (!slots[i]) slots[i] = pool.shift() || null
  return slots.filter(Boolean)
}

/** Lo que ve el postulante: NUNCA la clave ni la guía de evaluación. */
function safeQuestions_(doc) {
  const safeOpts = function (opts) { return (opts || []).map(function (o) { return { id: o.id, label: o.label } }) }
  return doc.snapshot.map(function (q) {
    if (q.type === 'open') return { id: q.id, type: 'open', prompt: q.prompt, concept: q.concept, options: [] }
    if (q.type === 'group') {
      return {
        id: q.id, type: 'group', prompt: q.prompt, code: q.code || '', image: q.image || '',
        options: [],
        items: (q.items || []).map(function (it) {
          return { id: it.id, text: it.text, options: safeOpts(it.options) }
        }),
      }
    }
    return {
      id: q.id, type: q.type === 'multi' ? 'multi' : 'mcq', prompt: q.prompt,
      code: q.code || '', image: q.image || '',
      options: safeOpts(q.options),
    }
  })
}

function metaOf_(doc) {
  // noBack se lee del quiz EN VIVO: el admin puede activarlo y aplica incluso a intentos en curso
  const liveQuiz = readQuiz_(doc.quizId)
  return { id: doc.quizId, title: doc.quizTitle, mode: doc.mode || 'exam', timeLimitMinutes: doc.timeLimitMinutes,
           timePerQuestionSeconds: doc.timePerQuestionSeconds || null,
           noBack: liveQuiz ? !!liveQuiz.noBack : !!doc.noBack, questionsPerExam: doc.snapshot.length,
           pointsPerQuestion: doc.pointsPerQuestion, passingScore: doc.passingScore }
}

/* ── Enlaces de candidato (un solo intento por invitación) ── */

function invitesSub_() { return sub_('invites') }

function genToken_() {
  let t = ''
  for (let i = 0; i < 16; i++) t += CFG.CODE_CHARS.charAt(Math.floor(Math.random() * CFG.CODE_CHARS.length))
  return t
}

/** El admin genera /i/<token> ya con el nombre del candidato. */
function createInvite_(b) {
  const quiz = readQuiz_(b.quizId)
  if (!quiz) throw new Error('Quiz no existe')
  const name = str_(b.name, 80).replace(/[\u0000-\u001f]/g, '')
  if (name.length < 2) throw new Error('Indica el nombre del candidato')
  const inv = {
    token: genToken_(), quizId: quiz.id, name: name,
    code: null, createdAt: new Date().toISOString(),
  }
  writeJson_(invitesSub_(), inv.token + '.json', inv)
  return { invite: { token: inv.token, name: name, quizId: quiz.id, quizTitle: quiz.title } }
}

/** Primer acceso crea el intento; los siguientes lo retoman (el plazo sigue corriendo).
 *  Si ya entregó o expiró, examPayload_ devuelve submitted:true y el front muestra el aviso. */
function openInvite_(b) {
  const token = String(b.iv || '').trim()
  if (!/^[A-Z0-9]{16}$/.test(token)) throw new Error('Enlace no válido')
  const inv = readJson_(invitesSub_(), token + '.json')
  if (!inv) throw new Error('Este enlace ya no está disponible')
  if (inv.code) return getExam_({ code: inv.code })
  const payload = withLock_(function () {
    const fresh = readJson_(invitesSub_(), token + '.json')
    if (fresh.code) return null
    const p = startExam_({ quizId: fresh.quizId, name: fresh.name })
    fresh.code = p.code
    writeJson_(invitesSub_(), token + '.json', fresh)
    return p
  })
  return payload || getExam_({ code: readJson_(invitesSub_(), token + '.json').code })
}

function genCode_() {
  const folder = sub_('intentos')
  for (let t = 0; t < 10; t++) {
    let c = ''
    for (let i = 0; i < 8; i++) c += CFG.CODE_CHARS.charAt(Math.floor(Math.random() * CFG.CODE_CHARS.length))
    c = c.slice(0, 4) + '-' + c.slice(4)
    if (!folder.getFilesByName(c + '.json').hasNext()) return c
  }
  throw new Error('No se pudo generar un código único. Intenta de nuevo.')
}

function startExam_(b) {
  const name = str_(b.name, 80).replace(/[\u0000-\u001f]/g, '')
  if (name.length < 2) throw new Error('Ingresa tu nombre completo')
  const cache = CacheService.getScriptCache()
  const rk = 'rate_start'
  const n = Number(cache.get(rk) || 0)
  if (n >= 120) throw new Error('Demasiados exámenes iniciados en poco tiempo. Intenta en unos minutos.')
  cache.put(rk, String(n + 1), 600)

  const quiz = readQuiz_(b.quizId)
  if (!quiz || !quiz.published) throw new Error('Quiz no disponible')
  const drawn = draw_(quiz)
  if (!drawn.length) throw new Error('El quiz no tiene preguntas')
  const now = Date.now()
  // Entrevista: el plazo total es preguntas × segundos por pregunta (con colchón de 5 min)
  const totalMs = quiz.mode === 'interview' && quiz.timePerQuestionSeconds
    ? drawn.length * quiz.timePerQuestionSeconds * 1000 + 5 * 60000
    : quiz.timeLimitMinutes * 60000
  const doc = {
    code: genCode_(), quizId: quiz.id, quizTitle: quiz.title, name: name, status: 'in_progress',
    mode: quiz.mode || 'exam', timePerQuestionSeconds: quiz.timePerQuestionSeconds || null, noBack: !!quiz.noBack,
    startedAt: new Date(now).toISOString(), expiresAt: new Date(now + totalMs).toISOString(),
    timeLimitMinutes: quiz.timeLimitMinutes, pointsPerQuestion: quiz.pointsPerQuestion, passingScore: quiz.passingScore,
    maxScore: drawn.reduce(function (s, q) { return s + unitsOf_(q) }, 0) * quiz.pointsPerQuestion,
    snapshot: drawn, answers: {}, signals: [], qTimes: {}, submittedAt: null, result: null,
  }
  writeJson_(sub_('intentos'), doc.code + '.json', doc)
  return examPayload_(doc, now)
}

function loadAttempt_(code) {
  code = String(code || '').trim().toUpperCase()
  if (!CFG.CODE_RE.test(code)) throw new Error('Código no válido')
  const doc = readJson_(sub_('intentos'), code + '.json')
  if (!doc) throw new Error('No existe un examen con ese código')
  return doc
}

function examPayload_(doc, now) {
  if (doc.status === 'submitted') return { code: doc.code, submitted: true, name: doc.name, quiz: metaOf_(doc), result: doc.result }
  return {
    code: doc.code, submitted: false, name: doc.name, quiz: metaOf_(doc), questions: safeQuestions_(doc),
    answers: doc.answers, signals: doc.signals || [], qTimes: doc.qTimes || {},
    startedAt: Date.parse(doc.startedAt), expiresAt: Date.parse(doc.expiresAt), serverNow: now,
  }
}

function cleanAnswers_(doc, raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  doc.snapshot.forEach(function (q) {
    const v = raw[q.id]
    if (q.type === 'open') {
      // Respuesta de texto libre (escrita o dictada por voz)
      if (typeof v === 'string' && v.trim()) out[q.id] = v.slice(0, 20000)
    } else if (q.type === 'multi') {
      // "idA,idE" → valida cada id contra las opciones y ordena por posición
      if (typeof v !== 'string' || !v.trim()) return
      const picked = v.split(',')
      const ok = q.options.filter(function (o) { return picked.indexOf(o.id) >= 0 }).map(function (o) { return o.id })
      if (ok.length) out[q.id] = ok.join(',')
    } else if (q.type === 'group') {
      // "itemId:optId,itemId:optId" → un optId válido por ítem
      if (typeof v !== 'string' || !v.trim()) return
      const picks = {}
      v.split(',').forEach(function (pair) {
        const kv = pair.split(':')
        if (kv.length === 2) picks[kv[0]] = kv[1]
      })
      const kept = []
      ;(q.items || []).forEach(function (it) {
        const oid = picks[it.id]
        if (oid && it.options.some(function (o) { return o.id === oid })) kept.push(it.id + ':' + oid)
      })
      if (kept.length) out[q.id] = kept.join(',')
    } else if (v && q.options.some(function (o) { return o.id === v })) {
      out[q.id] = v
    }
  })
  return out
}

/** Señales anti-trampas del cliente: [{t,k,q,v}] acotadas y saneadas. */
function cleanSignals_(raw) {
  const out = []
  if (!raw || !Array.isArray(raw)) return out
  for (let i = Math.max(0, raw.length - 600); i < raw.length; i++) {
    const s = raw[i]
    if (!s || typeof s !== 'object') continue
    const t = Number(s.t)
    if (!isFinite(t) || t <= 0) continue
    out.push({ t: t, k: String(s.k || '').slice(0, 20), q: Number(s.q) || undefined, v: s.v != null ? String(s.v).slice(0, 30) : undefined })
  }
  return out
}

/** Une señales viejas + nuevas sin duplicar (el cliente manda el historial completo). */
function mergeSignals_(old, raw) {
  const seen = {}
  const out = []
  ;(old || []).concat(cleanSignals_(raw)).forEach(function (s) {
    const key = s.t + '|' + s.k + '|' + (s.q || '') + '|' + (s.v || '')
    if (!seen[key]) { seen[key] = true; out.push(s) }
  })
  return out.slice(-600)
}

/** Ms por número de pregunta: se conserva el mayor entre lo viejo y lo nuevo. */
function cleanQTimes_(doc, raw) {
  const out = Object.assign({}, doc.qTimes || {})
  if (!raw || typeof raw !== 'object') return out
  const n = doc.snapshot.length
  for (const k in raw) {
    const q = Number(k)
    const ms = Number(raw[k])
    if (q >= 1 && q <= n && isFinite(ms) && ms >= 0) out[q] = Math.min(ms, 3600000)
  }
  return out
}

function getExam_(b) {
  let doc = loadAttempt_(b.code)
  const now = Date.now()
  if (doc.status === 'in_progress' && now > Date.parse(doc.expiresAt) + CFG.GRACE_MS) {
    doc = finalize_(doc.code, null, 'time_expired')
  }
  return examPayload_(doc, now)
}

function saveProgress_(b) {
  const doc = loadAttempt_(b.code)
  if (doc.status !== 'in_progress') return { saved: false }
  if (Date.now() > Date.parse(doc.expiresAt) + CFG.GRACE_MS) return { saved: false }
  doc.answers = cleanAnswers_(doc, b.answers)
  doc.signals = mergeSignals_(doc.signals, b.signals)
  doc.qTimes = cleanQTimes_(doc, b.qTimes)
  writeJson_(sub_('intentos'), doc.code + '.json', doc)
  return { saved: true }
}

function submitExam_(b) {
  const reason = b.reason === 'time_expired' ? 'time_expired' : 'manual'
  const doc = finalize_(String(b.code || '').trim().toUpperCase(), b.answers, reason, b.signals, b.qTimes)
  return { result: doc.result }
}

/**
 * Califica en el servidor. Si el postulante entrega fuera de plazo se ignoran las respuestas que manda
 * ahora y se usan las últimas guardadas a tiempo con saveProgress.
 */
function finalize_(code, rawAnswers, reason, rawSignals, rawQTimes) {
  return withLock_(function () {
    const doc = loadAttempt_(code)
    if (doc.status === 'submitted') return doc
    const now = Date.now()
    const late = now > Date.parse(doc.expiresAt) + CFG.GRACE_MS
    // Las señales se guardan siempre (aunque el envío llegue tarde, son evidencia)
    doc.signals = mergeSignals_(doc.signals, rawSignals)
    doc.qTimes = cleanQTimes_(doc, rawQTimes)
    if (rawAnswers && !late) doc.answers = cleanAnswers_(doc, rawAnswers)
    if (late) reason = 'time_expired'

    let correct = 0, incorrect = 0, unanswered = 0, answered = 0
    const detail = []
    const interview = doc.mode === 'interview'
    doc.snapshot.forEach(function (q, i) {
      if (q.type === 'open') {
        // Sin calificación automática: el texto queda para revisión del entrevistador
        const txt = typeof doc.answers[q.id] === 'string' ? doc.answers[q.id].trim() : ''
        if (txt) answered++; else unanswered++
        detail.push([doc.code, doc.name, doc.quizId, i + 1, q.id, q.prompt, txt, '', txt ? 'abierta' : 'sin responder'])
        return
      }
      if (q.type === 'group') {
        // Cada sub-ítem es una unidad calificable (1 punto c/u)
        const picks = {}
        String(doc.answers[q.id] || '').split(',').forEach(function (pair) {
          const kv = pair.split(':')
          if (kv.length === 2) picks[kv[0]] = kv[1]
        })
        ;(q.items || []).forEach(function (it, j) {
          const chosen = it.options.filter(function (o) { return o.id === picks[it.id] })[0]
          const right = it.options.filter(function (o) { return o.isCorrect })[0]
          let res = 'sin responder'
          if (chosen) { if (chosen.isCorrect) { correct++; res = 'correcta' } else { incorrect++; res = 'incorrecta' } } else unanswered++
          detail.push([doc.code, doc.name, doc.quizId, (i + 1) + '.' + (j + 1), it.id, it.text, chosen ? chosen.label : '', right.label, res])
        })
        return
      }
      if (q.type === 'multi') {
        // Unidad = cada opción correcta: +1 por acierto, −1 por error (piso 0)
        const picked = String(doc.answers[q.id] || '').split(',').filter(Boolean)
        const rights = q.options.filter(function (o) { return o.isCorrect })
        const hits = rights.filter(function (o) { return picked.indexOf(o.id) >= 0 }).length
        const wrongPicks = q.options.filter(function (o) { return !o.isCorrect && picked.indexOf(o.id) >= 0 }).length
        const earn = Math.max(0, hits - wrongPicks)
        if (!picked.length) unanswered += rights.length
        else { correct += earn; incorrect += rights.length - earn }
        const selLabels = q.options.filter(function (o) { return picked.indexOf(o.id) >= 0 }).map(function (o) { return o.label }).join(' + ')
        const res = !picked.length ? 'sin responder' : earn === rights.length ? 'correcta' : earn === 0 ? 'incorrecta' : 'parcial (' + earn + '/' + rights.length + ')'
        detail.push([doc.code, doc.name, doc.quizId, i + 1, q.id, q.prompt, selLabels, rights.map(function (o) { return o.label }).join(' + '), res])
        return
      }
      const chosen = q.options.filter(function (o) { return o.id === doc.answers[q.id] })[0]
      const right = q.options.filter(function (o) { return o.isCorrect })[0]
      let res = 'sin responder'
      if (chosen) { if (chosen.isCorrect) { correct++; res = 'correcta' } else { incorrect++; res = 'incorrecta' } } else unanswered++
      detail.push([doc.code, doc.name, doc.quizId, i + 1, q.id, q.prompt, chosen ? chosen.label : '', right.label, res])
    })
    const score = correct * doc.pointsPerQuestion
    doc.status = 'submitted'
    doc.submittedAt = new Date(now).toISOString()
    doc.result = {
      score: score, maxScore: doc.maxScore, passingScore: doc.passingScore,
      passed: interview ? false : score >= doc.passingScore,
      correctCount: correct, incorrectCount: incorrect, unansweredCount: unanswered,
      answeredCount: interview ? answered : undefined,
      mode: doc.mode || 'exam', submittedAt: now, reason: reason,
    }
    writeJson_(sub_('intentos'), doc.code + '.json', doc)

    const minutes = Math.round((now - Date.parse(doc.startedAt)) / 600) / 100
    const r = doc.result
    sheet_('Intentos', ATTEMPT_HEADERS).appendRow([
      doc.code, doc.startedAt, doc.submittedAt, doc.name, doc.quizId, doc.quizTitle, r.score, r.maxScore, r.passingScore,
      interview ? 'PENDIENTE' : (r.passed ? 'SI' : 'NO'), correct, incorrect, unanswered, reason, minutes,
    ].map(safeCell_))
    if (detail.length) {
      const sh = sheet_('Detalle', DETAIL_HEADERS)
      sh.getRange(sh.getLastRow() + 1, 1, detail.length, DETAIL_HEADERS.length).setValues(detail.map(function (row) { return row.map(safeCell_) }))
    }
    return doc
  })
}

/** Evita que un texto del postulante se interprete como fórmula en la hoja. */
function safeCell_(v) {
  return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v
}

/* ═════════ Resultados (admin / operador) ═════════ */

function rows_(name, headers) {
  const sh = sheet_(name, headers)
  const last = sh.getLastRow()
  if (last < 2) return []
  return sh.getRange(2, 1, last - 1, headers.length).getValues()
}

function attemptObj_(r) {
  return {
    code: r[0], startedAt: iso_(r[1]), submittedAt: iso_(r[2]), name: r[3], quizId: r[4], quizTitle: r[5],
    score: r[6], maxScore: r[7], passingScore: r[8], passed: r[9] === 'SI',
    correctCount: r[10], incorrectCount: r[11], unansweredCount: r[12], reason: r[13], minutes: r[14],
    aiVerdict: r[15] || '',
  }
}

function iso_(v) { return v instanceof Date ? v.toISOString() : String(v) }

function listAttempts_(b, user) {
  const qid = b && b.quizId ? String(b.quizId) : ''
  return rows_('Intentos', ATTEMPT_HEADERS)
    .map(attemptObj_)
    .filter(function (a) { return canSee_(user, a.quizId) && (!qid || a.quizId === qid) })
    .reverse()
    .slice(0, 3000)
}

function exportAttempts_(b, user) {
  const qid = String(b.quizId || '')
  if (!CFG.ID_RE.test(qid) || !canSee_(user, qid)) throw new Error('Sin acceso a este quiz')
  const attempts = rows_('Intentos', ATTEMPT_HEADERS).map(attemptObj_).filter(function (a) { return a.quizId === qid })
  const details = rows_('Detalle', DETAIL_HEADERS).filter(function (r) { return r[2] === qid }).map(function (r) {
    return { code: r[0], name: r[1], n: r[3], questionId: r[4], prompt: r[5], answer: r[6], correct: r[7], result: r[8] }
  })
  return { attempts: attempts, details: details }
}

function getAttemptDetail_(b, user) {
  const doc = loadAttempt_(b.code)
  if (!canSee_(user, doc.quizId)) throw new Error('Sin acceso a este quiz')
  return { attempt: doc }
}

/* ═════════ Evaluación IA (cola + trigger por minuto) ═════════ */

function evalQueueSub_() { return sub_('eval_queue') }

/** Lista la cola ordenada por antigüedad (nombre de archivo = ts + código). */
function evalQueueList_() {
  const it = evalQueueSub_().getFiles()
  const items = []
  while (it.hasNext()) {
    const f = it.next()
    const item = readJson_(evalQueueSub_(), f.getName())
    if (item && item.code && item.modelId) items.push(item)
  }
  return items.sort(function (a, b) { return String(a.queuedAt).localeCompare(String(b.queuedAt)) })
}

function evalModelList_() {
  return Object.keys(EVAL_MODELS).map(function (id) {
    const m = EVAL_MODELS[id]
    return { id: id, label: m.label, configured: !!props_().getProperty(m.keyProp) }
  })
}

/** Encola la evaluación — NO llama al modelo. El admin recibe la posición. */
function evaluateAttempt_(b, user) {
  const code = String(b.code || '').trim().toUpperCase()
  const modelId = String(b.modelId || '')
  const m = EVAL_MODELS[modelId]
  if (!m) throw new Error('Modelo no disponible')
  if (!props_().getProperty(m.keyProp)) throw new Error('Falta ' + m.keyProp + ' en Propiedades del script')
  const doc = loadAttempt_(code)
  if (!canSee_(user, doc.quizId)) throw new Error('Sin acceso a este quiz')
  if (doc.status !== 'submitted') throw new Error('La entrevista aún no fue entregada')
  if (doc.mode !== 'interview') throw new Error('Solo las entrevistas abiertas se evalúan con IA')
  doc.evaluations = doc.evaluations || {}
  const cur = doc.evaluations[modelId]
  if (cur && cur.status === 'pending') return { queued: true, position: queuePos_(code, modelId) }
  if (cur && cur.status === 'ok' && !b.retry) return { queued: false, evaluation: cur }

  const queue = evalQueueList_()
  if (queue.length >= EVAL_QUEUE_MAX) throw new Error('Cola de evaluación llena (' + EVAL_QUEUE_MAX + '). Espera a que termine una (~1 min c/u).')
  const item = { code: code, modelId: modelId, queuedAt: new Date().toISOString() }
  writeJson_(evalQueueSub_(), code + '_' + modelId.replace(/[^A-Za-z0-9]/g, '_') + '.json', item)
  doc.evaluations[modelId] = { status: 'pending', model: modelId, queuedAt: item.queuedAt }
  writeJson_(sub_('intentos'), doc.code + '.json', doc)
  return { queued: true, position: queuePos_(code, modelId) }
}

function queuePos_(code, modelId) {
  const q = evalQueueList_()
  for (let i = 0; i < q.length; i++) if (q[i].code === code && q[i].modelId === modelId) return i + 1
  return 0
}

/** Estado para el front: evaluaciones del intento + posición en cola. */
function evalStatus_(b, user) {
  const doc = loadAttempt_(b.code)
  if (!canSee_(user, doc.quizId)) throw new Error('Sin acceso a este quiz')
  const pending = (doc.evaluations ? Object.keys(doc.evaluations) : [])
    .filter(function (k) { return doc.evaluations[k].status === 'pending' })
    .map(function (k) { return { modelId: k, position: queuePos_(doc.code, k) } })
  return { evaluations: doc.evaluations || {}, pending: pending, queueSize: evalQueueList_().length }
}

/** Trigger time-driven (cada minuto): procesa SOLO el ítem más viejo,
 *  respetando el cooldown del provider desde su última llamada real. */
function processEvalQueue() {
  const queue = evalQueueList_()
  if (!queue.length) return
  const item = queue[0]
  const m = EVAL_MODELS[item.modelId]
  if (!m) { deleteQueueItem_(item); return }
  const lastKey = 'EVAL_LAST_' + m.provider
  const last = Number(props_().getProperty(lastKey) || 0)
  if (Date.now() - last < m.cooldownS * 1000) return   // aún en cooldown → próximo tick

  const doc = loadAttempt_(item.code)
  try {
    const ev = runEvaluation_(doc, item.modelId)
    doc.evaluations = doc.evaluations || {}
    doc.evaluations[item.modelId] = ev
    writeJson_(sub_('intentos'), doc.code + '.json', doc)
    appendEvalSheet_(doc, ev)
    updateIntentoVerdict_(doc.code, ev)
  } catch (err) {
    doc.evaluations = doc.evaluations || {}
    doc.evaluations[item.modelId] = { status: 'error', model: item.modelId, error: msg_(err), evaluatedAt: new Date().toISOString() }
    writeJson_(sub_('intentos'), doc.code + '.json', doc)
  } finally {
    props_().setProperty(lastKey, String(Date.now()))
    deleteQueueItem_(item)
  }
}

function deleteQueueItem_(item) {
  const name = item.code + '_' + item.modelId.replace(/[^A-Za-z0-9]/g, '_') + '.json'
  const it = evalQueueSub_().getFilesByName(name)
  while (it.hasNext()) it.next().setTrashed(true)
}

/** Instalar UNA vez desde el editor: crea el trigger de 1 minuto. */
function installEvalTrigger() {
  const triggers = ScriptApp.getProjectTriggers()
  const exists = triggers.some(function (t) { return t.getHandlerFunction() === 'processEvalQueue' })
  if (!exists) ScriptApp.newTrigger('processEvalQueue').timeBased().everyMinutes(1).create()
  getOrCreate_(root_(), 'eval_queue')
  return 'Trigger processEvalQueue instalado'
}

/* ── Prompt: replica el markdown de «Copiar para evaluar» (sin la sección
 *    de instrucciones — el system prompt ya las da) ── */

function buildEvalPrompt_(doc) {
  const L = ['# Evaluación de entrevista técnica', '',
    '**Candidato:** ' + doc.name,
    '**Quiz:** ' + doc.quizTitle,
    '**Respondidas:** ' + (doc.result && doc.result.answeredCount != null ? doc.result.answeredCount : '—') + ' de ' + doc.snapshot.length, '']

  const sigs = doc.signals || []
  const qt = doc.qTimes || {}
  if (sigs.length || Object.keys(qt).length) {
    const cnt = function (k) { return sigs.filter(function (s) { return s.k === k }).length }
    const sum = function (k) { return sigs.filter(function (s) { return s.k === k }).reduce(function (a, s) { return a + (Number(s.v) || 0) }, 0) }
    L.push('## Señales de comportamiento (anti-trampas)', '',
      '- Cambios de pestaña / minimizó el navegador: **' + cnt('tabAway') + '**',
      '- La ventana perdió foco (¿abrió otra app/navegador?): **' + cnt('winAway') + '**',
      '- Tiempo total fuera de la entrevista: **~' + sum('back') + ' s**',
      '- Texto pegado desde el portapapeles: **' + cnt('paste') + '** veces (~' + sum('paste') + ' caracteres)',
      '- Copió texto (¿mandó la pregunta a una IA?): **' + cnt('copy') + '**',
      '- El puntero salió de la ventana: **' + cnt('mouseOut') + '** (señal débil)', '')
  } else {
    L.push('## Señales de comportamiento', '', 'Sin telemetría registrada.', '')
  }

  L.push('## Respuestas del candidato')
  doc.snapshot.forEach(function (q, i) {
    if (q.type !== 'open') return
    const n = i + 1
    const ans = typeof doc.answers[q.id] === 'string' ? doc.answers[q.id].trim() : ''
    const ms = Number(qt[String(n)] || qt[n] || 0)
    L.push('', '### ' + n + '. ' + (q.concept || q.prompt), '')
    if (ms) L.push('**Tiempo en la pregunta:** ~' + Math.round(ms / 1000) + ' s')
    L.push('**Pregunta:** ' + q.prompt)
    if (q.expectedAnswer) L.push('**Esperado (senior):** ' + q.expectedAnswer)
    if (q.redFlags && q.redFlags.length) { L.push('**🚩 Red flags:**'); q.redFlags.forEach(function (f) { L.push('- ' + f) }) }
    if (q.goodSigns && q.goodSigns.length) { L.push('**✅ Buenas señales:**'); q.goodSigns.forEach(function (f) { L.push('- ' + f) }) }
    L.push('', '**Respuesta del candidato:**', '', ans || '_(sin responder)_', '', '---')
  })
  return L.join('\n')
}

/** Pasada profunda (solo modelos con deep:true): quita líneas redundantes y
 *  trunca guías largas. NUNCA toca las respuestas del candidato. */
function compactEvalPrompt_(md) {
  return md
    .replace(/\*\*Pregunta:\*\*[^\n]*\n/g, '')
    .replace(/\*\*Esperado \(senior\):\*\* ([\s\S]*?)(?=\n\*\*|\n\n|$)/g,
      function (m, t) { return t.length > 700 ? '**Esperado (senior):** ' + t.slice(0, 700) + '…' : m })
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function runEvaluation_(doc, modelId) {
  const m = EVAL_MODELS[modelId]
  let prompt = buildEvalPrompt_(doc)
  if (m.deep && prompt.length > m.promptBudgetChars) prompt = compactEvalPrompt_(prompt)
  if (prompt.length > m.promptBudgetChars * 1.4) throw new Error('prompt-too-large: el insumo excede el presupuesto del modelo')

  const res = UrlFetchApp.fetch(m.url, {
    method: 'post', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + props_().getProperty(m.keyProp) },
    contentType: 'application/json',
    payload: JSON.stringify({
      model: m.model,
      messages: [
        { role: 'system', content: EVAL_SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.2,
      max_completion_tokens: m.maxCompletionTokens,
    }),
  })
  const status = res.getResponseCode()
  if (status !== 200) throw new Error(m.provider + ' HTTP ' + status + ': ' + res.getContentText().slice(0, 300))

  let ev
  try { ev = JSON.parse(JSON.parse(res.getContentText()).choices[0].message.content) }
  catch (_) { throw new Error('JSON inválido del modelo') }

  // Validación de completitud: un veredicto por cada pregunta abierta
  const openQs = doc.snapshot.map(function (q, i) { return q.type === 'open' ? i + 1 : -1 }).filter(function (n) { return n > 0 })
  const got = {}
  ;(ev.porPregunta || []).forEach(function (p) { got[Number(p.n)] = p })
  ev.porPregunta = openQs.map(function (n) {
    return got[n] || { n: n, veredicto: 'sin respuesta', nota: 'Sin veredicto del modelo.', senior: false }
  })
  for (const k of ['nivel', 'recomendacion', 'resumenCorto', 'reporteReclutador', 'sospechaApoyo'])
    if (!(k in ev)) throw new Error('Respuesta del modelo incompleta (falta ' + k + ')')

  ev.status = 'ok'
  ev.model = modelId
  ev.evaluatedAt = new Date().toISOString()
  return ev
}

function appendEvalSheet_(doc, ev) {
  sheet_('Evaluaciones', EVAL_HEADERS).appendRow([
    doc.code, doc.name, doc.quizId, ev.model, ev.nivel, ev.recomendacion,
    String(ev.resumenCorto).slice(0, 500), ev.sospechaApoyo, ev.evaluatedAt,
  ].map(safeCell_))
}

/** Marca el veredicto en la fila del intento (columna «Veredicto IA»). */
function updateIntentoVerdict_(code, ev) {
  const sh = sheet_('Intentos', ATTEMPT_HEADERS)
  if (String(sh.getRange(1, ATTEMPT_HEADERS.length).getValue()) !== 'Veredicto IA')
    sh.getRange(1, ATTEMPT_HEADERS.length).setValue('Veredicto IA').setFontWeight('bold')
  const last = sh.getLastRow()
  if (last < 2) return
  const codes = sh.getRange(2, 1, last - 1, 1).getValues()
  for (let i = 0; i < codes.length; i++) {
    if (String(codes[i][0]) === code) {
      sh.getRange(i + 2, ATTEMPT_HEADERS.length).setValue(ev.nivel + ' · ' + ev.recomendacion)
      return
    }
  }
}

/* ═════════ Utilidades ═════════ */

function props_() { return PropertiesService.getScriptProperties() }

function root_() {
  const id = props_().getProperty('FOLDER_ID')
  if (!id) throw new Error('Servidor sin configurar: ejecuta setup()')
  return DriveApp.getFolderById(id)
}

function sub_(name) { return getOrCreate_(root_(), name) }

function getOrCreate_(parent, name) {
  const it = parent.getFoldersByName(name)
  return it.hasNext() ? it.next() : parent.createFolder(name)
}

function readJson_(folder, name) {
  const it = folder.getFilesByName(name)
  if (!it.hasNext()) return null
  try { return JSON.parse(it.next().getBlob().getDataAsString()) } catch (_) { return null }
}

function writeJson_(folder, name, obj) {
  const txt = JSON.stringify(obj)
  const it = folder.getFilesByName(name)
  if (it.hasNext()) it.next().setContent(txt)
  else folder.createFile(name, txt, 'application/json')
}

function sheet_(name, headers) {
  const id = props_().getProperty('SHEET_ID')
  if (!id) throw new Error('Servidor sin configurar: ejecuta setup()')
  const ss = SpreadsheetApp.openById(id)
  let sh = ss.getSheetByName(name)
  if (!sh) {
    sh = ss.insertSheet(name)
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold')
    sh.setFrozenRows(1)
  }
  return sh
}

function withLock_(fn) {
  const lock = LockService.getScriptLock()
  lock.waitLock(25000)
  try { return fn() } finally { lock.releaseLock() }
}

function msg_(err) { return String(err && err.message ? err.message : err) }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON)
}
