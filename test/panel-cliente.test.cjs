// Client panel (panel/): everything served from reset.stupdsscz.com opens
// embedded inside the panel; other hosts still open in the browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');

const raiz = join(__dirname, '..');
const carpeta = join(raiz, 'panel');
const HOST = 'reset.stupdsscz.com';

function empaquetar() {
  execFileSync(process.execPath, [join(carpeta, 'empaquetar.mjs')], { stdio: 'pipe' });
  return {
    index: readFileSync(join(carpeta, 'web', 'index.html'), 'utf8'),
    app: readFileSync(join(carpeta, 'web', 'app.js'), 'utf8'),
  };
}

function fakeElement(id) {
  const listeners = {};
  return {
    id,
    hidden: true,
    scrollIntoView() {},
    addEventListener(tipo, fn) { listeners[tipo] = fn; },
    click() { listeners.click?.({ preventDefault() {} }); },
  };
}

function cargarAyudante({ attach, sinEmbed = false } = {}) {
  const elementos = {};
  for (const id of ['resultado-panel', 'resultado-embebido', 'resultado-cerrar', 'resultado-navegador']) {
    elementos[id] = fakeElement(id);
  }
  const llamadas = { attach: [], openUrl: [], remove: 0, windowOpen: [] };
  const deska = {
    openUrl(url) { llamadas.openUrl.push(url); },
    embed: sinEmbed ? undefined : {
      async attach(elemento, url) {
        llamadas.attach.push({ elemento, url });
        if (attach) return attach(elemento, url);
        return { id: `v${llamadas.attach.length}`, remove() { llamadas.remove += 1; } };
      },
    },
  };
  const window = {
    deska,
    RESET_API_BASE: `https://${HOST}`,
    open(url) { llamadas.windowOpen.push(url); },
  };
  const document = {
    getElementById: (id) => elementos[id] || null,
    readyState: 'complete',
    addEventListener() {},
  };
  window.document = document;
  const contexto = vm.createContext({ window, document, URL, console });
  vm.runInContext(readFileSync(join(carpeta, 'abrir-en-panel.js'), 'utf8'), contexto);
  return { window, elementos, llamadas };
}

test('manifest allows embedding and fetching reset.stupdsscz.com', () => {
  const manifest = JSON.parse(readFileSync(join(carpeta, 'panel.json'), 'utf8'));
  assert.ok(manifest.sdk >= 2, 'embeds need sdk 2');
  assert.deepEqual(manifest.embeds, [HOST]);
  assert.deepEqual(manifest.network, [HOST]);
  assert.ok(manifest.permissions.includes('open-url'));
});

test('packaged index loads the SDK, then the embed helper, then flujo.js and app.js', () => {
  const { index } = empaquetar();
  const scripts = [...index.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1].split('?')[0]);
  const orden = ['/__deska/sdk.js', 'abrir-en-panel.js', 'flujo.js', 'app.js'].map((s) => scripts.indexOf(s));
  assert.ok(orden.every((i) => i >= 0), `missing scripts: ${scripts.join(', ')}`);
  assert.deepEqual([...orden].sort((a, b) => a - b), orden, `wrong order: ${scripts.join(', ')}`);
  assert.match(index, /id="resultado-embebido"/);
  assert.doesNotMatch(index, /<iframe/i);
});

test('packaged app never navigates the panel away and opens results through the helper', () => {
  const { app } = empaquetar();
  assert.doesNotMatch(app, /window\.location\.assign\(/);
  assert.match(app, /abrirEnlace\(urlPaqueteActual\(\)\)/);
  assert.match(app, /abrirEnlace\(`\$\{API_BASE\}\$\{url\}`\)/);
});

test('a reset.stupdsscz.com URL is embedded inside the panel', async () => {
  const { window, elementos, llamadas } = cargarAyudante();
  const url = `https://${HOST}/resultados/trb_abc/landing/index.html`;
  await window.RESET_ABRIR_ENLACE(url);
  assert.equal(llamadas.attach.length, 1);
  assert.equal(llamadas.attach[0].elemento, elementos['resultado-embebido']);
  assert.equal(llamadas.attach[0].url, url);
  assert.equal(elementos['resultado-panel'].hidden, false);
  assert.deepEqual(llamadas.openUrl, []);
});

test('opening a second page replaces the previous embed', async () => {
  const { window, llamadas } = cargarAyudante();
  await window.RESET_ABRIR_ENLACE(`https://${HOST}/resultados/trb_a/`);
  await window.RESET_ABRIR_ENLACE(`https://${HOST}/resultados/trb_b/`);
  assert.equal(llamadas.attach.length, 2);
  assert.equal(llamadas.remove, 1);
});

test('close removes the embed and hides the section', async () => {
  const { window, elementos, llamadas } = cargarAyudante();
  await window.RESET_ABRIR_ENLACE(`https://${HOST}/resultados/trb_a/`);
  elementos['resultado-cerrar'].click();
  assert.equal(llamadas.remove, 1);
  assert.equal(elementos['resultado-panel'].hidden, true);
});

test('"open in browser" sends the embedded URL to deska.openUrl', async () => {
  const { window, elementos, llamadas } = cargarAyudante();
  const url = `https://${HOST}/resultados/trb_a/`;
  await window.RESET_ABRIR_ENLACE(url);
  elementos['resultado-navegador'].click();
  assert.deepEqual(llamadas.openUrl, [url]);
});

test('other hosts open in the browser, never embedded', async () => {
  const { window, llamadas } = cargarAyudante();
  await window.RESET_ABRIR_ENLACE('https://wa.me/59170000000');
  assert.equal(llamadas.attach.length, 0);
  assert.deepEqual(llamadas.openUrl, ['https://wa.me/59170000000']);
});

test('a look-alike host is not embedded', async () => {
  const { window, llamadas } = cargarAyudante();
  await window.RESET_ABRIR_ENLACE(`https://${HOST}.evil.example/x`);
  assert.equal(llamadas.attach.length, 0);
  assert.equal(llamadas.openUrl.length, 1);
});

test('if Deska refuses the embed, the page opens in the browser', async () => {
  const { window, elementos, llamadas } = cargarAyudante({
    attach: async () => { throw Object.assign(new Error('denied'), { code: 'permission_denied' }); },
  });
  const url = `https://${HOST}/resultados/trb_a/`;
  await window.RESET_ABRIR_ENLACE(url);
  assert.deepEqual(llamadas.openUrl, [url]);
  assert.equal(elementos['resultado-panel'].hidden, true);
});

test('without the embed API (old Deska) the page opens in the browser', async () => {
  const { window, llamadas } = cargarAyudante({ sinEmbed: true });
  const url = `https://${HOST}/resultados/trb_a/`;
  await window.RESET_ABRIR_ENLACE(url);
  assert.deepEqual(llamadas.openUrl, [url]);
});

test('an invalid URL does nothing', async () => {
  const { window, llamadas } = cargarAyudante();
  await window.RESET_ABRIR_ENLACE('not a url');
  assert.equal(llamadas.attach.length + llamadas.openUrl.length + llamadas.windowOpen.length, 0);
});
