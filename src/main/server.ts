import './electronStub';

import { pathToFileURL } from 'node:url';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { app } from 'electron';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  WEB_DEFAULT_HOST,
  WEB_DEFAULT_PORT,
  WEB_ELECTRON_ONLY,
  WEB_V1_INVOKE,
  WEB_V1_PUSH,
  type CthError,
  type CthEvent,
  type CthResponse
} from '../shared/webBridge';
import { checkAuth, err, expectedToken, writeJsonError } from './webAuth';
import { createCore, saveMissions, startCore, type CoreServices, type PushEmit } from './bootstrap';
import { readConfig, writeConfig, ensureHarnessHome, type HarnessConfig } from './config';
import { isOpencodeCommand, isPiCommand, localLlmFromEnv, modeloLocalResponde, opencodeLocalEnv, PI_WEB_SEARCH_CONFIG, piLocalSetup, piWebAccessExtension, spawnWithLocalModel, withLocalModel } from './localLlm';
import { expandTilde, listDir, readFileBinary, readFileText, statAbs, writeFileText } from './fs';
import {
  checkoutRef, compareRefs, getAheadBehind, getBranch, getBranches, getCommitFiles, getDiff,
  getFileAtRev, getLog, getLogGraph, getStatus, isRepo, listWorktrees, mainRepoRoot
} from './git';
import { readAgentUsage, readContextTokens, resolveSessionCwd } from './transcript';
import { SlackWebhookServer } from './slack';
import { normalizeAgentProvider, providerPreset, type AgentProvider } from '../shared/agentProvider';
import { resolveCommand as resolveCliCommand } from './shellEnv';
import { toolCatalog } from '../shared/toolCatalog';
import { listLocalSkills, loadCatalog } from './skills';
import { loadHero } from './hero';
import { loadModelCatalog } from './modelCatalog';
import { listTriggerHistory } from './triggerHistory';
import { DEFAULT_ORG_TRIGGER, type WebhookTrigger } from '../shared/triggers';
import { INTEGRATION_TEMPLATES } from '../shared/integrations';
import { listRecordsRedacted } from './integrations';
import { KnowledgeManager } from './knowledge';
import { WorkerWakeWatchdog, type WorkerWakeFacts } from './workerWake';
import { inboxNudgeText } from '../shared/hiveNudge';
import { correoDeMision, eventosDeMision, listarMisiones, organizacionVisible } from './reset/consola';
import { redactSecrets } from './hive';
import { crearManejadorAuth } from './reset/auth';
import { Almacen } from './reset/almacen';
import { asegurarDirSecretos, clave, dirSecretos, leerClienteOAuth } from './reset/secretos';
import { crearManejadorPedidos, type ModuloPaises } from './reset/pedidos';
import { crearHoja, type Fetch } from './reset/sheets';
import { crearManejadorTrabajos, leerMaxActivos, leerTiempoMaxMs, pideHostPublico } from './reset/trabajos';
import { ProcessManager, enterCompanyMemory, saveCompanyMemory, identityCwd, identityEngine, mailWakes, missionFromInbox, sandboxSpawn, parseSpawnRequest, readSlotOptions, roleOf, slotIdentities, slotEvent, type SlotOptions } from './reset/procesos';

const knowledge = new KnowledgeManager();

// Diferido a hitos posteriores (ver bootstrap.ts): scheduler syncMissions/
// syncContextTriggers (missions:list/save persisten bien, sin re-arme en vivo),
// reflector, broker de integración, spawnAgentCore completo (pty.spawn del slice
// es terminal cruda sin registro en hive) y multiplexar /hooks/slack en :8888
// (hoy SlackWebhookServer reutilizado en su propio puerto, como en Electron).

const WS_PATH = '/cth/v1';
const staticRoot = resolve(__dirname, '..', '..', 'renderer');

export interface WebBind {
  host: string;
  port: number;
}

export function resolveWebBind(): WebBind {
  let cfgHost: string | undefined;
  let cfgPort: number | undefined;
  try {
    const c = readConfig();
    cfgHost = c.webHost ?? undefined;
    cfgPort = typeof c.webPort === 'number' ? c.webPort : undefined;
  } catch { /* config rota: mandan env/defaults */ }
  const portRaw = process.env.WEB_PORT?.trim() ?? '';
  const portParsed = portRaw ? Number.parseInt(portRaw, 10) : NaN;
  return {
    host: process.env.WEB_HOST?.trim() || cfgHost || WEB_DEFAULT_HOST,
    port: Number.isFinite(portParsed) && portParsed > 0 ? portParsed : (cfgPort ?? WEB_DEFAULT_PORT)
  };
}

/** ¿Este canal se reemite por WS? Entradas exactas + prefijos 'pty:*:' + familia 'hive:*'. */
export function matchesPush(channel: string): boolean {
  if (WEB_V1_PUSH.some((e) => channel === e || (e.endsWith(':') && channel.startsWith(e)))) {
    return true;
  }
  // La familia hive:* se suscribe en bloque en el renderer (webBridge.ts); p.
  // ej. 'hive:message' que emite hive.send() también viaja por WS.
  // reset:slots (BE-005) is pushed by the server's process manager.
  return channel.startsWith('hive:') || channel.startsWith('reset:');
}

type Handler = (params: Record<string, unknown>, core: CoreServices, broadcast?: PushEmit) => unknown | Promise<unknown>;

/** Department fields of a spawn request, only when present, so a respawn keeps
 *  the membership recorded in the registry. */
function departmentFields(src: { departmentId?: unknown; isDirector?: unknown }): { departmentId?: string; isDirector?: boolean } {
  if (typeof src.departmentId !== 'string' || !src.departmentId) return {};
  return { departmentId: src.departmentId, isDirector: src.isDirector === true };
}

/** Internet access of a spawn or register request, only when it is a boolean,
 *  so a respawn that does not mention it keeps the registry's value. */
function webAccessField(src: { webAccess?: unknown }): { webAccess?: boolean } {
  return typeof src.webAccess === 'boolean' ? { webAccess: src.webAccess } : {};
}

function needStr(v: unknown): string | null {
  return typeof v === 'string' && v ? v : null;
}

const SHELL_BUILTINS = new Set(['true', 'false', 'echo', 'exit', 'test', 'printf', ':']);

/** Tabla de despacho: cada método WEB_V1_INVOKE → llamada directa al core. */
/** D26: the hive as the sandbox needs it, from the hive manager itself. */
function hiveForSandbox(core: CoreServices, isGod: boolean): { root: string; isGod: boolean } | undefined {
  const root = core.hive.root();
  return root ? { root, isGod } : undefined;
}

/** pi extensions an agent starts with: pi-web-access only when the agent has
 *  internet access. A missing package is logged and the agent starts without
 *  internet rather than not at all. */
function piExtensions(agent?: { id: string; webAccess?: boolean }): string[] {
  if (agent?.webAccess !== true) return [];
  const ext = piWebAccessExtension();
  if (!ext) console.error(`[web] ${agent.id} has internet access but pi-web-access is not installed; starting without it`);
  return ext ? [ext] : [];
}

/** OpenCode agents run on the self-hosted model when LOCAL_LLM_BASE_URL is set
 *  (see localLlm.ts). The key is read per spawn, so rotating the key file needs
 *  no restart; it only ever travels in the agent's own env. */
function localLlmSpawn(command: string, agent?: { id: string; isGod?: boolean; webAccess?: boolean }): { command: string; env: Record<string, string> } | null {
  const llm = localLlmFromEnv(process.env, (p) => readFileSync(expandTilde(p), 'utf8'));
  if (!llm) return null;
  if (isPiCommand(command)) {
    // Clean Pi: its own config dir per agent, holding only the local model.
    // This overrides the hive's PI_CODING_AGENT_DIR (env is merged after it),
    // so the copy of ~/.pi the hive makes for pi agents is never read.
    const home = process.env.HARNESS_HOME || readConfig().harnessHome || process.cwd();
    const configDir = join(home, '.pi-local', (agent?.id || 'default').replace(/[^A-Za-z0-9_-]/g, '_'));
    const extensions = piExtensions(agent);
    const pi = piLocalSetup(command, llm, configDir, extensions);
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, 'models.json'), pi.modelsJson, { encoding: 'utf8', mode: 0o600 });
    const webSearch = join(configDir, 'web-search.json');
    if (extensions.length) writeFileSync(webSearch, JSON.stringify(PI_WEB_SEARCH_CONFIG, null, 2), { encoding: 'utf8', mode: 0o600 });
    else rmSync(webSearch, { force: true });
    return { command: pi.command, env: pi.env };
  }
  if (!isOpencodeCommand(command)) return null;
  const cfg = readConfig();
  const configHome = join(process.env.HARNESS_HOME || cfg.harnessHome || process.cwd(), '.opencode-config');
  try { mkdirSync(configHome, { recursive: true }); } catch { /* opencode creates it if it can */ }
  const withModel = withLocalModel(command, llm.model);
  // Folders outside its cwd the agent uses without a permission prompt: the
  // missions root, its own hive folder (mailbox) and the hive's top-level files
  // (registry.json, fleet.json, board.md). Only god gets the whole hive, since it
  // writes spawn-requests/; another agent must not author requests as god.
  const hiveRoot = join(process.env.HARNESS_HOME || cfg.harnessHome || process.cwd(), 'hive');
  const externalDirs = [missionsRoot()];
  if (agent?.isGod) externalDirs.push(hiveRoot);
  else if (agent) externalDirs.push(`${hiveRoot}/*`, join(hiveRoot, 'agents', agent.id));
  return { command: withModel, env: opencodeLocalEnv(llm, { command: withModel, autoMode: cfg.autoMode, configHome, externalDirs }) };
}

// ── BE-005: agent process slots ──
// Every agent terminal of this server holds one of MAX_CONCURRENT_AGENT_PROCESSES
// slots (src/main/reset/procesos.ts). This section adapts the hive and the PTY
// manager to the ProcessManager and runs its tick.

interface SlotRuntime {
  pm: ProcessManager;
  /** identity → mission folder of its current activation (for eventos.jsonl). */
  missionOf: Map<string, string>;
  /** Types the inbox nudge into idle live agents (desktop runs it from index.ts;
   *  without it a live agent never reads mail that arrives after it booted). */
  wake: WorkerWakeWatchdog;
  timer: ReturnType<typeof setInterval>;
}
const slotRuntimes = new WeakMap<CoreServices, SlotRuntime>();
const SLOT_TICK_MS = 1500;

function agentDirOf(core: CoreServices, id: string): string | null {
  const root = core.hive.root();
  return root ? join(root, 'agents', id) : null;
}

function ptyOfAgent(core: CoreServices, id: string): string | undefined {
  for (const [ptyId, agentId] of core.ptyToAgent) if (agentId === id) return ptyId;
  return undefined;
}

/** When the newest unread message in the identity's inbox/ arrived. */
/** The mail as JSON, or null when it cannot be read (it then still counts). */
function readMail(file: string): { act?: unknown; requires_reply?: unknown } | null {
  try { const m = JSON.parse(readFileSync(file, 'utf8')); return m && typeof m === 'object' ? m : null; } catch { return null; }
}

function newestInboxMail(core: CoreServices, id: string): number | undefined {
  const dir = agentDirOf(core, id);
  if (!dir) return undefined;
  const isGod = core.hive.registry().agents[id]?.isGod === true;
  let newest: number | undefined;
  try {
    for (const f of readdirSync(join(dir, 'inbox'))) {
      if (!f.endsWith('.json')) continue;
      try {
        const file = join(dir, 'inbox', f);
        if (!mailWakes(readMail(file), isGod)) continue; // D09: an inform waits for real work
        const t = statSync(file).mtimeMs;
        if (newest === undefined || t > newest) newest = t;
      } catch { /* moved while reading */ }
    }
  } catch { return undefined; }
  return newest;
}

/** Did the identity post a terminal `act:"done"` after `since`? Same rule as
 *  workerSignaledDone in index.ts (desktop only): scans outbox and outbox/.sent,
 *  dates by created_at with the file mtime as fallback, and ignores a done that
 *  predates this activation. */
function signaledDoneSince(core: CoreServices, id: string, since: number): boolean {
  const dir = agentDirOf(core, id);
  if (!dir) return false;
  for (const box of [join(dir, 'outbox'), join(dir, 'outbox', '.sent')]) {
    let files: string[];
    try { files = readdirSync(box); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const fp = join(box, f);
      try {
        const msg = JSON.parse(readFileSync(fp, 'utf8')) as { act?: string; created_at?: string };
        if (msg.act !== 'done') continue;
        let ts = Date.parse(msg.created_at ?? '');
        if (!Number.isFinite(ts)) { try { ts = statSync(fp).mtimeMs; } catch { ts = NaN; } }
        if (Number.isFinite(ts) && ts > since) return true;
      } catch { /* partial or unreadable */ }
    }
  }
  return false;
}

function missionsRoot(): string {
  const cfg = readConfig();
  return process.env.RESET_MISIONES || join(process.env.HARNESS_HOME || cfg.harnessHome || process.cwd(), 'misiones');
}

// ── Public job gate (BE-003) ───────────────────────────────────────────────────

/** The repo root: out/web/main/server.js → ../../.. (reset/ lives there). */
const repoRoot = resolve(__dirname, '..', '..', '..');

/** Native ESM import that the CommonJS build does not rewrite into require(). */
const importEsm = new Function('u', 'return import(u)') as (u: string) => Promise<unknown>;

/** Mounts /api/trabajos, /resultados and /app. Returns null (gate off, routes
 *  stay behind the token) when reset/ is not shipped next to the server. */
async function startJobGate(
  core: CoreServices,
  slots: SlotRuntime | null
): Promise<((req: IncomingMessage, res: ServerResponse) => boolean) | null> {
  const contract = join(repoRoot, 'reset', 'contratos', 'esquemas.mjs');
  if (!existsSync(contract)) {
    console.warn('[trabajos] reset/contratos/esquemas.mjs not found: job gate off');
    return null;
  }
  const { validarPedido } = (await importEsm(pathToFileURL(contract).href)) as {
    validarPedido: (p: unknown) => { ok: boolean; errores: { campo: string; mensaje: string }[] };
  };
  const tiempoMaxMs = leerTiempoMaxMs();
  const maxActivos = leerMaxActivos();
  console.log(`[trabajos] job gate on: missions in ${missionsRoot()} (limit ${tiempoMaxMs / 60_000} min, ${maxActivos} at a time)`);
  // D23: with a local model configured, a mission is accepted only if the model
  // answers. A success is reused for 15 s; a failure is asked again next time.
  let modeloOkHasta = 0;
  const modeloDisponible = async (): Promise<boolean> => {
    const llm = localLlmFromEnv(process.env, (p) => readFileSync(expandTilde(p), 'utf8'));
    if (!llm) return true;
    if (Date.now() < modeloOkHasta) return true;
    const ok = await modeloLocalResponde(llm);
    if (ok) modeloOkHasta = Date.now() + 15_000;
    else console.warn(`[trabajos] model ${llm.model} not answering at ${llm.baseUrl}: request refused`);
    return ok;
  };
  // Login and the Google Sheets connection (auth.ts). Secrets live outside the
  // missions and the hive, in a folder the agent sandbox covers with a tmpfs.
  const dirSecr = dirSecretos();
  asegurarDirSecretos(dirSecr);
  const paises = (await importEsm(pathToFileURL(join(repoRoot, 'reset', 'contratos', 'paises.mjs')).href)) as ModuloPaises & { columnasPedido: string[] };
  const fetchHttp = globalThis.fetch as unknown as Fetch;
  const almacen = new Almacen(dirSecr, clave(dirSecr, 'tokens'));
  const hostPublico = process.env.RESET_HOST_PUBLICO?.trim();
  const auth = crearManejadorAuth({
    dirSecretos: dirSecr,
    almacen,
    fetch: fetchHttp,
    sandboxActivo: Boolean(process.env.RESET_AGENTES_SOLO_LECTURA?.trim()),
    origenPublico: process.env.RESET_ORIGEN_PUBLICO?.trim() || (hostPublico ? `https://${hostPublico}` : 'https://reset.stupdsscz.com'),
    crearHoja: (token, titulo) => crearHoja(fetchHttp, token, titulo, paises.columnasPedido)
  });
  const sandboxActivo = Boolean(process.env.RESET_AGENTES_SOLO_LECTURA?.trim());
  const pedidos = crearManejadorPedidos({
    raizMisiones: missionsRoot(),
    almacen,
    fetch: fetchHttp,
    paises,
    cliente: () => (sandboxActivo ? leerClienteOAuth(dirSecr, 'google') : null),
    origenPublico: process.env.RESET_ORIGEN_PUBLICO?.trim() || (hostPublico ? `https://${hostPublico}` : 'https://reset.stupdsscz.com')
  });
  const trabajos = crearManejadorTrabajos({
    alCrear: auth.alCrear,
    raizMisiones: missionsRoot(),
    tiempoMaxMs,
    maxActivos,
    modeloDisponible,
    hostPublico: process.env.RESET_HOST_PUBLICO,
    raizWeb: join(repoRoot, 'reset', 'web'),
    raizRecursosDemo: join(repoRoot, 'reset', 'recursos-demo'),
    // Step-3 uploads, next to misiones/ and outside the repo; kept 24 h.
    raizSubidas: process.env.RESET_SUBIDAS || join(dirname(missionsRoot()), 'subidas'),
    validarPedido,
    enviarCorreoAlCeo: (id, ruta, resumen) => {
      if (!core.hive.enabled()) throw new Error('hive disabled');
      // hive.send drops mail for an agent without an inbox; without GOD nobody runs the mission.
      const godId = core.hive.registry().godId ?? 'god';
      const godDir = agentDirOf(core, godId);
      if (!godDir || !existsSync(join(godDir, 'inbox'))) throw new Error('GOD is not registered in the hive');
      // BE-009: GOD never sleeps, so it changes company here, between missions.
      // A failure stops the mission instead of mixing two companies' memory.
      enterCompanyMemory(godDir, ruta);
      core.hive.send({
        to: 'god',
        act: 'request',
        subject: `Nueva misión ${id}`,
        body: `Nueva misión de campaña. Sigue reset/agentes/god.md.\nMISION=${ruta}\nPedido: ${resumen}`
      }, 'system');
    },
    slots: () => {
      const s = slots?.pm.state();
      if (!s) return null;
      return {
        usados: s.used,
        maximo: s.max,
        ocupantes: s.occupants.map((o) => ({ slot: o.slot, identidad: o.identity, rol: o.role, desde: o.since })),
        cola: s.queued.map((q) => ({ identidad: q.identity, rol: q.role, desde: q.since }))
      };
    }
  });
  return (req, res) => auth(req, res) || pedidos(req, res) || trabajos(req, res);
}

/** (Re)start a registered identity's terminal on its provider's default command.
 *  Only the ProcessManager calls this, while the identity holds a slot. */
/** BE-009: identities whose company memory could not be isolated when they took
 *  their slot. They must not start: they would see another company's memory. */
const memoryNotIsolated = new Map<string, string>();

function memoryRefusal(id: string): string | null {
  const why = memoryNotIsolated.get(id);
  return why === undefined ? null : `${id} was not started: its company memory could not be isolated (${why})`;
}

async function launchIdentity(core: CoreServices, broadcast: PushEmit, id: string): Promise<{ ok: boolean; error?: string }> {
  if (!core.ptyAvailable || !core.pty) return { ok: false, error: 'node-pty unavailable' };
  const refused = memoryRefusal(id);
  if (refused) { console.error(`[slots] ${refused}`); return { ok: false, error: refused }; }
  const agent = core.hive.registry().agents[id];
  if (!agent) return { ok: false, error: `unknown identity ${id}` };
  let provider: AgentProvider;
  try {
    // RESET_AGENTES_MOTOR may move contract identities to pi or opencode.
    provider = normalizeAgentProvider(identityEngine(id, normalizeAgentProvider(agent.provider) ?? 'claude')) ?? 'claude';
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const requested = providerPreset(provider).defaultCommand;
  const local = localLlmSpawn(requested, { id, isGod: agent.isGod === true, webAccess: agent.webAccess === true });
  const [bin, ...extraArgs] = (local?.command ?? requested).split(/\s+/);
  if (!core.pty.isCommandAvailable(bin)) return { ok: false, error: `engine CLI not installed: ${bin}` };
  const inj = await core.hive.ensureAgent(
    {
      id, name: agent.name || id, provider, cwd: identityCwd(id, agent.cwd), role: agent.role || 'agent',
      isGod: agent.isGod === true, isAssistant: agent.isAssistant === true, ...departmentFields(agent)
    },
    { semanticMemory: core.memory.active(), theme: 'dark' }
  );
  const ptyId = `pty-${id}`;
  // D19: the ProcessManager (re)launches identities here, not through pty.spawn,
  // so the read-only sandbox must wrap this path too. A bad setting or a missing
  // bwrap refuses the launch instead of starting the agent unprotected.
  let launch: { command: string; args: string[] };
  try {
    launch = sandboxSpawn(id, bin, [...extraArgs, ...inj.args], identityCwd(id, agent.cwd), process.env, undefined, hiveForSandbox(core, agent.isGod === true));
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  // An open terminal for this id was latched by the "process exited" of its last
  // sleep; this re-arms it for the new process.
  broadcast(`pty:relaunch:${ptyId}`, undefined);
  const res = core.pty.spawn(
    { id: ptyId, cwd: agent.cwd, command: launch.command, args: launch.args, env: { ...inj.env, ...(local?.env ?? {}) }, cols: 100, rows: 30 } as never,
    null
  );
  if (!res.ok) return { ok: false, error: res.error ?? 'spawn failed' };
  core.ptyToAgent.set(ptyId, id);
  slotRuntimes.get(core)?.wake.noteSpawn(ptyId);
  broadcast('hive:agentSpawned', {
    id, name: agent.name || id, provider, cwd: agent.cwd, role: agent.role,
    isGod: agent.isGod === true, isAssistant: agent.isAssistant === true, ptyId
  });
  return { ok: true };
}

function tellGod(core: CoreServices, subject: string, body: string): void {
  try { core.hive.send({ to: 'god', act: 'inform', subject, body }, 'system'); } catch (e) {
    console.error('[slots] could not mail god:', e instanceof Error ? e.message : String(e));
  }
}

/** Nudge live agents that sit idle on unread mail, with the same guards and the
 *  same text as the desktop beat (index.ts runWorkerWakeBeat). Unlike desktop,
 *  god is a candidate too: the web server has no god heartbeat to re-engage it. */
function runWakeBeat(core: CoreServices, rt: SlotRuntime): void {
  const pty = core.pty;
  if (!pty) return;
  const facts: WorkerWakeFacts[] = [];
  for (const { identity } of rt.pm.state().occupants) {
    const ptyId = ptyOfAgent(core, identity);
    if (!ptyId) continue;
    const snap = core.control.snapshot(identity);
    facts.push({
      agentId: identity,
      isGod: false,
      ptyId,
      lastOutputAt: pty.lastOutputAt(ptyId) ?? 0,
      inboxIds: core.hive.inbox(identity).map((m) => m.id).filter(Boolean),
      autoDeliveryPaused: snap.autoDeliveryPaused,
      paused: snap.paused,
      halted: snap.halted
    });
  }
  for (const agentId of rt.wake.decide(facts, Date.now())) {
    const ptyId = ptyOfAgent(core, agentId);
    const ids = core.hive.inbox(agentId).map((m) => m.id).filter(Boolean);
    if (!ptyId || !ids.length) continue;
    const wrote = pty.write(ptyId, inboxNudgeText(ids));
    if (!wrote.ok) continue;
    console.log(`[slots] nudged ${agentId} (${ids.length} unread)`);
    // Text first, Enter as its own keystroke, like the renderer's submitToPty.
    setTimeout(() => { try { pty.write(ptyId, '\r'); } catch { /* gone */ } }, 140);
  }
}

function startSlots(core: CoreServices, broadcast: PushEmit, options: SlotOptions): SlotRuntime | null {
  if (!core.hive.enabled() || !core.ptyAvailable || !core.pty) return null;
  const pty = core.pty;
  const missionOf = new Map<string, string>();
  const pm = new ProcessManager({
    now: () => Date.now(),
    identities: () => slotIdentities(core.hive.registry().agents),
    mailAt: (id) => newestInboxMail(core, id),
    signaledDone: (id, since) => signaledDoneSince(core, id, since),
    idleMs: (id) => {
      const ptyId = ptyOfAgent(core, id);
      return ptyId ? pty.idleFor(ptyId) : undefined;
    },
    launch: (id) => launchIdentity(core, broadcast, id),
    kill: (id) => {
      const ptyId = ptyOfAgent(core, id);
      if (!ptyId) return;
      // kill() sweeps the whole process group (ensureKilled) and suppresses the
      // natural-exit handler, so the identity sleeps instead of being archived.
      pty.kill(ptyId);
      core.ptyToAgent.delete(ptyId);
      slotRuntimes.get(core)?.wake.forget(id, ptyId);
      broadcast(`pty:exit:${ptyId}`, { exitCode: 0, signal: 0 });
    },
    tellGod: (subject, body) => tellGod(core, subject, body),
    emit: (state, change) => {
      broadcast('reset:slots', { ...state, change });
      try {
        if (change.kind === 'taken') {
          // inbox/ holds only unread mail; the mail that woke the agent decides.
          const dir = missionFromInbox(core.hive.inbox(change.identity), missionsRoot(), change.role === 'god');
          if (dir) missionOf.set(change.identity, dir);
          // BE-009: the identity sees only this company's memory (before launch).
          const agentDir = agentDirOf(core, change.identity);
          if (agentDir) {
            try {
              enterCompanyMemory(agentDir, dir);
              memoryNotIsolated.delete(change.identity);
            } catch (e) {
              // BE-009: emit swallows errors, so the launch paths check this
              // and refuse instead of starting with another company's memory.
              memoryNotIsolated.set(change.identity, e instanceof Error ? e.message : String(e));
            }
          }
        }
        if (change.kind === 'released') {
          const agentDir = agentDirOf(core, change.identity);
          if (agentDir) saveCompanyMemory(agentDir);
        }
        const dir = missionOf.get(change.identity);
        if (change.kind !== 'taken') missionOf.delete(change.identity);
        const line = slotEvent(change, new Date());
        if (dir && line && existsSync(dir)) appendFileSync(join(dir, 'eventos.jsonl'), `${JSON.stringify(line)}\n`, 'utf8');
      } catch (e) {
        console.error('[slots] mission event failed:', e instanceof Error ? e.message : String(e));
      }
      const who = `${change.identity} (${change.role})`;
      if (change.kind === 'launch-failed') console.error(`[slots] ${who} could not start in slot ${change.slot}: ${change.error}`);
      else console.log(`[slots] ${who} ${change.kind === 'taken' ? 'took' : `released (${change.reason})`} slot ${change.slot} — ${state.used}/${state.max}`);
    }
  }, options);
  let intakeRunning = false;
  const timer = setInterval(() => {
    if (intakeRunning) return;
    intakeRunning = true;
    void intakeSpawnRequests(core)
      .then(() => pm.tick())
      .then(() => runWakeBeat(core, rt))
      .catch((e) => console.error('[slots] tick failed:', e instanceof Error ? e.message : String(e)))
      .finally(() => { intakeRunning = false; });
  }, SLOT_TICK_MS);
  timer.unref?.();
  console.log(`[slots] up to ${options.max} agent processes (idle ${options.idleMs / 1000}s, cap ${options.activationCapMs / 60_000} min)`);
  const rt: SlotRuntime = { pm, missionOf, timer, wake: new WorkerWakeWatchdog() };
  slotRuntimes.set(core, rt);
  return rt;
}

/** god's spawn-requests/*.json queue: each request registers an identity and mails
 *  it the objective; the ProcessManager starts it when a slot is free. Off unless
 *  config.orchestratorMaySpawn (a spend decision the operator opts into); a request
 *  left while it is off waits in the queue. */
async function intakeSpawnRequests(core: CoreServices): Promise<void> {
  if (!readConfig().orchestratorMaySpawn) return;
  const root = core.hive.root();
  if (!root) return;
  const dir = join(root, 'spawn-requests');
  let files: string[];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return; }
  const archive = (fp: string, sub: '.done' | '.failed'): void => {
    try {
      mkdirSync(join(dir, sub), { recursive: true });
      renameSync(fp, join(dir, sub, basename(fp)));
    } catch {
      try { unlinkSync(fp); } catch { /* a poison file must not loop forever */ }
    }
  };
  for (const f of files) {
    const fp = join(dir, f);
    let raw: string;
    try { raw = readFileSync(fp, 'utf8'); } catch { continue; }
    const req = parseSpawnRequest(raw, f);
    const fail = (reason: string): void => {
      tellGod(core, `[worker spawn rejected] ${reason}`, `Spawn-request ${f} rejected: ${reason}.`);
      archive(fp, '.failed');
    };
    if ('error' in req) { fail(req.error); continue; }
    const cwd = expandTilde(req.cwd);
    if (!existsSync(cwd)) { fail(`"cwd" not found (${cwd})`); continue; }
    const provider = normalizeAgentProvider(req.provider)
      ?? (isOpencodeCommand(readConfig().defaultCommand ?? '') ? 'opencode' : 'claude');
    try {
      if (!core.hive.registry().agents[req.id]) {
        await core.hive.ensureAgent(
          {
            id: req.id, name: req.name ?? req.id, provider, cwd, role: 'agent',
            ...departmentFields({ departmentId: req.departmentId, isDirector: req.isDirector })
          },
          { semanticMemory: core.memory.active(), theme: 'dark' }
        );
      }
      core.hive.send({ to: req.id, conversation: `spawn-${req.id}`, act: 'request', subject: req.name ?? req.id, body: req.objective }, 'god');
      archive(fp, '.done');
    } catch (e) {
      fail(`could not register ${req.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/** An agent terminal opened from the UI takes a slot first. With none free the
 *  identity is queued and the spawn is refused, so the cap holds. An identity
 *  whose terminal is already running gets no second one. Returns true when this
 *  call took the slot (so a failed spawn gives back only what it took). */
function takeSlotOrQueue(core: CoreServices, id: string, role: ReturnType<typeof roleOf>): boolean {
  const rt = slotRuntimes.get(core);
  if (!rt) return false;
  const live = ptyOfAgent(core, id);
  if (live && core.pty?.idleFor(live) !== undefined) {
    throw httpErr('ERR-W05', `${id} is already running in ${live}`, 409);
  }
  if (rt.pm.slotOf(id) !== null) return false; // its process just ended; the tick frees the slot
  if (rt.pm.acquireSlot(id, role) !== null) {
    const refused = memoryRefusal(id);
    if (refused) { rt.pm.releaseSlot(id); throw httpErr('ERR-W05', refused, 500); }
    return true;
  }
  rt.pm.request(id, role);
  const st = rt.pm.state();
  throw httpErr('ERR-W05', `No free agent slot (${st.used}/${st.max} in use); ${id} is queued and starts when one frees up`, 503);
}

function buildHandlers(): Map<string, Handler> {
  const h = new Map<string, Handler>();
  // ── PTY ──
  h.set('pty.spawn', async (p, core, broadcast) => {
    if (!core.ptyAvailable || !core.pty) throw httpErr('ERR-W07', 'node-pty unavailable', 503);
    const opts = p.opts as { id?: unknown; cwd?: unknown; command?: unknown } | undefined;
    const id = opts && needStr(opts.id);
    const cwd = opts && needStr(opts.cwd);
    const command = opts && needStr(opts.command);
    if (!opts || !id || !cwd || !command) {
      throw httpErr('ERR-W03', 'pty.spawn needs opts.{id,cwd,command} strings', 400);
    }
    const bin = command.trim().split(/\s+/)[0] || command;
    if (!SHELL_BUILTINS.has(bin) && !core.pty.isCommandAvailable(bin)) {
      throw httpErr('ERR-W07', `engine CLI not installed: ${bin}`, 503);
    }
    const full: Record<string, unknown> = { ...(opts as Record<string, unknown>), id, cwd: expandTilde(cwd), command };
    // Desktop manda hive meta con SU propio id (god: PTY pty-god, agente god).
    // Se registra el agente con meta.id y se mapea PTY→agente como en desktop.
    let seedPrompt: string | null = null;
    let agentId = id;
    let tookSlot = false;
    const meta = (full.hive ?? null) as { id?: unknown; name?: unknown; provider?: unknown; role?: unknown; isGod?: unknown; isAssistant?: unknown; departmentId?: unknown; isDirector?: unknown; webAccess?: unknown } | null;
    if (meta && typeof meta === 'object' && core.hive.enabled()) {
      if (typeof meta.id === 'string' && meta.id && meta.id !== id) agentId = meta.id;
      // RESET_AGENTES_MOTOR: a contract identity runs on its configured engine,
      // whatever command the UI sent (validated at boot, so this cannot throw).
      const asked = normalizeAgentProvider(meta.provider) ?? 'claude';
      const provider = normalizeAgentProvider(identityEngine(agentId, asked)) ?? asked;
      if (provider !== asked) {
        meta.provider = provider;
        full.command = providerPreset(provider).defaultCommand;
      }
      // Contract identities run in RESET_AGENTES_CWD, not in the UI's default folder.
      full.cwd = identityCwd(agentId, full.cwd as string);
      // The send-only prep assistant is not an agent identity: it takes no slot.
      if (meta.isAssistant !== true) {
        tookSlot = takeSlotOrQueue(core, agentId, roleOf({ id: agentId, isGod: meta.isGod === true, isDirector: meta.isDirector === true }));
      }
      const inj = await core.hive.ensureAgent(
        {
          id: agentId,
          name: typeof meta.name === 'string' && meta.name ? meta.name : agentId,
          provider,
          cwd: full.cwd as string,
          role: typeof meta.role === 'string' && meta.role ? meta.role : 'agent',
          isGod: meta.isGod === true,
          isAssistant: meta.isAssistant === true,
          ...departmentFields(meta),
          ...webAccessField(meta)
        },
        { semanticMemory: core.memory.active(), theme: 'dark' }
      );
      full.args = [...((full.args as string[] | undefined) ?? []), ...inj.args];
      full.env = { ...((full.env as Record<string, string> | undefined) ?? {}), ...inj.env };
      seedPrompt = inj.seedPrompt ?? null;
    }
    const local = localLlmSpawn(full.command as string, meta && typeof meta === 'object'
      ? { id: agentId, isGod: meta.isGod === true, webAccess: core.hive.registry().agents[agentId]?.webAccess === true }
      : undefined);
    if (local) {
      // One executable for the PTY; the model flag in args, once (the UI may already pass --model).
      const split = spawnWithLocalModel(local.command, full.args as string[] | undefined);
      full.command = split.command;
      full.args = split.args;
      full.env = { ...((full.env as Record<string, string> | undefined) ?? {}), ...local.env };
    }
    if (meta && typeof meta === 'object') {
      // D19: contract identities get RESET_AGENTES_SOLO_LECTURA read-only (bwrap).
      // A bad setting throws here, so the agent is refused, never started unprotected.
      let wrapped: { command: string; args: string[] };
      try {
        wrapped = sandboxSpawn(agentId, full.command as string, (full.args as string[] | undefined) ?? [], full.cwd as string, process.env, undefined, hiveForSandbox(core, meta.isGod === true));
      } catch (e) {
        if (tookSlot) slotRuntimes.get(core)?.pm.releaseSlot(agentId, 'manual');
        throw httpErr('ERR-W07', (e as Error).message, 500);
      }
      full.command = wrapped.command;
      full.args = wrapped.args;
    }
    const res = core.pty.spawn(full as never, null);
    if (!res.ok && tookSlot) slotRuntimes.get(core)?.pm.releaseSlot(agentId, 'manual');
    if (meta && typeof meta === 'object') {
      core.ptyToAgent.set(id, agentId);
      slotRuntimes.get(core)?.wake.noteSpawn(id);
      broadcast?.('hive:agentSpawned', {
        id: agentId,
        name: typeof meta.name === 'string' && meta.name ? meta.name : agentId,
        provider: normalizeAgentProvider(meta.provider) ?? 'claude',
        cwd: full.cwd,
        role: typeof meta.role === 'string' ? meta.role : undefined,
        isGod: meta.isGod === true,
        isAssistant: meta.isAssistant === true,
        ptyId: id,
      });
    }
    return { ...res, agentId, ...(seedPrompt ? { seedPrompt } : {}) };
  });
  h.set('pty.write', (p, core) => {
    if (!core.ptyAvailable || !core.pty) throw httpErr('ERR-W07', 'node-pty unavailable', 503);
    const id = needStr(p.id);
    if (!id || typeof p.data !== 'string') throw httpErr('ERR-W03', 'pty.write needs {id,data} strings', 400);
    return core.pty.write(id, p.data);
  });
  h.set('pty.resize', (p, core) => {
    if (!core.ptyAvailable || !core.pty) throw httpErr('ERR-W07', 'node-pty unavailable', 503);
    const id = needStr(p.id);
    if (!id || typeof p.cols !== 'number' || typeof p.rows !== 'number') {
      throw httpErr('ERR-W03', 'pty.resize needs {id,cols,rows}', 400);
    }
    return core.pty.resize(id, p.cols, p.rows);
  });
  h.set('pty.redraw', (p, core) => {
    if (!core.ptyAvailable || !core.pty) throw httpErr('ERR-W07', 'node-pty unavailable', 503);
    const id = needStr(p.id);
    if (!id) throw httpErr('ERR-W03', 'pty.redraw needs {id}', 400);
    return core.pty.redraw(id);
  });
  h.set('pty.kill', (p, core, broadcast) => {
    if (!core.ptyAvailable || !core.pty) throw httpErr('ERR-W07', 'node-pty unavailable', 503);
    const id = needStr(p.id);
    if (!id) throw httpErr('ERR-W03', 'pty.kill needs {id}', 400);
    const r = core.pty.kill(id);
    const agentId = core.ptyToAgent.get(id) ?? id;
    core.ptyToAgent.delete(id);
    slotRuntimes.get(core)?.pm.releaseSlot(agentId, 'manual');
    try { core.hive.setArchived(agentId, true); } catch { /* PTY cruda: no-op */ }
    broadcast?.('hive:agentArchived', { id: agentId });
    return r;
  });
  h.set('pty.list', (_p, core) => {
    if (!core.ptyAvailable || !core.pty) throw httpErr('ERR-W07', 'node-pty unavailable', 503);
    return core.pty.list();
  });
  h.set('session.resolveCwd', (p) => {
    if (typeof p.sessionId !== 'string') throw httpErr('ERR-W03', 'session.resolveCwd needs {sessionId}', 400);
    return resolveSessionCwd(p.sessionId);
  });
  // ── Hive ──
  // ── Reset: live mission view ──
  h.set('reset.organization', () => organizacionVisible(repoRoot));
  h.set('reset.slots', (_p, core) => slotRuntimes.get(core)?.pm.state() ?? null);
  h.set('reset.missions', () => listarMisiones(missionsRoot()));
  h.set('reset.missionEvents', (p) => {
    if (typeof p.id !== 'string') throw httpErr('ERR-W03', 'reset.missionEvents needs {id}', 400);
    try {
      return eventosDeMision(missionsRoot(), p.id, typeof p.desde === 'number' ? p.desde : 0);
    } catch (e) {
      throw httpErr('ERR-W03', e instanceof Error ? e.message : String(e), 400);
    }
  });
  h.set('reset.missionMail', (p, core) => {
    if (typeof p.id !== 'string') throw httpErr('ERR-W03', 'reset.missionMail needs {id}', 400);
    const root = core.hive.root();
    if (!root) return [];
    try {
      return correoDeMision(join(root, 'agents'), p.id, redactSecrets);
    } catch (e) {
      throw httpErr('ERR-W03', e instanceof Error ? e.message : String(e), 400);
    }
  });
  h.set('hive.registry', (_p, core) => core.hive.registry());
  h.set('hive.board', (_p, core) => core.hive.board());
  h.set('hive.tasks', (_p, core) => core.hive.tasks());
  h.set('hive.memory', (p, core) => {
    if (typeof p.id !== 'string') throw httpErr('ERR-W03', 'hive.memory needs {id}', 400);
    return core.hive.memory(p.id);
  });
  h.set('hive.inbox', (p, core) => {
    if (typeof p.id !== 'string') throw httpErr('ERR-W03', 'hive.inbox needs {id}', 400);
    return core.hive.inbox(p.id);
  });
  h.set('hive.send', (p, core) => {
    if (!p.msg || typeof p.msg !== 'object') throw httpErr('ERR-W03', 'hive.send needs {msg}', 400);
    const from = typeof p.from === 'string' ? p.from : 'system';
    return core.hive.send(p.msg as Record<string, never>, from);
  });
  // Registers (or refreshes) an agent WITHOUT opening its terminal: the process
  // manager starts it when mail arrives. Used to load the organization roster.
  // memoryFirstLine is pinned once at the top of memory.md (the hive never
  // rewrites memory.md, so instructions placed there survive restarts).
  h.set('hive.register', async (p, core, broadcast) => {
    if (!core.hive.enabled()) throw httpErr('ERR-W03', 'hive off (HARNESS_HOME unset)', 400);
    const a = (p.agent ?? {}) as Record<string, unknown>;
    const id = needStr(a.id);
    const name = needStr(a.name);
    const cwd = needStr(a.cwd);
    if (!id || !/^[A-Za-z0-9._-]{1,48}$/.test(id) || id === '.' || id === '..') {
      throw httpErr('ERR-W03', 'hive.register needs agent.id ([A-Za-z0-9._-], up to 48)', 400);
    }
    if (!name || !cwd) throw httpErr('ERR-W03', 'hive.register needs agent.name and agent.cwd', 400);
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw httpErr('ERR-W03', `cwd is not a directory: ${cwd}`, 400);
    await core.hive.ensureAgent({
      id,
      name,
      cwd: identityCwd(id, cwd),
      provider: needStr(a.provider) ?? 'opencode',
      role: needStr(a.role) ?? undefined,
      isGod: a.isGod === true,
      ...webAccessField(a)
    } as never);
    const line = needStr(p.memoryFirstLine);
    const dir = agentDirOf(core, id);
    if (line && dir) {
      const memory = join(dir, 'memory.md');
      const current = existsSync(memory) ? readFileSync(memory, 'utf8') : '';
      if (!current.startsWith(line)) writeFileSync(memory, `${line}\n\n${current}`, 'utf8');
    }
    broadcast?.('hive:agentSpawned', { id });
    return core.hive.registry().agents[id];
  });
  h.set('hive.spawn', async (p, core, broadcast) => {
    if (!core.ptyAvailable || !core.pty) throw httpErr('ERR-W07', 'node-pty unavailable', 503);
    if (!core.hive.enabled()) throw httpErr('ERR-W03', 'hive off (HARNESS_HOME unset)', 400);
    const a = (p.agent ?? {}) as Record<string, unknown>;
    const rawId = needStr(a.id);
    const name = needStr(a.name);
    const cwdIn = needStr(a.cwd);
    if (!rawId || !name || !cwdIn) {
      throw httpErr('ERR-W03', 'hive.spawn needs agent.{id,name,cwd}', 400);
    }
    const id = rawId.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 48);
    const ptyId = `pty-${id}`;
    const provider = normalizeAgentProvider(a.provider) ?? 'claude';
    const preset = providerPreset(provider);
    const requested = typeof a.command === 'string' && a.command.trim() ? a.command.trim() : preset.defaultCommand;
    const webAccess = typeof a.webAccess === 'boolean' ? a.webAccess : core.hive.registry().agents[id]?.webAccess === true;
    const local = localLlmSpawn(requested, { id, webAccess });
    const cmdLine = local?.command ?? requested;
    const [bin, ...extraArgs] = cmdLine.split(/\s+/);
    if (!core.pty.isCommandAvailable(bin)) {
      throw httpErr('ERR-W07', `engine CLI not installed: ${bin}`, 503);
    }
    const cwd = identityCwd(id, expandTilde(cwdIn));
    const inj = await core.hive.ensureAgent(
      { id, name, provider, cwd, role: typeof a.role === 'string' && a.role ? a.role : 'agent', ...departmentFields(a), ...webAccessField(a) },
      { semanticMemory: core.memory.active(), theme: 'dark' }
    );
    const role = roleOf({ id, isDirector: a.isDirector === true });
    const rt = slotRuntimes.get(core);
    let tookSlot = false;
    if (rt) {
      const live = ptyOfAgent(core, id);
      if (live && core.pty.idleFor(live) !== undefined) throw httpErr('ERR-W05', `${id} is already running in ${live}`, 409);
      if (rt.pm.slotOf(id) === null) {
        if (rt.pm.acquireSlot(id, role) === null) {
          // No free slot: the identity is registered and starts when one frees up.
          rt.pm.request(id, role);
          const st = rt.pm.state();
          return { ok: true, queued: true, ptyId, agentId: id, seedPrompt: null, slots: { used: st.used, max: st.max } };
        }
        tookSlot = true;
        const refused = memoryRefusal(id);
        if (refused) { rt.pm.releaseSlot(id); throw httpErr('ERR-W05', refused, 500); }
      }
    }
    const res = core.pty.spawn(
      { id: ptyId, cwd, command: bin, args: [...extraArgs, ...inj.args], env: { ...inj.env, ...(local?.env ?? {}) }, cols: 100, rows: 30 } as never,
      null
    );
    if (!res.ok) {
      if (tookSlot) rt?.pm.releaseSlot(id, 'manual');
      throw httpErr('ERR-W05', res.error ?? 'spawn failed', 500);
    }
    core.ptyToAgent.set(ptyId, id);
    rt?.wake.noteSpawn(ptyId);
    const reg = core.hive.registry().agents[id];
    broadcast?.('hive:agentSpawned', {
      id,
      name: reg?.name ?? id,
      provider: reg?.provider ?? normalizeAgentProvider((a as Record<string, unknown>).provider) ?? 'claude',
      cwd,
      role: reg?.role,
      isGod: reg?.isGod === true,
      isAssistant: reg?.isAssistant === true,
      ptyId,
    });
    return { ok: true, ptyId, agentId: id, seedPrompt: inj.seedPrompt ?? null };
  });
  h.set('hive.memoryStatus', (_p, core) => core.memory.refresh());
  h.set('hive.searchMemory', async (p, core) => {
    if (typeof p.query !== 'string' || !p.query.trim()) {
      return { ok: false, output: '', error: 'empty query' };
    }
    return core.memory.search(p.query, { wing: typeof p.wing === 'string' ? p.wing : undefined });
  });
  // ── Scheduler ──
  h.set('missions.list', () => {
    try {
      return readConfig().missions ?? [];
    } catch (e) {
      throw httpErr('ERR-W05', e instanceof Error ? e.message : String(e), 500);
    }
  });
  h.set('missions.save', (p) => saveMissions(p.missions));
  // ── Observabilidad ──
  h.set('telemetry.usage', (p, core) => {
    if (typeof p.agentId !== 'string') throw httpErr('ERR-W03', 'telemetry.usage needs {agentId}', 400);
    return core.telemetry.getAgentUsage(p.agentId);
  });
  h.set('telemetry.snapshot', (_p, core) => core.telemetry.snapshot());
  // ── Git (misma coerción que index.ts) ──
  h.set('git.status', async (p) => {
    const cwd = needStr(p.cwd);
    if (!cwd) return { error: 'invalid cwd' };
    return getStatus(cwd);
  });
  h.set('git.worktrees', async (p) => {
    const cwd = needStr(p.cwd);
    if (!cwd) return { error: 'invalid args' };
    return listWorktrees(cwd);
  });
  h.set('git.branches', async (p) => {
    const cwd = needStr(p.cwd);
    if (!cwd) return { error: 'invalid cwd' };
    return getBranches(cwd);
  });
  h.set('git.log', async (p) => {
    const cwd = needStr(p.cwd);
    if (!cwd) throw httpErr('ERR-W03', 'git.log needs {cwd}', 400);
    const count = typeof p.limit === 'number' ? Math.min(500, Math.max(1, p.limit)) : 50;
    return getLog(cwd, count);
  });
  // ── Config ──
  h.set('config.get', () => readConfig());
  h.set('config.update', (p) => writeConfig(((p.patch ?? {}) as Partial<HarnessConfig>)));
  h.set('config.setAgentTokenCap', (p) => {
    const id = needStr(p.id);
    if (!id) throw httpErr('ERR-W03', 'config.setAgentTokenCap needs {id}', 400);
    const caps = { ...(readConfig().agentTokenCaps ?? {}) };
    if (typeof p.cap !== 'number') delete caps[id];
    else caps[id] = p.cap;
    return writeConfig({ agentTokenCaps: caps });
  });
  h.set('config.ensureHome', (p) => ensureHarnessHome(needStr(p.path) ?? ''));
  h.set('config.changeHome', () => ({ ok: true, home: readConfig().harnessHome }));
  // ── FS (puenteado como en Electron; el sandbox vive en fs.ts) ──
  h.set('fs.listDir', (p) => listDir(needStr(p.root) ?? '', typeof p.rel === 'string' ? p.rel : ''));
  h.set('fs.readFile', (p) => readFileText(needStr(p.root) ?? '', typeof p.rel === 'string' ? p.rel : ''));
  h.set('fs.readBinary', (p) => readFileBinary(needStr(p.root) ?? '', typeof p.rel === 'string' ? p.rel : ''));
  h.set('fs.writeFile', (p) => writeFileText(
    needStr(p.root) ?? '', typeof p.rel === 'string' ? p.rel : '', typeof p.text === 'string' ? p.text : ''
  ));
  h.set('fs.statAbs', (p) => statAbs(needStr(p.path) ?? ''));
  // ── Git completo ──
  h.set('git.isRepo', (p) => isRepo(needStr(p.cwd) ?? ''));
  h.set('git.mainRepo', (p) => mainRepoRoot(needStr(p.cwd) ?? ''));
  h.set('git.branch', (p) => getBranch(needStr(p.cwd) ?? ''));
  h.set('git.aheadBehind', (p) => getAheadBehind(needStr(p.cwd) ?? ''));
  h.set('git.diff', (p) => getDiff(needStr(p.cwd) ?? '', typeof p.relPath === 'string' ? p.relPath : ''));
  h.set('git.logGraph', (p) => getLogGraph(needStr(p.cwd) ?? '', num(p.n, 50), num(p.skip, 0)));
  h.set('git.commitFiles', (p) => getCommitFiles(needStr(p.cwd) ?? '', needStr(p.sha) ?? ''));
  h.set('git.showFile', (p) => getFileAtRev(needStr(p.cwd) ?? '', needStr(p.rev) ?? '', needStr(p.relPath) ?? ''));
  h.set('git.compareRefs', (p) => compareRefs(
    needStr(p.cwd) ?? '', needStr(p.base) ?? '', needStr(p.head) ?? '',
    p.mode === 'two' ? 'two' : 'three'
  ));
  h.set('git.checkout', (p) => checkoutRef(needStr(p.cwd) ?? '', needStr(p.ref) ?? '', p.detach === true));
  // ── Hive completo ──
  h.set('hive.patchAgentRole', (_p, core) => core.hive.patchAgentRole(needStr(_p.id) ?? '', needStr(_p.role) ?? ''));
  h.set('hive.renameAgent', (_p, core) => core.hive.renameAgent(needStr(_p.id) ?? '', needStr(_p.name) ?? ''));
  h.set('hive.setAgentHold', (_p, core) => core.hive.setAgentHold(needStr(_p.id) ?? '', _p.hold === true));
  // ── Departments ── every change pushes the full list so open tabs stay in sync.
  const departmentsChanged = <T extends { ok: boolean }>(res: T, core: CoreServices, broadcast?: PushEmit): T => {
    if (res.ok) broadcast?.('hive:departments', core.hive.departments());
    return res;
  };
  h.set('hive.departments', (_p, core) => core.hive.departments());
  h.set('hive.saveDepartment', (p, core, broadcast) => {
    const i = (p.input ?? {}) as Record<string, unknown>;
    const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
    return departmentsChanged(
      core.hive.saveDepartment({ id: str(i.id), name: str(i.name), mission: str(i.mission), color: str(i.color) }),
      core, broadcast
    );
  });
  h.set('hive.deleteDepartment', (p, core, broadcast) =>
    departmentsChanged(core.hive.deleteDepartment(needStr(p.id) ?? ''), core, broadcast));
  h.set('hive.setAgentDepartment', (p, core, broadcast) => {
    const dept = p.departmentId === null ? null : needStr(p.departmentId);
    if (p.departmentId !== null && dept === null) throw httpErr('ERR-W03', 'hive.setAgentDepartment needs departmentId (string or null)', 400);
    return departmentsChanged(core.hive.setAgentDepartment(needStr(p.agentId) ?? '', dept, p.isDirector === true), core, broadcast);
  });
  // Internet access applies from the agent's next start. The departments event
  // is reused because it is what makes the organization board reload the registry.
  h.set('hive.setAgentWebAccess', (p, core, broadcast) => {
    if (typeof p.webAccess !== 'boolean') throw httpErr('ERR-W03', 'hive.setAgentWebAccess needs webAccess (boolean)', 400);
    return departmentsChanged(core.hive.setAgentWebAccess(needStr(p.agentId) ?? '', p.webAccess), core, broadcast);
  });
  h.set('hive.setArchived', (_p, core) => core.hive.setArchived(needStr(_p.id) ?? '', _p.archived === true));
  h.set('hive.log', (_p, core) => core.hive.logTail(typeof _p.n === 'number' ? _p.n : 200));
  h.set('hive.messages', (_p, core) => core.hive.voiceMessages(((_p.opts ?? {}) as Record<string, unknown>) as never));
  h.set('hive.agentDirectory', (_p, core) => {
    if (!core.hive.enabled()) return { godId: null, agents: [] };
    const reg = core.hive.registry();
    let snap: { usage: Array<{ agentId: string; input: number; output: number; cacheRead: number; cacheCreation: number }>; spans: Record<string, unknown[]> } = { usage: [], spans: {} };
    try { snap = core.telemetry.snapshot() as typeof snap; } catch { /* sin telemetría: directorio igual */ }
    const usageById = new Map(snap.usage.map((u) => [u.agentId, u]));
    return {
      godId: reg.godId,
      agents: Object.entries(reg.agents).map(([id, a]) => {
        const u = usageById.get(id);
        return { ...a, id, tokens: u ? u.input + u.output + u.cacheRead + u.cacheCreation : 0 };
      })
    };
  });
  h.set('hive.agentUsage', (p) => (needStr(p.cwd) ? readAgentUsage(needStr(p.cwd) as string) : null));
  h.set('hive.agentContext', (p, core) => {
    const id = needStr(p.id);
    if (!id) return null;
    try {
      const tp = core.hooks.transcriptPath(id);
      if (!tp) return null;
      return readContextTokens(tp) ?? 0;
    } catch {
      return null;
    }
  });
  h.set('hive.addTask', (_p, core) => ({ ok: core.hive.addTask((_p.task ?? {}) as never) }));
  h.set('hive.patchTask', (_p, core) => core.hive.patchTask(needStr(_p.id) ?? '', ((_p.patch ?? {}) as Record<string, unknown>) as never));
  h.set('hive.deleteTask', (_p, core) => core.hive.deleteTask(needStr(_p.id) ?? ''));
  h.set('hive.memoryWakeUp', (p, core) => core.memory.wakeUp(typeof p.wing === 'string' ? p.wing : undefined));
  h.set('hive.mineNow', (p, core) => { void core.memory.mineNow(); return { ok: true }; });
  h.set('hive.reflectNow', () => []);
  h.set('hive.textSearch', (p, core) => {
    const q = needStr(p.query);
    if (!q || !q.trim()) return { ok: false, results: [] };
    const root = core.hive.root();
    if (!root) return { ok: false, results: [] };
    const needle = q.toLowerCase();
    const targets: Array<{ path: string; source: string }> = [
      { path: join(root, 'board.md'), source: 'board.md' },
      { path: join(root, 'tasks.json'), source: 'tasks.json' }
    ];
    const agentsDir = join(root, 'agents');
    if (existsSync(agentsDir)) {
      for (const id of readdirSync(agentsDir)) {
        targets.push({ path: join(agentsDir, id, 'memory.md'), source: `${id}/memory.md` });
      }
    }
    const results: Array<{ source: string; excerpt: string }> = [];
    for (const t of targets) {
      try {
        const text = readFileSync(t.path, 'utf8');
        const idx = text.toLowerCase().indexOf(needle);
        if (idx >= 0 && results.length < 20) {
          results.push({ source: t.source, excerpt: text.slice(Math.max(0, idx - 80), idx + 200) });
        }
      } catch { /* archivo ausente: se salta */ }
    }
    return { ok: true, results };
  });
  // ── Control ──
  h.set('control.snapshot', (p, core) => {
    const id = needStr(p.id);
    return id ? core.control.snapshot(id) : null;
  });
  h.set('control.pause', (p, core) => {
    const id = needStr(p.id);
    if (!id) return null;
    core.control.pause(id, p.on === true);
    return core.control.snapshot(id);
  });
  h.set('control.autoDelivery', (p, core) => {
    const id = needStr(p.id);
    if (!id) return null;
    core.control.pauseAutoDelivery(id, p.paused === true);
    return core.control.snapshot(id);
  });
  h.set('control.resume', (p, core) => {
    const id = needStr(p.id);
    if (!id) return null;
    core.control.resume(id);
    return core.control.snapshot(id);
  });
  h.set('control.gateTool', (p, core) => {
    const id = needStr(p.id);
    const tool = needStr(p.tool);
    if (!id || !tool) return null;
    core.control.gateTool(id, tool, p.on === true);
    return core.control.snapshot(id);
  });
  h.set('control.steer', (p, core) => {
    const id = needStr(p.id);
    if (!id || typeof p.text !== 'string') return null;
    core.control.steer(id, p.text);
    return core.control.snapshot(id);
  });
  h.set('control.halt', (p, core) => {
    const id = needStr(p.id);
    if (!id) return null;
    core.control.halt(id);
    return core.control.snapshot(id);
  });
  h.set('control.setBreakerState', (_p, _core, broadcast) => {
    broadcast?.('control:breakerState', _p.state ?? null);
    return { ok: true };
  });
  // ── Historial ──
  h.set('history.add', (p, core) => {
    if (!core.persist || typeof p.agentId !== 'string' || typeof p.text !== 'string') {
      return { ok: false, error: 'invalid args' };
    }
    core.persist.addHistory({ agentId: p.agentId, cwd: typeof p.cwd === 'string' ? p.cwd : null, text: p.text });
    return { ok: true };
  });
  h.set('history.list', (p, core) => {
    if (!core.persist) return [];
    return core.persist.listHistory(
      typeof p.agentId === 'string' && p.agentId ? p.agentId : undefined,
      typeof p.limit === 'number' ? p.limit : undefined
    );
  });
  h.set('history.search', (p, core) => {
    if (!core.persist) return [];
    return core.persist.searchHistory(typeof p.query === 'string' ? p.query : '', typeof p.limit === 'number' ? p.limit : undefined);
  });
  // ── Herramientas / catálogos ──
  h.set('tools.status', (_p, core) => {
    const win = process.platform === 'win32';
    const mem = (() => { try { core.memory.resetBinCache(); return core.memory.status(); } catch { return null; } })();
    return toolCatalog().map((spec) => {
      const installCommand = win ? spec.install.win32 : spec.install.posix;
      if (spec.id === 'mempalace') {
        return {
          ...spec, installCommand,
          found: !!mem?.available, path: mem?.bin ?? null,
          detail: mem?.available ? (mem.initialized ? 'palace initialised' : 'installed — palace not built yet') : undefined
        };
      }
      if (!spec.bin) return { ...spec, installCommand, found: false, path: null };
      let path: string | null = null;
      try {
        const resolved = resolveCliCommand(spec.bin);
        if (resolved !== spec.bin && existsSync(resolved)) path = resolved;
      } catch { /* un probe nunca tumba el panel */ }
      return { ...spec, installCommand, found: !!path, path };
    });
  });
  h.set('hero.payload', () => loadHero(join(app.getPath('userData'), 'hero.json'), { force: false }));
  h.set('models.catalog', () => loadModelCatalog(join(app.getPath('userData'), 'model-catalog.json'), { force: false }));
  h.set('skills.local', (p) => {
    const cfg = readConfig();
    const cwds = [...(typeof p.cwd === 'string' && p.cwd ? [p.cwd] : []), ...(cfg.registeredRepos ?? [])];
    try {
      return listLocalSkills({ cwds, bundledDir: null });
    } catch (e) {
      console.error('[skills] local scan failed:', e);
      return [];
    }
  });
  h.set('skills.catalog', () => loadCatalog(join(app.getPath('userData'), 'skill-catalog.json'), { force: false }));
  h.set('skills.install', () => ({ ok: false, error: 'web: installs disabled' }));
  h.set('skills.uninstall', () => ({ ok: false, error: 'web: uninstalls disabled' }));
  // ── Triggers / org / webhooks / historial ──
  h.set('triggers.getContext', () => readConfig().contextTrigger ?? null);
  h.set('triggers.setContext', (p) => {
    const cur = readConfig().contextTrigger ?? {};
    const next = { ...cur, ...((p.trigger ?? {}) as Record<string, unknown>) };
    return writeConfig({ contextTrigger: next as HarnessConfig['contextTrigger'] }).contextTrigger ?? null;
  });
  h.set('org.getTrigger', () => readConfig().orgTrigger ?? DEFAULT_ORG_TRIGGER);
  h.set('org.setTrigger', (p) => writeConfig({ orgTrigger: (p.trigger ?? {}) as HarnessConfig['orgTrigger'] }).orgTrigger ?? null);
  h.set('webhooks.list', () => readConfig().webhookTriggers ?? []);
  h.set('webhooks.save', (p) => {
    const incoming = (Array.isArray(p.triggers) ? p.triggers : []) as WebhookTrigger[];
    const list = incoming.filter((t) => t && typeof t.id === 'string' && t.id.trim());
    writeConfig({ webhookTriggers: list });
    return list;
  });
  h.set('webhooks.delete', (p) => {
    const id = needStr(p.id) ?? '';
    const list = (readConfig().webhookTriggers ?? []).filter((t) => t.id !== id);
    writeConfig({ webhookTriggers: list });
    return list;
  });
  h.set('webhooks.generateSecret', () => randomBytes(32).toString('hex'));
  h.set('webhooks.status', () => ({ running: false, url: undefined, endpoints: [] }));
  h.set('triggerHistory.list', () => { try { return listTriggerHistory(); } catch { return []; } });
  h.set('triggerHistory.decide', () => ({ ok: true }));
  h.set('triggerHistory.clear', () => ({ ok: true }));
  // ── Knowledge ──
  h.set('kg.status', () => knowledge.status());
  h.set('kg.list', () => knowledge.list());
  h.set('kg.search', (p) => {
    if (typeof p.query !== 'string' || !p.query.trim()) return [];
    return knowledge.search(p.query, typeof p.limit === 'number' ? p.limit : undefined);
  });
  h.set('kg.get', (p) => (typeof p.id === 'string' && p.id ? knowledge.get(p.id) : null));
  h.set('kg.remove', (p) => ({ ok: typeof p.id === 'string' && !!p.id && knowledge.remove(p.id as string) }));
  // ── Integraciones: lista redacted real; mutaciones siempre denegadas en web ──
  h.set('integrations.list', () => { try { return listRecordsRedacted(); } catch { return []; } });
  h.set('integrations.templates', () => INTEGRATION_TEMPLATES);
  h.set('integrations.upsert', () => ({ ok: false, error: 'web: read-only' }));
  h.set('integrations.setSecret', () => ({ ok: false, error: 'web: read-only' }));
  h.set('integrations.remove', () => ({ ok: false, error: 'web: read-only' }));
  h.set('integrations.test', () => ({ ok: false, error: 'web: read-only' }));
  h.set('providerKey.has', () => false);
  h.set('providerKey.set', () => ({ ok: false, error: 'web: read-only' }));
  h.set('providerKey.clear', () => ({ ok: false, error: 'web: read-only' }));
  // ── Slack / GitHub: lectura segura; control e ingress por sus vías ──
  h.set('slack.status', () => ({ running: false }));
  h.set('slack.start', () => ({ ok: false, error: 'web: managed on host' }));
  h.set('slack.stop', () => ({ ok: false, error: 'web: managed on host' }));
  h.set('slack.reply', () => ({ ok: false, error: 'web: managed on host' }));
  h.set('slack.replyScriptPath', () => '');
  h.set('slack.setConfig', () => ({ ok: false, error: 'web: managed on host' }));
  h.set('github.issues', () => ({ ok: false, error: 'web: gh CLI not wired' }));
  h.set('github.ciRuns', () => ({ ok: false, error: 'web: gh CLI not wired' }));
  // ── App / roster ──
  h.set('app.info', () => ({ version: app.getVersion(), changelog: '' }));
  h.set('roster.write', (_p, core) => core.roster.write(_p.snap ?? null));
  return h;
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function httpErr(code: CthError['code'], message: string, http: number): CthError {
  return { code, message, http };
}

async function dispatch(
  method: string,
  params: Record<string, unknown>,
  core: CoreServices,
  handlers: Map<string, Handler>,
  broadcast: PushEmit
): Promise<{ data?: unknown; error?: CthError }> {
  const fn = handlers.get(method);
  if (!fn) {
    if (WEB_ELECTRON_ONLY.includes(method)) {
      return { error: err('ERR-W06', `method ${method} is Electron-only`, 501) };
    }
    const known = WEB_V1_INVOKE.some((d) => d.method === method);
    if (!known) return { error: err('ERR-W03', `unknown method ${method}`, 400) };
    return { error: err('ERR-W05', `method ${method} has no web handler yet`, 500) };
  }
  try {
    const data = await fn(params, core, broadcast);
    return { data: data === undefined ? null : data };
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e && 'http' in e) {
      return { error: e as CthError };
    }
    return { error: err('ERR-W05', e instanceof Error ? e.message : String(e), 500) };
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf'
};

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://x');
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (rel === '') rel = 'index.html';
  const file = resolve(join(staticRoot, rel));
  // Contención: nunca servir fuera de staticRoot.
  if (!file.startsWith(staticRoot)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  const fallback = join(staticRoot, 'index.html');
  const target = existsSync(file) && statSync(file).isFile() ? file : fallback;
  if (!existsSync(target)) {
    // Sin build de renderer (backend puro): JSON informativo, no 404 seco.
    const body = JSON.stringify({
      ok: true,
      mode: 'web',
      version: app.getVersion(),
      ws: WS_PATH,
      note: 'renderer not built; WS API live'
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
    return;
  }
  try {
    const data = readFileSync(target);
    const headers: Record<string, string> = { 'content-type': MIME[extname(target)] ?? 'application/octet-stream' };
    if (target.endsWith('.html')) headers['cache-control'] = 'no-store';
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    res.writeHead(500).end('read error');
  }
}

export interface RunningServer {
  server: Server;
  sockets: Set<WebSocket>;
  core: CoreServices;
  broadcast: (channel: string, payload: unknown) => void;
  close: () => Promise<void>;
  port: number;
}

export async function startWebServer(opts?: {
  port?: number;
  host?: string;
  token?: string;
}): Promise<RunningServer> {
  const token = opts?.token ?? expectedToken();
  if (!token) {
    throw new Error('WEB_TOKEN is required (refusing to serve unauthenticated)');
  }
  if (opts?.token) process.env.WEB_TOKEN = opts.token;
  // Refuse to start with an invalid MAX_CONCURRENT_AGENT_PROCESSES (BE-005).
  const slotOptions = readSlotOptions(process.env);

  const sockets = new Set<WebSocket>();
  const broadcast: PushEmit = (channel, payload) => {
    if (!matchesPush(channel)) return;
    const evt: CthEvent = { channel, payload };
    const body = JSON.stringify(evt);
    for (const ws of sockets) {
      if (ws.readyState === 1) {
        try { ws.send(body); } catch { /* cliente caído: se limpia en close */ }
      }
    }
  };

  // D19: check the read-only setting once at boot, so a typo stops the server
  // instead of every agent spawn failing later.
  sandboxSpawn('god', 'true', [], '/');
  identityEngine('god', 'opencode');
  if (process.env.RESET_AGENTES_MOTOR?.trim()) {
    console.log(`[reset] contract agents engine: ${process.env.RESET_AGENTES_MOTOR.trim()}`);
  }
  if (process.env.RESET_AGENTES_SOLO_LECTURA?.trim()) {
    console.log(`[reset] contract agents run with read-only: ${process.env.RESET_AGENTES_SOLO_LECTURA.trim()}`);
  }
  const core = createCore(broadcast);
  startCore(core);
  const slots = startSlots(core, broadcast, slotOptions);
  const trabajos = await startJobGate(core, slots);
  // missions.save avisa como en Electron (syncMissions → send('missions:updated')).
  const rawBroadcast = broadcast;

  const handlers = buildHandlers();
  // Envoltorio: solo missions.save necesita emitir post-escritura.
  const missionsSave = handlers.get('missions.save');
  if (missionsSave) {
    handlers.set('missions.save', async (p, c) => {
      const r = (await missionsSave(p, c)) as { ok: boolean; error?: string };
      if (r?.ok) rawBroadcast('missions:updated', {});
      return r;
    });
  }

  // Slack reutilizado en su propio puerto (como en Electron); sus mensajes
  // entran al floor por WS en vez de por liveWebContents().
  let slackServer: SlackWebhookServer | null = null;
  try {
    const cfg = readConfig();
    if (cfg.slackEnabled && cfg.slackSigningSecret) {
      slackServer = new SlackWebhookServer({
        port: cfg.slackPort && cfg.slackPort > 0 ? cfg.slackPort : 3847,
        signingSecret: cfg.slackSigningSecret,
        channelId: cfg.slackChannelId,
        onMessage: (m) => {
          rawBroadcast('slack:incomingMessage', {
            text: m.text,
            channel: m.channel,
            ts: m.ts,
            thread_ts: m.thread_ts
          });
        }
      });
      const r = await slackServer.start();
      if (!r.ok) {
        console.error('[web] slack failed:', r.error);
        slackServer = null;
      } else {
        console.log('[web] slack listening', r.url ? `(tunnel: ${r.url})` : '(no tunnel)');
      }
    }
  } catch (e) {
    console.error('[web] slack bootstrap failed:', e instanceof Error ? e.message : String(e));
  }

  const server = createServer((req, res) => {
    // Public job gate (BE-003): no WEB_TOKEN, mounted before the token check and the static fallback.
    if (trabajos && trabajos(req, res)) return;
    const url = new URL(req.url ?? '/', 'http://x');
    if (req.method === 'GET' && url.pathname === '/healthz') {
      const body = JSON.stringify({
        ok: true,
        mode: 'web',
        version: app.getVersion(),
        pty: core.ptyAvailable,
        hive: core.hive.enabled()
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(body);
      return;
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/agentes' || !url.pathname.startsWith('/cth'))) {
      if (url.pathname === '/agentes') {
        const agentesFile = join(staticRoot, 'agentes.html');
        if (existsSync(agentesFile)) {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(readFileSync(agentesFile));
          return;
        }
      }
      serveStatic(req, res);
      return;
    }
    // Cualquier otra ruta HTTP exige auth (el WS vive en upgrade, abajo).
    const a = checkAuth(req as IncomingMessage);
    if (!a.ok) {
      writeJsonError(res, a.error!);
      return;
    }
    const body = JSON.stringify({ ok: true, mode: 'web', ws: WS_PATH });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    // The public hostname serves only /app, /api/trabajos and /resultados: the
    // console's WebSocket is refused there before the token is looked at.
    if (url.pathname !== WS_PATH || pideHostPublico(req, process.env.RESET_HOST_PUBLICO)) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const a = checkAuth(req);
    if (!a.ok) {
      const body = JSON.stringify({ ok: false, error: a.error });
      socket.write(
        `HTTP/1.1 ${a.error!.http} ${a.error!.code}\r\n` +
          'Content-Type: application/json\r\n' +
          `Content-Length: ${Buffer.byteLength(body)}\r\n` +
          'Connection: close\r\n\r\n' +
          body
      );
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws);
      ws.on('close', () => { sockets.delete(ws); });
      ws.on('message', (raw) => {
        void (async () => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(String(raw)) as unknown;
          } catch {
            const r: CthResponse = {
              id: 'unknown',
              ok: false,
              error: err('ERR-W03', 'invalid JSON envelope', 400)
            };
            try { ws.send(JSON.stringify(r)); } catch { /* noop */ }
            return;
          }
          const msg =
            parsed && typeof parsed === 'object'
              ? (parsed as { id?: unknown; method?: unknown; params?: unknown })
              : null;
          if (!msg || typeof msg.id !== 'string' || typeof msg.method !== 'string') {
            const r: CthResponse = {
              id: typeof msg?.id === 'string' ? (msg.id as string) : 'unknown',
              ok: false,
              error: err('ERR-W03', 'envelope needs {id,method,params}', 400)
            };
            try { ws.send(JSON.stringify(r)); } catch { /* noop */ }
            return;
          }
          const params =
            msg.params && typeof msg.params === 'object'
              ? (msg.params as Record<string, unknown>)
              : {};
          const out = await dispatch(msg.method, params, core, handlers, broadcast);
          const r: CthResponse = out.error
            ? { id: msg.id, ok: false, error: out.error }
            : { id: msg.id, ok: true, data: out.data };
          try { ws.send(JSON.stringify(r)); } catch { /* noop */ }
        })();
      });
    });
  });

  const bind = {
    host: opts?.host ?? resolveWebBind().host,
    port: opts?.port ?? resolveWebBind().port
  };
  await new Promise<void>((resolveP, rejectP) => {
    server.once('error', rejectP);
    server.listen(bind.port, bind.host, () => {
      server.off('error', rejectP);
      resolveP();
    });
  });
  const addr = server.address();
  const port = addr && typeof addr === 'object' ? addr.port : bind.port;
  console.log(`[web] listening on ${bind.host}:${port} (tailnet single-user)`);

  const close = async (): Promise<void> => {
    for (const ws of sockets) {
      try { ws.close(); } catch { /* noop */ }
    }
    sockets.clear();
    try { slackServer?.stop(); } catch { /* noop */ }
    if (slots) clearInterval(slots.timer);
    core.stop();
    await new Promise<void>((r) => server.close(() => r()));
  };
  return { server, sockets, core, broadcast, close, port };
}

// Entry CLI: `WEB_PORT=8888 WEB_TOKEN=... node out/web/main/server.js`
const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('/server.js') || process.argv[1].endsWith('\\server.js'));
if (invokedDirectly) {
  startWebServer().catch((e) => {
    console.error('[web] fatal:', e instanceof Error ? e.message : String(e));
    process.exit(2);
  });
  const shutdown = (): void => {
    // El close real lo hace el test/PM2; aquí basta con salir limpio.
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
