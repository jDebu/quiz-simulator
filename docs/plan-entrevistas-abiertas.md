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

## Frontend implementado (commit posterior)

- `src/components/VoiceTextarea.vue`: textarea + botón 🎤 (Web Speech API
  `es-PE`, continuo, resultados intermedios, concatena al texto escrito;
  fallback claro si el navegador no soporta dictado o se niega el permiso).
- `ExamView`: rama `interview` con concepto + prompt + `VoiceTextarea`,
  **timer por pregunta** con auto-avance (en la última entrega por tiempo),
  confirmación si quedan sin responder y modal de fin **sin puntaje**
  (la evaluación NO es automática: queda «Pendiente» para el entrevistador/agente).
- `LoginView` + ruta `/#/q/:quizId`: enlace directo por perfil — solo pide el nombre.
- Prueba de micrófono en la barra lateral del examen (opcional, no bloquea).
- `AdminResultsView`: detalle del intento muestra por pregunta la respuesta de
  texto + guía del evaluador plegable (esperado, repreguntas, 🚩, ✅, referencia);
  badge «Pendiente» en la lista; botón **«Copiar para evaluar»** que genera el
  **markdown completo** (instrucciones de evaluación + preguntas + esperado +
  señales + respuestas del candidato) listo para pegar en un agente.
- `attemptFromPayload`/`api.ts`: el intento recibe `mode`, `timePerQuestionSeconds`,
  `type` y `concept`.

## Anti-trampas (plan — el candidato no debe apoyarse en IA)

Nada impide al 100% que alguien pegue una respuesta generada por IA en una
entrevista remota abierta. Diseño por capas, en orden de costo/efectividad:

### 1. Señales de comportamiento (bajo costo, alto valor)
- **Timer por pregunta (~2.5 min)**: la presión de tiempo hace inviable
  escribir un prompt, esperar la respuesta y editarla. Ya implementado.
- **Velocidad/tiempos de respuesta**: guardar `answeredAt` por pregunta →
  respuestas instantáneas y perfectas en 20 s son sospechosas; el export ya
  puede incluir el delta por pregunta.
- **Eventos de copy/paste**: `document.addEventListener('paste')` en el
  textarea — registrar `pastedLen` en el intento (no bloquear, solo marcar;
  pegar un término técnico es legítimo). `visibilitychange` → cuenta de veces
  que el candidato cambió de pestaña durante el examen.
- El agente evaluador recibe estas señales en el markdown («cambió de pestaña
  8 veces», «pegó 3 bloques largos») para ponderarlas.

### 2. Detección de estilo (en el prompt del agente)
Instruir al evaluador a marcar: respuestas demasiado estructuradas/completas
vs. el nivel del resto, vocabulario genérico sin ejemplos personales
(contraste: la guía pide «cuéntame un caso real» → señal roja si no hay
números/proyecto concreto), y respuestas idénticas entre candidatos
(hash/similitud entre intentos del mismo quiz).

### 3. Diseño de preguntas (el mejor antídoto)
- Las preguntas actuales piden experiencia propia («cuéntame un caso donde
  optimizaste…») — difíciles de fingir sin historia real.
- Repreguntas aleatorias por entrevistador (`probes` ya están en el seed)
  en la entrevista en vivo: la IA escrita no ayuda a hablar.
- Rotar el subconjunto: `questionsPerExam` < banco y `isPinned:false` en
  algunas → cada candidato ve preguntas distintas (ya soportado por `draw_`).

### 4. Verificación posterior
- Las respuestas quedan en Drive + hoja: la entrevista en vivo puede repreguntar
  sobre lo escrito («en tu respuesta dijiste X, cuéntame más»). Desencuentro
  entre escrito y dicho = mala señal.

## Orden sugerido

1. ~~`VoiceTextarea` + rama interview en `ExamView` + timer por pregunta~~ ✅
2. ~~`/q/:quizId` (URL por perfil) + prueba de micrófono~~ ✅
3. ~~Vista de revisión con guía en `/admin/results` + «Copiar para evaluar»~~ ✅
4. Anti-trampas nivel 1: timestamps por pregunta + conteo de paste/visibility.
5. (Opcional) Rotación de preguntas por intento ya soportada en `draw_`.

## Notas / riesgos

- Web Speech API es **servicio del navegador**: gratis pero no garantiza texto
  perfecto; el candidato puede corregir a mano antes de avanzar.
- El timer por pregunta corre en el cliente; el backend además da un plazo total
  (`expiresAt`) — respuestas fuera de plazo se descartan como hoy.
- `questionsPerExam` + posiciones fijas: en los seeds todas son fijas (orden de
  la guía). Para sortear solo N por perfil basta cambiar `fixedPosition`/`isPinned`
  y `questionsPerExam`.
