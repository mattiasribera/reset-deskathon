'use strict';

/** BE-005: the web server never runs more than MAX_CONCURRENT_AGENT_PROCESSES
 *  agent terminals. Identities (god, department heads, specialists) sleep when
 *  idle and are relaunched when mail arrives and a slot is free. The hive and the
 *  PTY manager are fakes here; spec: planificacion_completa/08_runtime/OCHO_SLOTS.md. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const loadTs = require('./load-ts.cjs');

const {
  ProcessManager, slotIdentities, readSlotOptions, parseSpawnRequest, missionFromMail, missionFromInbox, slotEvent, roleOf, identityCwd, sandboxSpawn, mailWakes, activateCompanyMemory, saveCompanyMemory, companyOfMission, enterCompanyMemory, identityEngine
} = loadTs('src/main/reset/procesos.ts');

/** A fake hive + PTY layer. `mail` = ids with unread inbox; `procs` = live
 *  terminals (id → last output time); `done` = ids that posted act:"done". */
function fakeWorld(ids, { max = 8, idleS = 45, capMin = 15 } = {}) {
  const w = {
    now: 1_000_000,
    identities: ids.map(([id, role]) => ({ id, role })),
    mail: new Map(), // id → when its newest unread message arrived
    done: new Map(),
    procs: new Map(),
    launches: [],
    kills: [],
    godMail: [],
    changes: [],
    peak: 0,
    failLaunch: new Set()
  };
  w.pm = new ProcessManager({
    now: () => w.now,
    identities: () => w.identities,
    mailAt: (id) => w.mail.get(id),
    signaledDone: (id, since) => (w.done.get(id) ?? -1) > since,
    idleMs: (id) => (w.procs.has(id) ? w.now - w.procs.get(id) : undefined),
    launch: async (id) => {
      if (w.failLaunch.has(id)) return { ok: false, error: 'boom' };
      w.launches.push(id);
      w.procs.set(id, w.now);
      w.peak = Math.max(w.peak, w.procs.size);
      return { ok: true };
    },
    kill: (id) => { w.kills.push(id); w.procs.delete(id); },
    tellGod: (subject, body) => w.godMail.push({ subject, body }),
    emit: (state, change) => w.changes.push({ state, change })
  }, { max, idleMs: idleS * 1000, activationCapMs: capMin * 60_000 });
  return w;
}

const nine = [
  ['god', 'god'],
  ['jefe-mercado', 'jefe'], ['jefe-finanzas', 'jefe'], ['jefe-creatividad', 'jefe'], ['jefe-tecnologia', 'jefe'],
  ['investigador-mercado', 'especialista'], ['especialista-precios', 'especialista'],
  ['productor-audiovisual', 'especialista'], ['generador-landing', 'especialista']
];

test('with 8 slots taken, the ninth waits and gets in when one frees up', async () => {
  const w = fakeWorld(nine);
  for (const [id] of nine) w.mail.set(id, w.now);
  await w.pm.tick();
  assert.equal(w.procs.size, 8);
  assert.equal(w.pm.state().used, 8);
  const waiting = nine.map(([id]) => id).find((id) => !w.procs.has(id));
  assert.deepEqual(w.pm.queued(), [waiting]);
  const st = w.pm.state();
  assert.equal(st.queued.length, 1);
  assert.equal(st.queued[0].identity, waiting);
  assert.equal(st.queued[0].role, nine.find(([id]) => id === waiting)[1]);
  assert.match(st.queued[0].since, /^\d{4}-\d{2}-\d{2}T/);

  // One agent finishes: inbox drained and quiet for longer than 45 s (god never sleeps).
  const first = w.launches.find((id) => id !== 'god');
  w.mail.delete(first);
  w.now += 46_000;
  for (const id of w.procs.keys()) if (id !== first) w.procs.set(id, w.now); // the rest keep working
  await w.pm.tick();
  assert.ok(w.kills.includes(first));
  assert.ok(w.procs.has(waiting), 'the ninth got the freed slot');
  assert.equal(w.peak, 8, 'never more than 8 live terminals');
});

test('a slot is never granted above the maximum, and slot numbers stay in 1..max', () => {
  const w = fakeWorld(nine, { max: 2 });
  assert.equal(w.pm.acquireSlot('jefe-mercado', 'jefe'), 1);
  assert.equal(w.pm.acquireSlot('jefe-finanzas', 'jefe'), 2);
  assert.equal(w.pm.acquireSlot('jefe-creatividad', 'jefe'), null);
  w.pm.releaseSlot('jefe-mercado');
  assert.equal(w.pm.acquireSlot('jefe-creatividad', 'jefe'), 1);
});

test('a head that delegates frees its slot and comes back with the result', async () => {
  const w = fakeWorld(nine);
  w.mail.set('jefe-finanzas', w.now);
  await w.pm.tick();
  assert.ok(w.procs.has('jefe-finanzas'));

  // It delegated (mail sent, own inbox drained) and went quiet.
  w.mail.delete('jefe-finanzas');
  w.now += 46_000;
  await w.pm.tick();
  assert.ok(!w.procs.has('jefe-finanzas'), 'released while waiting');
  assert.equal(w.pm.state().used, 0);

  // The specialist's result lands in its inbox → relaunched.
  w.mail.set('jefe-finanzas', w.now);
  await w.pm.tick();
  assert.ok(w.procs.has('jefe-finanzas'));
  assert.deepEqual(w.launches, ['jefe-finanzas', 'jefe-finanzas']);
});

test('a quiet agent with mail still unread keeps its slot unless it signaled done', async () => {
  const w = fakeWorld(nine);
  w.mail.set('jefe-mercado', w.now);
  await w.pm.tick();
  w.now += 46_000;
  await w.pm.tick();
  assert.ok(w.procs.has('jefe-mercado'), 'unread mail and no done → keeps working');

  w.done.set('jefe-mercado', w.now);
  w.now += 1;
  await w.pm.tick();
  assert.ok(!w.procs.has('jefe-mercado'), 'done + quiet → released');
});

test('god gets the reserved slot: the last free slot is held while god has mail and sleeps', async () => {
  const w = fakeWorld(nine, { max: 3 });
  w.mail.set('god', w.now);
  assert.equal(w.pm.acquireSlot('jefe-mercado', 'jefe'), 1);
  assert.equal(w.pm.acquireSlot('jefe-finanzas', 'jefe'), 2);
  assert.equal(w.pm.acquireSlot('investigador-mercado', 'especialista'), null, 'last slot held for god');
  assert.equal(w.pm.acquireSlot('god', 'god'), 3);

  // Without pending god mail there is no reservation.
  const v = fakeWorld(nine, { max: 3 });
  v.pm.acquireSlot('jefe-mercado', 'jefe');
  v.pm.acquireSlot('jefe-finanzas', 'jefe');
  assert.equal(v.pm.acquireSlot('investigador-mercado', 'especialista'), 3);
});

test('queue order: god, then heads, then specialists; waiting 2 minutes raises one level', async () => {
  const w = fakeWorld(nine, { max: 1 });
  w.mail.set('investigador-mercado', w.now);
  w.mail.set('jefe-mercado', w.now);
  w.mail.set('god', w.now);
  await w.pm.tick();
  assert.deepEqual(w.launches, ['god']);
  assert.deepEqual(w.pm.queued(), ['jefe-mercado', 'investigador-mercado']);

  // The specialist has waited 2 min; a head that just arrived does not jump it.
  const v = fakeWorld(nine, { max: 1 });
  v.mail.set('generador-landing', v.now);
  v.mail.set('jefe-tecnologia', v.now);
  v.pm.acquireSlot('jefe-creatividad', 'jefe'); // occupy the only slot
  v.procs.set('jefe-creatividad', v.now);
  v.mail.set('jefe-creatividad', v.now);
  await v.pm.tick();
  v.now += 121_000;
  v.mail.set('jefe-finanzas', v.now);
  v.procs.set('jefe-creatividad', v.now);
  await v.pm.tick();
  assert.equal(v.pm.queued()[0], 'jefe-tecnologia', 'older head first');
  assert.ok(v.pm.queued().indexOf('generador-landing') < v.pm.queued().indexOf('jefe-finanzas'),
    'an aged specialist goes before a head that just arrived');
});

test('an activation over its time cap is killed and god is told', async () => {
  const w = fakeWorld(nine);
  w.mail.set('productor-audiovisual', w.now);
  await w.pm.tick();
  w.now += 15 * 60_000 + 1;
  w.procs.set('productor-audiovisual', w.now); // still printing: not idle
  await w.pm.tick();
  assert.ok(w.kills.includes('productor-audiovisual'));
  assert.equal(w.pm.state().used, 0);
  assert.equal(w.godMail.length, 1);
  assert.match(w.godMail[0].subject, /^\[agente detenido: tiempo\] productor-audiovisual$/);
  const ev = w.changes.find((c) => c.change.kind === 'released');
  assert.equal(ev.change.reason, 'timeout');
});

test('a terminal that exits by itself frees its slot', async () => {
  const w = fakeWorld(nine);
  w.mail.set('jefe-tecnologia', w.now);
  await w.pm.tick();
  w.procs.delete('jefe-tecnologia'); // the CLI exited on its own
  w.mail.delete('jefe-tecnologia');
  await w.pm.tick();
  assert.equal(w.pm.state().used, 0);
  assert.deepEqual(w.kills, []);
});

test('an agent whose terminal dies before delivering is reported to god once', async () => {
  // Live mission trb_vwl4q76ifv: investigador-mercado's console was closed mid-task;
  // nobody was told, so its sleeping head and god waited 45 minutes.
  const w = fakeWorld(nine);
  w.mail.set('investigador-mercado', w.now);
  await w.pm.tick();
  w.now += 10 * 60_000;
  w.procs.delete('investigador-mercado'); // closed with its task unfinished
  await w.pm.tick();
  assert.equal(w.pm.state().used, 0);
  const ev = w.changes.find((c) => c.change.kind === 'released');
  assert.equal(ev.change.reason, 'exited');
  assert.equal(w.godMail.length, 1);
  assert.match(w.godMail[0].subject, /^\[agente detenido: salida\] investigador-mercado$/);
  assert.match(w.godMail[0].body, /investigador-mercado se cerró sin avisar que terminó su tarea/);
  assert.match(w.godMail[0].body, /Su memoria y sus archivos se conservan/);

  // If it keeps dying on every relaunch, god is not woken again every minute.
  w.now += 61_000;
  await w.pm.tick(); // relaunched: its mail is still unread
  assert.ok(w.procs.has('investigador-mercado'));
  w.procs.delete('investigador-mercado');
  await w.pm.tick();
  assert.equal(w.godMail.length, 1, 'one notice per 10 minutes for the same agent');

  // Later on, a new death is news again.
  w.now += 10 * 60_000;
  await w.pm.tick();
  w.procs.delete('investigador-mercado');
  await w.pm.tick();
  assert.equal(w.godMail.length, 2);
});

test('an agent that delivered before its terminal closed is not reported', async () => {
  const w = fakeWorld(nine);
  w.mail.set('especialista-precios', w.now);
  await w.pm.tick();
  w.now += 60_000;
  w.done.set('especialista-precios', w.now); // posted act:"done"
  w.mail.delete('especialista-precios');
  w.procs.delete('especialista-precios');
  await w.pm.tick();
  assert.equal(w.pm.state().used, 0);
  assert.deepEqual(w.godMail, []);
});

test('god closing its own terminal is not mailed to god', async () => {
  const w = fakeWorld(nine);
  w.mail.set('god', w.now);
  await w.pm.tick();
  w.procs.delete('god');
  await w.pm.tick();
  assert.equal(w.pm.state().used, 0);
  assert.deepEqual(w.godMail, []);
});

test('after a restart everyone is asleep and those with mail go back to the queue', async () => {
  const w = fakeWorld(nine);
  w.mail.set('god', w.now);
  w.mail.set('jefe-mercado', w.now);
  // A fresh manager (server restart): nothing is running yet.
  assert.equal(w.pm.state().used, 0);
  await w.pm.tick();
  assert.deepEqual(w.launches.sort(), ['god', 'jefe-mercado']);
  assert.equal(w.pm.state().used, 2);
});

test('the same request twice does not launch two processes', async () => {
  const w = fakeWorld(nine);
  w.pm.request('jefe-mercado', 'jefe');
  w.pm.request('jefe-mercado', 'jefe');
  w.mail.set('jefe-mercado', w.now);
  await w.pm.tick();
  await w.pm.tick();
  assert.deepEqual(w.launches, ['jefe-mercado']);
  assert.equal(w.pm.acquireSlot('jefe-mercado', 'jefe'), w.pm.slotOf('jefe-mercado'), 'same slot, no second one');
  assert.equal(w.pm.state().used, 1);
});

test('a failed launch frees the slot and is not retried every tick', async () => {
  const w = fakeWorld(nine);
  w.failLaunch.add('jefe-mercado');
  w.mail.set('jefe-mercado', w.now);
  await w.pm.tick();
  await w.pm.tick();
  assert.equal(w.pm.state().used, 0);
  const tries = w.changes.filter((c) => c.change.kind === 'launch-failed').length;
  assert.equal(tries, 1);
});

test('every slot change is emitted with identity, role and slot', async () => {
  const w = fakeWorld(nine);
  w.mail.set('especialista-precios', w.now);
  await w.pm.tick();
  const taken = w.changes.find((c) => c.change.kind === 'taken');
  assert.deepEqual(
    { identity: taken.change.identity, role: taken.change.role, slot: taken.change.slot },
    { identity: 'especialista-precios', role: 'especialista', slot: 1 }
  );
  assert.equal(taken.state.used, 1);
  assert.equal(taken.state.max, 8);
  assert.equal(taken.state.occupants[0].identity, 'especialista-precios');
  assert.match(taken.state.occupants[0].since, /^\d{4}-\d\d-\d\dT/);
});

test('slot settings come from env; the server refuses a maximum outside 1..16', () => {
  assert.deepEqual(readSlotOptions({}), { max: 8, idleMs: 45_000, activationCapMs: 15 * 60_000 });
  assert.deepEqual(
    readSlotOptions({ MAX_CONCURRENT_AGENT_PROCESSES: '4', RESET_IDLE_SEGUNDOS: '10', RESET_TIMEOUT_ACTIVACION_MIN: '2' }),
    { max: 4, idleMs: 10_000, activationCapMs: 120_000 }
  );
  for (const bad of ['0', '17', 'ocho', '2.5']) {
    assert.throws(() => readSlotOptions({ MAX_CONCURRENT_AGENT_PROCESSES: bad }), /MAX_CONCURRENT_AGENT_PROCESSES/);
  }
});

test('role of an identity: contract ids, then god flag, then director flag', () => {
  assert.equal(roleOf({ id: 'jefe-mercado' }), 'jefe');
  assert.equal(roleOf({ id: 'investigador-mercado' }), 'especialista');
  assert.equal(roleOf({ id: 'ceo', isGod: true }), 'god');
  assert.equal(roleOf({ id: 'cfo', isDirector: true }), 'jefe');
  assert.equal(roleOf({ id: 'analista' }), 'especialista');
});

test('spawn requests: an objective and a cwd are required; the id is sanitized', () => {
  assert.deepEqual(parseSpawnRequest('{"objective":"  "}', 'a.json'), { error: 'missing "objective"' });
  assert.deepEqual(parseSpawnRequest('{"objective":"x"}', 'a.json'), { error: 'missing "cwd"' });
  assert.deepEqual(parseSpawnRequest('nope', 'a.json'), { error: 'unparseable request' });
  const ok = parseSpawnRequest('{"id":"jefe de mercado!","objective":"Investiga","cwd":"/tmp","departmentId":"finanzas","isDirector":true}', 'r1.json');
  assert.equal(ok.id, 'jefe-de-mercado-');
  assert.equal(ok.objective, 'Investiga');
  assert.equal(ok.departmentId, 'finanzas');
  assert.equal(ok.isDirector, true);
  assert.equal(parseSpawnRequest('{"objective":"x","cwd":"/tmp"}', 'from-file.json').id, 'from-file');
});

test('mission of an activation: the trb_ folder named in its mail, inside the missions root', () => {
  const root = '/srv/misiones';
  assert.equal(missionFromMail(['Trabaja en /srv/misiones/trb_k3j9x0a1b2 por favor'], root), '/srv/misiones/trb_k3j9x0a1b2');
  assert.equal(missionFromMail(['nada que ver'], root), null);
  assert.equal(missionFromMail(['/otra/trb_k3j9x0a1b2'], root), null, 'outside the root is ignored');
});

test('mission of an activation: the mail that woke the agent wins over an older unread inform', () => {
  // Real case, 2026-12-11: GOD's closing inform of trb_9mydaat0gz stayed unread
  // (an inform does not wake, D09). When the next mission woke the head, the old
  // inform came first and both the slot events and BE-009 used the old mission.
  const root = '/srv/misiones';
  const viejo = { act: 'inform', requires_reply: false, created_at: '2026-12-11T13:15:00.000Z', body: 'Misión cerrada. MISION=/srv/misiones/trb_9mydaat0gz' };
  const nuevo = { act: 'request', requires_reply: true, created_at: '2026-12-11T14:05:19.947Z', body: 'MISION=/srv/misiones/trb_zeq7p0fr7d\nEMPRESA=emp_7pw6lk0d63' };
  assert.equal(missionFromInbox([viejo, nuevo], root, false), '/srv/misiones/trb_zeq7p0fr7d');
  // Two waking mails from different missions: the newest one.
  const otro = { ...nuevo, created_at: '2026-12-11T12:00:00.000Z', body: 'MISION=/srv/misiones/trb_aaaaaaaaaa' };
  assert.equal(missionFromInbox([otro, nuevo], root, false), '/srv/misiones/trb_zeq7p0fr7d');
  // Only an inform: still used (GOD wakes on any mail).
  assert.equal(missionFromInbox([viejo], root, true), '/srv/misiones/trb_9mydaat0gz');
  assert.equal(missionFromInbox([], root, false), null);
});

test('mission event line: §4 fields plus identidad, rol and slot (§10)', () => {
  const at = new Date('2026-12-11T14:02:10Z');
  assert.deepEqual(slotEvent({ kind: 'taken', identity: 'especialista-precios', role: 'especialista', slot: 3 }, at), {
    agente: 'finanzas', identidad: 'especialista-precios', rol: 'especialista', slot: 3,
    estado: 'trabajando', mensaje: 'Tomó el slot 3', ts: '2026-12-11T14:02:10.000Z', artefacto: null
  });
  assert.equal(slotEvent({ kind: 'released', identity: 'god', role: 'god', slot: 1, reason: 'done' }, at).estado, 'listo');
  assert.equal(slotEvent({ kind: 'released', identity: 'god', role: 'god', slot: 1, reason: 'timeout' }, at).estado, 'error');
  assert.equal(slotEvent({ kind: 'taken', identity: 'cfo-propio', role: 'jefe', slot: 2 }, at), null,
    'identities outside the contract write no mission event');
});

test('killing an agent with a child process leaves no orphans', { skip: process.platform === 'win32' }, async () => {
  const { ensureKilled } = loadTs('src/main/procKill.ts');
  // Same sequence as ptyManager.kill: a polite SIGHUP to the leader, then
  // ensureKilled sweeps the group after its grace period.
  const parent = spawn('bash', ['-c', 'trap "" HUP; sleep 300 & echo $!; wait'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const childPid = Number(await new Promise((res) => parent.stdout.once('data', (d) => res(String(d).trim()))));
  process.kill(parent.pid, 'SIGHUP');
  ensureKilled(parent.pid, 100);
  await new Promise((r) => setTimeout(r, 600));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.equal(alive(childPid), false, 'child sleep is gone');
  assert.equal(alive(parent.pid), false, 'parent is gone');
});

test('contract identities match IDENTIDADES in reset/contratos/esquemas.mjs', async () => {
  const { CONTRACT_IDENTITIES } = loadTs('src/main/reset/procesos.ts');
  const { IDENTIDADES } = await import('../reset/contratos/esquemas.mjs');
  const theirs = Object.fromEntries(Object.entries(IDENTIDADES).map(([id, v]) => [id, { role: v.rol, agente: v.agente }]));
  assert.deepEqual({ ...CONTRACT_IDENTITIES }, theirs);
});

test('an agent that signaled done sleeps and only newer mail wakes it again', async () => {
  const w = fakeWorld(nine);
  w.mail.set('jefe-mercado', w.now);
  await w.pm.tick();
  w.now += 46_000;
  w.done.set('jefe-mercado', w.now);
  w.now += 1;
  await w.pm.tick();
  await w.pm.tick();
  assert.deepEqual(w.launches, ['jefe-mercado'], 'old unread mail does not relaunch it');
  w.now += 5_000;
  w.mail.set('jefe-mercado', w.now);
  await w.pm.tick();
  assert.deepEqual(w.launches, ['jefe-mercado', 'jefe-mercado'], 'new mail does');
});

test('mail that arrived during an activation is not stranded when the agent signals done', async () => {
  const w = fakeWorld(nine);
  w.mail.set('jefe-mercado', w.now - 1000); // delivered before launch: seen at boot
  await w.pm.tick();
  w.now += 10_000;
  w.mail.set('jefe-mercado', w.now); // a new message while it works
  w.now += 46_000;
  w.done.set('jefe-mercado', w.now);
  w.now += 1;
  await w.pm.tick();
  assert.deepEqual(w.launches, ['jefe-mercado', 'jefe-mercado'], 'woken again for the mail it never saw');
});

test('god reservation is not held for mail god already handled', async () => {
  const w = fakeWorld(nine, { max: 2 });
  w.mail.set('god', w.now - 1000);
  await w.pm.tick();
  w.now += 46_000;
  w.done.set('god', w.now);
  w.now += 1;
  w.procs.delete('god'); // god's terminal closes; its old mail stays unread
  await w.pm.tick();
  assert.equal(w.pm.state().used, 0);
  assert.equal(w.pm.acquireSlot('jefe-mercado', 'jefe'), 1);
  assert.equal(w.pm.acquireSlot('jefe-finanzas', 'jefe'), 2, 'no slot kept for god');
});

test('a terminal that exits on its own is not relaunched in a loop', async () => {
  const w = fakeWorld(nine);
  w.mail.set('jefe-tecnologia', w.now - 1000);
  await w.pm.tick();
  w.procs.delete('jefe-tecnologia'); // crashed at boot, mail still unread
  await w.pm.tick();
  await w.pm.tick();
  assert.deepEqual(w.launches, ['jefe-tecnologia']);
});

test('a slot released while its launch is in flight kills the late process', async () => {
  const w = fakeWorld(nine);
  let finish;
  w.pm = new ProcessManager({
    now: () => w.now, identities: () => w.identities, mailAt: (id) => w.mail.get(id),
    signaledDone: () => false, idleMs: (id) => (w.procs.has(id) ? 0 : undefined),
    launch: (id) => new Promise((res) => { finish = () => { w.procs.set(id, w.now); res({ ok: true }); }; }),
    kill: (id) => { w.kills.push(id); w.procs.delete(id); },
    tellGod: () => {}, emit: () => {}
  }, { max: 8, idleMs: 45_000, activationCapMs: 900_000 });
  w.mail.set('jefe-mercado', w.now);
  const t = w.pm.tick();
  await new Promise((r) => setImmediate(r));
  w.pm.releaseSlot('jefe-mercado', 'manual'); // the user closed it meanwhile
  finish();
  await t;
  assert.deepEqual(w.kills, ['jefe-mercado']);
  assert.equal(w.procs.size, 0);
});

test('god is never put to sleep: no idle release and no time cap; it frees its slot only by exiting', async () => {
  const w = fakeWorld(nine);
  w.mail.set('god', w.now);
  await w.pm.tick();
  assert.deepEqual(w.launches, ['god']);
  w.mail.delete('god'); // god handled its mail
  w.done.set('god', w.now + 1);
  w.now += 10 * 60_000; // quiet for 10 minutes
  await w.pm.tick();
  w.now += 10 * 60_000; // 20 minutes in one activation, over the 15-minute cap
  await w.pm.tick();
  assert.deepEqual(w.kills, [], 'god is not killed for being idle or long-running');
  assert.equal(w.pm.state().used, 1);
  assert.equal(w.godMail.length, 0);
  w.procs.delete('god'); // the terminal closes by itself
  await w.pm.tick();
  assert.equal(w.pm.state().used, 0);
});

test('a quiet jefe that finished still sleeps after the idle time', async () => {
  const w = fakeWorld(nine);
  w.mail.set('jefe-finanzas', w.now);
  await w.pm.tick();
  w.mail.delete('jefe-finanzas');
  w.now += 46_000;
  await w.pm.tick();
  assert.deepEqual(w.kills, ['jefe-finanzas']);
});

test('identityCwd: the 9 contract identities run in RESET_AGENTES_CWD; other agents keep their folder', () => {
  const env = { RESET_AGENTES_CWD: '/srv/repo' };
  assert.equal(identityCwd('god', '/home/u/.reset-deska/home', env), '/srv/repo');
  assert.equal(identityCwd('jefe-finanzas', '/elsewhere', env), '/srv/repo');
  assert.equal(identityCwd('mi-agente', '/elsewhere', env), '/elsewhere');
  assert.equal(identityCwd('god', '/home/u', {}), '/home/u', 'unset: no change');
  assert.equal(identityCwd('god', '/home/u', { RESET_AGENTES_CWD: 'relativo' }), '/home/u', 'relative paths are ignored');
});

// D19 (wiki/mejoras): the 9 identities ran with write access to the repo they
// run in; a jefe rewrote mision.mjs. RESET_AGENTES_SOLO_LECTURA makes the listed
// folders read-only for them at the OS level (bubblewrap), whatever tool they use.
test('D19 sandboxSpawn: unset means no change, for every agent', () => {
  const r = sandboxSpawn('god', 'opencode', ['--model', 'local/m'], '/srv/repo', {});
  assert.deepEqual(r, { command: 'opencode', args: ['--model', 'local/m'] });
});

test('D19 sandboxSpawn: a contract identity runs under bwrap with the listed folders read-only', () => {
  const env = { RESET_AGENTES_SOLO_LECTURA: '/home/u/Proyectos:/srv/otro/', RESET_SECRETOS: '/home/u/.reset-deska/secretos' };
  const exists = (p) => p === '/usr/bin/bwrap';
  const r = sandboxSpawn('jefe-mercado', 'opencode --pure', ['--model', 'local/m'], '/home/u/Proyectos/repo', env, exists);
  assert.equal(r.command, '/usr/bin/bwrap');
  assert.deepEqual(r.args, [
    '--dev-bind', '/', '/',
    '--ro-bind', '/home/u/Proyectos', '/home/u/Proyectos',
    '--ro-bind', '/srv/otro', '/srv/otro',
    '--tmpfs', '/home/u/.reset-deska/secretos',
    '--die-with-parent', '--chdir', '/home/u/Proyectos/repo',
    '--', 'opencode', '--pure', '--model', 'local/m'
  ]);
});

// The agents run as the server's OS user with the whole disk mounted, so a
// file mode cannot keep them from reading OAuth clients and user tokens. The
// secrets folder is covered with an empty tmpfs, after every bind, so no
// read-only bind of a parent folder can expose it again.
test('sandboxSpawn hides the server secrets folder from agents', () => {
  const exists = (p) => p === '/usr/bin/bwrap';
  const r = sandboxSpawn('analista-consumidor', 'pi', [], '/x', { RESET_AGENTES_SOLO_LECTURA: '/home/u', RESET_SECRETOS: '/home/u/.reset-deska/secretos' }, exists,
    { root: '/home/u/hive', isGod: false });
  const i = r.args.indexOf('--tmpfs');
  assert.ok(i > 0, 'a tmpfs covers the secrets folder');
  assert.equal(r.args[i + 1], '/home/u/.reset-deska/secretos');
  assert.ok(i > r.args.lastIndexOf('--ro-bind') && i > r.args.lastIndexOf('--bind'), 'the tmpfs comes after every bind');
  const god = sandboxSpawn('god', 'pi', [], '/x', { RESET_AGENTES_SOLO_LECTURA: '/home/u', RESET_SECRETOS: '/s' }, exists, { root: '/home/u/hive', isGod: true });
  assert.equal(god.args[god.args.indexOf('--tmpfs') + 1], '/s', 'GOD does not see the secrets either');
});

test('D19 sandboxSpawn: other agents keep write access, but the secrets folder is hidden from them too', () => {
  const env = { RESET_AGENTES_SOLO_LECTURA: '/home/u/Proyectos', RESET_SECRETOS: '/h/secretos' };
  const r = sandboxSpawn('mi-agente', 'claude --x', ['-p'], '/x', env, () => true);
  assert.deepEqual(r, {
    command: '/usr/bin/bwrap',
    args: ['--dev-bind', '/', '/', '--tmpfs', '/h/secretos', '--die-with-parent', '--chdir', '/x', '--', 'claude', '--x', '-p']
  });
  assert.deepEqual(sandboxSpawn('mi-agente', 'claude', [], '/x', {}, () => true), { command: 'claude', args: [] }, 'sandbox off: unchanged');
});

test('D19 sandboxSpawn: fails closed on a bad setting or a missing bwrap', () => {
  const ok = () => true;
  for (const v of ['relativo/ruta', '/', '/a:/']) {
    assert.throws(() => sandboxSpawn('god', 'opencode', [], '/x', { RESET_AGENTES_SOLO_LECTURA: v }, ok), /RESET_AGENTES_SOLO_LECTURA/);
  }
  assert.throws(
    () => sandboxSpawn('god', 'opencode', [], '/x', { RESET_AGENTES_SOLO_LECTURA: '/a' }, () => false),
    /bwrap/, 'no bwrap: refuse to start the agent instead of running it unprotected'
  );
  assert.throws(() => sandboxSpawn('god', 'opencode', [], '/x', { RESET_AGENTES_SOLO_LECTURA: '/a', RESET_BWRAP: '/no/existe' }, (p) => p === '/usr/bin/bwrap'), /bwrap/);
});

// Clean Pi agents (odd/tasks/pi-clean-agents.md S4): the engine of the contract
// identities is chosen by configuration, without editing organizacion.json, so
// a demo can run OpenCode, Pi, or a mix of both.
test('identityEngine: unset keeps the registered provider', () => {
  assert.equal(identityEngine('god', 'opencode', {}), 'opencode');
  assert.equal(identityEngine('god', 'opencode', { RESET_AGENTES_MOTOR: '  ' }), 'opencode');
});

test('identityEngine: one engine for every contract identity, other agents untouched', () => {
  const env = { RESET_AGENTES_MOTOR: 'pi' };
  assert.equal(identityEngine('god', 'opencode', env), 'pi');
  assert.equal(identityEngine('generador-landing', 'opencode', env), 'pi');
  assert.equal(identityEngine('mi-agente', 'claude', env), 'claude');
});

test('identityEngine: a mix, a default plus per-identity engines', () => {
  const env = { RESET_AGENTES_MOTOR: 'pi, god=opencode ,jefe-finanzas=opencode' };
  assert.equal(identityEngine('god', 'claude', env), 'opencode');
  assert.equal(identityEngine('jefe-finanzas', 'claude', env), 'opencode');
  assert.equal(identityEngine('investigador-mercado', 'opencode', env), 'pi');
  const soloUno = { RESET_AGENTES_MOTOR: 'god=pi' };
  assert.equal(identityEngine('god', 'opencode', soloUno), 'pi');
  assert.equal(identityEngine('jefe-mercado', 'opencode', soloUno), 'opencode', 'no default: keep the registered one');
});

test('identityEngine: an unknown engine or identity is refused', () => {
  for (const v of ['claude', 'pi,god=codex', 'pi,nadie=pi', 'god=', 'pi,opencode']) {
    assert.throws(() => identityEngine('god', 'opencode', { RESET_AGENTES_MOTOR: v }), /RESET_AGENTES_MOTOR/, v);
  }
});

// D26 (wiki/mejoras): Pi has no per-folder permissions, so any identity could
// write another agent's mailbox or spawn-requests/ and act as GOD. Inside the
// sandbox the hive is read-only except the agent's own folder; GOD keeps it all.
test('D26 sandboxSpawn: a non-GOD identity gets the hive read-only except its own folder', () => {
  const env = { RESET_AGENTES_SOLO_LECTURA: '/home/u/Proyectos', RESET_SECRETOS: '/h/secretos' };
  const r = sandboxSpawn('jefe-mercado', 'pi', ['-ns'], '/home/u/Proyectos/repo', env, () => true, { root: '/h/hive/', isGod: false });
  assert.deepEqual(r.args, [
    '--dev-bind', '/', '/',
    '--ro-bind', '/home/u/Proyectos', '/home/u/Proyectos',
    '--ro-bind', '/h/hive', '/h/hive',
    '--bind', '/h/hive/agents/jefe-mercado', '/h/hive/agents/jefe-mercado',
    '--tmpfs', '/h/secretos',
    '--die-with-parent', '--chdir', '/home/u/Proyectos/repo',
    '--', 'pi', '-ns'
  ]);
});

test('D26 sandboxSpawn: GOD keeps the whole hive writable', () => {
  const env = { RESET_AGENTES_SOLO_LECTURA: '/home/u/Proyectos' };
  const r = sandboxSpawn('god', 'pi', [], '/x', env, () => true, { root: '/h/hive', isGod: true });
  assert.equal(r.args.includes('/h/hive'), false);
});

test('D26 sandboxSpawn: no hive given, or sandbox off, keeps the previous behavior', () => {
  const env = { RESET_AGENTES_SOLO_LECTURA: '/a' };
  const sin = sandboxSpawn('jefe-mercado', 'pi', [], '/x', env, () => true);
  assert.equal(sin.args.some((a) => a.includes('hive')), false);
  const off = sandboxSpawn('jefe-mercado', 'pi', [], '/x', {}, () => true, { root: '/h/hive', isGod: false });
  assert.deepEqual(off, { command: 'pi', args: [] });
  assert.throws(() => sandboxSpawn('jefe-mercado', 'pi', [], '/x', env, () => true, { root: 'relativo', isGod: false }), /hive/);
});

// D09 (wiki/mejoras): GOD's MISSION_COMPLETED (act "inform") woke three
// sleeping jefes after the mission had closed, only to archive it. A mail that
// asks for nothing must not take a slot; GOD still wakes for system notices.
test('D09 mailWakes: an inform that needs no reply does not wake a sleeping identity', () => {
  assert.equal(mailWakes({ act: 'inform', subject: 'MISSION_COMPLETED' }, false), false);
  assert.equal(mailWakes({ act: 'inform', requires_reply: false }, false), false);
});

test('D09 mailWakes: requests, results, refusals and replies still wake it', () => {
  for (const act of ['request', 'done', 'refuse', 'propose', undefined]) assert.equal(mailWakes({ act }, false), true, String(act));
  assert.equal(mailWakes({ act: 'inform', requires_reply: true }, false), true);
  assert.equal(mailWakes(null, false), true, 'unreadable mail still wakes, as before');
});

test('D09 mailWakes: GOD wakes for every mail, informs included', () => {
  assert.equal(mailWakes({ act: 'inform', subject: '[agente detenido: tiempo] x' }, true), true);
});

// BE-009 (D32): one memory.md per identity was shared by every company, so the
// investigador carried competitors and prices from one client to another.
// The ProcessManager swaps memory.md per company when it activates an identity
// and saves it when the identity sleeps; lecciones.md holds client-free lessons.
function agentFolder(t) {
  const fsx = require('node:fs'); const os = require('node:os'); const p = require('node:path');
  const root = fsx.mkdtempSync(p.join(os.tmpdir(), 'be009-'));
  t.after(() => fsx.rmSync(root, { recursive: true, force: true }));
  const dir = p.join(root, 'investigador-mercado');
  fsx.mkdirSync(dir);
  fsx.writeFileSync(p.join(dir, 'memory.md'), '# Memory\n');
  fsx.writeFileSync(p.join(dir, 'lecciones.md'), 'Verificar el tamaño (ml) antes de comparar precios.\n');
  const mission = (id, empresa) => { const m = p.join(root, 'misiones', id); fsx.mkdirSync(m, { recursive: true }); fsx.writeFileSync(p.join(m, 'pedido.json'), JSON.stringify({ empresa_id: empresa })); return m; };
  const read = (f = 'memory.md') => fsx.readFileSync(p.join(dir, f), 'utf8');
  const append = (s) => fsx.appendFileSync(p.join(dir, 'memory.md'), s);
  return { dir, mission, read, append, fsx, p };
}

test('BE-009 companyOfMission reads empresa_id from pedido.json, or null', (t) => {
  const { mission } = agentFolder(t);
  assert.equal(companyOfMission(mission('trb_aaaaaaaaaa', 'emp_a')), 'emp_a');
  assert.equal(companyOfMission('/no/such/mission'), null);
});

test('BE-009 a company never sees another company memory, and gets it back later', (t) => {
  const { dir, read, append } = agentFolder(t);
  activateCompanyMemory(dir, 'emp_a');
  append('- competidor de A: Casa Mirra Bs 190\n');
  saveCompanyMemory(dir);

  activateCompanyMemory(dir, 'emp_b');
  assert.doesNotMatch(read(), /competidor de A/);
  assert.match(read(), /Verificar el tamaño \(ml\)/, 'the client-free lessons are there');
  assert.match(read(), /<!-- empresa: emp_b -->/);
  append('- competidor de B: Tienda Sur\n');
  saveCompanyMemory(dir);

  activateCompanyMemory(dir, 'emp_a');
  assert.match(read(), /competidor de A: Casa Mirra/);
  assert.doesNotMatch(read(), /competidor de B/);
  assert.equal((read().match(/Verificar el tamaño/g) || []).length, 1, 'lessons are not duplicated');
  assert.doesNotMatch(read('memorias/emp_a.md'), /Verificar el tamaño/, 'saved memory carries no lessons');
});

test('BE-009 an activation without a mission leaves memory.md as it is', (t) => {
  const { dir, read } = agentFolder(t);
  const before = read();
  activateCompanyMemory(dir, null);
  assert.equal(read(), before);
  saveCompanyMemory(dir);
  assert.equal(read(), before);
});

test('BE-009 a memory from before the swap is kept aside, never shown to a company', (t) => {
  const { dir, read, append, fsx, p } = agentFolder(t);
  append('- dato viejo de otro cliente\n');
  activateCompanyMemory(dir, 'emp_b');
  assert.doesNotMatch(read(), /dato viejo/);
  assert.match(fsx.readFileSync(p.join(dir, 'memorias', '_sin-empresa.md'), 'utf8'), /dato viejo/);
  assert.throws(() => activateCompanyMemory(dir, '../x'), /empresa/);
});

test('BE-009 the "Mis instrucciones" pointer stays the first line for every company', (t) => {
  const { dir, read, append, fsx, p } = agentFolder(t);
  const pointer = 'Mis instrucciones: reset/agentes/investigador-mercado.md. Léelas antes de cada turno.';
  fsx.writeFileSync(p.join(dir, 'memory.md'), `${pointer}\n\n# Memory\n`);
  activateCompanyMemory(dir, 'emp_a');
  assert.equal(read().split('\n')[0], pointer);
  append('- dato A\n');
  saveCompanyMemory(dir);
  activateCompanyMemory(dir, 'emp_b');
  assert.equal(read().split('\n')[0], pointer);
  activateCompanyMemory(dir, 'emp_a');
  assert.equal(read().split('\n')[0], pointer);
  assert.match(read(), /dato A/);
  assert.equal((read().match(/Mis instrucciones/g) || []).length, 1);
  assert.doesNotMatch(read('memorias/emp_a.md'), /Mis instrucciones/);
});

// Independent review of PR #52: three blockers.
test('BE-009 review: any memory from before the swap is kept aside, whatever its format', (t) => {
  const { dir, read, fsx, p } = agentFolder(t);
  const aside = () => fsx.readFileSync(p.join(dir, 'memorias', '_sin-empresa.md'), 'utf8');
  fsx.writeFileSync(p.join(dir, 'memory.md'), 'Mis instrucciones: x.md. Léelas.\n\n## MISION=/m/trb_x\nEl cliente Uno paga Bs 300.\n');
  activateCompanyMemory(dir, 'emp_b');
  assert.match(aside(), /cliente Uno paga Bs 300/);
  assert.doesNotMatch(read(), /cliente Uno/);
  fsx.writeFileSync(p.join(dir, 'memory.md'), '### Notas\nSolo prosa del cliente Dos.\n* item\n1. otro\n');
  activateCompanyMemory(dir, 'emp_c');
  assert.match(aside(), /cliente Dos/);
  assert.match(aside(), /cliente Uno/, 'earlier set-aside text is kept');
});

test('BE-009 review: the empty template is not set aside', (t) => {
  const { dir, fsx, p } = agentFolder(t);
  fsx.writeFileSync(p.join(dir, 'memory.md'), '# Memory — Investigador (investigador-mercado)\n\n_Append durable facts, decisions, and context below._\n');
  activateCompanyMemory(dir, 'emp_b');
  assert.equal(fsx.existsSync(p.join(dir, 'memorias', '_sin-empresa.md')), false);
});

test('BE-009 review: an identity that never sleeps (GOD) switches company on a new mission', (t) => {
  const { dir, mission, read, append } = agentFolder(t);
  enterCompanyMemory(dir, mission('trb_aaaaaaaaaa', 'emp_a'));
  append('- decisión para A: precio 189\n');
  enterCompanyMemory(dir, mission('trb_bbbbbbbbbb', 'emp_b'));
  assert.doesNotMatch(read(), /decisión para A/);
  append('- decisión para B\n');
  enterCompanyMemory(dir, mission('trb_cccccccccc', 'emp_a'));
  assert.match(read(), /decisión para A/);
  assert.doesNotMatch(read(), /decisión para B/);
});

test('BE-009 review: a mission without a readable company fails closed', (t) => {
  const { dir, read, append, fsx, p } = agentFolder(t);
  activateCompanyMemory(dir, 'emp_a');
  append('- dato de A\n');
  const sinPedido = p.join(p.dirname(dir), 'misiones', 'trb_dddddddddd');
  fsx.mkdirSync(sinPedido, { recursive: true });
  enterCompanyMemory(dir, sinPedido);
  assert.doesNotMatch(read(), /dato de A/, 'the previous company memory is not left loaded');
  assert.match(fsx.readFileSync(p.join(dir, 'memorias', 'emp_a.md'), 'utf8'), /dato de A/, 'and it was saved first');
  enterCompanyMemory(dir, null);
  assert.doesNotMatch(read(), /dato de A/);
});

test('BE-009 review: a forged tag cannot overwrite the set-aside file', (t) => {
  const { dir, fsx, p } = agentFolder(t);
  fsx.mkdirSync(p.join(dir, 'memorias'));
  fsx.writeFileSync(p.join(dir, 'memorias', '_sin-empresa.md'), '- guardado antes\n');
  fsx.writeFileSync(p.join(dir, 'memory.md'), '<!-- empresa: _sin-empresa -->\n- falso\n');
  activateCompanyMemory(dir, 'emp_b');
  const aside = fsx.readFileSync(p.join(dir, 'memorias', '_sin-empresa.md'), 'utf8');
  assert.match(aside, /guardado antes/);
  assert.match(aside, /falso/);
});

// A mission identity marked archived (its console was closed, or a stale roster
// sync flipped it) was never launched again: investigador-mercado got mail in
// trb_6yrkcpy68z and the mission waited 45 minutes. Archived only parks loose
// consoles; the 23 contract identities always stay launchable.
test('slotIdentities: archived contract identities stay launchable; archived loose consoles do not', () => {
  const ids = slotIdentities({
    god: { isGod: true, archived: false },
    'investigador-mercado': { archived: true },
    guionista: { archived: true },
    'jefe-mercado': { archived: false },
    'mkt-director': { isDirector: true, archived: true },
    'mi-consola': { archived: true },
    'otra-consola': { archived: false },
    asistente: { isAssistant: true, archived: false }
  });
  assert.deepEqual(ids, [
    { id: 'god', role: 'god' },
    { id: 'investigador-mercado', role: 'especialista' },
    { id: 'guionista', role: 'especialista' },
    { id: 'jefe-mercado', role: 'jefe' },
    { id: 'otra-consola', role: 'especialista' }
  ]);
});
