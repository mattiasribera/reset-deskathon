// reset/web/app.js - Web del consumidor para Reset Enterprise
// HTML, CSS y JS sin compilar ni dependencias npm
// Dueño: Cris. Contrato: wiki/arquitectura.md §2, §4, §8, §9, §10, §11

const API_BASE = window.RESET_API_BASE || '';
const RECURSOS_DEMO = [
  { id: 'demo-perfume-1', nombre: 'Perfume 1', url: 'recursos/demo-perfume-1.svg' },
  { id: 'demo-perfume-2', nombre: 'Perfume 2', url: 'recursos/demo-perfume-2.svg' },
  { id: 'demo-perfume-3', nombre: 'Perfume 3', url: 'recursos/demo-perfume-3.svg' }
];

const ESTADOS_TERMINALES = ['listo', 'error', 'cancelado'];
const RE_EMPRESA = /^emp_[a-z0-9]{10}$/;
const CAMPOS_PORCENTAJE = ['tasa_comision', 'margen_objetivo'];

let trabajoId = null;
let empresaId = '';
let ultimoSeq = 0;
let pollingInterval = null;
let cronometroInterval = null;
let misionInicioMs = null;
let pollingEnCurso = false;
let pasoActual = 1;
let slotsData = { usados: 0, maximo: 8, ocupantes: [] };
let planVersion = null;
let ejemploUrlTemporal = '';
let ejemploEnCurso = false;
const datosFormulario = {};
// The mission was opened by ?trabajo= or the example button: show its history
// in flujo.js instead of leaving for the results page.
let trabajoPorUrl = false;
const eventosRecibidos = [];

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
  // The Deska panel embeds Reset pages instead of leaving (panel/abrir-en-panel.js).
  if (typeof window.RESET_ABRIR_ENLACE === 'function') window.RESET_ABRIR_ENLACE(url);
  else if (window.deska?.openUrl) window.deska.openUrl(url);
  else window.open(url, '_blank', 'noopener');
}

function abrirEnlaceMarkdown(evento) {
  const enlace = evento.target.closest?.('.md-cuerpo a[href]');
  if (!enlace || !(window.RESET_ABRIR_ENLACE || window.deska?.openUrl)) return;
  evento.preventDefault();
  abrirEnlace(enlace.href);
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
  else {
    const limite = window.ValidarArchivos?.MAX_RECURSOS;
    if (!Number.isInteger(limite)) {
      anunciar('No se cargó el límite de recursos; recarga la página e intenta de nuevo');
      return;
    }
    const pendientes = archivosSubidos.filter(a => a.seleccionado && !a.id && !a.error).length;
    if (actuales.length + pendientes + archivosReservados >= limite) {
      anunciar(`Máximo ${limite} recursos por campaña, contando la galería de ejemplo`);
      return;
    }
    actuales.push(id);
  }
  const seleccionado = idx < 0;
  el.classList.toggle('seleccionado', seleccionado);
  el.setAttribute('aria-pressed', String(seleccionado));
  $('recursos-seleccionados').value = JSON.stringify(actuales);
}

// ── Material para tu campaña: subida, vista previa y selección ─────────────
// La validación vive en validacion-archivos.js (la misma librería que las
// pruebas de Node). El servidor vuelve a validar todo: aquí solo se filtra
// lo evidente y se muestran las vistas previas locales.
const archivosSubidos = [];
let archivosReservados = 0;
let contadorClave = 0;
let focoAnteriorVisor = null;

function anunciar(mensaje) {
  const el = $('anuncio-archivos');
  if (el) el.textContent = mensaje;
}

function agregarIdSeleccionado(id) {
  const actuales = JSON.parse($('recursos-seleccionados').value || '[]');
  if (!actuales.includes(id)) {
    actuales.push(id);
    $('recursos-seleccionados').value = JSON.stringify(actuales);
  }
}

function quitarIdSeleccionado(id) {
  const actuales = JSON.parse($('recursos-seleccionados').value || '[]');
  const i = actuales.indexOf(id);
  if (i >= 0) {
    actuales.splice(i, 1);
    $('recursos-seleccionados').value = JSON.stringify(actuales);
  }
}

function etiquetaEstado(entrada) {
  if (entrada.error) return 'Error';
  if (entrada.estado === 'validando') return 'Revisando…';
  if (entrada.estado === 'subiendo') return 'Subiendo…';
  if (entrada.clase === 'documento') return 'Incluido en el pedido';
  return entrada.seleccionado ? 'En la campaña' : 'Sin incluir';
}

function metadatos(entrada) {
  const punto = entrada.nombre.lastIndexOf('.');
  const ext = punto >= 0 ? entrada.nombre.slice(punto + 1).toUpperCase() : 'Archivo';
  const V = window.ValidarArchivos;
  return `${ext} · ${V ? V.formatearBytes(entrada.tamano) : entrada.tamano + ' B'}`;
}

/** Crea la entrada local de un archivo: valida tipo por bytes y tamaño, y
 *  prepara la vista previa (object URL para imagen/pdf, HTML sanitizado para md). */
async function crearEntrada(file) {
  const V = window.ValidarArchivos;
  const nombre = V.sanearNombre(file.name);
  const entrada = {
    clave: `arch_${++contadorClave}`,
    nombre: nombre || String(file.name || ''),
    tamano: file.size,
    clase: 'imagen',
    estado: 'validando',
    seleccionado: true,
    objectUrl: null,
    htmlMd: null,
    error: null,
    id: null,
    url: null,
    file
  };
  if (!nombre) {
    entrada.error = 'El archivo no tiene un nombre válido';
    return entrada;
  }
  let tipo = null;
  try {
    const cabecera = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
    tipo = V.detectarTipo(cabecera);
  } catch { tipo = null; }
  if (!tipo) {
    entrada.error = 'Tipo no permitido: solo jpg, png, webp, md o pdf';
    return entrada;
  }
  if (file.size > V.limiteDe(tipo)) {
    entrada.error = `Supera el límite de ${V.formatearBytes(V.limiteDe(tipo))}`;
    return entrada;
  }
  if (tipo === 'imagen') {
    entrada.objectUrl = URL.createObjectURL(file);
  } else {
    entrada.clase = 'documento';
    if (tipo === 'pdf') {
      entrada.objectUrl = URL.createObjectURL(file);
    } else {
      try { entrada.htmlMd = V.renderMarkdownSeguro(await file.text()); } catch { entrada.htmlMd = '<p>No se pudo leer el contenido.</p>'; }
    }
  }
  return entrada;
}

async function subirEntrada(entrada) {
  entrada.estado = 'subiendo';
  renderMaterial();
  try {
    const form = new FormData();
    form.append('archivo', entrada.file, entrada.nombre);
    const respuesta = await fetch(`${API_BASE}/api/recursos`, { method: 'POST', body: form });
    const cuerpo = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      const mensaje = (cuerpo && cuerpo.error && cuerpo.error.mensaje) || `No se pudo subir (HTTP ${respuesta.status})`;
      throw new Error(mensaje);
    }
    entrada.id = cuerpo.id;
    entrada.url = cuerpo.url;
    entrada.estado = 'listo';
    agregarIdSeleccionado(entrada.id);
    anunciar(`${entrada.nombre}: subido y listo`);
  } catch (e) {
    entrada.estado = 'error';
    entrada.error = (e && e.message) || 'No se pudo subir';
    anunciar(`No se pudo subir ${entrada.nombre}: ${entrada.error}`);
  }
  renderMaterial();
}

function hayArchivosPendientes() {
  return archivosReservados > 0
    || archivosSubidos.some((a) => a.estado === 'subiendo' || a.estado === 'validando');
}

async function agregarArchivos(lista) {
  const V = window.ValidarArchivos;
  if (!V) { anunciar('No se cargó el validador de archivos; recarga la página e intenta de nuevo'); return; }
  if (!Number.isInteger(V.MAX_RECURSOS)) {
    anunciar('No se cargó el límite de recursos; recarga la página e intenta de nuevo');
    return;
  }
  const archivos = Array.from(lista || []);
  if (!archivos.length) return;
  const aceptados = [];
  const recursosActuales = JSON.parse($('recursos-seleccionados').value || '[]').length
    + archivosSubidos.filter(a => a.seleccionado && !a.id && !a.error).length
    + archivosReservados;
  const archivosActuales = archivosSubidos.length + archivosReservados;
  for (const file of archivos) {
    if (archivosActuales + aceptados.length >= V.MAX_ARCHIVOS) {
      anunciar(`Máximo ${V.MAX_ARCHIVOS} archivos por campaña; ${file.name} no se agregó`);
      continue;
    }
    if (recursosActuales + aceptados.length >= V.MAX_RECURSOS) {
      anunciar(`Máximo ${V.MAX_RECURSOS} recursos por campaña, contando la galería de ejemplo; ${file.name} no se agregó`);
      continue;
    }
    const nombre = V.sanearNombre(file.name);
    if (archivosSubidos.some((a) => a.nombre === nombre && a.tamano === file.size)) {
      anunciar(`${file.name} ya está agregado`);
      continue;
    }
    aceptados.push(file);
    archivosReservados++;
  }
  for (const file of aceptados) {
    let entrada;
    try {
      entrada = await crearEntrada(file);
    } finally {
      archivosReservados--;
    }
    archivosSubidos.push(entrada);
    renderMaterial();
    if (entrada.error) {
      anunciar(`${entrada.nombre}: ${entrada.error}`);
      continue;
    }
    await subirEntrada(entrada);
  }
}

function quitarArchivo(entrada) {
  if (entrada.estado === 'subiendo' || entrada.estado === 'validando') {
    anunciar('Espera a que termine la subida antes de quitar este archivo');
    return;
  }
  if (entrada.id) quitarIdSeleccionado(entrada.id);
  if (entrada.objectUrl) URL.revokeObjectURL(entrada.objectUrl);
  const i = archivosSubidos.indexOf(entrada);
  if (i >= 0) archivosSubidos.splice(i, 1);
  anunciar(`${entrada.nombre} quitado`);
  renderMaterial();
}

function quitarTodos() {
  if (hayArchivosPendientes()) {
    anunciar('Espera a que terminen de revisarse y subirse tus archivos antes de quitarlos');
    return;
  }
  for (const entrada of archivosSubidos) {
    if (entrada.id) quitarIdSeleccionado(entrada.id);
    if (entrada.objectUrl) URL.revokeObjectURL(entrada.objectUrl);
  }
  archivosSubidos.length = 0;
  anunciar('Se quitaron todos los archivos subidos');
  renderMaterial();
}

function alternarSeleccionSubida(entrada) {
  if (entrada.estado !== 'listo' || entrada.clase !== 'imagen') return;
  entrada.seleccionado = !entrada.seleccionado;
  if (entrada.seleccionado) agregarIdSeleccionado(entrada.id);
  else quitarIdSeleccionado(entrada.id);
  anunciar(entrada.seleccionado ? `${entrada.nombre} incluida en la campaña` : `${entrada.nombre} sin incluir`);
  renderMaterial();
}

function abrirVisor(entrada) {
  const visor = $('visor-material');
  if (!visor || !entrada.objectUrl) return;
  focoAnteriorVisor = document.activeElement;
  $('visor-titulo').textContent = entrada.nombre;
  const cuerpo = $('visor-cuerpo');
  if (entrada.nombre.toLowerCase().endsWith('.pdf')) {
    cuerpo.innerHTML = `<iframe src="${escapeHtml(entrada.objectUrl)}" title="Vista previa de ${escapeHtml(entrada.nombre)}"></iframe>`;
  } else {
    cuerpo.innerHTML = `<img src="${escapeHtml(entrada.objectUrl)}" alt="Vista previa de ${escapeHtml(entrada.nombre)}">`;
  }
  visor.hidden = false;
  document.body.classList.add('visor-abierto');
  $('visor-cerrar').focus();
}

function cerrarVisor() {
  const visor = $('visor-material');
  if (!visor || visor.hidden) return;
  visor.hidden = true;
  $('visor-cuerpo').innerHTML = '';
  document.body.classList.remove('visor-abierto');
  if (focoAnteriorVisor && focoAnteriorVisor.focus) focoAnteriorVisor.focus();
  focoAnteriorVisor = null;
}

function renderGaleriaSubidas() {
  const cont = $('galeria-subidas');
  const imagenes = archivosSubidos.filter((a) => a.clase === 'imagen');
  cont.hidden = imagenes.length === 0;
  cont.innerHTML = imagenes.map((entrada) => {
    const vista = entrada.objectUrl
      ? `<img src="${escapeHtml(entrada.objectUrl)}" alt="${escapeHtml(entrada.nombre)}">`
      : '<div class="item-subida-fantasma" aria-hidden="true"></div>';
    const acciones = [];
    if (!entrada.error && entrada.estado === 'listo') {
      acciones.push(`<button type="button" class="enlace-accion" data-accion="ver" data-clave="${entrada.clave}">Ver</button>`);
      acciones.push(`<button type="button" class="enlace-accion" aria-pressed="${entrada.seleccionado}" data-accion="alternar" data-clave="${entrada.clave}">${entrada.seleccionado ? 'Quitar de la campaña' : 'Incluir en la campaña'}</button>`);
    }
    const quitarDeshabilitado = entrada.estado === 'subiendo' || entrada.estado === 'validando' ? ' disabled' : '';
    acciones.push(`<button type="button" class="enlace-accion" data-accion="quitar" data-clave="${entrada.clave}"${quitarDeshabilitado}>Quitar</button>`);
    return `<figure class="item-subida${entrada.seleccionado && !entrada.error ? ' seleccionado' : ''}" data-clave="${entrada.clave}">
      ${vista}
      <figcaption>
        <span class="nombre">${escapeHtml(entrada.nombre)}</span>
        <span class="meta">${escapeHtml(etiquetaEstado(entrada))} · ${escapeHtml(metadatos(entrada))}</span>
        ${entrada.error ? `<span class="error-archivo">${escapeHtml(entrada.error)}</span>` : ''}
        <span class="acciones-archivo">${acciones.join('')}</span>
      </figcaption>
    </figure>`;
  }).join('');
  cont.querySelectorAll('[data-accion]').forEach((boton) => {
    boton.addEventListener('click', () => {
      const entrada = archivosSubidos.find((a) => a.clave === boton.dataset.clave);
      if (!entrada) return;
      if (boton.dataset.accion === 'ver') abrirVisor(entrada);
      else if (boton.dataset.accion === 'alternar') alternarSeleccionSubida(entrada);
      else quitarArchivo(entrada);
    });
  });
}

function renderListaDocumentos() {
  const cont = $('lista-documentos');
  const docs = archivosSubidos.filter((a) => a.clase === 'documento');
  cont.innerHTML = docs.map((entrada) => {
    const esPdf = entrada.nombre.toLowerCase().endsWith('.pdf');
    const icono = esPdf ? 'PDF' : 'MD';
    const vistaPrevias = esPdf && entrada.objectUrl
      ? `<button type="button" class="enlace-accion" data-accion="ver" data-clave="${entrada.clave}">Ver</button>`
      : !esPdf && entrada.htmlMd
        ? `<details class="md-detalle"><summary>Ver contenido</summary><div class="md-cuerpo">${entrada.htmlMd}</div></details>`
        : '';
    return `<div class="doc-fila${entrada.error ? ' con-error' : ''}" data-clave="${entrada.clave}">
      <span class="doc-icono" aria-hidden="true">${icono}</span>
      <div class="doc-cuerpo">
        <span class="nombre">${escapeHtml(entrada.nombre)}</span>
        <span class="meta">${escapeHtml(etiquetaEstado(entrada))} · ${escapeHtml(metadatos(entrada))}</span>
        ${entrada.error ? `<span class="error-archivo">${escapeHtml(entrada.error)}</span>` : ''}
        ${vistaPrevias}
      </div>
      <div class="doc-acciones">
        <button type="button" class="enlace-accion" data-accion="quitar" data-clave="${entrada.clave}"${entrada.estado === 'subiendo' || entrada.estado === 'validando' ? ' disabled' : ''}>Quitar</button>
      </div>
    </div>`;
  }).join('');
  cont.querySelectorAll('[data-accion]').forEach((boton) => {
    boton.addEventListener('click', () => {
      const entrada = archivosSubidos.find((a) => a.clave === boton.dataset.clave);
      if (!entrada) return;
      if (boton.dataset.accion === 'ver') abrirVisor(entrada);
      else quitarArchivo(entrada);
    });
  });
}

function renderMaterial() {
  renderGaleriaSubidas();
  renderListaDocumentos();
  $('docs-vacio').hidden = archivosSubidos.some((a) => a.clase === 'documento');
  $('acciones-archivos').hidden = archivosSubidos.length === 0;
  const btnQuitarTodos = $('btn-quitar-todos');
  if (btnQuitarTodos) btnQuitarTodos.disabled = hayArchivosPendientes();
}

function inicializarMaterial() {
  const zona = $('zona-soltar');
  const entradaArchivos = $('entrada-archivos');
  $('lista-documentos').addEventListener('click', abrirEnlaceMarkdown);
  $('btn-elegir').addEventListener('click', () => entradaArchivos.click());
  zona.addEventListener('click', (e) => { if (e.target === zona || e.target.classList.contains('dropzone-titulo') || e.target.classList.contains('dropzone-ayuda')) entradaArchivos.click(); });
  entradaArchivos.addEventListener('change', () => {
    agregarArchivos(entradaArchivos.files);
    entradaArchivos.value = '';
  });
  ['dragenter', 'dragover'].forEach((tipo) => {
    zona.addEventListener(tipo, (e) => { e.preventDefault(); zona.classList.add('arrastre'); });
  });
  zona.addEventListener('dragleave', (e) => {
    if (!zona.contains(e.relatedTarget)) zona.classList.remove('arrastre');
  });
  zona.addEventListener('drop', (e) => {
    e.preventDefault();
    zona.classList.remove('arrastre');
    if (e.dataTransfer && e.dataTransfer.files) agregarArchivos(e.dataTransfer.files);
  });
  // Si el archivo se suelta fuera de la zona, el navegador no debe navegar a él.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  $('visor-cerrar').addEventListener('click', cerrarVisor);
  $('visor-material').addEventListener('click', (e) => { if (e.target === $('visor-material')) cerrarVisor(); });
  document.addEventListener('keydown', (e) => {
    const visor = $('visor-material');
    if (!visor || visor.hidden) return;
    if (e.key === 'Escape') { cerrarVisor(); return; }
    if (e.key !== 'Tab') return;
    const focos = Array.from(visor.querySelectorAll('button:not([disabled]), iframe, [href], [tabindex]:not([tabindex="-1"])'));
    if (!focos.length) { e.preventDefault(); return; }
    const primero = focos[0];
    const ultimo = focos[focos.length - 1];
    if (e.shiftKey && document.activeElement === primero) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primero.focus();
    }
  });
  $('btn-quitar-todos').addEventListener('click', quitarTodos);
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
  if (hayArchivosPendientes()) {
    anunciar('Espera a que terminen de subirse tus archivos antes de enviar');
    return;
  }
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
    misionInicioMs = Date.now();
    slotsData = { usados: 0, maximo: 8, ocupantes: [] };
    eventosRecibidos.length = 0;
    $('timeline').innerHTML = '';
    mostrarProgreso();
    iniciarCronometro();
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
  // flujo.js draws the org chart, slots, delegation, milestones, timeline and summary.
  window.ResetFlujo?.reiniciar(trabajoId);
}

// Opens an existing mission by id (?trabajo=<id> or the example button).
async function abrirTrabajo(id) {
  const respuesta = await fetch(`${API_BASE}/api/trabajos/${encodeURIComponent(id)}`);
  if (respuesta.status === 404) throw new Error('No encontramos esa misión.');
  if (!respuesta.ok) throw new Error('No se pudo abrir esa misión. Intenta de nuevo.');
  const detalle = await respuesta.json();
  trabajoId = detalle.id;
  trabajoPorUrl = true;
  ultimoSeq = 0;
  eventosRecibidos.length = 0;
  mostrarProgreso();
  window.ResetFlujo?.recibirTrabajo(detalle);
  iniciarPolling();
}

function escapeHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatearTiempoTranscurrido(ms) {
  const totalSegundos = Math.max(0, Math.floor(ms / 1000));
  const minutos = Math.floor(totalSegundos / 60);
  const segundos = totalSegundos % 60;
  return `${String(minutos).padStart(2, '0')}m ${String(segundos).padStart(2, '0')}s`;
}

function actualizarCronometro() {
  const el = $('tiempo-transcurrido');
  if (!el || !misionInicioMs) return;
  el.textContent = `Tiempo transcurrido: ${formatearTiempoTranscurrido(Date.now() - misionInicioMs)}`;
}

function iniciarCronometro() {
  detenerCronometro();
  if (!misionInicioMs) misionInicioMs = Date.now();
  actualizarCronometro();
  cronometroInterval = setInterval(actualizarCronometro, 1000);
}

function detenerCronometro() {
  if (cronometroInterval) {
    clearInterval(cronometroInterval);
    cronometroInterval = null;
  }
}

function iniciarPolling() {
  if (pollingInterval) clearInterval(pollingInterval);
  pollingInterval = setInterval(pollEventos, 2000);
  pollEventos();
}

function obtenerFaseReal(detalle) {
  const estado = detalle?.estado;
  if (estado === 'listo') return 'Tu paquete está listo; abriendo resultados';
  if (estado === 'error') return 'La misión terminó con incidencias; abriendo el detalle';
  if (estado === 'cancelado') return 'La misión fue cancelada; abriendo el detalle';
  if (estado === 'revision') return 'Revisando la calidad del paquete final';

  const entregables = new Set(
    Array.isArray(detalle?.entregables) ? detalle.entregables.map(e => e?.tipo).filter(Boolean) : []
  );
  const ultimoEvento = eventosRecibidos.length ? eventosRecibidos[eventosRecibidos.length - 1] : null;
  const ocupantes = Array.isArray(slotsData.ocupantes) ? slotsData.ocupantes : [];

  const hayActividad = (claves) =>
    ocupantes.some(o => claves.includes(o.identidad)) ||
    (ultimoEvento && (claves.includes(ultimoEvento.identidad) || claves.includes(ultimoEvento.agente)));

  if (hayActividad(['revisor'])) return 'Revisando la calidad del paquete final';
  if (hayActividad(['tecnologia', 'jefe-tecnologia', 'generador-landing']) || (entregables.has('video') && !entregables.has('landing'))) {
    return 'Armando la página';
  }
  if (hayActividad(['creativo', 'jefe-creatividad', 'productor-audiovisual']) || (entregables.has('finanzas') && !entregables.has('video'))) {
    return 'Grabando el anuncio';
  }
  if (hayActividad(['finanzas', 'jefe-finanzas', 'especialista-precios']) || (entregables.has('investigacion') && !entregables.has('finanzas'))) {
    return 'Calculando precio';
  }
  if (hayActividad(['mercado', 'jefe-mercado', 'investigador-mercado'])) {
    return 'Investigando competidores';
  }
  if (hayActividad(['god', 'ceo'])) {
    return 'Organizando el plan de trabajo';
  }

  if (entregables.has('landing')) return 'Revisando el paquete final';
  if (estado === 'trabajando') return 'El equipo está ejecutando tu campaña';
  return 'Pedido recibido; asignando el equipo';
}

function aplicarSlots(slots) {
  if (!slots || typeof slots !== 'object') return;
  slotsData = {
    usados: Number.isFinite(slots.usados) ? slots.usados : 0,
    maximo: Number.isInteger(slots.maximo) ? slots.maximo : 8,
    ocupantes: Array.isArray(slots.ocupantes) ? slots.ocupantes : []
  };
}

function aplicarDetalleTrabajo(detalle, eventosPayload = null) {
  if (detalle?.creado) {
    const ts = Date.parse(detalle.creado);
    if (Number.isFinite(ts)) {
      misionInicioMs = ts;
      actualizarCronometro();
    }
  }
  // Respaldo automático: usa slots de /eventos si llegan, o de GET /api/trabajos/{id}.
  if (eventosPayload?.slots && typeof eventosPayload.slots === 'object') {
    aplicarSlots(eventosPayload.slots);
  } else if (detalle?.slots && typeof detalle.slots === 'object') {
    aplicarSlots(detalle.slots);
  }
  if (eventosPayload?.plan_version !== undefined && eventosPayload.plan_version !== null) {
    planVersion = eventosPayload.plan_version;
  } else if (detalle?.plan_version !== undefined && detalle.plan_version !== null) {
    planVersion = detalle.plan_version;
  }
  const fase = obtenerFaseReal(detalle);
  $('mensaje-estado').textContent = `${fase}${planVersion ? ` · Plan v${planVersion}` : ''}`;
}

async function pollEventos() {
  if (!trabajoId || pollingEnCurso) return;
  pollingEnCurso = true;
  try {
    const [respuestaDetalle, respuestaEventos] = await Promise.all([
      fetch(`${API_BASE}/api/trabajos/${encodeURIComponent(trabajoId)}`),
      fetch(`${API_BASE}/api/trabajos/${encodeURIComponent(trabajoId)}/eventos?desde=${ultimoSeq}&formato=json`)
    ]);
    if (!respuestaDetalle.ok && !respuestaEventos.ok) return;

    const detalle = respuestaDetalle.ok ? await respuestaDetalle.json() : null;
    const eventos = respuestaEventos.ok ? await respuestaEventos.json() : null;

    if (eventos && Array.isArray(eventos.eventos)) {
      eventos.eventos.forEach(evento => {
        ultimoSeq = Math.max(ultimoSeq, Number(evento.seq) || 0);
        eventosRecibidos.push(evento);
      });
    }
    aplicarDetalleTrabajo(detalle, eventos);
    // flujo.js runs after the phase text so its replay message is not overwritten.
    if (eventos) window.ResetFlujo?.recibirEventos(eventos);
    if (detalle) window.ResetFlujo?.recibirTrabajo(detalle);

    const estadoActual = eventos?.estado || detalle?.estado;
    if (ESTADOS_TERMINALES.includes(estadoActual)) {
      clearInterval(pollingInterval);
      pollingInterval = null;
      detenerCronometro();
      if (!trabajoPorUrl) await cargarResultado(detalle);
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
  inicializarMaterial();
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
  window.addEventListener('beforeunload', detenerCronometro);

  window.ResetFlujo?.iniciar({ apiBase: API_BASE, abrir: abrirTrabajo });
  const trabajoUrl = new URLSearchParams(window.location.search).get('trabajo');
  if (trabajoUrl) {
    if (window.ResetFlujo && !window.ResetFlujo.idValido(trabajoUrl)) {
      window.ResetFlujo.mostrarErrorApertura('El id de la misión en la dirección no es válido.');
    } else {
      abrirTrabajo(trabajoUrl).catch(error => window.ResetFlujo?.mostrarErrorApertura(error.message));
    }
  }
});

// Para compatibilidad con Deska: exponer API base
window.RESET_API_BASE = API_BASE;
