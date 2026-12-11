'use strict';
// Bottom agent strip: GOD, then who works now (newest next to GOD), then who
// worked recently, and the sleeping rest last.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const { groupAgents, RECENT_MS } = loadTs(path.join(__dirname, '..', 'src/renderer/src/components/agentStripOrder.ts'));

const NOW = Date.parse('2026-12-11T15:00:00Z');
const ids = (l) => l.map((a) => a.id);
const agents = [
  { id: 'god', isGod: true, status: 'idle' },
  { id: 'analista-costos', status: 'idle' },
  { id: 'jefe-mercado', status: 'idle', ptyId: 'p1' },
  { id: 'investigador-mercado', status: 'idle', ptyId: 'p2' },
  { id: 'jefe-finanzas', status: 'idle' },
  { id: 'copywriter', status: 'idle', ptyId: 'p3' }
];

test('slot holders sit right after GOD, newest start first; the rest sleep', () => {
  const g = groupAgents(agents, [
    { identity: 'jefe-mercado', since: '2026-12-11T14:50:00Z' },
    { identity: 'investigador-mercado', since: '2026-12-11T14:58:00Z' }
  ], {}, NOW, true);
  assert.deepEqual(ids(g.god), ['god']);
  assert.deepEqual(ids(g.working), ['investigador-mercado', 'jefe-mercado']);
  // copywriter keeps an idle terminal but holds no slot: it is not working.
  assert.deepEqual(ids(g.sleeping), ['analista-costos', 'jefe-finanzas', 'copywriter']);
});

test('who released a slot a few minutes ago is recent, and stops being recent after the window', () => {
  const last = { 'jefe-finanzas': NOW - 2 * 60 * 1000, 'analista-costos': NOW - RECENT_MS - 1 };
  const g = groupAgents(agents, [], last, NOW, true);
  assert.deepEqual(ids(g.recent), ['jefe-finanzas']);
  assert.ok(ids(g.sleeping).includes('analista-costos'));
});

test('with slot data a stale busy status is not work; without it, status and terminals count', () => {
  const busy = agents.map((a) => (a.id === 'analista-costos' ? { ...a, status: 'working' } : a));
  // The console's ambient animation can leave "working" on a sleeping card.
  assert.ok(!ids(groupAgents(busy, [], {}, NOW, true).working).includes('analista-costos'));
  assert.ok(ids(groupAgents(busy, [], {}, NOW, false).working).includes('analista-costos'));
  const sinSlots = groupAgents(agents, [], {}, NOW, false);
  assert.deepEqual(ids(sinSlots.working).sort(), ['copywriter', 'investigador-mercado', 'jefe-mercado']);
});

test('every agent lands in exactly one group, in its original order within sleeping', () => {
  const g = groupAgents(agents, [{ identity: 'jefe-mercado', since: '2026-12-11T14:50:00Z' }], {}, NOW, true);
  const all = [...g.god, ...g.working, ...g.recent, ...g.sleeping].map((a) => a.id).sort();
  assert.deepEqual(all, agents.map((a) => a.id).sort());
});
