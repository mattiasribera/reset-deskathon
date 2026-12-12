// reset/web/flujo.js - Shows the organization working on one mission (DES-004)
// Org chart of the 23 identities, inferred delegation, live artifacts, decision
// milestones, an always-visible summary and the replay of finished missions.
// Everything shown comes from the API, the events or organizacion.json.
// Pure logic lives in ResetFlujo.logica (tested from Node without a DOM:
// test/reset-web-flujo.test.cjs); the rest only runs in the browser.

(function (global) {
  'use strict';

  // Copy of reset/agentes/organizacion.json (id, nombre, rol, depto, agente).
  // /app/ serves only reset/web/, so the web cannot read that file; the Deska
  // package injects it as window.RESET_ORGANIZACION (panel/empaquetar.mjs) and that
  // copy wins. The test fails if this list drifts from organizacion.json.
  const ORGANIZACION_INCLUIDA = [
    { id: 'god', nombre: 'GOD', rol: 'god', depto: 'direccion', agente: 'ceo' },
    { id: 'jefe-mercado', nombre: 'Jefe de Mercado', rol: 'jefe', depto: 'mercado', agente: 'mercado' },
    { id: 'investigador-mercado', nombre: 'Investigador de Mercado', rol: 'especialista', depto: 'mercado', agente: 'mercado' },
    { id: 'analista-consumidor', nombre: 'Analista de Consumidor', rol: 'especialista', depto: 'mercado', agente: 'mercado' },
    { id: 'analista-tendencias', nombre: 'Analista de Tendencias', rol: 'especialista', depto: 'mercado', agente: 'mercado' },
    { id: 'analista-resenas', nombre: 'Analista de Reseñas', rol: 'especialista', depto: 'mercado', agente: 'mercado' },
    { id: 'jefe-finanzas', nombre: 'Jefe de Finanzas', rol: 'jefe', depto: 'finanzas', agente: 'finanzas' },
    { id: 'especialista-precios', nombre: 'Especialista en Precios', rol: 'especialista', depto: 'finanzas', agente: 'finanzas' },
    { id: 'analista-costos', nombre: 'Analista de Costos', rol: 'especialista', depto: 'finanzas', agente: 'finanzas' },
    { id: 'analista-presupuesto-publicitario', nombre: 'Analista de Presupuesto Publicitario', rol: 'especialista', depto: 'finanzas', agente: 'finanzas' },
    { id: 'analista-escenarios', nombre: 'Analista de Escenarios', rol: 'especialista', depto: 'finanzas', agente: 'finanzas' },
    { id: 'jefe-creatividad', nombre: 'Jefe de Creatividad', rol: 'jefe', depto: 'creatividad', agente: 'creativo' },
    { id: 'productor-audiovisual', nombre: 'Productor Audiovisual', rol: 'especialista', depto: 'creatividad', agente: 'creativo' },
    { id: 'guionista', nombre: 'Guionista', rol: 'especialista', depto: 'creatividad', agente: 'creativo' },
    { id: 'copywriter', nombre: 'Copywriter', rol: 'especialista', depto: 'creatividad', agente: 'creativo' },
    { id: 'director-arte', nombre: 'Director de Arte', rol: 'especialista', depto: 'creatividad', agente: 'creativo' },
    { id: 'jefe-tecnologia', nombre: 'Jefe de Tecnología', rol: 'jefe', depto: 'tecnologia', agente: 'tecnologia' },
    { id: 'generador-landing', nombre: 'Generador de Landing', rol: 'especialista', depto: 'tecnologia', agente: 'tecnologia' },
    { id: 'arquitecto-web', nombre: 'Arquitecto Web', rol: 'especialista', depto: 'tecnologia', agente: 'tecnologia' },
    { id: 'redactor-web-seo', nombre: 'Redactor Web SEO', rol: 'especialista', depto: 'tecnologia', agente: 'tecnologia' },
    { id: 'especialista-integraciones', nombre: 'Especialista en Integraciones', rol: 'especialista', depto: 'tecnologia', agente: 'tecnologia' },
    { id: 'revisor-codigo', nombre: 'Revisor de Código', rol: 'especialista', depto: 'tecnologia', agente: 'tecnologia' },
    { id: 'qa-web', nombre: 'QA Web', rol: 'especialista', depto: 'tecnologia', agente: 'tecnologia' }
  ];

  const NOMBRES_DEPTO = {
    direccion: 'Dirección',
    mercado: 'Mercado',
    finanzas: 'Finanzas',
    creatividad: 'Creatividad',
    tecnologia: 'Tecnología'
  };
  const ICONOS_DEPTO = { direccion: '👑', mercado: '🔍', finanzas: '💰', creatividad: '🎬', tecnologia: '🌐' };
  const ESTADOS_TERMINALES = ['listo', 'error', 'cancelado'];
  const RE_ID = /^trb_[a-z0-9]{10}$/;

  // ── Pure logic ─────────────────────────────────────────────────────────────

  function identidadesOrganizacion() {
    const externa = global.RESET_ORGANIZACION;
    const lista = externa && Array.isArray(externa.identidades) ? externa.identidades : ORGANIZACION_INCLUIDA;
    return lista.map(({ id, nombre, rol, depto, agente }) => ({ id, nombre, rol, depto, agente }));
  }

  function idValido(id) {
    return typeof id === 'string' && RE_ID.test(id);
  }

  function crearModelo(identidades = identidadesOrganizacion(), modo = 'vivo') {
    const nodos = {};
    const deptos = {};
    for (const i of identidades) {
      nodos[i.id] = { ...i, slot: null, tuvoSlot: false, ultimoEstado: null, ultimoEstadoSlot: null, ultimoSeq: 0, artefactos: [] };
      if (!deptos[i.depto]) deptos[i.depto] = { depto: i.depto, agente: i.agente, miembros: [], artefactos: [], ultimoMensaje: null };
      deptos[i.depto].miembros.push(i.id);
    }
    return {
      modo,
      nodos,
      deptos,
      participantes: new Set(),
      hitos: [],
      delegaciones: [],
      devoluciones: [],
      rutas: new Set(),
      revisiones: 0,
      maxIntento: 0,
      planVersion: null,
      planApi: null,
      cola: null,
      slotsMaximo: null,
      trabajo: null,
      ultimoSeq: 0,
      inicioTs: null,
      ultimoTs: null,
      cierreTs: null,
      cerrada: false
    };
  }

  // GOD on top; then each department with its jefe and its specialists, in the
  // order of organizacion.json.
  function agruparOrganigrama(modelo) {
    const ids = Object.keys(modelo.nodos);
    const god = ids.find((id) => modelo.nodos[id].rol === 'god') || null;
    const departamentos = Object.values(modelo.deptos)
      .filter((d) => d.miembros.some((id) => modelo.nodos[id].rol !== 'god'))
      .map((d) => ({
        depto: d.depto,
        jefe: d.miembros.find((id) => modelo.nodos[id].rol === 'jefe') || null,
        especialistas: d.miembros.filter((id) => modelo.nodos[id].rol === 'especialista')
      }));
    return { god, departamentos };
  }

  // Who an event belongs to. Without `identidad`, the department; a department
  // with a single identity (Dirección: GOD) is that identity.
  function atribuir(modelo, e) {
    if (e.identidad && modelo.nodos[e.identidad]) return { tipo: 'identidad', id: e.identidad };
    const depto = Object.values(modelo.deptos).find((d) => d.agente === e.agente);
    if (!depto) return { tipo: 'sistema', id: 'sistema' };
    if (depto.miembros.length === 1) return { tipo: 'identidad', id: depto.miembros[0] };
    return { tipo: 'departamento', id: depto.depto };
  }

  function sinTildes(texto) {
    return String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  // Department named in a verificar devolución ("devolución 1 a Finanzas").
  function deptoDeDevolucion(mensaje) {
    const m = /devoluci[oó]n\s+\d+\s+a\s+([\p{L}]+)/iu.exec(mensaje);
    if (!m) return null;
    const nombre = sinTildes(m[1]);
    if (nombre === 'creativo') return 'creatividad';
    return Object.keys(NOMBRES_DEPTO).find((d) => d !== 'direccion' && sinTildes(NOMBRES_DEPTO[d]) === nombre) || null;
  }

  // Decision milestones. The texts are the ones the tools write: plan.mjs
  // ("Plan vN: motivo"), verificar.mjs ("Revisión determinista …"), god.md
  // ("verificar intento N rechazado …", "Misión completa: …"), jefe-finanzas.md
  // ("Precio aprobado: …") and conocimiento.mjs ("Guardó en el conocimiento …").
  function clasificarHito(e) {
    const mensaje = typeof e?.mensaje === 'string' ? e.mensaje : '';
    let m = /^Plan v(\d+):\s*([\s\S]*)$/.exec(mensaje);
    if (m) return { tipo: 'plan', version: Number(m[1]), titulo: `Plan v${m[1]}`, detalle: m[2] };
    m = /^verificar\b[\s\S]*?\b(rechazad|aprobad)[oa]\b/i.exec(mensaje);
    if (m) {
      const resultado = m[1].toLowerCase() === 'rechazad' ? 'rechazado' : 'aprobado';
      const hito = { tipo: 'verificar', resultado };
      const intento = /intento\s+(\d+)/i.exec(mensaje);
      if (intento) hito.intento = Number(intento[1]);
      const devolucion = deptoDeDevolucion(mensaje);
      if (devolucion) hito.devolucion = devolucion;
      hito.titulo = intento ? `verificar: intento ${intento[1]} ${resultado}` : `verificar: ${resultado}`;
      hito.detalle = mensaje;
      return hito;
    }
    if (/^Revisión determinista aprobada/.test(mensaje)) {
      return { tipo: 'verificar', resultado: 'aprobado', titulo: 'verificar: aprobado', detalle: mensaje };
    }
    if (/^La revisión determinista encontró/.test(mensaje)) {
      return { tipo: 'verificar', resultado: 'pendiente', titulo: 'verificar: comprobaciones pendientes', detalle: mensaje };
    }
    m = /^Precio aprobado:\s*([\s\S]*)$/.exec(mensaje);
    if (m) return { tipo: 'precio', titulo: 'Precio aprobado', detalle: m[1] };
    m = /^Guardó en el conocimiento de la empresa:\s*([\s\S]*)$/.exec(mensaje);
    if (m) return { tipo: 'conocimiento', titulo: 'Guardó en el conocimiento de la empresa', detalle: m[1] };
    m = /^Misión completa:?\s*([\s\S]*)$/.exec(mensaje);
    if (m) return { tipo: 'cierre', titulo: 'Misión completa', detalle: m[1] };
    return null;
  }

  function superiorDe(modelo, id) {
    const nodo = modelo.nodos[id];
    if (!nodo) return null;
    if (nodo.rol === 'jefe') return Object.keys(modelo.nodos).find((x) => modelo.nodos[x].rol === 'god') || null;
    if (nodo.rol === 'especialista') {
      return Object.keys(modelo.nodos).find((x) => modelo.nodos[x].rol === 'jefe' && modelo.nodos[x].depto === nodo.depto) || null;
    }
    return null;
  }

  function agregarArtefacto(lista, artefacto, seq) {
    if (lista.some((a) => a.ruta === artefacto.ruta)) return;
    lista.push({ tipo: artefacto.tipo, ruta: artefacto.ruta, seq });
  }

  // Applies one event to the model and returns what changed, for the view.
  function aplicarEvento(modelo, e) {
    const quien = atribuir(modelo, e);
    const hito = clasificarHito(e);
    const cambios = { quien, hito, delegacion: null, devolucion: null, artefacto: null };
    const ts = Date.parse(e.ts);
    if (!Number.isNaN(ts)) {
      if (modelo.inicioTs === null) modelo.inicioTs = ts;
      modelo.ultimoTs = ts;
    }
    if (typeof e.seq === 'number') modelo.ultimoSeq = Math.max(modelo.ultimoSeq, e.seq);

    if (quien.tipo === 'identidad') {
      const nodo = modelo.nodos[quien.id];
      const tomaSlot = e.slot !== undefined && e.slot !== null && e.estado === 'trabajando';
      // Delegation: someone starts working after an event of the one above
      // (GOD for a jefe, the jefe of the same department for a specialist), and
      // that event came after this identity's own last event.
      if (tomaSlot && !modelo.cerrada) {
        const superior = superiorDe(modelo, quien.id);
        const evidencia = superior ? modelo.nodos[superior].ultimoSeq : 0;
        if (superior && evidencia > 0 && evidencia > nodo.ultimoSeq) {
          cambios.delegacion = { de: superior, a: quien.id, seq: e.seq, evidencia, ts: e.ts };
          modelo.delegaciones.push(cambios.delegacion);
        }
      }
      if (e.slot !== undefined && e.slot !== null) {
        if (e.estado === 'trabajando') {
          nodo.slot = e.slot;
          nodo.tuvoSlot = true;
        } else if (nodo.slot === null || nodo.slot === e.slot) {
          nodo.slot = null;
        }
        nodo.ultimoEstadoSlot = e.estado;
      }
      nodo.ultimoEstado = e.estado;
      if (typeof e.seq === 'number') nodo.ultimoSeq = e.seq;
      modelo.participantes.add(quien.id);
    } else if (quien.tipo === 'departamento') {
      modelo.deptos[quien.id].ultimoMensaje = e.mensaje;
    }

    if (e.artefacto && typeof e.artefacto.ruta === 'string') {
      const lista = quien.tipo === 'identidad' ? modelo.nodos[quien.id].artefactos
        : quien.tipo === 'departamento' ? modelo.deptos[quien.id].artefactos : null;
      if (lista) agregarArtefacto(lista, e.artefacto, e.seq);
      modelo.rutas.add(e.artefacto.ruta);
      cambios.artefacto = { tipo: e.artefacto.tipo, ruta: e.artefacto.ruta };
    }

    if (hito) {
      modelo.hitos.push({ ...hito, seq: e.seq, ts: e.ts, quien });
      if (hito.tipo === 'plan') modelo.planVersion = Math.max(modelo.planVersion || 0, hito.version);
      if (hito.tipo === 'verificar') {
        if (hito.intento) modelo.maxIntento = Math.max(modelo.maxIntento, hito.intento);
        if (hito.resultado === 'pendiente' || (hito.resultado === 'aprobado' && !hito.intento)) modelo.revisiones += 1;
        if (hito.resultado === 'rechazado' && hito.devolucion) {
          cambios.devolucion = { de: quien.tipo === 'identidad' ? quien.id : null, depto: hito.devolucion, seq: e.seq, ts: e.ts };
          modelo.devoluciones.push(cambios.devolucion);
        }
      }
      if (hito.tipo === 'cierre') {
        modelo.cerrada = true;
        if (!Number.isNaN(ts)) modelo.cierreTs = ts;
      }
    }
    return cambios;
  }

  function esTerminal(estado) {
    return ESTADOS_TERMINALES.includes(estado);
  }

  // GET /api/trabajos/{id}. Its `slots` are the server's slots right now, so the
  // queue only counts while the mission is live, never in a replay.
  function aplicarTrabajo(modelo, t) {
    if (!t || typeof t !== 'object') return;
    modelo.trabajo = { id: t.id, estado: t.estado, creado: t.creado, resultado: t.resultado || null, entregables: t.entregables || [] };
    if (t.slots && Number.isInteger(t.slots.maximo)) modelo.slotsMaximo = t.slots.maximo;
    if (Number.isInteger(t.plan_version)) modelo.planApi = t.plan_version;
    modelo.cola = modelo.modo === 'vivo' && !esTerminal(t.estado) && t.slots && Array.isArray(t.slots.cola) ? t.slots.cola : null;
  }

  function estadoNodo(modelo, id) {
    const nodo = modelo.nodos[id];
    if (!nodo) return null;
    if (nodo.slot !== null) return { estado: 'trabajando', slot: nodo.slot, etiqueta: `trabajando (slot ${nodo.slot})` };
    if (modelo.cola && modelo.cola.some((c) => c && c.identidad === id)) return { estado: 'en-cola', slot: null, etiqueta: 'en cola' };
    if (!modelo.participantes.has(id)) return { estado: 'dormido', slot: null, etiqueta: 'dormido' };
    const ultimo = nodo.tuvoSlot ? nodo.ultimoEstadoSlot : nodo.ultimoEstado;
    if (ultimo === 'error') return { estado: 'error', slot: null, etiqueta: 'se detuvo con error' };
    if (!nodo.tuvoSlot && ultimo === 'trabajando') return { estado: 'trabajando', slot: null, etiqueta: 'trabajando' };
    return { estado: 'termino', slot: null, etiqueta: 'terminó' };
  }

  // `ahora` (ms) only for a live mission; null in a replay.
  function calcularResumen(modelo, ahora) {
    let fin = modelo.cierreTs;
    if (fin === null) {
      const enCurso = modelo.modo === 'vivo' && !(modelo.trabajo && esTerminal(modelo.trabajo.estado));
      fin = enCurso && typeof ahora === 'number' ? ahora : modelo.ultimoTs;
    }
    const slotsUsados = Object.values(modelo.nodos).filter((n) => n.slot !== null).length;
    let planVersion = modelo.planVersion;
    if (planVersion === null && modelo.modo === 'vivo') planVersion = modelo.planApi;
    return {
      transcurridoMs: modelo.inicioTs === null || fin === null ? null : Math.max(0, fin - modelo.inicioTs),
      participaron: modelo.participantes.size,
      identidades: Object.keys(modelo.nodos).length,
      slotsUsados,
      slotsMaximo: modelo.slotsMaximo,
      planVersion,
      intentosVerificar: Math.max(modelo.revisiones, modelo.maxIntento),
      devoluciones: modelo.hitos.filter((h) => h.tipo === 'verificar' && h.resultado === 'rechazado').length,
      artefactos: modelo.rutas.size
    };
  }

  // Real gaps run from 0 s to hours: each one becomes 250 ms to 1.5 s at 1×.
  function pausaReproduccion(tsAnterior, ts, velocidad) {
    if (!tsAnterior) return 0;
    const segundos = Math.max(0, (Date.parse(ts) - Date.parse(tsAnterior)) / 1000) || 0;
    return Math.min(1500, 250 + segundos * 20) / (velocidad || 1);
  }

  function crearReproductor({ aplicar, programar = setTimeout, cancelar = clearTimeout, alCambiar = () => {} }) {
    const cola = [];
    let indice = 0;
    let velocidad = 1;
    let timer = null;
    let turno = 0;

    function estado() {
      return { velocidad, indice, total: cola.length, terminado: indice >= cola.length };
    }

    function programarSiguiente() {
      const miTurno = ++turno;
      const anterior = indice > 0 ? cola[indice - 1].ts : null;
      timer = programar(() => {
        if (miTurno !== turno) return;
        timer = null;
        paso();
      }, pausaReproduccion(anterior, cola[indice].ts, velocidad));
    }

    function paso() {
      if (indice >= cola.length) return;
      aplicar(cola[indice]);
      indice += 1;
      if (indice < cola.length) programarSiguiente();
      alCambiar(estado());
    }

    return {
      cargar(eventos) {
        const vacia = indice >= cola.length && timer === null;
        cola.push(...eventos);
        if (!vacia) return;
        if (indice === 0) paso();
        else if (indice < cola.length) programarSiguiente();
      },
      velocidad(v) {
        velocidad = v;
        alCambiar(estado());
      },
      saltarAlFinal() {
        turno += 1;
        if (timer !== null) cancelar(timer);
        timer = null;
        while (indice < cola.length) {
          aplicar(cola[indice]);
          indice += 1;
        }
        alCambiar(estado());
      },
      detener() {
        turno += 1;
        if (timer !== null) cancelar(timer);
        timer = null;
      },
      estado
    };
  }

  function urlArtefacto(apiBase, trabajoId, ruta) {
    const camino = String(ruta).split('/').map(encodeURIComponent).join('/');
    return `${apiBase || ''}/resultados/${encodeURIComponent(trabajoId)}/${camino}`;
  }

  function formatoDuracion(ms) {
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const min = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h} h ${min} min`;
    if (min > 0) return `${min} min ${s} s`;
    return `${s} s`;
  }

  const logica = {
    ORGANIZACION_INCLUIDA,
    identidadesOrganizacion,
    idValido,
    crearModelo,
    agruparOrganigrama,
    atribuir,
    clasificarHito,
    aplicarEvento,
    aplicarTrabajo,
    estadoNodo,
    calcularResumen,
    pausaReproduccion,
    crearReproductor,
    urlArtefacto,
    formatoDuracion
  };

  // ── View (browser only) ────────────────────────────────────────────────────

  const ICONOS_ESTADO = { dormido: '○', 'en-cola': '⏳', trabajando: '▶', termino: '✓', error: '⚠' };
  const ICONOS_HITO = { plan: '🗺️', precio: '💲', conocimiento: '📚', cierre: '🏁' };
  const ICONOS_VERIFICAR = { rechazado: '↩️', aprobado: '✅', pendiente: '⚠️' };
  const DESTACADO_MS = 3000;

  const vista = {
    apiBase: '',
    abrir: null,
    trabajoId: null,
    modelo: null,
    reproductor: null,
    eventosRecibidos: 0,
    reloj: null,
    elementos: null,
    bloqueAbierto: null,
    destacados: new Map()
  };

  function $(id) { return document.getElementById(id); }

  function el(etiqueta, clase, texto) {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (texto !== undefined && texto !== null) nodo.textContent = texto;
    return nodo;
  }

  function hora(ts) {
    const fecha = new Date(ts);
    if (Number.isNaN(fecha.getTime())) return '';
    return fecha.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function abrirEnlace(evento, url) {
    // The Deska panel embeds Reset pages (panel/abrir-en-panel.js).
    if (typeof global.RESET_ABRIR_ENLACE === 'function') {
      evento.preventDefault();
      global.RESET_ABRIR_ENLACE(url);
      return;
    }
    // In Deska, links open through the open-url permission (panel.json).
    if (global.deska && typeof global.deska.openUrl === 'function') {
      evento.preventDefault();
      global.deska.openUrl(url);
    }
  }

  function fichaArtefacto(artefacto) {
    const url = urlArtefacto(vista.apiBase, vista.trabajoId, artefacto.ruta);
    const a = el('a', 'flujo-artefacto');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = `${artefacto.tipo}: ${artefacto.ruta}`;
    a.setAttribute('aria-label', `Abrir ${artefacto.ruta} (${artefacto.tipo})`);
    a.append(el('span', 'flujo-artefacto-icono', '📄'), el('span', null, artefacto.ruta));
    a.firstChild.setAttribute('aria-hidden', 'true');
    a.addEventListener('click', (ev) => abrirEnlace(ev, url));
    return a;
  }

  function nombreDe(quien) {
    if (!quien) return '';
    if (quien.tipo === 'identidad') return vista.modelo.nodos[quien.id]?.nombre || quien.id;
    if (quien.tipo === 'departamento') return NOMBRES_DEPTO[quien.id] || quien.id;
    return 'Sistema';
  }

  // Skeleton: summary, org chart with its arrow layer, slots, delegation list.
  function construir() {
    const modelo = vista.modelo;
    const resumen = $('flujo-resumen');
    const organigrama = $('flujo-organigrama');
    const slots = $('flujo-slots');
    const delegaciones = $('flujo-delegaciones');
    const timeline = $('timeline');
    vista.elementos = { resumen, organigrama, slots, delegaciones, timeline, nodos: {}, deptos: {} };
    vista.bloqueAbierto = null;

    if (resumen) {
      resumen.replaceChildren();
      const lista = el('dl', 'flujo-resumen-datos');
      lista.id = 'flujo-resumen-datos';
      const controles = el('div', 'flujo-controles');
      controles.id = 'flujo-controles';
      controles.hidden = true;
      const resultado = el('div', 'flujo-resultado');
      resultado.id = 'flujo-resultado';
      resumen.append(lista, controles, resultado);
    }

    if (organigrama) {
      organigrama.replaceChildren();
      const lienzo = el('div', 'flujo-lienzo');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'flujo-flechas');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      lienzo.append(svg);
      vista.elementos.svg = svg;
      vista.elementos.lienzo = lienzo;

      const grupos = agruparOrganigrama(modelo);
      if (grupos.god) {
        const cima = el('div', 'flujo-cima');
        cima.append(crearNodo(grupos.god));
        lienzo.append(cima);
      }
      const deptos = el('div', 'flujo-deptos');
      for (const d of grupos.departamentos) {
        const caja = el('section', 'flujo-depto');
        caja.dataset.depto = d.depto;
        caja.setAttribute('aria-label', `Departamento de ${NOMBRES_DEPTO[d.depto] || d.depto}`);
        const cabecera = el('div', 'flujo-depto-cabecera');
        const titulo = el('h4', 'flujo-depto-nombre');
        const icono = el('span', null, ICONOS_DEPTO[d.depto] || '•');
        icono.setAttribute('aria-hidden', 'true');
        titulo.append(icono, document.createTextNode(` ${NOMBRES_DEPTO[d.depto] || d.depto}`));
        const aviso = el('p', 'flujo-depto-aviso');
        aviso.hidden = true;
        const fichas = el('div', 'flujo-fichas');
        cabecera.append(titulo, aviso, fichas);
        caja.append(cabecera);
        vista.elementos.deptos[d.depto] = { caja, cabecera, aviso, fichas, cantidad: 0 };
        const miembros = el('div', 'flujo-miembros');
        if (d.jefe) miembros.append(crearNodo(d.jefe));
        for (const id of d.especialistas) miembros.append(crearNodo(id));
        caja.append(miembros);
        deptos.append(caja);
      }
      lienzo.append(deptos);
      organigrama.append(lienzo);
    }

    if (slots) slots.replaceChildren();
    if (delegaciones) {
      delegaciones.replaceChildren();
      delegaciones.hidden = true;
    }
    if (timeline) {
      timeline.replaceChildren();
      timeline.setAttribute('aria-live', 'polite');
      const lista = el('ol', 'flujo-linea');
      timeline.append(lista);
      vista.elementos.linea = lista;
    }
  }

  function crearNodo(id) {
    const datos = vista.modelo.nodos[id];
    const nodo = el('div', `flujo-nodo flujo-rol-${datos.rol}`);
    nodo.dataset.id = id;
    const icono = el('span', 'flujo-nodo-icono', datos.rol === 'god' ? '👑' : ICONOS_DEPTO[datos.depto] || '•');
    icono.setAttribute('aria-hidden', 'true');
    const nombre = el('span', 'flujo-nodo-nombre', datos.nombre);
    const rol = el('span', 'flujo-nodo-rol', datos.rol);
    const estado = el('span', 'flujo-nodo-estado');
    const fichas = el('div', 'flujo-fichas');
    nodo.append(icono, nombre, rol, estado, fichas);
    vista.elementos.nodos[id] = { nodo, estado, fichas, cantidad: 0 };
    return nodo;
  }

  function actualizarNodos() {
    const modelo = vista.modelo;
    const ahora = Date.now();
    for (const [id, refs] of Object.entries(vista.elementos.nodos)) {
      const e = estadoNodo(modelo, id);
      refs.nodo.className = `flujo-nodo flujo-rol-${modelo.nodos[id].rol} flujo-${e.estado}`;
      if ((vista.destacados.get(id) || 0) > ahora) refs.nodo.classList.add('flujo-destacado');
      refs.estado.textContent = `${ICONOS_ESTADO[e.estado] || ''} ${e.etiqueta}`;
      refs.nodo.setAttribute('aria-label', `${modelo.nodos[id].nombre}: ${e.etiqueta}`);
      const artefactos = modelo.nodos[id].artefactos;
      if (artefactos.length !== refs.cantidad) {
        refs.fichas.replaceChildren(...artefactos.map(fichaArtefacto));
        refs.cantidad = artefactos.length;
      }
    }
    for (const [depto, refs] of Object.entries(vista.elementos.deptos)) {
      const datos = modelo.deptos[depto];
      refs.cabecera.classList.toggle('flujo-destacado', (vista.destacados.get(`depto:${depto}`) || 0) > ahora);
      refs.aviso.hidden = !datos.ultimoMensaje;
      refs.aviso.textContent = datos.ultimoMensaje ? `Último aviso: ${datos.ultimoMensaje}` : '';
      if (datos.artefactos.length !== refs.cantidad) {
        refs.fichas.replaceChildren(...datos.artefactos.map(fichaArtefacto));
        refs.cantidad = datos.artefactos.length;
      }
    }
  }

  function destacar(quien) {
    if (!quien || quien.tipo === 'sistema') return;
    const clave = quien.tipo === 'departamento' ? `depto:${quien.id}` : quien.id;
    vista.destacados.set(clave, Date.now() + DESTACADO_MS);
    setTimeout(() => { if (vista.modelo) actualizarNodos(); }, DESTACADO_MS + 50);
  }

  function dato(lista, etiqueta, valor) {
    if (valor === null || valor === undefined || valor === '') return;
    const grupo = el('div', 'flujo-dato');
    grupo.append(el('dt', null, etiqueta), el('dd', null, valor));
    lista.append(grupo);
  }

  function actualizarResumen() {
    const lista = $('flujo-resumen-datos');
    if (!lista) return;
    const enCurso = vista.modelo.modo === 'vivo' && !(vista.modelo.trabajo && esTerminal(vista.modelo.trabajo.estado));
    const r = calcularResumen(vista.modelo, enCurso ? Date.now() : null);
    lista.replaceChildren();
    dato(lista, 'Tiempo', r.transcurridoMs === null ? null : formatoDuracion(r.transcurridoMs));
    dato(lista, 'Identidades', `${r.participaron} de ${r.identidades}`);
    dato(lista, 'Slots en uso', r.slotsMaximo ? `${r.slotsUsados} de ${r.slotsMaximo}` : String(r.slotsUsados));
    dato(lista, 'Plan', r.planVersion ? `v${r.planVersion}` : null);
    if (r.intentosVerificar > 0) {
      const devoluciones = r.devoluciones === 1 ? '1 devolución' : `${r.devoluciones} devoluciones`;
      dato(lista, 'verificar', `${r.intentosVerificar} ${r.intentosVerificar === 1 ? 'intento' : 'intentos'} · ${devoluciones}`);
    }
    dato(lista, 'Artefactos', String(r.artefactos));
    actualizarResultado();
  }

  function actualizarResultado() {
    const cont = $('flujo-resultado');
    if (!cont) return;
    const t = vista.modelo.trabajo;
    const terminado = !vista.reproductor || vista.reproductor.estado().terminado;
    cont.replaceChildren();
    // Only the mission's own results page, never another kind of link.
    if (!t || !esTerminal(t.estado) || !terminado || !/^\/resultados\//.test(t.resultado?.url || '')) return;
    const url = `${vista.apiBase}${t.resultado.url}`;
    const a = el('a', 'btn btn-primary flujo-ver-resultados', 'Ver resultados');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.addEventListener('click', (ev) => abrirEnlace(ev, url));
    cont.append(a);
  }

  function actualizarSlots() {
    const cont = vista.elementos.slots;
    if (!cont) return;
    const modelo = vista.modelo;
    const ocupantes = Object.values(modelo.nodos).filter((n) => n.slot !== null);
    const numeros = modelo.slotsMaximo
      ? Array.from({ length: modelo.slotsMaximo }, (_, i) => i + 1)
      : ocupantes.map((n) => n.slot).sort((a, b) => a - b);
    const barra = el('ol', 'flujo-slots-barra');
    for (const n of numeros) {
      const ocupante = ocupantes.find((o) => o.slot === n);
      const li = el('li', `flujo-slot ${ocupante ? 'flujo-slot-ocupado' : 'flujo-slot-libre'}`);
      li.append(el('span', 'flujo-slot-num', `Slot ${n}`), el('span', 'flujo-slot-quien', ocupante ? ocupante.nombre : 'libre'));
      barra.append(li);
    }
    cont.replaceChildren(barra);
    if (modelo.cola && modelo.cola.length) {
      const cola = el('p', 'flujo-cola');
      const texto = modelo.cola
        .map((c) => `${modelo.nodos[c.identidad]?.nombre || c.identidad}${c.desde ? ` (desde ${hora(c.desde)})` : ''}`)
        .join(', ');
      cola.textContent = `⏳ En cola (${modelo.cola.length}): ${texto}`;
      cont.append(cola);
    }
  }

  function actualizarDelegaciones() {
    const cont = vista.elementos.delegaciones;
    if (!cont) return;
    const modelo = vista.modelo;
    const items = [
      ...modelo.delegaciones.map((d) => ({ seq: d.seq, texto: `${modelo.nodos[d.de].nombre} → ${modelo.nodos[d.a].nombre} · delegó`, ts: d.ts, clase: '' })),
      ...modelo.devoluciones.map((d) => ({ seq: d.seq, texto: `${d.de ? modelo.nodos[d.de].nombre : 'Dirección'} ↩ ${NOMBRES_DEPTO[d.depto] || d.depto} · devolución de verificar`, ts: d.ts, clase: 'flujo-devolucion' }))
    ].sort((a, b) => a.seq - b.seq);
    cont.hidden = items.length === 0;
    if (!items.length) return;
    const titulo = el('h4', null, 'Flujo de delegación');
    const nota = el('p', 'flujo-nota', 'Inferido del orden de los eventos: aparece cuando el de arriba actuó justo antes de que el otro empezara a trabajar.');
    const lista = el('ol', 'flujo-delegaciones-lista');
    for (const item of items) {
      const li = el('li', item.clase);
      li.append(el('span', 'flujo-hora', hora(item.ts)), document.createTextNode(` ${item.texto}`));
      lista.append(li);
    }
    cont.replaceChildren(titulo, nota, lista);
  }

  // Own SVG: GOD → jefe, jefe → specialist, and verificar devoluciones back to
  // the department. The latest of each kind is labelled.
  function dibujarFlechas() {
    const refs = vista.elementos;
    if (!refs || !refs.svg || !refs.lienzo) return;
    const modelo = vista.modelo;
    const svg = refs.svg;
    const base = refs.lienzo.getBoundingClientRect();
    svg.setAttribute('width', String(refs.lienzo.scrollWidth));
    svg.setAttribute('height', String(refs.lienzo.scrollHeight));
    const NS = 'http://www.w3.org/2000/svg';
    const hijos = [];
    const defs = document.createElementNS(NS, 'defs');
    for (const [id, clase] of [['flujo-punta', 'flujo-punta'], ['flujo-punta-devolucion', 'flujo-punta flujo-punta-devolucion']]) {
      const marker = document.createElementNS(NS, 'marker');
      marker.setAttribute('id', id);
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '9');
      marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', '7');
      marker.setAttribute('markerHeight', '7');
      marker.setAttribute('orient', 'auto-start-reverse');
      const punta = document.createElementNS(NS, 'path');
      punta.setAttribute('d', 'M0,0 L10,5 L0,10 z');
      punta.setAttribute('class', clase);
      marker.append(punta);
      defs.append(marker);
    }
    hijos.push(defs);

    const caja = (elemento) => {
      const r = elemento.getBoundingClientRect();
      return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height };
    };
    const camino = (d, clase, marcador, etiqueta, punto) => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('class', clase);
      p.setAttribute('marker-end', `url(#${marcador})`);
      hijos.push(p);
      if (etiqueta) {
        const t = document.createElementNS(NS, 'text');
        t.setAttribute('x', String(punto.x));
        t.setAttribute('y', String(punto.y));
        t.setAttribute('class', 'flujo-flecha-texto');
        t.textContent = etiqueta;
        hijos.push(t);
      }
    };

    const pares = new Map();
    for (const d of modelo.delegaciones) pares.set(`${d.de}>${d.a}`, d);
    const ultima = modelo.delegaciones[modelo.delegaciones.length - 1];
    for (const d of pares.values()) {
      const de = refs.nodos[d.de]?.nodo;
      const a = refs.nodos[d.a]?.nodo;
      if (!de || !a) continue;
      const cd = caja(de);
      const ca = caja(a);
      const reciente = ultima && ultima.de === d.de && ultima.a === d.a;
      const clase = `flujo-flecha${reciente ? ' flujo-flecha-reciente' : ''}`;
      if (modelo.nodos[d.de].rol === 'god') {
        const x1 = cd.x + cd.w / 2;
        const y1 = cd.y + cd.h;
        const x2 = ca.x + ca.w / 2;
        const y2 = ca.y;
        const medio = (y1 + y2) / 2;
        camino(`M${x1},${y1} C${x1},${medio} ${x2},${medio} ${x2},${y2}`, clase, 'flujo-punta', reciente ? 'delegó' : null, { x: (x1 + x2) / 2 + 4, y: medio - 4 });
      } else {
        const x1 = cd.x;
        const y1 = cd.y + cd.h / 2;
        const x2 = ca.x;
        const y2 = ca.y + ca.h / 2;
        const curva = Math.min(x1, x2) - 14;
        camino(`M${x1},${y1} C${curva},${y1} ${curva},${y2} ${x2},${y2}`, clase, 'flujo-punta', reciente ? 'delegó' : null, { x: x1 + 6, y: (y1 + y2) / 2 });
      }
    }
    const godId = agruparOrganigrama(modelo).god;
    const ultimaDevolucion = modelo.devoluciones[modelo.devoluciones.length - 1];
    for (const d of modelo.devoluciones) {
      const de = refs.nodos[d.de || godId]?.nodo;
      const a = refs.deptos[d.depto]?.cabecera;
      if (!de || !a) continue;
      const cd = caja(de);
      const ca = caja(a);
      const x1 = cd.x + cd.w / 2 + 8;
      const y1 = cd.y + cd.h;
      const x2 = ca.x + ca.w / 2 + 8;
      const y2 = ca.y;
      const medio = (y1 + y2) / 2;
      camino(`M${x1},${y1} C${x1},${medio} ${x2},${medio} ${x2},${y2}`, 'flujo-flecha flujo-flecha-devolucion', 'flujo-punta-devolucion',
        d === ultimaDevolucion ? 'devolvió' : null, { x: (x1 + x2) / 2 + 4, y: medio + 12 });
    }
    svg.replaceChildren(...hijos);
  }

  let flechasPendientes = false;
  function programarFlechas() {
    if (flechasPendientes) return;
    flechasPendientes = true;
    const raf = global.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
    raf(() => {
      flechasPendientes = false;
      dibujarFlechas();
    });
  }

  // Timeline: milestones stand out; the other events fold into a details block
  // between milestones, so the timeline tells the story instead of being a log.
  function agregarALinea(e, cambios) {
    const lista = vista.elementos.linea;
    if (!lista) return;
    const quien = nombreDe(cambios.quien);
    if (cambios.hito) {
      const h = cambios.hito;
      const tipo = h.tipo === 'verificar' ? `verificar-${h.resultado}` : h.tipo;
      const li = el('li', `flujo-hito flujo-hito-${tipo}`);
      const icono = el('span', 'flujo-hito-icono', h.tipo === 'verificar' ? ICONOS_VERIFICAR[h.resultado] : ICONOS_HITO[h.tipo]);
      icono.setAttribute('aria-hidden', 'true');
      const cuerpo = el('div', 'flujo-hito-cuerpo');
      const cabeza = el('p', 'flujo-hito-cabeza');
      cabeza.append(el('span', 'flujo-hora', hora(e.ts)), el('strong', 'flujo-hito-titulo', h.titulo), el('span', 'flujo-hito-quien', quien));
      cuerpo.append(cabeza);
      if (h.detalle && h.detalle !== h.titulo) cuerpo.append(el('p', 'flujo-hito-detalle', h.detalle));
      if (cambios.artefacto) cuerpo.append(fichaArtefacto(cambios.artefacto));
      li.append(icono, cuerpo);
      lista.prepend(li);
      vista.bloqueAbierto = null;
      return;
    }
    if (!vista.bloqueAbierto) {
      const li = el('li', 'flujo-bloque');
      const detalles = el('details');
      const resumen = el('summary');
      const eventos = el('ol', 'flujo-bloque-eventos');
      detalles.append(resumen, eventos);
      li.append(detalles);
      lista.prepend(li);
      vista.bloqueAbierto = { resumen, eventos, cantidad: 0 };
    }
    const bloque = vista.bloqueAbierto;
    const item = el('li', 'flujo-evento');
    item.append(el('span', 'flujo-hora', hora(e.ts)), el('span', 'flujo-evento-quien', quien), el('span', 'flujo-evento-mensaje', e.mensaje));
    if (cambios.artefacto) item.append(fichaArtefacto(cambios.artefacto));
    bloque.eventos.append(item);
    bloque.cantidad += 1;
    bloque.resumen.textContent = `${bloque.cantidad} ${bloque.cantidad === 1 ? 'evento' : 'eventos'} · último: ${quien}: ${e.mensaje}`;
  }

  function mostrarEvento(e) {
    const cambios = aplicarEvento(vista.modelo, e);
    destacar(cambios.quien);
    agregarALinea(e, cambios);
    actualizarNodos();
    actualizarSlots();
    actualizarDelegaciones();
    actualizarResumen();
    programarFlechas();
  }

  function pasarAReproduccion() {
    if (vista.modelo.modo === 'reproduccion') return;
    vista.modelo.modo = 'reproduccion';
    vista.modelo.cola = null;
    const titulo = $('progreso')?.querySelector('h2');
    if (titulo) titulo.textContent = 'Historia de la misión';
    const spinner = $('estado-general')?.querySelector('.spinner');
    if (spinner) spinner.hidden = true;
    const mensaje = $('mensaje-estado');
    if (mensaje) mensaje.textContent = 'La misión ya terminó: se reproduce desde el primer evento.';
    vista.reproductor = crearReproductor({ aplicar: mostrarEvento, alCambiar: actualizarControles });
    construirControles();
  }

  function construirControles() {
    const cont = $('flujo-controles');
    if (!cont) return;
    cont.hidden = false;
    cont.replaceChildren();
    const grupo = el('div', 'flujo-velocidades');
    grupo.setAttribute('role', 'group');
    grupo.setAttribute('aria-label', 'Velocidad de la reproducción');
    for (const v of [1, 4]) {
      const b = el('button', 'btn btn-secondary flujo-velocidad', `${v}×`);
      b.type = 'button';
      b.dataset.velocidad = String(v);
      b.addEventListener('click', () => vista.reproductor.velocidad(v));
      grupo.append(b);
    }
    const saltar = el('button', 'btn btn-secondary', 'Saltar al final');
    saltar.type = 'button';
    saltar.id = 'flujo-saltar';
    saltar.addEventListener('click', () => vista.reproductor.saltarAlFinal());
    const progreso = el('span', 'flujo-progreso-repro');
    progreso.id = 'flujo-progreso-repro';
    cont.append(grupo, saltar, progreso);
    actualizarControles(vista.reproductor.estado());
  }

  function actualizarControles(estado) {
    const cont = $('flujo-controles');
    if (!cont) return;
    for (const b of cont.querySelectorAll('.flujo-velocidad')) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.velocidad) === estado.velocidad));
    }
    const saltar = $('flujo-saltar');
    if (saltar) saltar.disabled = estado.terminado;
    const progreso = $('flujo-progreso-repro');
    if (progreso) progreso.textContent = estado.terminado ? `Reproducción completa: ${estado.total} eventos` : `Evento ${estado.indice} de ${estado.total}`;
    if (estado.terminado) {
      const mensaje = $('mensaje-estado');
      if (mensaje) mensaje.textContent = 'Reproducción completa.';
      actualizarResultado();
    }
  }

  function reiniciar(trabajoId) {
    if (vista.reproductor) vista.reproductor.detener();
    if (vista.reloj) clearInterval(vista.reloj);
    vista.trabajoId = trabajoId;
    vista.modelo = crearModelo(undefined, 'vivo');
    vista.reproductor = null;
    vista.eventosRecibidos = 0;
    vista.destacados.clear();
    construir();
    actualizarNodos();
    actualizarSlots();
    actualizarResumen();
    // The elapsed time keeps counting while a live mission runs.
    vista.reloj = setInterval(() => {
      if (!vista.modelo || vista.modelo.modo !== 'vivo') return;
      if (vista.modelo.trabajo && esTerminal(vista.modelo.trabajo.estado)) return;
      actualizarResumen();
    }, 1000);
  }

  // Response of GET /api/trabajos/{id}/eventos?desde=<seq>&formato=json.
  function recibirEventos(respuesta) {
    if (!vista.modelo || !respuesta) return;
    const nuevos = (respuesta.eventos || []).filter((e) => typeof e.seq !== 'number' || e.seq > vista.modelo.ultimoSeq);
    if (vista.eventosRecibidos === 0 && esTerminal(respuesta.estado)) pasarAReproduccion();
    vista.eventosRecibidos += nuevos.length;
    if (!nuevos.length) return;
    if (vista.reproductor) vista.reproductor.cargar(nuevos);
    else nuevos.forEach(mostrarEvento);
  }

  // Response of GET /api/trabajos/{id}.
  function recibirTrabajo(trabajo) {
    if (!vista.modelo || !trabajo) return;
    if (vista.eventosRecibidos === 0 && esTerminal(trabajo.estado)) pasarAReproduccion();
    aplicarTrabajo(vista.modelo, trabajo);
    actualizarNodos();
    actualizarSlots();
    actualizarResumen();
  }

  function mostrarErrorApertura(mensaje) {
    const err = $('flujo-abrir-error');
    if (!err) return;
    err.textContent = mensaje || '';
    err.hidden = !mensaje;
  }

  async function abrirPorId(id) {
    if (!idValido(id)) {
      mostrarErrorApertura('El id de la misión empieza con trb_ y tiene 10 letras o números más.');
      return;
    }
    mostrarErrorApertura('');
    try {
      await vista.abrir(id);
      if (!global.deska && global.history?.replaceState) global.history.replaceState(null, '', `?trabajo=${id}`);
    } catch (e) {
      mostrarErrorApertura(e?.message || 'No se pudo abrir esa misión.');
    }
  }

  function iniciar({ apiBase = '', abrir } = {}) {
    vista.apiBase = apiBase;
    vista.abrir = abrir;
    const ejemplo = $('flujo-ejemplo');
    if (ejemplo) {
      ejemplo.addEventListener('click', async () => {
        ejemplo.disabled = true;
        mostrarErrorApertura('');
        try {
          const r = await fetch(`${vista.apiBase}/api/ejemplo`);
          if (!r.ok) throw new Error('Todavía no hay una misión de ejemplo terminada.');
          const datos = await r.json();
          await abrirPorId(datos.id);
        } catch (e) {
          mostrarErrorApertura(e?.message || 'No se pudo cargar la misión de ejemplo.');
        } finally {
          ejemplo.disabled = false;
        }
      });
    }
    const form = $('flujo-abrir-form');
    if (form) {
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        abrirPorId(($('flujo-abrir-id')?.value || '').trim());
      });
    }
    let espera = null;
    global.addEventListener?.('resize', () => {
      clearTimeout(espera);
      espera = setTimeout(programarFlechas, 100);
    });
  }

  global.ResetFlujo = { logica, iniciar, reiniciar, recibirEventos, recibirTrabajo, mostrarErrorApertura, idValido };
})(window);
