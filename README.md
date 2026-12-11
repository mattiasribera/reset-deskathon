# Reset Deskathon

An organization of AI agents for any business: departments (market intelligence,
finance, marketing, creative production, technology, operations, sales, audit)
staffed by agents that research, decide and execute, coordinated by a CEO agent.
Built for Deskathon 2026, theme "Agents for everyone".

## Run the web version

With Docker:

```bash
export WEB_TOKEN="$(openssl rand -hex 32)"
docker compose -f docker-compose.web.yml up -d --build
```

Without Docker (Node.js 22):

```bash
npm ci
npm rebuild better-sqlite3 node-pty esbuild
export WEB_TOKEN="$(openssl rand -hex 32)"
npm run dev:web
```

Open `http://<host>:8888/` and enter the `WEB_TOKEN` (or append `?token=<WEB_TOKEN>`).
`WEB_PORT` and `WEB_HOST` change the address; state lives in `HARNESS_HOME`.
Details: `docs/WEB-TAILNET.md`.

### Self-hosted model for every agent

Point the server at one OpenAI-compatible endpoint and new agents and the CEO
run OpenCode on it by default:

```bash
LOCAL_LLM_BASE_URL=http://10.77.72.233:3000/api   # Open WebUI (…/api) or vLLM/Ollama (…/v1)
LOCAL_LLM_MODEL=qwen4-35b
LOCAL_LLM_API_KEY_FILE=/path/to/llm-key           # or LOCAL_LLM_API_KEY=…
```

- Agents start as `opencode --model local/<LOCAL_LLM_MODEL>`. A model or engine
  picked on purpose (in Add agent or Settings) is kept.
- The key is read from the file at each spawn and passed only in that agent's
  env; it is never written to `config.json` or sent to the browser. Use a
  service key, not a personal one: any agent can read its own env.
- Agents use their own OpenCode config home (`$HARNESS_HOME/.opencode-config`),
  so the host user's `~/.config/opencode` agents and plugins do not apply.

`OLLAMA_HOST` (a bare Ollama origin) still fills the base URL for opencode,
crush and qwen without changing the default engine.

### Agent process slots (web server)

The web server never runs more than `MAX_CONCURRENT_AGENT_PROCESSES` agent terminals at once, counting god, department heads and specialists. Every agent terminal takes a slot: opening one from the UI, `hive.spawn`, god's `spawn-requests/*.json` and relaunches. Without a free slot the identity waits in a queue: god first, then heads, then specialists, and every 2 minutes of waiting raises it one level. While god sleeps with unread mail, the last free slot is kept for god.

| Variable | Default | Meaning |
|---|---|---|
| `MAX_CONCURRENT_AGENT_PROCESSES` | `8` | Live agent terminals at most. The server refuses to start unless it is an integer from 1 to 16. |
| `RESET_IDLE_SEGUNDOS` | `45` | An agent that signaled done (or has an empty inbox) and printed nothing for this long is put to sleep: its terminal and process group are killed, its identity and memory stay. |
| `RESET_TIMEOUT_ACTIVACION_MIN` | `15` | Hard cap for one activation. The agent is stopped and god gets "[agente detenido: tiempo] <id>". |
| `RESET_AGENTES_CWD` | unset | Working folder (absolute) for the contract identities (`IDENTIDADES` in `reset/contratos/esquemas.mjs`), whoever starts them (UI, `hive.spawn`, relaunch). Set it to the repo root: their instructions and `node reset/herramientas/…` are relative to it. Other agents keep their own folder. |

God is never put to sleep: idle time and the activation cap do not apply to it, and it frees its slot only when its terminal exits. A sleeping identity is relaunched when new mail reaches its inbox. A live agent that sits idle on unread mail gets the same inbox nudge the desktop app types. Each slot change is pushed as `reset:slots` over the WebSocket, and when the agent works on a mission it is also written to that mission's `eventos.jsonl` with `identidad`, `rol` and `slot`. OpenCode agents may use the hive folder and the missions root (`RESET_MISIONES`) without a permission prompt; nothing else outside their working folder.

Each OpenCode agent uses about 1 GB of RAM, so size the maximum to the machine.

### Public job gate (web server)

The web server also serves the consumer side of Reset Enterprise, without `WEB_TOKEN` (contract §2):

| Route | What it is |
|---|---|
| `POST /api/trabajos` | Request a campaign. Returns `201 {id, empresa_id}` and mails GOD. With `LOCAL_LLM_BASE_URL` set, it first asks the model (`GET <base>/models`, 4 s): if the model does not answer or is not listed, `503 MODELO_NO_DISPONIBLE` and no mission is created. |
| `GET /api/trabajos/{id}` and `/eventos` | Job state and progress (SSE or `?desde=N&formato=json`). |
| `GET /resultados/{id}/` | The finished package, including the landing page. |
| `GET /app/` | The consumer web (`reset/web/`). |

Everything else (`/`, `/cth/v1`, `pty.*`) still needs the token.

| Variable | Default | Meaning |
|---|---|---|
| `RESET_MISIONES` | `$HARNESS_HOME/misiones` | Where missions are created. |
| `RESET_TIEMPO_MAX_MIN` | `30` | Minutes a mission may run before the gate closes it with `TIEMPO_AGOTADO`. A whole number from 5 to 180; anything else stops the server at start. |
| `RESET_AGENTES_MOTOR` | unset | Engine of the contract identities, without editing `reset/agentes/organizacion.json`: `pi` or `opencode` for all of them, or a mix such as `pi,god=opencode`. With `LOCAL_LLM_BASE_URL` set, a Pi agent runs clean: its own `PI_CODING_AGENT_DIR` (under `$HARNESS_HOME/.pi-local/<id>`) holding only the local model, and `-ns -ne --no-mcp -np`, so nothing from the host's `~/.pi` reaches it. The key stays in the agent's env. A bad value stops the server at start. |
| `RESET_AGENTES_SOLO_LECTURA` | unset | `:`-separated absolute folders the contract identities can read but never write, at least the repo they run in. They then run under bubblewrap (`/usr/bin/bwrap`, or `RESET_BWRAP`) with those folders mounted read-only, so no tool (edit, bash, `sed -i`) can change them. The mission folder stays writable. Inside the hive, only GOD can write everywhere; every other identity can write only its own `agents/<id>/` folder (inbox, outbox, memory), so it cannot write another agent's mailbox or `spawn-requests/` (Pi has no per-folder permissions of its own). A bad value stops the server at start, and a missing bwrap refuses the agent instead of running it unprotected. Linux only. |
| `RESET_MISIONES_ACTIVAS` | `2` | Missions that may run at once (1 to 4); one more gets `429 DEMASIADOS_TRABAJOS`. Anything else stops the server at start. The contract identities are shared by every mission, so the demo uses 1. |
| `RESET_HOST_PUBLICO` | unset | Public hostname, e.g. `reset.stupdsscz.com`. Requests for it get only the routes above: `/` redirects to `/app/` and anything else is 404, so the admin console never answers there. |

### Load the organization into the hive

`reset/agentes/organizacion.json` lists the 9 identities (GOD, 4 jefes, 4 especialistas). Load them into a running web server, without starting any agent:

```bash
node tools/cargar-organizacion.mjs --url ws://127.0.0.1:8890/cth/v1 --token-file ~/.reset-deska/web-token --cwd <repo root>
```

It creates the 4 departments, registers each identity (jefes as directors), sets its role and pins `Mis instrucciones: reset/agentes/<id>.md…` at the top of its `memory.md`. `--cwd` is the agents' working folder: the repo root, because the instructions and `node reset/herramientas/…` are relative to it. Running it again changes nothing. `--reemplazar` also archives agents that are not in the roster and deletes departments it does not use. The agents start when they get mail.

## Deska community panel

`deska-panel/` is a Deska community panel: it shows the organization —
Dirección and the hive departments, the 23 contract identities (GOD, jefes and
especialistas, per `reset/contratos/esquemas.mjs`), open tasks and the
inter-agent message feed — and exposes six actions that any other Deska agent
can call through the panel MCP (`mcp__reset_deskathon_org__*`):

- `get_org_status` (read) — departments, agents, tasks and recent messages.
- `register_agent` (write) — track a new agent in a department.
- `add_task` / `update_task` (write) — create tasks and move them
  open → done / blocked.
- `post_message` / `list_messages` — the organization feed.

### Install

Requires Deska 2.9.0+ (SDK 8 for the agent actions).

1. Open Deska → Marketplace → **Yours** → **My panels** → **Create a panel**.
2. Choose **Load a folder** and select `deska-panel/` from this repository.
   Deska validates `panel.json` and loads the panel.
3. Open it from your panels list. Other Deska agents can then call its actions
   through the panel MCP.

The panel is self-contained: its state lives in Deska panel storage
(`deska.storage`), so it works even when the web server is not running.

## Tests

```bash
npm run test:web
```

The panel manifest is validated separately (no dependencies needed):

```bash
node --test test/deska-panel.test.cjs
```

## Credits

Based on [Munder Difflin](https://github.com/chaitanyagiri/munder-difflin) by
Chaitanya Giri, released under the MIT License (see `LICENSE`).
