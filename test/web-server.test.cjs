'use strict';
// Slice web vertical: 401 sin token (ERR-W01), pty.list ok, push hive:* en vivo.
// Requiere build previo (`npm run build:web`). Sin node-pty nativo el caso de
// pty se salta con mensaje (el server debe seguir vivo: ERR-W07, no crash).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const TOKEN = 'smoke-test-token-12345';
const PUBLIC_HOST = 'reset.publico.test';
let srv, base, wsUrl, stateDir, harnessHome;

async function http(path, headers = {}) {
  const r = await fetch(base + path, { headers });
  let body = null;
  try { body = await r.json(); } catch { /* no-json */ }
  return { status: r.status, body };
}

function wsConnect(headersOrQuery) {
  const { WebSocket } = require('ws');
  const url = typeof headersOrQuery === 'string' && headersOrQuery.startsWith('?')
    ? wsUrl + headersOrQuery
    : wsUrl;
  const headers = typeof headersOrQuery === 'object' ? headersOrQuery : undefined;
  return new WebSocket(url, headers ? { headers } : undefined);
}

function wsInvoke(ws, method, params = {}) {
  const id = `${method}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting ${method}`)), 15000);
    const onMsg = (raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg && msg.id === id) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

before(async () => {
  stateDir = mkdtempSync(join(tmpdir(), 'md-web-smoke-userdata-'));
  harnessHome = mkdtempSync(join(tmpdir(), 'md-web-smoke-hive-'));
  process.env.MD_USERDATA = stateDir;
  process.env.HARNESS_HOME = harnessHome;
  process.env.WEB_TOKEN = TOKEN;
  process.env.RESET_HOST_PUBLICO = PUBLIC_HOST;
  const { startWebServer } = require('../out/web/main/server.js');
  srv = await startWebServer({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${srv.port}`;
  wsUrl = `ws://127.0.0.1:${srv.port}/cth/v1`;
});

after(async () => {
  await srv?.close();
  rmSync(stateDir, { recursive: true, force: true });
  rmSync(harnessHome, { recursive: true, force: true });
});

test('sin token → 401 ERR-W01 (upgrade WS)', async () => {
  const { WebSocket } = require('ws');
  const err = await new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    ws.on('unexpected-response', (_req, res) => resolve({ status: res.statusCode }));
    ws.on('open', () => resolve({ status: 101 }));
    ws.on('error', () => {});
  });
  assert.equal(err.status, 401);
});

test('sin token → 401 ERR-W01 (HTTP)', async () => {
  const r = await http('/cth/v1');
  assert.equal(r.status, 401);
  assert.equal(r.body?.error?.code, 'ERR-W01');
});

test('healthz abierto (Docker HEALTHCHECK)', async () => {
  const r = await http('/healthz');
  assert.equal(r.status, 200);
  assert.equal(r.body?.ok, true);
  assert.equal(r.body?.mode, 'web');
});

test('public hostname: the console WebSocket and /healthz are refused even with a valid token', async () => {
  const { WebSocket } = require('ws');
  const status = await new Promise((resolve) => {
    const ws = new WebSocket(`${wsUrl}?token=${TOKEN}`, { headers: { Host: `${PUBLIC_HOST}:443` } });
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
    ws.on('open', () => { ws.close(); resolve(101); });
    ws.on('error', () => resolve('error'));
  });
  assert.equal(status, 404, 'no console on the public host');
  const health = await new Promise((resolve, reject) => {
    const req = require('node:http').request(`${base}/healthz`, { headers: { Host: PUBLIC_HOST } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(health, 404, 'healthz (version, hive state) is not exposed on the public host');
  const { WebSocket: W2 } = require('ws');
  const own = await new Promise((resolve) => {
    const ws = new W2(`${wsUrl}?token=${TOKEN}`);
    ws.on('open', () => { ws.close(); resolve(101); });
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
    ws.on('error', () => resolve('error'));
  });
  assert.equal(own, 101, 'other hosts keep the console');
});

test('pty.list ok + método Electron-only → ERR-W06', async (t) => {
  if (!srv.core.ptyAvailable) {
    t.skip('node-pty nativo ausente en esta máquina');
    return;
  }
  const ws = wsConnect(`?token=${TOKEN}`);
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const list = await wsInvoke(ws, 'pty.list');
  assert.equal(list.ok, true);
  assert.ok(Array.isArray(list.data));
  const w06 = await wsInvoke(ws, 'dialog:chooseFolder');
  assert.equal(w06.ok, false);
  assert.equal(w06.error?.code, 'ERR-W06');
  ws.close();
});

test('hive.send en vivo → push hive:* por el mismo WS', async () => {
  const ws = wsConnect({ Authorization: `Bearer ${TOKEN}` });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const push = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting hive push')), 15000);
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg && typeof msg.channel === 'string' && msg.channel.startsWith('hive:')) {
        clearTimeout(timer);
        resolve(msg);
      }
    });
  });
  const resp = await wsInvoke(ws, 'hive.send', {
    msg: { to: 'god', subject: 'smoke', body: 'ping' },
    from: 'web-smoke'
  });
  assert.equal(resp.ok, true);
  const evt = await push;
  assert.ok(evt.channel.startsWith('hive:'));
  ws.close();
});

test('pty.spawn sale rápido → push pty:exit:<id>', async (t) => {
  if (!srv.core.ptyAvailable) {
    t.skip('node-pty nativo ausente en esta máquina');
    return;
  }
  const ws = wsConnect(`?token=${TOKEN}`);
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const id = `smoke-${Date.now()}`;
  const exitPush = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting pty exit push')), 20000);
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg && msg.channel === `pty:exit:${id}`) {
        clearTimeout(timer);
        resolve(msg);
      }
    });
  });
  const spawned = await wsInvoke(ws, 'pty.spawn', {
    opts: { id, cwd: harnessHome, command: 'true' }
  });
  assert.equal(spawned.ok, true);
  const evt = await exitPush;
  assert.equal(evt.channel, `pty:exit:${id}`);
  ws.close();
});

test('departments over WS: create, assign, push hive:departments, delete', async () => {
  const ws = wsConnect(`?token=${TOKEN}`);
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const pushes = [];
  ws.on('message', (raw) => {
    try { const m = JSON.parse(String(raw)); if (m.channel === 'hive:departments') pushes.push(m.payload); } catch { /* not JSON */ }
  });

  const created = await wsInvoke(ws, 'hive.saveDepartment', { input: { name: 'Finanzas', mission: 'Rentabilidad' } });
  assert.equal(created.ok, true);
  assert.equal(created.data.ok, true);
  assert.equal(created.data.department.id, 'finanzas');

  const list = await wsInvoke(ws, 'hive.departments');
  assert.deepEqual(list.data.map((d) => d.name), ['Finanzas']);

  const bad = await wsInvoke(ws, 'hive.setAgentDepartment', { agentId: 'nobody', departmentId: 'finanzas' });
  assert.equal(bad.data.ok, false);
  assert.equal(bad.data.error, 'Agent not found');

  const invalid = await wsInvoke(ws, 'hive.setAgentDepartment', { agentId: 'x', departmentId: 42 });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error?.code, 'ERR-W03');

  const removed = await wsInvoke(ws, 'hive.deleteDepartment', { id: 'finanzas' });
  assert.deepEqual(removed.data, { ok: true, unassigned: 0 });

  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(pushes.map((p) => p.length), [1, 0], 'one push per successful change, with the full list');
  ws.close();
});

test('internet access: register can grant it, setAgentWebAccess toggles it, a bad value is refused', async () => {
  const ws = wsConnect(`?token=${TOKEN}`);
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const agent = { id: 'investigador-web', name: 'Investigador', cwd: harnessHome, provider: 'pi', role: 'Investigador.' };

  const reg = await wsInvoke(ws, 'hive.register', { agent: { ...agent, webAccess: true } });
  assert.equal(reg.ok, true, JSON.stringify(reg.error));
  assert.equal(reg.data.webAccess, true);
  const again = await wsInvoke(ws, 'hive.register', { agent });
  assert.equal(again.data.webAccess, true, 'a register without the field keeps it');

  const off = await wsInvoke(ws, 'hive.setAgentWebAccess', { agentId: 'investigador-web', webAccess: false });
  assert.deepEqual(off.data, { ok: true });
  assert.equal((await wsInvoke(ws, 'hive.registry')).data.agents['investigador-web'].webAccess, false);

  const bad = await wsInvoke(ws, 'hive.setAgentWebAccess', { agentId: 'investigador-web', webAccess: 'yes' });
  assert.equal(bad.ok, false);
  const ghost = await wsInvoke(ws, 'hive.setAgentWebAccess', { agentId: 'nadie', webAccess: true });
  assert.deepEqual(ghost.data, { ok: false, error: 'Agent not found' });
  ws.close();
});

test('hive.register: registers without a terminal, pins memory.md once, unarchives', async () => {
  const ws = wsConnect(`?token=${TOKEN}`);
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const { readFileSync } = require('node:fs');
  const line = 'Mis instrucciones: reset/agentes/jefe-finanzas.md. Léelas antes de cada turno.';
  const agent = { id: 'jefe-finanzas', name: 'Jefe de Finanzas', cwd: harnessHome, provider: 'opencode', role: 'Jefe de Finanzas.' };

  const first = await wsInvoke(ws, 'hive.register', { agent, memoryFirstLine: line });
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.equal(first.data.id, 'jefe-finanzas');
  assert.equal(first.data.provider, 'opencode');
  const ptys = await wsInvoke(ws, 'pty.list');
  if (srv.core.ptyAvailable) assert.equal(ptys.data.some((p) => String(p.id ?? p).includes('jefe-finanzas')), false, 'no terminal was opened');

  const mem = join(harnessHome, 'hive', 'agents', 'jefe-finanzas', 'memory.md');
  assert.ok(readFileSync(mem, 'utf8').startsWith(line + '\n'));
  await wsInvoke(ws, 'hive.setArchived', { id: 'jefe-finanzas', archived: true });
  await wsInvoke(ws, 'hive.register', { agent, memoryFirstLine: line });
  assert.equal(readFileSync(mem, 'utf8').split(line).length - 1, 1, 'the line is pinned only once');
  const reg = await wsInvoke(ws, 'hive.registry');
  assert.notEqual(reg.data.agents['jefe-finanzas'].archived, true, 'register brings an archived agent back');

  const bad = await wsInvoke(ws, 'hive.register', { agent: { ...agent, id: '../x' } });
  assert.equal(bad.ok, false);
  const noDir = await wsInvoke(ws, 'hive.register', { agent: { ...agent, cwd: join(harnessHome, 'no-such-dir') } });
  assert.equal(noDir.ok, false);
  ws.close();
});
