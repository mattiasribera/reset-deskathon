'use strict';
// BE-003: public job gate (/api/trabajos, /resultados, /app). Contract §2-§4, §10, §11.
// The handler is exercised through a real HTTP server, without the hive.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const loadTs = require('./load-ts.cjs');

const REPO = path.resolve(__dirname, '..');
const { crearManejadorTrabajos, leerTiempoMaxMs, leerMaxActivos } = loadTs(path.join(REPO, 'src/main/reset/trabajos.ts'));

const PEDIDO = {
  pedido: 'Prepara una campaña comercial para mi negocio',
  negocio: {
    nombre: 'Empresa de demostración', sector: 'Perfumería', pais: 'BO', mercado: 'Santa Cruz',
    moneda: 'BOB', producto: 'Perfume de 50 ml', whatsapp: '+59170000000'
  },
  finanzas: { costo_unitario: 60, otros_costos_unitarios: 25, tasa_comision: 0, presupuesto_marketing: 1000, margen_objetivo: 0.4 },
  recursos: [{ id: 'demo-perfume-1' }]
};

let esquemas;
test.before(async () => {
  esquemas = await import(pathToFileURL(path.join(REPO, 'reset/contratos/esquemas.mjs')).href);
});

/** Starts a server with the handler on a fresh missions root. */
async function entorno(t, { idEjemplo, ...extra } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'trabajos-'));
  const raizMisiones = path.join(raiz, 'misiones');
  const raizWeb = path.join(raiz, 'web');
  const raizRecursosDemo = path.join(raiz, 'recursos-demo');
  const raizSubidas = path.join(raiz, 'subidas');
  fs.mkdirSync(raizWeb, { recursive: true });
  fs.mkdirSync(raizRecursosDemo, { recursive: true });
  fs.writeFileSync(path.join(raizWeb, 'index.html'), '<h1>app</h1>');
  fs.writeFileSync(path.join(raizWeb, 'paquete.html'), '<h1>paquete</h1>');
  fs.writeFileSync(path.join(raizWeb, 'app.js'), 'console.log(1)');
  fs.writeFileSync(path.join(raizRecursosDemo, 'demo-perfume-1.svg'), '<svg/>');
  const correos = [];
  const reloj = { t: Date.parse('2026-12-11T14:00:00Z') };
  const opciones = {
    raizMisiones, raizWeb, raizRecursosDemo, raizSubidas,
    enviarCorreoAlCeo: (id, ruta, resumen) => { correos.push({ id, ruta, resumen }); },
    ahora: () => reloj.t,
    validarPedido: esquemas.validarPedido,
    latidoMs: 50,
    sondeoMs: 20,
    ...extra
  };
  const idEjemploAnterior = process.env.RESET_MISION_EJEMPLO;
  let manejar;
  try {
    if (idEjemplo === undefined) delete process.env.RESET_MISION_EJEMPLO;
    else process.env.RESET_MISION_EJEMPLO = idEjemplo;
    manejar = crearManejadorTrabajos(opciones);
  } finally {
    if (idEjemploAnterior === undefined) delete process.env.RESET_MISION_EJEMPLO;
    else process.env.RESET_MISION_EJEMPLO = idEjemploAnterior;
  }
  const server = http.createServer((req, res) => {
    if (!manejar(req, res)) { res.writeHead(418); res.end('not mine'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections?.(); server.close(); fs.rmSync(raiz, { recursive: true, force: true }); });
  const post = (body, headers = {}) => fetch(`${base}/api/trabajos`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
  /** POST /api/recursos with one file in the multipart field `archivo` (what the web's FormData sends). */
  const subir = (bytes, nombre = 'foto.jpg', tipo = 'image/jpeg', headers = {}) => {
    const form = new FormData();
    form.append('archivo', new Blob([bytes], { type: tipo }), nombre);
    return fetch(`${base}/api/recursos`, { method: 'POST', body: form, headers });
  };
  return { base, raizMisiones, raizSubidas, correos, reloj, post, subir };
}

/** Smallest byte strings each image format is recognised by (magic numbers). */
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(200, 3)]);

async function crear(env) {
  const r = await env.post(PEDIDO);
  assert.equal(r.status, 201);
  return (await r.json()).id;
}

/** Status of a GET sent with the path exactly as written (no URL normalization). */
function crudo(base, ruta, headers) {
  const { port } = new URL(base);
  return new Promise((resolver, rechazar) => {
    http.get({ host: '127.0.0.1', port, path: ruta, headers }, (res) => { res.resume(); resolver(res.statusCode); }).on('error', rechazar);
  });
}

const linea = (o) => JSON.stringify(o) + '\n';
const ev = (agente, estado, mensaje) => ({ agente, estado, mensaje, ts: '2026-12-11T14:01:00Z', artefacto: null });
const ID_EJEMPLO = 'trb_ejemplo001';
const RESULTADO_LISTO = { estado: 'listo', tipo: 'enlace', resumen: 'Campaña comercial preparada', advertencias: [] };

function sembrarMision(env, id) {
  const dir = path.join(env.raizMisiones, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pedido.json'), linea(PEDIDO));
  fs.writeFileSync(path.join(dir, 'eventos.jsonl'), linea({
    ...ev('sistema', 'listo', 'Pedido recibido'), ts: new Date(env.reloj.t).toISOString()
  }));
  return dir;
}

test('un POST válido devuelve 201 con id, crea la misión y avisa a GOD', async (t) => {
  const env = await entorno(t);
  const r = await env.post(PEDIDO);
  assert.equal(r.status, 201);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const body = await r.json();
  assert.match(body.id, /^trb_[a-z0-9]{10}$/);
  assert.match(body.empresa_id, /^emp_[a-z0-9]{10}$/, '§11: a new company id when the request has none');
  const dir = path.join(env.raizMisiones, body.id);
  const pedido = JSON.parse(fs.readFileSync(path.join(dir, 'pedido.json'), 'utf8'));
  assert.equal(pedido.negocio.nombre, PEDIDO.negocio.nombre);
  assert.equal(pedido.empresa_id, body.empresa_id);
  assert.equal(fs.readFileSync(path.join(dir, 'recursos', 'demo-perfume-1.svg'), 'utf8'), '<svg/>');
  const eventos = fs.readFileSync(path.join(dir, 'eventos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(eventos.map((e) => [e.agente, e.estado, e.mensaje]), [['sistema', 'listo', 'Pedido recibido']]);
  assert.equal(esquemas.validarEvento(eventos[0]).ok, true);
  assert.equal(env.correos.length, 1);
  assert.equal(env.correos[0].id, body.id);
  assert.equal(env.correos[0].ruta, dir);
});

test('alCrear se llama con el id, la solicitud y la carpeta antes de avisar a GOD', async (t) => {
  const vistos = [];
  let correosAlLlamar = -1;
  const env = await entorno(t, {
    alCrear: (id, req, dir) => {
      vistos.push({ id, dir, conPedido: fs.existsSync(path.join(dir, 'pedido.json')), cookie: req.headers.cookie });
      correosAlLlamar = env.correos.length;
    }
  });
  const r = await fetch(env.base + '/api/trabajos', { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'reset_sesion=x' }, body: JSON.stringify(PEDIDO) });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.deepEqual(vistos, [{ id, dir: path.join(env.raizMisiones, id), conPedido: true, cookie: 'reset_sesion=x' }]);
  assert.equal(correosAlLlamar, 0, 'the order-form flag exists before GOD starts');
});

test('un alCrear que falla no impide crear la misión', async (t) => {
  const env = await entorno(t, { alCrear: () => { throw new Error('almacén roto'); } });
  const r = await env.post(PEDIDO);
  assert.equal(r.status, 201);
  assert.equal(env.correos.length, 1);
});

test('un empresa_id existente se conserva', async (t) => {
  const env = await entorno(t);
  const r = await env.post({ ...PEDIDO, empresa_id: 'emp_abcdefghij' });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).empresa_id, 'emp_abcdefghij');
});

test('un campo faltante devuelve 400 con campo', async (t) => {
  const env = await entorno(t);
  const { finanzas, ...sinFinanzas } = PEDIDO;
  const r = await env.post({ ...sinFinanzas, finanzas: { ...finanzas, margen_objetivo: undefined } });
  assert.equal(r.status, 400);
  const { error } = await r.json();
  assert.equal(error.codigo, 'PEDIDO_INVALIDO');
  assert.equal(error.campo, 'finanzas.margen_objetivo');
  assert.ok(error.mensaje);
  assert.equal(fs.existsSync(env.raizMisiones) ? fs.readdirSync(env.raizMisiones).length : 0, 0);
});

test('un campo desconocido devuelve 400', async (t) => {
  const env = await entorno(t);
  const r = await env.post({ ...PEDIDO, extra: 1 });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.campo, 'extra');
});

test('JSON ilegible devuelve 400 y un recurso inexistente también', async (t) => {
  const env = await entorno(t);
  const r1 = await env.post('{no json');
  assert.equal(r1.status, 400);
  const r2 = await env.post({ ...PEDIDO, recursos: [{ id: 'no-existe' }] });
  assert.equal(r2.status, 400);
  assert.equal((await r2.json()).error.campo, 'recursos[0].id');
  assert.equal(env.correos.length, 0);
});

test('más de 64 KB devuelve 413', async (t) => {
  const env = await entorno(t);
  const r = await env.post({ ...PEDIDO, pedido: 'x'.repeat(70 * 1024) });
  assert.equal(r.status, 413);
});

test('un GET justo después del POST devuelve pendiente', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const r = await fetch(`${env.base}/api/trabajos/${id}`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.id, id);
  assert.equal(j.estado, 'pendiente');
  assert.equal(j.resultado, null);
  assert.deepEqual(j.entregables, []);
  assert.equal(j.error, null);
  assert.ok(j.creado && j.actualizado);
});

test('un id con otro formato o inexistente devuelve 404', async (t) => {
  const env = await entorno(t);
  assert.equal((await fetch(`${env.base}/api/trabajos/trb_0000000000`)).status, 404);
  assert.equal((await fetch(`${env.base}/api/trabajos/..%2F..%2Fetc`)).status, 404);
});

test('el estado se deriva de la carpeta: trabajando, revision, listo con entregables', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const dir = path.join(env.raizMisiones, id);
  const estado = async () => (await (await fetch(`${env.base}/api/trabajos/${id}`)).json());
  fs.appendFileSync(path.join(dir, 'eventos.jsonl'), linea(ev('mercado', 'trabajando', 'Investigando')));
  assert.equal((await estado()).estado, 'trabajando');
  fs.appendFileSync(path.join(dir, 'eventos.jsonl'), linea(ev('revisor', 'trabajando', 'Revisando')));
  assert.equal((await estado()).estado, 'revision');
  fs.writeFileSync(path.join(dir, 'investigacion.json'), '{}');
  fs.mkdirSync(path.join(dir, 'landing'));
  fs.writeFileSync(path.join(dir, 'landing', 'index.html'), '<p>hola</p>');
  fs.writeFileSync(path.join(dir, 'resultado.json'), JSON.stringify({ estado: 'listo', tipo: 'enlace', resumen: 'Campaña comercial preparada', advertencias: ['ojo'] }));
  const j = await estado();
  assert.equal(j.estado, 'listo');
  assert.deepEqual(j.resultado, { tipo: 'enlace', url: `/resultados/${id}/`, resumen: 'Campaña comercial preparada' });
  assert.deepEqual(j.entregables, [
    { tipo: 'investigacion', url: `/resultados/${id}/investigacion.json`, agente: 'mercado' },
    { tipo: 'landing', url: `/resultados/${id}/landing/`, agente: 'tecnologia' }
  ]);
  assert.deepEqual(j.advertencias, ['ojo']);
  assert.equal(j.error, null);
});

test('resultado con error lleva el error', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  fs.writeFileSync(path.join(env.raizMisiones, id, 'resultado.json'), JSON.stringify({ estado: 'error', tipo: 'informe', resumen: 'No hay precio viable', advertencias: [] }));
  const j = await (await fetch(`${env.base}/api/trabajos/${id}`)).json();
  assert.equal(j.estado, 'error');
  assert.equal(j.error.mensaje, 'No hay precio viable');
});

test('a los 30 minutos sin resultado: error TIEMPO_AGOTADO y resultado.json escrito', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  env.reloj.t += 30 * 60 * 1000 + 1;
  const j = await (await fetch(`${env.base}/api/trabajos/${id}`)).json();
  assert.equal(j.estado, 'error');
  assert.equal(j.error.codigo, 'TIEMPO_AGOTADO');
  const res = JSON.parse(fs.readFileSync(path.join(env.raizMisiones, id, 'resultado.json'), 'utf8'));
  assert.equal(res.estado, 'error');
  assert.equal(esquemas.validarResultado(res).ok, true, 'the timeout result follows the contract');
});

test('RESET_TIEMPO_MAX_MIN fija el límite de una misión; sin ella o inválida, 30 minutos', () => {
  assert.equal(leerTiempoMaxMs({}), 30 * 60 * 1000);
  assert.equal(leerTiempoMaxMs({ RESET_TIEMPO_MAX_MIN: '45' }), 45 * 60 * 1000);
  assert.equal(leerTiempoMaxMs({ RESET_TIEMPO_MAX_MIN: ' 60 ' }), 60 * 60 * 1000);
  for (const malo of ['0', '-5', '4', '181', '12.5', 'abc', '']) {
    assert.throws(() => leerTiempoMaxMs({ RESET_TIEMPO_MAX_MIN: malo }), /RESET_TIEMPO_MAX_MIN/, `rechaza ${JSON.stringify(malo)}`);
  }
});

test('con un límite de 45 minutos, a los 31 la misión sigue y a los 45 se agota', async (t) => {
  const env = await entorno(t, { tiempoMaxMs: 45 * 60 * 1000 });
  const id = await crear(env);
  env.reloj.t += 31 * 60 * 1000;
  assert.notEqual((await (await fetch(`${env.base}/api/trabajos/${id}`)).json()).estado, 'error');
  env.reloj.t += 14 * 60 * 1000 + 1;
  const j = await (await fetch(`${env.base}/api/trabajos/${id}`)).json();
  assert.equal(j.error.codigo, 'TIEMPO_AGOTADO');
});

test('el polling con desde devuelve solo lo nuevo y una línea ilegible no rompe la numeración', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const f = path.join(env.raizMisiones, id, 'eventos.jsonl');
  fs.appendFileSync(f, linea(ev('mercado', 'trabajando', 'Uno')));
  fs.appendFileSync(f, '{roto\n');
  fs.appendFileSync(f, linea(ev('finanzas', 'trabajando', 'Tres')));
  const todos = await (await fetch(`${env.base}/api/trabajos/${id}/eventos?formato=json`)).json();
  assert.deepEqual(todos.eventos.map((e) => [e.seq, e.mensaje]), [[1, 'Pedido recibido'], [2, 'Uno'], [4, 'Tres']]);
  assert.equal(todos.ultimo_seq, 4);
  assert.equal(todos.estado, 'trabajando');
  const nuevos = await (await fetch(`${env.base}/api/trabajos/${id}/eventos?desde=2&formato=json`)).json();
  assert.deepEqual(nuevos.eventos.map((e) => e.seq), [4]);
  assert.equal(nuevos.ultimo_seq, 4);
});

test('SSE: id, event: evento, Last-Event-ID y event: fin al terminar', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const dir = path.join(env.raizMisiones, id);
  fs.appendFileSync(path.join(dir, 'eventos.jsonl'), linea(ev('mercado', 'trabajando', 'Dos')));
  const ac = new AbortController();
  t.after(() => ac.abort());
  const r = await fetch(`${env.base}/api/trabajos/${id}/eventos`, {
    headers: { accept: 'text/event-stream', 'last-event-id': '1' }, signal: ac.signal
  });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  setTimeout(() => {
    fs.appendFileSync(path.join(dir, 'eventos.jsonl'), linea(ev('ceo', 'listo', 'Tres')));
    fs.writeFileSync(path.join(dir, 'resultado.json'), JSON.stringify({ estado: 'listo', tipo: 'enlace', resumen: 'ok', advertencias: [] }));
  }, 120);
  let texto = '';
  for await (const chunk of r.body) texto += Buffer.from(chunk).toString();
  assert.doesNotMatch(texto, /^id: 1$/m, 'Last-Event-ID: 1 skips seq 1');
  assert.match(texto, /^id: 2\nevent: evento\ndata: \{.*"mensaje":"Dos"/m);
  assert.match(texto, /^id: 3\nevent: evento\ndata: \{.*"mensaje":"Tres"/m);
  assert.match(texto, /^: latido$/m, 'heartbeat comment');
  assert.match(texto, /event: fin\ndata: \{"estado":"listo","plan_version":null\}/);
});

test('/resultados: lista blanca, Range en el video, 404 para pedido.json y ../', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const dir = path.join(env.raizMisiones, id);
  fs.writeFileSync(path.join(dir, 'anuncio.mp4'), Buffer.from('0123456789'));
  fs.writeFileSync(path.join(dir, 'brief.json'), '{"a":1}');
  fs.mkdirSync(path.join(dir, 'landing'));
  fs.writeFileSync(path.join(dir, 'landing', 'index.html'), '<p>landing</p>');
  fs.writeFileSync(path.join(dir, 'landing', 'estilos.css'), 'p{}');
  const r = (p, h) => fetch(`${env.base}/resultados/${id}/${p}`, { headers: h });

  const raiz = await r('');
  assert.equal(raiz.status, 200);
  assert.equal(await raiz.text(), '<h1>paquete</h1>');
  const brief = await r('brief.json');
  assert.equal(brief.status, 200);
  assert.match(brief.headers.get('content-type'), /application\/json/);
  const landing = await r('landing/');
  assert.equal(await landing.text(), '<p>landing</p>');
  assert.match((await r('landing/estilos.css')).headers.get('content-type'), /text\/css/);
  assert.match((await r('recursos/demo-perfume-1.svg')).headers.get('content-type'), /image\/svg\+xml/);

  const video = await r('anuncio.mp4', { range: 'bytes=2-5' });
  assert.equal(video.status, 206);
  assert.equal(video.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await video.text(), '2345');
  assert.equal((await r('anuncio.mp4')).headers.get('accept-ranges'), 'bytes');

  assert.equal((await r('pedido.json')).status, 404);
  assert.equal((await r('eventos.jsonl')).status, 404);
  assert.equal(await crudo(env.base, `/resultados/${id}/../../etc/passwd`), 404, 'raw ../ (fetch would normalize it)');
  assert.equal(await crudo(env.base, `/resultados/${id}/landing/../pedido.json`), 404);
  assert.equal((await r('recursos/..%2F..%2Fpedido.json')).status, 404);
  assert.equal((await r('landing/%2E%2E/pedido.json')).status, 404);
});

test('/resultados sirve el plan actual y su historial con una lista blanca de solo lectura', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const dir = path.join(env.raizMisiones, id);
  const v1 = { version: 1, motivo: 'Investigar el mercado' };
  const v2 = { version: 2, motivo: 'Reposicionar la oferta' };
  const planes = [['plan.json', v2], ['planes/plan-v1.json', v1], ['planes/plan-v2.json', v2]];
  fs.mkdirSync(path.join(dir, 'planes', 'interno'), { recursive: true });
  for (const [archivo, plan] of planes) {
    fs.writeFileSync(path.join(dir, archivo), linea(plan));
  }
  for (const archivo of ['planes/propuesta.json', 'planes/plan-vborrador.json', 'planes/interno/plan-v3.json']) {
    fs.writeFileSync(path.join(dir, archivo), '{}');
  }

  const base = `${env.base}/resultados/${id}/`;
  for (const [archivo, plan] of planes) {
    const r = await fetch(base + archivo);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await r.json(), plan);
  }
  for (const archivo of ['planes/', 'planes/propuesta.json', 'planes/plan-vborrador.json', 'planes/interno/plan-v3.json', 'planes/plan-v3.json']) {
    assert.equal((await fetch(base + archivo)).status, 404, archivo);
  }
  assert.equal((await fetch(`${base}planes/plan-v2.json`, { method: 'POST', body: '{}' })).status, 405);
});

test('/resultados rechaza un enlace simbólico que sale de la misión', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const afuera = fs.mkdtempSync(path.join(os.tmpdir(), 'trabajos-afuera-'));
  t.after(() => fs.rmSync(afuera, { recursive: true, force: true }));
  fs.writeFileSync(path.join(afuera, 'secreto.txt'), 'secreto');
  fs.symlinkSync(afuera, path.join(env.raizMisiones, id, 'recursos', 'externo'), 'junction');
  fs.symlinkSync(afuera, path.join(env.raizMisiones, id, 'landing'), 'junction');
  assert.equal((await fetch(`${env.base}/resultados/${id}/recursos/externo/secreto.txt`)).status, 404);
  assert.equal((await fetch(`${env.base}/resultados/${id}/landing/secreto.txt`)).status, 404);
});

test('/resultados rechaza un historial enlazado a otra carpeta de la misión', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const dir = path.join(env.raizMisiones, id);
  fs.writeFileSync(path.join(dir, 'recursos', 'plan-v1.json'), '{}');
  fs.symlinkSync(path.join(dir, 'recursos'), path.join(dir, 'planes'), 'junction');
  assert.equal((await fetch(`${env.base}/resultados/${id}/planes/plan-v1.json`)).status, 404);
});

test('/api/ejemplo publica el resultado listo y conserva su URL después del plazo', async (t) => {
  const env = await entorno(t, { idEjemplo: ID_EJEMPLO, hostPublico: 'reset.example.com' });
  const pedirEjemplo = () => fetch(`${env.base}/api/ejemplo`, { headers: { origin: 'null' } });
  assert.equal((await pedirEjemplo()).status, 404);
  const dir = sembrarMision(env, ID_EJEMPLO);
  assert.equal((await pedirEjemplo()).status, 404);
  fs.writeFileSync(path.join(dir, 'resultado.json'), linea({ ...RESULTADO_LISTO, estado: 'error' }));
  assert.equal((await pedirEjemplo()).status, 404);

  fs.writeFileSync(path.join(dir, 'resultado.json'), linea(RESULTADO_LISTO));
  const esperado = { id: ID_EJEMPLO, url: `/resultados/${ID_EJEMPLO}/` };
  assert.deepEqual(await (await pedirEjemplo()).json(), esperado);
  env.reloj.t += 365 * 24 * 60 * 60 * 1000;
  const r = await pedirEjemplo();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await r.json(), esperado);
  assert.equal(await crudo(env.base, '/api/ejemplo', { host: 'reset.example.com' }), 200);
  assert.equal(await (await fetch(env.base + esperado.url)).text(), '<h1>paquete</h1>');
  assert.equal((await (await fetch(`${env.base}/api/trabajos/${ID_EJEMPLO}`)).json()).estado, 'listo');
  assert.equal(fs.readFileSync(path.join(dir, 'resultado.json'), 'utf8'), linea(RESULTADO_LISTO));
});

test('/api/ejemplo sin configuración devuelve 404 incluso cuando hay una misión lista', async (t) => {
  const env = await entorno(t);
  const dir = sembrarMision(env, ID_EJEMPLO);
  fs.writeFileSync(path.join(dir, 'resultado.json'), linea(RESULTADO_LISTO));
  const r = await fetch(`${env.base}/api/ejemplo`);
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error.codigo, 'NO_ENCONTRADO');
});

test('el tercer trabajo activo devuelve 429 con el inicio más antiguo y la URL del ejemplo', async (t) => {
  const env = await entorno(t, { idEjemplo: ID_EJEMPLO });
  const ejemplo = sembrarMision(env, ID_EJEMPLO);
  fs.writeFileSync(path.join(ejemplo, 'resultado.json'), linea(RESULTADO_LISTO));
  env.reloj.t += 60_000;
  const inicio = new Date(env.reloj.t).toISOString();
  sembrarMision(env, 'trb_zzzzzzzzzz');
  env.reloj.t += 60_000;
  sembrarMision(env, 'trb_aaaaaaaaaa');
  env.reloj.t += 60_000;
  const r = await env.post(PEDIDO);
  assert.equal(r.status, 429);
  const cuerpo = await r.json();
  assert.equal(cuerpo.error.codigo, 'DEMASIADOS_TRABAJOS');
  assert.equal(cuerpo.en_curso_desde, inicio);
  assert.equal(cuerpo.ejemplo, `/resultados/${ID_EJEMPLO}/`);
  assert.equal(env.correos.length, 0);
});

test('un trabajo terminado deja de contar como activo', async (t) => {
  const env = await entorno(t);
  const a = await crear(env);
  await crear(env);
  fs.writeFileSync(path.join(env.raizMisiones, a, 'resultado.json'), JSON.stringify({ estado: 'listo', tipo: 'enlace', resumen: 'ok', advertencias: [] }));
  assert.equal((await env.post(PEDIDO)).status, 201);
});

test('más de 5 pedidos por hora desde la misma IP devuelve 429', async (t) => {
  const env = await entorno(t, { maxActivos: 100 });
  for (let i = 0; i < 5; i++) assert.equal((await env.post(PEDIDO)).status, 201);
  const r = await env.post(PEDIDO);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error.codigo, 'LIMITE_POR_HORA');
  env.reloj.t += 60 * 60 * 1000 + 1;
  assert.equal((await env.post(PEDIDO)).status, 201, 'the window slides after an hour');
});

test('si no se puede avisar a GOD devuelve 503 y no deja la misión', async (t) => {
  const env = await entorno(t, { enviarCorreoAlCeo: () => { throw new Error('hive apagado'); } });
  const r = await env.post(PEDIDO);
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.codigo, 'HIVE_NO_DISPONIBLE');
  assert.deepEqual(fs.readdirSync(env.raizMisiones), []);
});

test('D23: si el modelo no responde devuelve 503 MODELO_NO_DISPONIBLE, sin misión ni correo', async (t) => {
  for (const modeloDisponible of [async () => false, async () => { throw new Error('ECONNREFUSED'); }]) {
    const env = await entorno(t, { modeloDisponible });
    const r = await env.post(PEDIDO);
    assert.equal(r.status, 503);
    const e = (await r.json()).error;
    assert.equal(e.codigo, 'MODELO_NO_DISPONIBLE');
    assert.match(e.mensaje, /prueba en unos minutos/);
    assert.deepEqual(fs.existsSync(env.raizMisiones) ? fs.readdirSync(env.raizMisiones) : [], []);
    assert.equal(env.correos.length, 0, 'GOD gets no mail');
  }
});

test('D23: con el modelo disponible el pedido se crea como siempre', async (t) => {
  let consultas = 0;
  const env = await entorno(t, { modeloDisponible: async () => { consultas++; return true; } });
  assert.equal((await env.post(PEDIDO)).status, 201);
  assert.equal(consultas, 1);
});

test('D23: un pedido inválido no consulta al modelo', async (t) => {
  let consultas = 0;
  const env = await entorno(t, { modeloDisponible: async () => { consultas++; return true; } });
  assert.equal((await env.post({ pedido: 'x' })).status, 400);
  assert.equal(consultas, 0);
});

test('D24: con maxActivos 1 el segundo trabajo activo devuelve 429', async (t) => {
  const env = await entorno(t, { maxActivos: 1 });
  await crear(env);
  const r = await env.post(PEDIDO);
  assert.equal(r.status, 429);
  const cuerpo = await r.json();
  assert.equal(cuerpo.error.codigo, 'DEMASIADOS_TRABAJOS');
  assert.equal(cuerpo.en_curso_desde, new Date(env.reloj.t).toISOString());
  assert.equal(cuerpo.ejemplo, null);
});

test('D24: RESET_MISIONES_ACTIVAS fija cuántas misiones corren a la vez; sin ella, 2', () => {
  assert.equal(leerMaxActivos({}), 2);
  assert.equal(leerMaxActivos({ RESET_MISIONES_ACTIVAS: '1' }), 1);
  assert.equal(leerMaxActivos({ RESET_MISIONES_ACTIVAS: ' 4 ' }), 4);
  for (const malo of ['0', '5', '-1', '1.5', 'uno', '']) {
    assert.throws(() => leerMaxActivos({ RESET_MISIONES_ACTIVAS: malo }), /RESET_MISIONES_ACTIVAS/, `rechaza ${JSON.stringify(malo)}`);
  }
});

test('§10: slots y plan_version en el GET', async (t) => {
  const slots = { usados: 1, maximo: 8, ocupantes: [{ slot: 1, identidad: 'god', rol: 'god', desde: '2026-12-11T14:00:00Z' }] };
  const env = await entorno(t, { slots: () => slots });
  const id = await crear(env);
  fs.mkdirSync(path.join(env.raizMisiones, id, 'planes'));
  fs.writeFileSync(path.join(env.raizMisiones, id, 'planes', 'plan-v1.json'), '{}');
  fs.writeFileSync(path.join(env.raizMisiones, id, 'planes', 'plan-v2.json'), '{}');
  const j = await (await fetch(`${env.base}/api/trabajos/${id}`)).json();
  assert.deepEqual(j.slots, slots);
  assert.equal(j.plan_version, 2);
});

test('§10: /eventos?formato=json también trae slots y plan_version (la web los lee de ahí)', async (t) => {
  const slots = { usados: 2, maximo: 8, ocupantes: [{ slot: 1, identidad: 'god', rol: 'god', desde: '2026-12-11T14:00:00Z' }], cola: [] };
  const env = await entorno(t, { slots: () => slots });
  const id = await crear(env);
  const sinPlan = await (await fetch(`${env.base}/api/trabajos/${id}/eventos?formato=json`)).json();
  assert.equal(sinPlan.plan_version, null);
  assert.deepEqual(sinPlan.slots, slots);
  fs.mkdirSync(path.join(env.raizMisiones, id, 'planes'));
  fs.writeFileSync(path.join(env.raizMisiones, id, 'planes', 'plan-v2.json'), '{}');
  const j = await (await fetch(`${env.base}/api/trabajos/${id}/eventos?desde=1&formato=json`)).json();
  assert.deepEqual(j.eventos, []);
  assert.equal(j.ultimo_seq, 1);
  assert.equal(j.estado, 'pendiente');
  assert.equal(j.plan_version, 2);
  assert.deepEqual(j.slots, slots);
});

test('§10: sin slots configurados, /eventos no inventa la barra', async (t) => {
  const env = await entorno(t);
  const id = await crear(env);
  const j = await (await fetch(`${env.base}/api/trabajos/${id}/eventos?formato=json`)).json();
  assert.equal('slots' in j, false);
  assert.equal(j.plan_version, null);
});

test('CORS: OPTIONS responde 204 con los permisos', async (t) => {
  const env = await entorno(t);
  const r = await fetch(`${env.base}/api/trabajos`, { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.match(r.headers.get('access-control-allow-methods'), /POST/);
});

test('/app sirve reset/web y no sale de la carpeta', async (t) => {
  const env = await entorno(t);
  assert.equal(await (await fetch(`${env.base}/app/`)).text(), '<h1>app</h1>');
  const js = await fetch(`${env.base}/app/app.js`);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal(js.headers.get('cache-control'), 'no-cache', 'a CDN must not keep an old app.js after a deploy');
  assert.equal((await fetch(`${env.base}/app/`)).headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${env.base}/app/..%2F..%2Fetc%2Fpasswd`)).status, 404);
  assert.equal((await fetch(`${env.base}/app/no-existe.js`)).status, 404);
  const sinBarra = await fetch(`${env.base}/app`, { redirect: 'manual' });
  assert.equal(sinBarra.status, 301);
  assert.equal(sinBarra.headers.get('location'), '/app/');
});

test('las demás rutas no son del manejador', async (t) => {
  const env = await entorno(t);
  assert.equal((await fetch(`${env.base}/`)).status, 418);
  assert.equal((await fetch(`${env.base}/cth/v1`)).status, 418);
  assert.equal((await fetch(`${env.base}/api/otra`)).status, 418);
});

test('host público: / va a /app/ y nada fuera de las rutas públicas llega a la consola', async (t) => {
  const env = await entorno(t, { hostPublico: 'reset.example.com' });
  const pedir = (ruta, host) => new Promise((resolver, rechazar) => {
    const { port } = new URL(env.base);
    http.get({ host: '127.0.0.1', port, path: ruta, headers: { host } }, (res) => {
      res.resume();
      resolver({ status: res.statusCode, location: res.headers.location });
    }).on('error', rechazar);
  });
  assert.deepEqual(await pedir('/', 'reset.example.com'), { status: 302, location: '/app/' });
  assert.equal((await pedir('/app/', 'reset.example.com')).status, 200);
  assert.equal((await pedir('/api/trabajos/trb_0000000000', 'reset.example.com')).status, 404);
  for (const ruta of ['/index.html', '/agentes', '/cth/v1', '/healthz', '/assets/x.js']) {
    assert.equal((await pedir(ruta, 'reset.example.com')).status, 404, ruta);
  }
  assert.equal((await pedir('/', 'RESET.example.com:443')).status, 302, 'host match ignores case and port');
  assert.equal((await pedir('/', 'deska.example.com')).status, 418, 'other hosts keep the admin routes');
  assert.equal((await pedir('/index.html', '127.0.0.1')).status, 418);
});

// ── POST /api/recursos: the step-3 upload of the consumer web ────────────────

test('recursos: sube jpg, png y webp, los reconoce por sus bytes y los sirve como recursos/<id>.<ext>', async (t) => {
  const env = await entorno(t);
  for (const [bytes, ext, nombreCliente] of [[JPG, '.jpg', 'Mi foto.JPG'], [PNG, '.png', 'logo.png'], [WEBP, '.webp', 'x.webp']]) {
    const r = await env.subir(bytes, nombreCliente, 'application/octet-stream');
    assert.equal(r.status, 201);
    const cuerpo = await r.json();
    assert.match(cuerpo.id, /^rec_[a-z0-9]{10}$/);
    assert.equal(cuerpo.url, `recursos/${cuerpo.id}${ext}`);
    assert.equal(cuerpo.tipo, 'imagen');
    assert.equal(cuerpo.bytes, bytes.length);
    assert.equal(cuerpo.nombre, nombreCliente);
    assert.deepEqual(fs.readFileSync(path.join(env.raizSubidas, cuerpo.id + ext)), bytes);
    const servida = await fetch(`${env.base}/app/${cuerpo.url}`);
    assert.equal(servida.status, 200);
    assert.deepEqual(Buffer.from(await servida.arrayBuffer()), bytes);
  }
});

test('recursos: rechaza svg, html y texto que empieza con < aunque digan serlo, y no guarda nada', async (t) => {
  const env = await entorno(t);
  for (const [bytes, nombre, tipo] of [
    [Buffer.from('<svg onload="alert(1)"/>'), 'x.svg', 'image/svg+xml'],
    [Buffer.from('<html><script>alert(1)</script>'), 'nota.md', 'text/markdown'],
    [Buffer.from('<html><script>alert(1)</script>'), 'foto.jpg', 'image/jpeg'],
    [Buffer.alloc(200, 7), 'doc.pdf', 'application/pdf'],
    [Buffer.alloc(0), 'vacia.png', 'image/png']
  ]) {
    const r = await env.subir(bytes, nombre, tipo);
    assert.equal(r.status, 415, nombre);
    const { error } = await r.json();
    assert.equal(error.codigo, 'TIPO_NO_PERMITIDO');
    assert.match(error.mensaje, /jpg, png, webp/);
  }
  assert.deepEqual(fs.existsSync(env.raizSubidas) ? fs.readdirSync(env.raizSubidas) : [], []);
});

test('recursos: más de 3 MB da 413 y un cuerpo sin el campo archivo da 400', async (t) => {
  const env = await entorno(t);
  const grande = Buffer.concat([JPG, Buffer.alloc(3 * 1024 * 1024, 7)]);
  const r = await env.subir(grande);
  assert.equal(r.status, 413);
  assert.equal((await r.json()).error.codigo, 'ARCHIVO_DEMASIADO_GRANDE');

  const form = new FormData();
  form.append('otro', new Blob([JPG]), 'a.jpg');
  const sinCampo = await fetch(`${env.base}/api/recursos`, { method: 'POST', body: form });
  assert.equal(sinCampo.status, 400);
  assert.equal((await sinCampo.json()).error.codigo, 'ARCHIVO_INVALIDO');

  const json = await fetch(`${env.base}/api/recursos`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(json.status, 400);
  assert.equal((await json.json()).error.codigo, 'ARCHIVO_INVALIDO');
  assert.equal((await fetch(`${env.base}/api/recursos`)).status, 405);
});

test('recursos: máximo 20 subidas por hora por IP; la hora siguiente vuelve a aceptar', async (t) => {
  const env = await entorno(t);
  for (let i = 0; i < 20; i++) assert.equal((await env.subir(JPG)).status, 201);
  const r = await env.subir(JPG);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error.codigo, 'LIMITE_DE_SUBIDAS');
  env.reloj.t += 61 * 60 * 1000;
  assert.equal((await env.subir(JPG)).status, 201);
});

test('recursos: borra las subidas de más de 24 h y respeta el tope de espacio', async (t) => {
  const env = await entorno(t, { maxBytesSubidas: 1000 });
  const vieja = await (await env.subir(JPG)).json();
  env.reloj.t += 25 * 60 * 60 * 1000;
  const nueva = await (await env.subir(PNG)).json();
  assert.ok(!fs.existsSync(path.join(env.raizSubidas, vieja.id + '.jpg')), 'la subida vieja se borra');
  assert.ok(fs.existsSync(path.join(env.raizSubidas, nueva.id + '.png')));
  // 208 + 208 bytes caben; la tercera pasaría el tope de 1000.
  assert.equal((await env.subir(WEBP)).status, 201);
  const llena = await env.subir(Buffer.concat([JPG, Buffer.alloc(500)]));
  assert.equal(llena.status, 507);
  assert.equal((await llena.json()).error.codigo, 'SIN_ESPACIO');
});

test('recursos: una subida se usa en el pedido y se copia a la misión; una inexistente da 400', async (t) => {
  const env = await entorno(t);
  const { id } = await (await env.subir(PNG, 'perfume.png')).json();
  const r = await env.post({ ...PEDIDO, recursos: [{ id: 'demo-perfume-1' }, { id }] });
  assert.equal(r.status, 201);
  const mision = (await r.json()).id;
  const dir = path.join(env.raizMisiones, mision, 'recursos');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['demo-perfume-1.svg', `${id}.png`].sort());
  assert.deepEqual(fs.readFileSync(path.join(dir, `${id}.png`)), PNG);

  const falsa = await env.post({ ...PEDIDO, recursos: [{ id: 'rec_noexiste00' }] });
  assert.equal(falsa.status, 400);
  assert.equal((await falsa.json()).error.campo, 'recursos[0].id');
});

test('recursos: sin carpeta de subidas configurada la ruta no existe', async (t) => {
  const env = await entorno(t, { raizSubidas: undefined });
  assert.equal((await env.subir(JPG)).status, 404);
});

test('recursos: en el host público la ruta de subida responde (no es la consola)', async (t) => {
  const env = await entorno(t, { hostPublico: 'reset.example.com' });
  const r = await env.subir(JPG, 'a.jpg', 'image/jpeg', { host: 'reset.example.com' });
  assert.equal(r.status, 201);
});

/** Starts a multipart upload, sends half the body, and finishes it when `soltar()` is called. */
function subidaLenta(base, ip = '1.2.3.4') {
  const limite = 'XlimiteX';
  const cuerpo = Buffer.concat([
    Buffer.from(`--${limite}\r\ncontent-disposition: form-data; name="archivo"; filename="a.jpg"\r\ncontent-type: image/jpeg\r\n\r\n`),
    JPG, Buffer.from(`\r\n--${limite}--\r\n`)
  ]);
  const { port } = new URL(base);
  let soltar;
  const estado = new Promise((resolver, rechazar) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/recursos', headers: {
      'content-type': `multipart/form-data; boundary=${limite}`, 'content-length': cuerpo.length, 'cf-connecting-ip': ip
    } }, (res) => { res.resume(); resolver(res.statusCode); });
    req.on('error', rechazar);
    const mitad = Math.floor(cuerpo.length / 2);
    req.write(cuerpo.subarray(0, mitad));
    soltar = () => req.end(cuerpo.subarray(mitad));
  });
  return { estado, soltar: () => soltar() };
}

test('recursos: el límite por IP también vale con subidas en paralelo', async (t) => {
  const env = await entorno(t);
  for (let i = 0; i < 15; i++) assert.equal((await env.subir(JPG, 'a.jpg', 'image/jpeg', { 'cf-connecting-ip': '1.2.3.4' })).status, 201);
  // 8 at once (the in-flight cap): only the 5 left in the hour may pass.
  const lentas = Array.from({ length: 8 }, () => subidaLenta(env.base));
  await new Promise((r) => setTimeout(r, 100));
  lentas.forEach((l) => l.soltar());
  const estados = await Promise.all(lentas.map((l) => l.estado));
  assert.equal(estados.filter((x) => x === 201).length, 5, JSON.stringify(estados));
  assert.equal(estados.filter((x) => x === 429).length, 3);
  assert.equal(fs.readdirSync(env.raizSubidas).length, 20);
});

test('recursos: una subida rechazada no gasta cupo de la hora', async (t) => {
  const env = await entorno(t);
  for (let i = 0; i < 25; i++) assert.equal((await env.subir(Buffer.from([0x00, 0x01, 0x02, 0x03]))).status, 415);
  assert.equal((await env.subir(JPG)).status, 201);
});

test('recursos: máximo 8 subidas en curso a la vez; la novena espera su turno con 429', async (t) => {
  const env = await entorno(t);
  const lentas = Array.from({ length: 8 }, (_, i) => subidaLenta(env.base, `10.0.0.${i}`));
  await new Promise((r) => setTimeout(r, 100));
  const novena = await env.subir(JPG);
  assert.equal(novena.status, 429);
  assert.equal((await novena.json()).error.codigo, 'SUBIDAS_OCUPADAS');
  lentas.forEach((l) => l.soltar());
  assert.deepEqual(await Promise.all(lentas.map((l) => l.estado)), Array(8).fill(201));
  assert.equal((await env.subir(JPG)).status, 201);
});

test('recursos: como máximo 5 archivos subidos por pedido (las de demo no cuentan)', async (t) => {
  const env = await entorno(t);
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push((await (await env.subir(JPG)).json()).id);
  const seis = await env.post({ ...PEDIDO, recursos: ids.map((id) => ({ id })) });
  assert.equal(seis.status, 400);
  const { error } = await seis.json();
  assert.equal(error.campo, 'recursos');
  assert.match(error.mensaje, /5 archivos/);
  const cinco = await env.post({ ...PEDIDO, recursos: [{ id: 'demo-perfume-1' }, ...ids.slice(0, 5).map((id) => ({ id }))] });
  assert.equal(cinco.status, 201);
});

test('recursos: con 1000 archivos guardados no acepta más (507)', async (t) => {
  const env = await entorno(t, { maxArchivosSubidas: 3 });
  for (let i = 0; i < 3; i++) assert.equal((await env.subir(JPG, 'a.jpg', 'image/jpeg', { 'cf-connecting-ip': `10.1.0.${i}` })).status, 201);
  const r = await env.subir(JPG, 'a.jpg', 'image/jpeg', { 'cf-connecting-ip': '10.1.0.9' });
  assert.equal(r.status, 507);
});

test('recursos: un jpg con HTML adentro se sirve como imagen y sin adivinar el tipo', async (t) => {
  const env = await entorno(t);
  const poliglota = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<html><script>alert(1)</script></html>')]);
  const { url } = await (await env.subir(poliglota, 'x.html', 'text/html')).json();
  const r = await fetch(`${env.base}/app/${url}`);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('recursos: un Content-Length enorme se corta con 413 antes de leer', async (t) => {
  const env = await entorno(t);
  const { port } = new URL(env.base);
  const estado = await new Promise((resolver, rechazar) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/recursos', headers: {
      'content-type': 'multipart/form-data; boundary=x', 'content-length': '999999999'
    } }, (res) => { res.resume(); resolver(res.statusCode); });
    req.on('error', rechazar);
    req.write('--x\r\n');
  });
  assert.equal(estado, 413);
});

// ── POST /api/recursos: documentos md y pdf (panel "Material para tu campaña") ──

const MD = Buffer.from('# Notas del cliente\n\n- Precio sugerido: 149 Bs\n- [Sitio](https://ejemplo.com)\n');
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'), Buffer.alloc(120, 0x20)]);

test('recursos: sube md y pdf, los reconoce por sus bytes y los sirve con su content-type', async (t) => {
  const env = await entorno(t);
  for (const [bytes, ext, nombre] of [[MD, '.md', 'notas.md'], [PDF, '.pdf', 'brief.pdf']]) {
    const r = await env.subir(bytes, nombre, 'application/octet-stream');
    assert.equal(r.status, 201);
    const cuerpo = await r.json();
    assert.match(cuerpo.id, /^rec_[a-z0-9]{10}$/);
    assert.equal(cuerpo.url, `recursos/${cuerpo.id}${ext}`);
    assert.equal(cuerpo.tipo, 'documento');
    assert.equal(cuerpo.bytes, bytes.length);
    assert.deepEqual(fs.readFileSync(path.join(env.raizSubidas, cuerpo.id + ext)), bytes);
    const servida = await fetch(`${env.base}/app/${cuerpo.url}`);
    assert.equal(servida.status, 200);
    assert.equal(servida.headers.get('content-type'), ext === '.pdf' ? 'application/pdf' : 'text/plain; charset=utf-8');
    assert.equal(servida.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await servida.arrayBuffer()), bytes);
  }
});

test('recursos: el límite por tipo es 3 MB imagen, 5 MB pdf y 256 KB markdown', async (t) => {
  const env = await entorno(t);
  const img = await env.subir(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(3 * 1024 * 1024, 1)]));
  assert.equal(img.status, 413);
  assert.match((await img.json()).error.mensaje, /imagen supera 3 MB/);
  const pdf = await env.subir(Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(5 * 1024 * 1024, 2)]), 'g.pdf', 'application/pdf');
  assert.equal(pdf.status, 413);
  assert.match((await pdf.json()).error.mensaje, /pdf supera 5 MB/);
  const md = await env.subir(Buffer.concat([Buffer.from('# h'), Buffer.alloc(256 * 1024, 0x61)]), 'g.md', 'text/markdown');
  assert.equal(md.status, 413);
  assert.match((await md.json()).error.mensaje, /markdown supera 256 KB/);
  // Justo en el límite se acepta
  assert.equal((await env.subir(Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(5 * 1024 * 1024 - 8, 2)]), 'ok.pdf', 'application/pdf')).status, 201);
});

test('recursos: un pedido con documentos copiados a la misión se sirven desde resultados', async (t) => {
  const env = await entorno(t);
  const md = (await (await env.subir(MD, 'notas.md', 'text/markdown')).json());
  const pdf = (await (await env.subir(PDF, 'brief.pdf', 'application/pdf')).json());
  const r = await env.post({ ...PEDIDO, recursos: [{ id: 'demo-perfume-1' }, { id: md.id }, { id: pdf.id }] });
  assert.equal(r.status, 201);
  const id = (await r.json()).id;
  const dir = path.join(env.raizMisiones, id, 'recursos');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['demo-perfume-1.svg', `${md.id}.md`, `${pdf.id}.pdf`].sort());
  const servidoPdf = await fetch(`${env.base}/resultados/${id}/recursos/${pdf.id}.pdf`);
  assert.equal(servidoPdf.status, 200);
  assert.equal(servidoPdf.headers.get('content-type'), 'application/pdf');
  const servidoMd = await fetch(`${env.base}/resultados/${id}/recursos/${md.id}.md`);
  assert.equal(servidoMd.status, 200);
  assert.equal(servidoMd.headers.get('content-type'), 'text/plain; charset=utf-8');
});

test('recursos: 5 subidas mezcladas imagen + documento entran en un pedido', async (t) => {
  const env = await entorno(t);
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await (await env.subir(JPG, `f${i}.jpg`, 'image/jpeg')).json()).id);
  ids.push((await (await env.subir(MD, 'n.md', 'text/markdown')).json()).id);
  const r = await env.post({ ...PEDIDO, recursos: ids.map((id) => ({ id })) });
  assert.equal(r.status, 201);
});

