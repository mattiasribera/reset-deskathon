---
id: 2026-12-11_des004-panel-deska-retroalimentacion
asignado: mattias
trabajador: agente externo (lo envía Mattias a mano; `vigilar` ignora este archivo porque empieza con _)
donde: repo
estado: pendiente
prioridad: P0
creada: 2026-12-11
depende_de: UI-014 (Cris) fusionado en develop · `slots.cola` en la API (Mattias, BE-010)
---
# Tarea: DES-004 · El panel de Deska muestra el trabajo de los agentes en vivo y con detalle

## Objetivo
Que el panel **Reset Enterprise** dentro de Deska (DES-001, PR #47) deje de ser un formulario con una lista de texto y pase a **mostrar en vivo cómo trabaja la organización**:
- quién trabaja ahora;
- quién le delegó a quién;
- qué produjo cada agente;
- qué decisiones se tomaron;
- quién espera un lugar libre.

Todo con los datos que el servidor **ya** entrega. Tiene que funcionar dentro de Deska (para el bono) y en `https://reset.stupdsscz.com/app/`, porque es el mismo código.

## Por qué importa
- **Bono de la Deskathon:** hasta +10 puntos fuera de los 100. Son 7 por funcionar como community panel y 3 si otros agentes de Deska usan sus acciones; las dos cosas hay que **mostrarlas en el video y en el README** (`wiki/investigacion/2026-12-10-reglas-deskathon.md`, línea 54).
- **Criterio "los agentes hacen el trabajo" (25 puntos):** el jurado tiene que **ver** que 23 identidades se organizan, delegan, se corrigen y producen. Hoy el panel no lo muestra.
- Mattias lo pidió así: "quiero que sea mucho más retroalimentativa, ya que esa interfaz es donde más se verá reflejado nuestro trabajo".

## Contexto (lee esto primero)
- `AGENTS.md` del vault, secciones "Si eres el agente que ejecuta un brief" y "Formato de entrega".
- `panel/README.md`, `panel/panel.json` y `panel/empaquetar.mjs` del repo. **El panel empaqueta la web del consumidor:** `empaquetar.mjs` copia `reset/web/` en `panel/web/`. Cambiar `reset/web/` cambia el panel y `/app`.
- `panel-acciones/README.md` y `panel-acciones/panel.json` (DES-003, PR #48): las 3 acciones MCP (`calcular_precio`, `punto_de_equilibrio`, `validar_campana`) que otros agentes llaman con `panels_connected` y `panel_action`. Son las que dan los +3.
- `tareas/pendientes/cris/2026-12-11_ui014-paquete-comercial.md`, de Cris: **no rehagas lo que ya cubre** (resultados, errores, versión del plan, botón de ejemplo, 429, cliente que vuelve y estados de slot en el organigrama).
- `reset/agentes/organizacion.json`: las 23 identidades, con su departamento, rol e instrucciones.
- `reset/contratos/esquemas.mjs`: `IDENTIDADES` (rol, departamento) y el formato del evento.
- Las referencias del sandbox de Deska: https://deska.dev/docs/panel-sandbox y la documentación de paneles que enlaza el README.
- Una misión real completa para probar sin lanzar una nueva: `GET https://reset.stupdsscz.com/api/ejemplo` devuelve una misión terminada (hoy `trb_9mydaat0gz`, 68 eventos).

## Qué hay hoy y por qué no alcanza (en `reset/web/app.js`, develop `8af03489`)
1. **El organigrama tiene 9 identidades fijas** (líneas 241 a 246) y el texto dice "9 identidades · 8 slots" (línea 302). Desde el PR #44 son **23**. Si trabaja un `copywriter`, un `director-arte` o `qa-web`, no aparece en el organigrama, y en la barra de slots sale su id crudo, sin nombre ni ícono.
2. **Solo se puede seguir la misión que acabas de pedir.** El id sale del envío del formulario (línea 194). No hay forma de abrir una misión en curso o terminada por URL.
3. **La línea de tiempo es texto plano** (`hora · agente · mensaje`, líneas 361 a 376). Se pierde lo que traen los eventos:
   - el **artefacto** que produjo cada paso (`artefacto.tipo` y `artefacto.ruta`);
   - **quién delegó a quién**;
   - las **decisiones** (plan v1 y v2, una devolución de `verificar`, el precio aprobado), que quedan al mismo nivel que "Tomó el slot 3".
4. `plan_version` se guarda (línea 427) y **no se muestra**. UI-014 lo cubre como texto; aquí va dentro del flujo.
5. **La cola no se ve.** La API todavía no la manda: Mattias la agrega como `slots.cola` (BE-010). Sin cola no se nota que hay más agentes que lugares (D05).

## Datos disponibles (no inventes otros)
- `GET /api/trabajos/{id}`: `id`, `estado`, `creado`, `actualizado`, `resultado`, `entregables` (los que ya existen, cada uno con `tipo`, `url` y `agente`), `advertencias`, `error`, `plan_version` y `slots` (`usados`, `maximo`, `ocupantes[]` con `slot`, `identidad`, `rol` y `desde`). Cuando BE-010 esté en develop se suma `cola[]` con `identidad`, `rol` y `desde`; si no viene, no la dibujes.
- `GET /api/trabajos/{id}/eventos?desde=<seq>&formato=json`: los eventos nuevos, cada uno con `seq`. Ejemplos reales:
  ```json
  {"agente":"ceo","identidad":"god","rol":"god","slot":1,"estado":"trabajando","mensaje":"Tomó el slot 1","ts":"…"}
  {"agente":"ceo","identidad":"god","rol":"god","estado":"trabajando","mensaje":"Plan v1: Plan inicial: Mercado y Finanzas en paralelo; Creatividad y Tecnología esperan a ambos","ts":"…","artefacto":{"tipo":"plan","ruta":"planes/plan-v1.json"}}
  {"agente":"ceo","estado":"trabajando","mensaje":"verificar intento 1 rechazado (finanzas_recalculadas): devolución 1 a Finanzas, precio no debe cambiar","ts":"…"}
  {"agente":"finanzas","estado":"listo","mensaje":"Precio aprobado: BOB 149","ts":"…","artefacto":{"tipo":"informe","ruta":"brief.json"}}
  ```
  `agente` es el departamento (`ceo`, `mercado`, `finanzas`, `creativo`, `tecnologia`, `sistema`); `identidad` es quién lo hizo. Algunos eventos no traen `identidad`: en ese caso, atribúyelo al departamento.
- `GET /api/ejemplo` → `{id, url}` de una misión terminada.
- Los artefactos se abren en `/resultados/{id}/<ruta>`.
- La organización: `reset/agentes/organizacion.json`, copiado al paquete en tiempo de empaquetado. **No lo cargues por red** desde el panel.

## Qué construir (en este orden; cada punto entregable por separado)
1. **Organigrama de las 23 identidades,** construido desde `organizacion.json`: GOD arriba y los 4 departamentos con su jefe y sus especialistas.
   - Cada nodo muestra su estado según los datos: `dormido`, `en cola` (si viene `cola`), `trabajando (slot N)` o `terminó`.
   - El nodo que acaba de emitir un evento se destaca unos segundos.
   - Los nodos que no trabajan en esta misión quedan atenuados, pero se ven (muestran que GOD activa solo lo necesario).
   - Elimina las listas fijas y el texto "9 identidades".
2. **Abrir cualquier misión por URL:** `/app/?trabajo=<id>` (y lo mismo dentro del panel). Si el id es válido, se salta el formulario y se muestra el avance; si la misión ya terminó, se reproduce su historia desde el evento 1. Agrega un botón **"Ver la última misión de ejemplo"**, que usa `/api/ejemplo`, y en el modo reproducción un control de velocidad (1×, 4× y saltar al final) para el video.
3. **Flujo de delegación:** una flecha GOD → jefe → especialista cuando uno empieza a trabajar después de un evento del de arriba en el mismo departamento.
   - Es una **inferencia**: rotúlala como "delegó" solo cuando el orden de los eventos lo respalde, y no inventes mensajes.
   - Las devoluciones de `verificar` se ven como una flecha de vuelta hacia el departamento.
4. **Artefactos en vivo:** cuando un evento trae `artefacto`, el nodo que lo produjo muestra una ficha clicable (por ejemplo `investigacion.json`, `brief.json`, el video o la landing) que abre `/resultados/{id}/<ruta>`. En Deska, usa el permiso `open-url` que ya declara `panel.json`.
5. **Hitos de decisión:** en la línea de tiempo, separa como hitos con su propio estilo:
   - `Plan vN: …` (con el motivo);
   - `verificar … rechazado / aprobado`;
   - `Precio aprobado: …`;
   - `Guardó en el conocimiento de la empresa: …`;
   - `Misión completa`.

   El resto de los eventos va en un detalle plegable, para que la línea de tiempo cuente la historia y no sea un log.
6. **Resumen arriba, siempre visible:** tiempo transcurrido, identidades que participaron (de 23), slots en uso (de 8), versión del plan, intentos de `verificar` y artefactos producidos. Todo calculado desde los eventos y la API.
7. **En Deska:**
   - vuelve a empaquetar con `node panel/empaquetar.mjs`, para que copie también `organizacion.json`;
   - comprueba que el panel funciona dentro del sandbox (red solo hacia `reset.stupdsscz.com`);
   - actualiza `panel/README.md` con los pasos y con capturas nuevas.

## Reglas de diseño
- Mismo estilo visual que la web actual (`reset/web/estilos.css`): extiéndelo, no lo reemplaces.
- Usable a 900 px de ancho (el panel en Deska) y en móvil. Sin librerías externas por CDN: el sandbox limita la red. Si necesitas dibujar flechas, usa SVG propio.
- Accesible: contraste AA, estados que no dependan solo del color (texto o ícono) y `aria-live="polite"` en la línea de tiempo.
- Rendimiento: el sondeo sigue cada 2 s con `desde=<seq>`. Nunca vuelvas a pedir todos los eventos.
- Nada inventado: cada dato visible sale de la API, de los eventos o de `organizacion.json`. Si falta un dato, no muestres esa parte.

## Archivos permitidos (solo puedes crear o editar estos)
- `reset/web/flujo.js` (crear): todo lo nuevo (organigrama, flujo, hitos, resumen, reproducción).
- `reset/web/flujo.css` (crear): sus estilos.
- `reset/web/index.html` (editar): solo para incluir `flujo.js` y `flujo.css` y los contenedores nuevos.
- `reset/web/app.js` (editar): **solo** para quitar el organigrama y la barra fijos (líneas 230 a 330 de hoy), leer `?trabajo=` y pasarle cada evento y cada respuesta de la API a `flujo.js`. No toques lo que agregue UI-014.
- `panel/empaquetar.mjs` (editar): copiar `reset/agentes/organizacion.json` al paquete.
- `panel/README.md` (editar).
- `test/reset-web-flujo.test.cjs` (crear): pruebas de la lógica pura de `flujo.js` (estado de cada nodo, delegación, hitos y resumen) con eventos reales de `trb_9mydaat0gz`.
- Tu entrega: `.entregas/2026-12-11_des004-panel-deska-retroalimentacion.md` en el repo.

## Coordinación
- **Empieza cuando UI-014 (Cris) esté fusionado en develop,** para no editar `app.js` e `index.html` en paralelo. Si todavía no está, trabaja solo en `flujo.js`, `flujo.css` y el test, y deja la integración para el final.
- `slots.cola` la agrega Mattias en la API (BE-010). Tu código tiene que funcionar con cola y sin cola.

## Criterios de aceptación
- [ ] Con `?trabajo=trb_9mydaat0gz` se reproduce la misión completa: aparecen los 9 agentes que trabajaron, encendiéndose en orden, y los otros 14 atenuados.
- [ ] Durante una misión en vivo, el organigrama, los slots y la línea de tiempo cambian en menos de 3 s después de cada evento.
- [ ] Se ven como hitos: plan v1 (y v2 si existe), cada devolución de `verificar`, el precio aprobado y el cierre.
- [ ] Cada artefacto producido se abre con un clic desde el nodo que lo produjo.
- [ ] Ningún texto dice "9 identidades"; los conteos salen de los datos.
- [ ] Funciona dentro de Deska, cargado con **Load a folder**; hay 2 capturas en la entrega (en vivo y en reproducción).
- [ ] Funciona en `https://reset.stupdsscz.com/app/` a 900 px y a 390 px de ancho.
- [ ] `node --test test/reset-web-flujo.test.cjs test/panel-acciones.test.cjs` pasa, y `node --test test/*.test.cjs` sigue en verde.
- [ ] Probado: comandos y resultados anotados en la entrega.

## No hagas
- No toques el servidor (`src/`), los contratos, las herramientas, los agentes ni `panel-acciones/`.
- No cambies `paquete.html` (es de UI-014).
- No agregues dependencias ni CDNs.
- No inventes delegaciones, mensajes ni datos de agentes que no aparecen en los eventos.
- No hagas commits ni cambies de rama: de eso se encarga quien te envía la tarea.
