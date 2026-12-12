'use strict';
// Minimal Google Sheets client over an injected fetch. Nothing here calls Google.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const { accesoDesdeRefresh, crearHoja, agregarFila } = loadTs(path.resolve(__dirname, '../src/main/reset/sheets.ts'));

function falsoFetch(respuestas) {
  const llamadas = [];
  const f = async (url, init = {}) => {
    llamadas.push({ url: String(url), init });
    const r = respuestas.shift();
    return { ok: r.status < 400, status: r.status, json: async () => r.body, text: async () => JSON.stringify(r.body) };
  };
  f.llamadas = llamadas;
  return f;
}
const CLIENTE = { clientId: 'cid', clientSecret: 'csecret' };

test('accesoDesdeRefresh exchanges the refresh token at the Google token endpoint', async () => {
  const f = falsoFetch([{ status: 200, body: { access_token: 'ya29.x', expires_in: 3599 } }]);
  assert.deepEqual(await accesoDesdeRefresh(f, CLIENTE, '1//r'), { ok: true, token: 'ya29.x' });
  const { url, init } = f.llamadas[0];
  assert.equal(url, 'https://oauth2.googleapis.com/token');
  assert.equal(init.method, 'POST');
  const cuerpo = new URLSearchParams(String(init.body));
  assert.equal(cuerpo.get('grant_type'), 'refresh_token');
  assert.equal(cuerpo.get('refresh_token'), '1//r');
  assert.equal(cuerpo.get('client_id'), 'cid');
});

test('accesoDesdeRefresh: invalid_grant means revoked, other errors do not', async () => {
  assert.deepEqual(await accesoDesdeRefresh(falsoFetch([{ status: 400, body: { error: 'invalid_grant' } }]), CLIENTE, 'r'), { ok: false, revocado: true });
  assert.deepEqual(await accesoDesdeRefresh(falsoFetch([{ status: 500, body: {} }]), CLIENTE, 'r'), { ok: false, revocado: false });
  const lanza = async () => { throw new Error('red caída'); };
  assert.deepEqual(await accesoDesdeRefresh(lanza, CLIENTE, 'r'), { ok: false, revocado: false });
});

test('crearHoja creates the spreadsheet with the header row and returns its id', async () => {
  const f = falsoFetch([{ status: 200, body: { spreadsheetId: 'sheet-123' } }]);
  assert.equal(await crearHoja(f, 'ya29.x', 'Pedidos Aurora', ['Fecha', 'Pedido']), 'sheet-123');
  const { url, init } = f.llamadas[0];
  assert.equal(url, 'https://sheets.googleapis.com/v4/spreadsheets');
  assert.equal(init.headers.Authorization, 'Bearer ya29.x');
  const cuerpo = JSON.parse(init.body);
  assert.equal(cuerpo.properties.title, 'Pedidos Aurora');
  assert.deepEqual(cuerpo.sheets[0].data[0].rowData[0].values.map((v) => v.userEnteredValue.stringValue), ['Fecha', 'Pedido']);
});

test('crearHoja throws on a Google error', async () => {
  await assert.rejects(crearHoja(falsoFetch([{ status: 403, body: { error: { message: 'no' } } }]), 't', 'x', ['a']));
});

test('agregarFila appends one RAW row at the end of the first sheet', async () => {
  const f = falsoFetch([{ status: 200, body: {} }]);
  await agregarFila(f, 'ya29.x', 'sheet-123', ['2026-12-12', 'AUR-0001', 2]);
  const { url, init } = f.llamadas[0];
  assert.equal(url, 'https://sheets.googleapis.com/v4/spreadsheets/sheet-123/values/A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS');
  assert.equal(init.method, 'POST');
  assert.deepEqual(JSON.parse(init.body), { values: [['2026-12-12', 'AUR-0001', 2]] });
  await assert.rejects(agregarFila(falsoFetch([{ status: 404, body: {} }]), 't', 's', ['x']));
});
