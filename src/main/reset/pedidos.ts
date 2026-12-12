/**
 * POST /api/pedidos/:trabajo_id — a cash-on-delivery order from a generated
 * landing (form-urlencoded, works without JavaScript). Validated against the
 * mission's country (reset/contratos/paises.mjs), priced from the approved
 * brief (posted prices are ignored) and appended to the owner's Google Sheet.
 * When the sheet cannot be reached, the customer gets a WhatsApp link that
 * carries the order, so the sale is not lost. Always answers an HTML page.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Almacen } from './almacen';
import { accesoDesdeRefresh, agregarFila, type ClienteOAuth, type Fetch } from './sheets';

interface Campo { campo: string; etiqueta: string; requerido: boolean }
export interface ModuloPaises {
  paisDe: (codigo: string) => { codigo: string; campos: Campo[] } | null;
  validarTelefono: (codigo: string, texto: string) => { ok: true; e164: string } | { ok: false; mensaje: string };
  direccionGenerica: (codigo: string, valores: Record<string, string>) =>
    { direccion: string; zona: string; ciudad: string; region: string; codigo_postal: string };
}

export interface OpcionesPedidos {
  raizMisiones: string;
  almacen: Almacen;
  fetch: Fetch;
  paises: ModuloPaises;
  /** The Google client, or null when login is off. */
  cliente: () => ClienteOAuth | null;
  origenPublico: string;
  ahora?: () => number;
}

const RE_RUTA = /^\/api\/pedidos\/([^/]*)$/;
const RE_TRABAJO = /^trb_[a-z0-9]{10}$/;
const MAX_CUERPO = 16 * 1024;
const MAX_POR_HORA = 20;
const HORA_MS = 60 * 60 * 1000;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function pagina(res: ServerResponse, status: number, titulo: string, cuerpo: string): void {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${esc(titulo)}</title><style>body{font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1.25rem;line-height:1.5}` +
    `a.boton{display:inline-block;padding:.75rem 1.25rem;border-radius:.5rem;background:#128c4a;color:#fff;text-decoration:none;font-weight:600}</style></head>` +
    `<body><h1>${esc(titulo)}</h1>${cuerpo}</body></html>`);
}

function leerCuerpo(req: IncomingMessage): Promise<string | null> {
  return new Promise((ok) => {
    let total = 0;
    const partes: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > MAX_CUERPO) { ok(null); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => ok(Buffer.concat(partes).toString('utf8')));
    req.on('error', () => ok(null));
  });
}

function leerJson(ruta: string): Record<string, unknown> | null {
  try { return JSON.parse(readFileSync(ruta, 'utf8')) as Record<string, unknown>; } catch { return null; }
}

function ipDe(req: IncomingMessage): string {
  const directa = req.socket.remoteAddress ?? '';
  const local = directa === '127.0.0.1' || directa === '::1' || directa === '::ffff:127.0.0.1';
  const cf = req.headers['cf-connecting-ip'];
  return local && typeof cf === 'string' && cf ? cf : directa;
}

export function formatearMonto(n: number, moneda: string): string {
  if (moneda === 'BOB') return `Bs ${n}`;
  try {
    return new Intl.NumberFormat('es', { style: 'currency', currency: moneda, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${n} ${moneda}`;
  }
}

function prefijoDe(nombre: string): string {
  const letras = nombre.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z]/g, '').toUpperCase();
  return letras.slice(0, 3) || 'PED';
}

export function crearManejadorPedidos(o: OpcionesPedidos): (req: IncomingMessage, res: ServerResponse) => boolean {
  const ahora = o.ahora ?? Date.now;
  const recientes = new Map<string, number[]>();

  const atender = async (req: IncomingMessage, res: ServerResponse, id: string): Promise<void> => {
    const dir = RE_TRABAJO.test(id) ? join(o.raizMisiones, id) : '';
    const pedido = dir ? leerJson(join(dir, 'pedido.json')) : null;
    const brief = dir ? leerJson(join(dir, 'brief.json')) : null;
    if (!dir || !existsSync(dir) || !pedido) {
      req.resume();
      pagina(res, 404, 'Página no encontrada', '<p>Este formulario de pedido no existe.</p>');
      return;
    }
    const negocio = (pedido.negocio ?? {}) as { nombre?: unknown; pais?: unknown; whatsapp?: unknown };
    const pais = o.paises.paisDe(typeof negocio.pais === 'string' ? negocio.pais : '');
    const precio = typeof brief?.precio_aprobado === 'number' ? brief.precio_aprobado : NaN;
    const moneda = typeof brief?.moneda === 'string' ? brief.moneda : '';
    const producto = typeof brief?.producto === 'string' ? brief.producto : '';
    if (!pais || !Number.isFinite(precio) || !moneda) {
      req.resume();
      pagina(res, 409, 'Pedidos no disponibles', '<p>Este producto todavía no recibe pedidos en línea.</p>');
      return;
    }
    const texto = await leerCuerpo(req);
    if (texto === null) { pagina(res, 413, 'Pedido demasiado grande', '<p>Revisa los datos e inténtalo de nuevo.</p>'); return; }
    const f = Object.fromEntries(new URLSearchParams(texto)) as Record<string, string>;
    const nombreNegocio = typeof negocio.nombre === 'string' ? negocio.nombre : '';
    const waNegocio = typeof negocio.whatsapp === 'string' ? negocio.whatsapp.replace(/\D/g, '') : '';

    if ((f.sitio_web ?? '').trim()) {
      pagina(res, 200, 'Pedido recibido', '<p>Gracias. Te contactaremos para confirmar la entrega.</p>');
      return;
    }

    const volver = '<p><a href="javascript:history.back()">Volver al formulario</a></p>';
    const error = (mensaje: string): void => pagina(res, 400, 'Revisa tu pedido', `<p>${esc(mensaje)}</p>${volver}`);
    const nombre = (f.nombre ?? '').trim().slice(0, 120);
    if (!nombre) { error('Escribe tu nombre.'); return; }
    const tel = o.paises.validarTelefono(pais.codigo, f.whatsapp ?? '');
    if (!tel.ok) { error(tel.mensaje); return; }
    const cantidad = Number(f.cantidad);
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 5) { error('La cantidad debe estar entre 1 y 5.'); return; }
    for (const c of pais.campos) {
      if (c.requerido && !(f[c.campo] ?? '').trim()) { error(`Completa: ${c.etiqueta}.`); return; }
    }
    const correo = (f.correo ?? '').trim().slice(0, 160);
    if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) { error('El correo no es válido.'); return; }
    const nota = (f.nota ?? '').trim().slice(0, 500);

    const t = ahora();
    const clave = `${ipDe(req)} ${id}`;
    const lista = (recientes.get(clave) ?? []).filter((x) => t - x < HORA_MS);
    if (lista.length >= MAX_POR_HORA) {
      pagina(res, 429, 'Demasiados pedidos', '<p>Recibimos muchos pedidos seguidos desde aquí. Inténtalo más tarde.</p>');
      return;
    }
    lista.push(t);
    recientes.set(clave, lista);

    const total = Math.round(precio * cantidad * 100) / 100;
    const dirGen = o.paises.direccionGenerica(pais.codigo, f);
    const resumen = `${cantidad} × ${producto}, total ${formatearMonto(total, moneda)}`;
    const direccionTexto = [dirGen.direccion, dirGen.zona, dirGen.ciudad, dirGen.region, dirGen.codigo_postal].filter(Boolean).join(', ');
    const enlaceWa = (mensaje: string): string =>
      waNegocio ? `<p><a class="boton" href="https://wa.me/${waNegocio}?text=${encodeURIComponent(mensaje)}">Confirmar por WhatsApp</a></p>` : '';

    const respaldo = (): void => {
      const mensaje = `Hola, quiero hacer un pedido: ${resumen}. Nombre: ${nombre}. Dirección: ${direccionTexto}.`;
      pagina(res, 200, 'No pudimos registrar el pedido en línea',
        waNegocio
          ? `<p>Envíanos tu pedido por WhatsApp y lo confirmamos enseguida.</p>${enlaceWa(mensaje)}`
          : '<p>Vuelve a intentarlo en unos minutos.</p>' + volver);
    };

    const vinculo = o.almacen.trabajo(id);
    const cliente = o.cliente();
    const refresh = vinculo ? o.almacen.refreshDe(vinculo.usuarioId) : null;
    if (!vinculo?.spreadsheetId || !cliente || !refresh) { respaldo(); return; }
    const acceso = await accesoDesdeRefresh(o.fetch, cliente, refresh);
    if (!acceso.ok) {
      if (acceso.revocado) o.almacen.borrarConexion(vinculo.usuarioId);
      console.warn(`[pedidos] ${id}: Google access ${acceso.revocado ? 'revoked' : 'unavailable'}; WhatsApp fallback shown`);
      respaldo();
      return;
    }
    const numero = `${prefijoDe(nombreNegocio)}-${String(o.almacen.siguientePedido(id)).padStart(4, '0')}`;
    try {
      await agregarFila(o.fetch, acceso.token, vinculo.spreadsheetId, [
        new Date(t).toISOString(), numero, producto, cantidad, precio, total, moneda, nombre, tel.e164, correo,
        dirGen.direccion, dirGen.zona, dirGen.ciudad, dirGen.region, dirGen.codigo_postal, pais.codigo, nota,
        `${o.origenPublico.replace(/\/+$/, '')}/resultados/${id}/landing/`, 'PENDIENTE'
      ]);
    } catch (e) {
      console.warn(`[pedidos] ${id}: ${e instanceof Error ? e.message : String(e)}; WhatsApp fallback shown`);
      respaldo();
      return;
    }
    pagina(res, 200, `Pedido recibido #${numero}`,
      `<p>${esc(resumen)}. Pagas al recibir.</p><p>Te contactaremos al ${esc(tel.e164)} para coordinar la entrega.</p>` +
      enlaceWa(`Hola, hice el pedido ${numero}: ${resumen}. Nombre: ${nombre}.`));
  };

  return (req, res) => {
    const m = RE_RUTA.exec((req.url ?? '/').split('?')[0]);
    if (!m) return false;
    if (req.method !== 'POST') {
      req.resume();
      pagina(res, 405, 'Método no permitido', '<p>Usa el formulario de la página del producto.</p>');
      return true;
    }
    // The id is matched raw against trb_[a-z0-9]{10}: ids never need decoding,
    // and a malformed escape must not throw inside the server listener.
    atender(req, res, m[1]).catch((e: unknown) => {
      console.error('[pedidos]', e instanceof Error ? e.message : String(e));
      if (!res.headersSent) pagina(res, 500, 'Error interno', '<p>Inténtalo de nuevo en unos minutos.</p>');
    });
    return true;
  };
}
