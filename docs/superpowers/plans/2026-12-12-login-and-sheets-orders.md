# Login and Google Sheets Orders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Optional Google/GitHub login on reset.stupdsscz.com, a one-click "Conectar con Google" that creates an orders spreadsheet in the owner's Drive, and a multi-country cash-on-delivery order form on generated landings that appends rows to that sheet.

**Architecture:**
- New focused modules in `src/main/reset/` (secrets, session, OAuth, Sheets, auth routes, order route) are mounted in `src/main/server.ts` before the existing `crearManejadorTrabajos`.
- All Google and GitHub calls go through an injected `fetch`, so the tests never touch the network.
- A shared country table in `reset/contratos/paises.mjs` drives both the server validation and the landing form.

**Tech Stack:** Node 20+ built-ins only (`node:crypto`, `fetch`, `node:http`), TypeScript, `node:test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-12-login-and-sheets-orders-design.md`

## Global Constraints

- No new npm dependencies. Google and GitHub are called through `fetch` with the documented endpoints.
- Secrets live in `~/.reset-deska/secretos/` (dir 700, files 600), overridable with `RESET_SECRETOS`. The OAuth client files are `google-oauth.json` (the Google "web" client JSON) and `github-oauth.json` (`{client_id, client_secret}`).
- Login and the Google connection are enabled only when both a client file is present and `RESET_AGENTES_SOLO_LECTURA` is set. Otherwise every new route answers as disabled and the server logs why, once.
- Never log, return or write to a mission folder: a client secret, an access token, a refresh token or a session key.
- Redirect URIs:
  - `https://reset.stupdsscz.com/api/auth/google/callback`
  - `https://reset.stupdsscz.com/api/auth/github/callback`
  - the same paths on `http://localhost:<port>` for local development.
- Scopes:
  - Google login: `openid email profile`.
  - Google Sheets connection: also `https://www.googleapis.com/auth/drive.file`, with `access_type=offline`, `prompt=consent` and `include_granted_scopes=true`.
  - GitHub: `read:user user:email`.
- Session cookie `reset_sesion`: HMAC-SHA256 signed, `HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`, plus `Secure` except on `localhost`.
- Creating a mission (`POST /api/trabajos`) must keep working without login.
- Orders: quantity 1–5, the total recomputed server-side from `brief.precio_aprobado`, and no fake social proof.
- Copy shown to end users is in neutral Spanish. Code, comments and commits are in English.
- Ownership (AGENTS.md), adjusted 2026-12-12 because Samuel is resting:
  - The country table (Task 1) ships inside the server PR (`src/main/reset/**`, `server.ts`), which Mattias merges. The PR asks Samuel for a non-blocking review of `reset/contratos/paises.mjs` when he is back.
  - PR 3 (`reset/herramientas/landing.mjs`, `reset/plantillas/landing/**`, `reset/web/**`) is reviewed by Alexis. It is rebased on his blue restyle before opening.

## Review Focus

1. **OAuth callback with a missing, stale or mismatched `state`:** expect 400, no session and no user created (CSRF). Tested in Task 4.
2. **A `volver` parameter that is absolute, protocol-relative (`//evil.example`) or `javascript:`:** expect it to be ignored, with a redirect to `/app/`. Tested in Task 4.
3. **An order POST with a tampered `total`, a quantity of `0` or `99`, or a phone from another country:** expect the total recomputed, quantity outside 1–5 rejected, and the phone validated against the mission's country. Tested in Task 6.
4. **A refresh token revoked by the user in Google (`invalid_grant`) at order time:** expect the WhatsApp fallback page, the connection marked disconnected, and no 500. Tested in Task 6.
5. **A filled honeypot, an unknown mission, or a mission without a connection:**
   - honeypot: fake success and no row;
   - unknown mission: 404 page;
   - no connection: fallback page.
   
   Tested in Task 6.

---

## Country table (first commit of the server PR)

### Task 1: `reset/contratos/paises.mjs`

**Files:**
- Create: `reset/contratos/paises.mjs`
- Test: `reset/contratos/paises.test.mjs`

**Interfaces:**
- Produces:
  - `PAISES: Record<string, Pais>`, where `Pais = { codigo: string, prefijo: string, digitos: number, campos: Campo[] }` and `Campo = { campo: string, etiqueta: string, requerido: boolean }`.
  - `paisDe(codigo: string): Pais | null`
  - `validarTelefono(codigo: string, texto: string): { ok: true, e164: string } | { ok: false, mensaje: string }`
  - `columnasPedido: string[]` (the fixed sheet header)
  - `direccionGenerica(codigo: string, valores: Record<string,string>): { direccion: string, zona: string, ciudad: string, region: string, codigo_postal: string }`

- [ ] **Step 1: Write failing tests**

```js
test('MX phone: 10 digits with or without +52', () => {
  assert.deepEqual(validarTelefono('MX', '55 1234 5678'), { ok: true, e164: '+525512345678' });
  assert.deepEqual(validarTelefono('MX', '+52 55 1234 5678'), { ok: true, e164: '+525512345678' });
  assert.equal(validarTelefono('MX', '7001234').ok, false);
});
test('BO phone: 8 digits with or without +591', () => {
  assert.deepEqual(validarTelefono('BO', '70012345'), { ok: true, e164: '+59170012345' });
  assert.equal(validarTelefono('BO', '5512345678').ok, false);
});
test('address fields per country', () => {
  assert.deepEqual(paisDe('MX').campos.map((c) => c.campo), ['calle', 'colonia', 'municipio', 'estado', 'codigo_postal']);
  assert.deepEqual(paisDe('BO').campos.map((c) => c.campo), ['direccion', 'zona', 'ciudad', 'departamento']);
  assert.equal(paisDe('ZZ'), null);
});
test('generic address maps both countries to the same columns', () => {
  assert.deepEqual(direccionGenerica('MX', { calle: 'Av. Juárez 10', colonia: 'Centro', municipio: 'Cuauhtémoc', estado: 'CDMX', codigo_postal: '06000' }),
    { direccion: 'Av. Juárez 10', zona: 'Centro', ciudad: 'Cuauhtémoc', region: 'CDMX', codigo_postal: '06000' });
  assert.equal(direccionGenerica('BO', { direccion: 'Calle 1', zona: 'Equipetrol', ciudad: 'Santa Cruz', departamento: 'Santa Cruz' }).codigo_postal, '');
});
```

- [ ] **Step 2: Run `node --test reset/contratos/paises.test.mjs`.** Expected: FAIL (module not found).

- [ ] **Step 3: Implement the module with the values above.**
  - Labels:
    - MX: `Calle y número`, `Colonia`, `Municipio o alcaldía`, `Estado`, `Código postal`.
    - BO: `Dirección`, `Zona o barrio`, `Ciudad`, `Departamento`.
  - All address fields are required.
  - `columnasPedido`: `['Fecha','Pedido','Producto','Cantidad','Precio unitario','Total','Moneda','Nombre','WhatsApp','Correo','Dirección','Zona','Ciudad','Región','Código postal','País','Nota','Landing','Estado']`.

- [ ] **Step 4: Run the test.** Expected: PASS. Then run the full suite `bash -O globstar -c 'node --test test/*.test.cjs reset/**/*.test.mjs'`. Expected: 0 fail.

- [ ] **Step 5: Commit** `feat(contratos): add country table for order forms`.

---

## Server PR (branch `mattias/login-pedidos-sheets`)

### Task 2: secrets store and sandbox hiding

**Files:**
- Create: `src/main/reset/secretos.ts`
- Modify: `src/main/reset/procesos.ts:176-219` (`sandboxSpawn`)
- Test: `test/reset-secretos.test.cjs`, plus an added case in `test/reset-procesos.test.cjs`

**Interfaces:**
- Produces:
  - `dirSecretos(env?: NodeJS.ProcessEnv): string` (default `~/.reset-deska/secretos`)
  - `asegurarDirSecretos(dir: string): void` (mkdir 700)
  - `leerClienteOAuth(dir: string, proveedor: 'google'|'github'): { clientId: string, clientSecret: string } | null`
  - `clave(dir: string, nombre: 'sesion'|'tokens'): Buffer` (32 random bytes, created once, file 600)
  - `cifrar(clave: Buffer, texto: string): string`
  - `descifrar(clave: Buffer, sobre: string): string | null` (AES-256-GCM, base64url `iv.tag.data`; null on tamper)
  - `sandboxSpawn` adds `'--tmpfs', dirSecretos(env)` after the `--dev-bind / /` pair whenever it sandboxes.

- [ ] **Step 1: Write failing tests**
  - `clave` is stable across calls, and its file mode is `0o600`.
  - `descifrar(cifrar(k,'x'))==='x'`, and one flipped byte gives `null`.
  - `leerClienteOAuth` reads `web.client_id` for google and the plain object for github, and returns `null` for a missing file or empty values.
  - In `reset-procesos.test.cjs`: `D26 sandboxSpawn hides the secrets folder` asserts that `args` contains `--tmpfs` followed by `RESET_SECRETOS`, and that it comes after `--dev-bind`.
- [ ] **Step 2: Run** `node --test test/reset-secretos.test.cjs test/reset-procesos.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `secretos.ts` and the `sandboxSpawn` change.
- [ ] **Step 4: Run the same tests.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(sandbox): hide the server secrets folder from agents`.
  - This commit is high-risk item 2, so it gets its own commit.
  - Deployment note for the PR: create the folder and move both OAuth files into it, without opening them.

### Task 3: sessions, users and the store

**Files:**
- Create: `src/main/reset/sesion.ts`, `src/main/reset/almacen.ts`
- Test: `test/reset-sesion.test.cjs`

**Interfaces:**
- Consumes: `clave`, `cifrar` and `descifrar` from Task 2.
- Produces:
  - `firmarSesion(clave: Buffer, usuarioId: string, ahoraMs: number): string`
  - `leerSesion(clave: Buffer, cookieHeader: string | undefined, ahoraMs: number): string | null` (30-day expiry)
  - `cookieSesion(valor: string, local: boolean): string`
  - `cookieBorrar(local: boolean): string`
  - `class Almacen(dir: string, claveTokens: Buffer)`, file `almacen.json` written atomically (tmp + rename) with mode 600. Methods:
    - `usuario(proveedor, sub, email, nombre): Usuario` (upsert; `Usuario = { id: 'usr_…', proveedor, sub, email, nombre }`)
    - `usuarioPorId(id): Usuario | null`
    - `guardarConexion(usuarioId, refreshToken)`, which stores the token encrypted
    - `refreshDe(usuarioId): string | null`
    - `borrarConexion(usuarioId)`
    - `hoja(usuarioId, claveNegocio): string | null`
    - `guardarHoja(usuarioId, claveNegocio, spreadsheetId)`
    - `vincularTrabajo(trabajoId, usuarioId, spreadsheetId | null)`
    - `trabajo(trabajoId): { usuarioId, spreadsheetId } | null`
    - `trabajosDe(usuarioId): string[]`
    - `siguientePedido(trabajoId): number`

- [ ] **Step 1: Write failing tests**
  - A signed session reads back.
  - A tampered value, a 31-day-old value, or another key gives `null`.
  - `cookieSesion(v,false)` contains `Secure; HttpOnly; SameSite=Lax`, and `cookieSesion(v,true)` has no `Secure`.
  - `Almacen`:
    - an upsert keeps the id;
    - the raw `almacen.json` text never contains the refresh token;
    - `siguientePedido` counts 1, 2, 3 per mission;
    - the store survives a reload from disk.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(reset): add signed sessions and the server-only store`.

### Task 4: OAuth and the auth routes

**Files:**
- Create: `src/main/reset/oauth.ts`, `src/main/reset/auth.ts`
- Modify: `src/main/server.ts` (mount the handler before `crearManejadorTrabajos`), `src/main/reset/trabajos.ts` (`crear()` links the mission)
- Test: `test/reset-auth.test.cjs` (real HTTP server and fake `fetch`, in the style of `test/reset-trabajos.test.cjs`)

**Interfaces:**
- Consumes: Tasks 2–3, and `crearHoja` from Task 5 when `proposito=sheets`. Task 5 may land first; the test injects it.
- Produces:
  - `crearManejadorAuth(o: OpcionesAuth): (req, res) => boolean`, where `OpcionesAuth = { dirSecretos, almacen, fetch, ahora?, sandboxActivo: boolean, origenPublico: string, crearHoja: (accessToken: string, titulo: string) => Promise<string> }`
  - `usuarioDeSolicitud(req): string | null`, exported for `trabajos.ts`
  - Routes, exactly as in the spec table: `/api/auth/estado`, `/api/auth/:proveedor/iniciar`, `/api/auth/:proveedor/callback`, `/api/auth/salir`, `/api/auth/google/desconectar` and `/api/mis-trabajos`.
  - `OpcionesTrabajos.alCrear?: (trabajoId: string, req: IncomingMessage, dir: string) => void`. The server uses it to:
    - call `vincularTrabajo`;
    - write `formulario-pedidos.json` `{"activo":true}` into the mission folder when the user has a sheet for that business.

- [ ] **Step 1: Write failing tests**
  - `estado` with no client files gives `{google:false, github:false, usuario:null}`. Also when `sandboxActivo:false` and files are present. The body never contains `client_secret`.
  - `iniciar`:
    - for google it redirects 302 to `accounts.google.com/o/oauth2/v2/auth` with `state`, `code_challenge_method=S256` and the login scopes;
    - with `proposito=sheets` it adds `drive.file`, `access_type=offline` and `prompt=consent`.
  - `callback`:
    - with a valid state, the fake token endpoint and the fake userinfo, it sets the `reset_sesion` cookie and redirects to `volver`;
    - **Review Focus 1:** a missing or mismatched state gives 400, no `set-cookie`, and no user in the store;
    - **Review Focus 2:** `volver=//evil.example` or `https://evil.example` redirects to `/app/`;
    - with `proposito=sheets`, the refresh token is stored encrypted, `crearHoja` is called with `Pedidos <negocio>`, and `estado` then reports `conectado:true` plus the sheet URL.
  - `desconectar` posts to `https://oauth2.googleapis.com/revoke` and removes the connection.
  - `POST /api/trabajos`:
    - with a session plus a sheet, the mission folder gets `formulario-pedidos.json`;
    - without a session, it still answers 201 and writes no file.
  - `/api/mis-trabajos` lists only the caller's missions, and answers 401 without a session.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Google endpoints:
    - authorize: `https://accounts.google.com/o/oauth2/v2/auth`
    - token: `https://oauth2.googleapis.com/token`
    - user info: `https://openidconnect.googleapis.com/v1/userinfo`
    - revoke: `https://oauth2.googleapis.com/revoke`
  - GitHub endpoints:
    - authorize: `https://github.com/login/oauth/authorize`
    - token: `https://github.com/login/oauth/access_token` (with `Accept: application/json`)
    - user: `https://api.github.com/user`
    - emails: `https://api.github.com/user/emails`
  - `state` and the PKCE verifier live in a signed `reset_oauth` cookie with a 10-minute lifetime.
- [ ] **Step 4: Run the tests and the full suite.** Expected: PASS and 0 fail.
- [ ] **Step 5: Commit** `feat(reset): add Google and GitHub login and the Google connection`.

### Task 5: Sheets client

**Files:**
- Create: `src/main/reset/sheets.ts`
- Test: `test/reset-sheets.test.cjs`

**Interfaces:**
- Produces:
  - `accesoDesdeRefresh(fetch, cliente, refresh): Promise<{ ok: true, token: string } | { ok: false, revocado: boolean }>`
  - `crearHoja(fetch, token, titulo, columnas: string[]): Promise<string>`, which POSTs `https://sheets.googleapis.com/v4/spreadsheets` with the header row
  - `agregarFila(fetch, token, spreadsheetId, fila: (string|number)[]): Promise<void>`, which appends via `…/values/A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`

- [ ] **Step 1: Write failing tests** against a fake `fetch` that records each request:
  - the URL, the `Authorization: Bearer` header and the body shape for create and append;
  - `accesoDesdeRefresh` maps `{error:'invalid_grant'}` to `{ok:false, revocado:true}`, and a 500 to `revocado:false`.
- [ ] **Step 2–4:** Run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(reset): add a minimal Google Sheets client`.

### Task 6: order endpoint

**Files:**
- Create: `src/main/reset/pedidos.ts`
- Modify: `src/main/server.ts` (mount it)
- Test: `test/reset-pedidos.test.cjs`

**Interfaces:**
- Consumes:
  - Tasks 2, 3 and 5;
  - `paisDe`, `validarTelefono`, `direccionGenerica` and `columnasPedido` from Task 1;
  - the mission's `pedido.json` (`negocio.pais`, `negocio.whatsapp`, `negocio.nombre`) and `brief.json` (`producto`, `precio_aprobado`, `moneda`).
- Produces:
  - `crearManejadorPedidos(o: { raizMisiones, almacen, fetch, cliente, ahora? }): (req, res) => boolean` for `POST /api/pedidos/:trabajo_id`, with a form-urlencoded body.
  - Fields: `nombre`, `whatsapp`, `correo` (optional), the country address fields, `cantidad`, `nota` (optional), and the honeypot `sitio_web`.
  - The response is always an HTML page:
    - 200 "Pedido recibido #<PREFIJO>-0001" with a `wa.me` link;
    - 400 with the field error and a back link;
    - 404;
    - 200 fallback "No pudimos registrar el pedido en línea" with a `wa.me` link that carries the order.
  - The order number prefix is the first 3 letters of the business name, uppercased.

- [ ] **Step 1: Write failing tests**
  - A happy path in MX and in BO. The appended row follows `columnasPedido`:
    - total = `precio_aprobado × cantidad`;
    - the phone is in E.164;
    - the address is mapped to the generic columns.
  - **Review Focus 3:**
    - a posted `total=1` is ignored;
    - `cantidad=0` or `99` gives 400 and no row;
    - a BO phone on an MX mission gives 400.
  - **Review Focus 4:** the fake token endpoint returns `invalid_grant`, which gives the fallback page with `wa.me/<business number>`, `almacen.refreshDe(usuario)` then `null`, and status 200.
  - **Review Focus 5:**
    - a filled `sitio_web` gives a success page and no `fetch` to Sheets;
    - an unknown `trb_` gives 404;
    - a mission without a link gives the fallback page.
  - No business WhatsApp: the success page has no `wa.me` link.
  - Rate limit: the 21st order in one hour from the same IP for one mission gives 429.
- [ ] **Step 2–4:** Run (FAIL), implement, run (PASS). Then run the full suite and `npx tsc --noEmit -p tsconfig.node.json` and `-p tsconfig.web-server.json`. Expected: 0 fail and exit 0.
- [ ] **Step 5: Commit** `feat(reset): receive landing orders into the owner's Google Sheet`.

### Task 7: PR 2 verification and live check

- [ ] Run the full suite plus the three `tsc` checks. Expected: 0 fail.
- [ ] Run an independent verifier (Risk item 2) over Tasks 2–6 with the spec and the Review Focus list. Fix its blockers in one batch.
- [ ] After the merge and deploy:
  - `curl https://reset.stupdsscz.com/api/auth/estado` gives `{"google":true,"github":true,…}` with no secret in it.
  - Inside a sandboxed agent, `ls ~/.reset-deska/secretos` is empty.
- [ ] Mattias opens Cloudflare Access for `/api/auth/*`, `/api/pedidos/*` and `/api/mis-trabajos`.

---

## PR 3: landing form and reset web (branch `mattias/landing-formulario-pedidos`, review: Alexis)

### Task 8: order form in the landing

**Files:**
- Modify: `reset/herramientas/landing.mjs` (data assembly at :196-230), `reset/plantillas/landing/index.html`, `reset/plantillas/landing/estilos.css`
- Test: the existing landing test file next to `landing.mjs`

**Interfaces:**
- Consumes:
  - `paisDe` from Task 1;
  - the mission's `formulario-pedidos.json` and `pedido.json`.
- Produces template data:
  - `formulario: { accion: '/api/pedidos/<trb_id>', campos: Campo[], prefijo: string, precio: string }`, or absent.

- [ ] **Step 1: Write failing tests**
  - With `formulario-pedidos.json` and `pais:'MX'`, the HTML has a `<form method="post" action="https://reset.stupdsscz.com/api/pedidos/trb_…">` with the 5 MX fields, a hidden `sitio_web`, and a quantity `<select>` of 1–5.
  - Without the file there is no `<form>`, and the WhatsApp CTA is unchanged.
  - An unknown country gives no form.
  - There is no `<script>` in either case.
- [ ] **Step 2–4:** Run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(landing): add the cash-on-delivery order form`.

### Task 9: login and connect touch points on reset web

**Files:**
- Modify: `reset/web/index.html`, `reset/web/app.js` (unstyled elements only; Alexis styles them)
- Test: `test/reset-web-flujo.test.cjs`

**Interfaces:**
- Consumes: `/api/auth/estado`, `/api/auth/:proveedor/iniciar`, `/api/auth/salir` and `/api/mis-trabajos` from Task 4.

- [ ] **Step 1: Write failing tests**
  - With `estado` `{google:true}`, the page shows "Entrar con Google" linking to `/api/auth/google/iniciar?proposito=login&volver=/app/`.
  - The request form shows "Conectar con Google" linking to `…?proposito=sheets&negocio=<name>`.
  - When connected, it shows the sheet link and "Desconectar".
  - With `estado` all false, none of these elements exist.
  - "Mis campañas" lists the ids from `/api/mis-trabajos`.
- [ ] **Step 2–4:** Run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(web): add login and Google connection controls`, then rebase on Alexis's restyle and open PR 3 for his review.

### Task 10: end-to-end check on the demo

- [ ] Mattias connects a test Google account on reset.stupdsscz.com and creates a mission with `pais: MX`.
- [ ] The generated landing shows the form. One order from a phone produces a row in `Pedidos <negocio>` and the success page with the order number.
- [ ] Revoke the app at myaccount.google.com, then send another order. Expected: the fallback page with WhatsApp.
