// reset/web/app.js - Web del consumidor para Reset Enterprise
// HTML, CSS y JS sin compilar ni dependencias npm
// Dueño: Cris. Contrato: wiki/arquitectura.md §2, §4, §8, §9, §10, §11

const API_BASE = window.RESET_API_BASE || '';
const RECURSOS_DEMO = [
  { id: 'demo-perfume-1', nombre: 'Perfume 1', url: 'recursos/demo-perfume-1.svg' },
  { id: 'demo-perfume-2', nombre: 'Perfume 2', url: 'recursos/demo-perfume-2.svg' },
  { id: 'demo-perfume-3', nombre: 'Perfume 3', url: 'recursos/demo-perfume-3.svg' }
];

// 9 identidades v2 (arquitectura §9)
const IDENTIDADES = [
  { key: 'god', nombre: 'GOD', depto: 'Dirección', rol: 'god', agente: 'ceo', icono: '👑', orden: 1 },
  { key: 'jefe-mercado', nombre: 'Jefe Mercado', depto: 'Mercado', rol: 'jefe', agente: 'mercado', icono: '🎯', orden: 2 },
  { key: 'investigador-mercado', nombre: 'Investigador', depto: 'Mercado', rol: 'especialista', agente: 'mercado', icono: '🔍', orden: 3 },
  { key: 'jefe-finanzas', nombre: 'Jefe Finanzas', depto: 'Finanzas', rol: 'jefe', agente: 'finanzas', icono: '📊', orden: 4 },
  { key: 'especialista-precios', nombre: 'Especialista Precios', depto: 'Finanzas', rol: 'especialista', agente: 'finanzas', icono: '💰', orden: 5 },
  { key: 'jefe-creatividad', nombre: 'Jefe Creatividad', depto: 'Creatividad', rol: 'jefe', agente: 'creativo', icono: '🎨', orden: 6 },
  { key: 'productor-audiovisual', nombre: 'Productor', depto: 'Creatividad', rol: 'especialista', agente: 'creativo', icono: '🎬', orden: 7 },
  { key: 'jefe-tecnologia', nombre: 'Jefe Tecnología', depto: 'Tecnología', rol: 'jefe', agente: 'tecnologia', icono: '⚙️', orden: 8 },
  { key: 'generador-landing', nombre: 'Generador Landing', depto: 'Tecnología', rol: 'especialista', agente: 'tecnologia', icono: '🌐', orden: 9 }
];

// Compatibilidad v1: 6 tarjetas por departamento
const AGENTES_V1 = [
  { key: 'ceo', nombre: 'Dirección', icono: '👑', orden: 1 },
  { key: 'mercado', nombre: 'Mercado', icono: '🔍', orden: 2 },
  { key: 'finanzas', nombre: 'Finanzas', icono: '💰', orden: 3 },
  { key: 'creativo', nombre: 'Creativo', icono: '🎬', orden: 4 },
  { key: 'tecnologia', nombre: 'Tecnología', icono: '🌐', orden: 5 },
  { key: 'revisor', nombre: 'Auditoría', icono: '✅', orden: 6 }
];

let trabajoId = null;
let ultimoSeq = 0;
let pollingInterval = null;
let pasoActual = 1;
const datosFormulario = {};
let slotsData = { usados: 0, maximo: 8, ocupantes: [] };
let planVersion = 1;

function $(id) { return document.getElementById(id); }

function mostrarPaso(n) {
  document.querySelectorAll('.paso').forEach(p => p.classList.remove('activo'));
  const paso = $(`paso-${n}`);
  if (paso) paso.classList.add('activo');
  pasoActual = n;
}

function validarPaso1() {
  const campos = ['nombre', 'sector', 'pais', 'mercado', 'moneda', 'producto'];
  let valido = true;
  campos.forEach(c => {
    const el = $(c);
    const err = $(`err-${c}`);
    if (!el.value.trim()) {
      el.classList.add('error');
      if (err) err.textContent = 'Este campo es obligatorio';
      valido = false;
    } else {
      el.classList.remove('error');
      if (err) err.textContent = '';
    }
  });
  const wa = $('whatsapp');
  if (wa.value && !/^\+?[0-9]{8,15}$/.test(wa.value)) {
    wa.classList.add('error');
    $('err-whatsapp').textContent = 'Formato: +59170000000';
    valido = false;
  }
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
  campos.forEach(c => {
    const el = $(c.id);
    const err = $(`err-${c.id}`);
    const v = parseFloat(el.value);
    if (isNaN(v) || v < c.min || (c.max && v > c.max)) {
      el.classList.add('error');
      if (err) err.textContent = `Valor inválido (${c.min}${c.max ? '-' + c.max : '+'})`;
      valido = false;
    } else {
      el.classList.remove('error');
      if (err) err.textContent = '';
    }
  });
  const tc = $('tasa_comision');
  if (tc.value) {
    const v = parseFloat(tc.value);
    if (isNaN(v) || v < 0 || v >= 100) {
      tc.classList.add('error');
      $('err-tasa_comision').textContent = '0-99%';
      valido = false;
    } else {
      tc.classList.remove('error');
      $('err-tasa_comision').textContent = '';
    }
  }
  return valido;
}

// Builds the request as the contract expects it (reset/contratos/esquemas.mjs,
// validarPedido): business fields under `negocio`, money fields under
// `finanzas`, and the two percentages as fractions (40% -> 0.40).
const CAMPOS_PORCENTAJE = ['tasa_comision', 'margen_objetivo'];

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
}

function abrirEnlace(url) {
  if (window.deska?.openUrl) {
    window.deska.openUrl(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function renderGaleria() {
  const cont = $('galeria-recursos');
  cont.innerHTML = '';
  RECURSOS_DEMO.forEach(r => {
    const div = document.createElement('div');
    div.className = 'item-recurso';
    div.dataset.id = r.id;
    div.innerHTML = `<img src="${escapeHtml(r.url)}" alt="${escapeHtml(r.nombre)}"><div class="nombre">${escapeHtml(r.nombre)}</div>`;
    div.addEventListener('click', () => toggleRecurso(r.id, div));
    cont.appendChild(div);
  });
}

function toggleRecurso(id, el) {
  const actuales = JSON.parse($('recursos-seleccionados').value || '[]');
  const idx = actuales.indexOf(id);
  if (idx >= 0) {
    actuales.splice(idx, 1);
    el.classList.remove('seleccionado');
  } else {
    actuales.push(id);
    el.classList.add('seleccionado');
  }
  $('recursos-seleccionados').value = JSON.stringify(actuales);
}

function enviarFormulario() {
  recopilarDatos();
  const btn = $('btn-enviar');
  const errDiv = $('error-enviar');
  btn.disabled = true;
  btn.textContent = 'Enviando...';
  errDiv.style.display = 'none';

  fetch(`${API_BASE}/api/trabajos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(datosFormulario)
  })
  .then(r => {
    // The gate answers {error: {codigo, mensaje, campo}}; campo is a contract path (finanzas.margen_objetivo).
    if (r.status === 400) return r.json().then(b => { throw { status: 400, ...(b.error || b) }; });
    if (r.status === 429) throw { status: 429 };
    // 503: the agents or their model are down; the gate says which in mensaje.
    if (r.status === 503) return r.json().then(b => { throw { status: 503, ...(b.error || b) }; }, () => { throw { status: 503 }; });
    if (!r.ok) throw { status: r.status };
    return r.json();
  })
  .then(data => {
    trabajoId = data.id;
    mostrarProgreso();
    iniciarPolling();
  })
  .catch(e => {
    btn.disabled = false;
    btn.textContent = 'Preparar mi campaña';
    if (e.status === 400 && e.campo) {
      const id = e.campo.replace(/^(negocio|finanzas)\./, '');
      const campoEl = $(id);
      const errEl = $(`err-${id}`);
      if (campoEl) campoEl.classList.add('error');
      if (errEl) errEl.textContent = e.mensaje || 'Valor inválido';
      errDiv.textContent = `Error en ${e.campo}: ${e.mensaje}`;
      errDiv.style.display = 'block';
    } else if (e.status === 503) {
      errDiv.textContent = e.mensaje || 'El equipo de agentes no está disponible; prueba en unos minutos';
      errDiv.style.display = 'block';
    } else if (e.status === 429) {
      errDiv.textContent = 'Hay muchas campañas en curso, intenta en unos minutos';
      errDiv.style.display = 'block';
    } else {
      errDiv.textContent = 'Error de conexión. Intenta de nuevo.';
      errDiv.style.display = 'block';
    }
  });
}

function mostrarProgreso() {
  document.querySelectorAll('.paso').forEach(p => p.style.display = 'none');
  $('progreso').style.display = 'block';
  renderOrganigrama();
  renderSlotsBar();
  renderTarjetasAgentesV1();
}

function renderOrganigrama() {
  const cont = $('organigrama');
  if (!cont) return;
  cont.innerHTML = '';
  
  // GOD
  const god = IDENTIDADES.find(i => i.key === 'god');
  const godDiv = crearNodoOrganigrama(god, true);
  cont.appendChild(godDiv);
  
  // 4 departamentos
  const departamentos = [
    { jefe: 'jefe-mercado', especialista: 'investigador-mercado' },
    { jefe: 'jefe-finanzas', especialista: 'especialista-precios' },
    { jefe: 'jefe-creatividad', especialista: 'productor-audiovisual' },
    { jefe: 'jefe-tecnologia', especialista: 'generador-landing' }
  ];
  
  const deptosCont = document.createElement('div');
  deptosCont.className = 'organigrama-deptos';
  departamentos.forEach(d => {
    const jefe = IDENTIDADES.find(i => i.key === d.jefe);
    const esp = IDENTIDADES.find(i => i.key === d.especialista);
    const deptoDiv = document.createElement('div');
    deptoDiv.className = 'organigrama-depto';
    deptoDiv.appendChild(crearNodoOrganigrama(jefe, false));
    deptoDiv.appendChild(crearNodoOrganigrama(esp, false));
    deptosCont.appendChild(deptoDiv);
  });
  cont.appendChild(deptosCont);
}

function crearNodoOrganigrama(idt, esGod) {
  const div = document.createElement('div');
  div.className = 'nodo-organigrama';
  div.id = `nodo-${idt.key}`;
  div.dataset.key = idt.key;
  const slot = slotsData.ocupantes.find(o => o.identidad === idt.key);
  const slotNum = slot ? slot.slot : null;
  div.innerHTML = `
    <div class="icono">${idt.icono}</div>
    <div class="nombre">${idt.nombre}</div>
    <div class="depto">${idt.depto}</div>
    <div class="estado">${slotNum ? `slot ${escapeHtml(slotNum)}` : 'dormido'}</div>
    ${slotNum ? `<div class="slot-badge">Slot ${escapeHtml(slotNum)}</div>` : ''}
  `;
  return div;
}

function renderSlotsBar() {
  const cont = $('slots-bar');
  if (!cont) return;
  cont.innerHTML = '';
  for (let i = 1; i <= 8; i++) {
    const ocupante = slotsData.ocupantes.find(o => o.slot === i);
    const div = document.createElement('div');
    div.className = `slot ${ocupante ? 'ocupado' : 'libre'}`;
    div.dataset.slot = i;
    if (ocupante) {
      const idt = IDENTIDADES.find(i => i.key === ocupante.identidad);
      div.innerHTML = `
        <div class="slot-num">${i}</div>
        <div class="slot-agente">${escapeHtml(idt ? idt.icono + ' ' + idt.nombre : ocupante.identidad)}</div>
        <div class="slot-rol">${escapeHtml(ocupante.rol)}</div>
      `;
    } else {
      div.innerHTML = `<div class="slot-num">${i}</div><div class="slot-vacio">libre</div>`;
    }
    cont.appendChild(div);
  }
  // Indicador 9 agentes, 8 slots
  const info = document.createElement('div');
  info.className = 'slots-info';
  info.textContent = `9 identidades · 8 slots máximos · Usados: ${slotsData.usados}`;
  cont.appendChild(info);
}

function renderTarjetasAgentesV1() {
  const cont = $('tarjetas-agentes');
  if (!cont) return;
  cont.innerHTML = '';
  AGENTES_V1.forEach(a => {
    const div = document.createElement('div');
    div.className = 'tarjeta-agente';
    div.id = `tarjeta-${a.key}`;
    div.innerHTML = `
      <div class="icono">${a.icono}</div>
      <div class="nombre">${a.nombre}</div>
      <div class="estado">esperando</div>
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
  const nodo = $(`nodo-${key}`);
  if (!nodo) return;
  const slot = slotsData.ocupantes.find(o => o.identidad === key);
  const slotNum = slot ? slot.slot : null;
  const estadoEl = nodo.querySelector('.estado');
  const badge = nodo.querySelector('.slot-badge');
  if (estadoEl) estadoEl.textContent = slotNum ? `slot ${slotNum}` : (evento.estado === 'trabajando' ? 'trabajando' : evento.estado);
  if (badge) badge.remove();
  if (slotNum) {
    const span = document.createElement('div');
    span.className = 'slot-badge';
    span.textContent = `Slot ${slotNum}`;
    nodo.appendChild(span);
  }
  nodo.classList.remove('trabajando', 'listo', 'error', 'dormido');
  if (evento.estado === 'trabajando') nodo.classList.add('trabajando');
  else if (evento.estado === 'listo') nodo.classList.add('listo');
  else if (evento.estado === 'error') nodo.classList.add('error');
  else nodo.classList.add('dormido');
}

function actualizarSlotsBar() {
  renderSlotsBar();
}

function agregarEventoTimeline(evento) {
  const cont = $('timeline');
  if (!cont) return;
  const div = document.createElement('div');
  div.className = 'evento';
  const fecha = new Date(evento.ts);
  const hora = fecha.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  
  // Detectar evento de plan (v2+)
  const esPlan = evento.mensaje && evento.mensaje.startsWith('Plan v');
  if (esPlan) div.classList.add('evento-plan');
  
  div.innerHTML = `
    <span class="hora">${escapeHtml(hora)}</span>
    <span class="agente">${escapeHtml(evento.identidad || evento.agente)}</span>
    <span class="mensaje">${escapeHtml(evento.mensaje)}</span>
  `;
  cont.insertBefore(div, cont.firstChild);
}

function escapeHtml(t) {
  return String(t)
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

async function pollEventos() {
  if (!trabajoId) return;
  try {
    const r = await fetch(`${API_BASE}/api/trabajos/${trabajoId}/eventos?desde=${ultimoSeq}&formato=json`);
    if (!r.ok) return;
    const data = await r.json();
    if (data.eventos && data.eventos.length > 0) {
      data.eventos.forEach(e => {
        ultimoSeq = e.seq;
        actualizarTarjeta(e.agente, e.estado, e.mensaje);
        actualizarOrganigrama(e);
        agregarEventoTimeline(e);
      });
      actualizarSlotsBar();
    }
    // Actualizar slots y plan_version si vienen en la respuesta
    if (data.slots) {
      slotsData = data.slots;
      actualizarSlotsBar();
    }
    if (data.plan_version) {
      planVersion = data.plan_version;
    }
    if (data.estado === 'listo' || data.estado === 'error' || data.estado === 'cancelado') {
      clearInterval(pollingInterval);
      await cargarResultado();
    }
  } catch (e) {
    console.error('Polling error:', e);
  }
}

async function cargarResultado() {
  if (!trabajoId) return;
  try {
    const r = await fetch(`${API_BASE}/api/trabajos/${trabajoId}`);
    if (!r.ok) throw new Error('No se pudo cargar resultado');
    const data = await r.json();
    window.location.href = `${API_BASE}/resultados/${trabajoId}/`;
  } catch (e) {
    console.error('Error cargando resultado:', e);
    $('mensaje-estado').textContent = 'Error cargando resultados';
  }
}

// Inicialización
document.addEventListener('DOMContentLoaded', () => {
  renderGaleria();

  $('form-paso-1').addEventListener('submit', e => {
    e.preventDefault();
    if (validarPaso1()) mostrarPaso(2);
  });

  $('form-paso-2').addEventListener('submit', e => {
    e.preventDefault();
    if (validarPaso2()) mostrarPaso(3);
  });

  $('volver-1').addEventListener('click', () => mostrarPaso(1));
  $('volver-2').addEventListener('click', () => mostrarPaso(2));

  // Paso 3 is not a <form> in index.html: wrap it in one so the submit button works.
  const form3 = document.createElement('form');
  form3.id = 'form-paso-3';
  const paso3 = $('paso-3');
  while (paso3.firstChild) form3.appendChild(paso3.firstChild);
  paso3.appendChild(form3);
  form3.addEventListener('submit', e => {
    e.preventDefault();
    enviarFormulario();
  });
});

// Para compatibilidad con Deska: exponer API base
window.RESET_API_BASE = API_BASE;
