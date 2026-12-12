// Login and Google connection controls on reset web (reset/web/cuenta.js).
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const codigo = readFileSync(new URL('./cuenta.js', import.meta.url), 'utf8');
const indice = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

function cargar() {
  const window = {};
  runInNewContext(codigo, { window, document: undefined, URLSearchParams, encodeURIComponent });
  return window.ResetCuenta;
}

const SIN_LOGIN = { google: false, github: false, usuario: null, conectado: false, hoja: null };
const ANONIMO = { google: true, github: true, usuario: null, conectado: false, hoja: null };
const DENTRO = { google: true, github: false, usuario: { nombre: 'Ana <b>', email: 'ana@x.com', proveedor: 'google' }, conectado: false, hoja: null };
const CONECTADO = { ...DENTRO, conectado: true, hoja: 'https://docs.google.com/spreadsheets/d/abc/edit' };

test('with Google on, the page offers "Entrar con Google" back to /app/', () => {
  const html = cargar().vistaCuenta(ANONIMO, []);
  assert.match(html, /href="\/api\/auth\/google\/iniciar\?proposito=login&amp;volver=%2Fapp%2F"[^>]*>Entrar con Google</);
  assert.match(html, />Entrar con GitHub</);
});

test('with login off, no login or connection control exists', () => {
  const c = cargar();
  assert.equal(c.vistaCuenta(SIN_LOGIN, []), '');
  assert.equal(c.vistaConexion(SIN_LOGIN, 'Perfumes Aurora', ''), '');
});

test('signed in: the name is escaped, "Salir" and "Mis campañas" list the ids', () => {
  const html = cargar().vistaCuenta(DENTRO, [{ id: 'trb_aaaaaaaaaa', url: '/resultados/trb_aaaaaaaaaa/' }, { id: 'x', url: 'javascript:alert(1)' }]);
  assert.ok(!html.includes('<b>'));
  assert.match(html, /Ana &lt;b&gt;/);
  assert.match(html, /data-accion="salir"[^>]*>Salir</);
  assert.match(html, /Mis campañas/);
  assert.match(html, /<a href="\/resultados\/trb_aaaaaaaaaa\/">trb_aaaaaaaaaa<\/a>/);
  assert.ok(!html.includes('javascript:'), 'only same-site result links');
});

test('the request form offers "Conectar con Google" for the typed business', () => {
  const html = cargar().vistaConexion(ANONIMO, 'Perfumes Aurora', 'emp_aaaaaaaaaa');
  assert.match(html, /href="\/api\/auth\/google\/iniciar\?proposito=sheets&amp;negocio=Perfumes\+Aurora&amp;empresa=emp_aaaaaaaaaa&amp;volver=%2Fapp%2F"[^>]*>Conectar con Google</);
  assert.equal(cargar().vistaConexion(ANONIMO, '   ', ''), '', 'no business name yet');
});

test('connected: the sheet link and "Desconectar"', () => {
  const html = cargar().vistaConexion(CONECTADO, 'Perfumes Aurora', '');
  assert.match(html, /href="https:\/\/docs\.google\.com\/spreadsheets\/d\/abc\/edit"[^>]*target="_blank"[^>]*>Ver hoja de pedidos</);
  assert.match(html, /data-accion="desconectar"[^>]*>Desconectar</);
  assert.ok(!html.includes('Conectar con Google'));
});

test('a sheet URL that is not Google Sheets is never linked', () => {
  const html = cargar().vistaConexion({ ...CONECTADO, hoja: 'https://evil.test/x' }, 'Perfumes Aurora', '');
  assert.ok(!html.includes('evil.test'));
});

test('index.html mounts both slots and loads cuenta.js', () => {
  assert.match(indice, /id="cuenta"/);
  assert.match(indice, /id="conexion-google"/);
  assert.match(indice, /<script src="cuenta\.js\?v=\d+"><\/script>/);
});
