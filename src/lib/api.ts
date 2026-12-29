/**
 * Cliente del Apps Script «quiz-db.gs» (base de datos en Google Drive).
 * Todas las llamadas son POST `text/plain` (petición "simple": sin preflight CORS) y SÍ se lee la respuesta.
 */
import type { Quiz, AttemptResult, Question, AttemptSignal } from '../types'

const URL_ = (import.meta.env.VITE_QUIZ_API_URL as string | undefined) ?? ''
export const API_ENABLED = !!URL_

const TOKEN_KEY = 'qs_admin_token'
export const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) ?? '' } catch { return '' } }
export const setToken = (t: string) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY) } catch { /* sin storage */ } }

export class ApiError extends Error {
  constructor(message: string, public code: 'network' | 'auth' | 'conflict' | 'server' = 'server') { super(message) }
}

async function call<T>(action: string, body: Record<string, unknown> = {}, withToken = false): Promise<T> {
  if (!URL_) throw new ApiError('Falta VITE_QUIZ_API_URL', 'server')
  let res: Response
  try {
    res = await fetch(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...body, action, token: withToken ? getToken() : undefined }),
    })
  } catch {
    throw new ApiError('No se pudo conectar con el servidor. Revisa tu internet.', 'network')
  }
  let data: { ok?: boolean; error?: string } & Record<string, unknown>
  try { data = await res.json() } catch { throw new ApiError('Respuesta no válida del servidor (¿publicaste una nueva versión del script?)', 'server') }
  if (!data.ok) {
    const msg = String(data.error ?? 'Error del servidor')
    throw new ApiError(msg.replace(/^CONFLICT:\s*/, ''), /^CONFLICT/.test(msg) ? 'conflict' : /Sesión|desactivado|administrador puede/i.test(msg) ? 'auth' : 'server')
  }
  return data as T
}

/* ── Tipos de respuesta ── */
export type Role = 'admin' | 'operator'
export interface SessionUser { username: string; name: string; role: Role; active: boolean; quizIds: string[] }
export interface ExamPayload {
  code: string
  submitted: boolean
  name: string
  quiz: { id: string; title: string; mode?: 'exam' | 'interview'; timeLimitMinutes: number; timePerQuestionSeconds?: number | null; noBack?: boolean; questionsPerExam: number; pointsPerQuestion: number; passingScore: number }
  questions?: Pick<Question, 'id' | 'prompt' | 'options' | 'type' | 'concept' | 'items' | 'code' | 'image'>[]
  answers?: Record<string, string>
  /** Señales anti-trampas ya guardadas en el intento (al retomar) */
  signals?: AttemptSignal[]
  /** Ms por número de pregunta ya acumulados */
  qTimes?: Record<number, number>
  startedAt?: number
  expiresAt?: number
  serverNow?: number
  result?: AttemptResult
}
export interface AttemptRow {
  code: string; startedAt: string; submittedAt: string; name: string; quizId: string; quizTitle: string
  score: number; maxScore: number; passingScore: number; passed: boolean
  correctCount: number; incorrectCount: number; unansweredCount: number; reason: string; minutes: number
  /** Columna «Veredicto IA» de la hoja Intentos ("nivel · recomendación"), si ya se evaluó */
  aiVerdict?: string
}
export interface DetailRow { code: string; name: string; n: number; questionId: string; prompt: string; answer: string; correct: string; result: string }

/* ── Público ── */
export const apiListQuizzes = () => call<{ quizzes: Quiz[] }>('listQuizzes').then(r => r.quizzes.map(q => ({ ...q, questions: [] })))
export const apiStartExam = (quizId: string, name: string) => call<ExamPayload>('startExam', { quizId, name })
export const apiGetExam = (code: string) => call<ExamPayload>('getExam', { code })
/** Enlace de candidato /i/<token>: crea el intento la primera vez o lo retoma.
 *  (campo `iv`: `token` está reservado para la sesión admin y call() lo limpia en acciones públicas) */
export const apiOpenInvite = (token: string) => call<ExamPayload>('openInvite', { iv: token })
export interface InviteInfo { token: string; name: string; quizId: string; quizTitle: string }
export const apiCreateInvite = (quizId: string, name: string) => call<{ invite: InviteInfo }>('createInvite', { quizId, name }, true).then(r => r.invite)
export const apiSaveProgress = (code: string, answers: Record<string, string | null>, signals?: AttemptSignal[], qTimes?: Record<number, number>) =>
  call('saveProgress', { code, answers, signals, qTimes })
export const apiSubmitExam = (code: string, answers: Record<string, string | null>, reason: string, signals?: AttemptSignal[], qTimes?: Record<number, number>) =>
  call<{ result: AttemptResult }>('submitExam', { code, answers, reason, signals, qTimes }).then(r => r.result)

/* ── Sesión ── */
export async function apiLogin(username: string, password: string): Promise<SessionUser> {
  const r = await call<{ token: string; user: SessionUser }>('login', { username, password })
  setToken(r.token)
  return r.user
}
export const apiMe = () => call<{ user: SessionUser }>('me', {}, true).then(r => r.user)
export async function apiLogout() { try { await call('logout', {}, true) } catch { /* ya expirada */ } setToken('') }
export const apiChangePassword = (oldPassword: string, newPassword: string) => call('changePassword', { oldPassword, newPassword }, true)

/* ── Admin / operador ── */
export const apiAdminListQuizzes = () => call<{ quizzes: Quiz[] }>('adminListQuizzes', {}, true).then(r => r.quizzes)
export const apiSaveQuiz = (quiz: Quiz) => call<{ quiz: Quiz }>('saveQuiz', { quiz, baseVersion: quiz.version }, true).then(r => r.quiz)
export const apiDeleteQuiz = (id: string) => call('deleteQuiz', { id }, true)
export const apiSetPublished = (id: string, published: boolean) => call<{ quiz: Quiz }>('setPublished', { id, published }, true).then(r => r.quiz)
export const apiListAttempts = (quizId?: string) => call<{ attempts: AttemptRow[] }>('listAttempts', { quizId }, true).then(r => r.attempts)
export const apiExportAttempts = (quizId: string) => call<{ attempts: AttemptRow[]; details: DetailRow[] }>('exportAttempts', { quizId }, true)

/* ── Evaluación IA ── */
export interface EvalPerQuestion { n: number; veredicto: 'correcta' | 'parcial' | 'incorrecta' | 'sin respuesta'; nota: string; senior: boolean }
export interface Evaluation {
  status: 'ok' | 'error' | 'pending'
  model: string
  evaluatedAt?: string
  queuedAt?: string
  nivel?: string; recomendacion?: string; resumenCorto?: string; reporteReclutador?: string
  sospechaApoyo?: 'ninguna' | 'leve' | 'alta'; evidenciaSospecha?: string
  porPregunta?: EvalPerQuestion[]
  error?: string
}
export interface EvalModelInfo { id: string; label: string; configured: boolean }
export const apiEvalModels = () => call<{ models: EvalModelInfo[] }>('evalModels', {}, true).then(r => r.models)
export const apiEvaluateAttempt = (code: string, modelId: string, retry = false) =>
  call<{ queued: boolean; position?: number; evaluation?: Evaluation }>('evaluateAttempt', { code, modelId, retry }, true)
export const apiEvalStatus = (code: string) =>
  call<{ evaluations: Record<string, Evaluation>; pending: { modelId: string; position: number }[]; queueSize: number }>('evalStatus', { code }, true)

export interface AttemptDoc {
  code: string; name: string; quizId: string; quizTitle: string; startedAt: string; submittedAt: string | null
  mode?: string
  answers: Record<string, string>; result: AttemptResult | null
  snapshot: Question[]
  /** Señales anti-trampas del intento */
  signals?: AttemptSignal[]
  /** Ms por número de pregunta (clave como string al venir de JSON) */
  qTimes?: Record<string, number>
  /** Evaluaciones IA por modelo (id → resultado) */
  evaluations?: Record<string, Evaluation>
}
export const apiAttemptDetail = (code: string) => call<{ attempt: AttemptDoc }>('getAttemptDetail', { code }, true).then(r => r.attempt)

/* ── Usuarios (solo admin) ── */
export const apiListUsers = () => call<{ users: SessionUser[] }>('listUsers', {}, true).then(r => r.users)
export const apiSaveUser = (user: Partial<SessionUser> & { username: string; password?: string }) => call<{ user: SessionUser }>('saveUser', { user }, true).then(r => r.user)
export const apiDeleteUser = (username: string) => call('deleteUser', { username }, true)
