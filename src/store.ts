import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { SEED_QUIZZES } from './data'
import { supabase, SUPABASE_ENABLED } from './lib/supabase'
import {
  API_ENABLED, getToken, setToken,
  apiAdminListQuizzes, apiDeleteQuiz, apiGetExam, apiListQuizzes, apiLogin, apiLogout, apiMe,
  apiSaveProgress, apiSaveQuiz, apiSetPublished, apiStartExam, apiSubmitExam, apiOpenInvite,
  type ExamPayload, type SessionUser,
} from './lib/api'
export type { Option, Question, Quiz, AttemptResult, Attempt, AttemptSignal } from './types'
import type { Option, Question, Quiz, AttemptResult, Attempt } from './types'

export function newId(): string {
  return crypto.randomUUID()
}

/** Orden de prioridad: Supabase (solo si se activa explícitamente) > Drive (Apps Script) > localStorage. */
export const DRIVE = !SUPABASE_ENABLED && API_ENABLED
export const BACKEND: 'supabase' | 'drive' | 'local' = SUPABASE_ENABLED ? 'supabase' : DRIVE ? 'drive' : 'local'

/** Unidades calificables de una pregunta: ítems de 'group', correctas de 'multi', 1 en el resto. */
export function unitsOf(q: Pick<Question, 'type' | 'options'> & { items?: { options: unknown[] }[] }): number {
  if (q.type === 'group') return (q.items ?? []).length
  if (q.type === 'multi') return q.options.filter(o => o.isCorrect).length
  return 1
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Convierte la respuesta del servidor (sin clave de respuestas) en un intento del store. */
function attemptFromPayload(p: ExamPayload): Attempt {
  const quiz: Quiz = { ...p.quiz, timePerQuestionSeconds: p.quiz.timePerQuestionSeconds ?? undefined, entity: '', published: true, questions: [] }
  if (p.submitted) {
    return { code: p.code, candidateName: p.name, quizId: quiz.id, quiz, questions: [], answers: {}, startedAt: 0, expiresAt: 0, result: p.result }
  }
  // Se usa la diferencia con la hora del servidor: el reloj del navegador puede estar desfasado
  const now = Date.now()
  const skew = now - (p.serverNow ?? now)
  const questions: Question[] = (p.questions ?? []).map(q => ({
    id: q.id, prompt: q.prompt, explanation: '', isPinned: false, fixedPosition: null,
    type: q.type ?? 'mcq', concept: q.concept, code: q.code, image: q.image,
    options: (q.options ?? []).map(o => ({ id: o.id, label: o.label, isCorrect: false })),
    items: q.items?.map(it => ({
      id: it.id, text: it.text,
      options: it.options.map(o => ({ id: o.id, label: o.label, isCorrect: false })),
    })),
  }))
  return {
    code: p.code, candidateName: p.name, quizId: quiz.id, quiz, questions,
    answers: Object.fromEntries(questions.map(q => [q.id, p.answers?.[q.id] ?? null])),
    startedAt: (p.startedAt ?? now) + skew,
    expiresAt: (p.expiresAt ?? now) + skew,
    signals: p.signals ?? [],
    qTimes: p.qTimes ?? {},
  }
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export function drawQuestions(quiz: Quiz): Question[] {
  const n = quiz.questionsPerExam
  const ordered = quiz.questions
    .filter(q => q.fixedPosition !== null && q.fixedPosition <= n)
    .sort((a, b) => (a.fixedPosition ?? 0) - (b.fixedPosition ?? 0))
  const pinned  = shuffle(quiz.questions.filter(q => q.fixedPosition === null && q.isPinned))
  const random  = shuffle(quiz.questions.filter(q => q.fixedPosition === null && !q.isPinned))
  const slots: (Question | null)[] = Array(n).fill(null)
  for (const q of ordered) slots[(q.fixedPosition ?? 1) - 1] = q
  const pool = [...pinned, ...random]
  for (let i = 0; i < n; i++) {
    if (!slots[i]) slots[i] = pool.shift() ?? null
  }
  return slots.filter(Boolean) as Question[]
}

// ── Local / localStorage fallback ──────────────────────────
const SEED_VERSION = '2'

function localLoad(): Quiz[] {
  try {
    if (localStorage.getItem('qs_seed_v') !== SEED_VERSION) {
      localStorage.removeItem('qs_quizzes')
      localStorage.setItem('qs_seed_v', SEED_VERSION)
    }
    const raw = localStorage.getItem('qs_quizzes')
    if (raw) return JSON.parse(raw) as Quiz[]
  } catch { /* ignore */ }
  return JSON.parse(JSON.stringify(SEED_QUIZZES)) as Quiz[]
}

function localPersist(list: Quiz[]) {
  localStorage.setItem('qs_quizzes', JSON.stringify(list))
}

// ── Supabase row mappers (snake_case → camelCase) ───────────
type DbRow = Record<string, unknown>

function mapOption(r: DbRow): Option {
  return { id: r.id as string, label: r.label as string, isCorrect: (r.is_correct as boolean) ?? false }
}

function mapQuestion(r: DbRow): Question {
  return {
    id: r.id as string,
    prompt: r.prompt as string,
    explanation: (r.explanation as string) ?? '',
    isPinned: (r.is_pinned as boolean) ?? false,
    fixedPosition: (r.fixed_position as number | null) ?? null,
    options: ((r.options as DbRow[]) ?? []).map(mapOption),
  }
}

function mapQuiz(r: DbRow): Quiz {
  return {
    id: r.id as string,
    title: r.title as string,
    entity: (r.entity as string) ?? '',
    timeLimitMinutes: (r.time_limit_minutes as number) ?? 15,
    questionsPerExam: (r.questions_per_exam as number) ?? 10,
    pointsPerQuestion: (r.points_per_question as number) ?? 1,
    passingScore: (r.passing_score as number) ?? 1,
    published: (r.published as boolean) ?? false,
    questions: ((r.questions as DbRow[]) ?? []).map(mapQuestion),
  }
}

// ── Store ───────────────────────────────────────────────────
export const useAppStore = defineStore('app', () => {
  const quizzes     = ref<Quiz[]>([])
  const currentUser = ref<string | null>(null)
  const isAdmin     = ref(false)
  const attempt     = ref<Attempt | null>(null)
  const loading     = ref(false)
  const dbError     = ref<string | null>(null)
  /** Solo backend Drive: usuario de la sesión (admin u operador) */
  const session     = ref<SessionUser | null>(null)
  /** Los operadores solo consultan: en Drive solo el rol admin puede modificar. */
  const canEdit     = computed(() => !DRIVE || session.value?.role === 'admin')

  async function reloadQuizzes() {
    if (DRIVE) {
      quizzes.value = isAdmin.value ? await apiAdminListQuizzes() : await apiListQuizzes()
      return
    }
    const { data, error } = await supabase.from('quizzes').select(`
      id, title, entity, time_limit_minutes, questions_per_exam,
      points_per_question, passing_score, published,
      questions:questions (
        id, prompt, explanation, is_pinned, fixed_position,
        options:options (id, label, is_correct, position)
      )
    `).order('created_at')
    if (error) throw error
    quizzes.value = (data ?? []).map(r => mapQuiz(r as DbRow))
  }

  // Called once in main.ts
  async function init() {
    if (DRIVE) {
      loading.value = true
      dbError.value = null
      try {
        if (getToken()) {
          try {
            session.value = await apiMe()
            currentUser.value = session.value.name || session.value.username
            isAdmin.value = true
          } catch { setToken('') } // sesión vencida
        }
        await reloadQuizzes()
      } catch (e) {
        dbError.value = errMsg(e)
      } finally {
        loading.value = false
      }
      return
    }
    if (SUPABASE_ENABLED) {
      loading.value = true
      dbError.value = null
      try {
        // Restore previous session (admin refreshed the page)
        const { data: { session } } = await supabase.auth.getSession()
        if (session) {
          const { data: profile } = await supabase
            .from('profiles').select('role, username').eq('id', session.user.id).single()
          if (profile?.role === 'admin') {
            currentUser.value = (profile.username as string) || session.user.email || 'Admin'
            isAdmin.value = true
          }
        }
        await reloadQuizzes()
      } catch (e) {
        dbError.value = String(e)
        quizzes.value = localLoad()
      } finally {
        loading.value = false
      }
    } else {
      quizzes.value = localLoad()
    }
  }

  function login(username: string, admin: boolean) {
    currentUser.value = username
    isAdmin.value = admin
  }

  async function adminLogin(emailOrUser: string, password: string): Promise<string | null> {
    if (DRIVE) {
      try {
        const u = await apiLogin(emailOrUser, password)
        session.value = u
        currentUser.value = u.name || u.username
        isAdmin.value = true
        try { await reloadQuizzes() } catch { /* se reintenta al abrir la lista */ }
        return null
      } catch (e) {
        return errMsg(e)
      }
    }
    if (!SUPABASE_ENABLED) {
      if (emailOrUser.toLowerCase() !== 'admin') return 'Tu cuenta no tiene rol de administrador.'
      login(emailOrUser, true)
      return null
    }
    const { data, error } = await supabase.auth.signInWithPassword({ email: emailOrUser, password })
    if (error) return error.message
    const { data: profile } = await supabase
      .from('profiles').select('role, username').eq('id', data.user.id).single()
    if (!profile || (profile.role as string) !== 'admin') {
      await supabase.auth.signOut()
      return 'Tu cuenta no tiene rol de administrador. Contacta al administrador del sistema.'
    }
    currentUser.value = (profile.username as string) || emailOrUser
    isAdmin.value = true
    try { await reloadQuizzes() } catch { /* keeps whatever is already loaded */ }
    return null
  }

  async function logout() {
    if (SUPABASE_ENABLED) await supabase.auth.signOut().catch(() => null)
    if (DRIVE && session.value) await apiLogout()
    if (DRIVE && attempt.value?.code) clearSavedAttempt()
    session.value = null
    currentUser.value = null
    isAdmin.value = false
    attempt.value = null
    if (DRIVE) apiListQuizzes().then(l => { quizzes.value = l }).catch(() => null) // vuelve a la vista pública
  }

  function publishedQuizzes() {
    return quizzes.value.filter(q => q.published)
  }

  // ── Exam attempt ────────────────────────────────────────
  const SAVED_KEY = 'qs_attempt_code'
  const clearSavedAttempt = () => { try { localStorage.removeItem(SAVED_KEY) } catch { /* sin storage */ } }
  let progressTimer: ReturnType<typeof setTimeout> | null = null

  /** Guarda en el servidor lo respondido hasta ahora (con pausa, para no saturar el script). */
  function scheduleProgress() {
    if (progressTimer) clearTimeout(progressTimer)
    progressTimer = setTimeout(() => { void flushProgress() }, 3000)
  }
  async function flushProgress() {
    if (progressTimer) { clearTimeout(progressTimer); progressTimer = null }
    const a = attempt.value
    if (!DRIVE || !a?.code || a.result) return
    try { await apiSaveProgress(a.code, a.answers, a.signals, a.qTimes) } catch { /* se reintenta con la próxima respuesta o al entregar */ }
  }

  /** Retoma un examen desde su código o enlace (backend Drive). */
  async function resumeAttempt(code: string) {
    const p = await apiGetExam(code.trim().toUpperCase())
    currentUser.value = p.name
    attempt.value = attemptFromPayload(p)
    try { localStorage.setItem(SAVED_KEY, p.code) } catch { /* sin storage */ }
  }
  const savedAttemptCode = () => { try { return localStorage.getItem(SAVED_KEY) ?? '' } catch { return '' } }

  /** Enlace de candidato /i/<token>: crea el intento o lo retoma (el tiempo sigue corriendo). */
  async function openInvite(token: string) {
    const p = await apiOpenInvite(token.trim())
    currentUser.value = p.name
    attempt.value = attemptFromPayload(p)
    if (!p.submitted) { try { localStorage.setItem(SAVED_KEY, p.code) } catch { /* sin storage */ } }
    return p
  }

  async function startAttempt(quiz: Quiz) {
    const now = Date.now()

    if (DRIVE) {
      const p = await apiStartExam(quiz.id, currentUser.value ?? '')
      attempt.value = attemptFromPayload(p)
      try { localStorage.setItem(SAVED_KEY, p.code) } catch { /* sin storage */ }
      return
    }

    if (SUPABASE_ENABLED) {
      // Fetch via RPC so is_correct is NEVER sent to the browser
      const { data: safe, error } = await supabase.rpc('get_quiz_for_exam', { p_quiz_id: quiz.id })
      if (error || !safe) throw new Error(error?.message ?? 'Quiz no disponible')
      const safeQuiz = mapQuiz(safe as DbRow)
      const questions = drawQuestions(safeQuiz)
      const snapshot = {
        questionsPerExam: safeQuiz.questionsPerExam,
        pointsPerQuestion: safeQuiz.pointsPerQuestion,
        passingScore: safeQuiz.passingScore,
        maxScore: questions.reduce((s, q) => s + unitsOf(q), 0) * safeQuiz.pointsPerQuestion,
      }
      const { data: row, error: err2 } = await supabase.from('attempts').insert({
        quiz_id: safeQuiz.id,
        user_name: currentUser.value ?? 'anon',
        expires_at: new Date(now + safeQuiz.timeLimitMinutes * 60_000).toISOString(),
        quiz_snapshot: snapshot,
      }).select('id').single()
      if (err2) throw new Error(err2.message)
      attempt.value = {
        id: row.id as string,
        quizId: safeQuiz.id,
        quiz: safeQuiz,
        questions,
        answers: Object.fromEntries(questions.map(q => [q.id, null])),
        startedAt: now,
        expiresAt: now + safeQuiz.timeLimitMinutes * 60_000,
      }
    } else {
      const safeQuiz: Quiz = JSON.parse(JSON.stringify(quiz))
      const questions = drawQuestions(safeQuiz)
      attempt.value = {
        quizId: safeQuiz.id,
        quiz: safeQuiz,
        questions,
        answers: Object.fromEntries(questions.map(q => [q.id, null])),
        startedAt: now,
        expiresAt: now + safeQuiz.timeLimitMinutes * 60_000,
      }
    }
  }

  /** Registra una señal anti-trampas (cambio de pestaña, blur, paste…) y la persiste. */
  function pushSignal(k: string, q?: number, v?: string) {
    const a = attempt.value
    if (!a || a.result) return
    if (!a.signals) a.signals = []
    a.signals.push({ t: Date.now(), k, q, v })
    if (a.signals.length > 600) a.signals = a.signals.slice(-600)
    if (DRIVE) scheduleProgress()
  }

  /** Acumula milisegundos de pantalla en la pregunta `q` (1-based). */
  function addQTime(q: number, ms: number) {
    const a = attempt.value
    if (!a || a.result || q < 1) return
    if (!a.qTimes) a.qTimes = {}
    a.qTimes[q] = (a.qTimes[q] ?? 0) + ms
  }

  function setAnswer(questionId: string, optionId: string) {
    if (!attempt.value) return
    attempt.value.answers[questionId] = optionId
    if (DRIVE) scheduleProgress()
    if (SUPABASE_ENABLED && attempt.value.id) {
      supabase.from('answers').upsert({
        attempt_id: attempt.value.id,
        question_id: questionId,
        selected_option_id: optionId,
      }, { onConflict: 'attempt_id,question_id' }).then(() => null)
    }
  }

  async function submitAttempt(reason: 'manual' | 'time_expired'): Promise<AttemptResult> {
    const a = attempt.value!

    if (DRIVE && a.code) {
      if (a.result) return a.result
      if (progressTimer) { clearTimeout(progressTimer); progressTimer = null }
      let last: unknown
      for (let i = 0; i < 3; i++) { // la red móvil falla: se reintenta antes de rendirse
        try {
          const result = await apiSubmitExam(a.code, a.answers, reason, a.signals, a.qTimes)
          a.result = result
          clearSavedAttempt()
          return result
        } catch (e) {
          last = e
          await new Promise(r => setTimeout(r, 1500 * (i + 1)))
        }
      }
      throw new Error(errMsg(last))
    }

    if (SUPABASE_ENABLED && a.id) {
      const { data, error } = await supabase.rpc('submit_attempt', {
        p_attempt_id: a.id,
        p_reason: reason,
      })
      if (error) throw new Error(error.message)
      const result = data as AttemptResult
      a.result = result
      return result
    }

    // Local mode: client-side scoring (unidades: ítems de group, correctas de multi, 1 por mcq)
    let correct = 0, incorrect = 0, unanswered = 0, maxUnits = 0
    for (const q of a.questions) {
      if (q.type === 'group') {
        const picks: Record<string, string> = {}
        for (const pair of String(a.answers[q.id] ?? '').split(',')) {
          const [k, v] = pair.split(':')
          if (k && v) picks[k] = v
        }
        for (const it of q.items ?? []) {
          maxUnits++
          const oid = picks[it.id]
          if (!oid) { unanswered++; continue }
          it.options.find(o => o.id === oid)?.isCorrect ? correct++ : incorrect++
        }
        continue
      }
      if (q.type === 'multi') {
        const picked = new Set(String(a.answers[q.id] ?? '').split(',').filter(Boolean))
        const rights = q.options.filter(o => o.isCorrect)
        maxUnits += rights.length
        if (!picked.size) { unanswered += rights.length; continue }
        const hits = rights.filter(o => picked.has(o.id)).length
        const wrongPicks = q.options.filter(o => !o.isCorrect && picked.has(o.id)).length
        const earn = Math.max(0, hits - wrongPicks)
        correct += earn; incorrect += rights.length - earn
        continue
      }
      maxUnits++
      const optId = a.answers[q.id]
      if (optId === null) { unanswered++; continue }
      q.options.find(o => o.id === optId)?.isCorrect ? correct++ : incorrect++
    }
    const result: AttemptResult = {
      score: correct * a.quiz.pointsPerQuestion,
      maxScore: maxUnits * a.quiz.pointsPerQuestion,
      passingScore: a.quiz.passingScore,
      passed: correct * a.quiz.pointsPerQuestion >= a.quiz.passingScore,
      correctCount: correct,
      incorrectCount: incorrect,
      unansweredCount: unanswered,
      submittedAt: Date.now(),
      reason,
    }
    a.result = result
    return result
  }

  // ── Admin CRUD ──────────────────────────────────────────
  function canPublish(quiz: Quiz): string | null {
    const reserved = quiz.questions.filter(q => q.isPinned || q.fixedPosition !== null).length
    if (quiz.questions.length < quiz.questionsPerExam)
      return `El banco tiene ${quiz.questions.length} preguntas y el examen pide ${quiz.questionsPerExam}.`
    if (reserved > quiz.questionsPerExam)
      return `Hay ${reserved} fijas/con posición, pero el examen solo lleva ${quiz.questionsPerExam}.`
    const maxUnits = quiz.questions.map(unitsOf).sort((a, b) => b - a).slice(0, quiz.questionsPerExam).reduce((s, u) => s + u, 0)
    if (quiz.passingScore > maxUnits * quiz.pointsPerQuestion)
      return 'El mínimo supera el puntaje máximo.'
    return null
  }

  /** Drive: guarda el quiz completo (un solo archivo JSON) y deja en el store la versión que devolvió el servidor. */
  async function driveSave(q: Quiz): Promise<Quiz> {
    const saved = await apiSaveQuiz(q)
    const i = quizzes.value.findIndex(x => x.id === saved.id)
    if (i >= 0) quizzes.value[i] = saved; else quizzes.value.push(saved)
    return saved
  }
  const cloneQuiz = (id: string): Quiz => {
    const q = quizzes.value.find(x => x.id === id)
    if (!q) throw new Error('Quiz no encontrado')
    return JSON.parse(JSON.stringify(q)) as Quiz
  }

  async function upsertQuiz(data: Omit<Quiz, 'questions' | 'published' | 'id'> & { id?: string; published?: boolean }): Promise<string> {
    if (DRIVE) {
      const cur = data.id ? quizzes.value.find(q => q.id === data.id) : undefined
      const base: Quiz = cur ? JSON.parse(JSON.stringify(cur)) : { id: newId(), questions: [], published: false } as unknown as Quiz
      return (await driveSave({ ...base, ...data, id: base.id, published: data.published ?? base.published })).id
    }
    if (SUPABASE_ENABLED) {
      const row = {
        title: data.title, entity: data.entity,
        time_limit_minutes: data.timeLimitMinutes,
        questions_per_exam: data.questionsPerExam,
        points_per_question: data.pointsPerQuestion,
        passing_score: data.passingScore,
        ...(data.published !== undefined ? { published: data.published } : {}),
      }
      if (data.id) {
        const { error } = await supabase.from('quizzes').update(row).eq('id', data.id)
        if (error) throw new Error(error.message)
        const idx = quizzes.value.findIndex(q => q.id === data.id)
        if (idx >= 0) quizzes.value[idx] = { ...quizzes.value[idx], ...data, id: data.id }
        return data.id
      } else {
        const { data: row2, error } = await supabase.from('quizzes').insert(row).select('id').single()
        if (error) throw new Error(error.message)
        const newId = row2.id as string
        quizzes.value.push({ ...data, id: newId, questions: [], published: false })
        return newId
      }
    } else {
      if (data.id) {
        const idx = quizzes.value.findIndex(q => q.id === data.id)
        if (idx >= 0) { quizzes.value[idx] = { ...quizzes.value[idx], ...data, id: data.id }; localPersist(quizzes.value) }
        return data.id
      }
      const id = newId()
      quizzes.value.push({ ...data, id, questions: [], published: data.published ?? false })
      localPersist(quizzes.value)
      return id
    }
  }

  async function removeQuiz(id: string) {
    if (DRIVE) {
      await apiDeleteQuiz(id)
      quizzes.value = quizzes.value.filter(q => q.id !== id)
      return
    }
    if (SUPABASE_ENABLED) {
      const { error } = await supabase.from('quizzes').delete().eq('id', id)
      if (error) throw new Error(error.message)
    }
    quizzes.value = quizzes.value.filter(q => q.id !== id)
    if (!SUPABASE_ENABLED) localPersist(quizzes.value)
  }

  async function togglePublish(id: string): Promise<string | null> {
    const quiz = quizzes.value.find(q => q.id === id)
    if (!quiz) return 'Quiz no encontrado.'
    if (!quiz.published) {
      const err = canPublish(quiz)
      if (err) return err
    }
    const next = !quiz.published
    if (DRIVE) {
      try {
        const saved = await apiSetPublished(id, next)
        const i = quizzes.value.findIndex(q => q.id === id)
        if (i >= 0) quizzes.value[i] = saved
        return null
      } catch (e) { return errMsg(e) }
    }
    if (SUPABASE_ENABLED) {
      const { error } = await supabase.from('quizzes').update({ published: next }).eq('id', id)
      if (error) return error.message
    }
    quiz.published = next
    if (!SUPABASE_ENABLED) localPersist(quizzes.value)
    return null
  }

  /** Carga masiva: en Drive es UNA sola llamada, sin importar cuántas preguntas sean. */
  async function addQuestions(quizId: string, list: Omit<Question, 'id'>[]): Promise<number> {
    if (DRIVE) {
      const quiz = cloneQuiz(quizId)
      for (const q of list) quiz.questions.push({ ...q, id: newId(), options: q.options.map(o => ({ ...o, id: newId() })) })
      await driveSave(quiz)
      return list.length
    }
    for (const q of list) await addQuestion(quizId, q)
    return list.length
  }

  /** Importa un quiz completo desde JSON (por ejemplo el seed convertido). Reemplaza si el id ya existe. */
  async function importQuiz(q: Quiz): Promise<string> {
    if (DRIVE) {
      const cur = quizzes.value.find(x => x.id === q.id)
      return (await driveSave({ ...q, published: false, version: cur?.version })).id
    }
    if (SUPABASE_ENABLED) throw new Error('Importar JSON no está disponible con Supabase')
    const copy: Quiz = { ...JSON.parse(JSON.stringify(q)), published: false }
    const i = quizzes.value.findIndex(x => x.id === copy.id)
    if (i >= 0) quizzes.value[i] = copy; else quizzes.value.push(copy)
    localPersist(quizzes.value)
    return copy.id
  }

  async function addQuestion(quizId: string, q: Omit<Question, 'id'>): Promise<Question> {
    if (DRIVE) {
      const quiz = cloneQuiz(quizId)
      const question: Question = { ...q, id: newId(), options: q.options.map(o => ({ ...o, id: newId() })) }
      quiz.questions.push(question)
      await driveSave(quiz)
      return question
    }
    if (SUPABASE_ENABLED) {
      const { data: qRow, error } = await supabase.from('questions').insert({
        quiz_id: quizId, prompt: q.prompt, explanation: q.explanation,
        is_pinned: q.isPinned, fixed_position: q.fixedPosition,
      }).select('id').single()
      if (error) throw new Error(error.message)
      const qId = qRow.id as string
      const opts = await Promise.all(q.options.map((o, i) =>
        supabase.from('options').insert({ question_id: qId, label: o.label, is_correct: o.isCorrect, position: i }).select('id').single()
          .then(({ data }) => ({ ...o, id: data?.id as string }))
      ))
      const question: Question = { ...q, id: qId, options: opts }
      const quiz = quizzes.value.find(x => x.id === quizId)
      if (quiz) quiz.questions.push(question)
      return question
    } else {
      const question: Question = { ...q, id: newId(), options: q.options.map(o => ({ ...o, id: newId() })) }
      const quiz = quizzes.value.find(x => x.id === quizId)!
      quiz.questions.push(question)
      localPersist(quizzes.value)
      return question
    }
  }

  async function updateQuestion(quizId: string, questionId: string, data: Partial<Omit<Question, 'id'>>) {
    if (DRIVE) {
      const quiz = cloneQuiz(quizId)
      const idx = quiz.questions.findIndex(q => q.id === questionId)
      if (idx >= 0) quiz.questions[idx] = { ...quiz.questions[idx], ...data }
      await driveSave(quiz)
      return
    }
    if (SUPABASE_ENABLED) {
      const { error } = await supabase.from('questions').update({
        prompt: data.prompt, explanation: data.explanation,
        is_pinned: data.isPinned, fixed_position: data.fixedPosition,
      }).eq('id', questionId)
      if (error) throw new Error(error.message)
      if (data.options) {
        await supabase.from('options').delete().eq('question_id', questionId)
        await Promise.all(data.options.map((o, i) =>
          supabase.from('options').insert({ question_id: questionId, label: o.label, is_correct: o.isCorrect, position: i })
        ))
      }
    }
    const quiz = quizzes.value.find(x => x.id === quizId)
    if (quiz) {
      const idx = quiz.questions.findIndex(q => q.id === questionId)
      if (idx >= 0) quiz.questions[idx] = { ...quiz.questions[idx], ...data }
    }
    if (!SUPABASE_ENABLED) localPersist(quizzes.value)
  }

  async function removeQuestion(quizId: string, questionId: string) {
    if (DRIVE) {
      const quiz = cloneQuiz(quizId)
      quiz.questions = quiz.questions.filter(q => q.id !== questionId)
      if (quiz.published && quiz.questions.length < quiz.questionsPerExam) quiz.published = false
      await driveSave(quiz)
      return
    }
    if (SUPABASE_ENABLED) {
      const { error } = await supabase.from('questions').delete().eq('id', questionId)
      if (error) throw new Error(error.message)
    }
    const quiz = quizzes.value.find(x => x.id === quizId)
    if (quiz) {
      quiz.questions = quiz.questions.filter(q => q.id !== questionId)
      if (quiz.published && quiz.questions.length < quiz.questionsPerExam) quiz.published = false
    }
    if (!SUPABASE_ENABLED) localPersist(quizzes.value)
  }

  return {
    quizzes, currentUser, isAdmin, attempt, loading, dbError, session, canEdit,
    init, login, adminLogin, logout, reloadQuizzes, publishedQuizzes,
    startAttempt, setAnswer, submitAttempt, resumeAttempt, savedAttemptCode, flushProgress,
    openInvite, pushSignal, addQTime,
    upsertQuiz, removeQuiz, canPublish, togglePublish,
    addQuestion, addQuestions, importQuiz, updateQuestion, removeQuestion,
  }
})
