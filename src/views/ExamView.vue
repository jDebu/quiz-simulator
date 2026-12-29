<template>
  <header class="app-header">
    <b>Simulador CAS</b>
    <span>
      {{ store.currentUser }}
      <template v-if="attempt?.code">
        · Código <b>{{ attempt.code }}</b>
        <button class="btn sec sm" style="margin-left:6px" @click="copyLink">{{ copied ? '¡Copiado!' : 'Copiar enlace' }}</button>
      </template>
    </span>
  </header>

  <div class="main" v-if="attempt">
    <!-- 3-minute warning banner (non-blocking, above question/sidebar columns) -->
    <div v-if="submitError" class="time-warning">
      <span>⚠️ {{ submitError }}</span>
    </div>
    <div v-if="showWarning" class="time-warning">
      <span>⚠️ ¡Quedan 3 minutos! Responde las preguntas restantes antes de que se acabe el tiempo.</span>
      <button @click="showWarning = false" aria-label="Cerrar aviso">✕</button>
    </div>

    <div class="exam-layout" v-if="questions.length">
      <!-- Entrevista: pregunta abierta con caja de texto + dictado por voz -->
      <section v-if="isInterview" class="card">
        <div class="mu">
          Pregunta {{ currentIndex + 1 }} de {{ questions.length }} · Respondidas {{ answeredCount }}
        </div>
        <div class="progress-bar">
          <i :style="{ width: progress + '%' }"></i>
        </div>

        <div v-if="perQSeconds" style="display:flex;justify-content:space-between;align-items:baseline;margin:6px 0">
          <span class="mu">Tiempo para esta pregunta</span>
          <b class="timer" :class="{ warning: qRemaining <= 30 && qRemaining > 10, danger: qRemaining <= 10 }" style="font-size:18px">{{ formatTime(qRemaining) }}</b>
        </div>

        <span v-if="currentQ?.concept" class="badge dr" style="display:inline-block;margin-bottom:6px">{{ currentQ.concept }}</span>
        <p class="question-text">{{ currentQ?.prompt }}</p>

        <VoiceTextarea
          ref="vtRef"
          :model-value="answerText"
          :rows="8"
          @update:model-value="setText"
        />

        <div class="nav">
          <button v-if="!noBack" class="btn sec" :disabled="currentIndex === 0" @click="prevQ">← Anterior</button>
          <button
            v-if="currentIndex < questions.length - 1"
            class="btn sec"
            @click="nextQ"
          >Siguiente →</button>
          <button v-else class="btn" @click="submitManual">Finalizar entrevista</button>
        </div>

        <p v-if="unansweredCount && !noBack" class="mu" style="margin-top:8px;font-size:13px">
          {{ unansweredCount }} pregunta(s) aún sin responder — puedes volver con los números.
        </p>

        <div v-if="!noBack" class="nav-dots">
          <button
            v-for="(q, i) in questions"
            :key="q.id"
            :class="{ answered: isAnswered(q.id), current: i === currentIndex }"
            @click="goTo(i)"
            :aria-label="'Ir a pregunta ' + (i + 1)"
          >{{ i + 1 }}</button>
        </div>
      </section>

      <!-- Examen: preguntas de opción múltiple -->
      <section v-else class="card">
        <div class="mu">
          Pregunta {{ currentIndex + 1 }} de {{ questions.length }} · Respondidas {{ answeredCount }}
        </div>
        <div class="progress-bar">
          <i :style="{ width: progress + '%' }"></i>
        </div>

        <p class="question-text">{{ currentQ.prompt }}</p>

        <!-- Bloque de código / diagrama (los [n] son los huecos que se responden abajo) -->
        <pre v-if="currentQ.code" class="code-block">{{ currentQ.code }}</pre>
        <img v-if="currentQ.image" :src="currentQ.image" class="q-image" alt="Imagen del enunciado" />

        <!-- multi: varias opciones correctas (no avanza solo) -->
        <template v-if="currentQ.type === 'multi'">
          <button
            v-for="opt in currentQ.options"
            :key="opt.id"
            class="option-btn"
            :class="{ selected: pickedMulti.has(opt.id) }"
            @click="toggleMulti(opt.id)"
          >
            <b :class="{ on: pickedMulti.has(opt.id) }">{{ pickedMulti.has(opt.id) ? '✓' : ' ' }}</b>
            {{ opt.label }}
          </button>
          <p class="mu" style="font-size:13px">Selecciona todas las que apliquen. Usa «Siguiente» para continuar.</p>
        </template>

        <!-- group: sub-ítems single-choice (Yes/No, matching, huecos de código) -->
        <template v-else-if="currentQ.type === 'group'">
          <div v-for="(it, j) in currentQ.items" :key="it.id" class="group-item">
            <p class="group-item-text"><span class="group-item-num">{{ j + 1 }}</span>{{ it.text }}</p>
            <!-- Yes/No u opciones cortas → botones -->
            <div v-if="it.options.length <= 3 && it.options.every(o => o.label.length <= 14)" class="group-opts">
              <button
                v-for="o in it.options"
                :key="o.id"
                class="chip-btn"
                :class="{ selected: itemPick(it.id) === o.id }"
                @click="pickItem(it.id, o.id)"
              >{{ o.label }}</button>
            </div>
            <!-- Pool de matching o valores de código → select -->
            <select
              v-else
              class="group-select"
              :value="itemPick(it.id) ?? ''"
              @change="pickItem(it.id, ($event.target as HTMLSelectElement).value)"
            >
              <option value="" disabled>Selecciona…</option>
              <option v-for="o in it.options" :key="o.id" :value="o.id">{{ o.label }}</option>
            </select>
          </div>
        </template>

        <!-- mcq: una sola opción, avanza al marcar -->
        <template v-else>
          <button
            v-for="(opt, i) in currentQ.options"
            :key="opt.id"
            class="option-btn"
            :class="{ selected: attempt.answers[currentQ.id] === opt.id }"
            @click="selectAnswer(opt.id)"
          >
            <b>{{ 'ABCDE'[i] }}</b>
            {{ opt.label }}
          </button>
        </template>

        <div class="nav">
          <button v-if="!noBack" class="btn sec" :disabled="currentIndex === 0" @click="mcqPrev()">← Anterior</button>
          <button
            v-if="currentIndex < questions.length - 1"
            class="btn sec"
            @click="mcqNext()"
          >Siguiente →</button>
          <button
            v-else
            class="btn"
            :disabled="!allAnswered"
            @click="submit('manual')"
          >Finalizar examen</button>
        </div>

        <p v-if="currentIndex === questions.length - 1 && !allAnswered && !noBack" class="err" style="margin-top:8px">
          Te faltan {{ unansweredCount }} pregunta(s). Usa los números para volver a ellas.
        </p>

        <div v-if="!noBack" class="nav-dots">
          <button
            v-for="(q, i) in questions"
            :key="q.id"
            :class="{ answered: isAnswered(q.id), current: i === currentIndex }"
            @click="currentIndex = i"
            :aria-label="'Ir a pregunta ' + (i + 1)"
          >{{ i + 1 }}</button>
        </div>
      </section>

      <!-- Sidebar -->
      <aside class="exam-sidebar">
        <div class="card">
          <div class="mu" style="text-align:center">Tiempo restante</div>
          <div
            class="timer"
            :class="{ warning: remaining <= 180 && remaining > 60, danger: remaining <= 60 }"
          >{{ formatTime(remaining) }}</div>
        </div>

        <div class="card">
          <h2 style="font-size:15px;margin-bottom:8px">Indicaciones</h2>
          <ul v-if="isInterview">
            <li>Cada pregunta tiene su propio tiempo; al agotarse se pasa a la siguiente.</li>
            <li>Puedes escribir o dictar (botón 🎤). El dictado se suma a lo escrito.</li>
            <li v-if="noBack">No puedes volver a preguntas anteriores.</li>
            <li v-else>Puedes volver y editar respuestas anteriores con los números.</li>
            <li>En la última pregunta pulsa «Finalizar entrevista».</li>
          </ul>
          <ul v-else>
            <li>Responde antes de que termine el tiempo.</li>
            <li>Al marcar una opción pasas a la siguiente pregunta.</li>
            <li>En preguntas de varias respuestas o de varios enunciados, marca lo que corresponda y pulsa «Siguiente».</li>
            <li v-if="noBack">No puedes volver a preguntas anteriores.</li>
            <li v-else>Puedes volver y editar respuestas anteriores.</li>
            <li>Debes responder todas las preguntas para finalizar.</li>
          </ul>
        </div>

        <div class="card warn">
          <h2 style="font-size:15px;margin-bottom:8px">Prohibiciones</h2>
          <ul>
            <li>Mantén la cámara encendida durante todo el examen.</li>
            <li style="display:none">No uses IA (ChatGPT, Copilot, etc.) para resolver.</li>
            <li style="display:none">No consultes apuntes ni sitios web.</li>
            <li style="display:none">No cambies de pestaña ni de ventana.</li>
          </ul>
        </div>
      </aside>
    </div>
  </div>

  <!-- Result modal -->
  <div v-if="result" class="modal">
    <div class="card modal-card">
      <template v-if="result.mode === 'interview'">
        <p class="mu">Entrevista finalizada</p>
        <div style="font-size:44px">✅</div>
        <h1 style="font-size:20px;margin:6px 0">¡Tus respuestas fueron registradas!</h1>
        <p class="mu">
          {{ result.reason === 'time_expired' ? 'Se agotó el tiempo y la entrevista se envió automáticamente. ' : '' }}
          Respondiste {{ result.answeredCount ?? 0 }} de {{ questions.length || '—' }} preguntas. El equipo técnico las revisará.
        </p>
      </template>
      <template v-else-if="result.reason === 'time_expired'">
        <div style="font-size:44px">⏰</div>
        <h1 style="color:var(--ko);font-size:22px;margin:6px 0">¡Se acabó el tiempo!</h1>
        <p class="mu">Tu examen se envió automáticamente con las respuestas que alcanzaste a marcar.</p>
      </template>
      <template v-else>
        <p class="mu">Examen finalizado</p>

        <div class="score">{{ result.score }} / {{ result.maxScore }}</div>
        <span class="badge" :class="result.passed ? 'ok' : 'ko'">
          {{ result.passed ? 'APROBADO' : 'NO APROBADO' }}
        </span>

        <p class="mu" style="margin-top:14px">
          Correctas: <b>{{ result.correctCount }}</b> ·
          Incorrectas: <b>{{ result.incorrectCount }}</b> ·
          Sin responder: <b>{{ result.unansweredCount }}</b><br>
          Puntaje mínimo para aprobar: {{ result.passingScore }}
        </p>
      </template>

      <p class="mu" style="margin-top:10px">
        Tu sesión terminó. Ya no puedes volver a entrar a esta prueba — cierra esta pestaña.
      </p>

      <button class="btn full" @click="closeTab">Cerrar pestaña</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useAppStore } from '../store'
import type { AttemptResult } from '../store'
import { BACKEND } from '../store'
import VoiceTextarea from '../components/VoiceTextarea.vue'

const store = useAppStore()
const router = useRouter()
const attempt = computed(() => store.attempt)
const questions = computed(() => store.attempt?.questions ?? [])
const isInterview = computed(() => store.attempt?.quiz.mode === 'interview')
const perQSeconds = computed(() => store.attempt?.quiz.timePerQuestionSeconds ?? null)

const currentIndex = ref(0)
const currentQ = computed(() => questions.value[currentIndex.value])
const remaining = ref(0)
const showWarning = ref(false)
const warned = ref(false)
const result = ref<AttemptResult | null>(null)
const noBack = computed(() => !!store.attempt?.quiz.noBack)
const submitError = ref('')
const copied = ref(false)
let retryTimer: ReturnType<typeof setTimeout> | null = null

async function copyLink() {
  const url = `${location.origin}${location.pathname}#/e/${store.attempt?.code ?? ''}`
  try { await navigator.clipboard.writeText(url) } catch { window.prompt('Copia tu enlace:', url) }
  copied.value = true
  setTimeout(() => { copied.value = false }, 2000)
}

/** Una respuesta cuenta: opción elegida (mcq), texto no vacío (open),
 *  al menos 1 pick (multi) o todos los sub-ítems elegidos (group). */
function isAnswered(qid: string): boolean {
  const v = attempt.value?.answers[qid]
  if (typeof v === 'string' && v.trim()) {
    const q = questions.value.find(x => x.id === qid)
    if (q?.type === 'group') {
      const done = new Set(v.split(',').map(p => p.split(':')[0]))
      return (q.items ?? []).every(it => done.has(it.id))
    }
    return true
  }
  return v != null
}

const answeredCount = computed(() => questions.value.filter(q => isAnswered(q.id)).length)
const unansweredCount = computed(() => questions.value.length - answeredCount.value)
const allAnswered = computed(() => unansweredCount.value === 0)
const progress = computed(() => ((currentIndex.value + 1) / Math.max(questions.value.length, 1)) * 100)

/* Entrevista: texto libre + timer por pregunta */
const vtRef = ref<InstanceType<typeof VoiceTextarea> | null>(null)
const qRemaining = ref(0)

/* Timer por pregunta persistente: guarda cuándo se abrió cada pregunta
   (por código de intento), así al reabrir el enlace el tiempo no se reinicia. */
let qStartTimes: Record<number, number> = {}
const qtKey = () => `qs_qtimes_${attempt.value?.code ?? ''}`
function loadQTimes() {
  try { qStartTimes = JSON.parse(localStorage.getItem(qtKey()) ?? '{}') } catch { qStartTimes = {} }
}
function saveQTimes() {
  try { localStorage.setItem(qtKey(), JSON.stringify(qStartTimes)) } catch { /* sin storage */ }
}
/** Milisegundos restantes para la pregunta `i` según su primer apertura. */
function qElapsedLeft(i: number): number {
  const per = perQSeconds.value ?? 0
  const start = qStartTimes[i] ?? Date.now()
  return Math.max(0, per - Math.floor((Date.now() - start) / 1000))
}
function clearQTimes() {
  try { localStorage.removeItem(qtKey()) } catch { /* sin storage */ }
}

const answerText = computed(() => {
  const q = currentQ.value
  const v = q ? attempt.value?.answers[q.id] : ''
  return typeof v === 'string' ? v : ''
})

function setText(v: string) {
  const q = currentQ.value
  if (q) store.setAnswer(q.id, v)
}

/* ── Anti-trampas: señales de comportamiento ── */
let qEnteredAt = Date.now()      // cuándo se mostró la pregunta actual
let awayStartedAt = 0            // cuándo salió de la pestaña/ventana (0 = aquí)
let lastMouseOut = 0             // throttle del mouseout

/** Tiempo de pantalla de la pregunta actual (descontando lo que estuvo fuera). */
function trackQTime() {
  const el = Date.now() - qEnteredAt
  if (el > 0) store.addQTime(currentIndex.value + 1, el)
  qEnteredAt = Date.now()
}

function onVis() {
  if (result.value) return
  if (document.hidden) {
    if (!awayStartedAt) {
      awayStartedAt = Date.now()
      trackQTime()
      store.pushSignal('tabAway', currentIndex.value + 1)
    }
  } else if (awayStartedAt) {
    store.pushSignal('back', currentIndex.value + 1, String(Math.round((Date.now() - awayStartedAt) / 1000)))
    awayStartedAt = 0
  }
}
/** blur = la ventana perdió foco (otro navegador, otra app). Si además se ocultó
 *  la pestaña, onVis ya marcó awayStartedAt y aquí solo anotamos el motivo. */
function onBlur() {
  if (result.value) return
  if (!document.hidden) {
    if (!awayStartedAt) { awayStartedAt = Date.now(); trackQTime() }
    store.pushSignal('winAway', currentIndex.value + 1)
  }
}
function onFocus() {
  if (awayStartedAt && !document.hidden) {
    store.pushSignal('back', currentIndex.value + 1, String(Math.round((Date.now() - awayStartedAt) / 1000)))
    awayStartedAt = 0
  }
}
function onPaste(e: ClipboardEvent) {
  if (result.value) return
  const len = e.clipboardData?.getData('text/plain').length ?? 0
  store.pushSignal('paste', currentIndex.value + 1, String(len))
}
function onCopy() {
  if (result.value) return
  store.pushSignal('copy', currentIndex.value + 1)
}
/** Señal débil: el puntero sale de la ventana (no prueba que mire afuera, pero
 *  repetirlo mucho junto a respuestas largas es sospechoso). */
function onMouseOut(e: MouseEvent) {
  if (result.value || e.relatedTarget) return
  const now = Date.now()
  if (now - lastMouseOut < 10000) return // máx. 1 cada 10 s
  lastMouseOut = now
  store.pushSignal('mouseOut', currentIndex.value + 1)
}

function goTo(i: number) {
  vtRef.value?.detener?.() // corta el dictado antes de cambiar de pregunta
  trackQTime()
  currentIndex.value = i
  if (perQSeconds.value) {
    if (!qStartTimes[i]) { qStartTimes[i] = Date.now(); saveQTimes() }
    qRemaining.value = qElapsedLeft(i)
  }
}
const nextQ = () => goTo(Math.min(currentIndex.value + 1, questions.value.length - 1))
const prevQ = () => goTo(Math.max(currentIndex.value - 1, 0))

function submitManual() {
  // Con noBack el candidato ya no puede volver atrás: preguntar si envía con pendientes no tiene sentido
  if (!noBack.value && unansweredCount.value > 0 &&
      !window.confirm(`Te faltan ${unansweredCount.value} pregunta(s) sin responder. ¿Enviar de todos modos?`)) return
  void submit('manual')
}

let examTimer: ReturnType<typeof setInterval> | null = null

function formatTime(s: number): string {
  const m = Math.floor(s / 60)
  const sec = s % 60
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

function selectAnswer(optionId: string) {
  if (!store.attempt || result.value) return
  store.setAnswer(currentQ.value.id, optionId)
  if (currentIndex.value < questions.value.length - 1) {
    setTimeout(() => { currentIndex.value++ }, 220)
  }
}

/** multi: ids elegidos, ordenados por posición en options (formato "idA,idE"). */
const pickedMulti = computed<Set<string>>(() => {
  const q = currentQ.value
  if (!q || q.type !== 'multi') return new Set()
  return new Set(String(attempt.value?.answers[q.id] ?? '').split(',').filter(Boolean))
})
function toggleMulti(optionId: string) {
  const q = currentQ.value
  if (!store.attempt || result.value || !q || q.type !== 'multi') return
  const cur = pickedMulti.value
  const next = new Set(cur)
  if (next.has(optionId)) next.delete(optionId); else next.add(optionId)
  store.setAnswer(q.id, q.options.filter(o => next.has(o.id)).map(o => o.id).join(','))
}

/** group: lee/escribe el pick de un sub-ítem (formato "itemId:optId,..."). */
function itemPick(itemId: string): string | null {
  const q = currentQ.value
  if (!q) return null
  const pair = String(attempt.value?.answers[q.id] ?? '').split(',')
    .find(p => p.split(':')[0] === itemId)
  return pair ? pair.split(':')[1] : null
}
function pickItem(itemId: string, optionId: string) {
  const q = currentQ.value
  if (!store.attempt || result.value || !q || q.type !== 'group' || !optionId) return
  const picks = new Map<string, string>()
  String(attempt.value?.answers[q.id] ?? '').split(',').filter(Boolean).forEach(p => {
    const [k, v] = p.split(':')
    if (k && v) picks.set(k, v)
  })
  picks.set(itemId, optionId)
  store.setAnswer(q.id, (q.items ?? []).filter(it => picks.has(it.id)).map(it => `${it.id}:${picks.get(it.id)}`).join(','))
}

/** mcq: navegación directa por índice (sin dots en modo noBack) */
const mcqPrev = () => { trackQTime(); currentIndex.value = Math.max(currentIndex.value - 1, 0) }
const mcqNext = () => { trackQTime(); currentIndex.value = Math.min(currentIndex.value + 1, questions.value.length - 1) }

async function submit(reason: 'manual' | 'time_expired') {
  if (examTimer) { clearInterval(examTimer); examTimer = null }
  trackQTime() // cierra el tiempo de la última pregunta vista
  try {
    result.value = await store.submitAttempt(reason)
    submitError.value = ''
    clearQTimes()
  } catch (err) {
    console.error('Error al enviar examen:', err)
    if (BACKEND === 'drive') {
      // No se inventa un resultado: las respuestas ya están guardadas y se reintenta el envío
      submitError.value = 'No se pudo enviar tu examen (revisa tu internet). Reintentando… No cierres esta página.'
      retryTimer = setTimeout(() => { void submit(reason) }, 5000)
      return
    }
    result.value = {
      score: 0, maxScore: 0, passingScore: 0, passed: false,
      correctCount: 0, incorrectCount: 0, unansweredCount: 0,
      submittedAt: Date.now(), reason,
    }
  }
}

/** Al terminar NO se redirige al login: la sesión queda finalizada y la
 *  prueba no se puede reintentar. Intenta cerrar la pestaña (los
 *  navegadores solo lo permiten si la abrió un script); si no se puede,
 *  el mensaje ya le dice que la cierre. */
function closeTab() {
  window.close()
}

onMounted(() => {
  if (!store.attempt) { router.push('/'); return }
  if (store.attempt.result) { // examen retomado que ya estaba entregado
    result.value = store.attempt.result
    return
  }
  remaining.value = Math.max(0, Math.floor((store.attempt.expiresAt - Date.now()) / 1000))

  loadQTimes()
  if (perQSeconds.value) {
    if (!qStartTimes[0]) { qStartTimes[0] = Date.now(); saveQTimes() }
    qRemaining.value = qElapsedLeft(0)
  }

  // Listeners anti-trampas (solo mientras dura el intento)
  qEnteredAt = Date.now()
  document.addEventListener('visibilitychange', onVis)
  window.addEventListener('blur', onBlur)
  window.addEventListener('focus', onFocus)
  document.addEventListener('paste', onPaste)
  document.addEventListener('copy', onCopy)
  document.addEventListener('mouseout', onMouseOut)

  examTimer = setInterval(() => {
    if (!store.attempt) return
    remaining.value = Math.max(0, Math.floor((store.attempt.expiresAt - Date.now()) / 1000))

    if (remaining.value <= 180 && !warned.value) {
      warned.value = true
      showWarning.value = true
    }
    if (remaining.value <= 0) {
      clearInterval(examTimer!)
      examTimer = null
      submit('time_expired')
      return
    }
    // Timer por pregunta (entrevista): se recalcula desde el timestamp guardado
    // (resiste reabrir el intento y el throttling de pestañas en segundo plano)
    if (isInterview.value && perQSeconds.value && !result.value) {
      qRemaining.value = qElapsedLeft(currentIndex.value)
      if (qRemaining.value <= 0) {
        if (currentIndex.value < questions.value.length - 1) nextQ()
        else submit('time_expired')
      }
    }
  }, 1000)
})

onUnmounted(() => {
  if (retryTimer) clearTimeout(retryTimer)
  if (examTimer) clearInterval(examTimer)
  trackQTime()
  void store.flushProgress()
  document.removeEventListener('visibilitychange', onVis)
  window.removeEventListener('blur', onBlur)
  window.removeEventListener('focus', onFocus)
  document.removeEventListener('paste', onPaste)
  document.removeEventListener('copy', onCopy)
  document.removeEventListener('mouseout', onMouseOut)
})
</script>
