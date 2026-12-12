'use strict';
// Server-only secrets: OAuth clients, generated keys and encrypted tokens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const { dirSecretos, asegurarDirSecretos, leerClienteOAuth, clave, cifrar, descifrar } =
  loadTs(path.resolve(__dirname, '../src/main/reset/secretos.ts'));

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'secretos-')); }

test('dirSecretos: RESET_SECRETOS wins, otherwise ~/.reset-deska/secretos', () => {
  assert.equal(dirSecretos({ RESET_SECRETOS: '/srv/s' }), '/srv/s');
  assert.equal(dirSecretos({ HOME: '/home/u' }), '/home/u/.reset-deska/secretos');
});

test('asegurarDirSecretos creates the folder with mode 700', () => {
  const d = path.join(tmp(), 'secretos');
  asegurarDirSecretos(d);
  assert.equal(fs.statSync(d).mode & 0o777, 0o700);
});

test('clave is created once, is 32 bytes and its file has mode 600', () => {
  const d = tmp();
  const a = clave(d, 'sesion');
  const b = clave(d, 'sesion');
  assert.equal(a.length, 32);
  assert.ok(a.equals(b));
  assert.ok(!a.equals(clave(d, 'tokens')), 'each name has its own key');
  assert.equal(fs.statSync(path.join(d, 'clave-sesion')).mode & 0o777, 0o600);
});

test('cifrar/descifrar round-trip, and any tampering gives null', () => {
  const k = clave(tmp(), 'tokens');
  const sobre = cifrar(k, '1//refresh-token');
  assert.ok(!sobre.includes('refresh'));
  assert.equal(descifrar(k, sobre), '1//refresh-token');
  const roto = sobre.slice(0, -2) + (sobre.endsWith('A') ? 'BB' : 'AA');
  assert.equal(descifrar(k, roto), null);
  assert.equal(descifrar(clave(tmp(), 'tokens'), sobre), null, 'another key cannot read it');
  assert.equal(descifrar(k, 'basura'), null);
});

test('leerClienteOAuth reads the Google web client and the plain GitHub object', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'google-oauth.json'), JSON.stringify({ web: { client_id: 'g-id', client_secret: 'g-secret' } }));
  fs.writeFileSync(path.join(d, 'github-oauth.json'), JSON.stringify({ client_id: 'h-id', client_secret: 'h-secret' }));
  assert.deepEqual(leerClienteOAuth(d, 'google'), { clientId: 'g-id', clientSecret: 'g-secret' });
  assert.deepEqual(leerClienteOAuth(d, 'github'), { clientId: 'h-id', clientSecret: 'h-secret' });
});

test('leerClienteOAuth returns null for a missing, broken or placeholder file', () => {
  const d = tmp();
  assert.equal(leerClienteOAuth(d, 'google'), null);
  fs.writeFileSync(path.join(d, 'github-oauth.json'), '{no json');
  assert.equal(leerClienteOAuth(d, 'github'), null);
  fs.writeFileSync(path.join(d, 'github-oauth.json'), JSON.stringify({ client_id: 'PEGA_AQUI_EL_CLIENT_ID', client_secret: 'x' }));
  assert.equal(leerClienteOAuth(d, 'github'), null);
  fs.writeFileSync(path.join(d, 'github-oauth.json'), JSON.stringify({ client_id: '', client_secret: 'x' }));
  assert.equal(leerClienteOAuth(d, 'github'), null);
});
