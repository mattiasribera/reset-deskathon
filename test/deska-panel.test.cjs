// Validates deska-panel/ against the Deska community-panel rules that Deska
// and deska.dev enforce at load and review time. Rules come from the official
// docs: https://deska.dev/docs/panel-manifest and https://deska.dev/docs/panel-mcp
// Run with: node --test test/deska-panel.test.cjs
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const PANEL_DIR = join(__dirname, '..', 'deska-panel');
const MANIFEST_PATH = join(PANEL_DIR, 'panel.json');

function loadManifest() {
  assert.ok(existsSync(MANIFEST_PATH), 'deska-panel/panel.json must exist');
  return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
}

test('panel.json is a valid community-panel manifest', () => {
  const m = loadManifest();
  assert.equal(m.schema, 1, 'schema must be 1');
  assert.match(m.id, /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'id must be 3-40 lowercase letters, digits and dashes');
  assert.ok(m.id.length >= 3 && m.id.length <= 40, 'id length must be 3-40');
  assert.ok(typeof m.name === 'string' && m.name.length > 0 && m.name.length <= 40, 'name must be 1-40 chars');
  assert.match(m.version, /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, 'version must be semver');
  assert.ok(m.version.length <= 64, 'version must be <= 64 chars');
  assert.ok(typeof m.description === 'string' && m.description.length > 0 && m.description.length <= 140, 'description must be 1-140 chars');
  assert.ok(!/[\n\r]/.test(m.description), 'description must be one line');
  assert.ok(typeof m.author === 'string' && m.author.length > 0 && m.author.length <= 40, 'author must be 1-40 chars');
  assert.ok(typeof m.sdk === 'number' && m.sdk >= 8, 'sdk must be >= 8 (agent.summary needs sdk 8 / desktop 2.9.0)');
});

test('MCP panel declares the agent permission and no network hosts', () => {
  const m = loadManifest();
  assert.ok(Array.isArray(m.permissions), 'permissions must be a list');
  assert.ok(m.permissions.includes('agent'), 'an MCP panel needs the "agent" permission');
  const allowed = new Set(['notify', 'open-url', 'clipboard-write', 'account', 'agent']);
  for (const p of m.permissions) assert.ok(allowed.has(p), `unknown permission "${p}"`);
  // Deska refuses a package that declares agent together with network hosts,
  // embeds, signedInEmbeds, account or open-url (the MCP sandbox has no sites).
  assert.deepEqual(m.network ?? [], [], 'an MCP panel cannot declare network hosts');
  assert.deepEqual(m.embeds ?? [], [], 'an MCP panel cannot declare embeds');
  assert.ok(!m.signedInEmbeds, 'an MCP panel cannot declare signedInEmbeds');
  assert.ok(!m.permissions.includes('account'), 'an MCP panel cannot declare the account permission');
  assert.ok(!m.permissions.includes('open-url'), 'an MCP panel cannot declare open-url');
});

test('agent summary and actions follow Deska MCP rules', () => {
  const m = loadManifest();
  const agent = m.agent;
  assert.ok(agent && typeof agent === 'object', 'agent block is missing');
  const summary = String(agent.summary ?? '').trim();
  assert.ok(summary.length >= 1 && summary.length <= 200, 'agent.summary must be 1-200 chars');
  assert.ok(!/[\n\r]/.test(agent.summary), 'agent.summary must be one line');
  for (const a of agent.actions ?? []) {
    assert.match(a.name, /^[a-z][a-z0-9_]*$/, `action name "${a.name}" must be snake_case`);
    assert.ok((m.id.replace(/-/g, '_') + '__' + a.name).length <= 64, `tool name for ${a.name} would exceed 64 chars`);
    assert.ok(typeof a.description === 'string' && a.description.length > 0, `${a.name} needs a description`);
    assert.ok(!/[\n\r]/.test(a.description), `${a.name} description must be one line`);
    assert.ok(a.kind === 'read' || a.kind === 'write', `${a.name} kind must be "read" or "write"`);
    assert.ok(a.input && a.input.type === 'object', `${a.name} needs an object input schema`);
    if (a.kind === 'read') {
      assert.ok(a.output && a.output.type === 'object', `${a.name} (read) needs an output schema`);
    } else {
      assert.ok(a.output === undefined, `${a.name} (write) must not declare an output schema`);
    }
  }
});

test('panel entry and referenced assets exist', () => {
  const m = loadManifest();
  const entry = m.contributes && m.contributes.panel && m.contributes.panel.entry;
  assert.ok(entry, 'contributes.panel.entry is missing');
  const entryPath = join(PANEL_DIR, entry);
  assert.ok(existsSync(entryPath), `entry file "${entry}" is missing`);
  const html = readFileSync(entryPath, 'utf8');
  assert.ok(html.includes('/__deska/sdk.js'), 'entry must load the Deska SDK as a classic script');
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const ref = match[1];
    if (ref.startsWith('/') || ref.startsWith('http') || ref.startsWith('data:')) continue;
    assert.ok(existsSync(join(PANEL_DIR, ref)), `referenced asset "${ref}" is missing`);
  }
});

test('icon exists when declared', () => {
  const m = loadManifest();
  if (m.icon) assert.ok(existsSync(join(PANEL_DIR, m.icon)), `icon "${m.icon}" is missing`);
});
