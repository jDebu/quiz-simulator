# Plan — Entrevistas con respuestas abiertas (texto + voz)

Objetivo: reemplazar la entrevista manual (Excel) con el simulador. El candidato
abre una URL por perfil, responde preguntas ABIERTAS en una caja de texto (con
opción de dictar por voz), ~2.5 min por pregunta, y el entrevistador revisa las
respuestas con la guía de evaluación al lado.

## Estado actual (ya hecho)

- **Seeds**: `seeds/data_engineer_senior.json` (22 preguntas reales del Excel,
  con repreguntas/red flags/referencia) y `seeds/fullstack_data.json`
  (18 preguntas nuevas para el perfil fullstack Python+Vue+IA con deseable data).
- **Tipos**: `Question.type = 'mcq' | 'open'`, campos `concept`, `expectedAnswer`,
  `probes`, `redFlags`, `goodSigns`, `reference`. `Quiz.mode = 'exam' | 'interview'`
  y `timePerQuestionSeconds`.
- **Backend** (`apps-script/quiz-db.gs`): acepta preguntas `open` sin opciones,
  guarda respuestas de texto (máx. 20 000 chars), `safeQuestions_` nunca expone
  la guía de evaluación, `finalize_` marca el intento como **PENDIENTE** en la
  hoja y vuelca el texto en «Detalle». En modo interview el plazo total =
  preguntas × segundos/pregunta + 5 min de colchón.
- **Importador JSON** (`AdminListView`): acepta quizzes `mode:'interview'`.

## Pendiente — Frontend

### 1. `VoiceTextarea.vue` (componente nuevo)

Adaptar el `VoiceInput.vue` de Quasar a CSS propio (no usamos Quasar):

- `<textarea>` grande + botón 🎤 que alterna dictado (Web Speech API,
  `window.SpeechRecognition || webkitSpeechRecognition`, `lang="es-PE"`,
  `continuous`, `interimResults`).
- Al dictar se concatena al texto ya escrito (puede alternar voz/teclado libre).
- Si el navegador no soporta dictado: ocultar el botón o mostrar aviso
  «escribe tu respuesta». En Chrome/Edge desktop funciona; en iOS/Safari es
  parcial — siempre debe poder escribir.
- Errores `not-allowed` → mensaje «activa el micrófono en el navegador».

### 2. `ExamView` — rama `quiz.mode === 'interview'`

- Por pregunta: concepto como título, `prompt` y `VoiceTextarea` en vez de opciones.
- **Timer por pregunta** (`quiz.timePerQuestionSeconds`, p. ej. 150 s):
  barra/regresiva; al llegar a 0 guarda la respuesta y avanza a la siguiente.
- Botones: «Anterior», «Siguiente» (guarda con `saveProgress` debounced como hoy),
  en la última «Finalizar» (permite entregar aunque falten respuestas, con
  confirmación).
- Modal de resultado en modo interview: **sin puntaje ni aprobado** — solo
  «¡Listo! Tus respuestas fueron registradas».

### 3. Prueba de micrófono previa (paso opcional en `LoginView`/`ExamView`)

Al iniciar un quiz `interview` (una sola vez): modal con `VoiceTextarea` de
prueba — el candidato dice una frase, verifica que se transcribe y continúa.
Si falla el permiso, puede seguir escribiendo. `navigator.mediaDevices.getUserMedia`
no es necesario: SpeechRecognition pide el permiso solo.

### 4. URL por perfil

- Nueva ruta `/#/q/:quizId`: entra directo a ese quiz sin selector (solo pide
  nombre → genera código/enlace). Así compartes:
  - `…#/q/data-engineer-senior` para entrevistas DE Senior,
  - `…#/q/fullstack-data` para fullstack.
- En `LoginView`, si hay `quizId` en la ruta y el quiz está publicado:
  saltar el paso de selección.

### 5. Revisión en `/admin/results`

- El detalle del intento (`apiAttemptDetail`) ya devuelve el `snapshot` con
  `expectedAnswer`, `probes`, `redFlags`, `reference` + la respuesta del candidato.
- Vista de revisión por intento: por cada pregunta mostrar
  **[pregunta] → [texto del candidato] → [guía: esperado, repreguntas, 🚩/✅]**.
- Campo de nota/apreciación por pregunta + conclusión global (opcional fase 2).
- Export Excel incluye ya las respuestas en la hoja «Detalle».

### 6. Reporte para el reclutador (fase 2, opcional)

`exportAttempts` + guía ya contienen todo lo necesario para el prompt que usabas
con Claude: pregunta + esperado + respuesta del candidato → conclusión mid/senior
+ correo. Se puede agregar un botón «Copiar para evaluar» que genere el texto
listo para pegar en Claude/ChatGPT (sin enviar nada a un servidor externo).

## Orden sugerido

1. `VoiceTextarea.vue` + rama interview en `ExamView` + timer por pregunta. ← núcleo
2. `/q/:quizId` (URL por perfil) + prueba de micrófono.
3. Vista de revisión con guía en `/admin/results`.
4. Botón «Copiar para evaluar» → prompt de Claude.

## Notas / riesgos

- Web Speech API es **servicio del navegador**: gratis pero no garantiza texto
  perfecto; el candidato puede corregir a mano antes de avanzar.
- El timer por pregunta corre en el cliente; el backend además da un plazo total
  (`expiresAt`) — respuestas fuera de plazo se descartan como hoy.
- `questionsPerExam` + posiciones fijas: en los seeds todas son fijas (orden de
  la guía). Para sortear solo N por perfil basta cambiar `fixedPosition`/`isPinned`
  y `questionsPerExam`.
