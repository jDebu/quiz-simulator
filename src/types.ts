export interface Option {
  id: string
  label: string
  isCorrect: boolean
}

export interface Question {
  id: string
  prompt: string
  options: Option[]
  explanation: string
  isPinned: boolean
  fixedPosition: number | null
}

export interface Quiz {
  id: string
  title: string
  entity: string
  timeLimitMinutes: number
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
  answers: Record<string, string | null>
  startedAt: number
  expiresAt: number
  result?: AttemptResult
}
