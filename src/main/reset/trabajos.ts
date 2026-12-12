// Public job gate: /api/trabajos, /api/ejemplo, /resultados/{id}/… and /app/*.
// Contract: wiki/arquitectura.md §2 (HTTP gate), §3 (mission folder), §4 (event),
// §10 (slots) and §11 (empresa_id). These routes never ask for WEB_TOKEN; the
// server mounts this handler before its token check.
//
// No Electron or hive imports: the server injects mail delivery, validation and
// slots, so the whole gate is testable with a plain http.Server.

import { randomInt } from 'node:crypto';
import {
  appendFileSync, copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync,
  readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync
} from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative } from 'node:path';

export interface ResultadoValidacion {
  ok: boolean;
  errores: { campo: string; mensaje: string }[];
}

export interface SlotsVista {
  usados: number;
  maximo: number;
  ocupantes: { slot: number; identidad: string; rol: string; desde: string }[];
}

export interface OpcionesTrabajos {
  /** $RESET_MISIONES: one folder per job. Created when missing. */
  raizMisiones: string;
  /** reset/web/: the consumer web, served at /app/. */
  raizWeb: string;
  /** reset/recursos-demo/: demo images any request may reference. */
  raizRecursosDemo: string;
  /** Folder for images uploaded with POST /api/recursos (kept 24 h). Omitted:
   *  the upload route answers 404 and requests can only use demo images. */
  raizSubidas?: string;
  /** Cap on the bytes kept in raizSubidas (default 200 MB): above it, 507. */
  maxBytesSubidas?: number;
  /** Cap on the files kept in raizSubidas (default 1000): above it, 507. */
  maxArchivosSubidas?: number;
  /** Hands the new mission to GOD. Throwing (or rejecting) means the hive is down: 503. */
  enviarCorreoAlCeo: (id: string, rutaAbsoluta: string, resumen: string) => void | Promise<void>;
  /** Clock in ms (tests move it). */
  ahora?: () => number;
  /** validarPedido from reset/contratos/esquemas.mjs (contract §2). */
  validarPedido: (p: unknown) => ResultadoValidacion;
  /** Server-wide agent slots (§10). Omitted: the GET has no `slots`. */
  slots?: () => SlotsVista | null;
  /** Public hostname (e.g. reset.stupdsscz.com). Requests for it get only the
   *  public routes: / redirects to /app/ and anything else is 404, so the admin
   *  console never answers on that host even if the tunnel is misconfigured. */
  hostPublico?: string;
  maxActivos?: number;
  /** Asked before a valid request becomes a mission. false or a throw means the
   *  model the agents run on is down: 503 MODELO_NO_DISPONIBLE, no mission, no
   *  mail. Omitted: not checked. */
  modeloDisponible?: () => Promise<boolean>;
  /** Called once the mission folder exists, before GOD is told (auth.ts links
   *  a logged-in owner and flags the landing order form). A throw is logged
   *  and never blocks the mission. */
  alCrear?: (trabajoId: string, req: IncomingMessage, dir: string) => void;
  maxPorHora?: number;
  tiempoMaxMs?: number;
  latidoMs?: number;
  sondeoMs?: number;
}

type Estado = 'pendiente' | 'trabajando' | 'revision' | 'listo' | 'error' | 'cancelado';

const RE_TRABAJO = /^trb_[a-z0-9]{10}$/;
const RE_PLAN_VERSION = /^plan-v(\d+)\.json$/;
const ALFABETO = 'abcdefghijklmnopqrstuvwxyz0123456789';
const MAX_CUERPO = 64 * 1024;
const HORA_MS = 60 * 60 * 1000;
const TERMINALES: Estado[] = ['listo', 'error', 'cancelado'];
const EXT_RECURSO = ['.jpg', '.png', '.webp', '.svg'];
/** Uploads: one file per request, recognised by its first bytes, never by its
 *  name or declared type (an SVG or HTML file could carry script). Images up to
 *  3 MB; pdf up to 5 MB; markdown up to 256 KB. */
const MAX_SUBIDA = 3 * 1024 * 1024;
const MAX_SUBIDA_PDF = 5 * 1024 * 1024;
const MAX_SUBIDA_MD = 256 * 1024;
const MAX_CUERPO_SUBIDA = MAX_SUBIDA_PDF + 16 * 1024;
const MAX_SUBIDAS_POR_HORA = 20;
/** Uploads being read at once, server-wide: each holds up to 5 MB in memory. */
const MAX_SUBIDAS_EN_CURSO = 8;
/** Uploaded files a single request may use (demo images do not count). */
const MAX_SUBIDAS_POR_PEDIDO = 5;
const VIDA_SUBIDA_MS = 24 * HORA_MS;
const RE_SUBIDA = /^rec_[a-z0-9]{10}\.(jpg|png|webp|md|pdf)$/;
const EXT_SUBIDA = ['.jpg', '.png', '.webp', '.md', '.pdf'];
/** Public files at the mission root (§2, §9, §11). */
const ARCHIVOS_PUBLICOS = ['anuncio.mp4', 'investigacion.json', 'finanzas.json', 'brief.json', 'revision.json', 'conocimiento.zip', 'plan.json'];
const ENTREGABLES: { archivo: string; tipo: string; agente: string; url?: string }[] = [
  { archivo: 'investigacion.json', tipo: 'investigacion', agente: 'mercado' },
  { archivo: 'finanzas.json', tipo: 'finanzas', agente: 'finanzas' },
  { archivo: 'anuncio.mp4', tipo: 'video', agente: 'creativo' },
  { archivo: 'landing/index.html', tipo: 'landing', agente: 'tecnologia', url: 'landing/' },
  { archivo: 'revision.json', tipo: 'revision', agente: 'revisor' },
  { archivo: 'conocimiento.zip', tipo: 'conocimiento', agente: 'ceo' }
];
const TIPOS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2'
};
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, last-event-id',
  'access-control-max-age': '600'
};

class ErrorHttp extends Error {
  constructor(readonly status: number, readonly codigo: string, mensaje: string, readonly campo?: string) {
    super(mensaje);
  }
}

function enviarJson(res: ServerResponse, status: number, cuerpo: unknown): void {
  if (res.headersSent) { res.end(); return; }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS });
  res.end(JSON.stringify(cuerpo));
}

function enviarError(res: ServerResponse, e: ErrorHttp, datos?: { en_curso_desde: string | null; ejemplo: string | null }): void {
  const error: Record<string, string> = { codigo: e.codigo, mensaje: e.message };
  if (e.campo !== undefined) error.campo = e.campo;
  enviarJson(res, e.status, { error, ...datos });
}

const noEncontrado = (): ErrorHttp => new ErrorHttp(404, 'NO_ENCONTRADO', 'No existe');

/** Splits a raw URL path into decoded segments. Any `..`, `.`, encoded slash,
 *  backslash or NUL makes the whole path invalid (null). */
function segmentos(crudo: string): string[] | null {
  const partes = crudo.split('/').filter((s, i, a) => s !== '' || i === a.length - 1);
  const out: string[] = [];
  for (const p of partes) {
    let s: string;
    try { s = decodeURIComponent(p); } catch { return null; }
    if (s === '..' || s === '.' || s.includes('/') || s.includes('\\') || s.includes('\0')) return null;
    out.push(s);
  }
  return out;
}

/** Resolves `rel` under `base` and returns the real file, or null when it is
 *  missing or its real path (symlinks followed) leaves `base`. */
function dentroDe(base: string, rel: string[]): string | null {
  let raizReal: string;
  try { raizReal = realpathSync(base); } catch { return null; }
  const destino = join(raizReal, ...rel);
  let real: string;
  try { real = realpathSync(destino); } catch { return null; }
  const r = relative(raizReal, real);
  if (r.startsWith('..') || isAbsolute(r)) return null;
  return real;
}

function servirArchivo(req: IncomingMessage, res: ServerResponse, archivo: string, extra: Record<string, string> = {}): void {
  const st = statSync(archivo);
  const tipo = TIPOS[extname(archivo).toLowerCase()] ?? 'application/octet-stream';
  // no-cache: browsers and the Cloudflare edge revalidate, so a deploy or a
  // regenerated landing shows at once (the edge kept app.js for 4 h otherwise).
  const base = { 'content-type': tipo, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache', ...CORS, ...extra };
  const rango = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (rango && (rango[1] || rango[2])) {
    let ini = rango[1] ? Number(rango[1]) : st.size - Number(rango[2]);
    let fin = rango[1] && rango[2] ? Number(rango[2]) : st.size - 1;
    if (ini < 0) ini = 0;
    if (fin >= st.size) fin = st.size - 1;
    if (ini > fin || ini >= st.size) {
      res.writeHead(416, { ...base, 'content-range': `bytes */${st.size}` });
      res.end();
      return;
    }
    res.writeHead(206, { ...base, 'content-range': `bytes ${ini}-${fin}/${st.size}`, 'content-length': String(fin - ini + 1) });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(archivo, { start: ini, end: fin }).pipe(res);
    return;
  }
  res.writeHead(200, { ...base, 'content-length': String(st.size) });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(archivo).pipe(res);
}

function leerCuerpo(req: IncomingMessage): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const largo = Number(req.headers['content-length'] ?? 0);
    if (largo > MAX_CUERPO) {
      req.resume();
      rechazar(new ErrorHttp(413, 'PEDIDO_DEMASIADO_GRANDE', 'El pedido supera 64 KB'));
      return;
    }
    const trozos: Buffer[] = [];
    let total = 0;
    let cortado = false;
    req.on('data', (c: Buffer) => {
      if (cortado) return;
      total += c.length;
      if (total > MAX_CUERPO) {
        cortado = true;
        rechazar(new ErrorHttp(413, 'PEDIDO_DEMASIADO_GRANDE', 'El pedido supera 64 KB'));
        return;
      }
      trozos.push(c);
    });
    req.on('end', () => { if (!cortado) resolver(Buffer.concat(trozos).toString('utf8')); });
    req.on('error', rechazar);
  });
}

export interface Evento { seq: number; [k: string]: unknown }

/** Reads eventos.jsonl. `seq` is the line number, so an unreadable line keeps its number. */
export function leerEventos(dir: string): Evento[] {
  let texto: string;
  try { texto = readFileSync(join(dir, 'eventos.jsonl'), 'utf8'); } catch { return []; }
  const lineas = texto.split('\n');
  if (lineas[lineas.length - 1] === '') lineas.pop();
  const out: Evento[] = [];
  lineas.forEach((l, i) => {
    if (!l.trim()) return;
    try {
      const o = JSON.parse(l) as unknown;
      if (o && typeof o === 'object' && !Array.isArray(o)) out.push({ ...(o as Record<string, unknown>), seq: i + 1 });
    } catch { /* unreadable line: skipped, numbering kept */ }
  });
  return out;
}

function leerJson(ruta: string): Record<string, unknown> | null {
  try {
    const o = JSON.parse(readFileSync(ruta, 'utf8')) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch { return null; }
}

/** Reads a request body as bytes, up to `max` (413 with `codigo` and `mensaje` above it). */
function leerBytes(req: IncomingMessage, max: number, codigo: string, mensaje: string): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    if (Number(req.headers['content-length'] ?? 0) > max) {
      req.resume();
      rechazar(new ErrorHttp(413, codigo, mensaje));
      return;
    }
    const trozos: Buffer[] = [];
    let total = 0;
    let cortado = false;
    req.on('data', (c: Buffer) => {
      if (cortado) return;
      total += c.length;
      if (total > max) {
        cortado = true;
        rechazar(new ErrorHttp(413, codigo, mensaje));
        return;
      }
      trozos.push(c);
    });
    req.on('end', () => { if (!cortado) resolver(Buffer.concat(trozos)); });
    req.on('error', rechazar);
  });
}

/** The file part named `campo` of a multipart/form-data body, or null. Only
 *  what a browser's FormData sends: no nested multiparts, no transfer encodings. */
function archivoDeFormulario(tipo: string, cuerpo: Buffer, campo: string): { nombre: string; datos: Buffer } | null {
  const m = /^multipart\/form-data\s*;.*?\bboundary=(?:"([^"]+)"|([^\s;]+))/i.exec(tipo);
  const limite = m?.[1] ?? m?.[2];
  if (!limite) return null;
  const separador = Buffer.from(`--${limite}`);
  let i = cuerpo.indexOf(separador);
  while (i !== -1) {
    const inicio = i + separador.length;
    if (cuerpo.subarray(inicio, inicio + 2).toString() === '--') return null; // closing delimiter
    const siguiente = cuerpo.indexOf(separador, inicio);
    if (siguiente === -1) return null;
    const parte = cuerpo.subarray(inicio + 2, siguiente - 2); // drop the CRLF after the delimiter and before the next
    const finCabeceras = parte.indexOf('\r\n\r\n');
    if (finCabeceras !== -1) {
      const cabeceras = parte.subarray(0, finCabeceras).toString('utf8');
      const disp = /^content-disposition:\s*form-data\s*;(.*)$/im.exec(cabeceras)?.[1] ?? '';
      const nombreCampo = /\bname="([^"]*)"/i.exec(disp)?.[1];
      const nombreArchivo = /\bfilename="([^"]*)"/i.exec(disp)?.[1];
      if (nombreCampo === campo && nombreArchivo !== undefined) {
        return { nombre: nombreArchivo, datos: parte.subarray(finCabeceras + 4) };
      }
    }
    i = siguiente;
  }
  return null;
}

/** Extension from the first bytes (JPEG, PNG, WebP, PDF or plain text), or null.
 *  Text counts as markdown only when it is not markup: a text starting with '<'
 *  (HTML, SVG, XML) could carry script even served as text/plain. */
function extensionDeArchivo(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp';
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return '.pdf';
  if (b.length === 0) return null;
  const muestra = Math.min(b.length, 4096);
  let control = 0;
  for (let i = 0; i < muestra; i++) {
    const c = b[i];
    if (c === 0) return null;
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) control++;
  }
  if (control / muestra > 0.05) return null;
  let inicio = 0;
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) inicio = 3; // BOM utf-8
  while (inicio < b.length && (b[inicio] === 0x20 || b[inicio] === 0x09 || b[inicio] === 0x0a || b[inicio] === 0x0d)) inicio++;
  if (inicio < b.length && b[inicio] === 0x3c) return null; // '<'
  return '.md';
}

/** A display name from the browser: no folders, no control characters, ≤ 100 chars. */
function nombreVisible(nombre: string): string {
  const base = nombre.split(/[\\/]/).pop() ?? '';
  return base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) || 'archivo';
}

function generarId(prefijo: string): string {
  let s = prefijo;
  for (let i = 0; i < 10; i++) s += ALFABETO[randomInt(ALFABETO.length)];
  return s;
}

/** Client IP. Behind the Cloudflare tunnel every request comes from loopback, so
 *  only then the tunnel's CF-Connecting-IP header is trusted. */
function ipDe(req: IncomingMessage): string {
  const directa = req.socket.remoteAddress ?? '';
  const local = directa === '127.0.0.1' || directa === '::1' || directa === '::ffff:127.0.0.1';
  const cf = req.headers['cf-connecting-ip'];
  return local && typeof cf === 'string' && cf ? cf : directa;
}

/** True when the request is for the public hostname (RESET_HOST_PUBLICO).
 *  Compares the Host header without its port, case-insensitively. An empty or
 *  missing public host never matches. Shared with the WebSocket upgrade so the
 *  admin console is refused on that host before the token is even checked. */
export function pideHostPublico(req: IncomingMessage, hostPublico: string | undefined): boolean {
  const publico = hostPublico?.trim().toLowerCase() || '';
  return publico !== '' && String(req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '') === publico;
}

/** Mission time limit from RESET_TIEMPO_MAX_MIN (whole minutes, 5 to 180).
 *  Unset means the contract's 30 minutes; any other value stops the server
 *  instead of silently running with a limit nobody chose. */
export function leerTiempoMaxMs(env: NodeJS.ProcessEnv = process.env): number {
  const crudo = env.RESET_TIEMPO_MAX_MIN;
  if (crudo === undefined) return 30 * 60 * 1000;
  const texto = crudo.trim();
  const min = /^\d+$/.test(texto) ? Number(texto) : NaN;
  if (!Number.isInteger(min) || min < 5 || min > 180) {
    throw new Error(`RESET_TIEMPO_MAX_MIN must be a whole number of minutes from 5 to 180 (got ${JSON.stringify(crudo)})`);
  }
  return min * 60 * 1000;
}

/** How many missions may run at once, from RESET_MISIONES_ACTIVAS (1 to 4).
 *  Unset means the contract's 2; any other value stops the server at start. */
export function leerMaxActivos(env: NodeJS.ProcessEnv = process.env): number {
  const crudo = env.RESET_MISIONES_ACTIVAS;
  if (crudo === undefined) return 2;
  const texto = crudo.trim();
  const n = /^\d+$/.test(texto) ? Number(texto) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 4) {
    throw new Error(`RESET_MISIONES_ACTIVAS must be a whole number from 1 to 4 (got ${JSON.stringify(crudo)})`);
  }
  return n;
}

export function crearManejadorTrabajos(o: OpcionesTrabajos): (req: IncomingMessage, res: ServerResponse) => boolean {
  const ahora = o.ahora ?? (() => Date.now());
  const maxActivos = o.maxActivos ?? 2;
  const maxPorHora = o.maxPorHora ?? 5;
  const tiempoMax = o.tiempoMaxMs ?? 30 * 60 * 1000;
  const latidoMs = o.latidoMs ?? 15_000;
  const sondeoMs = o.sondeoMs ?? 1_000;
  const idEjemplo = process.env.RESET_MISION_EJEMPLO?.trim() ?? '';
  const pedidosPorIp = new Map<string, number[]>();
  const subidasPorIp = new Map<string, number[]>();
  const maxBytesSubidas = o.maxBytesSubidas ?? 200 * 1024 * 1024;
  const maxArchivosSubidas = o.maxArchivosSubidas ?? 1000;
  let subidasEnCurso = 0;

  /** Deletes uploads older than 24 h and returns the bytes still kept. A
   *  request copies its images into the mission, so a deleted upload never
   *  breaks a mission that already started. */
  const limpiarSubidas = (raiz: string, t: number): { bytes: number; archivos: number } => {
    let bytes = 0;
    let archivos = 0;
    for (const f of existsSync(raiz) ? readdirSync(raiz) : []) {
      if (!RE_SUBIDA.test(f)) continue;
      const ruta = join(raiz, f);
      const st = statSync(ruta);
      if (t - st.mtimeMs > VIDA_SUBIDA_MS) rmSync(ruta, { force: true });
      else { bytes += st.size; archivos++; }
    }
    return { bytes, archivos };
  };

  const subir = async (req: IncomingMessage, res: ServerResponse, raiz: string): Promise<void> => {
    const t = ahora();
    if (subidasEnCurso >= MAX_SUBIDAS_EN_CURSO) {
      req.resume();
      throw new ErrorHttp(429, 'SUBIDAS_OCUPADAS', 'Hay muchos archivos subiendo ahora; prueba en unos segundos');
    }
    // The hour's slot is taken before the first await and given back on failure:
    // checking first and recording after the body arrives let parallel uploads
    // all pass the limit. The same array is updated in place for that reason.
    const ip = ipDe(req);
    const registro = subidasPorIp.get(ip) ?? [];
    const vigentes = registro.filter((x) => t - x < HORA_MS);
    registro.splice(0, registro.length, ...vigentes);
    subidasPorIp.set(ip, registro);
    if (registro.length >= MAX_SUBIDAS_POR_HORA) {
      req.resume();
      throw new ErrorHttp(429, 'LIMITE_DE_SUBIDAS', `Máximo ${MAX_SUBIDAS_POR_HORA} archivos por hora; prueba más tarde`);
    }
    registro.push(t);
    subidasEnCurso++;
    try {
      await guardarSubida(req, res, raiz, t);
    } catch (e) {
      const i = registro.indexOf(t);
      if (i !== -1) registro.splice(i, 1);
      throw e;
    } finally {
      subidasEnCurso--;
    }
  };

  const guardarSubida = async (req: IncomingMessage, res: ServerResponse, raiz: string, t: number): Promise<void> => {
    const cuerpo = await leerBytes(req, MAX_CUERPO_SUBIDA, 'ARCHIVO_DEMASIADO_GRANDE', 'El archivo supera 5 MB');
    const archivo = archivoDeFormulario(String(req.headers['content-type'] ?? ''), cuerpo, 'archivo');
    if (!archivo) throw new ErrorHttp(400, 'ARCHIVO_INVALIDO', 'Envía el archivo como formulario, en el campo "archivo"', 'archivo');
    const ext = extensionDeArchivo(archivo.datos);
    if (!ext) throw new ErrorHttp(415, 'TIPO_NO_PERMITIDO', 'Solo se aceptan imágenes jpg, png, webp o documentos md y pdf', 'archivo');
    const max = ext === '.pdf' ? MAX_SUBIDA_PDF : ext === '.md' ? MAX_SUBIDA_MD : MAX_SUBIDA;
    if (archivo.datos.length > max) {
      throw new ErrorHttp(413, 'ARCHIVO_DEMASIADO_GRANDE', ext === '.pdf' ? 'El pdf supera 5 MB' : ext === '.md' ? 'El markdown supera 256 KB' : 'La imagen supera 3 MB');
    }
    mkdirSync(raiz, { recursive: true });
    const guardadas = limpiarSubidas(raiz, t);
    if (guardadas.bytes + archivo.datos.length > maxBytesSubidas || guardadas.archivos >= maxArchivosSubidas) {
      throw new ErrorHttp(507, 'SIN_ESPACIO', 'No hay espacio para más archivos ahora; usa las fotos de ejemplo');
    }
    const id = generarId('rec_');
    const ruta = join(raiz, id + ext);
    writeFileSync(ruta, archivo.datos, { flag: 'wx' });
    // Age is measured with the handler's clock, so tests can move it.
    utimesSync(ruta, new Date(t), new Date(t));
    const tipo = ext === '.jpg' || ext === '.png' || ext === '.webp' ? 'imagen' : 'documento';
    enviarJson(res, 201, { id, url: `recursos/${id}${ext}`, nombre: nombreVisible(archivo.nombre), tipo, bytes: archivo.datos.length });
  };

  const dirMision = (id: string): string | null => {
    if (!RE_TRABAJO.test(id)) return null;
    const d = dentroDe(o.raizMisiones, [id]);
    return d && existsSync(join(d, 'pedido.json')) ? d : null;
  };

  const misionEjemplo = () => {
    const dir = dirMision(idEjemplo);
    // Solo se publica una misión que ya cerró como lista. Su resultado persistente no tiene caducidad.
    if (!dir || leerJson(join(dir, 'resultado.json'))?.estado !== 'listo') return null;
    return { id: idEjemplo, url: `/resultados/${idEjemplo}/` };
  };

  /** Derives the job state from its folder (§2). Writes the timeout result once. */
  const vista = (id: string, dir: string) => {
    const eventos = leerEventos(dir);
    const recibido = eventos.find((e) => e.agente === 'sistema' && e.mensaje === 'Pedido recibido');
    const tsDe = (e: Evento | undefined) => (e && typeof e.ts === 'string' && !Number.isNaN(Date.parse(e.ts)) ? Date.parse(e.ts) : NaN);
    let creado = tsDe(recibido);
    if (!Number.isFinite(creado)) creado = statSync(join(dir, 'pedido.json')).mtimeMs;
    let actualizado = creado;
    for (const e of eventos) { const t = tsDe(e); if (t > actualizado) actualizado = t; }

    const rutaResultado = join(dir, 'resultado.json');
    let resultado = existsSync(rutaResultado) ? leerJson(rutaResultado) : null;
    if (!resultado && !existsSync(rutaResultado) && ahora() - creado > tiempoMax) {
      const agotado = {
        estado: 'error', tipo: 'parcial',
        resumen: `Se agotó el tiempo: pasaron ${Math.round(tiempoMax / 60000)} minutos sin resultado`,
        advertencias: ['TIEMPO_AGOTADO']
      };
      try { writeFileSync(rutaResultado, JSON.stringify(agotado, null, 2) + '\n', { flag: 'wx' }); } catch { /* another reader wrote it */ }
      resultado = leerJson(rutaResultado) ?? agotado;
    }

    let estado: Estado = 'pendiente';
    if (resultado) {
      const r = resultado.estado;
      estado = r === 'listo' || r === 'error' || r === 'cancelado' ? r : 'error';
      if (existsSync(rutaResultado)) actualizado = Math.max(actualizado, statSync(rutaResultado).mtimeMs);
    } else if (eventos.some((e) => e.agente === 'revisor' && e.estado === 'trabajando')) {
      estado = 'revision';
    } else if (eventos.some((e) => e.agente !== 'sistema')) {
      estado = 'trabajando';
    }

    const advertencias = Array.isArray(resultado?.advertencias) ? (resultado!.advertencias as unknown[]).filter((a) => typeof a === 'string') : [];
    const resumen = typeof resultado?.resumen === 'string' ? resultado.resumen : '';
    const entregables = ENTREGABLES
      .filter((x) => dentroDe(dir, x.archivo.split('/')))
      .map((x) => ({ tipo: x.tipo, url: `/resultados/${id}/${x.url ?? x.archivo}`, agente: x.agente }));

    let planVersion: number | null = null;
    try {
      for (const f of readdirSync(join(dir, 'planes'))) {
        const m = RE_PLAN_VERSION.exec(f);
        if (m && (planVersion === null || Number(m[1]) > planVersion)) planVersion = Number(m[1]);
      }
    } catch { /* no versioned plan yet */ }

    const cuerpo: Record<string, unknown> = {
      id,
      estado,
      creado: new Date(creado).toISOString(),
      actualizado: new Date(actualizado).toISOString(),
      resultado: resultado ? { tipo: resultado.tipo ?? null, url: `/resultados/${id}/`, resumen } : null,
      entregables,
      advertencias,
      error: estado === 'error'
        ? { codigo: advertencias.includes('TIEMPO_AGOTADO') ? 'TIEMPO_AGOTADO' : 'ERROR_MISION', mensaje: resumen || 'La misión terminó con error' }
        : null,
      plan_version: planVersion
    };
    if (o.slots) cuerpo.slots = o.slots();
    return { cuerpo, estado, eventos, creado };
  };

  const activos = () => {
    let cantidad = 0;
    let desde: number | null = null;
    let ids: string[];
    try { ids = readdirSync(o.raizMisiones); } catch { return { cantidad, desde }; }
    for (const id of ids) {
      const dir = dirMision(id);
      if (!dir) continue;
      const { estado, creado } = vista(id, dir);
      if (TERMINALES.includes(estado)) continue;
      cantidad++;
      if (desde === null || creado < desde) desde = creado;
    }
    return { cantidad, desde };
  };

  const crear = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const texto = await leerCuerpo(req);
    let pedido: unknown;
    try { pedido = JSON.parse(texto); } catch {
      throw new ErrorHttp(400, 'PEDIDO_INVALIDO', 'El cuerpo no es JSON válido', '');
    }
    const v = o.validarPedido(pedido);
    if (!v.ok) {
      const e = v.errores[0] ?? { campo: '', mensaje: 'pedido inválido' };
      throw new ErrorHttp(400, 'PEDIDO_INVALIDO', e.mensaje, e.campo);
    }
    const p = pedido as { pedido: string; negocio: { nombre: string }; recursos: { id: string }[]; empresa_id?: string };
    if (p.recursos.filter((r) => r.id.startsWith('rec_')).length > MAX_SUBIDAS_POR_PEDIDO) {
      throw new ErrorHttp(400, 'PEDIDO_INVALIDO', `Máximo ${MAX_SUBIDAS_POR_PEDIDO} archivos subidos por pedido`, 'recursos');
    }
    const origenes = p.recursos.map((r, i) => {
      const subida = r.id.startsWith('rec_') && o.raizSubidas !== undefined;
      for (const ext of subida ? EXT_SUBIDA : EXT_RECURSO) {
        const f = dentroDe(subida ? o.raizSubidas! : o.raizRecursosDemo, [r.id + ext]);
        if (f) return { origen: f, nombre: r.id + ext };
      }
      throw new ErrorHttp(400, 'PEDIDO_INVALIDO', 'Recurso no autorizado o inexistente', `recursos[${i}].id`);
    });

    const t = ahora();
    const ip = ipDe(req);
    const recientes = (pedidosPorIp.get(ip) ?? []).filter((x) => t - x < HORA_MS);
    if (recientes.length >= maxPorHora) {
      throw new ErrorHttp(429, 'LIMITE_POR_HORA', `Máximo ${maxPorHora} pedidos por hora; prueba más tarde`);
    }
    if (o.modeloDisponible) {
      // Checked before the active count: from here to mkdir nothing awaits, so
      // two requests cannot both pass the limit.
      const disponible = await o.modeloDisponible().catch(() => false);
      if (!disponible) {
        throw new ErrorHttp(503, 'MODELO_NO_DISPONIBLE', 'El modelo de los agentes no responde; prueba en unos minutos');
      }
    }
    const { cantidad, desde } = activos();
    if (cantidad >= maxActivos) {
      const mensaje = `${maxActivos === 1 ? 'Ya hay una campaña' : `Ya hay ${maxActivos} campañas`} en preparación; prueba en unos minutos`;
      enviarError(res, new ErrorHttp(429, 'DEMASIADOS_TRABAJOS', mensaje), {
        en_curso_desde: desde === null ? null : new Date(desde).toISOString(),
        ejemplo: misionEjemplo()?.url ?? null
      });
      return;
    }

    mkdirSync(o.raizMisiones, { recursive: true });
    let id = '';
    let dir = '';
    for (let intento = 0; intento < 5 && !dir; intento++) {
      id = generarId('trb_');
      try { mkdirSync(join(o.raizMisiones, id)); dir = join(o.raizMisiones, id); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    if (!dir) throw new ErrorHttp(500, 'ERROR_INTERNO', 'No se pudo crear la misión');
    const empresaId = p.empresa_id ?? generarId('emp_');
    try {
      writeFileSync(join(dir, 'pedido.json'), JSON.stringify({ ...p, empresa_id: empresaId }, null, 2) + '\n');
      mkdirSync(join(dir, 'recursos'));
      for (const x of origenes) copyFileSync(x.origen, join(dir, 'recursos', x.nombre));
      const evento = { agente: 'sistema', estado: 'listo', mensaje: 'Pedido recibido', ts: new Date(t).toISOString(), artefacto: null };
      appendFileSync(join(dir, 'eventos.jsonl'), JSON.stringify(evento) + '\n');
      if (o.alCrear) {
        try { o.alCrear(id, req, dir); } catch (e) {
          console.error('[trabajos] alCrear failed:', e instanceof Error ? e.message : String(e));
        }
      }
      const resumen = `${p.negocio.nombre}: ${p.pedido}`.slice(0, 200);
      try {
        await o.enviarCorreoAlCeo(id, dir, resumen);
      } catch {
        throw new ErrorHttp(503, 'HIVE_NO_DISPONIBLE', 'El equipo de agentes no está disponible; prueba en unos minutos');
      }
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      throw e;
    }
    recientes.push(t);
    pedidosPorIp.set(ip, recientes);
    enviarJson(res, 201, { id, empresa_id: empresaId });
  };

  const eventos = (req: IncomingMessage, res: ServerResponse, id: string, dir: string, url: URL): void => {
    const sse = String(req.headers.accept ?? '').includes('text/event-stream') && url.searchParams.get('formato') !== 'json';
    if (!sse) {
      const desde = Number(url.searchParams.get('desde') ?? 0) || 0;
      const v = vista(id, dir);
      const ultimo = v.eventos.length ? v.eventos[v.eventos.length - 1].seq : 0;
      // The web reads slots and plan_version from this answer (app.js), the same as GET /api/trabajos/{id}.
      const cuerpo: Record<string, unknown> = {
        eventos: v.eventos.filter((e) => e.seq > desde),
        ultimo_seq: Math.max(ultimo, desde),
        estado: v.estado,
        plan_version: v.cuerpo.plan_version
      };
      if ('slots' in v.cuerpo) cuerpo.slots = v.cuerpo.slots;
      enviarJson(res, 200, cuerpo);
      return;
    }
    let ultimo = Number(req.headers['last-event-id'] ?? url.searchParams.get('desde') ?? 0) || 0;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...CORS
    });
    let cerrado = false;
    const cerrar = () => {
      if (cerrado) return;
      cerrado = true;
      clearInterval(sondeo);
      clearInterval(latido);
      res.end();
    };
    const empujar = () => {
      if (cerrado) return;
      let v;
      try { v = vista(id, dir); } catch { cerrar(); return; }
      for (const e of v.eventos) {
        if (e.seq <= ultimo) continue;
        res.write(`id: ${e.seq}\nevent: evento\ndata: ${JSON.stringify(e)}\n\n`);
        ultimo = e.seq;
      }
      if (TERMINALES.includes(v.estado)) {
        const fin: Record<string, unknown> = { estado: v.estado, plan_version: v.cuerpo.plan_version };
        if ('slots' in v.cuerpo) fin.slots = v.cuerpo.slots;
        res.write(`event: fin\ndata: ${JSON.stringify(fin)}\n\n`);
        cerrar();
      }
    };
    const sondeo = setInterval(empujar, sondeoMs);
    const latido = setInterval(() => { if (!cerrado) res.write(': latido\n\n'); }, latidoMs);
    req.on('close', cerrar);
    empujar();
  };

  const resultados = (req: IncomingMessage, res: ServerResponse, segs: string[]): void => {
    const [id, ...rel] = segs;
    const dir = id ? dirMision(id) : null;
    if (!dir) throw noEncontrado();
    // /resultados/{id} → /resultados/{id}/ so paquete.html's relative links resolve.
    if (rel.length === 0) {
      res.writeHead(301, { location: `/resultados/${id}/`, ...CORS });
      res.end();
      return;
    }
    if (rel.length === 1 && rel[0] === '') {
      const paquete = dentroDe(o.raizWeb, ['paquete.html']);
      if (!paquete) throw noEncontrado();
      servirArchivo(req, res, paquete, { 'cache-control': 'no-store' });
      return;
    }
    // paquete.html loads estilos.css relative to /resultados/{id}/: the web's own stylesheet.
    if (rel.length === 1 && rel[0] === 'estilos.css') {
      const css = dentroDe(o.raizWeb, ['estilos.css']);
      if (!css) throw noEncontrado();
      servirArchivo(req, res, css);
      return;
    }
    const cabeza = rel[0];
    const esCarpeta = cabeza === 'landing' || cabeza === 'recursos';
    const esArchivoPublico = rel.length === 1 && ARCHIVOS_PUBLICOS.includes(cabeza);
    const esPlanVersionado = rel.length === 2 && cabeza === 'planes' && RE_PLAN_VERSION.test(rel[1]);
    if (!esCarpeta && !esArchivoPublico && !esPlanVersionado) throw noEncontrado();
    if (esCarpeta && rel.length === 1) {
      res.writeHead(301, { location: `/resultados/${id}/${cabeza}/`, ...CORS });
      res.end();
      return;
    }
    const pedidoRel = rel[rel.length - 1] === '' ? [...rel.slice(0, -1), 'index.html'] : rel;
    const archivo = dentroDe(dir, pedidoRel);
    // La ruta real debe quedar en la misma carpeta pública o coincidir con el archivo autorizado.
    if (!archivo || !statSync(archivo).isFile()) throw noEncontrado();
    const dirReal = realpathSync(dir);
    const enCarpeta = relative(join(dirReal, cabeza), archivo);
    if (esCarpeta && (enCarpeta.startsWith('..') || isAbsolute(enCarpeta))) throw noEncontrado();
    if (!esCarpeta && archivo !== join(dirReal, ...rel)) throw noEncontrado();
    servirArchivo(req, res, archivo);
  };

  const app = (req: IncomingMessage, res: ServerResponse, segs: string[]): void => {
    if (segs.length === 0) {
      res.writeHead(301, { location: '/app/' });
      res.end();
      return;
    }
    let rel = segs[segs.length - 1] === '' ? [...segs.slice(0, -1), 'index.html'] : segs;
    let base = o.raizWeb;
    // The web lists demo images as recursos/<id>.svg.
    if (rel[0] === 'recursos' && rel.length > 1) {
      // Uploads (recursos/rec_….jpg) come from raizSubidas, anything else from the demo folder.
      base = rel.length === 2 && RE_SUBIDA.test(rel[1]) && o.raizSubidas ? o.raizSubidas : o.raizRecursosDemo;
      rel = rel.slice(1);
    }
    const archivo = dentroDe(base, rel);
    if (!archivo || !statSync(archivo).isFile()) throw noEncontrado();
    servirArchivo(req, res, archivo, extname(archivo) === '.html' ? { 'cache-control': 'no-store' } : {});
  };

  const atender = async (req: IncomingMessage, res: ServerResponse, ruta: string, url: URL): Promise<void> => {
    const metodo = req.method ?? 'GET';
    const lectura = metodo === 'GET' || metodo === 'HEAD';
    if (ruta === '/api/recursos') {
      if (!o.raizSubidas) { req.resume(); throw noEncontrado(); }
      if (metodo === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
      if (metodo !== 'POST') { req.resume(); throw new ErrorHttp(405, 'METODO_NO_PERMITIDO', 'Usa POST'); }
      await subir(req, res, o.raizSubidas);
      return;
    }
    if (ruta === '/api/trabajos' || ruta.startsWith('/api/trabajos/')) {
      if (metodo === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
      const segs = segmentos(ruta.slice('/api/trabajos'.length).replace(/^\//, ''));
      if (!segs) throw noEncontrado();
      const resto = segs.filter((s) => s !== '');
      if (resto.length === 0) {
        if (metodo !== 'POST') throw new ErrorHttp(405, 'METODO_NO_PERMITIDO', 'Usa POST');
        await crear(req, res);
        return;
      }
      if (!lectura) throw new ErrorHttp(405, 'METODO_NO_PERMITIDO', 'Usa GET');
      const dir = dirMision(resto[0]);
      if (!dir || resto.length > 2 || (resto.length === 2 && resto[1] !== 'eventos')) throw noEncontrado();
      if (resto.length === 1) { enviarJson(res, 200, vista(resto[0], dir).cuerpo); return; }
      eventos(req, res, resto[0], dir, url);
      return;
    }
    if (!lectura) {
      if (metodo === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
      throw new ErrorHttp(405, 'METODO_NO_PERMITIDO', 'Solo lectura');
    }
    if (ruta === '/api/ejemplo') {
      const ejemplo = misionEjemplo();
      if (!ejemplo) throw noEncontrado();
      enviarJson(res, 200, ejemplo);
      return;
    }
    if (ruta.startsWith('/resultados/')) {
      const segs = segmentos(ruta.slice('/resultados/'.length));
      if (!segs) throw noEncontrado();
      resultados(req, res, segs);
      return;
    }
    const segs = segmentos(ruta === '/app' ? '' : ruta.slice('/app/'.length));
    if (!segs) throw noEncontrado();
    app(req, res, ruta === '/app' ? [] : segs);
  };

  const esHostPublico = (req: IncomingMessage): boolean => pideHostPublico(req, o.hostPublico);

  return (req, res) => {
    const crudo = (req.url ?? '/').split('?')[0];
    const nuestra = crudo === '/api/ejemplo' || crudo === '/api/recursos' || crudo === '/api/trabajos' || crudo.startsWith('/api/trabajos/') ||
      crudo.startsWith('/resultados/') || crudo === '/app' || crudo.startsWith('/app/');
    if (!nuestra) {
      if (!esHostPublico(req)) return false;
      if (crudo === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
        res.writeHead(302, { location: '/app/' });
        res.end();
      } else {
        enviarError(res, noEncontrado());
      }
      return true;
    }
    const url = new URL(req.url ?? '/', 'http://x');
    atender(req, res, crudo, url).catch((e: unknown) => {
      if (e instanceof ErrorHttp) { enviarError(res, e); return; }
      console.error('[trabajos]', e instanceof Error ? e.message : String(e));
      enviarError(res, new ErrorHttp(500, 'ERROR_INTERNO', 'Error interno'));
    });
    return true;
  };
}

