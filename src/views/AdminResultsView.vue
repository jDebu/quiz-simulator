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

      <div style="margin-top:12px">
        <div v-for="(q, i) in detail.snapshot" :key="q.id" style="padding:10px 0;border-bottom:1px solid var(--bd)">
          <b style="font-size:14px">{{ i + 1 }}. {{ q.prompt }}</b>
          <p v-if="q.concept" class="mu" style="font-size:12px;margin-top:2px">{{ q.concept }}</p>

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

          <!-- Opción múltiple -->
          <div v-else style="margin-top:6px;display:grid;gap:4px">
            <div
              v-for="o in q.options" :key="o.id"
              style="font-size:13px;padding:4px 10px;border-radius:8px"
              :style="o.id === detail.answers[q.id]
                ? (o.isCorrect ? 'background:var(--okb);color:var(--ok)' : 'background:var(--kob);color:var(--ko)')
                : (o.isCorrect ? 'background:var(--okb);color:var(--ok);opacity:.7' : '')"
            >
              {{ o.label }}
              <b v-if="o.id === detail.answers[q.id]"> ← marcada</b>
              <b v-else-if="o.isCorrect"> (correcta)</b>
            </div>
            <div v-if="!detail.answers[q.id]" class="mu" style="font-size:13px">Sin respuesta</div>
          </div>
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
  type AttemptRow, type AttemptDoc,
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

async function openDetail(code: string) {
  detailLoading.value = code
  try {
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
  const rows = [['N°', 'Enunciado', 'Respuesta del postulante', 'Opción correcta', 'Resultado']]
  doc.snapshot.forEach((q, i) => {
    const sel = doc.answers[q.id]
    const selLabel = sel ? q.options.find(o => o.id === sel)?.label ?? sel : '(sin respuesta)'
    const okLabel = q.options.find(o => o.isCorrect)?.label ?? ''
    rows.push([String(i + 1), q.prompt, selLabel, okLabel, !sel ? 'sin responder' : q.options.find(o => o.id === sel)?.isCorrect ? 'correcta' : 'incorrecta'])
  })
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
