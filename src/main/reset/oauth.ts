/**
 * Google and GitHub OAuth over an injected fetch: authorization URL, code
 * exchange and the user's profile. Tokens are returned to the caller and never
 * logged.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Fetch, ClienteOAuth } from './sheets';
import type { Proveedor } from './secretos';

export type Proposito = 'login' | 'sheets';

const SCOPE_LOGIN = 'openid email profile';
const SCOPE_SHEETS = `${SCOPE_LOGIN} https://www.googleapis.com/auth/drive.file`;

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function urlAutorizacion(proveedor: Proveedor, o: {
  clientId: string; redirectUri: string; state: string; challenge: string; proposito: Proposito;
}): string {
  if (proveedor === 'github') {
    const q = new URLSearchParams({ client_id: o.clientId, redirect_uri: o.redirectUri, scope: 'read:user user:email', state: o.state });
    return `https://github.com/login/oauth/authorize?${q}`;
  }
  const q = new URLSearchParams({
    client_id: o.clientId, redirect_uri: o.redirectUri, response_type: 'code',
    scope: o.proposito === 'sheets' ? SCOPE_SHEETS : SCOPE_LOGIN,
    state: o.state, code_challenge: o.challenge, code_challenge_method: 'S256'
  });
  if (o.proposito === 'sheets') {
    q.set('access_type', 'offline');
    q.set('prompt', 'consent');
    q.set('include_granted_scopes', 'true');
  }
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export interface Tokens { accessToken: string; refreshToken: string | null }

export async function intercambiarCodigo(fetch: Fetch, proveedor: Proveedor, cliente: ClienteOAuth,
  code: string, redirectUri: string, verifier: string): Promise<Tokens> {
  const comun = { client_id: cliente.clientId, client_secret: cliente.clientSecret, code, redirect_uri: redirectUri };
  const [url, cuerpo] = proveedor === 'github'
    ? ['https://github.com/login/oauth/access_token', comun]
    : ['https://oauth2.googleapis.com/token', { ...comun, grant_type: 'authorization_code', code_verifier: verifier }];
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(cuerpo).toString()
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: unknown; refresh_token?: unknown };
  if (!r.ok || typeof j.access_token !== 'string') throw new Error(`${proveedor} refused the code (HTTP ${r.status})`);
  return { accessToken: j.access_token, refreshToken: typeof j.refresh_token === 'string' ? j.refresh_token : null };
}

export interface Perfil { sub: string; email: string; nombre: string }

export async function perfil(fetch: Fetch, proveedor: Proveedor, accessToken: string): Promise<Perfil> {
  const headers = { Authorization: `Bearer ${accessToken}`, accept: 'application/json', 'user-agent': 'reset' };
  if (proveedor === 'google') {
    const r = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers });
    const j = (await r.json().catch(() => ({}))) as { sub?: unknown; email?: unknown; name?: unknown };
    if (!r.ok || typeof j.sub !== 'string') throw new Error(`google profile failed (HTTP ${r.status})`);
    return { sub: j.sub, email: typeof j.email === 'string' ? j.email : '', nombre: typeof j.name === 'string' ? j.name : '' };
  }
  const r = await fetch('https://api.github.com/user', { headers });
  const u = (await r.json().catch(() => ({}))) as { id?: unknown; login?: unknown; name?: unknown; email?: unknown };
  if (!r.ok || (typeof u.id !== 'number' && typeof u.id !== 'string')) throw new Error(`github profile failed (HTTP ${r.status})`);
  let email = typeof u.email === 'string' ? u.email : '';
  const re = await fetch('https://api.github.com/user/emails', { headers });
  if (re.ok) {
    const lista = (await re.json().catch(() => [])) as { email?: unknown; primary?: unknown; verified?: unknown }[];
    const principal = Array.isArray(lista) ? lista.find((e) => e.primary === true && e.verified === true) : undefined;
    if (principal && typeof principal.email === 'string') email = principal.email;
  }
  const nombre = typeof u.name === 'string' && u.name ? u.name : typeof u.login === 'string' ? u.login : '';
  return { sub: String(u.id), email, nombre };
}
