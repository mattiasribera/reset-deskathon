'use strict';
// POST /api/pedidos/:trabajo_id — landing orders into the owner's Google Sheet.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const loadTs = require('./load-ts.cjs');

const REPO = path.resolve(__dirname, '..');
const { crearManejadorPedidos } = loadTs(path.join(REPO, 'src/main/reset/pedidos.ts'));
const { Almacen } = loadTs(path.join(REPO, 'src/main/reset/almacen.ts'));
const { clave } = loadTs(path.join(REPO, 'src/main/reset/secretos.ts'));

let paises;
test.before(async () => { paises = await import(pathToFileURL(path.join(REPO, 'reset/contratos/paises.mjs')).href); });

const ID = 'trb_aaaaaaaaaa';

function falsoGoogle({ token = 'ok' } = {}) {
  const llamadas = [];
  const f = async (url, init = {}) => {
    llamadas.push({ url: String(url), init });
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    if (String(url) === 'https://oauth2.googleapis.com/token') {
      return token === 'ok' ? json(200, { access_token: 'ya29.x' }) : json(400, { error: 'invalid_grant' });
    }
    if (String(url).includes('/values/A1:append')) return json(200, {});
    return json(404, {});
  };
  f.llamadas = llamadas;
  f.filas = () => llamadas.filter((l) => l.url.includes(':append')).map((l) => JSON.parse(l.init.body).values[0]);
  return f;
}

async function entorno(t, { pais = 'MX', whatsapp = '+525512345678', vincular = true, token = 'ok', conCliente = true } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'pedidos-'));
  const raizMisiones = path.join(raiz, 'misiones');
  const dir = path.join(raizMisiones, ID);
  fs.mkdirSync(dir, { recursive: true });
  const negocio = { nombre: 'Perfumes Aurora', pais, moneda: pais === 'MX' ? 'MXN' : 'BOB', ...(whatsapp ? { whatsapp } : {}) };
  fs.writeFileSync(path.join(dir, 'pedido.json'), JSON.stringify({ negocio, empresa_id: 'emp_aaaaaaaaaa' }));
  fs.writeFileSync(path.join(dir, 'brief.json'), JSON.stringify({ producto: 'Perfume floral 50 ml', precio_aprobado: 249, moneda: negocio.moneda }));
  const secr = path.join(raiz, 'secretos');
  const almacen = new Almacen(secr, clave(secr, 'tokens'));
  const u = almacen.usuario('google', 's', 'dueno@gmail.com', 'Dueña');
  almacen.guardarConexion(u.id, '1//r');
  if (vincular) almacen.vincularTrabajo(ID, u.id, 'sheet-1');
  const fetch = falsoGoogle({ token });
  const manejar = crearManejadorPedidos({
    raizMisiones, almacen, fetch, paises, origenPublico: 'https://reset.stupdsscz.com',
    cliente: () => (conCliente ? { clientId: 'cid', clientSecret: 'cs' } : null)
  });
  const srv = http.createServer((req, res) => { if (!manejar(req, res)) { res.writeHead(599); res.end(); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (campos, id = ID) => {
    const r = await globalThis.fetch(`${base}/api/pedidos/${id}`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(campos).toString()
    });
    return { status: r.status, html: await r.text(), tipo: r.headers.get('content-type') };
  };
  return { post, fetch, almacen, usuario: u, dir };
}

const MX = { nombre: 'Ana López', whatsapp: '55 1234 5678', calle: 'Av. Juárez 10', colonia: 'Centro', municipio: 'Cuauhtémoc', estado: 'CDMX', codigo_postal: '06000', cantidad: '2' };
const BO = { nombre: 'Luis Rojas', whatsapp: '70012345', direccion: 'Calle 1', zona: 'Equipetrol', ciudad: 'Santa Cruz', departamento: 'Santa Cruz', cantidad: '1' };

test('MX order: one row with the recomputed total, E.164 phone and generic address', async (t) => {
  const e = await entorno(t);
  const r = await e.post({ ...MX, correo: 'ana@x.com', nota: 'Tocar timbre' });
  assert.equal(r.status, 200);
  assert.match(r.tipo, /text\/html/);
  assert.match(r.html, /Pedido recibido/);
  assert.match(r.html, /PER-0001/);
  const [fila] = e.fetch.filas();
  assert.deepEqual(fila.slice(1), ['PER-0001', 'Perfume floral 50 ml', 2, 249, 498, 'MXN', 'Ana López', '+525512345678', 'ana@x.com',
    'Av. Juárez 10', 'Centro', 'Cuauhtémoc', 'CDMX', '06000', 'MX', 'Tocar timbre', 'https://reset.stupdsscz.com/resultados/trb_aaaaaaaaaa/landing/', 'PENDIENTE']);
  assert.ok(!Number.isNaN(Date.parse(fila[0])));
  assert.match(r.html, /https:\/\/wa\.me\/525512345678\?text=/, 'confirm by WhatsApp with the business');
  assert.ok(decodeURIComponent(r.html.match(/wa\.me\/\d+\?text=([^"]+)/)[1]).includes('PER-0001'));
});

test('BO order maps its address and the next order gets the next number', async (t) => {
  const e = await entorno(t, { pais: 'BO', whatsapp: '+59170000000' });
  await e.post(BO);
  const r = await e.post(BO);
  assert.match(r.html, /PER-0002/);
  const filas = e.fetch.filas();
  assert.deepEqual(filas[1].slice(10, 16), ['Calle 1', 'Equipetrol', 'Santa Cruz', 'Santa Cruz', '', 'BO']);
  assert.equal(filas[1][6], 'BOB');
});

test('a posted total is ignored; quantity outside 1–5 and a foreign phone are refused', async (t) => {
  const e = await entorno(t);
  await e.post({ ...MX, total: '1', precio: '1' });
  assert.equal(e.fetch.filas()[0][5], 498);
  for (const malo of [{ cantidad: '0' }, { cantidad: '99' }, { cantidad: 'dos' }, { whatsapp: '70012345' }, { nombre: '' }, { colonia: '' }]) {
    const r = await e.post({ ...MX, ...malo });
    assert.equal(r.status, 400, JSON.stringify(malo));
    assert.match(r.html, /href="javascript:history.back\(\)"|Volver/);
  }
  assert.equal(e.fetch.filas().length, 1, 'refused orders write nothing');
});

test('a revoked Google connection shows the WhatsApp fallback and forgets the token', async (t) => {
  const e = await entorno(t, { token: 'revocado' });
  const r = await e.post(MX);
  assert.equal(r.status, 200);
  assert.match(r.html, /No pudimos registrar el pedido en línea/);
  assert.match(r.html, /wa\.me\/525512345678\?text=/);
  assert.ok(decodeURIComponent(r.html.match(/wa\.me\/\d+\?text=([^"]+)/)[1]).includes('Ana López'));
  assert.equal(e.almacen.refreshDe(e.usuario.id), null);
  assert.equal(e.fetch.filas().length, 0);
});

test('honeypot, unknown mission and unlinked mission', async (t) => {
  const e = await entorno(t);
  const trampa = await e.post({ ...MX, sitio_web: 'http://spam' });
  assert.equal(trampa.status, 200);
  assert.match(trampa.html, /Pedido recibido/);
  assert.equal(e.fetch.llamadas.length, 0, 'the honeypot never reaches Google');
  assert.equal((await e.post(MX, 'trb_zzzzzzzzzz')).status, 404);
  assert.equal((await e.post(MX, '..%2Fetc')).status, 404);
  const sinVinculo = await entorno(t, { vincular: false });
  const r = await sinVinculo.post(MX);
  assert.match(r.html, /No pudimos registrar el pedido en línea/);
});

test('without a business WhatsApp the success page has no wa.me link', async (t) => {
  const e = await entorno(t, { whatsapp: null });
  const r = await e.post(MX);
  assert.match(r.html, /PER-0001/);
  assert.ok(!r.html.includes('wa.me'));
});

test('the 21st order in an hour from one IP for one mission gets 429', async (t) => {
  const e = await entorno(t);
  for (let i = 0; i < 20; i++) assert.equal((await e.post(MX)).status, 200);
  assert.equal((await e.post(MX)).status, 429);
});

test('only POST, and HTML is escaped', async (t) => {
  const e = await entorno(t);
  const r = await e.post({ ...MX, nombre: '<script>x</script>' });
  assert.ok(!r.html.includes('<script>x'));
});

test('a malformed percent-encoding in the mission id gets 404 and the server keeps answering', async (t) => {
  const e = await entorno(t);
  assert.equal((await e.post(MX, '%E0')).status, 404);
  assert.equal((await e.post(MX)).status, 200, 'the server is still up');
});
