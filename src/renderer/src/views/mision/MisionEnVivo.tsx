// "Live mission" view of the admin console: the whole organization working on
// one Reset mission. It shows who holds a slot, who waits, who wrote to whom,
// what each agent produced and which decisions were taken. Everything comes
// from the server (reset.* and hive.messages); nothing here is invented.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cth as bus } from '@/api/cthClient';
import { useStore } from '@/store/store';
import {
  aristasDeCorreos, construirModelo, correosDeMision, duracion,
  type Arista, type Correo, type EstadoSlots, type EventoMision, type Hito, type Identidad, type Nodo
} from './modelo';
import './mision.css';

interface MisionResumen {
  id: string; negocio: string | null; producto: string | null; estado: string;
  inicio: string | null; ultimo: string | null; eventos: number;
}
interface EventosMision {
  id: string; negocio: string | null; producto: string | null; estado: string; resumen: string | null; eventos: EventoMision[];
}

const DEPTOS = ['mercado', 'finanzas', 'creatividad', 'tecnologia'] as const;
const STORAGE_KEY = 'rd.mision';
const POLL_MS = 2000;
const MAIL_POLL_MS = 10_000;
const VELOCIDADES = [4, 16, 64];

function useIntervalo(fn: () => void, ms: number | null): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms === null) return;
    const h = setInterval(() => ref.current(), ms);
    return () => clearInterval(h);
  }, [ms]);
}

function hora(ts: string | null | undefined, idioma?: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(idioma, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function MisionEnVivo(): JSX.Element {
  const { t, i18n } = useTranslation();
  const [org, setOrg] = useState<Identidad[] | null>(null);
  const [falla, setFalla] = useState<string | null>(null);
  const [misiones, setMisiones] = useState<MisionResumen[]>([]);
  const [id, setId] = useState<string | null>(() => {
    try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
  });
  const [mision, setMision] = useState<EventosMision | null>(null);
  const [slots, setSlots] = useState<EstadoSlots | null>(null);
  const [correos, setCorreos] = useState<Correo[]>([]);
  const [replay, setReplay] = useState<{ cursor: number; velocidad: number } | null>(null);
  const [reciente, setReciente] = useState<string | null>(null);
  const ultimoSeq = useRef(0);

  // Organization and mission list.
  useEffect(() => {
    bus.request<Identidad[]>('reset.organization').then(setOrg, (e: unknown) => setFalla(e instanceof Error ? e.message : String(e)));
  }, []);
  const cargarMisiones = useCallback(() => {
    bus.request<MisionResumen[]>('reset.missions').then((l) => {
      setMisiones(l);
      setId((actual) => (actual && l.some((m) => m.id === actual) ? actual : (l.find((m) => m.estado === 'en_curso') ?? l[0])?.id ?? null));
    }, () => undefined);
  }, []);
  useEffect(cargarMisiones, [cargarMisiones]);
  useIntervalo(cargarMisiones, 15_000);

  // Mission events: full load on change, then only the new ones.
  useEffect(() => {
    setMision(null);
    setCorreos([]);
    setReplay(null);
    ultimoSeq.current = 0;
    if (!id) return;
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
    bus.request<EventosMision>('reset.missionEvents', { id, desde: 0 }).then((m) => {
      ultimoSeq.current = m.eventos.length ? m.eventos[m.eventos.length - 1].seq : 0;
      setMision(m);
    }, () => undefined);
  }, [id]);
  const activa = mision?.estado === 'en_curso';
  useIntervalo(() => {
    if (!id) return;
    bus.request<EventosMision>('reset.missionEvents', { id, desde: ultimoSeq.current }).then((m) => {
      if (m.id !== id) return;
      setMision((prev) => {
        if (!prev || prev.id !== id) return prev;
        if (!m.eventos.length && m.estado === prev.estado) return prev;
        const nuevos = m.eventos.filter((e) => e.seq > ultimoSeq.current);
        if (nuevos.length) {
          ultimoSeq.current = nuevos[nuevos.length - 1].seq;
          const ultimo = nuevos[nuevos.length - 1];
          if (ultimo.identidad) setReciente(ultimo.identidad);
        }
        return { ...prev, estado: m.estado, resumen: m.resumen, eventos: [...prev.eventos, ...nuevos] };
      });
    }, () => undefined);
  }, id && activa ? POLL_MS : null);

  // Slots: pushed on every change, pulled once and while the mission runs.
  const cargarSlots = useCallback(() => {
    bus.request<EstadoSlots | null>('reset.slots').then(setSlots, () => undefined);
  }, []);
  useEffect(cargarSlots, [cargarSlots]);
  useIntervalo(cargarSlots, activa ? POLL_MS * 2 : null);
  useEffect(() => bus.on('reset:slots', (p) => {
    const s = p as EstadoSlots & { change?: { identity?: string } };
    setSlots({ used: s.used, max: s.max, occupants: s.occupants, queued: s.queued });
    if (s.change?.identity) setReciente(s.change.identity);
  }), []);

  // Hive mail between agents, for the edges and the mail feed.
  const cargarCorreos = useCallback(() => {
    if (!id) return;
    bus.request<Correo[]>('reset.missionMail', { id }).then((l) => {
      // Keep live pushes that the server listing does not have yet.
      setCorreos((prev) => [...l, ...prev.filter((c) => !l.some((x) => x.id === c.id) && c.created_at > (l[l.length - 1]?.created_at ?? ''))]);
    }, () => undefined);
  }, [id]);
  useEffect(() => { if (id) cargarCorreos(); }, [id, cargarCorreos]);
  useIntervalo(cargarCorreos, activa ? MAIL_POLL_MS : null);
  useEffect(() => bus.on('hive:message', (p) => {
    const m = p as { id?: string; from?: string; to?: string; act?: string; subject?: string };
    if (!m.id || !m.from || !m.to) return;
    const c: Correo = { id: m.id, from: m.from, to: m.to, act: m.act ?? 'inform', subject: m.subject ?? '', created_at: new Date().toISOString() };
    setCorreos((prev) => (prev.some((x) => x.id === c.id) ? prev : [...prev, c]));
    setReciente(m.to);
  }), []);

  useEffect(() => {
    if (!reciente) return;
    const h = setTimeout(() => setReciente(null), 2500);
    return () => clearTimeout(h);
  }, [reciente]);

  // Replay: moves a time cursor over the mission's own timestamps.
  const inicio = mision?.eventos.find((e) => e.ts)?.ts ?? null;
  const fin = mision ? [...mision.eventos].reverse().find((e) => e.ts)?.ts ?? null : null;
  useIntervalo(() => {
    setReplay((r) => {
      if (!r || !fin) return r;
      const next = r.cursor + 250 * r.velocidad;
      return next >= Date.parse(fin) ? null : { ...r, cursor: next };
    });
  }, replay ? 250 : null);

  const eventosVisibles = useMemo(() => {
    if (!mision) return [];
    if (!replay) return mision.eventos;
    return mision.eventos.filter((e) => !e.ts || Date.parse(e.ts) <= replay.cursor);
  }, [mision, replay]);

  const modelo = useMemo(
    () => (org ? construirModelo(org, eventosVisibles, slots, activa && !replay, replay !== null) : null),
    [org, eventosVisibles, slots, activa, replay]
  );
  const correosMision = useMemo(() => {
    const todos = correosDeMision(correos, inicio, activa ? null : fin);
    return replay ? todos.filter((c) => Date.parse(c.created_at) <= replay.cursor) : todos;
  }, [correos, inicio, fin, activa, replay]);
  // While replaying, the agent of the last visible event is the one highlighted.
  const resaltado = replay
    ? [...eventosVisibles].reverse().find((e) => typeof e.identidad === 'string')?.identidad ?? null
    : reciente;
  const conocidos = useMemo(() => new Set((org ?? []).map((i) => i.id)), [org]);
  const aristas = useMemo(() => aristasDeCorreos(correosMision, conocidos), [correosMision, conocidos]);

  if (falla) return <div className="mv-vacio" role="status">{t('mission.webOnly')}</div>;
  if (!org) return <div className="mv-vacio" role="status">{t('mission.loading')}</div>;
  if (!misiones.length) return <div className="mv-vacio" role="status">{t('mission.none')}</div>;

  const r = modelo?.resumen;
  const finReplay = replay ? new Date(replay.cursor).toISOString() : null;
  return (
    <div className="mv">
      <header className="mv-cabecera">
        <label className="mv-selector">
          <span>{t('mission.pick')}</span>
          <select value={id ?? ''} onChange={(e) => setId(e.target.value)}>
            {misiones.map((m) => (
              <option key={m.id} value={m.id}>
                {`${m.negocio ?? m.id} (${t(`mission.state.${m.estado}`, { defaultValue: m.estado })}, ${hora(m.inicio, i18n.language)})`}
              </option>
            ))}
          </select>
        </label>
        {mision && (
          <span className={`mv-estado mv-estado-${mision.estado}`}>
            {t(`mission.state.${mision.estado}`, { defaultValue: mision.estado })}
          </span>
        )}
        {mision?.producto && <span className="mv-producto">{mision.producto}</span>}
        <div className="mv-acciones">
          {mision && !activa && (
            replay ? (
              <>
                <button type="button" onClick={() => setReplay({ ...replay, velocidad: VELOCIDADES[(VELOCIDADES.indexOf(replay.velocidad) + 1) % VELOCIDADES.length] })}>
                  {t('mission.speed', { x: replay.velocidad })}
                </button>
                <button type="button" onClick={() => setReplay(null)}>{t('mission.live')}</button>
              </>
            ) : (
              inicio && <button type="button" onClick={() => setReplay({ cursor: Date.parse(inicio), velocidad: VELOCIDADES[1] })}>{t('mission.replay')}</button>
            )
          )}
        </div>
      </header>

      {r && (
        <ul className="mv-cifras" aria-label={t('mission.title')}>
          <li>{t('mission.stats.agents', { n: r.participantes, total: r.total })}</li>
          {(activa || replay) && <li>{t('mission.stats.slots', { n: r.lugaresUsados, max: r.lugaresMax })}</li>}
          {activa && !replay && r.cola > 0 && <li className="mv-cifra-cola">{t('mission.stats.queue', { n: r.cola })}</li>}
          {r.planVersion > 0 && <li>{t('mission.stats.plan', { n: r.planVersion })}</li>}
          {r.devoluciones > 0 && <li className="mv-cifra-devolucion">{t('mission.stats.returns', { n: r.devoluciones })}</li>}
          <li>{t('mission.stats.deliverables', { n: r.artefactos })}</li>
          {r.aprendizajes > 0 && <li>{t('mission.stats.learnings', { n: r.aprendizajes })}</li>}
          {r.inicio && <li>{t('mission.stats.elapsed', { t: duracion(r.inicio, finReplay ?? (activa ? new Date().toISOString() : r.ultimo)) })}</li>}
        </ul>
      )}

      {replay && fin && inicio && (
        <div className="mv-progreso" role="progressbar" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(((replay.cursor - Date.parse(inicio)) / Math.max(1, Date.parse(fin) - Date.parse(inicio))) * 100)}>
          <span style={{ width: `${((replay.cursor - Date.parse(inicio)) / Math.max(1, Date.parse(fin) - Date.parse(inicio))) * 100}%` }} />
        </div>
      )}

      <div className="mv-cuerpo">
        {modelo && mision && (
          <Mapa
            nodos={modelo.nodos}
            aristas={aristas}
            devueltoA={modelo.devueltoA}
            reciente={resaltado}
            misionId={mision.id}
          />
        )}
        <aside className="mv-lateral">
          <Decisiones hitos={modelo?.hitos ?? []} org={org} />
          <CorreoFeed correos={correosMision} org={org} />
        </aside>
      </div>

      {modelo && activa && !replay && <Lugares slots={slots} org={org} cola={modelo.cola} />}
    </div>
  );
}

// ── Map: GOD on top, one column per department, mail drawn as wires ─────────

function Mapa({ nodos, aristas, devueltoA, reciente, misionId }: {
  nodos: Nodo[]; aristas: Arista[]; devueltoA: string[]; reciente: string | null; misionId: string;
}): JSX.Element {
  const { t } = useTranslation();
  const caja = useRef<HTMLDivElement>(null);
  const [centros, setCentros] = useState<Record<string, { x: number; y: number }>>({});
  const [tam, setTam] = useState({ w: 0, h: 0 });

  const medir = useCallback(() => {
    const el = caja.current;
    if (!el) return;
    const base = el.getBoundingClientRect();
    const out: Record<string, { x: number; y: number }> = {};
    el.querySelectorAll<HTMLElement>('[data-nodo]').forEach((n) => {
      const b = n.getBoundingClientRect();
      out[n.dataset.nodo!] = { x: b.left - base.left + el.scrollLeft + b.width / 2, y: b.top - base.top + el.scrollTop + b.height / 2 };
    });
    setCentros(out);
    setTam({ w: el.scrollWidth, h: el.scrollHeight });
  }, []);
  useLayoutEffect(medir, [medir, nodos]);
  useEffect(() => {
    const el = caja.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [medir]);

  const god = nodos.find((n) => n.rol === 'god');
  const jefeDe = (d: string): Nodo | undefined => nodos.find((n) => n.depto === d && n.rol === 'jefe');
  const maxCorreos = Math.max(1, ...aristas.map((a) => a.correos));

  return (
    <div className="mv-mapa" ref={caja}>
      <svg className="mv-cables" width={tam.w} height={tam.h} aria-hidden="true">
        {aristas.map((a) => {
          const p = centros[a.from], q = centros[a.to];
          if (!p || !q) return null;
          const curva = `M ${p.x} ${p.y} Q ${(p.x + q.x) / 2 + (q.y - p.y) * 0.15} ${(p.y + q.y) / 2 - (q.x - p.x) * 0.15} ${q.x} ${q.y}`;
          const vivo = reciente === a.to || reciente === a.from;
          return (
            <g key={`${a.from}>${a.to}`} className={vivo ? 'mv-cable mv-cable-vivo' : 'mv-cable'}>
              <path d={curva} style={{ strokeWidth: 1.5 + (a.correos / maxCorreos) * 3.5 }} />
              {vivo && <circle r={5}><animateMotion dur="1.2s" repeatCount="2" path={curva} /></circle>}
            </g>
          );
        })}
        {[...new Set(devueltoA)].map((d) => {
          const p = god && centros[god.id], j = jefeDe(d), q = j && centros[j.id];
          if (!p || !q) return null;
          return <path key={`dev-${d}`} className="mv-cable-devolucion" d={`M ${p.x} ${p.y} L ${q.x} ${q.y}`} />;
        })}
      </svg>

      {god && (
        <div className="mv-direccion">
          <TarjetaNodo nodo={god} reciente={reciente === god.id} misionId={misionId} grande />
        </div>
      )}
      <div className="mv-deptos">
        {DEPTOS.map((d) => {
          const miembros = nodos.filter((n) => n.depto === d).sort((a, b) => (a.rol === 'jefe' ? -1 : b.rol === 'jefe' ? 1 : 0));
          const devuelto = devueltoA.filter((x) => x === d).length;
          return (
            <section key={d} className={`mv-depto mv-depto-${d}`} aria-label={t(`mission.dept.${d}`)}>
              <h3>
                {t(`mission.dept.${d}`)}
                {devuelto > 0 && <span className="mv-devuelto">{t('mission.returnTo', { dept: t(`mission.dept.${d}`) })}{devuelto > 1 ? ` ×${devuelto}` : ''}</span>}
              </h3>
              {miembros.map((n) => <TarjetaNodo key={n.id} nodo={n} reciente={reciente === n.id} misionId={misionId} />)}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function TarjetaNodo({ nodo, reciente, misionId, grande = false }: {
  nodo: Nodo; reciente: boolean; misionId: string; grande?: boolean;
}): JSX.Element {
  const { t } = useTranslation();
  const agentes = useStore((s) => s.agents);
  const select = useStore((s) => s.select);
  const seleccionado = useStore((s) => s.selectedId);
  const propio = agentes.find((a) => (nodo.rol === 'god' ? a.isGod : a.id === nodo.id));
  const abrir = (): void => { if (propio) select(propio.id); };
  const estado = nodo.estado === 'trabajando'
    ? t('mission.node.working', { n: nodo.slot })
    : nodo.estado === 'en_cola' ? t('mission.node.queued')
      : nodo.estado === 'termino' ? t('mission.node.done') : t('mission.node.idle');
  return (
    <article
      data-nodo={nodo.id}
      className={[
        'mv-nodo', `mv-nodo-${nodo.estado}`, `mv-rol-${nodo.rol}`,
        grande ? 'mv-nodo-grande' : '', reciente ? 'mv-nodo-reciente' : '', nodo.errores ? 'mv-nodo-error' : ''
      ].join(' ')}
      aria-label={`${nodo.nombre}: ${estado}`}
      role={propio ? 'button' : undefined}
      tabIndex={propio ? 0 : undefined}
      aria-pressed={propio ? seleccionado === propio.id : undefined}
      data-seleccionado={propio && seleccionado === propio.id ? '' : undefined}
      onClick={propio ? abrir : undefined}
      onKeyDown={propio ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } } : undefined}
    >
      <div className="mv-nodo-cabeza">
        <span className="mv-luz" aria-hidden="true" />
        <span className="mv-nombre">{nodo.nombre}</span>
        {nodo.slot !== null && <span className="mv-slot">{nodo.slot}</span>}
      </div>
      <div className="mv-nodo-estado">{estado}</div>
      {nodo.ultimoMensaje && nodo.estado !== 'sin_participar' && (
        <p className="mv-mensaje" title={nodo.ultimoMensaje}>{nodo.ultimoMensaje}</p>
      )}
      {(nodo.artefactos.length > 0 || nodo.aprendizajes > 0) && (
        <div className="mv-fichas">
          {nodo.artefactos.map((a) => (
            <a key={a.ruta} className="mv-ficha" href={`/resultados/${misionId}/${a.ruta}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
              aria-label={t('mission.open', { ruta: a.ruta })}>
              {a.ruta.split('/').pop()}
            </a>
          ))}
          {nodo.aprendizajes > 0 && <span className="mv-ficha mv-ficha-memoria">{t('mission.learned', { n: nodo.aprendizajes })}</span>}
        </div>
      )}
    </article>
  );
}

// ── Side column: decisions and mail ─────────────────────────────────────────

function nombreDe(org: Identidad[], id: string | null, t?: (k: string, o?: { defaultValue: string }) => string): string {
  if (!id) return '';
  const dept = /^dept:(.+)$/.exec(id);
  if (dept && t) {
    const clave = dept[1] === 'creativo' ? 'creatividad' : dept[1];
    return t(`mission.dept.${clave}`, { defaultValue: clave.replace(/-/g, ' ') });
  }
  return org.find((i) => i.id === id)?.nombre ?? id;
}

function Decisiones({ hitos, org }: { hitos: Hito[]; org: Identidad[] }): JSX.Element {
  const { t, i18n } = useTranslation();
  return (
    <section className="mv-panel mv-decisiones" aria-live="polite">
      <h3>{t('mission.decisions')}</h3>
      {hitos.length === 0 ? <p className="mv-nota">{t('mission.noDecisions')}</p> : (
        <ol>
          {hitos.map((h) => (
            <li key={h.seq} className={`mv-hito mv-hito-${h.tipo}`}>
              <div className="mv-hito-linea">
                <span className="mv-hito-tipo">{t(`mission.milestone.${h.tipo}`)}</span>
                <time>{hora(h.ts, i18n.language)}</time>
              </div>
              <p>{h.texto.replace(/^Plan v\d+:\s*/i, '').replace(/^Precio aprobado:\s*/i, '')}</p>
              {h.identidad && <span className="mv-hito-quien">{nombreDe(org, h.identidad)}</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function CorreoFeed({ correos, org }: { correos: Correo[]; org: Identidad[] }): JSX.Element {
  const { t, i18n } = useTranslation();
  const ultimos = correos.slice(-40).reverse();
  return (
    <section className="mv-panel mv-correo">
      <h3>{t('mission.mail')} {correos.length > 0 && <span className="mv-cuenta">{t('mission.mails', { n: correos.length })}</span>}</h3>
      {ultimos.length === 0 ? <p className="mv-nota">{t('mission.noMail')}</p> : (
        <ul>
          {ultimos.map((c) => (
            <li key={c.id} className={`mv-carta mv-acto-${c.act}`}>
              <div className="mv-carta-linea">
                <span className="mv-carta-de">{nombreDe(org, c.from, t)}</span>
                <span className="mv-carta-flecha" aria-hidden="true">›</span>
                <span className="mv-carta-para">{nombreDe(org, c.to, t)}</span>
                <time>{hora(c.created_at, i18n.language)}</time>
              </div>
              {c.subject && <p>{c.subject}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── Slot rail ────────────────────────────────────────────────────────────────

function Lugares({ slots, org, cola }: { slots: EstadoSlots | null; org: Identidad[]; cola: string[] }): JSX.Element | null {
  const { t } = useTranslation();
  if (!slots) return null;
  const porSlot = new Map(slots.occupants.map((o) => [o.slot, o.identity]));
  return (
    <footer className="mv-lugares" aria-label={t('mission.slots')}>
      <span className="mv-lugares-titulo">{t('mission.slots')}</span>
      <ol>
        {Array.from({ length: slots.max }, (_, i) => i + 1).map((n) => {
          const quien = porSlot.get(n);
          return (
            <li key={n} className={quien ? 'mv-lugar mv-lugar-ocupado' : 'mv-lugar'}>
              <span className="mv-lugar-num">{n}</span>
              <span>{quien ? nombreDe(org, quien) : t('mission.free')}</span>
            </li>
          );
        })}
      </ol>
      <span className="mv-lugares-titulo">{t('mission.queue')}</span>
      <ol className="mv-cola">
        {cola.length === 0 ? <li className="mv-nota">{t('mission.emptyQueue')}</li> : cola.map((q) => <li key={q}>{nombreDe(org, q)}</li>)}
      </ol>
    </footer>
  );
}
