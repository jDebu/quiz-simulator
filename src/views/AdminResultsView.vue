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
                <td>{{ a.score }}/{{ a.maxScore }}</td>
                <td>
                  <span class="badge" :class="a.passed ? 'ok' : 'ko'">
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
        <span v-if="detail.result" class="badge" :class="detail.result.passed ? 'ok' : 'ko'">
          {{ detail.result.passed ? 'Aprobado' : 'No aprobó' }} · {{ detail.result.score }}/{{ detail.result.maxScore }}
        </span>
      </div>
      <p class="mu" style="font-size:13px">
        Inicio: {{ fmtDate(detail.startedAt) }} · Entrega: {{ detail.submittedAt ? fmtDate(detail.submittedAt) : 'sin entregar' }}
      </p>

      <div style="margin-top:12px">
        <div v-for="(q, i) in detail.snapshot" :key="q.id" style="padding:10px 0;border-bottom:1px solid var(--bd)">
          <b style="font-size:14px">{{ i + 1 }}. {{ q.prompt }}</b>
          <div style="margin-top:6px;display:grid;gap:4px">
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
        <button class="btn sec" @click="exportDetail">↓ Excel del intento</button>
        <button class="btn" @click="detail = null">Cerrar</button>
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
