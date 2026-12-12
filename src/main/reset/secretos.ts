/**
 * Server-only secrets: the OAuth client files, keys generated on first use and
 * the encrypted user tokens. They live in one folder (default
 * ~/.reset-deska/secretos, overridable with RESET_SECRETOS) that sandboxSpawn
 * covers with an empty tmpfs, because the agents run as the same OS user and
 * file modes alone would not keep them out.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type Proveedor = 'google' | 'github';

export function dirSecretos(env: NodeJS.ProcessEnv = process.env): string {
  const propio = env.RESET_SECRETOS?.trim();
  if (propio) return propio;
  return join(env.HOME?.trim() || homedir(), '.reset-deska', 'secretos');
}

export function asegurarDirSecretos(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/** The client of a provider, or null when the file is missing, broken or still has placeholder values. */
export function leerClienteOAuth(dir: string, proveedor: Proveedor): { clientId: string; clientSecret: string } | null {
  try {
    const crudo = JSON.parse(readFileSync(join(dir, `${proveedor}-oauth.json`), 'utf8')) as Record<string, unknown>;
    const datos = (proveedor === 'google' ? crudo.web : crudo) as Record<string, unknown> | undefined;
    const clientId = datos?.client_id;
    const clientSecret = datos?.client_secret;
    if (typeof clientId !== 'string' || typeof clientSecret !== 'string' || !clientId || !clientSecret) return null;
    if (clientId.startsWith('PEGA_AQUI') || clientSecret.startsWith('PEGA_AQUI')) return null;
    return { clientId, clientSecret };
  } catch {
    return null;
  }
}

/** 32 random bytes, created the first time and kept in `clave-<nombre>` (mode 600). */
export function clave(dir: string, nombre: 'sesion' | 'tokens'): Buffer {
  const archivo = join(dir, `clave-${nombre}`);
  try {
    const guardada = Buffer.from(readFileSync(archivo, 'utf8').trim(), 'base64');
    if (guardada.length === 32) return guardada;
  } catch { /* first use */ }
  asegurarDirSecretos(dir);
  const nueva = randomBytes(32);
  writeFileSync(archivo, nueva.toString('base64') + '\n', { mode: 0o600, flag: 'w' });
  chmodSync(archivo, 0o600);
  return nueva;
}

/** AES-256-GCM, as base64url `iv.tag.data`. */
export function cifrar(k: Buffer, texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), datos].map((b) => b.toString('base64url')).join('.');
}

/** The plain text, or null when the envelope was tampered with or belongs to another key. */
export function descifrar(k: Buffer, sobre: string): string | null {
  const partes = typeof sobre === 'string' ? sobre.split('.') : [];
  if (partes.length !== 3) return null;
  try {
    const [iv, tag, datos] = partes.map((p) => Buffer.from(p, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', k, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(datos), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
