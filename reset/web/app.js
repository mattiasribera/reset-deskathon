// reset/web/app.js - Web del consumidor para Reset Enterprise
// HTML, CSS y JS sin compilar ni dependencias npm
// Dueño: Cris. Contrato: wiki/arquitectura.md §2, §4, §8

const API_BASE = window.RESET_API_BASE || '';
const RECURSOS_DEMO = [
  { id: 'demo-perfume-1', nombre: 'Perfume 1', url: 'recursos/demo-perfume-1.svg' },
  { id: 'demo-perfume-2', nombre: 'Perfume 2', url: 'recursos/demo-perfume-2.svg' },
  { id: 'demo-perfume-3', nombre: 'Perfume 3', url: 'recursos/demo-perfume-3.svg' }
];

const AGENTES = [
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

function recopilarDatos() {
  const paso1 = ['nombre', 'sector', 'pais', 'mercado', 'moneda', 'producto', 'descripcion', 'whatsapp'];
  const paso2 = ['costo_unitario', 'otros_costos_unitarios', 'tasa_comision', 'presupuesto_marketing', 'margen_objetivo'];
  paso1.forEach(k => { const v = $(k).value.trim(); if (v) datosFormulario[k] = v; });
  paso2.forEach(k => { const v = $(k).value; if (v !== '') datosFormulario[k] = parseFloat(v); });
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
    div.innerHTML = `<img src="${r.url}" alt="${r.nombre}"><div class="nombre">${r.nombre}</div>`;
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
    if (r.status === 400) return r.json().then(e => { throw { status: 400, ...e }; });
    if (r.status === 429) throw { status: 429 };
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
      const campoEl = $(e.campo.replace('.', '-'));
      const errEl = $(`err-${e.campo.replace('.', '-')}`);
      if (campoEl) campoEl.classList.add('error');
      if (errEl) errEl.textContent = e.mensaje || 'Valor inválido';
      errDiv.textContent = `Error en ${e.campo}: ${e.mensaje}`;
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
  renderTarjetasAgentes();
}

function renderTarjetasAgentes() {
  const cont = $('tarjetas-agentes');
  cont.innerHTML = '';
  AGENTES.forEach(a => {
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

function agregarEventoTimeline(evento) {
  const cont = $('timeline');
  const div = document.createElement('div');
  div.className = 'evento';
  const fecha = new Date(evento.ts);
  const hora = fecha.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  div.innerHTML = `
    <span class="hora">${hora}</span>
    <span class="agente">${evento.agente}</span>
    <span class="mensaje">${escapeHtml(evento.mensaje)}</span>
  `;
  cont.insertBefore(div, cont.firstChild);
}

function escapeHtml(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
        agregarEventoTimeline(e);
      });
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

  $('form-paso-3').addEventListener('submit', e => {
    e.preventDefault();
    enviarFormulario();
  });

  // Form paso 3 no existe como form, usamos el botón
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