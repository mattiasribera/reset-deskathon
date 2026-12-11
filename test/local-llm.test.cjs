'use strict';

/** Every agent can run on one self-hosted OpenAI-compatible model (the team's
 *  DGX). The server reads the endpoint from env and the key from a file; the key
 *  reaches the agent only as an env var, never inside a config string. */

const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

const { localLlmFromEnv, withLocalModel, opencodeLocalEnv, spawnWithLocalModel, modeloLocalResponde } = loadTs('src/main/localLlm.ts');

const files = { '/secrets/llm-key': 'sk-test-123\n' };
const readFile = (p) => {
  if (!(p in files)) throw new Error('ENOENT');
  return files[p];
};

test('no LOCAL_LLM_BASE_URL → local model is off', () => {
  assert.equal(localLlmFromEnv({}, readFile), null);
});

test('endpoint, model and key (from the key file, trimmed) come from env', () => {
  const llm = localLlmFromEnv(
    { LOCAL_LLM_BASE_URL: 'http://10.77.72.233:3000/api/', LOCAL_LLM_MODEL: 'qwen4-35b', LOCAL_LLM_API_KEY_FILE: '/secrets/llm-key' },
    readFile
  );
  assert.deepEqual(llm, { baseUrl: 'http://10.77.72.233:3000/api', model: 'qwen4-35b', apiKey: 'sk-test-123' });
});

test('inline LOCAL_LLM_API_KEY is used when there is no key file; a missing file is not fatal', () => {
  assert.equal(localLlmFromEnv({ LOCAL_LLM_BASE_URL: 'http://x/v1', LOCAL_LLM_API_KEY: 'k' }, readFile).apiKey, 'k');
  assert.equal(localLlmFromEnv({ LOCAL_LLM_BASE_URL: 'http://x/v1', LOCAL_LLM_API_KEY_FILE: '/nope' }, readFile).apiKey, undefined);
  assert.equal(localLlmFromEnv({ LOCAL_LLM_BASE_URL: 'http://x/v1' }, readFile).model, 'local');
});

test('an opencode command without a model gets the local model; an explicit model is kept', () => {
  assert.equal(withLocalModel('opencode', 'qwen4-35b'), 'opencode --model local/qwen4-35b');
  assert.equal(withLocalModel('opencode --foo', 'qwen4-35b'), 'opencode --foo --model local/qwen4-35b');
  assert.equal(withLocalModel('opencode --model anthropic/claude-x', 'qwen4-35b'), 'opencode --model anthropic/claude-x');
  assert.equal(withLocalModel('opencode -m local/other', 'qwen4-35b'), 'opencode -m local/other');
});

test('non-opencode commands are left alone', () => {
  assert.equal(withLocalModel('claude --model x', 'qwen4-35b'), 'claude --model x');
  assert.equal(withLocalModel('bash', 'qwen4-35b'), 'bash');
});

test('opencode env: provider points at the endpoint, key only as {env:…}, isolated config home', () => {
  const llm = { baseUrl: 'http://10.77.72.233:3000/api', model: 'qwen4-35b', apiKey: 'sk-test-123' };
  const env = opencodeLocalEnv(llm, { command: 'opencode --model local/qwen4-35b', autoMode: true, configHome: '/h/opencode-xdg' });
  assert.equal(env.LOCAL_LLM_API_KEY, 'sk-test-123');
  assert.equal(env.XDG_CONFIG_HOME, '/h/opencode-xdg');
  assert.ok(!env.OPENCODE_CONFIG_CONTENT.includes('sk-test-123'), 'the key must not be written into the config string');
  const cfg = JSON.parse(env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(cfg.provider.local.options, { baseURL: 'http://10.77.72.233:3000/api', apiKey: '{env:LOCAL_LLM_API_KEY}' });
  assert.ok(cfg.provider.local.models['qwen4-35b']);
  assert.deepEqual(cfg.permission, { edit: 'allow', bash: 'allow', webfetch: 'allow' });
  assert.equal(cfg.autoupdate, false);
});

test('opencode env: the model named in the command is registered; no auto mode → no blanket permission; no key → no key var', () => {
  const env = opencodeLocalEnv({ baseUrl: 'http://x/v1', model: 'qwen4-35b' }, { command: 'opencode -m local/other', autoMode: false, configHome: '/h' });
  const cfg = JSON.parse(env.OPENCODE_CONFIG_CONTENT);
  assert.ok(cfg.provider.local.models.other && cfg.provider.local.models['qwen4-35b']);
  assert.equal(cfg.permission, undefined);
  assert.equal('LOCAL_LLM_API_KEY' in env, false);
  assert.equal('apiKey' in cfg.provider.local.options, false);
});

test('opencode env: the hive mailbox and missions folders are reachable without a prompt, nothing else', () => {
  const llm = { baseUrl: 'http://x/api', model: 'm', apiKey: '' };
  const env = opencodeLocalEnv(llm, { command: 'opencode', autoMode: false, configHome: '/c', externalDirs: ['/h/hive', '/h/misiones/'] });
  const cfg = JSON.parse(env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(cfg.permission, { external_directory: { '/h/hive/**': 'allow', '/h/misiones/**': 'allow' } });
  const auto = JSON.parse(opencodeLocalEnv(llm, { command: 'opencode', autoMode: true, configHome: '/c', externalDirs: ['/h/hive'] }).OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(auto.permission, { edit: 'allow', bash: 'allow', webfetch: 'allow', external_directory: { '/h/hive/**': 'allow' } });
  const none = JSON.parse(opencodeLocalEnv(llm, { command: 'opencode', autoMode: false, configHome: '/c' }).OPENCODE_CONFIG_CONTENT);
  assert.equal(none.permission, undefined);
});

test('opencode env: a root or relative folder never opens the whole disk', () => {
  const llm = { baseUrl: 'http://x/api', model: 'm', apiKey: '' };
  const env = opencodeLocalEnv(llm, { command: 'opencode', autoMode: false, configHome: '/c', externalDirs: ['/', 'misiones', '/h/hive/agents/a'] });
  assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT).permission, { external_directory: { '/h/hive/agents/a/**': 'allow' } });
});

test('opencode env: a folder ending in /* opens only its top level', () => {
  const llm = { baseUrl: 'http://x/api', model: 'm', apiKey: '' };
  const env = opencodeLocalEnv(llm, { command: 'opencode', autoMode: false, configHome: '/c', externalDirs: ['/h/hive/*', '/*', '/h/hive/agents/a'] });
  assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT).permission, { external_directory: { '/h/hive/*': 'allow', '/h/hive/agents/a/**': 'allow' } });
});

test('spawnWithLocalModel: the PTY gets one executable and the model flag as args, once', () => {
  // The model flag travels in args (a '/' in command would make it a path) and before the hive's args.
  assert.deepEqual(spawnWithLocalModel('opencode --model local/qwen', ['--prompt', 'hi']),
    { command: 'opencode', args: ['--model', 'local/qwen', '--prompt', 'hi'] });
  // The UI already passes --model: it is not added a second time.
  assert.deepEqual(spawnWithLocalModel('opencode --model local/qwen', ['--model', 'local/qwen', '--prompt', 'hi']),
    { command: 'opencode', args: ['--model', 'local/qwen', '--prompt', 'hi'] });
  assert.deepEqual(spawnWithLocalModel('opencode --model local/qwen', ['-m', 'other']),
    { command: 'opencode', args: ['-m', 'other'] });
  assert.deepEqual(spawnWithLocalModel('opencode --model local/qwen', undefined),
    { command: 'opencode', args: ['--model', 'local/qwen'] });
});

test('D23 modeloLocalResponde: true only when the endpoint answers and lists the model', async () => {
  const llm = { baseUrl: 'http://dgx:3000/api', model: 'qwen4-35b', apiKey: 'sk-test-123' };
  const pedidos = [];
  const responde = (status, cuerpo) => async (url, init) => {
    pedidos.push({ url, auth: init.headers.Authorization });
    return { ok: status >= 200 && status < 300, status, json: async () => cuerpo };
  };
  assert.equal(await modeloLocalResponde(llm, responde(200, { data: [{ id: 'otro' }, { id: 'qwen4-35b' }] })), true);
  assert.deepEqual(pedidos[0], { url: 'http://dgx:3000/api/models', auth: 'Bearer sk-test-123' });
  assert.equal(await modeloLocalResponde(llm, responde(200, { data: [{ id: 'otro' }] })), false, 'model not served');
  assert.equal(await modeloLocalResponde(llm, responde(401, {})), false, 'bad key');
  assert.equal(await modeloLocalResponde(llm, responde(502, {})), false, 'tunnel up, model down');
  assert.equal(await modeloLocalResponde(llm, async () => { throw new Error('ECONNREFUSED'); }), false);
  const cuelga = (url, init) => new Promise((_, rechazar) => init.signal.addEventListener('abort', () => rechazar(new Error('aborted'))));
  const t0 = Date.now();
  assert.equal(await modeloLocalResponde(llm, cuelga, 50), false, 'gives up after the timeout');
  assert.ok(Date.now() - t0 < 2000);
  pedidos.length = 0;
  await modeloLocalResponde({ baseUrl: 'http://x/v1', model: 'm' }, responde(200, { data: [{ id: 'm' }] }));
  assert.equal(pedidos[0].auth, undefined, 'no key, no Authorization header');
});

// D21 (wiki/mejoras): the hive's OpenCode read the host user's ~/.claude (global
// CLAUDE.md and ~300 skills) and ~/.agents skills: 58.5K tokens before GOD read
// its mail, 20.6K without them. An agent sees only its identity and the repo.
test('D21 opencodeLocalEnv: the agent never loads the host user\'s Claude Code files, skills or plugins', () => {
  for (const autoMode of [true, false]) {
    const env = opencodeLocalEnv({ baseUrl: 'http://x/v1', model: 'm' }, { command: 'opencode', autoMode, configHome: '/h' });
    assert.equal(env.OPENCODE_DISABLE_CLAUDE_CODE, '1');
    assert.equal(env.OPENCODE_DISABLE_EXTERNAL_SKILLS, '1');
    assert.equal(env.OPENCODE_DISABLE_DEFAULT_PLUGINS, '1');
    assert.equal(env.XDG_CONFIG_HOME, '/h', 'the config home isolation stays');
  }
});
