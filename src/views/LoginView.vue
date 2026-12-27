<template>
  <header class="app-header">
    <b>Simulador CAS</b>
    <span>Ingresa tus datos para comenzar</span>
  </header>

  <div class="main">
    <div class="login-wrap">
      <div class="card">
        <h1>Simulador de examen CAS</h1>
        <p class="mu" style="margin-top:4px">{{ fixedExam ? 'Ingresa tu nombre para comenzar.' : 'Elige el tipo de examen e inicia sesión.' }}</p>

        <template v-if="!fixedExam">
        <label for="ex">Tipo de examen</label>
        <div class="combo">
          <input
            id="ex"
            v-model="examQuery"
            autocomplete="off"
            placeholder="Buscar por cargo o entidad…"
            @input="selectedExam = null"
            @focus="showList = true"
            @blur="hideList"
            :class="{ 'err-border': errors.exam }"
          />
          <ul v-if="showList && filteredExams.length" class="combo-list">
            <li v-for="e in filteredExams" :key="e.id" @mousedown.prevent="pickExam(e)">
              {{ e.title }}
              <small>{{ e.entity }}</small>
            </li>
          </ul>
          <ul v-else-if="showList && examQuery.length > 0" class="combo-list">
            <li class="mu">Sin resultados</li>
          </ul>
        </div>
        <p v-if="errors.exam" class="err">{{ errors.exam }}</p>
        </template>
        <div v-else class="card" style="background:color-mix(in srgb,var(--pr) 8%,var(--card));margin-bottom:12px">
          <b>{{ selectedExam?.title }}</b>
          <p class="mu" style="margin-top:4px;font-size:13px">{{ selectedExam?.entity }}</p>
        </div>
        <div v-if="selectedExam" class="mu" style="margin:6px 0">
          <template v-if="selectedExam.mode === 'interview'">
            {{ selectedExam.questionsPerExam }} preguntas ·
            ~{{ Math.ceil((selectedExam.timePerQuestionSeconds ?? 150) / 60) }} min por pregunta · respuestas habladas o escritas
          </template>
          <template v-else>
            {{ selectedExam.questionsPerExam }} preguntas · {{ selectedExam.timeLimitMinutes }} min ·
            {{ selectedExam.pointsPerQuestion }} pts c/u · mínimo {{ selectedExam.passingScore }} pts
          </template>
        </div>

        <div v-if="selectedExam?.mode === 'interview'" class="card" style="background:color-mix(in srgb,var(--pr) 6%,var(--card));margin-bottom:14px">
          <h2 style="font-size:15px;margin-bottom:6px">Prueba de micrófono (opcional)</h2>
          <p class="mu" style="font-size:13px;margin-bottom:8px">
            Esta entrevista acepta respuestas dictadas. Di una frase para verificar que tu micrófono funciona; si no, puedes escribir normal.
          </p>
          <VoiceTextarea v-model="micTest" :rows="3" placeholder="Di algo para probar…" />
        </div>

        <label for="us">{{ isDrive ? 'Nombre y apellido' : 'Usuario' }}</label>
        <input id="us" v-model="username" autocomplete="username" :class="{ 'err-border': errors.username }" />
        <p v-if="errors.username" class="err">{{ errors.username }}</p>

        <label v-if="!isDrive" for="pw">Contraseña</label>
        <input v-if="!isDrive" id="pw" v-model="password" type="password" autocomplete="current-password" :class="{ 'err-border': errors.password }" />
        <p v-if="!isDrive && errors.password" class="err">{{ errors.password }}</p>

        <p v-if="errors.general" class="err" style="margin-top:10px">{{ errors.general }}</p>

        <button class="btn full" @click="submit" :disabled="submitting">
          {{ submitting ? 'Iniciando…' : 'Iniciar simulación' }}
        </button>

        <div v-if="isDrive" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--bd)">
          <label for="rc">¿Ya empezaste? Retoma con tu código</label>
          <div style="display:flex;gap:8px">
            <input id="rc" v-model="resumeCode" placeholder="XXXX-XXXX" autocomplete="off" style="text-transform:uppercase" @keyup.enter="resume" />
            <button class="btn sec" :disabled="resuming || !resumeCode.trim()" @click="resume">Retomar</button>
          </div>
          <p v-if="errors.resume" class="err">{{ errors.resume }}</p>
        </div>

        <p class="mu" style="margin-top:14px;text-align:center">
          ¿Eres administrador?
          <a href="#" @click.prevent="$router.push('/admin/login')" style="color:var(--pr)">Acceso admin</a>
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAppStore } from '../store'
import type { Quiz } from '../store'
import { BACKEND } from '../store'
import VoiceTextarea from '../components/VoiceTextarea.vue'

const store = useAppStore()
const router = useRouter()
const route = useRoute()

const examQuery = ref('')
const selectedExam = ref<Quiz | null>(null)
const username = ref('')
const password = ref('')
const showList = ref(false)
const isDrive = BACKEND === 'drive'
const resumeCode = ref(isDrive ? store.savedAttemptCode() : '')
const resuming = ref(false)
const micTest = ref('')

/** Enlace por perfil /#/q/<quizId>: quiz preseleccionado, sin buscador. */
const fixedExam = ref<Quiz | null>(null)

onMounted(() => {
  const qid = String(route.params.quizId ?? '')
  if (qid) {
    const found = store.publishedQuizzes().find(q => q.id === qid)
    if (found) { fixedExam.value = found; pickExam(found) }
    else errors.value = { exam: 'Este quiz no está disponible.' }
  }
  // Enlace único /e/CODE redirige a /?e=CODE: se retoma el examen automáticamente
  const code = String(route.query.e ?? '')
  if (isDrive && code) {
    resumeCode.value = code
    void resume()
  }
})

async function resume() {
  resuming.value = true
  errors.value = {}
  try {
    await store.resumeAttempt(resumeCode.value)
    router.push('/exam')
  } catch (err) {
    errors.value = { resume: err instanceof Error ? err.message : 'No se pudo retomar el examen' }
  } finally {
    resuming.value = false
  }
}
const errors = ref<Record<string, string>>({})

const filteredExams = computed(() =>
  store.publishedQuizzes().filter(q =>
    (q.title + q.entity).toLowerCase().includes(examQuery.value.toLowerCase())
  )
)

function pickExam(e: Quiz) {
  selectedExam.value = e
  examQuery.value = e.title
  showList.value = false
}

function hideList() {
  setTimeout(() => { showList.value = false }, 150)
}

const submitting = ref(false)

async function submit() {
  const e: Record<string, string> = {}
  if (!selectedExam.value) e.exam = 'Selecciona un tipo de examen.'
  if (!username.value.trim()) e.username = isDrive ? 'Ingresa tu nombre.' : 'Ingresa tu usuario.'
  if (!isDrive && !password.value) e.password = 'Ingresa tu contraseña.'
  errors.value = e
  if (Object.keys(e).length) return

  // Admin redirect via student login
  if (BACKEND === 'local' && username.value.trim().toLowerCase() === 'admin') {
    store.login('admin', true)
    router.push('/admin')
    return
  }

  submitting.value = true
  try {
    store.login(username.value.trim(), false)
    await store.startAttempt(selectedExam.value!)
    router.push('/exam')
  } catch (err) {
    errors.value = { general: isDrive && err instanceof Error ? err.message : 'No se pudo iniciar el examen. Intenta de nuevo.' }
    console.error(err)
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.err-border { border-color: var(--ko); }
</style>
