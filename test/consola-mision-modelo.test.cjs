'use strict';
// Console "live mission" view model, fed with the real events of the example
// mission (trb_9mydaat0gz, 2026-12-11) and the real organization file.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const REPO = path.resolve(__dirname, '..');
const { construirModelo, clasificarHito, duracion } = loadTs(path.join(REPO, 'src/renderer/src/views/mision/modelo.ts'));
const { organizacionVisible } = loadTs(path.join(REPO, 'src/main/reset/consola.ts'));

const ORG = organizacionVisible(REPO);
const EVENTOS = fs.readFileSync(path.join(__dirname, 'fixtures/mision-ejemplo-eventos.jsonl'), 'utf8')
  .split('\n').filter(Boolean).map((l, i) => ({ ...JSON.parse(l), seq: i + 1 }));

test('finished mission: the 9 identities that worked are marked, the other 14 did not take part', () => {
  const m = construirModelo(ORG, EVENTOS, null, false);
  const trabajaron = m.nodos.filter((n) => n.estado === 'termino').map((n) => n.id).sort();
  assert.deepEqual(trabajaron, [
    'especialista-precios', 'generador-landing', 'god', 'investigador-mercado', 'jefe-creatividad',
    'jefe-finanzas', 'jefe-mercado', 'jefe-tecnologia', 'productor-audiovisual'
  ]);
  assert.equal(m.nodos.filter((n) => n.estado === 'sin_participar').length, 14);
  assert.equal(m.resumen.participantes, 9);
  assert.equal(m.resumen.total, 23);
  assert.equal(m.resumen.lugaresUsados, 0);
});

test('decisions become milestones in order: understood, plan, price, second wave, review, return, close', () => {
  const m = construirModelo(ORG, EVENTOS, null, false);
  assert.deepEqual(m.hitos.map((h) => h.tipo), [
    'pedido', 'plan', 'precio', 'ola', 'revision_rechazada', 'devolucion', 'revision_aprobada', 'cierre'
  ]);
  assert.equal(m.resumen.planVersion, 1);
  assert.deepEqual(m.devueltoA, ['finanzas']);
  assert.equal(m.resumen.devoluciones, 1);
});

test('artifacts belong to who produced them, and learnings are counted', () => {
  const m = construirModelo(ORG, EVENTOS, null, false);
  const de = (id) => m.nodos.find((n) => n.id === id).artefactos.map((a) => a.ruta);
  assert.ok(de('productor-audiovisual').includes('anuncio.mp4'));
  assert.ok(de('god').includes('planes/plan-v1.json'));
  assert.ok(de('generador-landing').includes('landing/index.html'));
  assert.ok(m.resumen.artefactos >= 8);
  assert.equal(m.resumen.aprendizajes, 10);
});

test('live mission: slot occupants are working, the queue is waiting, and counts come from the slots', () => {
  const slots = {
    used: 2, max: 8,
    occupants: [{ slot: 1, identity: 'god', role: 'god', since: 'x' }, { slot: 2, identity: 'jefe-mercado', role: 'jefe', since: 'x' }],
    queued: [{ identity: 'copywriter', role: 'especialista', since: 'x' }]
  };
  const m = construirModelo(ORG, EVENTOS.slice(0, 5), slots, true);
  const n = (id) => m.nodos.find((x) => x.id === id);
  assert.equal(n('god').estado, 'trabajando');
  assert.equal(n('god').slot, 1);
  assert.equal(n('jefe-mercado').estado, 'trabajando');
  assert.equal(n('copywriter').estado, 'en_cola');
  assert.equal(m.resumen.lugaresUsados, 2);
  assert.equal(m.resumen.cola, 1);
  // The same slot state is ignored once the mission is over.
  assert.equal(construirModelo(ORG, EVENTOS, slots, false).nodos.find((x) => x.id === 'copywriter').estado, 'sin_participar');
});

test('an event without identity goes to whoever of that department holds a slot', () => {
  const ev = [
    { seq: 1, agente: 'finanzas', identidad: 'especialista-precios', mensaje: 'Tomó el slot 4' },
    { seq: 2, agente: 'finanzas', mensaje: 'Calculando costos', estado: 'trabajando' }
  ];
  const m = construirModelo(ORG, ev, null, false);
  assert.equal(m.nodos.find((x) => x.id === 'especialista-precios').ultimoMensaje, 'Calculando costos');
  assert.equal(m.nodos.find((x) => x.id === 'jefe-finanzas').ultimoMensaje, null);
});

test('clasificarHito leaves ordinary progress out, and duracion formats minutes', () => {
  assert.equal(clasificarHito({ seq: 1, mensaje: 'Calculando costos, precio mínimo y margen' }), null);
  assert.equal(clasificarHito({ seq: 1, mensaje: 'Algo falló', estado: 'error' }).tipo, 'error');
  assert.equal(duracion('2026-12-11T10:00:00Z', '2026-12-11T10:14:18Z'), '14 min 18 s');
  assert.equal(duracion(null, 'x'), '');
});

test('hive mail of a mission: deduplicated, inside its time window, and grouped into edges', () => {
  const { correosDeMision, aristasDeCorreos } = loadTs(path.join(REPO, 'src/renderer/src/views/mision/modelo.ts'));
  const c = (id, from, to, t) => ({ id, from, to, act: 'request', subject: 's', created_at: t });
  const mensajes = [
    c('m1', 'god', 'jefe-mercado', '2026-12-11T10:01:00Z'),
    c('m1', 'god', 'jefe-mercado', '2026-12-11T10:01:00Z'), // same mail in the recipient's inbox
    c('m2', 'jefe-mercado', 'investigador-mercado', '2026-12-11T10:02:00Z'),
    c('m3', 'god', 'jefe-mercado', '2026-12-11T10:03:00Z'),
    c('m0', 'god', 'jefe-finanzas', '2026-12-11T08:00:00Z'), // an older mission
    c('m4', 'god', 'desconocido', '2026-12-11T10:04:00Z')
  ];
  const correos = correosDeMision(mensajes, '2026-12-11T10:00:00Z', '2026-12-11T10:10:00Z');
  assert.deepEqual(correos.map((x) => x.id), ['m1', 'm2', 'm3', 'm4']);
  const aristas = aristasDeCorreos(correos, new Set(['god', 'jefe-mercado', 'investigador-mercado']));
  assert.deepEqual(aristas.map((a) => [a.from, a.to, a.correos]), [
    ['god', 'jefe-mercado', 2], ['jefe-mercado', 'investigador-mercado', 1]
  ]);
  assert.deepEqual(correosDeMision(mensajes, null, null), []);
});

test('replay: whoever holds a slot at the cursor is working, with that slot', () => {
  // Up to GOD's plan: GOD took slot 1 and nobody released it yet.
  const hastaPlan = EVENTOS.slice(0, EVENTOS.findIndex((e) => /^Plan v1/.test(e.mensaje ?? '')) + 1);
  const m = construirModelo(ORG, hastaPlan, null, false, true);
  const god = m.nodos.find((n) => n.id === 'god');
  assert.equal(god.estado, 'trabajando');
  assert.equal(god.slot, 1);
  assert.equal(m.resumen.lugaresUsados, hastaPlan.filter((e) => /^Tom[oó] el slot/.test(e.mensaje ?? '')).length -
    hastaPlan.filter((e) => /^Liber[oó] el slot/.test(e.mensaje ?? '')).length);
  // Without replay the same events leave nobody working.
  assert.equal(construirModelo(ORG, hastaPlan, null, false).nodos.find((n) => n.id === 'god').estado, 'termino');
});
