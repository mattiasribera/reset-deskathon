'use strict';

/**
 * Departments group agents into an organization: each department has a name,
 * an optional mission and at most one director. Membership lives in the hive
 * registry (durable, readable by agents and the CEO), and department records
 * live in hive/departments.json.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const { HiveManager } = loadTs('src/main/hive.ts');

async function org(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-departments-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const hive = new HiveManager(() => home);
  await hive.ensureAgent({ id: 'god', name: 'CEO', provider: 'claude', cwd: home, isGod: true });
  await hive.ensureAgent({ id: 'ana', name: 'Ana', provider: 'claude', cwd: home });
  await hive.ensureAgent({ id: 'leo', name: 'Leo', provider: 'claude', cwd: home });
  return { home, hive };
}

const identity = (home, id) => fs.readFileSync(path.join(home, 'hive', 'agents', id, 'identity.md'), 'utf8');

test('creates, lists and renames departments, persisted in hive/departments.json', async (t) => {
  const { home, hive } = await org(t);

  const created = hive.saveDepartment({ name: 'Finance', mission: 'Keep the business profitable' });
  assert.equal(created.ok, true);
  assert.equal(created.department.id, 'finance');
  const market = hive.saveDepartment({ name: 'Market Intelligence' });
  assert.equal(market.department.id, 'market-intelligence');

  assert.deepEqual(hive.departments().map((d) => d.name), ['Finance', 'Market Intelligence']);

  const renamed = hive.saveDepartment({ id: 'finance', name: 'Finance & Pricing' });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.department.mission, 'Keep the business profitable', 'rename keeps other fields');

  const onDisk = JSON.parse(fs.readFileSync(path.join(home, 'hive', 'departments.json'), 'utf8'));
  assert.deepEqual(onDisk.departments.map((d) => [d.id, d.name]), [
    ['finance', 'Finance & Pricing'],
    ['market-intelligence', 'Market Intelligence']
  ]);
});

test('department ids stay unique and names are required', async (t) => {
  const { hive } = await org(t);
  hive.saveDepartment({ name: 'Creative' });
  const second = hive.saveDepartment({ name: 'Creative' });
  assert.equal(second.ok, true);
  assert.equal(second.department.id, 'creative-2');

  const empty = hive.saveDepartment({ name: '   ' });
  assert.equal(empty.ok, false);
  assert.equal(empty.error, 'Department name is required');

  const unknown = hive.saveDepartment({ id: 'nope', name: 'X' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error, 'Department not found');
});

test('assigns agents to a department with a single director and writes it into identity.md', async (t) => {
  const { home, hive } = await org(t);
  hive.saveDepartment({ name: 'Finance' });

  assert.equal(hive.setAgentDepartment('ana', 'finance', true).ok, true);
  assert.equal(hive.setAgentDepartment('leo', 'finance', false).ok, true);
  assert.match(identity(home, 'ana'), /^- Department: Finance \(director\)$/m);
  assert.match(identity(home, 'leo'), /^- Department: Finance$/m);

  // Promoting Leo demotes Ana: one director per department.
  hive.setAgentDepartment('leo', 'finance', true);
  const reg = hive.registry();
  assert.equal(reg.agents.leo.isDirector, true);
  assert.equal(reg.agents.ana.isDirector, false);
  assert.match(identity(home, 'ana'), /^- Department: Finance$/m);

  assert.equal(hive.setAgentDepartment('ana', 'ghost').error, 'Department not found');
  assert.equal(hive.setAgentDepartment('ghost', 'finance').error, 'Agent not found');

  // null removes the agent from its department.
  hive.setAgentDepartment('ana', null);
  assert.equal(hive.registry().agents.ana.departmentId, undefined);
  assert.doesNotMatch(identity(home, 'ana'), /Department:/);
});

test('a respawn without department fields keeps the membership', async (t) => {
  const { home, hive } = await org(t);
  hive.saveDepartment({ name: 'Finance' });
  hive.setAgentDepartment('ana', 'finance', true);

  await hive.ensureAgent({ id: 'ana', name: 'Ana', provider: 'claude', cwd: home });
  const ana = hive.registry().agents.ana;
  assert.equal(ana.departmentId, 'finance');
  assert.equal(ana.isDirector, true);
  assert.match(identity(home, 'ana'), /^- Department: Finance \(director\)$/m);
});

test('a spawn can place the new agent straight into a department', async (t) => {
  const { hive, home } = await org(t);
  hive.saveDepartment({ name: 'Technology' });
  await hive.ensureAgent({ id: 'dev', name: 'Dev', provider: 'opencode', cwd: home, departmentId: 'technology', isDirector: true });
  assert.equal(hive.registry().agents.dev.departmentId, 'technology');
  assert.equal(hive.registry().agents.dev.isDirector, true);
});

test('deleting a department unassigns its agents without deleting them', async (t) => {
  const { hive } = await org(t);
  hive.saveDepartment({ name: 'Audit' });
  hive.setAgentDepartment('ana', 'audit', true);

  const res = hive.deleteDepartment('audit');
  assert.deepEqual(res, { ok: true, unassigned: 1 });
  assert.deepEqual(hive.departments(), []);
  const ana = hive.registry().agents.ana;
  assert.ok(ana, 'agent record survives');
  assert.equal(ana.departmentId, undefined);
  assert.equal(ana.isDirector, undefined);
  assert.equal(hive.deleteDepartment('audit').error, 'Department not found');
});

test('mail to dept:<id> reaches the director, or the CEO when there is none', async (t) => {
  const { hive } = await org(t);
  hive.saveDepartment({ name: 'Finance' });
  hive.saveDepartment({ name: 'Creative' });
  hive.setAgentDepartment('ana', 'finance', true);

  hive.send({ to: 'dept:finance', act: 'request', subject: 'price check' }, 'leo');
  assert.equal(hive.inbox('ana').length, 1);

  hive.send({ to: 'dept:creative', act: 'request', subject: 'make a video' }, 'leo');
  assert.equal(hive.inbox('god').length, 1);
});

// Internet access (webAccess) is its own permission: set only on purpose,
// kept across respawns that do not mention it, and never taken from tags.
test('webAccess: a spawn can grant it, a respawn without it keeps it', async (t) => {
  const { hive, home } = await org(t);
  await hive.ensureAgent({ id: 'inv', name: 'Inv', provider: 'pi', cwd: home, webAccess: true });
  assert.equal(hive.registry().agents.inv.webAccess, true);
  await hive.ensureAgent({ id: 'inv', name: 'Inv', provider: 'pi', cwd: home });
  assert.equal(hive.registry().agents.inv.webAccess, true);
});

test('webAccess: setAgentWebAccess turns it on and off and persists it', async (t) => {
  const { hive, home } = await org(t);
  await hive.ensureAgent({ id: 'ana', name: 'Ana', provider: 'pi', cwd: home });
  assert.equal(hive.registry().agents.ana.webAccess, undefined, 'off by default');
  assert.deepEqual(hive.setAgentWebAccess('ana', true), { ok: true });
  assert.equal(new HiveManager(() => home).registry().agents.ana.webAccess, true);
  assert.deepEqual(hive.setAgentWebAccess('ana', false), { ok: true });
  assert.equal(hive.registry().agents.ana.webAccess, false);
  assert.deepEqual(hive.setAgentWebAccess('nadie', true), { ok: false, error: 'Agent not found' });
});

test('webAccess: a "web" capability tag does not grant internet access', async (t) => {
  const { hive, home } = await org(t);
  await hive.ensureAgent({ id: 'tag', name: 'Tag', provider: 'pi', cwd: home, capabilities: ['web'] });
  assert.notEqual(hive.registry().agents.tag.webAccess, true);
});
