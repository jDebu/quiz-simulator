# Simulador CAS

Simulador de exámenes de convocatoria CAS construido con Vue 3 + TypeScript + Vite + Pinia.

**Persistencia por defecto: Google Drive + Apps Script** (un JSON por quiz y por intento,
más una hoja de cálculo con los resultados). Supabase queda **apagado por defecto** y solo
se activa con `VITE_USE_SUPABASE=true`. Sin backend configurado, la app corre en modo local
(`localStorage`).

## Stack

- **Frontend:** Vue 3 + TypeScript + Vite
- **Estado:** Pinia
- **Router:** Vue Router (hash history)
- **Backend:** Google Apps Script (`apps-script/quiz-db.gs`) con JSON en Drive + Google Sheets
- **Fallback:** localStorage (demo sin backend)

## Setup local

```bash
npm install
npm run dev      # http://localhost:5173
```

Sin `.env.local` la app corre en modo local con datos de ejemplo.

## Backend en Google Drive (recomendado)

Todo vive en tu Drive y el script corre con tu cuenta. Estructura creada en Drive:

```
Quiz Simulator/
  index.json              índice público de quizzes
  usuarios.json           admins y operadores (hash + sal, nunca en claro)
  quizzes/<id>.json       quiz con banco de preguntas y clave (nunca sale al postulante)
  intentos/<CODIGO>.json  un JSON por intento: preguntas sorteadas, respuestas y resultado
  Resultados (hoja)       pestañas «Intentos» y «Detalle»
```

### Instalación (una sola vez)

1. [script.google.com](https://script.google.com) → proyecto nuevo → pega `apps-script/quiz-db.gs`.
2. Configuración del proyecto → **Propiedades de la secuencia de comandos**:
   - `ADMIN_USER` — usuario del primer admin (por defecto `admin`).
   - `ADMIN_PASSWORD` — contraseña inicial (8+ caracteres). Cámbiala y bórrala después.
3. Ejecuta `setup()` en el editor y acepta los permisos. Crea la carpeta, la hoja y el primer admin.
4. **Implementar → Nueva implementación → Aplicación web**:
   - Ejecutar como: **Yo** · Quién tiene acceso: **Cualquier persona**.
   - Copia la URL `/exec` a `VITE_QUIZ_API_URL` en `.env.local` (y en el secreto de GitHub).
5. Cada vez que edites el script: **Implementar → Administrar → Editar → Nueva versión**.

### Seguridad

- Las llamadas son `POST text/plain` (petición simple, sin preflight CORS).
- `startExam`/`getExam` nunca envían `isCorrect` ni explicaciones al navegador.
- La calificación ocurre en el servidor; las respuestas se guardan con cada selección
  (debounce 3 s) para poder retomar el examen.
- Contraseñas con sal + SHA-256; sesiones en CacheService; bloqueo tras 6 intentos fallidos.

## Flujo del postulante

- **`/`** — elige examen, escribe su **nombre y apellido** (sin contraseña en modo Drive).
- Al iniciar se genera un **código único `XXXX-XXXX`** y un enlace `#/e/<codigo>` para
  retomar el examen desde cualquier dispositivo (también desde el inicio con el código).
- **`/exam`** — preguntas una a una, navegación, contador, alerta a 3 min.
- Modal de resultado: puntaje, aprobado/no aprobado.

## Roles (modo Drive)

| Rol | Puede |
|---|---|
| **Administrador** | Todo: quizzes, preguntas, usuarios, resultados, exportación. |
| **Operador** | Solo **ver** los quizzes que se le asignen y sus resultados. |

Gestión de usuarios en **`/admin/users`** (crear, desactivar, cambiar contraseña,
asignar quizzes a operadores). El backend garantiza que siempre quede un admin activo.

## Administración

- **`/admin`** — lista de quizzes: publicar/despublicar, editar, eliminar, **importar quiz (JSON)**.
- **`/admin/quiz/:id`** — editor: configuración, banco de preguntas (alta/edición/baja),
  sorteo de prueba, **carga masiva desde Excel** (plantilla descargable) e importación.
- **`/admin/results`** — resultados: filtro por quiz, detalle pregunta a pregunta y
  **exportación a Excel** (por quiz: hojas «Intentos» + «Detalle»; por intento individual).
- **`/admin/users`** — administradores y operadores (solo admin).

### Carga masiva de preguntas (Excel)

Desde el editor: **↓ Descargar plantilla** genera `plantilla_preguntas.xlsx` con columnas:

| Enunciado | Opción A–E | Correcta | Fija | Posición | Explicación |
|---|---|---|---|---|---|

`Correcta` = letra (A–E). `Fija` = SI/NO (siempre entra al examen).
`Posición` = N° fijo dentro del examen (opcional). Vista previa con validación y
detección de enunciados similares antes de importar. En Drive se guarda el quiz
**una sola vez** con todas las preguntas nuevas.

### Importar quiz completo (JSON)

El seed de Supabase ya se convirtió a JSON — no hace falta exportar nada:

```bash
node scripts/seed-sql-to-json.mjs supabase/seeds/seed_conductor_036_2026.sql \
  seeds/conductor_036_2026.json   # ya generado: 100 preguntas, 400 opciones
```

En **`/admin` → ↑ Importar quiz (JSON)** sube `seeds/conductor_036_2026.json`.
Queda como borrador; revísalo y publícalo.

## Supabase (opcional, apagado por defecto)

Para reactivarlo temporalmente pon en `.env.local`:

```
VITE_USE_SUPABASE=true
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
```

Migraciones y seeds siguen en `supabase/` para referencia.

## Credenciales de demo (solo modo local)

| Rol | Usuario | Contraseña |
|---|---|---|
| Postulante | cualquiera | cualquiera |
| Admin | `admin` | cualquiera |

En modo Drive las credenciales reales se gestionan en `/admin/users`.

## Comandos

```bash
npm run dev        # desarrollo en http://localhost:5173
npm run build      # build de producción en dist/
npm run preview    # preview del build
npm run typecheck  # verificar tipos TypeScript
node apps-script/test-quiz-db.js   # tests del backend (13 pruebas, mocks de Drive/Sheets)
```

## Variables de entorno

| Variable | Uso |
|---|---|
| `VITE_QUIZ_API_URL` | URL `/exec` del web app de Apps Script (backend por defecto). |
| `VITE_USE_SUPABASE` | `true` activa Supabase; cualquier otro valor lo deja apagado. |
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | Solo si Supabase está activo. |

## Despliegue (GitHub Pages)

`.github/workflows/deploy.yml` compila y publica en Pages al hacer push a `main`.
Configura el secreto `VITE_QUIZ_API_URL` (y opcionalmente la variable
`VITE_USE_SUPABASE` + secretos de Supabase) en el repo.

