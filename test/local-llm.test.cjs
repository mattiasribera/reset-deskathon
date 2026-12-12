'use strict';

/** Every agent can run on one self-hosted OpenAI-compatible model (the team's
 *  DGX). The server reads the endpoint from env and the key from a file; the key
 *  reaches the agent only as an env var, never inside a config string. */

const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

const { localLlmFromEnv, withLocalModel, opencodeLocalEnv, spawnWithLocalModel, modeloLocalResponde, isPiCommand, piLocalSetup, piWebAccessExtension } = loadTs('src/main/localLlm.ts');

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

// Clean Pi agents: a hive agent on Pi reads nothing
// from the host (~/.pi, skills, extensions, MCP, prompt templates) and talks to
// the local model; the key is read from the agent's env, never written down.
test('isPiCommand: only the pi binary', () => {
  assert.equal(isPiCommand('pi'), true);
  assert.equal(isPiCommand('pi --model x'), true);
  assert.equal(isPiCommand('/home/u/.local/bin/pi'), true);
  assert.equal(isPiCommand('pip install'), false);
  assert.equal(isPiCommand('opencode'), false);
});

test('piLocalSetup: clean flags, its own config dir, the local model, and the key only in env', () => {
  const llm = { baseUrl: 'http://dgx:3000/api', model: 'qwen4-35b', apiKey: 'sk-test-123' };
  const r = piLocalSetup('pi', llm, '/h/.pi-local/god');
  assert.equal(r.command, 'pi -ns -ne --no-mcp -np --model local/qwen4-35b');
  assert.deepEqual(r.env, {
    PI_CODING_AGENT_DIR: '/h/.pi-local/god',
    PI_OFFLINE: '1', PI_TELEMETRY: '0', PI_SKIP_VERSION_CHECK: '1',
    LOCAL_LLM_API_KEY: 'sk-test-123'
  });
  assert.equal(r.modelsJson.includes('sk-test-123'), false, 'the key is never written to models.json');
  const local = JSON.parse(r.modelsJson).providers.local;
  assert.equal(local.baseUrl, 'http://dgx:3000/api');
  assert.equal(local.api, 'openai-completions');
  assert.equal(local.apiKey, '!printenv LOCAL_LLM_API_KEY');
  assert.equal(local.models[0].id, 'qwen4-35b');
  assert.equal(local.models[0].thinkingLevelMap.medium, 'high', 'Qwen4 rejects "medium"');
  assert.equal(local.models[0].thinkingLevelMap.off, 'off');
});

test('piLocalSetup: an explicit model in the command is kept, the clean flags are still added', () => {
  const r = piLocalSetup('pi --model ollama/x', { baseUrl: 'http://x/v1', model: 'm' }, '/d');
  assert.equal(r.command, 'pi -ns -ne --no-mcp -np --model ollama/x');
  assert.equal('LOCAL_LLM_API_KEY' in r.env, false, 'no key, nothing in env');
  assert.equal(JSON.parse(r.modelsJson).providers.local.apiKey, 'none');
});

test('spawnWithLocalModel: a model from the UI replaces only the model flag, other flags stay', () => {
  assert.deepEqual(spawnWithLocalModel('pi -ns -ne --no-mcp -np --model local/q', ['--model', 'local/q', 'hola']),
    { command: 'pi', args: ['-ns', '-ne', '--no-mcp', '-np', '--model', 'local/q', 'hola'] });
  assert.deepEqual(spawnWithLocalModel('opencode --pure --model local/q', ['-m', 'other']),
    { command: 'opencode', args: ['--pure', '-m', 'other'] });
});

// The demo's Qwen4 reads images (checked against the DGX: it read the text of
// a test PNG), but Pi only sends images to a model that declares them. With
// input ['text'] no agent could look at the video frames or the landing (D11).
test('piLocalSetup: the local model accepts text and images', () => {
  const r = piLocalSetup('pi', { baseUrl: 'http://x/api', model: 'qwen4-35b' }, '/h/.pi-local/god');
  const [m] = JSON.parse(r.modelsJson).providers.local.models;
  assert.deepEqual(m.input, ['text', 'image']);
});

// Internet access is a per-agent permission (webAccess): only an agent that has
// it starts with the pi-web-access extension, loaded by an explicit -e that the
// clean flags (-ne turns off discovery only) still honour.
test('piLocalSetup: an extension path is loaded with -e after the clean flags', () => {
  const r = piLocalSetup('pi', { baseUrl: 'http://x/api', model: 'q' }, '/h/.pi-local/investigador', ['/app/node_modules/pi-web-access/dist/index.js']);
  assert.equal(r.command, 'pi -ns -ne --no-mcp -np -e /app/node_modules/pi-web-access/dist/index.js --model local/q');
});

test('piLocalSetup: without extensions the command is exactly as before', () => {
  const llm = { baseUrl: 'http://x/api', model: 'q' };
  assert.equal(piLocalSetup('pi', llm, '/d', []).command, piLocalSetup('pi', llm, '/d').command);
  assert.equal(piLocalSetup('pi', llm, '/d').command, 'pi -ns -ne --no-mcp -np --model local/q');
});

test('piWebAccessExtension: the installed extension entry, or null when the package is missing', () => {
  const found = piWebAccessExtension();
  assert.ok(found && found.endsWith(require('node:path').join('pi-web-access', 'dist', 'index.js')), String(found));
  assert.ok(require('node:fs').existsSync(found));
  assert.equal(piWebAccessExtension(() => { throw new Error('MODULE_NOT_FOUND'); }), null);
});

test('PI_WEB_SEARCH_CONFIG: search only through keyless Exa, direct HTTP fetch, no browser cookies', () => {
  const { PI_WEB_SEARCH_CONFIG: c } = loadTs('src/main/localLlm.ts');
  assert.equal(c.provider, 'exa');
  assert.deepEqual(c.webSearch.allowedProviders, ['exa'], 'no keyed provider from the server env');
  assert.deepEqual(c.fetchRouting, { providers: ['http'], allowRemoteHostedProviders: false });
  assert.equal(c.allowBrowserCookies, false);
});
