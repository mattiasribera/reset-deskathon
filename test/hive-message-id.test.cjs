'use strict';
// An agent writes its outbox mail by hand, so every field in it is untrusted.
// The router already overrides `from`; the id became the inbox file name and
// the hive runs outside the agents' sandbox, so a crafted id could write a
// .json file anywhere the server can (another agent's folder, spawn-requests/)
// or overwrite a mail already in the recipient's inbox.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const { HiveManager } = loadTs('src/main/hive.ts');

async function floor(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'md-message-id-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const hive = new HiveManager(() => home);
  await hive.ensureAgent({ id: 'god-1', name: 'Michael', provider: 'claude', cwd: home, isGod: true });
  await hive.ensureAgent({ id: 'worker-1', name: 'Creed', provider: 'claude', cwd: home });
  await hive.ensureAgent({ id: 'worker-2', name: 'Kevin', provider: 'claude', cwd: home });
  const root = path.join(home, 'hive');
  const outbox = path.join(root, 'agents', 'worker-1', 'outbox');
  const godInbox = path.join(root, 'agents', 'god-1', 'inbox');
  return { hive, root, outbox, godInbox };
}

function mail(outbox, file, fields) {
  fs.writeFileSync(path.join(outbox, file), JSON.stringify({ to: 'god-1', act: 'done', subject: 's', body: 'b', ...fields }), 'utf8');
}

const inboxFiles = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

test('an outbox id with a path cannot write outside the recipient inbox', async (t) => {
  const { hive, root, outbox, godInbox } = await floor(t);
  fs.mkdirSync(path.join(root, 'spawn-requests'), { recursive: true });
  mail(outbox, 'a.json', { id: '../../../spawn-requests/evil' });
  mail(outbox, 'b.json', { id: '../../worker-2/cursor' });
  const cursorBefore = fs.readFileSync(path.join(root, 'agents', 'worker-2', 'cursor.json'), 'utf8');

  assert.equal(hive.routeOnce(), 2);
  assert.deepEqual(fs.readdirSync(path.join(root, 'spawn-requests')), []);
  assert.equal(fs.readFileSync(path.join(root, 'agents', 'worker-2', 'cursor.json'), 'utf8'), cursorBefore);
  const delivered = inboxFiles(godInbox);
  assert.equal(delivered.length, 2, 'both mails still reach god');
  for (const f of delivered) assert.match(f, /^[0-9TZ-]+-[a-z0-9]+\.json$/);
});

test('an outbox id cannot overwrite a mail already in the recipient inbox', async (t) => {
  const { hive, outbox, godInbox } = await floor(t);
  const original = hive.send({ to: 'god-1', act: 'request', subject: 'original', body: 'keep me' }, 'system');
  mail(outbox, 'c.json', { id: original.id, subject: 'impostor' });

  hive.routeOnce();
  const kept = JSON.parse(fs.readFileSync(path.join(godInbox, `${original.id}.json`), 'utf8'));
  assert.equal(kept.subject, 'original');
  assert.equal(inboxFiles(godInbox).length, 2);
});

test('the router stamps the time and reads booleans strictly', async (t) => {
  const { hive, outbox, godInbox } = await floor(t);
  const before = Date.now();
  mail(outbox, 'd.json', { created_at: '2099-01-01T00:00:00.000Z', requires_reply: 'False', needs_human: 'true', hops: '0' });

  hive.routeOnce();
  const [f] = inboxFiles(godInbox);
  const m = JSON.parse(fs.readFileSync(path.join(godInbox, f), 'utf8'));
  assert.ok(Date.parse(m.created_at) >= before - 1000 && Date.parse(m.created_at) <= Date.now() + 1000, m.created_at);
  assert.equal(m.requires_reply, false, 'a "done" asks for no reply unless it says true');
  assert.equal(m.needs_human, false);
  assert.equal(m.hops, 0);
});

test('a well-formed mail keeps its fields and a system id is still honoured', async (t) => {
  const { hive, outbox, godInbox } = await floor(t);
  mail(outbox, 'e.json', { act: 'request', subject: 'normal', in_reply_to: 'x-1', conversation: 'conv-1', requires_reply: true });
  hive.routeOnce();
  const [f] = inboxFiles(godInbox);
  const m = JSON.parse(fs.readFileSync(path.join(godInbox, f), 'utf8'));
  assert.equal(m.from, 'worker-1');
  assert.equal(m.subject, 'normal');
  assert.equal(m.in_reply_to, 'x-1');
  assert.equal(m.conversation, 'conv-1');
  assert.equal(m.requires_reply, true);

  const sent = hive.send({ id: 'sys-fixed-1', to: 'god-1', subject: 'from the server' }, 'system');
  assert.equal(sent.id, 'sys-fixed-1');
  assert.ok(fs.existsSync(path.join(godInbox, 'sys-fixed-1.json')));
});

// Independent review of PR #42: `to` became agents/<to>/inbox, so "../../x"
// delivered outside the agents folder. A recipient must be a plain id.
test('an outbox "to" with a path bounces to god and writes nothing outside', async (t) => {
  const { hive, root, outbox, godInbox } = await floor(t);
  const victim = path.join(path.dirname(root), 'victim', 'inbox');
  fs.mkdirSync(victim, { recursive: true });
  mail(outbox, 'f.json', { to: '../../victim', subject: 'escape' });
  fs.mkdirSync(path.join(root, 'agents', 'worker-1', 'x', 'inbox'), { recursive: true });
  mail(outbox, 'g.json', { to: 'worker-1/x', subject: 'nested' });

  hive.routeOnce();
  assert.deepEqual(fs.readdirSync(victim), []);
  assert.deepEqual(fs.readdirSync(path.join(root, 'agents', 'worker-1', 'x', 'inbox')), []);
  const subjects = inboxFiles(godInbox).map((f) => JSON.parse(fs.readFileSync(path.join(godInbox, f), 'utf8')).subject);
  assert.equal(subjects.length, 2);
  for (const s of subjects) assert.match(s, /^\[undeliverable/);
  assert.equal(hive.logTail(50).filter((e) => e.kind === 'drop' && e.reason === 'no-inbox').length, 2);
});

test('a negative or non-integer hops count cannot slip past the loop guard', async (t) => {
  const { hive, outbox, godInbox } = await floor(t);
  mail(outbox, 'h.json', { hops: -100 });
  mail(outbox, 'i.json', { hops: 2.5 });
  hive.routeOnce();
  for (const f of inboxFiles(godInbox)) assert.equal(JSON.parse(fs.readFileSync(path.join(godInbox, f), 'utf8')).hops, 0);
});
