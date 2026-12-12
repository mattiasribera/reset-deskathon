'use strict';
// Login (Google/GitHub), the Google Sheets connection and mission linking.
// Real HTTP server, fake Google/GitHub through an injected fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const loadTs = require('./load-ts.cjs');

const REPO = path.resolve(__dirname, '..');
const { crearManejadorAuth } = loadTs(path.join(REPO, 'src/main/reset/auth.ts'));
const { Almacen } = loadTs(path.join(REPO, 'src/main/reset/almacen.ts'));
const { clave } = loadTs(path.join(REPO, 'src/main/reset/secretos.ts'));

function secretos({ google = true, github = true } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'));
  if (google) fs.writeFileSync(path.join(d, 'google-oauth.json'), JSON.stringify({ web: { client_id: 'g-id', client_secret: 'g-SECRETO' } }));
  if (github) fs.writeFileSync(path.join(d, 'github-oauth.json'), JSON.stringify({ client_id: 'h-id', client_secret: 'h-SECRETO' }));
  return d;
}

function falsoGoogle({ refresh = '1//refresh', sub = 'g-sub' } = {}) {
  const llamadas = [];
  const f = async (url, init = {}) => {
    llamadas.push({ url: String(url), init });
    const u = String(url);
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    if (u === 'https://oauth2.googleapis.com/token') return json(200, { access_token: 'ya29.acc', ...(refresh ? { refresh_token: refresh } : {}) });
    if (u === 'https://openidconnect.googleapis.com/v1/userinfo') return json(200, { sub, email: 'dueno@gmail.com', name: 'Dueña' });
    if (u.startsWith('https://oauth2.googleapis.com/revoke')) return json(200, {});
    if (u === 'https://github.com/login/oauth/access_token') return json(200, { access_token: 'gho_x' });
    if (u === 'https://api.github.com/user') return json(200, { id: 77, login: 'dev', name: 'Dev' });
    if (u === 'https://api.github.com/user/emails') return json(200, [{ email: 'dev@x.com', primary: true, verified: true }]);
    return json(404, {});
  };
  f.llamadas = llamadas;
  return f;
}

async function servidor(opciones = {}) {
  const dir = opciones.dir ?? secretos(opciones.archivos);
  const almacen = new Almacen(dir, clave(dir, 'tokens'));
  const hojas = [];
  const fetch = opciones.fetch ?? falsoGoogle();
  const auth = crearManejadorAuth({
    dirSecretos: dir, almacen, fetch, sandboxActivo: opciones.sandboxActivo ?? true,
    origenPublico: 'https://reset.stupdsscz.com',
    crearHoja: async (token, titulo) => { hojas.push({ token, titulo }); return 'sheet-' + hojas.length; }
  });
  const srv = http.createServer((req, res) => { if (!auth(req, res)) { res.writeHead(599); res.end(); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { srv, base, almacen, hojas, fetch, auth, dir };
}

async function pedir(base, ruta, { metodo = 'GET', cookie = '' } = {}) {
  const r = await fetch(base + ruta, { method: metodo, redirect: 'manual', headers: cookie ? { cookie } : {} });
  const texto = await r.text();
  return { status: r.status, location: r.headers.get('location'), setCookie: r.headers.getSetCookie(), texto };
}

function cookiesDe(setCookie) {
  return setCookie.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
}

async function iniciarYVolver(s, query) {
  const ini = await pedir(s.base, `/api/auth/google/iniciar?${query}`);
  assert.equal(ini.status, 302);
  const state = new URL(ini.location).searchParams.get('state');
  return { ini, state, cookie: cookiesDe(ini.setCookie) };
}

test('estado: nothing configured, or sandbox off, reports no providers and never leaks secrets', async (t) => {
  for (const op of [{ archivos: { google: false, github: false } }, { sandboxActivo: false }]) {
    const s = await servidor(op);
    t.after(() => s.srv.close());
    const r = await pedir(s.base, '/api/auth/estado');
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.texto), { google: false, github: false, usuario: null, conectado: false, hoja: null });
    assert.ok(!r.texto.includes('SECRETO'));
    assert.equal((await pedir(s.base, '/api/auth/google/iniciar?proposito=login')).status, 404);
  }
  const s = await servidor();
  t.after(() => s.srv.close());
  const r = await pedir(s.base, '/api/auth/estado');
  assert.deepEqual(JSON.parse(r.texto), { google: true, github: true, usuario: null, conectado: false, hoja: null });
  assert.ok(!r.texto.includes('SECRETO'));
});

test('iniciar redirects to Google with state, PKCE and the login scopes', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const { ini } = await iniciarYVolver(s, 'proposito=login&volver=/app/');
  const u = new URL(ini.location);
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(u.searchParams.get('client_id'), 'g-id');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://reset.stupdsscz.com/api/auth/google/callback');
  assert.equal(u.searchParams.get('scope'), 'openid email profile');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(u.searchParams.get('state').length >= 20);
  assert.ok(!ini.location.includes('SECRETO'));
  assert.ok(ini.setCookie.some((c) => c.startsWith('reset_oauth=') && c.includes('HttpOnly')));
});

test('iniciar with proposito=sheets asks for drive.file offline access', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const u = new URL((await iniciarYVolver(s, 'proposito=sheets&negocio=Aurora')).ini.location);
  assert.equal(u.searchParams.get('scope'), 'openid email profile https://www.googleapis.com/auth/drive.file');
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('prompt'), 'consent');
  assert.equal(u.searchParams.get('include_granted_scopes'), 'true');
});

test('callback with a valid state logs the user in and returns to volver', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const { state, cookie } = await iniciarYVolver(s, 'proposito=login&volver=/app/mis');
  const cb = await pedir(s.base, `/api/auth/google/callback?code=abc&state=${state}`, { cookie });
  assert.equal(cb.status, 302);
  assert.equal(cb.location, '/app/mis');
  const sesion = cookiesDe(cb.setCookie);
  assert.match(sesion, /reset_sesion=/);
  const estado = JSON.parse((await pedir(s.base, '/api/auth/estado', { cookie: sesion })).texto);
  assert.deepEqual(estado.usuario, { nombre: 'Dueña', email: 'dueno@gmail.com', proveedor: 'google' });
  assert.equal(estado.conectado, false, 'a plain login does not connect Sheets');
  assert.equal(s.almacen.refreshDe(s.almacen.usuario('google', 'g-sub', 'dueno@gmail.com', 'Dueña').id), null);
});

test('callback with a missing or mismatched state is refused without a session (CSRF)', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const { cookie } = await iniciarYVolver(s, 'proposito=login');
  for (const [q, c] of [['code=abc&state=otro', cookie], ['code=abc', cookie], ['code=abc&state=x', '']]) {
    const r = await pedir(s.base, `/api/auth/google/callback?${q}`, { cookie: c });
    assert.equal(r.status, 400, q);
    assert.ok(!r.setCookie.some((x) => x.startsWith('reset_sesion=') && !x.includes('Max-Age=0')), q);
  }
  assert.equal(s.fetch.llamadas.length, 0, 'no code exchange happened');
});

test('volver outside this site is ignored', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  for (const volver of ['//evil.example', 'https://evil.example/x', 'javascript:alert(1)', '/\\evil.example']) {
    const { state, cookie } = await iniciarYVolver(s, `proposito=login&volver=${encodeURIComponent(volver)}`);
    const cb = await pedir(s.base, `/api/auth/google/callback?code=abc&state=${state}`, { cookie });
    assert.equal(cb.location, '/app/', volver);
  }
});

test('proposito=sheets stores the refresh token encrypted and creates Pedidos <negocio>', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const { state, cookie } = await iniciarYVolver(s, 'proposito=sheets&negocio=Perfumes%20Aurora&volver=/app/');
  const cb = await pedir(s.base, `/api/auth/google/callback?code=abc&state=${state}`, { cookie });
  const sesion = cookiesDe(cb.setCookie);
  assert.deepEqual(s.hojas, [{ token: 'ya29.acc', titulo: 'Pedidos Perfumes Aurora' }]);
  assert.ok(!fs.readFileSync(path.join(s.dir, 'almacen.json'), 'utf8').includes('1//refresh'));
  const estado = JSON.parse((await pedir(s.base, '/api/auth/estado?negocio=Perfumes%20Aurora', { cookie: sesion })).texto);
  assert.equal(estado.conectado, true);
  assert.equal(estado.hoja, 'https://docs.google.com/spreadsheets/d/sheet-1/edit');
  // Connecting again for the same business reuses the sheet.
  const otra = await iniciarYVolver(s, 'proposito=sheets&negocio=Perfumes%20Aurora');
  await pedir(s.base, `/api/auth/google/callback?code=abc&state=${otra.state}`, { cookie: otra.cookie + '; ' + sesion });
  assert.equal(s.hojas.length, 1);
});

test('GitHub login uses its own endpoints and the verified primary email', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const ini = await pedir(s.base, '/api/auth/github/iniciar?proposito=login');
  const u = new URL(ini.location);
  assert.equal(u.origin + u.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(u.searchParams.get('scope'), 'read:user user:email');
  const cb = await pedir(s.base, `/api/auth/github/callback?code=c&state=${u.searchParams.get('state')}`, { cookie: cookiesDe(ini.setCookie) });
  const estado = JSON.parse((await pedir(s.base, '/api/auth/estado', { cookie: cookiesDe(cb.setCookie) })).texto);
  assert.deepEqual(estado.usuario, { nombre: 'Dev', email: 'dev@x.com', proveedor: 'github' });
  assert.equal((await pedir(s.base, '/api/auth/github/iniciar?proposito=sheets')).status, 400, 'only Google connects Sheets');
});

test('desconectar revokes at Google and forgets the connection; salir clears the session', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const { state, cookie } = await iniciarYVolver(s, 'proposito=sheets&negocio=A');
  const sesion = cookiesDe((await pedir(s.base, `/api/auth/google/callback?code=abc&state=${state}`, { cookie })).setCookie);
  assert.equal((await pedir(s.base, '/api/auth/google/desconectar', { metodo: 'POST' })).status, 401);
  const r = await pedir(s.base, '/api/auth/google/desconectar', { metodo: 'POST', cookie: sesion });
  assert.equal(r.status, 200);
  const revocar = s.fetch.llamadas.find((l) => l.url.startsWith('https://oauth2.googleapis.com/revoke'));
  assert.ok(revocar, 'the token was revoked at Google');
  assert.equal(JSON.parse((await pedir(s.base, '/api/auth/estado?negocio=A', { cookie: sesion })).texto).conectado, false);
  const salir = await pedir(s.base, '/api/auth/salir', { metodo: 'POST', cookie: sesion });
  assert.ok(salir.setCookie.some((c) => c.startsWith('reset_sesion=;') && c.includes('Max-Age=0')));
});

test('alCrear links a logged-in mission and flags the order form only with a sheet', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const { state, cookie } = await iniciarYVolver(s, 'proposito=sheets&negocio=Perfumes%20Aurora');
  const sesion = cookiesDe((await pedir(s.base, `/api/auth/google/callback?code=abc&state=${state}`, { cookie })).setCookie);
  const mision = (negocio) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'trb-'));
    fs.writeFileSync(path.join(d, 'pedido.json'), JSON.stringify({ negocio: { nombre: negocio }, empresa_id: 'emp_aaaaaaaaaa' }));
    return d;
  };
  const conHoja = mision('Perfumes Aurora');
  s.auth.alCrear('trb_aaaaaaaaaa', { headers: { cookie: sesion } }, conHoja);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(conHoja, 'formulario-pedidos.json'), 'utf8')), { activo: true });
  assert.deepEqual(s.almacen.trabajo('trb_aaaaaaaaaa'), { usuarioId: s.almacen.trabajosDe(s.almacen.trabajo('trb_aaaaaaaaaa').usuarioId)[0] && s.almacen.trabajo('trb_aaaaaaaaaa').usuarioId, spreadsheetId: 'sheet-1' });
  const sinHoja = mision('Otro negocio');
  s.auth.alCrear('trb_bbbbbbbbbb', { headers: { cookie: sesion } }, sinHoja);
  assert.equal(fs.existsSync(path.join(sinHoja, 'formulario-pedidos.json')), false);
  const anonima = mision('Perfumes Aurora');
  s.auth.alCrear('trb_cccccccccc', { headers: {} }, anonima);
  assert.equal(fs.existsSync(path.join(anonima, 'formulario-pedidos.json')), false);
  assert.equal(s.almacen.trabajo('trb_cccccccccc'), null);
  // mis-trabajos lists only the caller's missions.
  assert.equal((await pedir(s.base, '/api/mis-trabajos')).status, 401);
  const mis = JSON.parse((await pedir(s.base, '/api/mis-trabajos', { cookie: sesion })).texto);
  assert.deepEqual(mis.trabajos.map((x) => x.id).sort(), ['trb_aaaaaaaaaa', 'trb_bbbbbbbbbb']);
});

test('the redirect URI follows a localhost Host header for local development', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  // fetch() refuses to override Host, so this one goes through http.request.
  const r = await new Promise((ok, mal) => {
    const req = http.request(s.base + '/api/auth/google/iniciar?proposito=login', { headers: { host: 'localhost:8890' } }, (res) => {
      res.resume();
      ok({ location: res.headers.location, setCookie: res.headers['set-cookie'] });
    });
    req.on('error', mal);
    req.end();
  });
  assert.equal(new URL(r.location).searchParams.get('redirect_uri'), 'http://localhost:8890/api/auth/google/callback');
  assert.ok(!r.setCookie[0].includes('Secure'));
});

test('a volver with non-ASCII characters falls back to /app/ instead of a 500', async (t) => {
  const s = await servidor();
  t.after(() => s.srv.close());
  const { state, cookie } = await iniciarYVolver(s, `proposito=login&volver=${encodeURIComponent('/app/€')}`);
  const cb = await pedir(s.base, `/api/auth/google/callback?code=abc&state=${state}`, { cookie });
  assert.equal(cb.status, 302);
  assert.equal(cb.location, '/app/');
  assert.match(cookiesDe(cb.setCookie), /reset_sesion=/);
});
