<template>
  <header class="app-header">
    <b>Simulador CAS · Resultados</b>
    <div style="display:flex;gap:10px;align-items:center">
      <button class="btn sec sm" @click="$router.push('/admin')">← Quizzes</button>
      <button class="btn sec sm" @click="doLogout">Cerrar sesión</button>
    </div>
  </header>

  <div class="main">
    <div v-if="!isDrive" class="card warn">
      Los resultados solo están disponibles con el backend de Google Drive (Apps Script).
    </div>

    <template v-else>
      <div class="row">
        <div>
          <h1 style="font-size:21px">Resultados de intentos</h1>
          <p class="mu">Cada intento también queda guardado como JSON en Drive y en la hoja de cálculo.</p>
        </div>
        <button class="btn sec" :disabled="!quizFilter || exporting" @click="exportQuiz">
          {{ exporting ? 'Exportando…' : '↓ Exportar Excel del quiz' }}
        </button>
      </div>

      <div class="card">
        <div class="row" style="justify-content:flex-start">
          <div style="flex:1;min-width:200px">
            <input v-model="search" placeholder="Buscar por nombre o código…" aria-label="Buscar" />
          </div>
          <div style="width:280px">
            <select v-model="quizFilter" aria-label="Quiz" @change="load">
              <option value="">Todos los quizzes</option>
              <option v-for="q in store.quizzes" :key="q.id" :value="q.id">{{ q.title }}</option>
            </select>
          </div>
          <button class="btn sec sm" :disabled="loadingList" @click="load">
            {{ loadingList ? 'Cargando…' : '↻ Actualizar' }}
          </button>
        </div>

        <p v-if="listError" class="err" style="margin-top:8px">{{ listError }}</p>

        <div class="table-wrap" style="margin-top:10px">
          <table v-if="filtered.length">
            <thead>
              <tr>
                <th>Código</th>
                <th>Postulante</th>
                <th>Quiz</th>
                <th>Puntaje</th>
                <th>Resultado</th>
                <th>A/I/SR</th>
                <th>Fecha</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in filtered" :key="a.code">
                <td><b style="font-family:ui-monospace,monospace">{{ a.code }}</b></td>
                <td>{{ a.name }}</td>
                <td style="max-width:200px">{{ a.quizTitle }}</td>
                <td>{{ isInterviewQuiz(a.quizId) ? '—' : `${a.score}/${a.maxScore}` }}</td>
                <td>
                  <span v-if="isInterviewQuiz(a.quizId)" class="badge dr">Pendiente</span>
                  <span v-else class="badge" :class="a.passed ? 'ok' : 'ko'">
                    {{ a.passed ? 'Aprobado' : 'No aprobó' }}
                  </span>
                  <div v-if="a.aiVerdict" class="badge" style="margin-top:4px;font-size:11px">IA: {{ a.aiVerdict }}</div>
                </td>
                <td class="mu">{{ a.correctCount }}/{{ a.incorrectCount }}/{{ a.unansweredCount }}</td>
                <td class="mu">{{ fmtDate(a.submittedAt) }}<div style="font-size:12px">{{ a.reason === 'time_expired' ? 'Por tiempo' : 'Manual' }} · {{ a.minutes }} min</div></td>
                <td>
                  <div class="acts">
                    <button class="btn sec sm" @click="openDetail(a.code)">Detalle</button>
                    <button class="btn sec sm" @click="exportOne(a.code)" :disabled="detailLoading === a.code">↓ Excel</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="mu" style="text-align:center;padding:24px">
            {{ loadingList ? 'Cargando resultados…' : 'No hay intentos registrados.' }}
          </p>
        </div>
      </div>
    </template>
  </div>

  <!-- Detail modal -->
  <div v-if="detail" class="modal" style="align-items:flex-start;overflow:auto;padding:20px">
    <div class="card" style="max-width:680px;width:100%;margin:0">
      <div class="row">
        <div>
          <h2 style="font-size:17px;margin:0">{{ detail.name }} · {{ detail.code }}</h2>
          <p class="mu" style="margin-top:2px">{{ detail.quizTitle }}</p>
        </div>
        <span v-if="detail.result && detail.mode === 'interview'" class="badge dr">Pendiente de evaluación</span>
        <span v-else-if="detail.result" class="badge" :class="detail.result.passed ? 'ok' : 'ko'">
          {{ detail.result.passed ? 'Aprobado' : 'No aprobó' }} · {{ detail.result.score }}/{{ detail.result.maxScore }}
        </span>
      </div>
      <p class="mu" style="font-size:13px">
        Inicio: {{ fmtDate(detail.startedAt) }} · Entrega: {{ detail.submittedAt ? fmtDate(detail.submittedAt) : 'sin entregar' }}
      </p>

      <!-- Evaluación IA -->
      <div v-if="hasOpenQuestions" style="margin-top:10px;border:1px solid var(--bd);border-radius:10px;padding:10px 12px">
        <div class="row" style="justify-content:flex-start;gap:8px">
          <div style="position:relative">
            <button class="btn sm" :disabled="evalBusy || !evalModels.some(m => m.configured)" @click="evalMenu = !evalMenu">
              {{ evalBusy ? 'Encolando…' : 'Probar Evaluación ▾' }}
            </button>
            <div v-if="evalMenu" style="position:absolute;top:110%;left:0;z-index:5;background:var(--card);border:1px solid var(--bd);border-radius:8px;min-width:230px;box-shadow:0 6px 20px #0006">
              <button
                v-for="m in evalModels" :key="m.id"
                class="btn sec sm" style="display:block;width:100%;text-align:left;border:none;border-radius:0"
                :disabled="!m.configured"
                @click="tryEvaluate(m.id)"
              >
                {{ hasEval(m.id) ? '↻ ' : '' }}{{ m.label }}{{ m.configured ? (hasEval(m.id) ? ' (re-evaluar)' : '') : ' — falta API key' }}
              </button>
            </div>
          </div>
          <span v-if="evalPendingLabel()" class="badge dr" style="font-size:12px">{{ evalPendingLabel() }}</span>
          <span class="mu" style="font-size:12px">Evaluación IA (referencial)</span>
        </div>

        <!-- Paneles por modelo -->
        <div v-for="e in evalList" :key="e.model" style="margin-top:10px;border-top:1px solid var(--bd);padding-top:8px">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span class="badge" :class="NIVEL_CLS[e.ev.nivel ?? ''] ?? ''">{{ e.ev.nivel ?? '—' }}</span>
            <span class="badge" :class="e.ev.recomendacion === 'avanzar' ? 'ok' : e.ev.recomendacion === 'avanzar con dudas' ? 'dr' : 'ko'">{{ e.ev.recomendacion ?? '—' }}</span>
            <span v-if="e.ev.sospechaApoyo && e.ev.sospechaApoyo !== 'ninguna'" class="badge ko">⚠ sospecha: {{ e.ev.sospechaApoyo }}</span>
            <span class="mu" style="font-size:12px">según {{ evalModelLabel(e.model) }}<template v-if="e.ev.evaluatedAt"> · {{ fmtDate(e.ev.evaluatedAt) }}</template></span>
          </div>
          <template v-if="e.ev.status === 'ok'">
            <p style="font-size:13px;margin:6px 0 0">{{ e.ev.resumenCorto }} <button class="btn sec sm" style="padding:0 8px" @click="copyText(e.ev.resumenCorto ?? '')">Copiar</button></p>
            <details style="margin-top:6px">
              <summary class="mu" style="font-size:13px;cursor:pointer">Reporte para el reclutador</summary>
              <pre style="white-space:pre-wrap;font-size:13px;background:var(--bg);border-radius:8px;padding:8px 12px;margin-top:6px">{{ e.ev.reporteReclutador }}</pre>
            </details>
            <p v-if="e.ev.evidenciaSospecha" class="mu" style="font-size:12px;margin-top:4px">Evidencia: {{ e.ev.evidenciaSospecha }}</p>
          </template>
          <p v-else-if="e.ev.status === 'error'" class="err" style="font-size:12px;margin-top:4px">Error: {{ e.ev.error }}</p>
        </div>
      </div>

      <div style="margin-top:12px">
        <div v-for="(q, i) in detail.snapshot" :key="q.id" style="padding:10px 0;border-bottom:1px solid var(--bd)">
          <b style="font-size:14px">{{ i + 1 }}. {{ q.prompt }}</b>
          <span v-if="verdictOf(i + 1)" class="badge" :class="VERDICT[verdictOf(i + 1)!.veredicto]?.cls" style="margin-left:8px;font-size:11px">{{ VERDICT[verdictOf(i + 1)!.veredicto]?.label }}</span>
          <p v-if="q.concept" class="mu" style="font-size:12px;margin-top:2px">{{ q.concept }}</p>
          <p v-if="verdictOf(i + 1)?.nota" class="mu" style="font-size:12px;margin-top:2px">IA: {{ verdictOf(i + 1)!.nota }}</p>

          <!-- Pregunta abierta: respuesta de texto del candidato -->
          <template v-if="q.type === 'open'">
            <div style="margin-top:6px;background:var(--bg);border:1px solid var(--bd);border-radius:8px;padding:8px 12px;white-space:pre-wrap;font-size:13px">
              {{ typeof detail.answers[q.id] === 'string' && detail.answers[q.id] ? detail.answers[q.id] : 'Sin respuesta' }}
            </div>
            <p v-if="signalSummary(detail, i + 1)" class="mu" style="font-size:12px;margin-top:4px;color:var(--ko)">
              ⚠ {{ signalSummary(detail, i + 1) }}
            </p>
            <p v-if="qTimeOf(detail, i + 1)" class="mu" style="font-size:12px;margin-top:2px">
              Tiempo en esta pregunta: {{ qTimeOf(detail, i + 1) }}
            </p>
            <details v-if="q.expectedAnswer || q.probes?.length || q.redFlags?.length || q.reference" style="margin-top:6px">
              <summary class="mu" style="font-size:13px;cursor:pointer">Guía de evaluación</summary>
              <div style="font-size:13px;margin-top:6px;display:grid;gap:6px">
                <p v-if="q.expectedAnswer"><b>Esperado (senior):</b> {{ q.expectedAnswer }}</p>
                <template v-if="q.probes?.length">
                  <p><b>Repreguntas:</b></p>
                  <ul style="margin:0;padding-left:18px">
                    <li v-for="(p, j) in q.probes" :key="j">{{ p.when }} → “{{ p.question }}” <span class="mu">({{ p.expect }})</span></li>
                  </ul>
                </template>
                <template v-if="q.redFlags?.length">
                  <p><b>🚩 Red flags:</b></p>
                  <ul style="margin:0;padding-left:18px;color:var(--ko)">
                    <li v-for="(f, j) in q.redFlags" :key="j">{{ f }}</li>
                  </ul>
                </template>
                <template v-if="q.goodSigns?.length">
                  <p><b>✅ Buenas señales:</b></p>
                  <ul style="margin:0;padding-left:18px;color:var(--ok)">
                    <li v-for="(f, j) in q.goodSigns" :key="j">{{ f }}</li>
                  </ul>
                </template>
                <p v-if="q.reference" class="mu"><b>Referencia:</b> {{ q.reference }}</p>
              </div>
            </details>
          </template>

          <!-- Pregunta compuesta: un resultado por sub-ítem -->
          <template v-else-if="q.type === 'group'">
            <div v-for="(it, j) in q.items" :key="it.id" style="margin-top:6px;border:1px solid var(--bd);border-radius:8px;padding:8px 12px">
              <b style="font-size:13px">{{ i + 1 }}.{{ j + 1 }} {{ it.text }}</b>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
                <span
                  v-for="o in it.options" :key="o.id"
                  style="font-size:12px;padding:3px 10px;border-radius:999px;border:1px solid var(--bd)"
                  :style="o.id === groupPick(detail.answers[q.id], it.id)
                    ? (o.isCorrect ? 'background:var(--okb);color:var(--ok);border-color:var(--ok)' : 'background:var(--kob);color:var(--ko);border-color:var(--ko)')
                    : (o.isCorrect ? 'background:var(--okb);color:var(--ok);opacity:.7' : '')"
                >
                  {{ o.label }}<b v-if="o.id === groupPick(detail.answers[q.id], it.id)"> ← marcada</b><b v-else-if="o.isCorrect"> (correcta)</b>
                </span>
              </div>
              <div v-if="!groupPick(detail.answers[q.id], it.id)" class="mu" style="font-size:12px;margin-top:4px">Sin respuesta</div>
              <div v-if="it.options.some(o => o.why)" class="mu" style="font-size:12px;margin-top:6px;line-height:1.5">
                <div v-for="o in it.options.filter(o => o.why)" :key="'w' + o.id"><b>{{ o.label }}:</b> {{ o.why }}</div>
              </div>
            </div>
          </template>

          <!-- Multi-selección: todas las marcadas vs todas las correctas -->
          <div v-else-if="q.type === 'multi'" class="opts-grid" style="margin-top:6px">
            <div
              v-for="o in q.options" :key="o.id"
              class="opt-card"
              :style="multiPicked(detail.answers[q.id], o.id)
                ? (o.isCorrect ? 'background:var(--okb);border-color:var(--ok);color:var(--ok)' : 'background:var(--kob);border-color:var(--ko);color:var(--ko)')
                : (o.isCorrect ? 'background:var(--okb);border-color:var(--ok);color:var(--ok);opacity:.75' : '')"
            >
              <div style="display:flex;justify-content:space-between;gap:6px;align-items:baseline">
                <b>{{ o.label }}</b>
                <span v-if="multiPicked(detail.answers[q.id], o.id) || o.isCorrect" style="font-size:11px;white-space:nowrap;opacity:.85">
                  {{ multiPicked(detail.answers[q.id], o.id) ? 'marcada' : 'correcta' }}
                </span>
              </div>
              <div v-if="o.why" class="mu opt-why">{{ o.why }}</div>
            </div>
            <div v-if="!detail.answers[q.id]" class="mu" style="font-size:13px">Sin respuesta</div>
          </div>

          <!-- Opción múltiple -->
          <div v-else class="opts-grid" style="margin-top:6px">
            <div
              v-for="o in q.options" :key="o.id"
              class="opt-card"
              :style="o.id === detail.answers[q.id]
                ? (o.isCorrect ? 'background:var(--okb);border-color:var(--ok);color:var(--ok)' : 'background:var(--kob);border-color:var(--ko);color:var(--ko)')
                : (o.isCorrect ? 'background:var(--okb);border-color:var(--ok);color:var(--ok);opacity:.75' : '')"
            >
              <div style="display:flex;justify-content:space-between;gap:6px;align-items:baseline">
                <b>{{ o.label }}</b>
                <span v-if="o.id === detail.answers[q.id] || o.isCorrect" style="font-size:11px;white-space:nowrap;opacity:.85">
                  {{ o.id === detail.answers[q.id] ? 'marcada' : 'correcta' }}
                </span>
              </div>
              <div v-if="o.why" class="mu opt-why">{{ o.why }}</div>
            </div>
            <div v-if="!detail.answers[q.id]" class="mu" style="font-size:13px">Sin respuesta</div>
          </div>

          <p v-if="q.type !== 'open' && q.explanation" class="mu" style="font-size:13px;margin-top:6px;font-style:italic">
            {{ q.explanation }}
          </p>
        </div>
      </div>

      <div class="acts" style="justify-content:flex-end;margin-top:16px">
        <button v-if="hasOpenQuestions" class="btn" @click="copyForEval">{{ copied ? '¡Copiado!' : 'Copiar para evaluar' }}</button>
        <button class="btn sec" @click="exportDetail">↓ Excel del intento</button>
        <button class="btn sec" @click="detail = null">Cerrar</button>
      </div>
    </div>
  </div>

  <div v-if="toast" class="toast">{{ toast }}</div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useAppStore, BACKEND } from '../store'
import {
  apiListAttempts, apiExportAttempts, apiAttemptDetail,
  apiEvalModels, apiEvaluateAttempt, apiEvalStatus,
  type AttemptRow, type AttemptDoc, type EvalModelInfo, type EvalPerQuestion,
} from '../lib/api'
import * as XLSX from 'xlsx'

const store = useAppStore()
const router = useRouter()
const isDrive = BACKEND === 'drive'

/** El quiz del intento es modo entrevista (evaluación queda pendiente). */
function isInterviewQuiz(quizId: string) {
  return store.quizzes.find(q => q.id === quizId)?.mode === 'interview'
}

const attempts = ref<AttemptRow[]>([])
const search = ref('')
const quizFilter = ref('')
const loadingList = ref(false)
const listError = ref('')
const exporting = ref(false)
const detail = ref<AttemptDoc | null>(null)
const detailLoading = ref('')

onMounted(() => { if (isDrive) void load() })

const filtered = computed(() => {
  const t = search.value.toLowerCase()
  return attempts.value.filter(a => (a.name + ' ' + a.code).toLowerCase().includes(t))
})

async function load() {
  loadingList.value = true
  listError.value = ''
  try {
    attempts.value = await apiListAttempts(quizFilter.value || undefined)
  } catch (e) {
    listError.value = e instanceof Error ? e.message : 'No se pudieron cargar los resultados'
  } finally {
    loadingList.value = false
  }
}

function fmtDate(v: string | number | null | undefined) {
  if (!v) return '—'
  const d = new Date(v)
  return isNaN(d.getTime()) ? String(v) : d.toLocaleString()
}

/** group: opción elegida para un sub-ítem (formato "itemId:optId,..."). */
function groupPick(raw: unknown, itemId: string): string | null {
  const pair = String(raw ?? '').split(',').find(p => p.split(':')[0] === itemId)
  return pair ? pair.split(':')[1] ?? null : null
}
/** multi: ¿la opción está entre las marcadas? (formato "idA,idE"). */
function multiPicked(raw: unknown, optId: string): boolean {
  return String(raw ?? '').split(',').includes(optId)
}

async function openDetail(code: string) {
  detailLoading.value = code
  try {
    evalMenu.value = false
    void loadEvalModels()
    void refreshEvalStatus()
    detail.value = await apiAttemptDetail(code)
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'No se pudo abrir el intento')
  } finally {
    detailLoading.value = ''
  }
}

const ATTEMPT_HEADERS = ['Código', 'Inicio', 'Entrega', 'Postulante', 'QuizId', 'Quiz', 'Puntaje', 'Máximo', 'Mínimo', 'Aprobado', 'Correctas', 'Incorrectas', 'Sin responder', 'Motivo', 'Minutos']
function attemptRow(a: AttemptRow) {
  return [a.code, fmtDate(a.startedAt), fmtDate(a.submittedAt), a.name, a.quizId, a.quizTitle,
    a.score, a.maxScore, a.passingScore, a.passed ? 'SI' : 'NO',
    a.correctCount, a.incorrectCount, a.unansweredCount, a.reason, a.minutes]
}

async function exportQuiz() {
  if (!quizFilter.value) return
  exporting.value = true
  try {
    const { attempts: att, details } = await apiExportAttempts(quizFilter.value)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ATTEMPT_HEADERS, ...att.map(attemptRow)]), 'Intentos')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Código', 'Postulante', 'N°', 'Enunciado', 'Respuesta', 'Correcta', 'Resultado'],
      ...details.map(d => [d.code, d.name, d.n, d.prompt, d.answer, d.correct, d.result]),
    ]), 'Detalle')
    const title = store.quizzes.find(q => q.id === quizFilter.value)?.title ?? 'resultados'
    XLSX.writeFile(wb, `${title.replace(/[^\wáéíóúñ -]/gi, '').slice(0, 40)}_resultados.xlsx`)
    showToast(`${att.length} intento(s) exportados`)
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'No se pudo exportar')
  } finally {
    exporting.value = false
  }
}

function attemptSheet(doc: AttemptDoc) {
  const hasVerdicts = Object.values(doc.evaluations ?? {}).some(e => e.status === 'ok' && e.porPregunta?.length)
  const rows = [['N°', 'Enunciado', 'Respuesta del postulante', 'Opción correcta', 'Resultado', ...(hasVerdicts ? ['Veredicto IA', 'Nota IA'] : [])]]
  const firstOk = Object.values(doc.evaluations ?? {}).find(e => e.status === 'ok')
  doc.snapshot.forEach((q, i) => {
    const sel = doc.answers[q.id]
    const vp = firstOk?.porPregunta?.find(p => p.n === i + 1)
    const tail = hasVerdicts ? [vp?.veredicto ?? '', vp?.nota ?? ''] : []
    if (q.type === 'group') {
      // Una fila por sub-ítem, igual que la hoja «Detalle» del backend
      ;(q.items ?? []).forEach((it, j) => {
        const oid = groupPick(sel, it.id)
        const chosen = it.options.find(o => o.id === oid)
        const right = it.options.find(o => o.isCorrect)
        const res = !chosen ? 'sin responder' : chosen.isCorrect ? 'correcta' : 'incorrecta'
        rows.push([`${i + 1}.${j + 1}`, it.text, chosen?.label ?? '', right?.label ?? '', res, ...tail])
      })
      return
    }
    if (q.type === 'multi') {
      const picked = String(sel ?? '').split(',').filter(Boolean)
      const selLabel = q.options.filter(o => picked.includes(o.id)).map(o => o.label).join(' + ')
      const rights = q.options.filter(o => o.isCorrect)
      const hits = rights.filter(o => picked.includes(o.id)).length
      const wrong = q.options.filter(o => !o.isCorrect && picked.includes(o.id)).length
      const earn = Math.max(0, hits - wrong)
      const res = !picked.length ? 'sin responder' : earn === rights.length ? 'correcta' : earn === 0 ? 'incorrecta' : `parcial (${earn}/${rights.length})`
      rows.push([String(i + 1), q.prompt, selLabel, rights.map(o => o.label).join(' + '), res, ...tail])
      return
    }
    const selLabel = sel ? q.options.find(o => o.id === sel)?.label ?? sel : (q.type === 'open' ? (doc.answers[q.id] || '(sin respuesta)') : '(sin respuesta)')
    const okLabel = q.options.find(o => o.isCorrect)?.label ?? ''
    const res = q.type === 'open' ? (sel && String(sel).trim() ? 'abierta' : 'sin responder') : (!sel ? 'sin responder' : q.options.find(o => o.id === sel)?.isCorrect ? 'correcta' : 'incorrecta')
    rows.push([String(i + 1), q.prompt, selLabel, okLabel, res, ...tail])
  })
  return rows
}

/** Hoja «Evaluación»: un bloque por modelo con el dictamen completo. */
function evalSheet(doc: AttemptDoc) {
  const rows: (string | number)[][] = []
  for (const [model, ev] of Object.entries(doc.evaluations ?? {})) {
    if (rows.length) rows.push([])
    rows.push(['Modelo', model], ['Estado', ev.status], ['Evaluado', ev.evaluatedAt ? fmtDate(ev.evaluatedAt) : ''])
    if (ev.status === 'error') { rows.push(['Error', ev.error ?? '']); continue }
    rows.push(
      ['Nivel', ev.nivel ?? ''], ['Recomendación', ev.recomendacion ?? ''],
      ['Sospecha de apoyo', ev.sospechaApoyo ?? ''], ['Evidencia', ev.evidenciaSospecha ?? ''],
      [], ['Resumen corto'], [ev.resumenCorto ?? ''],
      [], ['Reporte para el reclutador'], [ev.reporteReclutador ?? ''],
      [], ['N°', 'Veredicto', 'Nota', '¿Senior?'],
      ...(ev.porPregunta ?? []).map(p => [p.n, p.veredicto, p.nota, p.senior ? 'sí' : 'no']),
    )
  }
  return rows
}

/** Hoja anti-trampas: cada señal con hora + tiempos por pregunta. */
function signalsSheet(doc: AttemptDoc) {
  const rows: (string | number)[][] = [['Hora', 'Evento', 'Pregunta N°', 'Detalle']]
  const LABEL: Record<string, string> = {
    tabAway: 'Cambió de pestaña/minimizó',
    winAway: 'Ventana perdió foco (otra app/navegador)',
    back: 'Regresó a la ventana',
    paste: 'Pegó texto',
    copy: 'Copió texto',
    mouseOut: 'Puntero salió de la ventana (señal débil)',
  }
  for (const s of doc.signals ?? []) {
    const detailTxt = s.k === 'back' ? `${s.v} s fuera` : s.k === 'paste' ? `${s.v} caracteres` : (s.v ?? '')
    rows.push([fmtDate(s.t), LABEL[s.k] ?? s.k, s.q ?? '', detailTxt])
  }
  const qt = doc.qTimes ?? {}
  const keys = Object.keys(qt)
  if (keys.length) {
    rows.push([])
    rows.push(['Pregunta N°', 'Tiempo en pantalla'])
    keys.sort((a, b) => Number(a) - Number(b)).forEach(k => rows.push([k, qTimeOf(doc, Number(k))]))
  }
  return rows
}

function exportDetail() {
  if (!detail.value) return
  const doc = detail.value
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Postulante', doc.name], ['Código', doc.code], ['Quiz', doc.quizTitle],
    ['Inicio', fmtDate(doc.startedAt)], ['Entrega', doc.submittedAt ? fmtDate(doc.submittedAt) : 'sin entregar'],
    ['Puntaje', doc.result ? `${doc.result.score}/${doc.result.maxScore}` : '—'],
    [],
    ...attemptSheet(doc),
  ]), 'Intento')
  if ((doc.signals?.length ?? 0) || Object.keys(doc.qTimes ?? {}).length) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(signalsSheet(doc)), 'Señales')
  }
  const evs = evalSheet(doc)
  if (evs.length) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(evs), 'Evaluación')
  }
  XLSX.writeFile(wb, `intento_${doc.code}.xlsx`)
}

async function exportOne(code: string) {
  detailLoading.value = code
  try {
    const doc = await apiAttemptDetail(code)
    const keep = detail.value
    detail.value = doc
    exportDetail()
    detail.value = keep
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'No se pudo exportar')
  } finally {
    detailLoading.value = ''
  }
}

/* ── Señales anti-trampas: resumen por pregunta ── */

/** Resumen corto para el detalle, ej. "cambió de pestaña ×2 · pegó 340 caracteres". */
function signalSummary(doc: AttemptDoc, qnum: number): string {
  const ev = (doc.signals ?? []).filter(s => s.q === qnum)
  if (!ev.length) return ''
  const parts: string[] = []
  const cnt = (k: string) => ev.filter(s => s.k === k).length
  if (cnt('tabAway')) parts.push(`cambió de pestaña/minimizó ×${cnt('tabAway')}`)
  if (cnt('winAway')) parts.push(`la ventana perdió foco (¿otra app/navegador?) ×${cnt('winAway')}`)
  const awaySecs = ev.filter(s => s.k === 'back').reduce((a, s) => a + (Number(s.v) || 0), 0)
  if (awaySecs) parts.push(`estuvo fuera ~${awaySecs} s`)
  const pasteChars = ev.filter(s => s.k === 'paste').reduce((a, s) => a + (Number(s.v) || 0), 0)
  if (cnt('paste')) parts.push(`pegó texto ×${cnt('paste')} (~${pasteChars} caracteres)`)
  if (cnt('copy')) parts.push(`copió texto ×${cnt('copy')}`)
  if (cnt('mouseOut')) parts.push(`puntero fuera de la ventana ×${cnt('mouseOut')} (señal débil)`)
  return parts.join(' · ')
}

function qTimeOf(doc: AttemptDoc, qnum: number): string {
  const ms = doc.qTimes?.[String(qnum)] ?? 0
  if (!ms) return ''
  const s = Math.round(ms / 1000)
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`
}

/* ── Copiar para evaluar: markdown listo para un agente (Claude, etc.) ── */
const hasOpenQuestions = computed(() =>
  !!detail.value?.snapshot.some(q => q.type === 'open')
)
const copied = ref(false)

function evalMarkdown(doc: AttemptDoc): string {
  const lines: string[] = [
    `# Evaluación de entrevista técnica`,
    ``,
    `**Candidato:** ${doc.name}`,
    `**Quiz:** ${doc.quizTitle}`,
    `**Fecha:** ${fmtDate(doc.submittedAt || doc.startedAt)}`,
    `**Respondidas:** ${doc.result?.answeredCount ?? '—'} de ${doc.snapshot.length}`,
    ``,
    `## Instrucciones para el evaluador`,
    ``,
    `Evalúa cada respuesta contra la respuesta esperada y las señales. Al final da:`,
    `1. Nivel estimado del candidato (junior / mid / semi-senior / senior) con justificación.`,
    `2. Fortalezas y puntos débiles frente al perfil del puesto.`,
    `3. Evalúa si las **señales de comportamiento** sugieren apoyo externo (IA, apuntes, otra persona):`,
    `   respuestas muy pulidas vs. tiempo muy corto, pegados de texto largos, cambios de pestaña frecuentes`,
    `   o pérdidas de foco de la ventana (abrir otra app/navegador). Comenta tu sospecha por pregunta.`,
    `4. Recomendación final y un correo breve de feedback para el reclutador.`,
    ``,
  ]

  /* Señales de comportamiento (anti-trampas) */
  const sigs = doc.signals ?? []
  if (sigs.length || Object.keys(doc.qTimes ?? {}).length) {
    lines.push(`## Señales de comportamiento (anti-trampas)`, ``)
    const awayTab = sigs.filter(s => s.k === 'tabAway').length
    const awayWin = sigs.filter(s => s.k === 'winAway').length
    const awaySecs = sigs.filter(s => s.k === 'back').reduce((a, s) => a + (Number(s.v) || 0), 0)
    const pastes = sigs.filter(s => s.k === 'paste')
    const copies = sigs.filter(s => s.k === 'copy').length
    const mouts = sigs.filter(s => s.k === 'mouseOut').length
    lines.push(`- Cambios de pestaña / minimizó el navegador: **${awayTab}**`)
    lines.push(`- La ventana perdió foco (¿abrió otra app o navegador?): **${awayWin}**`)
    lines.push(`- Tiempo total fuera de la entrevista: **~${awaySecs} s**`)
    lines.push(`- Texto pegado desde el portapapeles: **${pastes.length}** veces (~${pastes.reduce((a, s) => a + (Number(s.v) || 0), 0)} caracteres)`)
    lines.push(`- Copió texto (¿mandó la pregunta a una IA?): **${copies}**`)
    lines.push(`- El puntero salió de la ventana: **${mouts}** (señal débil)`)
    lines.push(``, `### Por pregunta`)
    doc.snapshot.forEach((q, i) => {
      const sum = signalSummary(doc, i + 1)
      const t = qTimeOf(doc, i + 1)
      if (sum || t) lines.push(`- **P${i + 1}** (${q.concept || q.prompt.slice(0, 60)}): ${t ? `tiempo ${t}` : ''}${sum ? ` — ${sum}` : ''}`)
    })
    lines.push(``, `> Sin señal en una pregunta = sin eventos detectados. \`mouseOut\` es débil: solo cuenta si se repite mucho.`, ``)
  }

  lines.push(`## Respuestas del candidato`, ``)
  doc.snapshot.forEach((q, i) => {
    if (q.type !== 'open') return
    const ans = typeof doc.answers[q.id] === 'string' ? doc.answers[q.id].trim() : ''
    lines.push(`### ${i + 1}. ${q.concept || q.prompt}`)
    if (q.concept) lines.push(``, `**Pregunta:** ${q.prompt}`)
    if (q.expectedAnswer) lines.push(``, `**Esperado (senior):** ${q.expectedAnswer}`)
    if (q.probes?.length) {
      lines.push(``, `**Repreguntas sugeridas:**`)
      q.probes.forEach(p => lines.push(`- ${p.when} → “${p.question}” (${p.expect})`))
    }
    if (q.redFlags?.length) { lines.push(``, `**🚩 Red flags:**`); q.redFlags.forEach(f => lines.push(`- ${f}`)) }
    if (q.goodSigns?.length) { lines.push(``, `**✅ Buenas señales:**`); q.goodSigns.forEach(f => lines.push(`- ${f}`)) }
    lines.push(``, `**Respuesta del candidato:**`, ``, ans || '_(sin responder)_', ``, `---`, ``)
  })
  return lines.join('\n')
}

async function copyForEval() {
  if (!detail.value) return
  const md = evalMarkdown(detail.value)
  try { await navigator.clipboard.writeText(md) } catch { window.prompt('Copia el reporte:', md.slice(0, 4000)) }
  copied.value = true
  setTimeout(() => { copied.value = false }, 2500)
}

/* ── Evaluación IA ── */
const evalModels = ref<EvalModelInfo[]>([])
const evalMenu = ref(false)
const evalBusy = ref(false)
const evalPending = ref<{ modelId: string; position: number }[]>([])
let evalPoll: ReturnType<typeof setInterval> | null = null

/** Evaluaciones del intento abierto, ordenadas (ok primero, luego pending/error). */
const evalList = computed(() => {
  const evs = detail.value?.evaluations ?? {}
  return Object.entries(evs)
    .map(([model, ev]) => ({ model, ev }))
    .sort((a, b) => (a.ev.status === 'ok' ? 0 : 1) - (b.ev.status === 'ok' ? 0 : 1))
})

function evalModelLabel(id: string) {
  return evalModels.value.find(m => m.id === id)?.label ?? id.replace('groq/', 'groq · ')
}

async function copyText(t: string) {
  try { await navigator.clipboard.writeText(t); copied.value = true; setTimeout(() => { copied.value = false }, 2500) } catch { /* sin clipboard */ }
}

async function loadEvalModels() {
  try { evalModels.value = await apiEvalModels() } catch { evalModels.value = [] }
}

async function tryEvaluate(modelId: string) {
  if (!detail.value || evalBusy.value) return
  evalMenu.value = false
  evalBusy.value = true
  try {
    const r = await apiEvaluateAttempt(detail.value.code, modelId, hasEval(modelId))
    if (r.queued) {
      showToast(`Evaluación encolada (pos. ${r.position ?? '—'}, ~${r.position ?? 1} min)`)
      startEvalPoll()
    } else if (r.evaluation && detail.value) {
      detail.value.evaluations = { ...(detail.value.evaluations ?? {}), [modelId]: r.evaluation }
    }
    await refreshEvalStatus()
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'No se pudo encolar la evaluación')
  } finally {
    evalBusy.value = false
  }
}

function hasEval(modelId: string) {
  const ev = detail.value?.evaluations?.[modelId]
  return ev?.status === 'ok' || ev?.status === 'error'
}

async function refreshEvalStatus() {
  if (!detail.value) return
  try {
    const st = await apiEvalStatus(detail.value.code)
    evalPending.value = st.pending
    detail.value.evaluations = st.evaluations
    if (!st.pending.length && evalPoll) { clearInterval(evalPoll); evalPoll = null }
    if (st.pending.length) startEvalPoll()
  } catch { /* polling best-effort */ }
}

function startEvalPoll() {
  if (evalPoll) return
  evalPoll = setInterval(() => void refreshEvalStatus(), 15000)
  setTimeout(() => { if (evalPoll) { clearInterval(evalPoll); evalPoll = null } }, 5 * 60000)
}

function evalPendingLabel() {
  if (!evalPending.value.length) return ''
  const p = evalPending.value[0]
  return `En cola · pos. ${p.position} (~${p.position} min) — ${evalModelLabel(p.modelId)}`
}

const VERDICT: Record<string, { cls: string; label: string }> = {
  correcta: { cls: 'ok', label: '✓ correcta' },
  parcial: { cls: 'dr', label: '~ parcial' },
  incorrecta: { cls: 'ko', label: '✗ incorrecta' },
  'sin respuesta': { cls: '', label: '· sin respuesta' },
}
function verdictOf(qnum: number): EvalPerQuestion | null {
  const ev = evalList.value.find(x => x.ev.status === 'ok')?.ev
  return ev?.porPregunta?.find(p => p.n === qnum) ?? null
}
const NIVEL_CLS: Record<string, string> = { senior: 'ok', 'semi-senior': 'ok', mid: 'dr', junior: 'ko', 'no-evaluable': 'ko' }

async function doLogout() {
  await store.logout()
  router.push('/admin/login')
}

const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null
function showToast(msg: string) {
  toast.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 2500)
}
</script>
