/**
 * /api/auth/* and /api/mis-trabajos: optional Google/GitHub login, the Google
 * Sheets connection ("Conectar con Google") and the owner's mission list.
 * Enabled only when the agent sandbox is on and the provider's client file
 * exists (secretos.ts); otherwise every provider reads as off.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Almacen } from './almacen';
import { clave, leerClienteOAuth, type Proveedor } from './secretos';
import { cookie, cookieBorrar, cookieSesion, firmarSesion, firmarValor, leerCookie, leerSesion, verificarValor } from './sesion';
import { intercambiarCodigo, perfil, pkce, urlAutorizacion, type Proposito } from './oauth';
import type { Fetch } from './sheets';

export interface OpcionesAuth {
  dirSecretos: string;
  almacen: Almacen;
  fetch: Fetch;
  ahora?: () => number;
  /** RESET_AGENTES_SOLO_LECTURA is set, so the agents cannot read the secrets folder. */
  sandboxActivo: boolean;
  /** e.g. https://reset.stupdsscz.com: where the providers send the user back. */
  origenPublico: string;
  /** Creates the orders spreadsheet in the owner's Drive and returns its id. */
  crearHoja: (accessToken: string, titulo: string) => Promise<string>;
}

export interface ManejadorAuth {
  (req: IncomingMessage, res: ServerResponse): boolean;
  /** The logged-in user of a request, or null. */
  usuarioDe(req: { headers: IncomingMessage['headers'] }): string | null;
  /** Called by POST /api/trabajos after the mission folder exists. */
  alCrear(trabajoId: string, req: { headers: IncomingMessage['headers'] }, dir: string): void;
}

const COOKIE_OAUTH = 'reset_oauth';
const VIDA_OAUTH_S = 600;
const RE_EMPRESA = /^emp_[a-z0-9]{10}$/;

/** A same-site relative path, or /app/. */
function volverSeguro(v: unknown): string {
  // Printable ASCII only: anything else would also break the Location header.
  if (typeof v !== 'string' || !v.startsWith('/') || v.startsWith('//') || v.includes('\\') || /[^\x21-\x7e]/.test(v)) return '/app/';
  return v.slice(0, 300);
}

/** One sheet per business: the empresa_id when known, otherwise the normalized name. */
export function claveNegocio(nombre: unknown, empresa?: unknown): string {
  if (typeof empresa === 'string' && RE_EMPRESA.test(empresa)) return empresa;
  const n = typeof nombre === 'string' ? nombre.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim() : '';
  return `nombre:${n}`;
}

function urlHoja(id: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
}

function json(res: ServerResponse, status: number, cuerpo: unknown, cabeceras: Record<string, string | string[]> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cabeceras });
  res.end(JSON.stringify(cuerpo));
}

function pagina(res: ServerResponse, status: number, titulo: string, texto: string): void {
  const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${esc(titulo)}</title><body><h1>${esc(titulo)}</h1><p>${esc(texto)}</p><p><a href="/app/">Volver a reset</a></p></body></html>`);
}

function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function crearManejadorAuth(o: OpcionesAuth): ManejadorAuth {
  const ahora = o.ahora ?? Date.now;
  const kSesion = clave(o.dirSecretos, 'sesion');
  let avisado = false;

  const cliente = (p: Proveedor): { clientId: string; clientSecret: string } | null => {
    if (!o.sandboxActivo) {
      if (!avisado) { avisado = true; console.warn('[auth] login off: RESET_AGENTES_SOLO_LECTURA is not set, so agents could read the secrets'); }
      return null;
    }
    return leerClienteOAuth(o.dirSecretos, p);
  };

  const esLocal = (req: IncomingMessage): boolean => /^localhost(:\d+)?$/i.test(String(req.headers.host ?? ''));
  const origen = (req: IncomingMessage): string => (esLocal(req) ? `http://${req.headers.host}` : o.origenPublico.replace(/\/+$/, ''));

  const usuarioDe = (req: { headers: IncomingMessage['headers'] }): string | null => {
    const id = leerSesion(kSesion, req.headers.cookie, ahora());
    return id && o.almacen.usuarioPorId(id) ? id : null;
  };

  const estado = (req: IncomingMessage, url: URL, res: ServerResponse): void => {
    const id = usuarioDe(req);
    const u = id ? o.almacen.usuarioPorId(id) : null;
    const conectado = id ? o.almacen.refreshDe(id) !== null : false;
    const negocio = url.searchParams.get('negocio');
    const hoja = id && conectado && negocio !== null ? o.almacen.hoja(id, claveNegocio(negocio, url.searchParams.get('empresa'))) : null;
    json(res, 200, {
      google: cliente('google') !== null,
      github: cliente('github') !== null,
      usuario: u ? { nombre: u.nombre, email: u.email, proveedor: u.proveedor } : null,
      conectado,
      hoja: hoja ? urlHoja(hoja) : null
    });
  };

  const iniciar = (req: IncomingMessage, res: ServerResponse, p: Proveedor, url: URL): void => {
    const c = cliente(p);
    if (!c) { json(res, 404, { error: { codigo: 'AUTH_NO_DISPONIBLE', mensaje: 'Inicio de sesión no disponible' } }); return; }
    const proposito: Proposito = url.searchParams.get('proposito') === 'sheets' ? 'sheets' : 'login';
    if (proposito === 'sheets' && p !== 'google') {
      json(res, 400, { error: { codigo: 'PROPOSITO_INVALIDO', mensaje: 'Solo Google conecta Google Sheets' } });
      return;
    }
    const state = randomBytes(24).toString('base64url');
    const { verifier, challenge } = pkce();
    const datos = Buffer.from(JSON.stringify({
      p, state, verifier, proposito, t: ahora(),
      volver: volverSeguro(url.searchParams.get('volver')),
      negocio: (url.searchParams.get('negocio') ?? '').slice(0, 120),
      empresa: url.searchParams.get('empresa') ?? ''
    })).toString('base64url');
    res.writeHead(302, {
      location: urlAutorizacion(p, { clientId: c.clientId, redirectUri: `${origen(req)}/api/auth/${p}/callback`, state, challenge, proposito }),
      'set-cookie': cookie(COOKIE_OAUTH, firmarValor(kSesion, datos), VIDA_OAUTH_S, esLocal(req)),
      'cache-control': 'no-store'
    });
    res.end();
  };

  const callback = async (req: IncomingMessage, res: ServerResponse, p: Proveedor, url: URL): Promise<void> => {
    const c = cliente(p);
    if (!c) { pagina(res, 404, 'Inicio de sesión no disponible', 'Esta opción no está activa.'); return; }
    let datos: { p?: string; state?: string; verifier?: string; proposito?: Proposito; t?: number; volver?: string; negocio?: string; empresa?: string } | null = null;
    try {
      const firmado = verificarValor(kSesion, leerCookie(req.headers.cookie, COOKIE_OAUTH));
      datos = firmado ? JSON.parse(Buffer.from(firmado, 'base64url').toString('utf8')) : null;
    } catch { datos = null; }
    const state = url.searchParams.get('state') ?? '';
    const code = url.searchParams.get('code') ?? '';
    if (!datos || datos.p !== p || typeof datos.state !== 'string' || !state || !iguales(state, datos.state) || !code ||
      typeof datos.t !== 'number' || ahora() - datos.t > VIDA_OAUTH_S * 1000) {
      pagina(res, 400, 'No se pudo iniciar sesión', 'El enlace venció o no es válido. Vuelve a intentarlo desde reset.');
      return;
    }
    const redirectUri = `${origen(req)}/api/auth/${p}/callback`;
    let usuarioId: string;
    try {
      const tokens = await intercambiarCodigo(o.fetch, p, c, code, redirectUri, datos.verifier ?? '');
      const pf = await perfil(o.fetch, p, tokens.accessToken);
      usuarioId = o.almacen.usuario(p, pf.sub, pf.email, pf.nombre).id;
      if (datos.proposito === 'sheets' && p === 'google' && tokens.refreshToken) {
        o.almacen.guardarConexion(usuarioId, tokens.refreshToken);
        const k = claveNegocio(datos.negocio, datos.empresa);
        if (!o.almacen.hoja(usuarioId, k)) {
          try {
            o.almacen.guardarHoja(usuarioId, k, await o.crearHoja(tokens.accessToken, `Pedidos ${datos.negocio?.trim() || 'Reset'}`));
          } catch (e) {
            console.error('[auth] could not create the orders sheet:', e instanceof Error ? e.message : String(e));
          }
        }
      }
    } catch (e) {
      console.error(`[auth] ${p} login failed:`, e instanceof Error ? e.message : String(e));
      pagina(res, 502, 'No se pudo iniciar sesión', 'El proveedor no respondió como esperábamos. Vuelve a intentarlo en unos minutos.');
      return;
    }
    res.writeHead(302, {
      location: volverSeguro(datos.volver),
      'set-cookie': [cookieSesion(firmarSesion(kSesion, usuarioId, ahora()), esLocal(req)), cookie(COOKIE_OAUTH, '', 0, esLocal(req))],
      'cache-control': 'no-store'
    });
    res.end();
  };

  const desconectar = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const id = usuarioDe(req);
    if (!id) { json(res, 401, { error: { codigo: 'SIN_SESION', mensaje: 'Inicia sesión primero' } }); return; }
    const refresh = o.almacen.refreshDe(id);
    if (refresh) {
      try {
        await o.fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refresh }).toString()
        });
      } catch (e) {
        console.warn('[auth] revoke failed:', e instanceof Error ? e.message : String(e));
      }
    }
    o.almacen.borrarConexion(id);
    json(res, 200, { ok: true });
  };

  const atender = async (req: IncomingMessage, res: ServerResponse, ruta: string, url: URL): Promise<void> => {
    const metodo = req.method ?? 'GET';
    if (ruta === '/api/mis-trabajos') {
      if (metodo !== 'GET') { json(res, 405, { error: { codigo: 'METODO_NO_PERMITIDO', mensaje: 'Usa GET' } }); return; }
      const id = usuarioDe(req);
      if (!id) { json(res, 401, { error: { codigo: 'SIN_SESION', mensaje: 'Inicia sesión primero' } }); return; }
      json(res, 200, { trabajos: o.almacen.trabajosDe(id).map((t) => ({ id: t, url: `/resultados/${t}/` })) });
      return;
    }
    if (ruta === '/api/auth/estado' && metodo === 'GET') { estado(req, url, res); return; }
    if (ruta === '/api/auth/salir' && metodo === 'POST') {
      json(res, 200, { ok: true }, { 'set-cookie': cookieBorrar(esLocal(req)) });
      return;
    }
    if (ruta === '/api/auth/google/desconectar' && metodo === 'POST') { await desconectar(req, res); return; }
    const m = /^\/api\/auth\/(google|github)\/(iniciar|callback)$/.exec(ruta);
    if (m && metodo === 'GET') {
      const p = m[1] as Proveedor;
      if (m[2] === 'iniciar') iniciar(req, res, p, url);
      else await callback(req, res, p, url);
      return;
    }
    json(res, 404, { error: { codigo: 'NO_ENCONTRADO', mensaje: 'No encontrado' } });
  };

  const manejador = ((req: IncomingMessage, res: ServerResponse): boolean => {
    const ruta = (req.url ?? '/').split('?')[0];
    if (ruta !== '/api/mis-trabajos' && !ruta.startsWith('/api/auth/')) return false;
    atender(req, res, ruta, new URL(req.url ?? '/', 'http://x')).catch((e: unknown) => {
      console.error('[auth]', e instanceof Error ? e.message : String(e));
      if (!res.headersSent) json(res, 500, { error: { codigo: 'ERROR_INTERNO', mensaje: 'Error interno' } });
    });
    return true;
  }) as ManejadorAuth;

  manejador.usuarioDe = usuarioDe;
  manejador.alCrear = (trabajoId, req, dir) => {
    const id = usuarioDe(req);
    if (!id) return;
    let pedido: { negocio?: { nombre?: unknown }; empresa_id?: unknown } = {};
    try { pedido = JSON.parse(readFileSync(join(dir, 'pedido.json'), 'utf8')); } catch { /* no pedido: link without a sheet */ }
    const nombre = pedido.negocio?.nombre;
    const hoja = o.almacen.hoja(id, claveNegocio(nombre, pedido.empresa_id)) ?? o.almacen.hoja(id, claveNegocio(nombre));
    const conectado = o.almacen.refreshDe(id) !== null;
    o.almacen.vincularTrabajo(trabajoId, id, hoja);
    if (hoja && conectado && existsSync(dir)) {
      writeFileSync(join(dir, 'formulario-pedidos.json'), JSON.stringify({ activo: true }) + '\n');
    }
  };
  return manejador;
}
