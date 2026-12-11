'use strict';

/** With LOCAL_LLM_BASE_URL set, the self-hosted model replaces the built-in
 *  Claude defaults for new agents and the CEO. Values someone picked on purpose
 *  are kept, and the overlay is never written back to config.json. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'md-local-llm-'));
const electron = require.resolve('electron');
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { getPath: () => userData } } };

const { writeConfig, readConfig } = loadTs('src/main/config.ts');
const stored = () => fs.readFileSync(path.join(userData, 'config.json'), 'utf8');

const LOCAL = { LOCAL_LLM_BASE_URL: 'http://10.77.72.233:3000/api', LOCAL_LLM_MODEL: 'qwen4-35b', LOCAL_LLM_API_KEY: 'sk-secret-xyz' };
function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) { prev[k] = process.env[k]; process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  }
}

test.after(() => fs.rmSync(userData, { recursive: true, force: true }));
writeConfig({});
readConfig();

test('without LOCAL_LLM_BASE_URL the defaults stay Claude', () => {
  const c = readConfig();
  assert.equal(c.defaultCommand, 'claude');
  assert.equal(c.godProvider, 'claude');
});

test('with LOCAL_LLM_BASE_URL, factory defaults become opencode + local/<model>', () => {
  withEnv(LOCAL, () => {
    const c = readConfig();
    assert.equal(c.defaultCommand, 'opencode');
    assert.equal(c.godProvider, 'opencode');
    assert.equal(c.godModel, 'local/qwen4-35b');
    assert.equal(c.providerDefaultModels.opencode, 'local/qwen4-35b');
    assert.equal(c.providerBaseUrls.opencode, 'http://10.77.72.233:3000/api');
    assert.ok(!JSON.stringify(c).includes('sk-secret-xyz'), 'the key never enters the config');
  });
});

test('the overlay is not persisted by a later save', () => {
  withEnv(LOCAL, () => {
    writeConfig({ orchestratorMaySpawn: true });
    const disk = JSON.parse(stored());
    assert.equal(disk.godProvider, 'claude');
    assert.equal(disk.defaultCommand, 'claude');
    assert.ok(!stored().includes('local/'), 'no local/ model on disk');
    assert.ok(!stored().includes('10.77.72.233'), 'no endpoint on disk');
  });
});

test('a value picked on purpose is kept', () => {
  writeConfig({ godProvider: 'codex', godModel: 'gpt-5', defaultCommand: 'gemini' });
  withEnv(LOCAL, () => {
    const c = readConfig();
    assert.equal(c.godProvider, 'codex');
    assert.equal(c.godModel, 'gpt-5');
    assert.equal(c.defaultCommand, 'gemini');
  });
});
