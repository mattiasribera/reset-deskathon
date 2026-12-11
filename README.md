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

To run agents on a local or self-hosted model, set `OLLAMA_HOST` to an
OpenAI-compatible origin; opencode, crush and qwen agents use it by default.

## Tests

```bash
npm run test:web
```

## Credits

Based on [Munder Difflin](https://github.com/chaitanyagiri/munder-difflin) by
Chaitanya Giri, released under the MIT License (see `LICENSE`).
