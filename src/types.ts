export interface Option {
  id: string
  label: string
  isCorrect: boolean
}

export type QuestionType = 'mcq' | 'open'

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
  /** 'mcq' (default) = opción múltiple; 'open' = respuesta de texto libre (entrevista) */
  type?: QuestionType
  prompt: string
  options: Option[]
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
}
