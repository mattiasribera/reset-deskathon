// Pure model of the "live mission" view: turns the organization, the mission's
// events and the slot state into what the view draws. No React, no I/O, so the
// node tests exercise it directly with real mission events.

export interface Identidad {
  id: string;
  nombre: string;
  rol: string; // god | jefe | especialista
  depto: string; // direccion | mercado | finanzas | creatividad | tecnologia
  director: boolean;
}

export interface Artefacto { tipo: string; ruta: string }

export interface EventoMision {
  seq: number;
  agente?: string;
  identidad?: string;
  rol?: string;
  slot?: number;
  estado?: string;
  mensaje?: string;
  ts?: string;
  artefacto?: Artefacto | null;
}

export interface EstadoSlots {
  used: number;
  max: number;
  occupants: { slot: number; identity: string; role: string; since: string }[];
  queued?: { identity: string; role: string; since: string }[];
}

export type EstadoNodo = 'trabajando' | 'en_cola' | 'termino' | 'sin_participar';

export interface Nodo extends Identidad {
  estado: EstadoNodo;
  slot: number | null;
  ultimoMensaje: string | null;
  ultimoTs: string | null;
  ultimoSeq: number;
  artefactos: Artefacto[];
  aprendizajes: number;
  errores: number;
}

export type TipoHito = 'pedido' | 'plan' | 'ola' | 'precio' | 'revision_rechazada' | 'revision_aprobada' | 'devolucion' | 'error' | 'cierre';

export interface Hito {
  seq: number;
  ts: string | null;
  tipo: TipoHito;
  texto: string;
  identidad: string | null;
  artefacto: Artefacto | null;
}

export interface Resumen {
  participantes: number;
  total: number;
  lugaresUsados: number;
  lugaresMax: number;
  cola: number;
  planVersion: number;
  devoluciones: number;
  artefactos: number;
  aprendizajes: number;
  inicio: string | null;
  ultimo: string | null;
}

export interface Modelo {
  nodos: Nodo[];
  hitos: Hito[];
  resumen: Resumen;
  /** Departments that verification sent work back to, in order. */
  devueltoA: string[];
  cola: string[];
}

/** Department of an event's `agente` field. */
export function deptoDeAgente(agente: string | undefined): string | null {
  switch (agente) {
    case 'ceo': return 'direccion';
    case 'mercado': return 'mercado';
    case 'finanzas': return 'finanzas';
    case 'creativo':
    case 'creatividad': return 'creatividad';
    case 'tecnologia': return 'tecnologia';
    default: return null;
  }
}

const DEPTO_POR_NOMBRE: Record<string, string> = {
  mercado: 'mercado', finanzas: 'finanzas', creatividad: 'creatividad', creativo: 'creatividad', tecnologia: 'tecnologia', 'tecnología': 'tecnologia'
};

export function clasificarHito(e: EventoMision): { tipo: TipoHito; texto: string } | null {
  const m = (e.mensaje ?? '').trim();
  if (!m) return null;
  if (/^Plan v\d+/i.test(m)) return { tipo: 'plan', texto: m };
  if (/^Entend[ií] el pedido/i.test(m)) return { tipo: 'pedido', texto: m };
  if (/^Misi[oó]n completa/i.test(m)) return { tipo: 'cierre', texto: m };
  if (/^Precio aprobado/i.test(m)) return { tipo: 'precio', texto: m };
  if (/verificar.*rechaz|devoluci[oó]n \d+ a /i.test(m)) return { tipo: 'devolucion', texto: m };
  if (/revisi[oó]n determinista/i.test(m)) {
    return e.estado === 'error' || /pendiente|fall/i.test(m) ? { tipo: 'revision_rechazada', texto: m } : { tipo: 'revision_aprobada', texto: m };
  }
  if (/despachad|segunda ola|2[ªa] ola/i.test(m)) return { tipo: 'ola', texto: m };
  if (e.estado === 'error') return { tipo: 'error', texto: m };
  return null;
}

function esEventoDeSlot(m: string): 'toma' | 'libera' | null {
  if (/^Tom[oó] el slot/i.test(m)) return 'toma';
  if (/^Liber[oó] el slot/i.test(m)) return 'libera';
  return null;
}

function jefeDe(org: Identidad[], depto: string): string | null {
  if (depto === 'direccion') return org.find((i) => i.rol === 'god')?.id ?? null;
  const jefes = org.filter((i) => i.depto === depto && i.rol === 'jefe');
  return (jefes.find((i) => i.director) ?? jefes[0])?.id ?? null;
}

export function construirModelo(
  org: Identidad[],
  eventos: EventoMision[],
  slots: EstadoSlots | null,
  misionActiva: boolean,
  /** Replaying a past mission: slot holders come from the slot events seen so far. */
  reproduccion = false
): Modelo {
  const nodos = new Map<string, Nodo>();
  for (const i of org) {
    nodos.set(i.id, {
      ...i, estado: 'sin_participar', slot: null, ultimoMensaje: null, ultimoTs: null,
      ultimoSeq: 0, artefactos: [], aprendizajes: 0, errores: 0
    });
  }
  const participo = new Set<string>();
  // Who of each department holds a slot right now, newest last: an event
  // without `identidad` is attributed to the newest of them.
  const activosPorDepto = new Map<string, string[]>();
  const enSlot = new Map<string, number>();
  const hitos: Hito[] = [];
  const devueltoA: string[] = [];
  let planVersion = 0;
  let aprendizajes = 0;
  const rutas = new Set<string>();

  const sorted = [...eventos].sort((a, b) => a.seq - b.seq);
  for (const e of sorted) {
    const m = (e.mensaje ?? '').trim();
    const depto = deptoDeAgente(e.agente);
    const deSlot = esEventoDeSlot(m);
    if (deSlot && e.identidad && nodos.has(e.identidad)) {
      const d = nodos.get(e.identidad)!.depto;
      const lista = (activosPorDepto.get(d) ?? []).filter((x) => x !== e.identidad);
      if (deSlot === 'toma') lista.push(e.identidad);
      activosPorDepto.set(d, lista);
      if (deSlot === 'toma') enSlot.set(e.identidad, typeof e.slot === 'number' ? e.slot : Number(/\d+/.exec(m)?.[0] ?? 0));
      else enSlot.delete(e.identidad);
      participo.add(e.identidad);
      continue;
    }
    let quien = e.identidad && nodos.has(e.identidad) ? e.identidad : null;
    if (!quien && depto) {
      const activos = activosPorDepto.get(depto) ?? [];
      quien = activos[activos.length - 1] ?? jefeDe(org, depto);
    }
    if (quien) {
      const n = nodos.get(quien)!;
      participo.add(quien);
      n.ultimoMensaje = m || n.ultimoMensaje;
      n.ultimoTs = e.ts ?? n.ultimoTs;
      n.ultimoSeq = e.seq;
      if (e.estado === 'error') n.errores++;
      if (/^Guard[oó] en el conocimiento/i.test(m)) { n.aprendizajes++; aprendizajes++; }
      if (e.artefacto && typeof e.artefacto.ruta === 'string' && !n.artefactos.some((a) => a.ruta === e.artefacto!.ruta)) {
        n.artefactos.push({ tipo: e.artefacto.tipo, ruta: e.artefacto.ruta });
      }
    }
    if (e.artefacto && typeof e.artefacto.ruta === 'string') rutas.add(e.artefacto.ruta);
    const v = /^Plan v(\d+)/i.exec(m);
    if (v) planVersion = Math.max(planVersion, Number(v[1]));
    const h = clasificarHito(e);
    if (h) {
      hitos.push({ seq: e.seq, ts: e.ts ?? null, tipo: h.tipo, texto: h.texto, identidad: quien, artefacto: e.artefacto ?? null });
      if (h.tipo === 'devolucion') {
        const a = /devoluci[oó]n \d+ a ([\p{L}]+)/iu.exec(m);
        const d = a ? DEPTO_POR_NOMBRE[a[1].toLowerCase()] : undefined;
        if (d) devueltoA.push(d);
      }
    }
  }

  const ocupantes = new Map((slots?.occupants ?? []).map((o) => [o.identity, o.slot]));
  const cola = (slots?.queued ?? []).map((q) => q.identity).filter((id) => nodos.has(id));
  for (const n of nodos.values()) {
    if (misionActiva && ocupantes.has(n.id)) {
      n.estado = 'trabajando';
      n.slot = ocupantes.get(n.id)!;
      participo.add(n.id);
    } else if (reproduccion && enSlot.has(n.id)) {
      n.estado = 'trabajando';
      n.slot = enSlot.get(n.id)!;
    } else if (misionActiva && cola.includes(n.id)) {
      n.estado = 'en_cola';
    } else if (participo.has(n.id)) {
      n.estado = 'termino';
    }
  }

  const conTs = sorted.filter((e) => typeof e.ts === 'string');
  return {
    nodos: [...nodos.values()],
    hitos,
    devueltoA,
    cola,
    resumen: {
      participantes: participo.size,
      total: org.length,
      lugaresUsados: misionActiva ? slots?.used ?? 0 : reproduccion ? enSlot.size : 0,
      lugaresMax: slots?.max ?? 8,
      cola: misionActiva ? cola.length : 0,
      planVersion,
      devoluciones: devueltoA.length,
      artefactos: rutas.size,
      aprendizajes,
      inicio: conTs[0]?.ts ?? null,
      ultimo: conTs[conTs.length - 1]?.ts ?? null
    }
  };
}

/** "12 min 30 s" style duration between two ISO timestamps. */
export function duracion(desde: string | null, hasta: string | null): string {
  if (!desde || !hasta) return '';
  const ms = Date.parse(hasta) - Date.parse(desde);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  const min = Math.floor(s / 60);
  return min ? `${min} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`;
}

export interface Correo {
  id: string;
  from: string;
  to: string;
  act: string;
  subject: string;
  created_at: string;
}

export interface Arista { from: string; to: string; correos: number; ultimo: string }

/** Hive mail of one mission: deduplicated (a mail sits in an outbox, an inbox
 *  and their archives), inside the mission's time window, oldest first. */
export function correosDeMision(mensajes: Correo[], inicio: string | null, fin: string | null, margenMs = 60_000): Correo[] {
  if (!inicio) return [];
  const desde = Date.parse(inicio) - margenMs;
  const hasta = fin ? Date.parse(fin) + margenMs : Number.POSITIVE_INFINITY;
  const vistos = new Map<string, Correo>();
  for (const m of mensajes) {
    const t = Date.parse(m.created_at);
    if (!m.id || !Number.isFinite(t) || t < desde || t > hasta || m.from === m.to) continue;
    if (!vistos.has(m.id)) vistos.set(m.id, m);
  }
  return [...vistos.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

/** One edge per sender → recipient pair, with how many mails went that way. */
export function aristasDeCorreos(correos: Correo[], conocidos: Set<string>): Arista[] {
  const out = new Map<string, Arista>();
  for (const c of correos) {
    if (!conocidos.has(c.from) || !conocidos.has(c.to)) continue;
    const k = `${c.from}>${c.to}`;
    const a = out.get(k) ?? { from: c.from, to: c.to, correos: 0, ultimo: c.created_at };
    a.correos++;
    if (c.created_at > a.ultimo) a.ultimo = c.created_at;
    out.set(k, a);
  }
  return [...out.values()];
}
