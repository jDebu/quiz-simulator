export interface Option {
  id: string
  label: string
  isCorrect: boolean
  /** Justificación corta (por qué es o no correcta) — solo visible en el detalle admin */
  why?: string
}

export type QuestionType = 'mcq' | 'open' | 'multi' | 'group'

/** Sub-ítem de una pregunta 'group' (afirmación Yes/No, target de matching,
 *  hueco de código). Cada uno es single-choice y vale 1 punto. */
export interface QuestionItem {
  id: string
  /** Afirmación o target: "An AI agent uses a model…", "Voicemail recordings (WAV)" */
  text: string
  options: Option[]
}

/** Repregunta sugerida para el entrevistador (preguntas abiertas) */
export interface OpenProbe {
  /** Cuándo aplicarla, ej. "Si no habla de idempotencia" */
  when: string
  question: string
  /** Qué se espera escuchar */
  expect: string
}

export interface Question {
  id: string
  /** 'mcq' (default) = 1 correcta; 'multi' = varias correctas;
   * 'group' = sub-ítems single-choice (Yes/No, matching, huecos);
   * 'open' = texto libre (entrevista) */
  type?: QuestionType
  prompt: string
  options: Option[]
  /** Solo 'group': sub-ítems a evaluar (cada uno con sus opciones) */
  items?: QuestionItem[]
  /** Bloque de código/diagrama mostrado bajo el enunciado (huecos como [1], [2]) */
  code?: string
  /** Placeholder para adjuntar una captura/imagen del enunciado (URL o data URI) */
  image?: string
  explanation: string
  isPinned: boolean
  fixedPosition: number | null

  /* ── Preguntas abiertas (type: 'open') — guía para el evaluador ── */
  /** Concepto evaluado, ej. "Conocimiento avanzado de Python" */
  concept?: string
  conceptDetail?: string
  /** Respuesta esperada de un perfil senior (referencia de evaluación) */
  expectedAnswer?: string
  /** Repreguntas si el candidato no toca algún punto */
  probes?: OpenProbe[]
  /** Señales negativas */
  redFlags?: string[]
  /** Señales positivas */
  goodSigns?: string[]
  /** Recordatorio de conceptos para el entrevistador */
  reference?: string
}

export interface Quiz {
  id: string
  title: string
  entity: string
  /** 'exam' (default) = preguntas de opción múltiple con puntaje;
   * 'interview' = preguntas abiertas con timer por pregunta, evaluación cualitativa */
  mode?: 'exam' | 'interview'
  /** true = el postulante no puede volver a preguntas anteriores ni saltar con los números */
  noBack?: boolean
  timeLimitMinutes: number
  /** Modo interview: segundos máximos por pregunta antes de avanzar */
  timePerQuestionSeconds?: number
  questionsPerExam: number
  pointsPerQuestion: number
  passingScore: number
  published: boolean
  questions: Question[]
  /** Solo backend Drive: control de concurrencia al guardar */
  version?: number
  updatedAt?: string
}

export interface AttemptResult {
  score: number
  maxScore: number
  passingScore: number
  passed: boolean
  correctCount: number
  incorrectCount: number
  unansweredCount: number
  /** Modo interview: cuántas preguntas abiertas respondió (evaluación queda pendiente) */
  answeredCount?: number
  /** 'exam' | 'interview' — copiado del intento en Drive */
  mode?: string
  submittedAt: number
  reason: 'manual' | 'time_expired'
}

/** Señal de comportamiento registrada durante el intento (anti-trampas nivel 1).
 *  k: 'tabAway' (cambió de pestaña/minimizó) | 'winAway' (la ventana perdió foco,
 *     ej. abrió OTRO navegador o app) | 'back' (volvió; v = segundos fuera) |
 *     'paste' (pegó texto; v = caracteres) | 'copy' (copió, ej. la pregunta) |
 *     'mouseOut' (el puntero salió de la ventana — señal débil). */
export interface AttemptSignal {
  /** Timestamp ms */
  t: number
  k: string
  /** Número de pregunta (1-based) en pantalla cuando ocurrió */
  q?: number
  v?: string
}

export interface Attempt {
  id?: string
  /** Código único del examen (backend Drive): sirve para retomarlo desde un enlace */
  code?: string
  candidateName?: string
  quizId: string
  quiz: Quiz
  questions: Question[]
  /** mcq: optionId por pregunta; open: texto de la respuesta */
  answers: Record<string, string | null>
  startedAt: number
  expiresAt: number
  result?: AttemptResult
  /** Señales anti-trampas acumuladas (se envían con cada guardado) */
  signals?: AttemptSignal[]
  /** Milisegundos acumulados por número de pregunta (1-based) */
  qTimes?: Record<number, number>
}
