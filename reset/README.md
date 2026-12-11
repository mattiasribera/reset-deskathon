# reset/: la capa de Reset Enterprise sobre Munder Difflin

| Carpeta | Qué hay |
|---|---|
| `contratos/` | `esquemas.mjs`: el contrato del MVP en código (pedido, plan, investigación, finanzas, brief, guion, revisión, resultado y evento) y el registro de agentes y herramientas |
| `herramientas/` | Programas que ejecutan los agentes sobre la carpeta de misión: `finanzas.mjs`, `validar.mjs`, `evento.mjs` (y, en camino, `video.mjs`, `landing.mjs` y `verificar.mjs`) |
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
