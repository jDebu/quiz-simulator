<template>
  <header class="app-header">
    <b>Simulador CAS</b>
    <span>Enlace de candidato</span>
  </header>

  <div class="main">
    <div class="login-wrap">
      <div class="card" style="text-align:center">
        <template v-if="status === 'loading'">
          <div style="font-size:32px">⏳</div>
          <h1 style="font-size:18px;margin:10px 0">Abriendo tu enlace…</h1>
          <p class="mu">Un momento, estamos preparando tu prueba.</p>
        </template>

        <template v-else-if="status === 'done'">
          <div style="font-size:44px">✅</div>
          <h1 style="font-size:20px;margin:10px 0">Ya realizaste esta prueba</h1>
          <p class="mu">Tus respuestas ya fueron enviadas y este enlace ya no está disponible.</p>
        </template>

        <template v-else-if="status === 'expired'">
          <div style="font-size:44px">⏰</div>
          <h1 style="font-size:20px;margin:10px 0">Tu sesión ha caducado</h1>
          <p class="mu">El tiempo de esta prueba terminó. Si crees que es un error, contacta al equipo técnico.</p>
        </template>

        <template v-else-if="status === 'error'">
          <div style="font-size:44px">⚠️</div>
          <h1 style="font-size:20px;margin:10px 0">No se pudo abrir el enlace</h1>
          <p class="err" style="text-align:center">{{ errorMsg }}</p>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAppStore } from '../store'

const store = useAppStore()
const router = useRouter()
const route = useRoute()

const status = ref<'loading' | 'done' | 'expired' | 'error'>('loading')
const errorMsg = ref('')

onMounted(async () => {
  const token = String(route.params.token ?? '')
  if (!token) { status.value = 'error'; errorMsg.value = 'Enlace incompleto.'; return }
  try {
    const p = await store.openInvite(token)
    if (p.submitted) {
      // Ya entregó (manual o por tiempo): no puede re-entrar, solo ve el aviso
      status.value = p.result?.reason === 'time_expired' ? 'expired' : 'done'
      return
    }
    router.replace('/exam')
  } catch (err) {
    status.value = 'error'
    errorMsg.value = err instanceof Error ? err.message : 'Este enlace no está disponible.'
  }
})
</script>
