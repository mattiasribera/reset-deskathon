const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const carpeta = join(__dirname, '..', 'panel-oficina');
const codigo = readFileSync(join(carpeta, 'oficina.js'), 'utf8');
const OFICINA = 'https://deska.stupdsscz.com/';

function cargar({ deska, falla } = {}) {
  const elementos = {};
  for (const id of ['estado', 'oficina', 'recargar', 'abrir']) {
    elementos[id] = {
      id, hidden: false, textContent: '', clics: [],
      addEventListener(evento, callback) { assert.equal(evento, 'click'); this.clics.push(callback); }
    };
  }
  const llamadas = { attach: [], remove: 0, openUrl: [], ready: 0 };
  const sdk = deska === false ? undefined : {
    ready() { llamadas.ready += 1; return Promise.resolve({}); },
    openUrl(url) { llamadas.openUrl.push(url); },
    embed: {
      attach(elemento, url) {
        llamadas.attach.push({ elemento, url });
        if (falla) return Promise.reject(falla);
        return Promise.resolve({ id: 'e1', remove() { llamadas.remove += 1; }, setMuted() {} });
      }
    }
  };
  const contexto = {
    document: { getElementById: (id) => elementos[id] },
    fetch() { assert.fail('El panel intentó usar la red'); },
    Promise, String
  };
  if (sdk) contexto.deska = sdk;
  contexto.globalThis = contexto;
  runInNewContext(codigo, contexto);
  return { elementos, llamadas };
}

const esperar = () => new Promise((resolver) => setImmediate(resolver));

test('el manifiesto declara la oficina en embeds con sesión y sin red', () => {
  const manifiesto = JSON.parse(readFileSync(join(carpeta, 'panel.json'), 'utf8'));
  assert.equal(manifiesto.id, 'reset-oficina');
  assert.equal(manifiesto.contributes.panel.entry, 'index.html');
  assert.ok(manifiesto.sdk >= 2, 'embeds necesita sdk 2 o superior');
  assert.ok(manifiesto.embeds.includes('deska.stupdsscz.com'));
  assert.ok(manifiesto.embeds.includes('curly-pine-ede2.cloudflareaccess.com'), 'el login de Access ocurre en otro host');
  assert.equal(manifiesto.signedInEmbeds, true);
  assert.deepEqual(manifiesto.permissions, ['open-url']);
  assert.equal(manifiesto.network, undefined);
});

test('index.html carga el SDK de Deska antes del script del panel y tiene el espacio de la oficina', () => {
  const html = readFileSync(join(carpeta, 'index.html'), 'utf8');
  assert.deepEqual([...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]), ['/__deska/sdk.js', './oficina.js']);
  assert.doesNotMatch(html, /<script[^>]*src="\/__deska\/sdk\.js"[^>]*(defer|async|type="module")/, 'el SDK es un script clásico');
  assert.doesNotMatch(html, /<iframe/i);
  assert.match(html, /id="oficina"/);
});

test('al abrir, muestra la oficina sobre su espacio y avisa a Deska que está lista', async () => {
  const { elementos, llamadas } = cargar();
  await esperar();
  assert.equal(llamadas.ready, 1);
  assert.equal(llamadas.attach.length, 1);
  assert.equal(llamadas.attach[0].elemento, elementos.oficina);
  assert.equal(llamadas.attach[0].url, OFICINA);
  assert.equal(elementos.estado.hidden, true);
});

test('Recargar quita la vista anterior y vuelve a mostrar la oficina', async () => {
  const { elementos, llamadas } = cargar();
  await esperar();
  await elementos.recargar.clics[0]();
  await esperar();
  assert.equal(llamadas.remove, 1);
  assert.equal(llamadas.attach.length, 2);
});

test('Abrir en el navegador usa deska.openUrl con la oficina', async () => {
  const { elementos, llamadas } = cargar();
  await esperar();
  elementos.abrir.clics[0]();
  assert.deepEqual(llamadas.openUrl, [OFICINA]);
});

test('si Deska rechaza el sitio, explica el permiso en lugar de fallar en silencio', async () => {
  const { elementos } = cargar({ falla: Object.assign(new Error('denied'), { code: 'permission_denied' }) });
  await esperar();
  assert.equal(elementos.estado.hidden, false);
  assert.match(elementos.estado.textContent, /embeds/);
});

test('fuera de Deska indica dónde abrir la oficina', async () => {
  const { elementos } = cargar({ deska: false });
  await esperar();
  assert.equal(elementos.estado.hidden, false);
  assert.match(elementos.estado.textContent, /deska\.stupdsscz\.com/);
});
