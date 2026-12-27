<template>
  <header class="app-header">
    <b>Simulador CAS · Usuarios</b>
    <div style="display:flex;gap:10px;align-items:center">
      <button class="btn sec sm" @click="$router.push('/admin')">← Quizzes</button>
      <button class="btn sec sm" @click="doLogout">Cerrar sesión</button>
    </div>
  </header>

  <div class="main">
    <div v-if="!isDrive" class="card warn">
      La gestión de usuarios solo está disponible con el backend de Google Drive (Apps Script).
    </div>

    <template v-else>
      <div class="row">
        <div>
          <h1 style="font-size:21px">Usuarios con acceso al panel</h1>
          <p class="mu">
            Un <b>administrador</b> gestiona todo. Un <b>operador</b> solo ve los quizzes que se le asignen.
          </p>
        </div>
        <button class="btn" @click="openUser(null)">+ Nuevo usuario</button>
      </div>

      <div class="card">
        <p v-if="listError" class="err">{{ listError }}</p>
        <div class="table-wrap">
          <table v-if="users.length">
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Nombre</th>
                <th>Rol</th>
                <th>Quizzes asignados</th>
                <th>Estado</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="u in users" :key="u.username">
                <td><b style="font-family:ui-monospace,monospace">{{ u.username }}</b></td>
                <td>{{ u.name }}</td>
                <td>
                  <span class="badge" :class="u.role === 'admin' ? 'ok' : 'dr'">
                    {{ u.role === 'admin' ? 'Administrador' : 'Operador' }}
                  </span>
                </td>
                <td class="mu" style="max-width:260px">
                  {{ u.role === 'admin' ? 'Todos' : quizNames(u.quizIds) }}
                </td>
                <td>
                  <span class="badge" :class="u.active ? 'ok' : 'ko'">{{ u.active ? 'Activo' : 'Inactivo' }}</span>
                </td>
                <td>
                  <div class="acts">
                    <button class="btn sec sm" @click="openUser(u)">Editar</button>
                    <button
                      class="btn dg sm"
                      :disabled="u.username === store.session?.username"
                      @click="confirmDelete(u.username)"
                    >Eliminar</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="mu" style="text-align:center;padding:24px">
            {{ loadingList ? 'Cargando usuarios…' : 'No hay usuarios.' }}
          </p>
        </div>
      </div>
    </template>
  </div>

  <!-- User modal -->
  <div v-if="modal.open" class="modal" style="align-items:flex-start;overflow:auto;padding:20px">
    <div class="card" style="max-width:520px;width:100%;margin:0">
      <h2 style="margin-bottom:14px">{{ modal.isNew ? 'Nuevo usuario' : 'Editar usuario' }}</h2>

      <label for="uu">Usuario (login)</label>
      <input id="uu" v-model="modal.username" :disabled="!modal.isNew" placeholder="ej: maria.ops" />
      <p v-if="uErr.username" class="err">{{ uErr.username }}</p>

      <label for="un">Nombre para mostrar</label>
      <input id="un" v-model="modal.name" placeholder="Nombre y apellido" />

      <div class="form-grid" style="margin-top:14px">
        <div>
          <label for="ur">Rol</label>
          <select id="ur" v-model="modal.role">
            <option value="operator">Operador (solo ve quizzes asignados)</option>
            <option value="admin">Administrador (acceso total)</option>
          </select>
        </div>
        <div>
          <label for="up">Contraseña {{ modal.isNew ? '' : '(vacía = sin cambio)' }}</label>
          <input id="up" v-model="modal.password" type="password" autocomplete="new-password" placeholder="Mínimo 8 caracteres" />
          <p v-if="uErr.password" class="err">{{ uErr.password }}</p>
        </div>
      </div>

      <div v-if="modal.role === 'operator'" style="margin-top:14px">
        <label>Quizzes que puede ver</label>
        <div style="display:grid;gap:6px;max-height:200px;overflow:auto;border:1px solid var(--bd);border-radius:10px;padding:10px">
          <label v-for="q in store.quizzes" :key="q.id" style="display:flex;gap:8px;align-items:center;font-weight:400;margin:0">
            <input type="checkbox" :value="q.id" v-model="modal.quizIds" />
            {{ q.title }}
          </label>
          <p v-if="!store.quizzes.length" class="mu">No hay quizzes cargados.</p>
        </div>
        <p class="mu" style="font-size:13px;margin-top:4px">Sin asignar = no ve ningún quiz ni sus resultados.</p>
      </div>

      <label style="display:flex;gap:8px;align-items:center;font-weight:400;margin-top:14px">
        <input type="checkbox" v-model="modal.active" />
        Usuario activo (puede iniciar sesión)
      </label>

      <p v-if="uErr.general" class="err" style="margin-top:8px">{{ uErr.general }}</p>

      <div class="acts" style="justify-content:flex-end;margin-top:16px">
        <button class="btn sec" @click="modal.open = false">Cancelar</button>
        <button class="btn" :disabled="saving" @click="saveUser">{{ saving ? 'Guardando…' : 'Guardar' }}</button>
      </div>
    </div>
  </div>

  <!-- Delete confirm -->
  <div v-if="deleteTarget" class="modal">
    <div class="card" style="max-width:380px;width:100%">
      <h2>¿Eliminar a "{{ deleteTarget }}"?</h2>
      <p class="mu" style="margin-top:6px">El usuario perderá el acceso al panel. No se puede deshacer.</p>
      <div class="acts" style="justify-content:flex-end;margin-top:16px">
        <button class="btn sec" @click="deleteTarget = null">Cancelar</button>
        <button class="btn dg" @click="doDelete">Eliminar</button>
      </div>
    </div>
  </div>

  <div v-if="toast" class="toast">{{ toast }}</div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useAppStore, BACKEND } from '../store'
import { apiListUsers, apiSaveUser, apiDeleteUser, type SessionUser, type Role } from '../lib/api'

const store = useAppStore()
const router = useRouter()
const isDrive = BACKEND === 'drive'

const users = ref<SessionUser[]>([])
const loadingList = ref(false)
const listError = ref('')
const saving = ref(false)
const deleteTarget = ref<string | null>(null)

interface UserModal {
  open: boolean
  isNew: boolean
  username: string
  name: string
  role: Role
  password: string
  active: boolean
  quizIds: string[]
}
const modal = reactive<UserModal>({ open: false, isNew: true, username: '', name: '', role: 'operator', password: '', active: true, quizIds: [] })
const uErr = ref<Record<string, string>>({})

onMounted(() => { if (isDrive) void load() })

async function load() {
  loadingList.value = true
  listError.value = ''
  try {
    users.value = await apiListUsers()
  } catch (e) {
    listError.value = e instanceof Error ? e.message : 'No se pudieron cargar los usuarios'
  } finally {
    loadingList.value = false
  }
}

function quizNames(ids: string[]) {
  if (!ids.length) return 'Ninguno'
  return ids.map(id => store.quizzes.find(q => q.id === id)?.title ?? id.slice(0, 8) + '…').join(' · ')
}

function openUser(u: SessionUser | null) {
  uErr.value = {}
  Object.assign(modal, u
    ? { open: true, isNew: false, username: u.username, name: u.name, role: u.role, password: '', active: u.active, quizIds: [...u.quizIds] }
    : { open: true, isNew: true, username: '', name: '', role: 'operator' as Role, password: '', active: true, quizIds: [] })
}

async function saveUser() {
  const e: Record<string, string> = {}
  if (modal.isNew && !/^[a-z0-9._-]{3,32}$/.test(modal.username.trim().toLowerCase()))
    e.username = '3-32 caracteres: minúsculas, números, punto, guion o guion bajo.'
  if (modal.password && modal.password.length < 8) e.password = 'Mínimo 8 caracteres.'
  if (modal.isNew && !modal.password) e.password = 'Un usuario nuevo necesita contraseña.'
  uErr.value = e
  if (Object.keys(e).length) return

  saving.value = true
  try {
    await apiSaveUser({
      username: modal.username.trim().toLowerCase(),
      name: modal.name.trim(),
      role: modal.role,
      active: modal.active,
      quizIds: modal.role === 'admin' ? [] : modal.quizIds,
      ...(modal.password ? { password: modal.password } : {}),
    })
    modal.open = false
    showToast('Usuario guardado')
    await load()
  } catch (err) {
    uErr.value = { general: err instanceof Error ? err.message : 'No se pudo guardar' }
  } finally {
    saving.value = false
  }
}

function confirmDelete(username: string) { deleteTarget.value = username }

async function doDelete() {
  if (!deleteTarget.value) return
  try {
    await apiDeleteUser(deleteTarget.value)
    deleteTarget.value = null
    showToast('Usuario eliminado')
    await load()
  } catch (err) {
    deleteTarget.value = null
    showToast(err instanceof Error ? err.message : 'No se pudo eliminar')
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
