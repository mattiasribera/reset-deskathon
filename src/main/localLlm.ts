import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Self-hosted model for every agent (web mode).
 *
 * The server reads one OpenAI-compatible endpoint from its environment:
 *
 *   LOCAL_LLM_BASE_URL       e.g. http://10.77.72.233:3000/api (Open WebUI) or http://host:8000/v1
 *   LOCAL_LLM_MODEL          model id served there (default "local")
 *   LOCAL_LLM_API_KEY_FILE   file holding the key (preferred), or
 *   LOCAL_LLM_API_KEY        the key itself
 *
 * OpenCode agents are pointed at it through OPENCODE_CONFIG_CONTENT. The key is
 * never written into that string: the config references `{env:LOCAL_LLM_API_KEY}`
 * and only the agent's own process env carries the value. The key also never
 * enters HarnessConfig, which the renderer can read.
 */

export interface LocalLlm {
  baseUrl: string;
  model: string;
  apiKey?: string;
}

type Env = Record<string, string | undefined>;

export function localLlmFromEnv(env: Env, readFile: (path: string) => string): LocalLlm | null {
  const baseUrl = (env.LOCAL_LLM_BASE_URL ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl) return null;
  const model = (env.LOCAL_LLM_MODEL ?? '').trim() || 'local';
  let apiKey: string | undefined;
  const keyFile = (env.LOCAL_LLM_API_KEY_FILE ?? '').trim();
  if (keyFile) {
    try { apiKey = readFile(keyFile).trim() || undefined; } catch { apiKey = undefined; }
  }
  if (!apiKey) apiKey = (env.LOCAL_LLM_API_KEY ?? '').trim() || undefined;
  return apiKey ? { baseUrl, model, apiKey } : { baseUrl, model };
}

/** True when the OpenAI-compatible endpoint answers GET /models within
 *  timeoutMs and lists the model. Any error, bad status, or missing model is
 *  false: the job gate then refuses new missions instead of letting them run
 *  into the time limit. */
export async function modeloLocalResponde(
  llm: LocalLlm,
  fetchFn: (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; json: () => Promise<unknown> }> = fetch as never,
  timeoutMs = 4000
): Promise<boolean> {
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = llm.apiKey ? { Authorization: `Bearer ${llm.apiKey}` } : {};
    const r = await fetchFn(`${llm.baseUrl}/models`, { headers, signal: control.signal });
    if (!r.ok) return false;
    const cuerpo = (await r.json()) as { data?: { id?: unknown }[] };
    return Array.isArray(cuerpo?.data) && cuerpo.data.some((m) => m?.id === llm.model);
  } catch {
    return false;
  } finally {
    clearTimeout(reloj);
  }
}

const MODEL_FLAG = /(?:^|\s)(?:--model|-m)(?:\s+|=)(\S+)/;

function isOpencode(command: string): boolean {
  const bin = command.trim().split(/\s+/)[0] ?? '';
  return bin === 'opencode' || bin.endsWith('/opencode');
}

/** `opencode` without a model runs the local one; an explicit model is kept. */
export function withLocalModel(command: string, model: string): string {
  if (!isOpencode(command) || MODEL_FLAG.test(command)) return command;
  return `${command.trim()} --model local/${model}`;
}

/** Splits `opencode --model local/<m>` (withLocalModel's command line) for a PTY,
 *  which resolves `command` as ONE executable name (a '/' would make it a path):
 *  the model flag goes into args, ahead of the caller's args (--prompt), and is
 *  dropped when the caller already passes its own --model / -m. */
export function spawnWithLocalModel(localCommand: string, args: string[] | undefined): { command: string; args: string[] } {
  const [command, ...extra] = localCommand.trim().split(/\s+/);
  const rest = args ?? [];
  const hasModel = rest.some((a) => a === '--model' || a === '-m' || a.startsWith('--model=') || a.startsWith('-m='));
  if (!hasModel) return { command, args: [...extra, ...rest] };
  // The UI's model wins: drop only our model flag, keep every other flag
  // (Pi's clean flags must survive a model picked in the UI).
  const kept: string[] = [];
  for (let i = 0; i < extra.length; i++) {
    const a = extra[i];
    if (a === '--model' || a === '-m') { i++; continue; }
    if (a.startsWith('--model=') || a.startsWith('-m=')) continue;
    kept.push(a);
  }
  return { command, args: [...kept, ...rest] };
}

/** Env for one OpenCode agent: provider config, the key, and a config home that
 *  keeps the host user's own ~/.config/opencode (agents, plugins) out of it. */
export function opencodeLocalEnv(
  llm: LocalLlm,
  opts: { command: string; autoMode: boolean; configHome: string; /** Folders outside its cwd the agent may use; `dir/*` = top level only. */ externalDirs?: string[] }
): Record<string, string> {
  const models: Record<string, { name: string }> = { [llm.model]: { name: llm.model } };
  const picked = MODEL_FLAG.exec(opts.command)?.[1];
  if (picked?.startsWith('local/')) {
    const id = picked.slice('local/'.length);
    if (id) models[id] = { name: id };
  }
  const options: Record<string, string> = { baseURL: llm.baseUrl };
  if (llm.apiKey) options.apiKey = '{env:LOCAL_LLM_API_KEY}';
  const config: Record<string, unknown> = {
    autoupdate: false,
    provider: {
      local: { npm: '@ai-sdk/openai-compatible', name: 'Local (self-hosted)', options, models }
    }
  };
  const permission: Record<string, unknown> = opts.autoMode ? { edit: 'allow', bash: 'allow', webfetch: 'allow' } : {};
  // Folders outside the agent's cwd it must use without a prompt (its hive
  // mailbox, the missions root). Only these, never the whole disk.
  // A folder opens with everything under it; one ending in /* opens only its top
  // level. A root or relative folder is skipped: it would open the whole disk, or
  // a path relative to wherever OpenCode runs.
  const patterns: string[] = [];
  for (const raw of opts.externalDirs ?? []) {
    const topOnly = raw.endsWith('/*');
    const dir = (topOnly ? raw.slice(0, -2) : raw).replace(/\/+$/, '');
    if (!dir.startsWith('/') || dir.length < 2) continue;
    patterns.push(topOnly ? `${dir}/*` : `${dir}/**`);
  }
  if (patterns.length) permission.external_directory = Object.fromEntries(patterns.map((p) => [p, 'allow']));
  if (Object.keys(permission).length) config.permission = permission;
  const env: Record<string, string> = {
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
    XDG_CONFIG_HOME: opts.configHome,
    // D21: nothing from the host user's own setup reaches an agent. Without these,
    // OpenCode reads ~/.claude (global CLAUDE.md and every skill there) and
    // ~/.agents skills: 58.5K prompt tokens for GOD before its first mail, 20.6K
    // with them off. The agent keeps its identity and the repo's AGENTS.md.
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_EXTERNAL_SKILLS: '1',
    OPENCODE_DISABLE_DEFAULT_PLUGINS: '1'
  };
  if (llm.apiKey) env.LOCAL_LLM_API_KEY = llm.apiKey;
  return env;
}

export function isPiCommand(command: string): boolean {
  const bin = command.trim().split(/\s+/)[0] ?? '';
  return bin === 'pi' || bin.endsWith('/pi');
}

/** Clean Pi: a hive agent on Pi gets nothing from the host user's setup.
 *  -ns -ne --no-mcp -np turn off skill, extension, MCP and prompt-template
 *  discovery; PI_CODING_AGENT_DIR points at a folder of its own holding only a
 *  models.json for the local model. The key stays in the agent's env: models.json
 *  reads it with `!printenv`, so it is never written to disk. */
export function piLocalSetup(command: string, llm: LocalLlm, configDir: string, extensions: string[] = []): { command: string; env: Record<string, string>; modelsJson: string } {
  const CLEAN = ['-ns', '-ne', '--no-mcp', '-np'];
  const [bin, ...rest] = command.trim().split(/\s+/);
  // -ne turns off extension discovery only: an explicit -e still loads. That is
  // how an agent with internet access (webAccess) gets pi-web-access and no other.
  const flags = [...CLEAN, ...extensions.flatMap((e) => ['-e', e]), ...rest.filter((a) => !CLEAN.includes(a))];
  if (!MODEL_FLAG.test(command)) flags.push('--model', `local/${llm.model}`);
  const models = {
    providers: {
      local: {
        baseUrl: llm.baseUrl,
        api: 'openai-completions',
        apiKey: llm.apiKey ? '!printenv LOCAL_LLM_API_KEY' : 'none',
        models: [{
          id: llm.model,
          name: llm.model,
          reasoning: true,
          input: ['text', 'image'], // Qwen4 reads images: the video frames and the landing (D11)
          contextWindow: 131072,
          maxTokens: 32768,
          // Qwen4 accepts only off|low|high|xhigh; Pi's default level is "medium".
          thinkingLevelMap: { off: 'off', minimal: 'low', low: 'low', medium: 'high', high: 'high', xhigh: 'xhigh', max: 'xhigh' }
        }]
      }
    }
  };
  const env: Record<string, string> = { PI_CODING_AGENT_DIR: configDir, PI_OFFLINE: '1', PI_TELEMETRY: '0', PI_SKIP_VERSION_CHECK: '1' };
  if (llm.apiKey) env.LOCAL_LLM_API_KEY = llm.apiKey;
  return { command: [bin, ...flags].join(' '), env, modelsJson: JSON.stringify(models, null, 2) };
}

/** Entry file of the pi-web-access extension (web_search, fetch_content), or
 *  null when the package is not installed. Its config and cache follow
 *  PI_CODING_AGENT_DIR, so each agent reads its own empty folder, never the
 *  user's ~/.pi: no API keys, no browser cookies; search goes through Exa's
 *  keyless service. */
export function piWebAccessExtension(resolve: (id: string) => string = require.resolve): string | null {
  try {
    const entry = join(dirname(resolve('pi-web-access/package.json')), 'dist', 'index.js');
    return existsSync(entry) ? entry : null;
  } catch {
    return null;
  }
}

/** web-search.json written into an agent's own config dir on every start when
 *  it has internet access: search only through Exa's keyless service, pages
 *  read with a direct HTTP fetch, no browser cookies. The agent's terminal
 *  inherits the server environment, so without this pin the extension would use
 *  any provider key it found there (OPENAI_API_KEY, BRAVE_API_KEY…). Rewritten
 *  on each start, so an agent that edits it only changes its current session. */
export const PI_WEB_SEARCH_CONFIG = {
  provider: 'exa',
  webSearch: { enabled: true, allowedProviders: ['exa'] },
  fetchRouting: { providers: ['http'], allowRemoteHostedProviders: false },
  allowBrowserCookies: false
};

export function isOpencodeCommand(command: string): boolean {
  return isOpencode(command);
}
