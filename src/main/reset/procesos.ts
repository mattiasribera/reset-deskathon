/**
 * Process Manager and scheduler for the web server (BE-005).
 *
 * The server never runs more than `max` agent terminals at once, counting god,
 * department heads and specialists. An identity (its hive registration,
 * identity.md and memory.md) outlives its process: an idle agent is put to sleep
 * (its terminal is killed, its slot freed) and relaunched when new mail arrives
 * and a slot is free. Spec: vault planificacion_completa/08_runtime/OCHO_SLOTS.md.
 *
 * Everything that touches the hive, the PTYs or the clock is injected, so this
 * module has no Electron or node-pty import and the rules are unit-tested with
 * fakes (test/reset-procesos.test.cjs). server.ts supplies the real adapters.
 */

import { dirSecretos } from './secretos';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

export type Role = 'god' | 'jefe' | 'especialista';

export interface Identity { id: string; role: Role }

export interface SlotOccupant { slot: number; identity: string; role: Role; since: string }

export interface SlotQueued { identity: string; role: Role; since: string }
export interface SlotState { used: number; max: number; occupants: SlotOccupant[]; queued: SlotQueued[] }

export type ReleaseReason = 'done' | 'exited' | 'timeout' | 'manual';

export type SlotChange =
  | { kind: 'taken'; identity: string; role: Role; slot: number }
  | { kind: 'released'; identity: string; role: Role; slot: number; reason: ReleaseReason }
  | { kind: 'launch-failed'; identity: string; role: Role; slot: number; error: string };

export interface ProcessDeps {
  now(): number;
  /** Every identity that may hold a process (the hive registry, minus the
   *  send-only assistant). */
  identities(): Identity[];
  /** When the newest unread message in the identity's inbox/ arrived (ms), or
   *  undefined when the inbox is empty. */
  mailAt(id: string): number | undefined;
  /** True when the identity posted an `act:"done"` message after `since`. */
  signaledDone(id: string, since: number): boolean;
  /** Milliseconds since its terminal last printed; undefined = no live terminal. */
  idleMs(id: string): number | undefined;
  /** Start the identity's terminal. Called only while it holds a slot. */
  launch(id: string): Promise<{ ok: boolean; error?: string }>;
  /** Kill the identity's terminal and its whole process group. */
  kill(id: string): void;
  /** Mail god (used when an activation hits its time cap). */
  tellGod(subject: string, body: string): void;
  /** Called after every slot change, with the state after the change. */
  emit(state: SlotState, change: SlotChange): void;
}

export interface SlotOptions {
  /** MAX_CONCURRENT_AGENT_PROCESSES */
  max: number;
  /** RESET_IDLE_SEGUNDOS, in ms: quiet time before a finished agent is put to sleep. */
  idleMs: number;
  /** RESET_TIMEOUT_ACTIVACION_MIN, in ms: hard cap for one activation. */
  activationCapMs: number;
}

/** Every 2 minutes of waiting raises a queued identity one priority level. */
const AGING_MS = 120_000;
/** A failed or timed-out identity is not relaunched for this long, so a broken
 *  CLI or a looping agent cannot spin every tick. */
const RETRY_AFTER_MS = 60_000;
/** A terminal that keeps dying on every relaunch tells god once per this span,
 *  not once per relaunch. */
const EXIT_NOTICE_EVERY_MS = 10 * 60_000;
const BASE_PRIORITY: Record<Role, number> = { god: 0, jefe: 1, especialista: 2 };

/** Reads the slot settings. Throws (and the server refuses to start) when the
 *  maximum is not an integer between 1 and 16. */
export function readSlotOptions(env: Record<string, string | undefined>): SlotOptions {
  const int = (name: string, fallback: number, min: number, max: number): number => {
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') return fallback;
    const n = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
    if (!Number.isInteger(n) || n < min || n > max) {
      throw new Error(`${name} must be an integer between ${min} and ${max} (got "${raw}")`);
    }
    return n;
  };
  return {
    max: int('MAX_CONCURRENT_AGENT_PROCESSES', 8, 1, 16),
    idleMs: int('RESET_IDLE_SEGUNDOS', 45, 1, 86_400) * 1000,
    activationCapMs: int('RESET_TIMEOUT_ACTIVACION_MIN', 15, 1, 1440) * 60_000
  };
}

/**
 * The mission identities of the contract, with the department key that mission
 * events use. Mirrors IDENTIDADES in reset/contratos/esquemas.mjs (owned by
 * Samuel); a test fails if the two drift apart.
 */
export const CONTRACT_IDENTITIES: Readonly<Record<string, { role: Role; agente: string }>> = Object.freeze({
  god: { role: 'god', agente: 'ceo' },
  'jefe-mercado': { role: 'jefe', agente: 'mercado' },
  'investigador-mercado': { role: 'especialista', agente: 'mercado' },
  'analista-consumidor': { role: 'especialista', agente: 'mercado' },
  'analista-tendencias': { role: 'especialista', agente: 'mercado' },
  'analista-resenas': { role: 'especialista', agente: 'mercado' },
  'jefe-finanzas': { role: 'jefe', agente: 'finanzas' },
  'especialista-precios': { role: 'especialista', agente: 'finanzas' },
  'analista-costos': { role: 'especialista', agente: 'finanzas' },
  'analista-presupuesto-publicitario': { role: 'especialista', agente: 'finanzas' },
  'analista-escenarios': { role: 'especialista', agente: 'finanzas' },
  'jefe-creatividad': { role: 'jefe', agente: 'creativo' },
  'productor-audiovisual': { role: 'especialista', agente: 'creativo' },
  guionista: { role: 'especialista', agente: 'creativo' },
  copywriter: { role: 'especialista', agente: 'creativo' },
  'director-arte': { role: 'especialista', agente: 'creativo' },
  'jefe-tecnologia': { role: 'jefe', agente: 'tecnologia' },
  'generador-landing': { role: 'especialista', agente: 'tecnologia' },
  'arquitecto-web': { role: 'especialista', agente: 'tecnologia' },
  'redactor-web-seo': { role: 'especialista', agente: 'tecnologia' },
  'especialista-integraciones': { role: 'especialista', agente: 'tecnologia' },
  'revisor-codigo': { role: 'especialista', agente: 'tecnologia' },
  'qa-web': { role: 'especialista', agente: 'tecnologia' }
});

/** Role of a hive agent: a contract id wins, then god, then a department director. */
/** Working folder for an agent terminal. The contract identities always run in
 *  RESET_AGENTES_CWD when it is set (the repo root: their instructions and
 *  `node reset/herramientas/…` are relative to it), whoever starts them, so the
 *  UI's default folder cannot send GOD somewhere it cannot read its instructions.
 *  Any other agent keeps the folder it was given. */
export function identityCwd(id: string, requested: string, env: NodeJS.ProcessEnv = process.env): string {
  const fixed = env.RESET_AGENTES_CWD?.trim();
  if (!fixed || !isAbsolute(fixed) || !Object.hasOwn(CONTRACT_IDENTITIES, id)) return requested;
  return fixed;
}

/** Engine of a contract identity. RESET_AGENTES_MOTOR is a comma list: a bare
 *  engine is the default for every contract identity, `<id>=<engine>` sets one
 *  (e.g. `pi,god=opencode`). Engines: pi, opencode. Unset: the registered
 *  provider. Any other agent always keeps its own. A bad value throws. */
export const IDENTITY_ENGINES = ['pi', 'opencode'] as const;
export function identityEngine(id: string, provider: string, env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.RESET_AGENTES_MOTOR?.trim();
  if (!raw) return provider;
  const bad = (why: string): never => {
    throw new Error(`RESET_AGENTES_MOTOR: ${why} (got "${raw}"; use e.g. "pi" or "pi,god=opencode")`);
  };
  const isEngine = (e: string) => (IDENTITY_ENGINES as readonly string[]).includes(e);
  let fallback: string | undefined;
  const perId: Record<string, string> = {};
  for (const part of raw.split(',').map((p) => p.trim()).filter(Boolean)) {
    const eq = part.indexOf('=');
    if (eq < 0) {
      if (!isEngine(part)) bad(`unknown engine ${part}`);
      if (fallback) bad('more than one default engine');
      fallback = part;
      continue;
    }
    const who = part.slice(0, eq).trim();
    const engine = part.slice(eq + 1).trim();
    if (!Object.hasOwn(CONTRACT_IDENTITIES, who)) bad(`unknown identity ${who}`);
    if (!isEngine(engine)) bad(`unknown engine "${engine}" for ${who}`);
    perId[who] = engine;
  }
  if (!Object.hasOwn(CONTRACT_IDENTITIES, id)) return provider;
  return perId[id] ?? fallback ?? provider;
}

/** D19: folders the contract identities may read but never write.
 *  RESET_AGENTES_SOLO_LECTURA is a `:`-separated list of absolute folders (the
 *  repo they run in, at least). The agent then runs under bubblewrap with those
 *  folders bind-mounted read-only, so no tool (edit, bash, sed -i) can change
 *  them; everything else, the mission folder and the hive included, stays as is.
 *  The server secrets folder (secretos.ts) is covered with an empty tmpfs:
 *  the agents run as the server's OS user, so file modes cannot keep them out.
 *  Unset: no change. A bad value or a missing bwrap throws: the agent is not
 *  started rather than started unprotected. */
export function sandboxSpawn(
  id: string,
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
  /** D26: the hive. Without it the hive is left as is. */
  hive?: { root: string; isGod: boolean }
): { command: string; args: string[] } {
  const raw = env.RESET_AGENTES_SOLO_LECTURA?.trim();
  if (!raw) return { command, args };
  const folders = raw.split(':').map((f) => f.trim()).filter(Boolean).map((f) => f.replace(/\/+$/, ''));
  for (const f of folders) {
    if (!isAbsolute(f) || f === '') {
      throw new Error(`RESET_AGENTES_SOLO_LECTURA must list absolute folders other than / (got "${raw}")`);
    }
  }
  const bwrap = env.RESET_BWRAP?.trim() || '/usr/bin/bwrap';
  if (!exists(bwrap)) {
    throw new Error(`RESET_AGENTES_SOLO_LECTURA is set but bwrap was not found at ${bwrap}; the agent ${id} is not started unprotected`);
  }
  if (!Object.hasOwn(CONTRACT_IDENTITIES, id)) {
    // Other agents keep their write access, but the server secrets (OAuth
    // clients, session key, user tokens) are hidden from every agent.
    const [exe0, ...extra0] = command.trim().split(/\s+/);
    return { command: bwrap, args: ['--dev-bind', '/', '/', '--tmpfs', dirSecretos(env), '--die-with-parent', '--chdir', cwd, '--', exe0, ...extra0, ...args] };
  }
  // D26: Pi has no per-folder permissions. Except for GOD, the hive is
  // read-only and only the agent's own folder (inbox, outbox, memory) is
  // writable, so no identity can write another's mailbox or spawn-requests/.
  const hiveBinds: string[] = [];
  if (hive && !hive.isGod) {
    const root = hive.root.replace(/\/+$/, '');
    if (!isAbsolute(root) || root === '') throw new Error(`the hive root must be an absolute folder (got "${hive.root}")`);
    const own = `${root}/agents/${id}`;
    hiveBinds.push('--ro-bind', root, root, '--bind', own, own);
  }
  const [exe, ...extra] = command.trim().split(/\s+/);
  return {
    command: bwrap,
    args: [
      '--dev-bind', '/', '/',
      ...folders.flatMap((f) => ['--ro-bind', f, f]),
      ...hiveBinds,
      // Last, so no bind of a parent folder can expose the secrets again.
      '--tmpfs', dirSecretos(env),
      '--die-with-parent', '--chdir', cwd,
      '--', exe, ...extra, ...args
    ]
  };
}

export function roleOf(agent: { id: string; isGod?: boolean; isDirector?: boolean }): Role {
  const known = CONTRACT_IDENTITIES[agent.id];
  if (known) return known.role;
  if (agent.isGod) return 'god';
  if (agent.isDirector) return 'jefe';
  return 'especialista';
}

export class ProcessManager {
  private readonly occupants = new Map<string, { slot: number; role: Role; since: number }>();
  private readonly queue = new Map<string, { role: Role; since: number }>();
  private readonly cooldownUntil = new Map<string, number>();
  /** When god was last told that this identity's terminal died mid-task. */
  private readonly exitNoticeAt = new Map<string, number>();
  /** When the last finished activation of each identity started. Mail older
   *  than that was in its inbox at boot, so it was seen; only newer mail (which
   *  may have arrived while it worked) wakes it again. */
  private readonly sleptAt = new Map<string, number>();
  private ticking = false;

  constructor(private readonly deps: ProcessDeps, readonly options: SlotOptions) {}

  state(): SlotState {
    const occupants = [...this.occupants.entries()]
      .map(([identity, o]) => ({ slot: o.slot, identity, role: o.role, since: new Date(o.since).toISOString() }))
      .sort((a, b) => a.slot - b.slot);
    const queued = this.queued().map((identity) => {
      const e = this.queue.get(identity)!;
      return { identity, role: e.role, since: new Date(e.since).toISOString() };
    });
    return { used: occupants.length, max: this.options.max, occupants, queued };
  }

  slotOf(id: string): number | null {
    return this.occupants.get(id)?.slot ?? null;
  }

  /** Ids waiting for a slot, in the order they will get one. */
  queued(): string[] {
    const now = this.deps.now();
    const level = (e: { role: Role; since: number }): number =>
      Math.max(0, BASE_PRIORITY[e.role] - Math.floor((now - e.since) / AGING_MS));
    return [...this.queue.entries()]
      .sort(([, a], [, b]) => level(a) - level(b) || a.since - b.since)
      .map(([id]) => id);
  }

  /** Ask for a slot for this identity; it is launched by the next tick that has one. */
  request(id: string, role: Role): void {
    if (this.occupants.has(id) || this.queue.has(id)) return;
    this.queue.set(id, { role, since: this.deps.now() });
  }

  /**
   * Grant a slot, or null when none is free. An identity that already holds one
   * gets the same slot back (never a second process). While god sleeps with mail,
   * the last free slot is kept for god.
   */
  acquireSlot(id: string, role: Role): number | null {
    const held = this.occupants.get(id);
    if (held) return held.slot;
    const free = this.options.max - this.occupants.size;
    if (free <= 0) return null;
    if (role !== 'god' && free === 1 && this.godWaiting()) return null;
    const used = new Set([...this.occupants.values()].map((o) => o.slot));
    let slot = 1;
    while (used.has(slot)) slot++;
    this.occupants.set(id, { slot, role, since: this.deps.now() });
    this.queue.delete(id);
    this.deps.emit(this.state(), { kind: 'taken', identity: id, role, slot });
    return slot;
  }

  /** Free the identity's slot. Does not kill: callers kill first when needed. */
  releaseSlot(id: string, reason: ReleaseReason = 'manual'): void {
    const o = this.occupants.get(id);
    if (!o) return;
    this.occupants.delete(id);
    this.deps.emit(this.state(), { kind: 'released', identity: id, role: o.role, slot: o.slot, reason });
  }

  /** One scheduler pass: put finished agents to sleep, enforce the time cap, then
   *  hand free slots to the queue. Release runs first so a freed slot is reused
   *  in the same pass. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      this.releaseFinished();
      this.enqueueSleepersWithMail();
      await this.launchQueued();
    } finally {
      this.ticking = false;
    }
  }

  private releaseFinished(): void {
    const now = this.deps.now();
    for (const [id, o] of [...this.occupants]) {
      const idle = this.deps.idleMs(id);
      if (idle === undefined) {
        // The terminal exited on its own (or never started): free the slot, and
        // back off so a CLI that dies at boot cannot be relaunched every tick.
        const delivered = this.deps.signaledDone(id, o.since);
        this.releaseSlot(id, 'exited');
        this.cooldownUntil.set(id, now + RETRY_AFTER_MS);
        // Whoever waits on it (its head, god) sleeps until mail arrives: without
        // this notice a closed console stalls the mission until its time cap.
        if (o.role !== 'god' && !delivered && now - (this.exitNoticeAt.get(id) ?? -Infinity) >= EXIT_NOTICE_EVERY_MS) {
          this.exitNoticeAt.set(id, now);
          this.deps.tellGod(
            `[agente detenido: salida] ${id}`,
            `${id} se cerró sin avisar que terminó su tarea (no envió su resultado). Su memoria y sus archivos se conservan; `
              + 'vuelve a escribirle a su jefe o a él si debe continuar, o recorta el alcance.'
          );
        }
        continue;
      }
      // GOD coordinates the whole mission and already has a reserved slot: it is
      // never put to sleep for being idle or long-running (team decision
      // 2026-12-11). It frees its slot only when its terminal exits.
      if (o.role === 'god') continue;
      if (now - o.since > this.options.activationCapMs) {
        this.deps.kill(id);
        this.releaseSlot(id, 'timeout');
        this.cooldownUntil.set(id, now + RETRY_AFTER_MS);
        const minutes = Math.round(this.options.activationCapMs / 60_000);
        this.deps.tellGod(
          `[agente detenido: tiempo] ${id}`,
          `${id} trabajó más de ${minutes} minutos en una sola activación y se detuvo. Su memoria y sus archivos se conservan; vuelve a escribirle si debe continuar.`
        );
        continue;
      }
      const finished = this.deps.signaledDone(id, o.since) || this.deps.mailAt(id) === undefined;
      if (finished && idle > this.options.idleMs) {
        this.deps.kill(id);
        this.releaseSlot(id, 'done');
        this.sleptAt.set(id, o.since);
      }
    }
  }

  private enqueueSleepersWithMail(): void {
    const now = this.deps.now();
    for (const { id, role } of this.deps.identities()) {
      if (this.occupants.has(id) || this.queue.has(id)) continue;
      if (this.wantsSlot(id, now)) this.queue.set(id, { role, since: now });
    }
  }

  private async launchQueued(): Promise<void> {
    for (const id of this.queued()) {
      const entry = this.queue.get(id);
      if (!entry) continue;
      const slot = this.acquireSlot(id, entry.role);
      if (slot === null) continue;
      let res: { ok: boolean; error?: string };
      try {
        res = await this.deps.launch(id);
      } catch (e) {
        res = { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      if (res.ok && !this.occupants.has(id)) {
        // The slot was released (the terminal closed) while the launch was in
        // flight: the late process would run without a slot, so stop it.
        this.deps.kill(id);
        continue;
      }
      if (!res.ok) {
        this.occupants.delete(id);
        this.cooldownUntil.set(id, this.deps.now() + RETRY_AFTER_MS);
        this.deps.emit(this.state(), { kind: 'launch-failed', identity: id, role: entry.role, slot, error: res.error ?? 'unknown error' });
      }
    }
  }

  private godWaiting(): boolean {
    const now = this.deps.now();
    return this.deps.identities().some((i) => i.role === 'god' && !this.occupants.has(i.id) && this.wantsSlot(i.id, now));
  }

  /** A sleeping identity wants a slot when it has mail it has not seen and is
   *  not backing off. Shared by the queue and god's reservation. */
  private wantsSlot(id: string, now: number): boolean {
    if ((this.cooldownUntil.get(id) ?? 0) > now) return false;
    const mail = this.deps.mailAt(id);
    return mail !== undefined && mail > (this.sleptAt.get(id) ?? -Infinity);
  }
}

/** D09: does this unread mail give a sleeping identity a reason to take a slot?
 *  An `inform` that asks for no reply (GOD's MISSION_COMPLETED, for example)
 *  only gets archived, so it waits in the inbox until the agent wakes for real
 *  work. GOD wakes for everything: system notices reach it as `inform`.
 *  Unreadable mail still wakes, as before. */
/**
 * The identities the slot manager may launch, from the hive registry's agents.
 * The send-only assistant never runs. An archived agent stays down, except the
 * 23 contract identities: for them "archived" only means a console was closed or
 * a stale roster sync flipped the flag, and skipping them stalls every mission
 * that delegates to them (trb_6yrkcpy68z waited 45 minutes on investigador-mercado).
 */
export function slotIdentities(
  agents: Record<string, { isAssistant?: boolean; archived?: boolean; isGod?: boolean; isDirector?: boolean }>
): Identity[] {
  return Object.entries(agents)
    .filter(([id, a]) => !a.isAssistant && (!a.archived || Object.hasOwn(CONTRACT_IDENTITIES, id)))
    .map(([id, a]) => ({ id, role: roleOf({ id, isGod: a.isGod, isDirector: a.isDirector }) }));
}

export function mailWakes(mail: { act?: unknown; requires_reply?: unknown } | null | undefined, isGod: boolean): boolean {
  if (isGod || !mail) return true;
  return !(mail.act === 'inform' && mail.requires_reply !== true);
}

export interface ParsedSpawnRequest {
  id: string;
  objective: string;
  cwd: string;
  name?: string;
  provider?: string;
  command?: string;
  departmentId?: string;
  isDirector?: boolean;
}

/** Parse a HIVE_ROOT/spawn-requests/<file>.json written by god. Same fields as the
 *  desktop SpawnRequest (index.ts), plus the department of the new identity. */
export function parseSpawnRequest(raw: string, fileName: string): ParsedSpawnRequest | { error: string } {
  let r: Record<string, unknown>;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: 'unparseable request' };
    r = v as Record<string, unknown>;
  } catch {
    return { error: 'unparseable request' };
  }
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const objective = str(r.objective);
  if (!objective) return { error: 'missing "objective"' };
  const cwd = str(r.cwd);
  if (!cwd) return { error: 'missing "cwd"' };
  const id = (str(r.id) ?? fileName.replace(/\.json$/i, '')).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 48);
  return {
    id,
    objective,
    cwd,
    ...(str(r.name) ? { name: str(r.name) } : {}),
    ...(str(r.provider) ? { provider: str(r.provider) } : {}),
    ...(str(r.command) ? { command: str(r.command) } : {}),
    ...(str(r.departmentId) ? { departmentId: str(r.departmentId) } : {}),
    ...(r.isDirector === true ? { isDirector: true } : {})
  };
}

/** The mission folder an activation works on: the first absolute path ending in
 *  a `trb_` id that the identity's mail names, inside the missions root. */
export function missionFromMail(bodies: string[], missionsRoot: string): string | null {
  const root = resolve(missionsRoot);
  const re = /(\/[^\s"'`<>()]*\/trb_[a-z0-9]{10})(?![a-z0-9])/g;
  for (const body of bodies) {
    for (const m of body.matchAll(re)) {
      const dir = resolve(m[1]);
      const rel = relative(root, dir);
      if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return dir;
    }
  }
  return null;
}

/** Mission of an activation from the agent's unread inbox. The mail that wakes
 *  the agent (mailWakes) comes first, newest first; then the rest, newest first.
 *  An older inform that never woke the agent must not decide the mission. */
export function missionFromInbox(
  mails: Array<{ act?: unknown; requires_reply?: unknown; created_at?: unknown; body?: unknown }>,
  missionsRoot: string,
  isGod: boolean
): string | null {
  const ts = (m: { created_at?: unknown }): string => (typeof m.created_at === 'string' ? m.created_at : '');
  const ordered = [...mails].sort((a, b) => {
    const wa = mailWakes(a, isGod) ? 0 : 1;
    const wb = mailWakes(b, isGod) ? 0 : 1;
    return wa - wb || ts(b).localeCompare(ts(a));
  });
  return missionFromMail(ordered.map((m) => (typeof m.body === 'string' ? m.body : '')), missionsRoot);
}

/** The eventos.jsonl line for a slot change (§4 plus identidad, rol and slot from
 *  §10), or null for identities outside the contract (they have no `agente` key). */
export function slotEvent(change: SlotChange, at: Date): Record<string, unknown> | null {
  const known = CONTRACT_IDENTITIES[change.identity];
  if (!known) return null;
  let estado: string;
  let mensaje: string;
  if (change.kind === 'taken') {
    estado = 'trabajando';
    mensaje = `Tomó el slot ${change.slot}`;
  } else if (change.kind === 'launch-failed') {
    estado = 'error';
    mensaje = `No pudo arrancar en el slot ${change.slot}`;
  } else if (change.reason === 'timeout') {
    estado = 'error';
    mensaje = `Se detuvo por tiempo y liberó el slot ${change.slot}`;
  } else {
    estado = 'listo';
    mensaje = `Liberó el slot ${change.slot}`;
  }
  return {
    agente: known.agente,
    identidad: change.identity,
    rol: change.role,
    slot: change.slot,
    estado,
    mensaje,
    ts: at.toISOString(),
    artefacto: null
  };
}

// — BE-009 (D32): one agent memory per company —
// memory.md was one file per identity shared by every company, so client data
// (competitors, prices) leaked from one company's mission into another's. The
// ProcessManager now swaps memory.md when it activates an identity for a
// mission and saves it when the identity sleeps:
//   memorias/<empresa_id>.md  — that company's memory for this identity
//   lecciones.md              — client-free lessons, shown to every company
// With RESET_MISIONES_ACTIVAS=1 only one company is active at a time. With
// more, two missions could share an identity: that needs one folder per
// company (after the hackathon).

const COMPANY_TAG = /^<!-- empresa: ([A-Za-z0-9][A-Za-z0-9_-]{0,63}) -->\n?/;
// cargar-organizacion pins this as the first line (reset/agentes/README.md):
// it is the identity's own, so it stays first for every company.
const POINTER = /^Mis instrucciones: [^\n]*\n+/;
const LESSONS_START = '<!-- lecciones: inicio (no edites; vienen de lecciones.md) -->';
const LESSONS_END = '<!-- lecciones: fin -->';
const SAFE_COMPANY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The empresa_id of a mission folder (its pedido.json), or null. */
export function companyOfMission(missionDir: string | null | undefined): string | null {
  if (!missionDir) return null;
  try {
    const id = (JSON.parse(readFileSync(join(missionDir, 'pedido.json'), 'utf8')) as { empresa_id?: unknown }).empresa_id;
    return typeof id === 'string' && SAFE_COMPANY.test(id) ? id : null;
  } catch { return null; }
}

function readText(file: string): string {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}

function writeAtomic(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, text, 'utf8');
  renameSync(tmp, file);
}

/** memory.md split into its instructions pointer, its company tag and its own
 *  text (pointer, tag and lessons removed). */
function splitMemory(text: string): { pointer: string; company: string | null; body: string } {
  const ptr = POINTER.exec(text);
  const pointer = ptr ? ptr[0].trimEnd() : '';
  const rest = ptr ? text.slice(ptr[0].length) : text;
  const tag = COMPANY_TAG.exec(rest);
  let body = tag ? rest.slice(tag[0].length) : rest;
  const a = body.indexOf(LESSONS_START);
  const b = body.indexOf(LESSONS_END);
  if (a !== -1 && b > a) body = body.slice(0, a) + body.slice(b + LESSONS_END.length).replace(/^\n+/, '');
  return { pointer, company: tag ? tag[1] : null, body };
}

/** Before an identity starts work for a mission: file away the memory of the
 *  company it last worked for and give it this company's memory plus the
 *  lessons. No company (a loose notice) leaves memory.md untouched. */
export function activateCompanyMemory(agentDir: string, empresaId: string | null): void {
  if (empresaId === null) return;
  if (!SAFE_COMPANY.test(empresaId)) throw new Error(`invalid empresa_id "${empresaId}"`);
  const current = fileAwayMemory(agentDir, empresaId);
  const own = current.company === empresaId ? current.body : readText(join(agentDir, 'memorias', `${empresaId}.md`));
  writeMemory(agentDir, current.pointer, empresaId, own);
}

/** True when the text is only the hive's empty memory template. */
function isEmptyTemplate(body: string): boolean {
  return body.split('\n').every((l) => !l.trim() || /^#\s*Memory\b/.test(l) || /^_Append durable facts.*_\s*$/.test(l.trim()));
}

/** Save the memory now loaded before it is replaced: to its company when it is
 *  tagged (unless it stays with that company), otherwise aside, so nothing is
 *  ever lost and an untagged memory is never shown to a company. */
function fileAwayMemory(agentDir: string, keepFor: string | null): ReturnType<typeof splitMemory> {
  const current = splitMemory(readText(join(agentDir, 'memory.md')));
  if (current.company && current.company !== keepFor) {
    writeAtomic(join(agentDir, 'memorias', `${current.company}.md`), current.body);
  } else if (!current.company && !isEmptyTemplate(current.body)) {
    const aside = join(agentDir, 'memorias', '_sin-empresa.md');
    const before = readText(aside);
    writeAtomic(aside, before + (before && !before.endsWith('\n') ? '\n' : '') + current.body);
  }
  return current;
}

function writeMemory(agentDir: string, pointer: string, empresaId: string | null, body: string): void {
  const lessons = readText(join(agentDir, 'lecciones.md')).trim();
  const lessonsBlock = lessons ? `${LESSONS_START}\n${lessons}\n${LESSONS_END}\n\n` : '';
  const head = pointer ? `${pointer}\n` : '';
  const tag = empresaId ? `<!-- empresa: ${empresaId} -->\n` : '';
  writeAtomic(join(agentDir, 'memory.md'), `${head}${tag}${lessonsBlock}${body || '# Memory\n'}`);
}

/** Before an identity works on a mission (at launch, or for GOD, which never
 *  sleeps, when the gate hands it a new mission). No mission: memory.md stays
 *  as it is. A mission whose company cannot be read, or a failed swap, fails
 *  closed: the loaded memory is saved and the identity starts with an empty one. */
export function enterCompanyMemory(agentDir: string, missionDir: string | null): void {
  if (!missionDir) return;
  const empresaId = companyOfMission(missionDir);
  if (empresaId) {
    try { activateCompanyMemory(agentDir, empresaId); return; } catch { /* fail closed below */ }
  }
  const current = fileAwayMemory(agentDir, null);
  writeMemory(agentDir, current.pointer, null, '');
}

/** When an identity sleeps: save memory.md as its company's memory. */
export function saveCompanyMemory(agentDir: string): void {
  const current = splitMemory(readText(join(agentDir, 'memory.md')));
  if (!current.company) return;
  writeAtomic(join(agentDir, 'memorias', `${current.company}.md`), current.body);
}
