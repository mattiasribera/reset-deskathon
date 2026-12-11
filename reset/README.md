# reset/: la capa de Reset Enterprise sobre Munder Difflin

| Carpeta | Qué hay |
|---|---|
| `contratos/` | `esquemas.mjs`: el contrato del MVP en código (pedido, plan, investigación, finanzas, brief, guion, revisión, resultado y evento) y el registro de agentes y herramientas |
| `herramientas/` | Programas que ejecutan los agentes: `finanzas.mjs`, `validar.mjs`, `evento.mjs`, `plan.mjs` (planes versionados de GOD) y `conocimiento.mjs` (vault Obsidian por empresa y exportación ZIP). En camino: `video.mjs`, `landing.mjs` y `verificar.mjs` |
| `agentes/` | Identidades de los 6 agentes de la misión (en camino) |
| `plantillas/` | Plantillas de landing y de video (en camino) |
| `web/` | Web del consumidor, reutilizada por el panel de Deska (en camino) |
| `recursos-demo/` | Fotos con permiso de uso para la demo (en camino) |

## Probar
```bash
node --test "reset/**/*.test.mjs"
```

## Usar a mano
```bash
mkdir -p /tmp/trb_demo && cp pedido.json /tmp/trb_demo/   # un pedido válido (ver el contrato)
node reset/herramientas/finanzas.mjs /tmp/trb_demo         # → finanzas.json
node reset/herramientas/validar.mjs  /tmp/trb_demo finanzas.json
node reset/herramientas/evento.mjs   /tmp/trb_demo mercado trabajando "Consultando precios"
```
Con `RESET_MISIONES` definido, las herramientas se niegan a trabajar fuera de esa carpeta.

Memoria corporativa (`RESET_EMPRESAS` o `$HARNESS_HOME/empresas`):
```bash
node reset/herramientas/conocimiento.mjs init     emp_demo000001 --desde /tmp/trb_demo
node reset/herramientas/conocimiento.mjs crear    emp_demo000001 --agente investigador-mercado --tipo investigacion --titulo "Competencia" --texto "…" --mision /tmp/trb_demo --fuentes https://…
node reset/herramientas/conocimiento.mjs contexto emp_demo000001 --agente especialista-precios --mision /tmp/trb_demo
node reset/herramientas/conocimiento.mjs exportar emp_demo000001 /tmp/trb_demo        # → conocimiento.zip
node reset/herramientas/plan.mjs /tmp/trb_demo registrar propuesta.json               # → planes/plan-v1.json
```
