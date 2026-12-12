'use strict';

/**
 * D31 (wiki/mejoras): the generated PROTOCOL.md told EVERY agent to keep its
 * task reflected in the hive-root `tasks.json`. Since D26 (PR #37) the sandbox
 * makes the hive root read-only for everyone except GOD, so an agent that obeys
 * the protocol loses a turn on "Read-only file system". The protocol must say
 * that GOD is the sole scribe of the ledger and that other agents report their
 * task status by mail instead of writing `tasks.json`.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const { HiveManager } = loadTs('src/main/hive.ts');

async function protocolOf(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'md-protocol-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const hive = new HiveManager(() => home);
  await hive.ensureAgent(
    { id: 'god-1', name: 'Michael', provider: 'claude', cwd: home, isGod: true },
    {}
  );
  const root = path.join(home, 'hive');
  return fs.readFileSync(path.join(root, 'PROTOCOL.md'), 'utf8');
}

test('the protocol does not ask sandboxed agents to write tasks.json', async (t) => {
  const protocol = await protocolOf(t);
  const start = protocol.indexOf('## The work: board.md vs tasks.json');
  assert.ok(start >= 0, 'the protocol keeps its ledger section');
  const end = protocol.indexOf('## Asking the human', start);
  const section = protocol.slice(start, end > start ? end : undefined);

  assert.ok(
    !/Keep the task you're working reflected in its status/.test(section),
    'the protocol must not tell every agent to maintain tasks.json (the sandbox makes the hive root read-only for them)'
  );
});

test('the protocol names GOD as the sole keeper of tasks.json and routes status by mail', async (t) => {
  const protocol = await protocolOf(t);
  const start = protocol.indexOf('## The work: board.md vs tasks.json');
  const end = protocol.indexOf('## Asking the human', start);
  const section = protocol.slice(start, end > start ? end : undefined);

  assert.ok(
    /god agent is its sole scribe/i.test(section),
    'the ledger section must say the god agent is its sole scribe'
  );
  assert.ok(
    /read-only/i.test(section),
    'the ledger section must explain the hive root is read-only for the other agents'
  );
  assert.ok(
    /by mail|into your outbox|your inbox/i.test(section),
    'the ledger section must route task-status reporting through mail instead of the file'
  );
});