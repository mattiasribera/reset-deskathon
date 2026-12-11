// reset/web/app.js - Web del consumidor para Reset Enterprise
// HTML, CSS y JS sin compilar ni dependencias npm
// Dueño: Cris. Contrato: wiki/arquitectura.md §2, §4, §8, §9, §10, §11

const API_BASE = window.RESET_API_BASE || '';
const RECURSOS_DEMO = [
  { id: 'demo-perfume-1', nombre: 'Perfume 1', url: 'recursos/demo-perfume-1.jpg' },
  { id: 'demo-perfume-2', nombre: 'Perfume 2', url: 'recursos/demo-perfume-2.jpg' },
  { id: 'demo-perfume-3', nombre: 'Perfume 3', url: 'recursos/demo-perfume-3.jpg' }
];

// 9 identidades v2 (arquitectura §9)
const IDENTIDADES = [
  { key: 'god', nombre: 'GOD', depto: 'Dirección', rol: 'god', agente: 'ceo', icono: 'G', orden: 1 },
  { key: 'jefe-mercado', nombre: 'Jefe Mercado', depto: 'Mercado', rol: 'jefe', agente: 'mercado', icono: 'JM', orden: 2 },
  { key: 'investigador-mercado', nombre: 'Investigador', depto: 'Mercado', rol: 'especialista', agente: 'mercado', icono: 'IM', orden: 3 },
  { key: 'jefe-finanzas', nombre: 'Jefe Finanzas', depto: 'Finanzas', rol: 'jefe', agente: 'finanzas', icono: 'JF', orden: 4 },
  { key: 'especialista-precios', nombre: 'Especialista Precios', depto: 'Finanzas', rol: 'especialista', agente: 'finanzas', icono: 'EP', orden: 5 },
  { key: 'jefe-creatividad', nombre: 'Jefe Creatividad', depto: 'Creatividad', rol: 'jefe', agente: 'creativo', icono: 'JC', orden: 6 },
  { key: 'productor-audiovisual', nombre: 'Productor', depto: 'Creatividad', rol: 'especialista', agente: 'creativo', icono: 'PA', orden: 7 },
  { key: 'jefe-tecnologia', nombre: 'Jefe Tecnología', depto: 'Tecnología', rol: 'jefe', agente: 'tecnologia', icono: 'JT', orden: 8 },
  { key: 'generador-landing', nombre: 'Generador Landing', depto: 'Tecnología', rol: 'especialista', agente: 'tecnologia', icono: 'GL', orden: 9 }
];

// Compatibilidad v1: 6 tarjetas por departamento
const AGENTES_V1 = [
  { key: 'ceo', nombre: 'Dirección', icono: 'D', orden: 1 },
  { key: 'mercado', nombre: 'Mercado', icono: 'M', orden: 2 },
  { key: 'finanzas', nombre: 'Finanzas', icono: 'F', orden: 3 },
  { key: 'creativo', nombre: 'Creativo', icono: 'C', orden: 4 },
  { key: 'tecnologia', nombre: 'Tecnología', icono: 'T', orden: 5 },
  { key: 'revisor', nombre: 'Auditoría', icono: 'R', orden: 6 }
];

const ESTADOS_TERMINALES = ['listo', 'error', 'cancelado'];
const RE_EMPRESA = /^emp_[a-z0-9]{10}$/;
const CAMPOS_PORCENTAJE = ['tasa_comision', 'margen_objetivo'];

let trabajoId = null;
let empresaId = '';
let ultimoSeq = 0;
let pollingInterval = null;
let pollingEnCurso = false;
let pasoActual = 1;
let slotsData = { usados: 0, maximo: 8, ocupantes: [] };
let planVersion = null;
let ejemploUrlTemporal = '';
let ejemploEnCurso = false;
const datosFormulario = {};
const estadosIdentidades = new Map();

function $(id) { return document.getElementById(id); }

function actualizarIndicadorPasos(n) {
  document.querySelectorAll('[data-paso-indicador]').forEach(item => {
    const numero = Number(item.dataset.pasoIndicador);
    item.classList.toggle('activo', numero === n);
    item.classList.toggle('completado', numero < n);
    if (numero === n) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
}

function mostrarPaso(n) {
  const destino = n === 4 ? $('progreso') : $(`paso-${n}`);
  if (!destino) return;
  const actual = document.querySelector('.paso.activo');
  if (actual === destino) {
    actualizarIndicadorPasos(n);
    return;
  }

  document.querySelectorAll('.paso').forEach(paso => {
    paso.classList.remove('activo');
    paso.style.display = 'none';
    paso.setAttribute('aria-hidden', 'true');
  });

  // La clase reinicia una única transición de entrada, sin porcentajes ni progreso ficticio.
  destino.style.display = 'block';
  destino.setAttribute('aria-hidden', 'false');
  void destino.offsetWidth;
  destino.classList.add('activo');
  pasoActual = n;
  actualizarIndicadorPasos(n);
}

function marcarErrorCampo(id, mensaje) {
  const campo = $(id);
  const error = $(`err-${id}`);
  if (campo) campo.classList.toggle('error', Boolean(mensaje));
  if (error) error.textContent = mensaje || '';
}

function validarPaso1() {
  const campos = ['nombre', 'sector', 'pais', 'mercado', 'moneda', 'producto'];
  let valido = true;
  campos.forEach(campo => {
    const el = $(campo);
    const invalido = !el.value.trim();
    marcarErrorCampo(campo, invalido ? 'Este campo es obligatorio' : '');
    if (invalido) valido = false;
  });

  const wa = $('whatsapp');
  const waInvalido = Boolean(wa.value) && !/^\+?[0-9]{8,15}$/.test(wa.value);
  marcarErrorCampo('whatsapp', waInvalido ? 'Formato: +59170000000' : '');
  if (waInvalido) valido = false;

  const empresa = $('empresa_id').value.trim();
  const empresaInvalida = Boolean(empresa) && !RE_EMPRESA.test(empresa);
  marcarErrorCampo('empresa_id', empresaInvalida ? 'Usa el código con formato emp_ seguido de 10 letras o números.' : '');
  if (empresaInvalida) valido = false;

  return valido;
}

function validarPaso2() {
  const campos = [
    { id: 'costo_unitario', min: 0.01 },
    { id: 'otros_costos_unitarios', min: 0 },
    { id: 'presupuesto_marketing', min: 0 },
    { id: 'margen_objetivo', min: 1, max: 99 }
  ];
  let valido = true;
  campos.forEach(campo => {
    const el = $(campo.id);
    const valor = parseFloat(el.value);
    const invalido = Number.isNaN(valor) || valor < campo.min || (campo.max && valor > campo.max);
    marcarErrorCampo(campo.id, invalido ? `Valor inválido (${campo.min}${campo.max ? '-' + campo.max : '+'})` : '');
    if (invalido) valido = false;
  });

  const tc = $('tasa_comision');
  if (tc.value) {
    const valor = parseFloat(tc.value);
    const invalido = Number.isNaN(valor) || valor < 0 || valor >= 100;
    marcarErrorCampo('tasa_comision', invalido ? 'Usa un valor entre 0 y menos de 100%.' : '');
    if (invalido) valido = false;
  } else {
    marcarErrorCampo('tasa_comision', '');
  }
  return valido;
}

// Construye el pedido con la forma del contrato. Los porcentajes viajan como fracciones.
function recopilarDatos() {
  const paso1 = ['nombre', 'sector', 'pais', 'mercado', 'moneda', 'producto', 'descripcion', 'whatsapp'];
  const paso2 = ['costo_unitario', 'otros_costos_unitarios', 'tasa_comision', 'presupuesto_marketing', 'margen_objetivo'];
  const negocio = {};
  const finanzas = {};
  paso1.forEach(k => { const v = $(k).value.trim(); if (v) negocio[k] = v; });
  paso2.forEach(k => {
    const v = $(k).value;
    if (v === '') return;
    const n = parseFloat(v);
    finanzas[k] = CAMPOS_PORCENTAJE.includes(k) ? Math.round(n * 100) / 10000 : n;
  });
  for (const k of Object.keys(datosFormulario)) delete datosFormulario[k];
  datosFormulario.negocio = negocio;
  datosFormulario.finanzas = finanzas;
  const recursos = JSON.parse($('recursos-seleccionados').value || '[]');
  datosFormulario.recursos = recursos.map(r => ({ id: r }));
  datosFormulario.pedido = 'Prepara una campaña comercial para mi negocio';

  empresaId = $('empresa_id').value.trim();
  if (RE_EMPRESA.test(empresaId)) datosFormulario.empresa_id = empresaId;
}

function abrirEnlace(url) {
  if (window.deska?.openUrl) window.deska.openUrl(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

function renderGaleria() {
  const cont = $('galeria-recursos');
  cont.innerHTML = '';
  RECURSOS_DEMO.forEach(recurso => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'item-recurso';
    boton.dataset.id = recurso.id;
    boton.setAttribute('aria-pressed', 'false');
    boton.innerHTML = `<img src="${escapeHtml(recurso.url)}" alt="${escapeHtml(recurso.nombre)}"><span class="nombre">${escapeHtml(recurso.nombre)}</span>`;
    boton.addEventListener('click', () => toggleRecurso(recurso.id, boton));
    cont.appendChild(boton);
  });
}

function toggleRecurso(id, el) {
  const actuales = JSON.parse($('recursos-seleccionados').value || '[]');
  const idx = actuales.indexOf(id);
  if (idx >= 0) actuales.splice(idx, 1);
  else actuales.push(id);
  const seleccionado = idx < 0;
  el.classList.toggle('seleccionado', seleccionado);
  el.setAttribute('aria-pressed', String(seleccionado));
  $('recursos-seleccionados').value = JSON.stringify(actuales);
}

function actualizarUrlEmpresa(id) {
  if (!RE_EMPRESA.test(id) || !window.history?.replaceState) return;
  const url = new URL(window.location.href);
  url.searchParams.set('empresa_id', id);
  window.history.replaceState({}, '', url);
}

function urlPaqueteActual() {
  const base = `${API_BASE}/resultados/${encodeURIComponent(trabajoId)}/`;
  return RE_EMPRESA.test(empresaId)
    ? `${base}?empresa_id=${encodeURIComponent(empresaId)}`
    : base;
}

function formatearHora(fecha) {
  if (!fecha) return '';
  const date = new Date(fecha);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' });
}

async function cargarEjemplo(urlConocida = '') {
  if (ejemploEnCurso) return;
  ejemploEnCurso = true;
  const botones = [$('btn-ejemplo'), $('btn-ejemplo-error')].filter(Boolean);
  botones.forEach(boton => { boton.disabled = true; });
  const estado = $('estado-ejemplo');
  if (estado) {
    estado.classList.remove('error-texto');
    estado.textContent = 'Buscando una ejecución anterior terminada...';
  }

  try {
    let url = urlConocida || ejemploUrlTemporal;
    if (!url) {
      const respuesta = await fetch(`${API_BASE}/api/ejemplo`);
      const datos = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok) throw new Error(datos.error?.mensaje || 'El ejemplo todavía no está disponible.');
      url = datos.url;
    }
    if (typeof url !== 'string' || !/^\/resultados\/[^/]+\/?$/.test(url)) {
      throw new Error('El ejemplo recibido no tiene una dirección válida.');
    }
    if (estado) estado.textContent = 'Abriendo una ejecución anterior terminada...';
    window.location.assign(`${API_BASE}${url}`);
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : 'No se pudo abrir el ejemplo.';
    if (estado) {
      estado.classList.add('error-texto');
      estado.textContent = `${mensaje} Puedes preparar tu propia campaña.`;
    }
    const errorEnvio = $('error-enviar-mensaje');
    if (errorEnvio && $('error-enviar')?.style.display !== 'none') {
      errorEnvio.textContent = `${errorEnvio.textContent} ${mensaje}`;
    }
  } finally {
    ejemploEnCurso = false;
    botones.forEach(boton => { boton.disabled = false; });
  }
}

function mostrarErrorEnvio(error) {
  const errDiv = $('error-enviar');
  const mensaje = $('error-enviar-mensaje');
  const botonEjemplo = $('btn-ejemplo-error');
  botonEjemplo.style.display = 'none';
  ejemploUrlTemporal = '';

  if (error.status === 400 && error.campo) {
    const id = error.campo.replace(/^(negocio|finanzas)\./, '');
    marcarErrorCampo(id, error.mensaje || 'Valor inválido');
    mensaje.textContent = `Revisa ${error.campo}: ${error.mensaje || 'el valor no es válido'}.`;
  } else if (error.status === 503) {
    mensaje.textContent = error.mensaje || 'El equipo de agentes no está disponible; prueba en unos minutos.';
  } else if (error.status === 429) {
    const hora = formatearHora(error.en_curso_desde);
    if (hora) {
      mensaje.textContent = `Ya hay una campaña en preparación desde las ${hora}. Mientras tanto, puedes abrir una ejecución anterior terminada.`;
    } else {
      mensaje.textContent = error.mensaje || 'Ya hay una campaña en preparación. Mientras tanto, puedes ver una ejecución anterior.';
    }
    ejemploUrlTemporal = typeof error.ejemplo === 'string' ? error.ejemplo : '';
    botonEjemplo.style.display = 'inline-flex';
  } else {
    mensaje.textContent = 'No pudimos enviar el pedido. Revisa tu conexión y vuelve a intentarlo; tus datos siguen en el formulario.';
  }
  errDiv.style.display = 'block';
}

async function enviarFormulario() {
  recopilarDatos();
  const btn = $('btn-enviar');
  btn.disabled = true;
  btn.textContent = 'Enviando...';
  $('error-enviar').style.display = 'none';
  $('btn-ejemplo-error').style.display = 'none';

  try {
    const respuesta = await fetch(`${API_BASE}/api/trabajos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datosFormulario)
    });
    const cuerpo = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) throw { status: respuesta.status, ...cuerpo, ...(cuerpo.error || {}) };

    trabajoId = cuerpo.id;
    empresaId = RE_EMPRESA.test(cuerpo.empresa_id) ? cuerpo.empresa_id : empresaId;
    if (RE_EMPRESA.test(empresaId)) {
      $('empresa_id').value = empresaId;
      actualizarUrlEmpresa(empresaId);
    }
    ultimoSeq = 0;
    planVersion = null;
    slotsData = { usados: 0, maximo: 8, ocupantes: [] };
    estadosIdentidades.clear();
    $('timeline').innerHTML = '';
    mostrarProgreso();
    iniciarPolling();
  } catch (error) {
    mostrarErrorEnvio(error);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Preparar mi campaña';
  }
}

function mostrarProgreso() {
  mostrarPaso(4);
  renderOrganigrama();
  renderSlotsBar();
  renderTarjetasAgentesV1();
}

function renderOrganigrama() {
  const cont = $('organigrama');
  if (!cont) return;
  cont.innerHTML = '';

  const god = IDENTIDADES.find(i => i.key === 'god');
  cont.appendChild(crearNodoOrganigrama(god, true));

  const departamentos = [
    { jefe: 'jefe-mercado', especialista: 'investigador-mercado' },
    { jefe: 'jefe-finanzas', especialista: 'especialista-precios' },
    { jefe: 'jefe-creatividad', especialista: 'productor-audiovisual' },
    { jefe: 'jefe-tecnologia', especialista: 'generador-landing' }
  ];

  const deptosCont = document.createElement('div');
  deptosCont.className = 'organigrama-deptos';
  departamentos.forEach(departamento => {
    const jefe = IDENTIDADES.find(i => i.key === departamento.jefe);
    const especialista = IDENTIDADES.find(i => i.key === departamento.especialista);
    const deptoDiv = document.createElement('div');
    deptoDiv.className = 'organigrama-depto';
    deptoDiv.appendChild(crearNodoOrganigrama(jefe, false));
    deptoDiv.appendChild(crearNodoOrganigrama(especialista, false));
    deptosCont.appendChild(deptoDiv);
  });
  cont.appendChild(deptosCont);
  renderEstadosOrganigrama();
}

function crearNodoOrganigrama(identidad) {
  const div = document.createElement('div');
  div.className = 'nodo-organigrama registrado';
  div.id = `nodo-${identidad.key}`;
  div.dataset.key = identidad.key;
  div.dataset.estado = 'registrado';
  div.innerHTML = `
    <div class="icono" aria-hidden="true">${escapeHtml(identidad.icono)}</div>
    <div class="nombre">${escapeHtml(identidad.nombre)}</div>
    <div class="depto">${escapeHtml(identidad.depto)}</div>
    <div class="estado">registrado</div>
  `;
  return div;
}

function estadoDeIdentidad(key) {
  const ocupante = slotsData.ocupantes.find(o => o.identidad === key);
  if (ocupante) return { texto: 'trabajando', clase: 'trabajando', slot: ocupante.slot };

  const evento = estadosIdentidades.get(key);
  if (!evento) return { texto: 'registrado', clase: 'registrado', slot: null };
  const mensaje = String(evento.mensaje || '').toLowerCase();
  const esperaSlot = /cola|slot|lugar de trabajo/.test(mensaje) && /espera|pendiente|libre|disponible/.test(mensaje);

  if (evento.estado === 'listo') return { texto: 'terminó', clase: 'termino', slot: null };
  if (evento.estado === 'error') return { texto: 'terminó', clase: 'error', slot: null };
  if (esperaSlot) return { texto: 'en cola', clase: 'en-cola', slot: null };
  if (evento.estado === 'trabajando') {
    return Number.isInteger(evento.slot)
      ? { texto: 'esperando', clase: 'esperando', slot: null }
      : { texto: 'en cola', clase: 'en-cola', slot: null };
  }
  return { texto: 'esperando', clase: 'esperando', slot: null };
}

function renderEstadosOrganigrama() {
  IDENTIDADES.forEach(identidad => {
    const nodo = $(`nodo-${identidad.key}`);
    if (!nodo) return;
    const estado = estadoDeIdentidad(identidad.key);
    nodo.classList.remove('registrado', 'en-cola', 'trabajando', 'esperando', 'termino', 'error');
    nodo.classList.add(estado.clase);
    nodo.dataset.estado = estado.texto;
    const estadoEl = nodo.querySelector('.estado');
    if (estadoEl) estadoEl.textContent = estado.texto;
    nodo.querySelector('.slot-badge')?.remove();
    if (estado.slot) {
      const badge = document.createElement('div');
      badge.className = 'slot-badge';
      badge.textContent = `Slot ${estado.slot}`;
      nodo.appendChild(badge);
    }
  });
}

function renderSlotsBar() {
  const cont = $('slots-bar');
  if (!cont) return;
  cont.innerHTML = '';
  const maximo = Number.isInteger(slotsData.maximo) ? slotsData.maximo : 8;
  for (let i = 1; i <= maximo; i++) {
    const ocupante = slotsData.ocupantes.find(o => o.slot === i);
    const div = document.createElement('div');
    div.className = `slot ${ocupante ? 'ocupado' : 'libre'}`;
    div.dataset.slot = i;
    if (ocupante) {
      const identidad = IDENTIDADES.find(item => item.key === ocupante.identidad);
      div.innerHTML = `
        <div class="slot-num">${i}</div>
        <div class="slot-agente">${escapeHtml(identidad ? identidad.nombre : ocupante.identidad)}</div>
        <div class="slot-rol">${escapeHtml(ocupante.rol || '')}</div>
      `;
    } else {
      div.innerHTML = `<div class="slot-num">${i}</div><div class="slot-vacio">libre</div>`;
    }
    cont.appendChild(div);
  }
  const info = document.createElement('div');
  info.className = 'slots-info';
  info.textContent = `${IDENTIDADES.length} identidades registradas · ${slotsData.usados} de ${maximo} slots en uso`;
  cont.appendChild(info);
}

function renderTarjetasAgentesV1() {
  const cont = $('tarjetas-agentes');
  if (!cont) return;
  cont.innerHTML = '';
  AGENTES_V1.forEach(agente => {
    const div = document.createElement('div');
    div.className = 'tarjeta-agente';
    div.id = `tarjeta-${agente.key}`;
    div.innerHTML = `
      <div class="icono" aria-hidden="true">${escapeHtml(agente.icono)}</div>
      <div class="nombre">${escapeHtml(agente.nombre)}</div>
      <div class="estado">registrado</div>
    `;
    cont.appendChild(div);
  });
}

function actualizarTarjeta(agenteKey, estado, mensaje) {
  const tarjeta = $(`tarjeta-${agenteKey}`);
  if (!tarjeta) return;
  tarjeta.classList.remove('trabajando', 'listo', 'error');
  if (estado === 'trabajando') tarjeta.classList.add('trabajando');
  else if (estado === 'listo') tarjeta.classList.add('listo');
  else if (estado === 'error') tarjeta.classList.add('error');
  const estadoEl = tarjeta.querySelector('.estado');
  if (estadoEl) estadoEl.textContent = mensaje || estado;
}

function actualizarOrganigrama(evento) {
  const key = evento.identidad || evento.agente;
  if (!IDENTIDADES.some(identidad => identidad.key === key)) return;
  estadosIdentidades.set(key, evento);
  renderEstadosOrganigrama();
}

function actualizarSlotsBar() {
  renderSlotsBar();
  renderEstadosOrganigrama();
}

function agregarEventoTimeline(evento) {
  const cont = $('timeline');
  if (!cont) return;
  const div = document.createElement('div');
  const fecha = new Date(evento.ts);
  const hora = Number.isNaN(fecha.getTime()) ? '' : fecha.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  div.className = `evento${String(evento.mensaje || '').startsWith('Plan v') ? ' evento-plan' : ''}`;
  div.innerHTML = `
    <span class="hora">${escapeHtml(hora)}</span>
    <span class="agente">${escapeHtml(evento.identidad || evento.agente)}</span>
    <span class="mensaje">${escapeHtml(evento.mensaje)}</span>
  `;
  cont.insertBefore(div, cont.firstChild);
}

function escapeHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function iniciarPolling() {
  if (pollingInterval) clearInterval(pollingInterval);
  pollingInterval = setInterval(pollEventos, 2000);
  pollEventos();
}

function aplicarDetalleTrabajo(detalle) {
  // slots y plan_version pertenecen al GET de detalle, nunca al contrato de /eventos.
  if (detalle.slots && typeof detalle.slots === 'object') {
    slotsData = {
      usados: Number.isFinite(detalle.slots.usados) ? detalle.slots.usados : 0,
      maximo: Number.isInteger(detalle.slots.maximo) ? detalle.slots.maximo : 8,
      ocupantes: Array.isArray(detalle.slots.ocupantes) ? detalle.slots.ocupantes : []
    };
    actualizarSlotsBar();
  }
  if (detalle.plan_version !== undefined && detalle.plan_version !== null) {
    planVersion = detalle.plan_version;
  }
  const nombresEstado = {
    pendiente: 'Pedido recibido; esperando el inicio del equipo',
    trabajando: 'El equipo está trabajando en tu campaña',
    revision: 'Revisando los entregables antes de publicarlos',
    listo: 'Tu paquete está listo; abriendo resultados',
    error: 'La misión terminó con incidencias; abriendo el detalle',
    cancelado: 'La misión fue cancelada; abriendo el detalle'
  };
  const estado = nombresEstado[detalle.estado] || 'Siguiendo la ejecución real de tu campaña';
  $('mensaje-estado').textContent = `${estado}${planVersion ? ` · Plan v${escapeHtml(planVersion)}` : ''}`;
}

async function pollEventos() {
  if (!trabajoId || pollingEnCurso) return;
  pollingEnCurso = true;
  try {
    const [respuestaDetalle, respuestaEventos] = await Promise.all([
      fetch(`${API_BASE}/api/trabajos/${encodeURIComponent(trabajoId)}`),
      fetch(`${API_BASE}/api/trabajos/${encodeURIComponent(trabajoId)}/eventos?desde=${ultimoSeq}&formato=json`)
    ]);
    if (!respuestaDetalle.ok || !respuestaEventos.ok) return;

    const [detalle, eventos] = await Promise.all([respuestaDetalle.json(), respuestaEventos.json()]);
    aplicarDetalleTrabajo(detalle);

    if (Array.isArray(eventos.eventos)) {
      eventos.eventos.forEach(evento => {
        ultimoSeq = Math.max(ultimoSeq, Number(evento.seq) || 0);
        actualizarTarjeta(evento.agente, evento.estado, evento.mensaje);
        actualizarOrganigrama(evento);
        agregarEventoTimeline(evento);
      });
    }
    if (ESTADOS_TERMINALES.includes(eventos.estado || detalle.estado)) {
      clearInterval(pollingInterval);
      pollingInterval = null;
      await cargarResultado(detalle);
    }
  } catch {
    $('mensaje-estado').textContent = 'Se interrumpió la actualización; reintentando sin perder el último evento recibido...';
  } finally {
    pollingEnCurso = false;
  }
}

async function cargarResultado(detalleConocido = null) {
  if (!trabajoId) return;
  try {
    const detalle = detalleConocido || await fetch(`${API_BASE}/api/trabajos/${encodeURIComponent(trabajoId)}`).then(respuesta => {
      if (!respuesta.ok) throw new Error('No se pudo cargar el resultado');
      return respuesta.json();
    });
    if (!empresaId && RE_EMPRESA.test(detalle.empresa_id)) empresaId = detalle.empresa_id;
    window.location.assign(urlPaqueteActual());
  } catch {
    $('mensaje-estado').textContent = 'El paquete está terminado, pero no pudimos abrirlo. Vuelve a intentarlo en unos segundos.';
  }
}

function inicializarEmpresa() {
  const params = new URLSearchParams(window.location.search);
  const desdeUrl = params.get('empresa_id') || params.get('emp') || '';
  if (RE_EMPRESA.test(desdeUrl)) {
    empresaId = desdeUrl;
    $('empresa_id').value = desdeUrl;
  }
}

// Inicialización
document.addEventListener('DOMContentLoaded', () => {
  inicializarEmpresa();
  renderGaleria();
  actualizarIndicadorPasos(1);
  document.querySelectorAll('.paso:not(.activo)').forEach(paso => paso.setAttribute('aria-hidden', 'true'));

  $('form-paso-1').addEventListener('submit', evento => {
    evento.preventDefault();
    if (validarPaso1()) mostrarPaso(2);
  });

  $('form-paso-2').addEventListener('submit', evento => {
    evento.preventDefault();
    if (validarPaso2()) mostrarPaso(3);
  });

  $('form-paso-3').addEventListener('submit', evento => {
    evento.preventDefault();
    enviarFormulario();
  });

  $('volver-1').addEventListener('click', () => mostrarPaso(1));
  $('volver-2').addEventListener('click', () => mostrarPaso(2));
  $('btn-ejemplo').addEventListener('click', () => cargarEjemplo());
  $('btn-ejemplo-error').addEventListener('click', () => cargarEjemplo(ejemploUrlTemporal));
});

// Para compatibilidad con Deska: exponer API base
window.RESET_API_BASE = API_BASE;
