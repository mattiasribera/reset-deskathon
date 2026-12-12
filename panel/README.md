# Reset Enterprise en Deska

## Cargar el panel

1. Desde la raíz del repo, ejecuta `node panel/empaquetar.mjs` con Node.js 22 o posterior. El script genera `panel/web/` a partir de la web del consumidor, los recursos de la demo y `reset/agentes/organizacion.json`. El organigrama de las 23 identidades sale de ese archivo; el panel no lo descarga por red.
2. En la biblioteca de paneles de Deska, abre **Build a panel → Load a folder** y selecciona `panel/`, que contiene `panel.json`.
3. Abre **Reset Enterprise** y permite **Open links** si Deska lo solicita. Al abrir por primera vez un resultado, acepta el acceso a `reset.stupdsscz.com` si aparece la confirmación del sitio.

`panel/web/` se genera localmente. Si cambias de revisión del repo, vuelve a ejecutar el comando antes de cargar la carpeta.

## Ver cómo trabaja la organización

Al iniciar una campaña o abrir una misión, el panel muestra:

- **Resumen fijo arriba:** tiempo transcurrido, identidades que participaron (de 23), slots en uso, versión del plan, intentos de `verificar` con sus devoluciones y artefactos producidos.
- **Organigrama:** GOD arriba y los 4 departamentos con su jefe y sus especialistas. Cada nodo dice si está `dormido`, `en cola` (cuando la API manda `slots.cola`), `trabajando (slot N)` o `terminó`. El nodo que acaba de emitir un evento se destaca unos segundos. Los que no trabajan en la misión quedan atenuados.
- **Delegación:** una flecha GOD → jefe → especialista cuando uno empieza a trabajar justo después de un evento del de arriba. Es una inferencia del orden de los eventos; la lista "Flujo de delegación" la repite en texto. Las devoluciones de `verificar` se ven como una flecha punteada hacia el departamento.
- **Artefactos:** cada archivo que produce un agente aparece como ficha en su nodo, o en la cabecera del departamento cuando el evento no dice qué identidad lo hizo. Un clic lo abre en `/resultados/<id>/<ruta>` con el permiso **Open links**.
- **Línea de tiempo:** los hitos (plan, `verificar`, precio aprobado, conocimiento guardado y misión completa) tienen su propio estilo; el resto de los eventos queda en bloques plegables.

## Reproducir una misión terminada

1. En el paso 1, pulsa **Ver la última misión de ejemplo**, o escribe un id (`trb_…`) y pulsa **Abrir**. En la web también sirve `https://reset.stupdsscz.com/app/?trabajo=<id>`.
2. Si la misión ya terminó, su historia se reproduce desde el evento 1. Usa **1×**, **4×** o **Saltar al final**. Al terminar aparece **Ver resultados**.
3. Si la misión sigue en curso, el panel la sigue en vivo: consulta los eventos nuevos cada 2 s con `desde=<seq>`.

## Probar una campaña

1. Ingresa **Perfumes Aurora**, sector **Perfumería**, país **Bolivia**, mercado **Santa Cruz**, moneda **BOB** y producto **Perfume de 50 ml**.
2. Ingresa **60** como costo unitario, **25** como otros costos unitarios, **1000** como presupuesto de marketing y **40** como margen objetivo. Selecciona una foto de la galería y pulsa **Preparar mi campaña**.
3. Comprueba que aparecen eventos en la línea de tiempo dentro de Deska. Cuando termine, el paquete público de la campaña se abre **dentro del panel**. Todo lo que viene de `reset.stupdsscz.com` (resultados, landing, ejemplo, documentos) se embebe ahí (`embeds` en `panel.json`, ayudante `abrir-en-panel.js`). **Abrir en el navegador** lo lleva afuera y **Cerrar** lo quita. Otros dominios, como WhatsApp, siempre se abren en el navegador. Comprueba que se puedan consultar los entregables de la campaña desde esa página.
4. Para la entrega del sprint, guarda dos capturas: una misión en vivo con el organigrama y la línea de tiempo, y la reproducción de la misión de ejemplo con el botón **Ver resultados** visible.

El panel se conecta por HTTPS a `reset.stupdsscz.com`. El servicio público debe estar operativo y responder con `Access-Control-Allow-Origin: *` a las consultas del panel desde el sandbox. [Referencia del sandbox de Deska](https://deska.dev/docs/panel-sandbox).
