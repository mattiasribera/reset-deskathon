# Reset Enterprise

Reset Enterprise prepara una campaña comercial para tu negocio con un equipo de agentes de IA.
Indícale qué vendes, cuánto te cuesta y qué margen quieres alcanzar.
Recibe en un enlace la investigación de mercado, un precio calculado, un anuncio en video y una página de venta.

Proyecto del equipo Reset para Deskathon 2026, «Agentes para todos».

## Prueba la demo

1. Entra en la demo pública y completa los datos del negocio, los costos, el presupuesto y el margen objetivo. [Abrir Reset Enterprise](https://reset.stupdsscz.com/app/)
2. Elige imágenes de la galería de demostración y pulsa **Preparar mi campaña**. La pantalla muestra el avance de los departamentos.
3. Abre el enlace de resultados cuando termine la misión. También puedes consultar dos campañas ya generadas. [Perfumes Aurora con OpenCode](https://reset.stupdsscz.com/resultados/trb_6febydvna2/) · [Perfumes Aurora con Pi limpio](https://reset.stupdsscz.com/resultados/trb_fgyc30zqyb/)

### Entregables de una campaña completa

- **Investigación de competencia** con precios públicos cuando están disponibles, enlaces a las fuentes y fechas de consulta.
- **Propuesta de precio** con el mínimo para alcanzar el margen objetivo, la contribución por venta y el costo máximo de publicidad por venta. Si el objetivo resulta inviable, recibes el cálculo y la explicación.
- **Anuncio vertical en MP4** de 10 a 15 segundos y **landing page** con la misma oferta y la misma identidad: la foto en una vitrina con forma de arco, el precio en una etiqueta colgante con el color de la marca y una tipografía incluida en el proyecto. La página incluye un botón de WhatsApp si indicaste un número y nunca muestra imágenes de relleno.
- **«Tu plan de acción» (`informe.md`)**, un informe que el dueño del negocio entiende sin saber de finanzas: qué precio usar, por qué y qué hacer mañana.
- **Informe de revisión** y **`conocimiento.zip`**, un archivo descargable con la memoria y los entregables de la misión. Descomprímelo y abre la carpeta como bóveda en Obsidian para consultar el historial.

## Cómo funciona

```mermaid
flowchart TD
    P["Pedido"] --> G["GOD · Dirección"]
    G --> M["Jefe de Inteligencia de Mercado"]
    G --> F["Jefe de Finanzas"]
    G --> C["Jefe de Producción Creativa"]
    G --> T["Jefe de Tecnología"]
    M & F & C & T --> E["Especialistas de cada departamento"]
    E --> V["GOD · Verificación y publicación"]
    V --> R["Campaña y memoria en Obsidian"]
```

GOD registra el plan y delega por correo interno a los jefes. Cada jefe coordina a sus especialistas y devuelve a GOD el resultado de su departamento. Mercado reúne fuentes, Finanzas calcula el precio, puede elegir una estrategia de precio con argumentos y aprueba una oferta común, Producción Creativa genera el video con FFmpeg y Tecnología arma la página a partir de una plantilla.

El plan crece a medida que hay información: GOD agrega tareas cuando aparecen y cambia el plan solo con una razón que el dueño entiende, que queda registrada como una versión nueva. Antes de pasar a Producción Creativa y Tecnología, una **puerta comercial** revisa que la investigación, el precio y el brief se sostengan entre sí; si algo falla, vuelve al departamento responsable. GOD y los agentes de Mercado, Finanzas y Producción Creativa siguen en sus instrucciones el oficio de un profesional de su área, y el brief tiene reglas de texto para que la landing y el video no repitan el precio ni la oferta.

El contrato registra 23 identidades: GOD, cuatro jefes y 18 especialistas. Por defecto hay ocho lugares para procesos simultáneos en todo el servidor. Cada agente activo corre en su propio proceso de línea de comandos (OpenCode o Pi). Si se ocupan los ocho lugares, las activaciones pendientes esperan turno.

Antes de publicar, `verificar.mjs` comprueba los archivos, recalcula las finanzas, coteja el precio entre el brief, el guion y la landing, y revisa el formato del video. GOD puede devolver un entregable para que el departamento lo corrija. Cada empresa tiene una bóveda de Obsidian donde se guardan las decisiones, los planes y los resultados. [Verificador](reset/herramientas/verificar.mjs) · [Gestor de conocimiento](reset/herramientas/conocimiento.mjs)

## Resultados medidos

El 11 de diciembre de 2026 se ejecutó dos veces el mismo pedido de demostración para Perfumes Aurora, en Santa Cruz. Cada ejecución partió de una empresa sin memoria previa. Los datos de entrada eran de demostración y los agentes generaron y publicaron ambas campañas.

| Medición del informe comparativo | OpenCode | Pi limpio |
| --- | ---: | ---: |
| Duración total | **29,6 min** (29 min 34 s) | **13,7 min** |
| Hito de finanzas | 5,3 min | 2,8 min |
| Hito de investigación | 12,8 min | 5,7 min |
| Máximo de procesos simultáneos | 5 de 8 | 5 de 8 |
| Contexto máximo de GOD | 123.396 tokens | 38.067 tokens |
| Contexto máximo del investigador | 124.361 tokens | 25.023 tokens |
| Contexto máximo del resto de agentes | 59.000 a 94.000 tokens | 13.877 a 21.355 tokens |
| Tokens del primer turno por agente, aprox. | 57.000 | 3.800 |
| Intentos de revisión | 2 | 2 |
| Resultado según el informe | `listo`, 14/14 | `listo`, 14/14 |
| Correos perdidos | 0 | 0 |
| Cambios de los agentes en el repo | 0 | 0 |

Ambas misiones propusieron **Bs 149**, con un mínimo de **Bs 141,67** y una contribución de **Bs 64** por venta. Cada paquete incluyó la investigación de tres competidores nacionales con enlaces a sus fuentes, un video de **12 s**, una landing de WhatsApp, la revisión y el ZIP de conocimiento. Ambas misiones registraron sitios internacionales bloqueados. El recálculo de finanzas motivó una corrección en ambas ejecuciones. La revisión automática comprueba el formato y la coherencia de los archivos. La legibilidad del texto del video requiere revisión visual.

La copia de `revision.json` de Pi enumera 16 comprobaciones aprobadas en el segundo intento, aunque el informe comparativo y el resumen de cierre indican 14. [Revisión de OpenCode](https://reset.stupdsscz.com/resultados/trb_6febydvna2/revision.json) · [Revisión de Pi](https://reset.stupdsscz.com/resultados/trb_fgyc30zqyb/revision.json) · [Referencias de los informes](LEEME.md#fuentes-de-las-mediciones)

## Instalación local

1. En Linux, prepara Node.js 22, la cadena de compilación (Python 3, `make` y compilador C++), `ffmpeg` y `ffprobe`, y el CLI del motor que elijas. La tipografía del video y de la landing viene en el repo (licencia SIL OFL); `RESET_FUENTE` permite usar otro archivo `.ttf` en el video. Desde la raíz del repo, instala las dependencias del servidor web.

   ```bash
   npm ci --ignore-scripts
   npm rebuild better-sqlite3 node-pty esbuild
   ```

2. Configura un endpoint de modelos compatible con OpenAI y arranca el servidor. Ajusta el endpoint y el identificador de modelo a tu proveedor. Si requiere autenticación, define también `LOCAL_LLM_API_KEY_FILE` con la ruta absoluta al archivo de la clave.

   ```bash
   umask 077
   export HARNESS_HOME="$HOME/.reset-enterprise"
   mkdir -p "$HARNESS_HOME"
   export WEB_TOKEN="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
   printf '%s\n' "$WEB_TOKEN" > "$HARNESS_HOME/web-token"
   export WEB_HOST=127.0.0.1 WEB_PORT=8888
   export RESET_AGENTES_CWD="$PWD" RESET_AGENTES_MOTOR=opencode
   export LOCAL_LLM_BASE_URL="http://127.0.0.1:8000/v1"
   export LOCAL_LLM_MODEL="id-del-modelo"
   npm run dev:web
   ```

3. Con el servidor en marcha, abre otra terminal en la raíz del repo, carga las identidades y entra en la web local. [Abrir la app local](http://127.0.0.1:8888/app/)

   ```bash
   node tools/cargar-organizacion.mjs --url ws://127.0.0.1:8888/cth/v1 \
     --token-file "$HOME/.reset-enterprise/web-token" --cwd "$PWD"
   ```

| Variable | Uso |
| --- | --- |
| `RESET_AGENTES_MOTOR` | `opencode`, `pi` o una mezcla como `pi,god=opencode`. Sin valor se usa el motor del registro de agentes. |
| `RESET_TIEMPO_MAX_MIN` | Límite por misión en minutos enteros de 5 a 180. Por defecto, 30. |
| `MAX_CONCURRENT_AGENT_PROCESSES` | Límite global de procesos, de 1 a 16. Por defecto, 8. |
| `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL` | Endpoint compatible con OpenAI e identificador del modelo que sirve. |
| `LOCAL_LLM_API_KEY_FILE` | Ruta al archivo con la clave del modelo cuando el proveedor requiere autenticación. Mantén el archivo fuera del repo. |

Más sobre el arranque de Pi limpio, la API, el entorno y las pruebas. [Guía técnica](LEEME.md)

## Instalar en Deska

- **DES-001 · Panel de campañas (`reset-enterprise`).** Desde la raíz del repo, `node panel/empaquetar.mjs` genera `panel/web/` a partir de la web de la demo. Carga la carpeta `panel/`, que contiene `panel.json`, desde **Build a panel → Load a folder**. El panel envía el pedido a la demo pública, muestra el avance y abre el resultado. [Instrucciones y prueba](panel/README.md)
- **DES-002 · Panel de acciones (`reset-enterprise-acciones`).** `node panel-acciones/empaquetar.mjs` genera `dist/reset-enterprise-acciones/`. Carga esa carpeta por **Build a panel → Load a folder** y usa **Connect to a task**. El agente conectado descubre el panel con `panels_connected` e invoca `calcular_precio`, `punto_de_equilibrio` o `validar_campana` con `panel_action`. Las acciones se calculan en el panel y funcionan sin conexión. [Instrucciones](panel-acciones/README.md)

Los dos paneles están en el repo. La prueba completa dentro de Deska, con capturas, está pendiente.

## Qué funciona hoy y qué sigue

**Demostrado.** El formulario activa la jerarquía de cuatro departamentos. Los agentes procesaron dos pedidos de campaña de punta a punta, corrigieron un fallo detectado por el verificador y publicaron los entregables con la memoria de cada empresa.

**Siguiente paso.** Probar los dos paneles dentro de Deska y guardar las capturas. Correr una misión de control con la puerta comercial, la planificación progresiva y las plantillas nuevas de landing y video, y medirla contra las dos misiones de la tabla. Probar la cola de espera con las 23 identidades: en las dos misiones medidas se ocuparon hasta cinco lugares.

## Créditos

Basado en Munder Difflin, de Chaitanya Giri, publicado bajo licencia MIT. [Proyecto original](https://github.com/chaitanyagiri/munder-difflin) · [Licencia MIT](LICENSE)

Tilesets «Modern Interiors RPG Tileset [16×16]» de LimeZu, bajo la licencia Complete Version. [LimeZu](https://limezu.itch.io/) · [Licencia de los recursos](LICENSE-ASSETS)
