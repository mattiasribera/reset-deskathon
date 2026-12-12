'use strict';
// Signed sessions and the server-only store (users, Google connections, sheets, missions).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const loadTs = require('./load-ts.cjs');

const { firmarSesion, leerSesion, cookieSesion, cookieBorrar } = loadTs(path.resolve(__dirname, '../src/main/reset/sesion.ts'));
const { Almacen } = loadTs(path.resolve(__dirname, '../src/main/reset/almacen.ts'));

const K = crypto.randomBytes(32);
const DIA = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-12T00:00:00Z');
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'almacen-')); }

test('a signed session reads back from the cookie header', () => {
  const v = firmarSesion(K, 'usr_abc', T0);
  assert.equal(leerSesion(K, `otra=1; reset_sesion=${v}`, T0 + DIA), 'usr_abc');
});

test('a tampered, expired or foreign session is rejected', () => {
  const v = firmarSesion(K, 'usr_abc', T0);
  assert.equal(leerSesion(K, `reset_sesion=${v.replace('usr_abc', 'usr_xyz')}`, T0), null);
  assert.equal(leerSesion(K, `reset_sesion=${v}`, T0 + 31 * DIA), null);
  assert.equal(leerSesion(crypto.randomBytes(32), `reset_sesion=${v}`, T0), null);
  assert.equal(leerSesion(K, undefined, T0), null);
  assert.equal(leerSesion(K, 'reset_sesion=', T0), null);
});

test('cookie attributes: Secure except on localhost', () => {
  const remota = cookieSesion('v', false);
  for (const p of ['reset_sesion=v', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000', 'Secure']) assert.ok(remota.includes(p), p);
  assert.ok(!cookieSesion('v', true).includes('Secure'));
  assert.ok(cookieBorrar(false).includes('Max-Age=0'));
});

test('Almacen: user upsert keeps the id and survives a reload', () => {
  const d = tmp();
  const a = new Almacen(d, K);
  const u = a.usuario('google', 'sub-1', 'm@x.com', 'M');
  assert.match(u.id, /^usr_[a-z0-9]{10}$/);
  assert.equal(a.usuario('google', 'sub-1', 'nuevo@x.com', 'M2').id, u.id);
  assert.notEqual(a.usuario('github', 'sub-1', 'm@x.com', 'M').id, u.id, 'same subject, other provider: other user');
  const b = new Almacen(d, K);
  assert.equal(b.usuarioPorId(u.id).email, 'nuevo@x.com');
  assert.equal(b.usuarioPorId('usr_nadie'), null);
});

test('Almacen: the refresh token is stored encrypted and can be deleted', () => {
  const d = tmp();
  const a = new Almacen(d, K);
  const u = a.usuario('google', 's', 'e', 'n');
  a.guardarConexion(u.id, '1//secreto-refresh');
  assert.ok(!fs.readFileSync(path.join(d, 'almacen.json'), 'utf8').includes('secreto-refresh'));
  assert.equal(fs.statSync(path.join(d, 'almacen.json')).mode & 0o777, 0o600);
  assert.equal(new Almacen(d, K).refreshDe(u.id), '1//secreto-refresh');
  a.borrarConexion(u.id);
  assert.equal(a.refreshDe(u.id), null);
});

test('Almacen: sheets per business, mission links and order numbers', () => {
  const a = new Almacen(tmp(), K);
  const u = a.usuario('google', 's', 'e', 'n');
  assert.equal(a.hoja(u.id, 'emp_1'), null);
  a.guardarHoja(u.id, 'emp_1', 'sheet-1');
  a.guardarHoja(u.id, 'emp_2', 'sheet-2');
  assert.equal(a.hoja(u.id, 'emp_1'), 'sheet-1');
  a.vincularTrabajo('trb_aaaaaaaaaa', u.id, 'sheet-1');
  a.vincularTrabajo('trb_bbbbbbbbbb', u.id, null);
  assert.deepEqual(a.trabajo('trb_aaaaaaaaaa'), { usuarioId: u.id, spreadsheetId: 'sheet-1' });
  assert.deepEqual(a.trabajosDe(u.id).sort(), ['trb_aaaaaaaaaa', 'trb_bbbbbbbbbb']);
  assert.equal(a.trabajo('trb_cccccccccc'), null);
  assert.deepEqual([a.siguientePedido('trb_aaaaaaaaaa'), a.siguientePedido('trb_aaaaaaaaaa'), a.siguientePedido('trb_bbbbbbbbbb')], [1, 2, 1]);
});

test('Almacen: a corrupt almacen.json is kept aside, never overwritten', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'almacen.json'), '{"usuarios": {"usr_x": ');
  const a = new Almacen(d, K);
  a.usuario('google', 's', 'e', 'n');
  const apartados = fs.readdirSync(d).filter((f) => f.startsWith('almacen.json.corrupto-'));
  assert.equal(apartados.length, 1);
  assert.equal(fs.readFileSync(path.join(d, apartados[0]), 'utf8'), '{"usuarios": {"usr_x": ');
});
