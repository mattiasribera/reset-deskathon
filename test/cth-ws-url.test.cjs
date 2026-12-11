'use strict';

/** The web client connects back to the server that served the page, so the app
 *  works on any host (localhost, LAN, a public domain), not just one tailnet IP. */

const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

function withWindow(location, stored, fn) {
  const prev = global.window;
  global.window = { location, localStorage: { getItem: (k) => (k === 'cth.wsUrl' ? stored : null) } };
  try { return fn(); } finally { global.window = prev; }
}

const { defaultWsUrl } = loadTs('src/renderer/src/api/cthClient.ts');

test('http page → ws on the same host and port', () => {
  assert.equal(withWindow({ protocol: 'http:', host: '127.0.0.1:8898' }, null, defaultWsUrl), 'ws://127.0.0.1:8898/cth/v1');
});

test('https page → wss on the same host', () => {
  assert.equal(withWindow({ protocol: 'https:', host: 'org.example.com' }, null, defaultWsUrl), 'wss://org.example.com/cth/v1');
});

test('a saved URL still wins', () => {
  assert.equal(withWindow({ protocol: 'http:', host: 'a:1' }, 'ws://saved:9/cth/v1', defaultWsUrl), 'ws://saved:9/cth/v1');
});
