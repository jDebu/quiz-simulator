<template>
  <div class="vt">
    <textarea
      :value="modelValue"
      :placeholder="placeholder"
      :rows="rows"
      :aria-label="placeholder"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    ></textarea>

    <div class="vt-bar">
      <span class="mu" style="font-size:12px">{{ status }}</span>
      <div style="display:flex;gap:8px;align-items:center">
        <span v-if="soportado && escuchando" class="vt-rec">● REC</span>
        <button
          v-if="soportado"
          type="button"
          class="btn sm"
          :class="escuchando ? 'dg' : 'sec'"
          :aria-label="escuchando ? 'Detener dictado' : 'Dictar respuesta'"
          @click="alternar"
        >
          {{ escuchando ? '■ Detener' : '🎤 Dictar' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// Textarea con dictado por voz (Web Speech API del navegador).
// Si el navegador no lo soporta o se niega el permiso, se escribe a mano igual.
const props = withDefaults(defineProps<{
  modelValue: string
  placeholder?: string
  rows?: number
  lang?: string
}>(), {
  placeholder: 'Escribe o dicta tu respuesta…',
  rows: 8,
  lang: 'es-PE',
})
const emit = defineEmits<{ 'update:modelValue': [string] }>()

import { ref, computed, onBeforeUnmount } from 'vue'

interface SRResult { 0: { transcript: string }; isFinal: boolean }
interface SREvent { results: ArrayLike<SRResult>; resultIndex: number }
interface SRInstance {
  lang: string; continuous: boolean; interimResults: boolean
  onresult: ((e: SREvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void; stop(): void; abort(): void
}
type SRCtor = new () => SRInstance

const SR: SRCtor | null =
  typeof window !== 'undefined'
    ? ((window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: SRCtor }).webkitSpeechRecognition ?? null)
    : null
const soportado = !!SR
const escuchando = ref(false)
const errorMsg = ref('')

const status = computed(() => {
  if (errorMsg.value) return errorMsg.value
  if (!soportado) return 'Dictado no disponible en este navegador — escribe tu respuesta.'
  if (escuchando.value) return 'Escuchando… habla con calma, puedes corregir escribiendo.'
  return 'Puedes escribir o dictar tu respuesta.'
})

let rec: SRInstance | null = null
let lastInterim = '' // último texto provisional emitido (sufijo del textarea)

/** Quita el sufijo `suf` de `s` si está (el provisional que el usuario no borró). */
function stripSuffix(s: string, suf: string): string {
  return suf && s.endsWith(suf) ? s.slice(0, s.length - suf.length) : s
}
function sep(base: string): string {
  return base && !/\s$/.test(base) ? ' ' : ''
}

function iniciar() {
  if (!SR) return
  errorMsg.value = ''
  rec = new SR()
  rec.lang = props.lang
  rec.continuous = true
  rec.interimResults = true

  lastInterim = ''

  rec.onresult = (e) => {
    // Los resultados son acumulativos: solo los nuevos (resultIndex en adelante) importan
    let newFinal = ''
    let interim = ''
    for (let i = e.resultIndex ?? 0; i < e.results.length; i++) {
      const r = e.results[i]
      if (r.isFinal) newFinal += r[0].transcript.trim() + ' '
      else interim += r[0].transcript
    }
    // base = texto actual sin el provisional anterior → respeta ediciones/borrados manuales
    const base = stripSuffix(props.modelValue, lastInterim)
    emit('update:modelValue', base + (newFinal ? sep(base) + newFinal : '') + interim)
    lastInterim = interim
  }
  rec.onerror = (e) => {
    escuchando.value = false
    if (e.error === 'no-speech' || e.error === 'aborted') return
    errorMsg.value =
      e.error === 'not-allowed'
        ? 'Permiso de micrófono denegado — actívalo en el navegador o escribe a mano.'
        : e.error === 'network'
          ? 'El dictado necesita conexión (servicio del navegador) — puedes escribir.'
          : `No se pudo dictar (${e.error}) — puedes escribir.`
  }
  rec.onend = () => { escuchando.value = false; lastInterim = '' }
  try { rec.start(); escuchando.value = true } catch { /* start() concurrente */ }
}

function alternar() {
  if (escuchando.value) rec?.stop()
  else iniciar()
}

defineExpose({ detener: () => rec?.stop() })
onBeforeUnmount(() => rec?.abort())
</script>

<style scoped>
.vt textarea { width: 100%; }
.vt-bar { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 6px; }
.vt-rec { color: var(--ko); font-weight: 700; font-size: 12px; animation: blink 1.2s infinite; }
@keyframes blink { 50% { opacity: 0.3; } }
</style>
