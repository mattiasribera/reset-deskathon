'use strict';
// Every active agent gets its own skin: a cast character, or a recolored
// variant of one once the agents outnumber the cast.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const { assignAgentSkins, parseSkin, BASE_SKINS } = loadTs(
  path.join(__dirname, '..', 'src/renderer/src/scene/office/agentSkins.ts')
);

const roster = (n) => {
  const list = [];
  for (let i = 1; i < n; i++) list.push({ id: `agent-${String(i).padStart(2, '0')}` });
  // GOD sorts last by id on purpose: it must still be served first.
  list.push({ id: 'zz-god', isGod: true });
  return list;
};
const distinct = (skins) => new Set(Object.values(skins)).size;

test('23 agents without a character get 23 distinct skins', () => {
  const agents = roster(23);
  const skins = assignAgentSkins(agents);
  assert.equal(Object.keys(skins).length, 23);
  assert.equal(distinct(skins), 23);
  for (const a of agents) assert.ok(skins[a.id], `${a.id} has a skin`);
});

test('GOD is served first: it gets the first skin of the pool', () => {
  const skins = assignAgentSkins(roster(23));
  assert.equal(skins['zz-god'], BASE_SKINS[0]);
  assert.equal(skins['agent-01'], BASE_SKINS[1]);
});

test('assignment is deterministic and independent of input order', () => {
  const agents = roster(23);
  const a = assignAgentSkins(agents);
  const b = assignAgentSkins([...agents].reverse());
  assert.deepEqual(a, b);
  assert.deepEqual(assignAgentSkins(agents), a);
});

test('an explicit character is kept and never handed to anyone else', () => {
  const agents = roster(23);
  agents[5] = { ...agents[5], character: 'dwight' };
  const skins = assignAgentSkins(agents);
  assert.equal(skins[agents[5].id], 'dwight');
  const others = Object.entries(skins).filter(([id]) => id !== agents[5].id).map(([, s]) => s);
  assert.ok(!others.includes('dwight'));
  assert.equal(distinct(skins), 23);
});

test('30 agents are still all distinct, variants included', () => {
  const skins = assignAgentSkins(roster(30));
  assert.equal(distinct(skins), 30);
  const variants = Object.values(skins).filter((s) => parseSkin(s).variant > 0);
  assert.equal(variants.length, 30 - BASE_SKINS.length);
});

test('archived agents take no skin from the pool', () => {
  const agents = [{ id: 'old', archived: true }, ...roster(3)];
  const skins = assignAgentSkins(agents);
  assert.equal(skins.old, undefined);
  assert.equal(distinct(skins), 3);
});

test('parseSkin splits base and variant, and rejects unknown bases', () => {
  assert.deepEqual(parseSkin('pam'), { base: 'pam', variant: 0 });
  assert.deepEqual(parseSkin('pam~2'), { base: 'pam', variant: 2 });
  assert.equal(parseSkin('nobody').base, 'jim');
});
