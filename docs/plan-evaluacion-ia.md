# Plan — Evaluación automática de entrevistas con Groq (LLM)

Objetivo: que el backend evalúe los intentos `interview` entregados y guarde en el
propio intento un dictamen estructurado: **nivel estimado**, **conclusión corta**
(estilo «Sobre X: lo veo como Pleno…»), **reporte detallado para el reclutador**
y **análisis por pregunta**. La UI admin lo muestra y el Excel lo incluye.

> **Nada de esto cambia la calificación del examen MCQ** (sigue siendo
> servidor + `isCorrect`). La evaluación solo aplica a preguntas abiertas.

## 0. Seguridad de la API key — decisión previa

- La key **NO** va en el frontend. `VITE_GROP_API_KEY` en `.env.local` se incrusta
  en el bundle de GitHub Pages → cualquiera la extrae del DevTools.
- Va en **Script Properties** del Apps Script: Editor → ⚙️ Configuración →
  Propiedades del script → `GROQ_API_KEY` = `gsk_…`. Se lee con
  `PropertiesService.getScriptProperties().getProperty('GROQ_API_KEY')`.
- Borrar la key del `.env.local` del repo local cuando funcione (o dejarla solo
  para pruebas manuales; nunca con prefijo `VITE_` en código que se bundlea).

## 1. Arquitectura

```
Admin (AdminResultsView)
  └─ botón "Evaluar intento" ──> apiEvaluateAttempt(code)  [SESSION_]
        └─ quiz-db.gs evaluateAttempt_(b)
              1. carga doc del intento (status submitted, mode interview)
              2. si doc.evaluation existe y no pide re-evaluar → la devuelve
              3. arma el prompt con las respuestas + guía (expectedAnswer,
                 probes, redFlags, goodSigns) + señales + qTimes
              4. UrlFetchApp → POST https://api.groq.com/openai/v1/chat/completions
                 model: openai/gpt-oss-120b   (Authorization: Bearer key)
                 response_format: { type: "json_object" }
              5. parsea el JSON, lo valida, lo guarda en doc.evaluation
              6. lo vuelca a la hoja "Evaluaciones" (append) y devuelve al front
```

Por qué en el Apps Script: la key queda en el servidor, el intento ya vive en
Drive, y el mismo proceso actualiza hoja + JSON sin trabajo extra en el cliente.

### Fallback razonable
Si Groq falla (sin key, timeout, JSON inválido) el intento sigue usable:
`doc.evaluation = { status:'error', error }` — el admin reintenta con el botón
o usa «Copiar para evaluar» como hoy.

## 2. Contrato de salida del LLM

Pedir al modelo JSON estricto (`response_format json_object`) con esta forma
(es lo que el Excel/admin consumirá — **no depender de markdown libre**):

```json
{
  "nivel": "junior|mid|senior|no-evaluable",
  "recomendacion": "avanzar|avanzar con dudas|no avanzar",
  "resumenCorto": "2-3 frases estilo «Sobre X: lo veo como…» (para chat)",
  "reporteReclutador": "markdown: fortalezas, puntos por reforzar, conclusión",
  "sospechaApoyo": "ninguna|leve|alta — según señales y estilo de respuestas",
  "porPregunta": [
    { "n": 1, "veredicto": "correcta|parcial|incorrecta|sin respuesta",
      "nota": "por qué, citando la respuesta", "senior": true }
  ]
}
```

Reglas del prompt (system):
- Evaluar contra `expectedAnswer`/`goodSigns`/`redFlags`, no contra «suena bien».
- «Sin respuesta» o < ~10 palabras → `sin respuesta`, no penaliza el estilo.
- `sospechaApoyo` considera: pegados (paste), cambios de pestaña, textos largos
  en qTimes muy bajos, vocabulario genérico sin ejemplos propios.
- `resumenCorto` máximo ~450 chars (va a WhatsApp/chat).
- `reporteReclutador` en markdown con las secciones: Fortalezas / Puntos por
  reforzar / Conclusión + nivel y recomendación (como el reporte manual actual).

### El prompt ya existe en el front
`AdminResultsView.copyForEval` ya arma el markdown con guía + respuestas +
señales. Se replica esa función en el backend (`buildEvalPrompt_(doc)`) para que
**ambos flujos usen exactamente el mismo insumo**; el front deja de necesitarlo
solo para copiar → se puede conservar el botón como «fallback manual».

## 3. Persistencia

### Intentos (JSON en Drive)
```js
doc.evaluation = {
  status: 'ok' | 'error' | 'pending',
  model: 'openai/gpt-oss-120b',
  evaluatedAt: ISO, nivel, recomendacion, resumenCorto, reporteReclutador,
  sospechaApoyo, porPregunta: [...], error: null
}
```
- `listAttempts` añade `nivel`/`recomendacion` al resumen → badge en la tabla.
- `getAttemptDetail` devuelve `evaluation` completa al admin.

### Hoja Resultados
- Nueva hoja **`Evaluaciones`**: fila por intento (código, nombre, nivel,
  recomendación, resumenCorto, sospechaApoyo, fecha, modelo).
- Hoja `Detalle` gana columna **Veredicto IA** por fila de pregunta
  (join `porPregunta[n]` ↔ pregunta del intento).
- La fila de `Intentos` cambia PENDIENTE → `EVALUADO` cuando `status:'ok'`
  (o mantener PENDIENTE y añadir columna "Nivel IA" — decidir en implementación;
  lo más limpio: PENDIENTE sigue = "sin revisión humana", el nivel IA es
  información, no aprobación automática).

## 4. UI admin (AdminResultsView)

- Tabla: columna **Nivel IA** (badge color: senior=verde, mid=ámbar, junior/rojo)
  solo para intentos con `evaluation.status==='ok'`.
- Detalle del intento:
  - Botón **«Evaluar con IA»** (si no hay evaluación) / **«Re-evaluar»** (si hay).
    Spinner mientras corre (Groq tarda ~3-10 s).
  - Panel con `resumenCorto` destacado + botón «Copiar» (es el mensaje de chat).
  - `reporteReclutador` renderizado (markdown → texto con secciones) + «Copiar».
  - Badge de `sospechaApoyo` junto a las señales existentes.
  - Por pregunta: chip con `veredicto` + `nota` bajo la respuesta.
- Excel del intento: nueva hoja **«Evaluación»** (nivel, recomendación,
  resumenCorto, reporteReclutador completo, sospechaApoyo) + columna veredicto
  en la hoja «Intento» + hoja «Señales» existente.

## 5. Prompt = f(preguntas + respuestas + señales)

Reutilizar el criterio documentado: evaluar lo respondido contra lo esperado,
ponderar honestidad ("no lo he usado") mejor que humo, y cruzar con señales.
El system prompt sale en la implementación; el user message = mismo bloque que
genera `copyForEval` (lista por pregunta: enunciado, concepto, expectedAnswer,
probes, redFlags, respuesta del candidato, tiempo en pantalla, ⚠ señales).

## 6. Plan de pruebas con Groq (antes de codificar en prod)

1. **Smoke desde terminal** con la key real:
   ```bash
   curl https://api.groq.com/openai/v1/chat/completions \
     -H "Authorization: Bearer $GROQ_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"model":"openai/gpt-oss-120b","messages":[{"role":"user","content":"di ok"}]}'
   ```
2. **Prompt real**: pegar el markdown de un intento de `CopyForEval` en el
   playground de https://console.groq.com con `openai/gpt-oss-120b` + el system
   + `response_format json_object` → iterar hasta que el JSON salga estable.
3. Casos borde: intento con todo «sin respuesta», respuestas de 1 palabra,
   muchas señales de paste → ver que el JSON siga siendo válido y coherente.
4. Tamaño: con 22 preguntas el markdown crudo son ~9k tokens — **supera el TPM
   free (8000)**. Verificado: compactar el prompt a ~5k tokens lo hace caber
   en UNA llamada (~3.4 s, contrato JSON OK con `apps-script/test-groq-eval.js`).

### Compactación del prompt (probada, 36.6k → 20.8k chars)
- Quitar `## Instrucciones para el evaluador` — el system prompt ya las da.
- Quitar `### Por pregunta` (señales) — el resumen global de señales basta.
- Quitar bloques `**Repreguntas sugeridas:**` — son guía para entrevistador
  humano; el LLM evalúa con Esperado + Red flags.
- Modelos alternativos probados y descartados: `gpt-oss-20b` (mismo TPM 8000),
  `qwen/qwen3.8-27b` (OTPM 1000 — no da para el reporte), `gemma2-9b-it` (dado
  de baja en Groq). → **gpt-oss-120b queda como modelo único viable en free.**

### Conteo de tokens antes de enviar
- **En scripts de prueba**: `@dqbd/tiktoken` (devDependency, local y gratis) con
  encoding `o200k_base` — la familia que usa gpt-oss. Da el número real.
- **En Apps Script** no hay tokenizer: estimar `chars/4` y dejar margen —
  si `prompt.length/4 > 7000` → recortar más (primero `goodSigns`, luego
  truncar `expectedAnswer` largos) antes de llamar. Regla: nunca llamar si la
  estimación supera ~7200 tokens, así evitamos gastar cuota en un 413.
- Guardar siempre el `.compact.md` enviado (el script ya lo hace) como
  referencia/auditoría de qué vio el modelo.

### Validación del JSON devuelto (observado en pruebas reales)
- `gpt-oss-120b` puede **omitir preguntas** en `porPregunta` (devolvió 20/22 en
  un intento real). El backend debe: contar `### N.` del prompt, rellenar los
  faltantes como `"sin respuesta"/"sin veredicto"` y/o reintentar 1 vez.
- `evidenciaSospecha` y `resumenCorto` salen correctos; el formato json_object
  no se ha roto en ninguna prueba.

### Corpus de prueba real
- `apps-script/build-eval-md.js` convierte cada Excel de
  `prompts/quiz-simulator/all_interviews/` en eval-md (respuestas reales
  transcritas por el entrevistador, sin telemetría) en
  `prompts/quiz-simulator/eval-mds/<nombre>.md`. Todos los generados miden
  4.5k-6k tokens → caben en UNA llamada sin compactación extra.
- `test-groq-eval.js <md>` evalúa cualquiera de ellos y guarda
  `<nombre>.eval.json` + `<nombre>.compact.md`.

### Hallazgo del lote (14 entrevistas reales)
- **Groq cuenta `prompt + max_completion_tokens` contra el TPM**, no solo el
  prompt: con `max_completion_tokens=8192` un prompt de 5.3k pedía ~8.1k → 413.
  Fijar `max_completion_tokens: 3000` (los reportes reales salen en 2000-2600).
- Con esa corrección + retry tras esperar 65 s, las 14 evaluaciones caben.
- El script ya hace: si HTTP 413/429 → espera `RETRY_WAIT_S` (default 65) y
  reintenta 1 vez.
- `porPregunta` salió completo (20/20) en casi todas; en una omitió 2 — la
  validación de completitud queda obligatoria en backend.

## 6b. Anti-saturación: cola + cooldown (diseño)

El free tier da ~1 evaluación por minuto. La evaluación **siempre es en segundo
plano**: el admin nunca espera la respuesta del LLM en línea.

- **Cola en Drive** `eval_queue/`: `evaluateAttempt` NO llama a Groq; solo
  encola `{code, queuedAt}` y marca `doc.evaluation.status='pending'`.
  Respuesta inmediata al admin: "Evaluación encolada (posición N)".
- **Trigger time-driven** (Apps Script, cada 1 min — mínimo configurable con
  `EVAL_COOLDOWN_S`): toma el ítem más viejo de la cola, verifica que pasaron
  ≥ `EVAL_COOLDOWN_S` desde la última llamada real a Groq (`lastGroqCallAt` en
  una Script Property), llama al modelo, persiste en el intento y desencola.
- **Tope de cola = 3**: si hay 3 pendientes, `evaluateAttempt` responde
  "Cola llena — espera a que termine una (~X min)" sin encolar. Evita que el
  admin sature ni acumule trabajo invisible.
- **UX por estado** (`doc.evaluation.status`):
  `pending` → badge "En cola · posición N · ~N min" (polling cada 15 s o al
  reabrir el detalle); `ok` → panel de evaluación; `error` → badge rojo +
  botón reintentar (re-encola). El botón "Evaluar con IA" muestra el estimado
  de espera si la cola tiene ítems antes de confirmar.
- **Cooldown entre evaluaciones del mismo intento**: re-evaluar solo si
  `evaluatedAt` tiene > `EVAL_COOLDOWN_S` o el admin confirma el wait.
- Sin `Utilities.sleep` largo: UrlFetchApp ~10 s por llamada + trigger por
  minuto = el flujo nunca bloquea al usuario.

## 6c. Compactación adicional (segunda pasada)

Si `chars/4` sigue > ~7000 tras la compactación estructural, recortar el
**contenido** sin tocar respuestas del candidato:
1. Quitar `goodSigns` por pregunta (los red flags + esperado bastan).
2. Respuestas redundantes: las transcripciones reales repiten ideas —
   normalizar whitespace, quitar relleno tipo "eh", "o sea", repeticiones
   literales consecutivas. NUNCA resumir: se conserva lo literal.
3. Último recurso: truncar `expectedAnswer` > ~1200 chars.
Si aún no cabe → marcar `status:'error'` con `error:'prompt-too-large'`
(el admin ve la causa, no un 413 opaco).

## 7. Fases de implementación

- **F1 — Backend**: `GROQ_API_KEY` en Script Properties + `callGroq_(prompt)` +
  `evaluateAttempt_` + `ADMIN_.evaluateAttempt` + persistencia en doc + hoja.
  Test en `test-quiz-db.js` con `callGroq_` mockeado.
- **F2 — Admin UI**: botón evaluar, panel de evaluación, badge en tabla,
  hoja «Evaluación» en el Excel.
- **F3 — Endurecer**: re-evaluar solo con confirmación (machaca la anterior),
  log de `error`, `expedited` cuando el intento no es interview (rechazar),
  trim de `porPregunta` al Nº de preguntas del snapshot.
- **(Opcional) F4**: evaluación automática al entregar (`submitExam` llama a
  `evaluateAttempt_` en segundo plano vía `Utilities.sleep` no fiable → mejor:
  el admin evalúa con 1 clic; no automático).

## Riesgos

- **Latencia**: UrlFetchApp tiene timeout ~60 s en consumer; gpt-oss-120b con
  22 respuestas debería responder en <30 s. Si no → evaluar en 2 pasadas.
- **JSON inválido**: `response_format` ayuda pero no garantiza → validar claves,
  y si falla guardar `status:'error'` con el texto crudo para diagnóstico.
- **Coste/cuota**: Groq free tier tiene límite de req/día; 1 eval = 1 llamada.
- **Sesgo del modelo**: es un *dictamen asistido*, la decisión final sigue siendo
  humana → UI lo etiqueta como «Evaluación IA (referencial)».
