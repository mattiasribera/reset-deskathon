// Read-only mission data for the admin console's "live mission" view.
// The console runs behind the admin token; these helpers only read the
// mission folders and the organization file, never write.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { leerEventos, type Evento } from './trabajos';

const RE_MISION = /^trb_[a-z0-9]{10}$/;
const MAX_LISTA = 30;

export interface MisionResumen {
  id: string;
  negocio: string | null;
  producto: string | null;
  estado: string;
  inicio: string | null;
  ultimo: string | null;
  eventos: number;
}

export interface EventosMision {
  id: string;
  negocio: string | null;
  producto: string | null;
  estado: string;
  resumen: string | null;
  eventos: Evento[];
}

export interface IdentidadVisible {
  id: string;
  nombre: string;
  rol: string;
  depto: string;
  director: boolean;
}

function leerObjeto(ruta: string): Record<string, unknown> | null {
  try {
    const o = JSON.parse(readFileSync(ruta, 'utf8')) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function texto(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

function cabecera(dir: string): { negocio: string | null; producto: string | null; estado: string; resumen: string | null } {
  const pedido = leerObjeto(join(dir, 'pedido.json'));
  const negocio = (pedido?.negocio ?? null) as Record<string, unknown> | null;
  const resultado = leerObjeto(join(dir, 'resultado.json'));
  return {
    negocio: texto(negocio?.nombre),
    producto: texto(negocio?.producto),
    estado: texto(resultado?.estado) ?? 'en_curso',
    resumen: texto(resultado?.resumen)
  };
}

/** The most recent missions (newest first by their last event). */
export function listarMisiones(root: string): MisionResumen[] {
  let nombres: string[];
  try {
    nombres = readdirSync(root).filter((n) => RE_MISION.test(n));
  } catch {
    return [];
  }
  const out = nombres.map((id): MisionResumen => {
    const dir = join(root, id);
    const ev = leerEventos(dir);
    const { negocio, producto, estado } = cabecera(dir);
    return {
      id,
      negocio,
      producto,
      estado,
      inicio: texto(ev[0]?.ts),
      ultimo: texto(ev[ev.length - 1]?.ts),
      eventos: ev.length
    };
  });
  out.sort((a, b) => (b.ultimo ?? '').localeCompare(a.ultimo ?? '') || b.id.localeCompare(a.id));
  return out.slice(0, MAX_LISTA);
}

/** Events of one mission after `desde` (a seq), plus its current state. */
export function eventosDeMision(root: string, id: string, desde: number): EventosMision {
  if (typeof id !== 'string' || !RE_MISION.test(id)) throw new Error('invalid mission id');
  const dir = join(root, id);
  if (!existsSync(dir)) throw new Error(`mission ${id} not found`);
  const corte = Number.isFinite(desde) && desde > 0 ? desde : 0;
  return { id, ...cabecera(dir), eventos: leerEventos(dir).filter((e) => e.seq > corte) };
}

/** The organization's identities with only the fields the console displays. */
export function organizacionVisible(repoRoot: string): IdentidadVisible[] {
  const org = leerObjeto(join(repoRoot, 'reset', 'agentes', 'organizacion.json'));
  const lista = Array.isArray(org?.identidades) ? (org!.identidades as Record<string, unknown>[]) : [];
  return lista
    .filter((i) => typeof i?.id === 'string')
    .map((i) => ({
      id: i.id as string,
      nombre: texto(i.nombre) ?? (i.id as string),
      rol: texto(i.rol) ?? 'especialista',
      depto: texto(i.depto) ?? 'direccion',
      director: i.director === true
    }));
}

export interface CorreoVisible {
  id: string;
  from: string;
  to: string;
  act: string;
  subject: string;
  created_at: string;
}

// Only delivered copies: the hive gives them their id and created_at (#42).
// outbox/.sent keeps the sender's original, with whatever time the agent wrote.
const CARPETAS_CORREO = [['inbox'], ['inbox', '.done']];

/** Hive mail that names one mission, from every agent's delivered mail (read
 *  and unread), deduplicated, oldest first. Only the header and a redacted subject
 *  leave the server; bodies never do. */
export function correoDeMision(agentsDir: string, id: string, redact: (s: unknown) => string, max = 500): CorreoVisible[] {
  if (typeof id !== 'string' || !RE_MISION.test(id)) throw new Error('invalid mission id');
  let agentes: string[];
  try {
    agentes = readdirSync(agentsDir).filter((n) => !n.startsWith('.'));
  } catch {
    return [];
  }
  const vistos = new Map<string, CorreoVisible>();
  for (const a of agentes) {
    for (const partes of CARPETAS_CORREO) {
      const dir = join(agentsDir, a, ...partes);
      let archivos: string[];
      try { archivos = readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { continue; }
      for (const f of archivos) {
        let texto: string;
        try { texto = readFileSync(join(dir, f), 'utf8'); } catch { continue; }
        if (!texto.includes(id)) continue;
        let m: Record<string, unknown>;
        try { m = JSON.parse(texto) as Record<string, unknown>; } catch { continue; }
        const mid = typeof m.id === 'string' ? m.id : null;
        if (!mid || vistos.has(mid) || typeof m.from !== 'string' || typeof m.to !== 'string') continue;
        if (typeof m.body !== 'string' || !m.body.includes(id)) continue;
        vistos.set(mid, {
          id: mid,
          from: m.from,
          to: m.to,
          act: typeof m.act === 'string' ? m.act : 'inform',
          subject: redact(m.subject).slice(0, 200),
          created_at: typeof m.created_at === 'string' ? m.created_at : ''
        });
      }
    }
  }
  return [...vistos.values()]
    .sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id))
    .slice(-max);
}
