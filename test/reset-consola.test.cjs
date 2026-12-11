'use strict';
// Console "live mission" view: the read-only data the admin console gets over WS.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const REPO = path.resolve(__dirname, '..');
const { listarMisiones, eventosDeMision, organizacionVisible } = loadTs(path.join(REPO, 'src/main/reset/consola.ts'));

function raiz(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'consola-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function mision(root, id, { eventos = [], resultado, pedido } = {}) {
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pedido.json'), JSON.stringify(pedido ?? { negocio: { nombre: 'Aurora', producto: 'Perfume', sector: 'Perfumería' } }));
  fs.writeFileSync(path.join(dir, 'eventos.jsonl'), eventos.map((e) => JSON.stringify(e)).join('\n') + (eventos.length ? '\n' : ''));
  if (resultado) fs.writeFileSync(path.join(dir, 'resultado.json'), JSON.stringify(resultado));
  return dir;
}

test('listarMisiones: newest first, with business, state and event count', (t) => {
  const root = raiz(t);
  mision(root, 'trb_aaaaaaaaaa', { eventos: [{ ts: '2026-12-11T10:00:00Z', mensaje: 'a' }, { ts: '2026-12-11T10:05:00Z', mensaje: 'b' }], resultado: { estado: 'listo' } });
  mision(root, 'trb_bbbbbbbbbb', { eventos: [{ ts: '2026-12-11T12:00:00Z', mensaje: 'c' }] });
  fs.mkdirSync(path.join(root, 'no-es-mision'));
  const l = listarMisiones(root);
  assert.deepEqual(l.map((m) => m.id), ['trb_bbbbbbbbbb', 'trb_aaaaaaaaaa']);
  assert.deepEqual(l[1], {
    id: 'trb_aaaaaaaaaa', negocio: 'Aurora', producto: 'Perfume', estado: 'listo',
    inicio: '2026-12-11T10:00:00Z', ultimo: '2026-12-11T10:05:00Z', eventos: 2
  });
  assert.equal(l[0].estado, 'en_curso');
});

test('listarMisiones: a missing root is an empty list', () => {
  assert.deepEqual(listarMisiones(path.join(os.tmpdir(), 'no-existe-consola-xyz')), []);
});

test('eventosDeMision: only events after desde, plus the mission state', (t) => {
  const root = raiz(t);
  mision(root, 'trb_cccccccccc', { eventos: [{ mensaje: 'uno' }, { mensaje: 'dos' }, { mensaje: 'tres' }], resultado: { estado: 'listo', resumen: 'Lista' } });
  const r = eventosDeMision(root, 'trb_cccccccccc', 1);
  assert.deepEqual(r.eventos.map((e) => [e.seq, e.mensaje]), [[2, 'dos'], [3, 'tres']]);
  assert.equal(r.estado, 'listo');
  assert.equal(r.resumen, 'Lista');
  assert.equal(r.negocio, 'Aurora');
});

test('eventosDeMision: refuses ids that are not mission ids', (t) => {
  const root = raiz(t);
  for (const id of ['../etc', 'trb_AAAAAAAAAA', '', 'trb_aaaa/../x']) {
    assert.throws(() => eventosDeMision(root, id, 0), /mission id/);
  }
  assert.throws(() => eventosDeMision(root, 'trb_dddddddddd', 0), /not found/);
});

test('organizacionVisible: the 23 identities with only their display fields', () => {
  const org = organizacionVisible(REPO);
  assert.equal(org.length, 23);
  const god = org.find((i) => i.id === 'god');
  assert.deepEqual(Object.keys(god).sort(), ['depto', 'director', 'id', 'nombre', 'rol']);
  assert.equal(god.rol, 'god');
  assert.ok(org.some((i) => i.rol === 'especialista' && i.depto === 'creatividad'));
});

test('correoDeMision: delivered mail naming the mission, once, without bodies', (t) => {
  const { correoDeMision } = loadTs(path.join(REPO, 'src/main/reset/consola.ts'));
  const agents = raiz(t);
  const poner = (agente, partes, m) => {
    const dir = path.join(agents, agente, ...partes);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${m.id}.json`), JSON.stringify(m));
  };
  const m1 = { id: 'm1', from: 'god', to: 'jefe-mercado', act: 'request', subject: 'Investiga key=abc', body: 'MISION=/x/trb_eeeeeeeeee', created_at: '2026-12-11T10:01:00Z' };
  poner('god', ['outbox', '.sent'], m1);
  poner('jefe-mercado', ['inbox', '.done'], m1);
  poner('god', ['inbox', '.done'], { id: 'm2', from: 'jefe-mercado', to: 'god', act: 'done', subject: 'Listo', body: 'trb_eeeeeeeeee listo', created_at: '2026-12-11T10:09:00Z' });
  // The sender's original in outbox/.sent: agent-made id and time, never shown.
  poner('jefe-mercado', ['outbox', '.sent'], { id: 'original', from: 'jefe-mercado', to: 'god', act: 'done', subject: 'Listo', body: 'trb_eeeeeeeeee', created_at: '2026-12-11T15:10:00Z' });
  poner('god', ['inbox'], { id: 'm3', from: 'jefe-finanzas', to: 'god', act: 'inform', subject: 'Otra', body: 'MISION=/x/trb_ffffffffff', created_at: '2026-12-11T10:05:00Z' });
  const l = correoDeMision(agents, 'trb_eeeeeeeeee', (s) => String(s).replace(/key=\S+/, 'key=[redacted]'));
  assert.deepEqual(l, [
    { id: 'm1', from: 'god', to: 'jefe-mercado', act: 'request', subject: 'Investiga key=[redacted]', created_at: '2026-12-11T10:01:00Z' },
    { id: 'm2', from: 'jefe-mercado', to: 'god', act: 'done', subject: 'Listo', created_at: '2026-12-11T10:09:00Z' }
  ]);
  assert.throws(() => correoDeMision(agents, '../x', String), /mission id/);
  assert.deepEqual(correoDeMision(path.join(agents, 'no-existe'), 'trb_eeeeeeeeee', String), []);
});
