---
tarea: 2026-12-11_des004-panel-deska-retroalimentacion
asignado: mattias
trabajador: claude-code
fecha: 2026-12-11
estado: parcial
---
# Entrega: DES-004 · El panel de Deska muestra el trabajo de los agentes en vivo y con detalle

## Resumen
El seguimiento de la misión ya no es una lista de texto. Ahora muestra un resumen fijo arriba, el organigrama de las 23 identidades con su estado, las flechas de delegación inferidas y las devoluciones de `verificar`. También muestra los artefactos como fichas clicables en el nodo que los produjo y una línea de tiempo con hitos y eventos plegables. Una misión se abre por URL (`/app/?trabajo=<id>`), con el botón **Ver la última misión de ejemplo** o escribiendo su id, que es lo que sirve dentro de Deska. Si la misión ya terminó, se reproduce desde el evento 1 a 1× o 4×, o se salta al final. Todo lo nuevo está en `flujo.js` y `flujo.css`; `app.js` solo le pasa los eventos y la respuesta de la API.
Queda pendiente probarlo dentro de Deska y en un navegador real a 900 y 390 px, con las 2 capturas. Este agente no puede abrir Deska ni tomar capturas.

## Archivos tocados
- `reset/web/flujo.js`: creado. Contiene la lógica pura en `ResetFlujo.logica`: organización, estado de cada nodo, atribución, delegación, hitos, resumen y ritmo de la reproducción. También dibuja el organigrama, las flechas SVG, los slots y la cola, la línea de tiempo y los controles de reproducción.
- `reset/web/flujo.css`: creado. Extiende `estilos.css` con sus variables y no lo reemplaza.
- `reset/web/index.html`: editado. Incluye `flujo.css` y `flujo.js`. Agrega el bloque "Ver la última misión de ejemplo / abrir por id" en el paso 1 y los contenedores `flujo-resumen`, `flujo-organigrama`, `flujo-delegaciones` y `flujo-slots`. Agrega `aria-live="polite"` en `#timeline`. Reemplaza los contenedores fijos `organigrama`, `slots-bar` y `tarjetas-agentes`.
- `reset/web/app.js`: editado (+32/−196). Quita la lista fija de 9 identidades, las tarjetas v1, el organigrama y la barra de slots fijos, con el texto "9 identidades". Agrega `abrirTrabajo(id)` y la lectura de `?trabajo=`. `pollEventos` le pasa cada respuesta de eventos y del trabajo a `ResetFlujo`. Una misión abierta por URL no redirige a `/resultados`.
- `panel/empaquetar.mjs`: editado. Copia `reset/agentes/organizacion.json` a `panel/web/` e inyecta su contenido como `window.RESET_ORGANIZACION`.
- `panel/README.md`: editado. Agrega qué muestra el panel, cómo se reproduce una misión y que la entrega lleva 2 capturas.
- `test/reset-web-flujo.test.cjs`: creado. Tiene 14 pruebas con los 71 eventos reales de `trb_9mydaat0gz` y la respuesta real de `/api/trabajos/trb_9mydaat0gz`, sin modificar.

## Contenido
- [x] **1. Organigrama de 23.** GOD aparece arriba y los 4 departamentos con su jefe y sus especialistas. Cada nodo tiene un estado con texto e ícono: `dormido`, `en cola`, `trabajando (slot N)` o `terminó`, y `se detuvo con error` si un evento de slot lo dice. El nodo que emite un evento se destaca 3 s y los que no participan quedan atenuados, pero visibles. No quedan listas fijas ni el texto "9 identidades".
- [x] **2. Abrir por URL.** Funciona con `?trabajo=<id>`, con el botón de ejemplo (`/api/ejemplo`) y con el campo de id para usarlo dentro de Deska. Una misión terminada se reproduce desde el evento 1, con **1×**, **4×** y **Saltar al final**.
- [x] **3. Delegación inferida.** La flecha "delegó" aparece cuando alguien toma un slot y el evento anterior de su superior es posterior a su propio último evento. Para un jefe, el superior es GOD; para un especialista, el jefe de su departamento. No se infiere nada después de "Misión completa". La devolución de `verificar` es una flecha punteada hacia el departamento. La lista "Flujo de delegación" repite las flechas en texto.
- [x] **4. Artefactos en vivo.** Cada artefacto es una ficha en el nodo que lo produjo y abre `/resultados/{id}/<ruta>`. En Deska se abre con `deska.openUrl`, con el permiso `open-url`.
- [x] **5. Hitos.** Los hitos son: `Plan vN`, `verificar … rechazado/aprobado` (incluye los mensajes de `verificar.mjs`), `Precio aprobado`, `Guardó en el conocimiento…` y `Misión completa`. El resto de los eventos queda en bloques `<details>`.
- [x] **6. Resumen fijo.** Muestra el tiempo, las identidades (N de 23), los slots en uso (N de 8), la versión del plan, los intentos de `verificar` con sus devoluciones y los artefactos.
- [ ] **7. En Deska.** El empaquetado y el README están hechos. Falta comprobarlo dentro del sandbox y tomar las capturas.

Criterios de aceptación:
- [x] `?trabajo=trb_9mydaat0gz` reproduce la misión: los 9 nodos se encienden en orden y los otros 14 quedan atenuados. Está comprobado en Node con un DOM simulado; falta verlo en el navegador.
- [ ] Los cambios en vivo aparecen en menos de 3 s. Por diseño, el sondeo es cada 2 s y la vista se actualiza al recibir cada evento, pero no está probado con una misión en vivo.
- [x] Se ven como hitos el plan v1, cada devolución de `verificar`, el precio aprobado y el cierre.
- [x] Cada artefacto se abre con un clic desde su nodo. Las URLs están comprobadas en Node; falta hacer el clic real.
- [x] Ningún texto dice "9 identidades".
- [ ] Funciona dentro de Deska con **Load a folder** y hay 2 capturas. Pendiente.
- [ ] Funciona en `/app/` a 900 px y a 390 px. Pendiente: el CSS está pensado para esos anchos, pero no se probó en un navegador.
- [x] `node --test test/reset-web-flujo.test.cjs test/panel-acciones.test.cjs` pasa. `node --test test/*.test.cjs` falla en este equipo, pero solo por dependencias que faltan (ver abajo).
- [x] Los comandos y sus resultados están anotados.

## Cómo lo probé
- `node --test test/reset-web-flujo.test.cjs`, antes de crear `flujo.js`: 14 de 14 fallaron (RED). Después: 14 de 14 pasan.
- `node --test test/reset-web-flujo.test.cjs test/panel-acciones.test.cjs`: 23 de 23 pasan.
- `node --test test/*.test.cjs`: 200 pruebas, 91 pasan y 109 fallan. Las 109 fallan porque el repo no tiene `node_modules`: 99 dicen `Cannot find module 'typescript'`, 9 `Cannot find module '../out/web/main/server.js'` y 1 `Cannot find module 'electron'`. No falla ninguna por otra causa. No corrí `npm install`.
- `node panel/empaquetar.mjs`: genera `panel/web/` con `app.js`, `flujo.js`, `flujo.css`, `index.html`, `organizacion.json`, `paquete.html` y `recursos/`. `node --check` pasa en `panel/web/app.js` y en `panel/web/flujo.js`. `panel/web/` no está versionado, así que lo borré después de la prueba. Hay que regenerarlo antes de cargarlo en Deska.
- Simulé la reproducción en Node: cargué `flujo.js` con un DOM falso, la respuesta real del trabajo y los 71 eventos reales, y ejecuté el reproductor hasta el final. Resultado:
  - 23 nodos. Se encendieron en este orden: god, jefe-mercado, jefe-finanzas, especialista-precios, investigador-mercado, jefe-creatividad, jefe-tecnologia, generador-landing y productor-audiovisual. Quedaron 14 atenuados.
  - 16 hitos: plan v1, precio aprobado, verificar pendiente, intento 1 rechazado, verificar aprobado, misión completa y 10 de conocimiento. Hay 15 bloques plegables.
  - Fichas: god tiene `planes/plan-v1.json`, `revision.json` y `conocimiento.zip`; productor-audiovisual tiene `anuncio.mp4`. Mercado tiene `investigacion.json`, Finanzas `finanzas.json` y `brief.json`, y Tecnología `landing/index.html`. Todas apuntan a `https://reset.stupdsscz.com/resultados/trb_9mydaat0gz/…`.
  - Resumen: 14 min 15 s · 9 de 23 · 1 de 8 slots · v1 · 2 intentos de verificar con 1 devolución · 8 artefactos.
  - Hay 10 delegaciones y 1 devolución. Al terminar aparece **Ver resultados**.
- Datos reales: `GET /api/ejemplo` devolvió `trb_9mydaat0gz`, que hoy tiene **71** eventos, no 68.
- No pude probar dentro de Deska, en un navegador ni tomar capturas: **pendiente**.

## Fuentes y citas
- Formato de los eventos y de las identidades: `reset/contratos/esquemas.mjs` (`IDENTIDADES`, `validarEvento`) y `reset/agentes/organizacion.json`.
- Textos de los hitos: `reset/herramientas/plan.mjs:49`, `reset/herramientas/verificar.mjs:357`, `reset/herramientas/conocimiento.mjs:200`, `reset/agentes/god.md:95`, `reset/agentes/jefe-finanzas.md:84` y `src/main/reset/procesos.ts:464-473`.
- Forma de `slots.cola`: PR #54 (`mattias/be010-cola-de-slots`), `cola: [{ identidad, rol, desde }]`.
- Respuesta de eventos: `src/main/reset/trabajos.ts:464`, `{ eventos, ultimo_seq, estado }`, sin `slots`.
- Sandbox: https://deska.dev/docs/panel-sandbox. Ahí se indica que el panel no puede navegar ni usar `window.open` y que debe usar `deska.openUrl` desde un clic.

## Dudas, contradicciones y riesgos
- **`organizacion.json` en `/app/`.** El servidor solo sirve `reset/web/` en `/app/` y `src/` no se puede tocar. Por eso `flujo.js` lleva una copia de `id`, `nombre`, `rol`, `depto` y `agente`. Una prueba falla si esa copia se separa de `organizacion.json`. En el panel manda el archivo empaquetado, inyectado como `window.RESET_ORGANIZACION`. Si se quiere una sola fuente, el servidor tendría que servir `organizacion.json`.
- **`index.html` y `app.js`.** Además de agregar contenedores, quité las secciones fijas del organigrama, la barra de slots y la "Vista por departamento". Esa vista eran las tarjetas v1, que tenían un "Auditoría" que nunca se encendía. `app.js` dejó de dibujar la línea de tiempo de texto (líneas 361-376 en develop, fuera del rango 230-330 del brief) porque ahora la dibuja `flujo.js` en el mismo `#timeline`. Una misión abierta por URL no redirige a `/resultados`, para que se vea la reproducción. Esto puede chocar con UI-014 (Cris), que todavía no existe.
- **Slots de la API.** `slots` de `/api/trabajos/{id}` es el estado actual del servidor, no el de la misión: la misión de ejemplo terminada muestra hoy a `jefe-finanzas` en el slot 2. Por eso la ocupación sale de los eventos `Tomó/Liberó el slot N`. De la API solo se toman `maximo` y `cola`, y la cola solo en una misión en vivo.
- **GOD sigue en el slot 1 al final** de `trb_9mydaat0gz`, porque sus eventos nunca lo liberan. Se muestra así porque así lo dicen los datos.
- **Eventos 70 y 71** (jefe-mercado toma y libera el slot 2 a las 14:05, dos horas después del cierre) son reales y aparecen. No generan delegación porque la misión ya está cerrada.
- **Atribución.** Un evento sin `identidad` va al departamento: se muestra en su cabecera con "Último aviso" y fichas. En Dirección, la única identidad es GOD, así que van a GOD.
- **"Intentos de verificar".** Cuenta los informes de `verificar.mjs` ("Revisión determinista …") o el número de intento más alto de "verificar intento N", el que sea mayor. En esta misión da 2.
- **Ruido en la línea de tiempo.** Los 10 hitos de "Guardó en el conocimiento" usan un estilo más compacto. Si molestan en el video, se pueden plegar.
- **Sondeo.** Cada 2 s se piden los eventos nuevos y además el trabajo (`/api/trabajos/{id}`), para la cola, el plan y el estado. Esto suma una petición por ciclo.

## Siguiente paso sugerido
1. Ejecutar `node panel/empaquetar.mjs`, cargar `panel/` en Deska con **Load a folder** y comprobar: el botón de ejemplo, la reproducción a 1× y 4×, el salto al final y el clic en una ficha (que pida **Open links**).
2. Abrir `https://reset.stupdsscz.com/app/?trabajo=trb_9mydaat0gz` a 900 y 390 px y revisar cómo se ven las flechas SVG en móvil.
3. Lanzar una misión en vivo para medir que la vista cambia en menos de 3 s. Cuando se fusione BE-010, ver la cola.
4. Tomar las 2 capturas (en vivo y en reproducción), agregarlas al README y a esta entrega, y fusionar después de UI-014.
