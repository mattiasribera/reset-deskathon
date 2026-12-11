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

## Tests

```bash
npm run test:web
```

## Credits

Based on [Munder Difflin](https://github.com/chaitanyagiri/munder-difflin) by
Chaitanya Giri, released under the MIT License (see `LICENSE`).
