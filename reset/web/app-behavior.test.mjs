import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const appSource = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const indexSource = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

function cargarApp(deska, elementos = {}, extras = {}) {
  const contexto = {
    ...extras,
    window: { RESET_API_BASE: '', deska, addEventListener() {} },
    document: {
      addEventListener() {},
      getElementById(id) { return elementos[id] || null; }
    }
  };
  runInNewContext(appSource, contexto);
  return contexto;
}

function eventoDeEnlace(enlace) {
  return {
    target: { closest: (selector) => selector === '.md-cuerpo a[href]' ? enlace : null },
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }
  };
}

test('los enlaces del Markdown se abren mediante el puente de Deska', () => {
  const urls = [];
  const app = cargarApp({ openUrl: (url) => urls.push(url) });
  const evento = eventoDeEnlace({ href: 'https://example.test/ficha' });

  app.abrirEnlaceMarkdown(evento);

  assert.deepEqual(urls, ['https://example.test/ficha']);
  assert.equal(evento.defaultPrevented, true);
});

test('fuera de Deska los enlaces del Markdown conservan la navegación normal', () => {
  const app = cargarApp(undefined);
  const evento = eventoDeEnlace({ href: 'https://example.test/ficha' });

  app.abrirEnlaceMarkdown(evento);

  assert.equal(evento.defaultPrevented, false);
});

test('no intercepta clics que no vienen de un enlace del Markdown', () => {
  const urls = [];
  const app = cargarApp({ openUrl: (url) => urls.push(url) });
  const evento = eventoDeEnlace(null);

  app.abrirEnlaceMarkdown(evento);

  assert.deepEqual(urls, []);
  assert.equal(evento.defaultPrevented, false);
});

test('el formulario incluye e inicializa todos los controles del visor', () => {
  const ids = [
    'zona-soltar',
    'entrada-archivos',
    'lista-documentos',
    'btn-elegir',
    'visor-cerrar',
    'visor-material',
    'btn-quitar-todos'
  ];
  const elementos = Object.fromEntries(ids.map((id) => [id, { addEventListener() {} }]));
  const app = cargarApp(undefined, elementos);

  for (const id of ids) assert.match(indexSource, new RegExp(`id="${id}"`));
  app.inicializarMaterial();
});

test('limita la galería al máximo de recursos del contrato', () => {
  const seleccionados = ['uno', 'dos', 'tres', 'cuatro', 'cinco'];
  const input = { value: JSON.stringify(seleccionados) };
  const anuncio = { textContent: '' };
  const app = cargarApp(undefined, {
    'recursos-seleccionados': input,
    'anuncio-archivos': anuncio
  });
  app.window.ValidarArchivos = { MAX_RECURSOS: 6 };
  const boton = {
    classList: { toggle() {} },
    setAttribute() {}
  };

  app.toggleRecurso('seis', boton);
  assert.equal(JSON.parse(input.value).length, 6);

  app.toggleRecurso('siete', boton);
  assert.equal(JSON.parse(input.value).length, 6);
  assert.match(anuncio.textContent, /Máximo 6 recursos/);
});

test('no agrega documentos si los recursos existentes ya ocupan el límite', async () => {
  const input = { value: JSON.stringify(['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis']) };
  const anuncio = { textContent: '' };
  const app = cargarApp(undefined, {
    'recursos-seleccionados': input,
    'anuncio-archivos': anuncio
  });
  app.window.ValidarArchivos = {
    MAX_ARCHIVOS: 5,
    MAX_RECURSOS: 6,
    sanearNombre: (nombre) => nombre
  };

  await app.agregarArchivos([{ name: 'referencia.md', size: 12 }]);

  assert.match(anuncio.textContent, /Máximo 6 recursos/);
});

test('no permite quitar un archivo mientras se está subiendo', () => {
  const anuncio = { textContent: '' };
  const revocadas = [];
  const app = cargarApp(undefined, { 'anuncio-archivos': anuncio }, {
    URL: { revokeObjectURL: (url) => revocadas.push(url) }
  });

  app.quitarArchivo({ estado: 'subiendo', nombre: 'foto.png', objectUrl: 'blob:foto' });

  assert.deepEqual(revocadas, []);
  assert.match(anuncio.textContent, /Espera a que termine la subida/);
});

test('reserva el recurso mientras se valida para impedir exceder el límite', async () => {
  let terminarLectura;
  const bytes = new TextEncoder().encode('# referencia');
  const elementos = {
    'recursos-seleccionados': { value: JSON.stringify(['uno', 'dos', 'tres', 'cuatro', 'cinco']) },
    'anuncio-archivos': { textContent: '' },
    'galeria-subidas': { querySelectorAll: () => [] },
    'lista-documentos': { querySelectorAll: () => [] },
    'docs-vacio': {},
    'acciones-archivos': {}
  };
  const app = cargarApp(undefined, elementos, {
    FormData: class { append() {} },
    fetch: async () => ({
      ok: true,
      json: async () => ({ id: 'rec_abcdefghij', url: 'recursos/rec_abcdefghij.md' })
    })
  });
  app.window.ValidarArchivos = {
    MAX_ARCHIVOS: 5,
    MAX_RECURSOS: 6,
    sanearNombre: (nombre) => nombre,
    detectarTipo: () => 'markdown',
    limiteDe: () => 256 * 1024,
    formatearBytes: (n) => `${n} B`,
    renderMarkdownSeguro: () => '<p>referencia</p>'
  };
  const archivo = {
    name: 'referencia.md',
    size: bytes.length,
    slice: () => ({
      arrayBuffer: () => new Promise((resolve) => {
        terminarLectura = () => resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      })
    }),
    text: async () => '# referencia'
  };

  const subida = app.agregarArchivos([archivo]);
  await app.quitarTodos();
  assert.match(elementos['anuncio-archivos'].textContent, /Espera a que terminen/);
  await app.enviarFormulario();
  assert.match(elementos['anuncio-archivos'].textContent, /Espera a que terminen/);

  const boton = { classList: { toggle() {} }, setAttribute() {} };
  app.toggleRecurso('seis', boton);

  assert.equal(JSON.parse(elementos['recursos-seleccionados'].value).length, 5);
  assert.match(elementos['anuncio-archivos'].textContent, /Máximo 6 recursos/);

  terminarLectura();
  await subida;
  assert.equal(JSON.parse(elementos['recursos-seleccionados'].value).length, 6);
});
