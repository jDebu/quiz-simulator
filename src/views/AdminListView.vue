<template>
  <header class="app-header">
    <b>Simulador CAS · Administración</b>
    <div style="display:flex;gap:10px;align-items:center">
      <button v-if="isDrive" class="btn sec sm" @click="$router.push('/admin/results')">Resultados</button>
      <button v-if="isDrive && store.canEdit" class="btn sec sm" @click="$router.push('/admin/users')">Usuarios</button>
      <span class="mu">{{ store.session ? (store.session.role === 'admin' ? 'Rol: admin' : 'Rol: operador') : 'Rol: admin' }}</span>
      <button class="btn sec sm" @click="doLogout">Cerrar sesión</button>
    </div>
  </header>

  <div class="main">
    <div class="row">
      <div>
        <h1 style="font-size:21px">Quizzes</h1>
        <p class="mu">Cada examen sortea N preguntas del banco del quiz.</p>
      </div>
      <div v-if="store.canEdit" class="acts">
        <label class="btn sec" style="cursor:pointer">
          ↑ Importar quiz (JSON)
          <input type="file" accept=".json,application/json" style="display:none" @change="importJson" />
        </label>
        <button class="btn" @click="$router.push('/admin/quiz/new')">+ Nuevo quiz</button>
      </div>
    </div>

    <div class="card">
      <div class="row" style="justify-content:flex-start">
        <div style="flex:1;min-width:200px">
          <input v-model="search" placeholder="Buscar por título o entidad…" aria-label="Buscar" />
        </div>
        <div style="width:180px">
          <select v-model="statusFilter" aria-label="Estado">
            <option value="all">Todos</option>
            <option value="pub">Publicados</option>
            <option value="dr">Borradores</option>
          </select>
        </div>
      </div>

      <div class="table-wrap" style="margin-top:10px">
        <table v-if="filtered.length">
          <thead>
            <tr>
              <th>Quiz</th>
              <th>Examen / banco</th>
              <th>Tiempo</th>
              <th>Mínimo</th>
              <th>Estado</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="q in filtered" :key="q.id">
              <td>
                <b>{{ q.title }}</b>
                <div class="mu">{{ q.entity }}</div>
              </td>
              <td>{{ q.questionsPerExam }} de {{ q.questions.length }}</td>
              <td>{{ q.timeLimitMinutes }} min</td>
              <td>{{ q.passingScore }}/{{ q.questionsPerExam * q.pointsPerQuestion }}</td>
              <td>
                <span class="badge" :class="q.published ? 'ok' : 'dr'">
                  {{ q.published ? 'Publicado' : 'Borrador' }}
                </span>
              </td>
              <td>
                <div class="acts">
                  <button class="btn sec sm" @click="$router.push('/admin/quiz/' + q.id)">
                    {{ store.canEdit ? 'Editar' : 'Ver' }}
                  </button>
                  <button v-if="isDrive" class="btn sec sm" @click="openInviteModal(q.id, q.title)">Invitar</button>
                  <template v-if="store.canEdit">
                    <button class="btn sec sm" @click="togglePub(q.id)">
                      {{ q.published ? 'Despublicar' : 'Publicar' }}
                    </button>
                    <button class="btn dg sm" @click="confirmDelete(q.id, q.title)">Eliminar</button>
                  </template>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="mu" style="text-align:center;padding:24px">
          No hay quizzes que coincidan. Crea uno con "+ Nuevo quiz".
        </p>
      </div>
    </div>
  </div>

  <!-- Invite link modal -->
  <div v-if="inviteQuiz" class="modal">
    <div class="card" style="max-width:440px;width:100%">
      <h2 style="font-size:17px">Enlace para candidato</h2>
      <p class="mu" style="margin-top:4px">{{ inviteQuiz.title }}</p>
      <p class="mu" style="margin-top:8px;font-size:13px">
        Genera un enlace <b>de un solo intento</b>: el candidato entra directo (sin escribir su nombre).
        Si cierra, el tiempo sigue corriendo y puede reabrir el mismo enlace; una vez que entrega
        o expira, el enlace solo muestra un aviso.
      </p>
      <label for="invname" style="margin-top:12px">Nombre y apellido del candidato</label>
      <input id="invname" v-model="inviteName" :disabled="!!inviteUrl" />
      <p v-if="inviteErr" class="err">{{ inviteErr }}</p>
      <template v-if="inviteUrl">
        <div style="margin-top:12px;background:var(--bg);border:1px solid var(--bd);border-radius:8px;padding:8px 12px;word-break:break-all;font-size:13px;font-family:ui-monospace,monospace">
          {{ inviteUrl }}
        </div>
        <div class="acts" style="margin-top:12px;justify-content:flex-end">
          <button class="btn" @click="copyInvite">{{ inviteCopied ? '¡Copiado!' : 'Copiar enlace' }}</button>
          <button class="btn sec" @click="closeInvite">Cerrar</button>
        </div>
      </template>
      <div v-else class="acts" style="margin-top:14px;justify-content:flex-end">
        <button class="btn sec" @click="closeInvite">Cancelar</button>
        <button class="btn" :disabled="inviteBusy || inviteName.trim().length < 2" @click="genInvite">
          {{ inviteBusy ? 'Generando…' : 'Generar enlace' }}
        </button>
      </div>
    </div>
  </div>

  <!-- Confirm delete dialog -->
  <div v-if="deleteTarget" class="modal">
    <div class="card" style="max-width:380px;width:100%">
      <h2>¿Eliminar "{{ deleteTarget.title }}"?</h2>
      <p class="mu" style="margin-top:6px">Esta acción eliminará el quiz y su banco de preguntas. No se puede deshacer.</p>
      <div class="acts" style="justify-content:flex-end;margin-top:16px">
        <button class="btn sec" @click="deleteTarget = null">Cancelar</button>
        <button class="btn dg" @click="doDelete">Eliminar</button>
      </div>
    </div>
  </div>

  <div v-if="toast" class="toast">{{ toast }}</div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import { useAppStore, BACKEND } from '../store'
import { apiCreateInvite } from '../lib/api'
import type { Quiz } from '../store'

const store = useAppStore()
const router = useRouter()
const isDrive = BACKEND === 'drive'

const search = ref('')
const statusFilter = ref('all')
const toast = ref('')
const deleteTarget = ref<{ id: string; title: string } | null>(null)

const filtered = computed(() => {
  const q = search.value.toLowerCase()
  return store.quizzes.filter(z =>
    (z.title + z.entity).toLowerCase().includes(q) &&
    (statusFilter.value === 'all' || (statusFilter.value === 'pub') === z.published)
  )
})

async function togglePub(id: string) {
  const err = await store.togglePublish(id)
  if (err) { showToast(err); return }
  const quiz = store.quizzes.find(q => q.id === id)
  showToast(quiz?.published ? 'Quiz publicado' : 'Quiz despublicado')
}

function confirmDelete(id: string, title: string) {
  deleteTarget.value = { id, title }
}

async function doDelete() {
  if (!deleteTarget.value) return
  await store.removeQuiz(deleteTarget.value.id)
  deleteTarget.value = null
  showToast('Quiz eliminado')
}

/* ── Enlace de candidato (un solo intento) ── */
const inviteQuiz = ref<{ id: string; title: string } | null>(null)
const inviteName = ref('')
const inviteUrl = ref('')
const inviteErr = ref('')
const inviteBusy = ref(false)
const inviteCopied = ref(false)

function openInviteModal(id: string, title: string) {
  inviteQuiz.value = { id, title }
  inviteName.value = ''
  inviteUrl.value = ''
  inviteErr.value = ''
  inviteCopied.value = false
}

async function genInvite() {
  if (!inviteQuiz.value) return
  inviteBusy.value = true
  inviteErr.value = ''
  try {
    const inv = await apiCreateInvite(inviteQuiz.value.id, inviteName.value.trim())
    inviteUrl.value = `${location.origin}${location.pathname}#/i/${inv.token}`
  } catch (e) {
    inviteErr.value = e instanceof Error ? e.message : 'No se pudo generar el enlace'
  } finally {
    inviteBusy.value = false
  }
}

async function copyInvite() {
  try { await navigator.clipboard.writeText(inviteUrl.value) } catch { window.prompt('Copia el enlace:', inviteUrl.value) }
  inviteCopied.value = true
}

function closeInvite() { inviteQuiz.value = null }

/** Valida la forma mínima de un quiz exportado (seed JSON). */
function validateQuizJson(raw: unknown): Quiz {
  const q = raw as Quiz
  if (!q || typeof q !== 'object') throw new Error('El archivo no es un objeto JSON')
  if (!q.title || typeof q.title !== 'string') throw new Error('Falta el título del quiz')
  if (!Array.isArray(q.questions)) throw new Error('Falta el arreglo "questions"')
  const interview = q.mode === 'interview'
  for (const [i, x] of q.questions.entries()) {
    if (!x?.prompt) throw new Error(`Pregunta ${i + 1}: enunciado vacío`)
    if (x.type === 'open' && interview) continue
    if (x.type === 'group') {
      if (!Array.isArray(x.items) || x.items.length < 1) throw new Error(`Pregunta ${i + 1}: debe tener sub-ítems`)
      for (const [j, it] of x.items.entries()) {
        if (!it?.text) throw new Error(`Pregunta ${i + 1}: sub-ítem ${j + 1} sin texto`)
        if (!Array.isArray(it.options) || it.options.length < 2) throw new Error(`Pregunta ${i + 1}, sub-ítem ${j + 1}: mínimo 2 opciones`)
        if (it.options.filter((o) => o?.isCorrect).length !== 1) throw new Error(`Pregunta ${i + 1}, sub-ítem ${j + 1}: debe tener exactamente 1 opción correcta`)
      }
      continue
    }
    if (!Array.isArray(x?.options) || x.options.length < 2) throw new Error(`Pregunta ${i + 1}: mínimo 2 opciones`)
    const nCorrect = x.options.filter((o) => o?.isCorrect).length
    if (x.type === 'multi') {
      if (nCorrect < 2) throw new Error(`Pregunta ${i + 1}: multi-selección necesita al menos 2 opciones correctas`)
    } else if (nCorrect !== 1) {
      throw new Error(`Pregunta ${i + 1}: debe tener exactamente 1 opción correcta`)
    }
  }
  return {
    id: typeof q.id === 'string' && q.id ? q.id : crypto.randomUUID(),
    title: q.title,
    entity: q.entity ?? '',
    mode: interview ? 'interview' : 'exam',
    timePerQuestionSeconds: q.timePerQuestionSeconds ?? undefined,
    timeLimitMinutes: q.timeLimitMinutes ?? 15,
    questionsPerExam: q.questionsPerExam ?? 10,
    pointsPerQuestion: q.pointsPerQuestion ?? 1,
    passingScore: q.passingScore ?? (interview ? 0 : 1),
    published: false,
    noBack: !!q.noBack,
    questions: q.questions.map((x) => ({
      id: x.id ?? crypto.randomUUID(),
      type: x.type === 'open' || x.type === 'multi' || x.type === 'group' ? x.type : 'mcq',
      prompt: x.prompt,
      explanation: x.explanation ?? '',
      isPinned: !!x.isPinned,
      fixedPosition: x.fixedPosition ?? null,
      options: (x.options ?? []).map((o) => ({ id: o.id ?? crypto.randomUUID(), label: String(o.label), isCorrect: !!o.isCorrect, ...(o.why ? { why: String(o.why) } : {}) })),
      ...(x.type === 'group' ? {
        items: (x.items ?? []).map((it) => ({
          id: it.id ?? crypto.randomUUID(),
          text: String(it.text),
          options: (it.options ?? []).map((o) => ({ id: o.id ?? crypto.randomUUID(), label: String(o.label), isCorrect: !!o.isCorrect, ...(o.why ? { why: String(o.why) } : {}) })),
        })),
      } : {}),
      ...(x.code ? { code: String(x.code) } : {}),
      ...(x.image ? { image: String(x.image) } : {}),
      // Guía de evaluación (preguntas abiertas)
      ...(x.type === 'open' ? {
        concept: x.concept ?? '', conceptDetail: x.conceptDetail ?? '',
        expectedAnswer: x.expectedAnswer ?? '', reference: x.reference ?? '',
        probes: x.probes ?? [], redFlags: x.redFlags ?? [], goodSigns: x.goodSigns ?? [],
      } : {}),
    })),
  }
}

async function importJson(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  ;(ev.target as HTMLInputElement).value = ''
  if (!file) return
  try {
    const q = validateQuizJson(JSON.parse(await file.text()))
    const id = await store.importQuiz(q)
    showToast(`Quiz "${q.title}" importado (${q.questions.length} preguntas)`)
    router.push('/admin/quiz/' + id)
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'JSON inválido')
  }
}

async function doLogout() {
  await store.logout()
  router.push('/admin/login')
}

let toastTimer: ReturnType<typeof setTimeout> | null = null
function showToast(msg: string) {
  toast.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 2500)
}
</script>
