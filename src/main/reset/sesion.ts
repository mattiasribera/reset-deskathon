/**
 * Signed session cookie `reset_sesion`: `<usuarioId>.<issuedMs>.<hmac>`, HMAC-SHA256
 * with the server session key (secretos.ts). Valid for 30 days.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE_SESION = 'reset_sesion';
const VIDA_S = 30 * 24 * 60 * 60;

function firma(k: Buffer, datos: string): string {
  return createHmac('sha256', k).update(datos).digest('base64url');
}

/** Signs any short value (also used for the OAuth state cookie). */
export function firmarValor(k: Buffer, datos: string): string {
  return `${datos}.${firma(k, datos)}`;
}

/** The signed payload, or null when the signature does not match. */
export function verificarValor(k: Buffer, valor: string | undefined | null): string | null {
  if (typeof valor !== 'string') return null;
  const i = valor.lastIndexOf('.');
  if (i <= 0) return null;
  const datos = valor.slice(0, i);
  const esperado = Buffer.from(firma(k, datos));
  const recibido = Buffer.from(valor.slice(i + 1));
  return esperado.length === recibido.length && timingSafeEqual(esperado, recibido) ? datos : null;
}

export function leerCookie(cabecera: string | undefined, nombre: string): string | null {
  if (!cabecera) return null;
  for (const parte of cabecera.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nombre) return v.join('=') || null;
  }
  return null;
}

export function firmarSesion(k: Buffer, usuarioId: string, ahoraMs: number): string {
  return firmarValor(k, `${usuarioId}.${ahoraMs}`);
}

export function leerSesion(k: Buffer, cabecera: string | undefined, ahoraMs: number): string | null {
  const datos = verificarValor(k, leerCookie(cabecera, COOKIE_SESION));
  if (!datos) return null;
  const i = datos.lastIndexOf('.');
  const emitida = Number(datos.slice(i + 1));
  if (i <= 0 || !Number.isFinite(emitida) || ahoraMs - emitida > VIDA_S * 1000 || emitida > ahoraMs + 60_000) return null;
  return datos.slice(0, i);
}

export function cookie(nombre: string, valor: string, maxAgeS: number, local: boolean): string {
  return `${nombre}=${valor}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeS}${local ? '' : '; Secure'}`;
}

export function cookieSesion(valor: string, local: boolean): string {
  return cookie(COOKIE_SESION, valor, VIDA_S, local);
}

export function cookieBorrar(local: boolean): string {
  return cookie(COOKIE_SESION, '', 0, local);
}
