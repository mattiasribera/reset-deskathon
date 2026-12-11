# Guía técnica de Reset Enterprise

La guía de instalación y la demo están en el [README](README.md).

## Modelo local para todos los agentes

`LOCAL_LLM_BASE_URL` acepta endpoints compatibles con OpenAI, como `/api` en Open WebUI o `/v1` en vLLM y Ollama. Usa en `LOCAL_LLM_MODEL` el identificador que devuelve el proveedor. Con la URL configurada, el servidor consulta `GET <base>/models` antes de crear una misión y responde `503 MODELO_NO_DISPONIBLE` si el modelo no está accesible.

- **OpenCode.** El servidor prepara una configuración propia en `$HARNESS_HOME/.opencode-config` y usa el modelo `local/<LOCAL_LLM_MODEL>` para los agentes configurados con el proveedor local.
- **Pi limpio.** Define `RESET_AGENTES_MOTOR=pi` y el endpoint del modelo local. Cada identidad usa su propio `PI_CODING_AGENT_DIR` en `$HARNESS_HOME/.pi-local/<id>` y arranca con `-ns -ne --no-mcp -np`, sin cargar los recursos de la configuración global de Pi.
- **Credenciales.** `LOCAL_LLM_API_KEY_FILE` apunta al archivo privado de la clave. El servidor la lee al iniciar el proceso y la pasa por el entorno del agente.

## Procesos y estado

El cargador de [la organización](reset/agentes/organizacion.json) registra a GOD, los cuatro jefes y los cuatro especialistas. Cada jefe queda como director de su departamento. El gestor de procesos inicia a los agentes cuando reciben trabajo. La cola da prioridad a GOD, luego a jefes y especialistas, y aumenta la prioridad de quien espera cada dos minutos. GOD conserva su lugar mientras su terminal sigue activa.

| Variable | Valor por defecto | Uso |
| --- | --- | --- |
| `HARNESS_HOME` | Configuración del servidor | Carpeta persistente del entorno local. Defínela al arrancar para habilitar el hive. |
| `RESET_AGENTES_CWD` | Carpeta de trabajo del agente | Ruta absoluta a la raíz del repo para que las identidades encuentren sus instrucciones y herramientas. |
| `RESET_MISIONES` | `$HARNESS_HOME/misiones` | Carpeta de las misiones. |
| `RESET_EMPRESAS` | `$HARNESS_HOME/empresas` | Carpeta de las empresas y sus bóvedas de Obsidian. |
| `RESET_SUBIDAS` | `subidas/` junto a la carpeta de misiones | Imágenes que sube la web en el paso 3. Se borran a las 24 horas, con un tope de 200 MB. |
| `RESET_MISIONES_ACTIVAS` | `2` | De 1 a 4 misiones concurrentes. Con una sola organización compartida, la demo usa 1. |
| `RESET_IDLE_SEGUNDOS` | `45` | Tiempo de inactividad tras terminar un turno o vaciar la bandeja antes de liberar el proceso. |
| `RESET_TIMEOUT_ACTIVACION_MIN` | `15` | Tiempo máximo de una activación de un jefe o especialista. |
| `RESET_AGENTES_SOLO_LECTURA` | Sin definir | En Linux, lista de rutas absolutas separadas por `:` que bubblewrap monta en solo lectura para las identidades del contrato. La carpeta de misión sigue siendo escribible. |

## Memoria de cada agente por empresa

Cada identidad del contrato tiene una memoria por empresa (BE-009, D32), para que los datos de un cliente nunca lleguen a otro.
- **Al activarse para una misión**, el Process Manager guarda `memory.md` en `agents/<id>/memorias/<empresa_id>.md` (la empresa anterior) y le pone la memoria de la empresa de esa misión. Arriba quedan la línea `Mis instrucciones:` y las lecciones sin datos de clientes de `agents/<id>/lecciones.md`.
- **Al dormir**, `memory.md` se guarda en la memoria de su empresa.
- Una memoria de antes de este cambio va a `memorias/_sin-empresa.md` y no se le muestra a ninguna empresa. Un correo sin misión no toca la memoria.
- GOD nunca duerme: su memoria cambia de empresa cuando la puerta le entrega una misión nueva, antes del correo. Si el cambio falla, la misión no se crea.
- Si la misión no tiene una empresa legible, o el cambio falla, el agente arranca con la memoria vacía (falla cerrado). Antes de eso, la memoria anterior se guarda en su empresa o en `_sin-empresa.md`.
- Con más de una misión activa (`RESET_MISIONES_ACTIVAS` > 1) dos empresas podrían compartir una identidad a la vez; eso necesita una carpeta por empresa (después de la hackathon).

## Rutas públicas y administración

| Ruta | Función |
| --- | --- |
| `GET /app/` | Formulario y seguimiento de la campaña. |
| `POST /api/recursos` | Sube una imagen jpg, png o webp de hasta 3 MB en el campo `archivo` de un formulario. Responde `201` con `id` (`rec_…`), `url`, `nombre`, `tipo` y `bytes`. Ese `id` se usa en `recursos` del pedido. Máximo 20 por hora por IP. |
| `POST /api/trabajos` | Crea el pedido, envía correo a GOD y responde con `id` y `empresa_id`. |
| `GET /api/trabajos/{id}` | Estado, entregables disponibles y resultado. |
| `GET /api/trabajos/{id}/eventos` | Avance por SSE o consulta JSON con `?desde=N&formato=json`. |
| `GET /resultados/{id}/` | Página de resultados y archivos publicados. |

`RESET_HOST_PUBLICO` limita el host público a las rutas de consumo. La consola administrativa y el WebSocket `/cth/v1`, incluidas las operaciones `pty.*`, requieren `WEB_TOKEN` y quedan en acceso privado por Tailscale o detrás de Cloudflare Access. La receta de Docker del proyecto base se documenta para la oficina web. Para una misión local completa usa los pasos del README, que incluyen el repo de Reset, el CLI del agente y FFmpeg. [Oficina web en Tailscale](docs/WEB-TAILNET.md)

## Misión en vivo en la consola

En la consola (`deska.stupdsscz.com`), el botón **Misión en vivo** muestra la organización trabajando en una misión de Reset.

- **Organigrama:** las 23 identidades de `reset/agentes/organizacion.json`, de GOD a los especialistas de cada departamento. Cada una aparece como trabajando (con su lugar), esperando lugar, terminó su parte o no participa.
- **Correo entre agentes:** cada línea une a quien escribe con quien recibe. La más gruesa es por donde pasó más correo. La devolución de `verificar` se ve como una línea punteada hacia el departamento.
- **Archivos:** cada archivo se muestra en el agente que lo produjo y se abre desde ahí. También se ve lo que cada agente guardó en la memoria de la empresa.
- **Decisiones:** pedido entendido, versiones del plan, despachos, precio aprobado, revisiones, devoluciones y cierre.
- **Lugares y cola:** se actualizan en vivo mientras la misión corre.
- **Reproducir desde el inicio:** repasa una misión terminada a 4×, 16× o 64×.

Tocar un agente abre su detalle en el panel derecho. Los datos llegan por el WebSocket con `reset.organization`, `reset.slots`, `reset.missions`, `reset.missionEvents` y `reset.missionMail`. Son de solo lectura. Del correo salen el remitente, el destinatario, el tipo y el asunto, con los secretos tapados; nunca el cuerpo.

## Pruebas

```bash
node --test "reset/**/*.test.mjs"
npm run test:web
```

Las pruebas de Reset usan Node.js 22 o posterior. Las que generan video requieren `ffmpeg` y `ffprobe`. Las del servidor web requieren las dependencias de npm y los módulos nativos recompilados para Node.js como indica la instalación.

## Fuentes de las mediciones

Los informes internos del equipo registran los tiempos, el uso de contexto y los resultados del caso Perfumes Aurora.

- **Informe de misión `trb_6febydvna2`**, Mattias, 11 de diciembre de 2026. Bóveda del equipo, `wiki/investigacion/2026-12-11-mision-trb_6febydvna2.md`. [Paquete OpenCode](https://reset.stupdsscz.com/resultados/trb_6febydvna2/)
- **Contexto de los agentes: OpenCode contra Pi limpio**, Mattias, 11 de diciembre de 2026. La sección «Resultado de la misión de comparación» contiene las duraciones y los hitos del README. Bóveda del equipo, `wiki/investigacion/2026-12-11-contexto-agentes-pi-vs-opencode.md`. [Paquete Pi](https://reset.stupdsscz.com/resultados/trb_fgyc30zqyb/)
