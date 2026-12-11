// reset/web/whatsapp.js - Interfaz WhatsApp Business para Reset Enterprise
// HTML, CSS y JS sin compilar ni dependencias npm
// Dueño: Cris. Motor: Baileys (@whiskeysockets/baileys)

const API_WA = 'http://localhost:3090';

let socketEstado = null;
let pollingEstado = null;
let productoEditando = null;

function $(id) { return document.getElementById(id); }

function escapeHtml(t) {
  return String(t ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ===== NAVEGACIÓN ENTRE BLOQUES =====
function mostrarBloque(n) {
  document.querySelectorAll('.bloque').forEach(b => b.style.display = 'none');
  document.querySelectorAll('.navegacion-bloques button').forEach(btn => {
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-secondary');
    btn.removeAttribute('aria-current');
  });
  const bloque = $(`bloque-${n === 1 ? 'conexion' : n === 2 ? 'catalogo' : 'prueba'}`);
  const btn = $(`nav-${n}`);
  if (bloque) bloque.style.display = 'block';
  if (btn) {
    btn.classList.remove('btn-secondary');
    btn.classList.add('btn-primary');
    btn.setAttribute('aria-current', 'true');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  // Navegación
  [1, 2, 3].forEach(n => {
    $(`nav-${n}`).addEventListener('click', () => mostrarBloque(n));
  });

  // Inicializar
  cargarEstadoInicial();
  iniciarPollingEstado();

  // Formularios
  $('form-conexion').addEventListener('submit', e => e.preventDefault());
  $('btn-generar-qr').addEventListener('click', generarQR);
  $('btn-desconectar').addEventListener('click', desconectar);
  $('form-catalogo').addEventListener('submit', guardarCatalogo);
  $('btn-agregar-producto').addEventListener('click', () => abrirModalProducto());
  $('btn-importar-mision').addEventListener('click', importarDeMision);
  $('activo-switch').addEventListener('change', () => {});

  // Simulador
  $('form-simulador').addEventListener('submit', simularMensaje);
  $('btn-limpiar-chat').addEventListener('click', limpiarChat);
});

async function apiGet(path) {
  return fetchWA(path);
}

async function apiPost(path, body) {
  return fetchWAPost(path, body);
}

// ===== ESTADO Y POLLING =====
async function cargarEstadoInicial() {
  try {
    const estado = await apiGet('/api/wa/estado');
    actualizarUIEstado(estado);
    if (estado.config) poblarFormularioCatalogo(estado.config);
  } catch (e) {
    console.warn('No se pudo cargar estado inicial:', e);
    $('estado-servidor').textContent = 'Servidor apagado (ejecuta `npm start` en `reset/whatsapp`)';
    $('estado-servidor').className = 'badge error';
  }
}

function iniciarPollingEstado() {
  if (pollingEstado) clearInterval(pollingEstado);
  pollingEstado = setInterval(async () => {
    try {
      const estado = await apiGet('/api/wa/estado');
      actualizarUIEstado(estado);
    } catch (e) {
      if ($('estado-servidor').textContent !== 'Servidor apagado (ejecuta `npm start` en `reset/whatsapp`)') {
        $('estado-servidor').textContent = 'Servidor apagado (ejecuta `npm start` en `reset/whatsapp`)';
        $('estado-servidor').className = 'badge error';
      }
    }
  }, 3000);
}

function actualizarUIEstado(estado) {
  const badge = $('estado-servidor');
  const qrContenedor = $('qr-contenedor');
  const qrImagen = $('qr-imagen');
  const qrEstado = $('qr-estado');
  const conectadoInfo = $('conectado-info');
  const numeroConectado = $('numero-conectado');
  const btnGenerar = $('btn-generar-qr');
  const btnDesconectar = $('btn-desconectar');
  const textoBtnQR = $('texto-btn-qr');
  const qrEstadoEl = $('qr-estado');
  let qrImg = qrImagen.querySelector('img');
  if (!qrImg) {
    qrImg = document.createElement('img');
    qrImg.alt = 'Código QR para WhatsApp';
    qrImg.hidden = true;
    qrImagen.appendChild(qrImg);
  }
  const qrDataUrl = typeof estado.qrDataUrl === 'string' && estado.qrDataUrl.startsWith('data:image/')
    ? estado.qrDataUrl
    : '';
  qrImg.hidden = !qrDataUrl;
  qrImg.style.display = qrDataUrl ? 'block' : 'none';
  if (qrDataUrl) qrImg.src = qrDataUrl;
  else qrImg.removeAttribute('src');

  switch (estado.estado) {
    case 'desconectado':
      badge.textContent = 'Servidor activo — Listo para vincular WhatsApp';
      badge.className = 'badge esperando';
      qrContenedor.style.display = 'none';
      conectadoInfo.style.display = 'none';
      btnGenerar.style.display = 'inline-flex';
      btnDesconectar.style.display = 'none';
      $('texto-btn-qr').textContent = 'Generar código QR';
      break;
    case 'esperando_qr':
      badge.textContent = 'Esperando QR';
      badge.className = 'badge esperando';
      qrContenedor.style.display = 'block';
      conectadoInfo.style.display = 'none';
      $('btn-generar-qr').style.display = 'none';
      $('btn-desconectar').style.display = 'inline-flex';
      if (qrDataUrl) {
        $('qr-estado').textContent = 'Escanea con tu celular';
        $('qr-estado').className = 'qr-estado esperando';
      } else {
        $('qr-estado').textContent = 'Esperando código QR...';
        $('qr-estado').className = 'qr-estado esperando';
      }
      break;
    case 'conectado':
      badge.textContent = 'Conectado';
      badge.className = 'badge conectado';
      $('qr-contenedor').style.display = 'none';
      $('conectado-info').style.display = 'block';
      $('btn-generar-qr').style.display = 'none';
      $('btn-desconectar').style.display = 'inline-flex';
      $('numero-conectado').textContent = estado.numero || 'desconocido';
      break;
    case 'error':
      $('estado-servidor').textContent = 'Error';
      $('estado-servidor').className = 'badge error';
      qrContenedor.style.display = 'none';
      conectadoInfo.style.display = 'none';
      btnGenerar.style.display = 'inline-flex';
      btnGenerar.disabled = false;
      btnDesconectar.style.display = 'none';
      if (estado.error) {
        $('error-conexion').textContent = estado.error;
        $('error-conexion').style.display = 'block';
      }
      break;
  }

  actualizarChatSimulador(estado);
}

function actualizarChatSimulador(estado) {
  const chatEstado = $('chat-estado');
  const chatNombre = $('chat-nombre-tienda');
  const mensajes = $('chat-mensajes');
  const input = $('input-simulador');

  if (estado.config) {
    $('chat-nombre-tienda').textContent = estado.config.nombre_tienda || 'Tu tienda';
  }

  if (estado.estado === 'conectado' && estado.config?.activo) {
    $('chat-estado').textContent = 'Activo';
    $('chat-estado').className = 'chat-estado activo';
    $('input-simulador').disabled = false;
  } else {
    $('chat-estado').textContent = estado.estado === 'conectado' ? 'Inactivo' : 'Desconectado';
    $('chat-estado').className = 'chat-estado inactivo';
    $('input-simulador').disabled = true;
  }

  if (mensajes.children.length <= 1 && estado.config) {
    const bienvenida = estado.config.mensaje_bienvenida || '¡Hola! Bienvenido.';
    const primera = mensajes.querySelector('.mensaje.bot .mensaje-burbuja p');
    if (primera) primera.textContent = bienvenida;
  }
}

// ===== CONEXIÓN =====
async function generarQR() {
  const telefono = $('telefono-ref').value.trim();
  if (!telefono) {
    $('err-telefono-ref').textContent = 'Ingresa el número de referencia';
    return;
  }
  if (!/^\+?[0-9\s]{8,20}$/.test(telefono)) {
    $('err-telefono-ref').textContent = 'Formato inválido. Ej: +591 70000000';
    return;
  }
  $('err-telefono-ref').textContent = '';

  const btnGenerar = $('btn-generar-qr');
  const qrContenedor = $('qr-contenedor');
  const qrEstado = $('qr-estado');
  const textoBtnQR = $('texto-btn-qr');

  try {
    await apiPost('/api/wa/config', { telefono_referencia: telefono });

    btnGenerar.disabled = true;
    $('texto-btn-qr').textContent = 'Generando código QR, espera unos segundos...';
    $('qr-contenedor').style.display = 'block';
    const qrImg = $('qr-imagen').querySelector('img');
    if (qrImg) {
      qrImg.hidden = true;
      qrImg.style.display = 'none';
      qrImg.removeAttribute('src');
    }
    $('qr-estado').textContent = 'Generando código QR, espera unos segundos...';
    $('qr-estado').className = 'qr-estado esperando';

    const estado = await apiPost('/api/wa/conectar', {});
    actualizarUIEstado(estado);
  } catch (error) {
    mostrarError('error-conexion', error.message);
    $('btn-generar-qr').disabled = false;
    $('texto-btn-qr').textContent = 'Generar código QR';
  }
}

async function desconectar() {
  try {
    await apiPost('/api/wa/desconectar', {});
    const estado = await apiGet('/api/wa/estado');
    actualizarUIEstado(estado);
  } catch (error) {
    mostrarError('error-conexion', error.message);
  }
}

// ===== CATÁLOGO =====
function poblarFormularioCatalogo(config) {
  $('nombre-tienda').value = config.nombre_tienda || '';
  $('mensaje-bienvenida').value = config.mensaje_bienvenida || '';
  $('enlace-compra').value = config.enlace_compra || '';
  $('activo-switch').checked = config.activo || false;
  renderProductos(config.catalogo || []);
}

function renderProductos(catalogo) {
  const cont = $('lista-productos');
  cont.innerHTML = '';
  (catalogo || []).forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'producto-item';
    div.dataset.id = p.id;
    div.innerHTML = `
      <div class="producto-info">
        <strong>${escapeHtml(p.nombre)}</strong>
        <span class="producto-precio">${escapeHtml(p.moneda)} ${escapeHtml(String(p.precio))}</span>
      </div>
      <p class="producto-desc">${escapeHtml(p.descripcion || '')}</p>
      <div class="producto-acciones">
        <button type="button" class="btn btn-secondary btn-sm" data-editar="${i}">Editar</button>
        <button type="button" class="btn btn-secondary btn-sm" data-eliminar="${i}">Eliminar</button>
      </div>
    `;
    cont.appendChild(div);
  });
  cont.addEventListener('click', e => {
    if (e.target.matches('[data-editar]')) abrirModalProducto(parseInt(e.target.dataset.editar));
    if (e.target.matches('[data-eliminar]')) eliminarProducto(parseInt(e.target.dataset.eliminar));
  });
}

function abrirModalProducto(index = null) {
  const producto = index !== null ? obtenerProducto(index) : null;
  const nombre = prompt('Nombre del producto:', producto?.nombre || '');
  if (!nombre) return;
  const precio = prompt('Precio (número):', producto?.precio || '');
  if (!precio || isNaN(parseFloat(precio))) return alert('Precio inválido');
  const descripcion = prompt('Descripción:', producto?.descripcion || '');
  const moneda = prompt('Moneda (BOB, USD, etc):', producto?.moneda || 'BOB') || 'BOB';

  const productos = obtenerCatalogoActual();
  if (index !== null) {
    productos[index] = { ...productos[index], nombre, precio: parseFloat(precio), descripcion, moneda };
  } else {
    productos.push({
      id: 'prod_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      nombre,
      precio: parseFloat(precio),
      descripcion,
      moneda,
      disponible: true
    });
  }
  renderProductos(productos);
}

function obtenerCatalogoActual() {
  const items = Array.from($('lista-productos').querySelectorAll('.producto-item'));
  return items.map((item, i) => {
    const info = item.querySelector('.producto-info strong').textContent;
    const precio = item.querySelector('.producto-precio').textContent;
    const desc = item.querySelector('.producto-desc').textContent;
    const match = precio.match(/^(\w+)\s+([\d.]+)/);
    return {
      id: item.dataset.id || `prod_${Date.now()}_${i}`,
      nombre: info,
      precio: match ? parseFloat(match[2]) : 0,
      moneda: match ? match[1] : 'BOB',
      descripcion: desc,
      disponible: true
    };
  });
}

function obtenerProducto(index) {
  const productos = obtenerCatalogoActual();
  return productos[index];
}

function eliminarProducto(index) {
  if (!confirm('¿Eliminar este producto?')) return;
  const productos = obtenerCatalogoActual();
  productos.splice(index, 1);
  renderProductos(productos);
}

async function guardarCatalogo() {
  const config = {
    nombre_tienda: $('nombre-tienda').value.trim(),
    mensaje_bienvenida: $('mensaje-bienvenida').value.trim(),
    enlace_compra: $('enlace-compra').value.trim(),
    activo: $('activo-switch').checked,
    catalogo: obtenerCatalogoActual()
  };

  if (!config.nombre_tienda) {
    mostrarError('error-catalogo', 'El nombre de la tienda es obligatorio');
    return;
  }

  try {
    await apiPost('/api/wa/config', config);
    $('error-catalogo').style.display = 'none';
    alert('Catálogo guardado correctamente');
  } catch (error) {
    mostrarError('error-catalogo', error.message);
  }
}

async function importarDeMision() {
  try {
    const res = await fetch('http://localhost:3090/api/trabajos');
    if (!res.ok) throw new Error('No se pudo obtener misiones');
    const trabajos = await res.json();
    if (!trabajos.length) throw new Error('No hay misiones completadas');

    const ultima = trabajos.find(t => t.estado === 'listo') || trabajos[0];
    const detalle = await fetch(`http://localhost:3090/api/trabajos/${ultima.id}`).then(r => r.json());

    if (!detalle.entregables) throw new Error('La misión no tiene entregables');

    const finanzasEnt = detalle.entregables.find(e => e.tipo === 'finanzas');
    if (!finanzasEnt) throw new Error('No hay datos de finanzas en la misión');

    const finanzas = await fetch(`http://localhost:3090${finanzasEnt.url}`).then(r => r.json());

    await fetchWAPost('/api/wa/importar-mision', { resultadoJson: detalle, finanzasJson: finanzas });

    const estado = await fetchWA('/api/wa/estado');
    poblarFormularioCatalogo(estado.config);
    alert('Catálogo importado desde la misión');
  } catch (error) {
    mostrarError('error-catalogo', error.message);
  }
}

// ===== FETCH HELPERS =====

async function fetchWA(path) {
  const res = await fetch(`http://localhost:3090${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchWAPost(path, body) {
  const res = await fetch(`http://localhost:3090${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function fetchMain(path) {
  const res = await fetch(`http://localhost:3090${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ===== SIMULADOR DE CHAT =====
function simularMensaje(e) {
  e.preventDefault();
  const input = $('input-simulador');
  const texto = input.value.trim();
  if (!texto) return;
  input.value = '';

  agregarMensajeChat('usuario', texto);

  setTimeout(() => {
    const respuesta = generarRespuestaSimulada(texto);
    agregarMensajeChat('bot', respuesta);
  }, 500);
}

function agregarMensajeChat(tipo, texto) {
  const cont = $('chat-mensajes');
  const div = document.createElement('div');
  div.className = `mensaje ${tipo}`;
  const avatar = tipo === 'bot' ? '🤖' : '👤';
  div.innerHTML = `
    <div class="mensaje-avatar">${avatar}</div>
    <div class="mensaje-burbuja"><p>${escapeHtml(texto)}</p></div>
  `;
  cont.appendChild(div);
  cont.scrollTop = cont.scrollHeight;
}

function limpiarChat() {
  const cont = $('chat-mensajes');
  cont.innerHTML = `
    <div class="mensaje bot">
      <div class="mensaje-avatar">🤖</div>
      <div class="mensaje-burbuja"><p>Chat limpiado. Escribe un mensaje para probar.</p></div>
    </div>
  `;
}

function generarRespuestaSimulada(texto) {
  const config = obtenerConfigActual();
  if (!config?.activo) return '⚠️ Las respuestas automáticas están desactivadas. Activa el interruptor en la pestaña Catálogo.';

  const t = texto.toLowerCase();
  const { catalogo, nombre_tienda, mensaje_bienvenida, enlace_compra, telefono_referencia } = config;

  if (['hola', 'buenos dias', 'buenas tardes', 'buenas noches', 'hi', 'hello'].some(s => t.includes(s))) {
    return mensaje_bienvenida;
  }

  if (['catalogo', 'catalogo', 'productos', 'que tienen', 'que venden'].some(s => t.includes(s))) {
    if (!catalogo?.length) return 'Aún no hay productos en el catálogo.';
    let resp = `📋 *Catálogo de ${nombre_tienda}*\n\n`;
    catalogo.filter(p => p.disponible).forEach((p, i) => {
      resp += `${i + 1}. *${p.nombre}* — ${p.moneda} ${p.precio}\n   ${p.descripcion}\n\n`;
    });
    resp += `Escribe *PRECIO [número]* para más detalles o *COMPRAR [número]* para pedir.`;
    return resp;
  }

  if (['precios', 'precio', 'cuanto cuesta', 'cuanto sale'].some(s => t.includes(s))) {
    if (!catalogo?.length) return 'Sin catálogo cargado.';
    let resp = `💰 *Lista de precios - ${nombre_tienda}*\n\n`;
    catalogo.filter(p => p.disponible).forEach(p => {
      resp += `• ${p.nombre}: ${p.moneda} ${p.precio}\n`;
    });
    resp += `\nEscribe *COMPRAR [número]* para pedir.`;
    return resp;
  }

  const matchComprar = t.match(/comprar\s+(\d+)/);
  if (matchComprar || t.startsWith('comprar ')) {
    const idx = matchComprar ? parseInt(matchComprar[1]) - 1 : parseInt(t.replace('comprar', '').trim()) - 1;
    const productos = catalogo?.filter(p => p.disponible) || [];
    if (idx >= 0 && idx < productos.length) {
      const p = productos[idx];
      return `✅ *Pedido: ${p.nombre}*\n\nPrecio: ${p.moneda} ${p.precio}\n\nPara confirmar tu pedido, escríbenos al ${telefono_referencia} o usa nuestro enlace:\n${enlace_compra}\n\n¡Gracias por elegir ${nombre_tienda}!`;
    }
    return 'Número de producto inválido. Escribe *CATALOGO* para ver las opciones.';
  }

  const matchPrecio = t.match(/precio\s+(\d+)/);
  if (matchPrecio) {
    const idx = parseInt(matchPrecio[1]) - 1;
    const productos = catalogo?.filter(p => p.disponible) || [];
    if (idx >= 0 && idx < productos.length) {
      const p = productos[idx];
      return `📦 *${p.nombre}*\n${p.descripcion}\n\n💰 Precio: ${p.moneda} ${p.precio}\n\nEscribe *COMPRAR ${idx + 1}* para pedir.`;
    }
    return 'Producto no encontrado.';
  }

  if (['ayuda', 'help', 'menu', 'opciones'].some(s => t.includes(s))) {
    return `🤖 *Asistente de ${nombre_tienda}*\n\nComandos disponibles:\n• *HOLA* — Saludo inicial\n• *CATALOGO* — Ver productos\n• *PRECIOS* — Lista de precios\n• *COMPRAR [núm]* — Hacer pedido\n• *PRECIO [núm]* — Ver detalle\n• *AYUDA* — Esta ayuda\n\n¿En qué más te ayudo?`;
  }

  return `Gracias por tu mensaje. Escribe *AYUDA* para ver qué puedo hacer por ti, o *CATALOGO* para ver nuestros productos.`;
}

function obtenerConfigActual() {
  return {
    nombre_tienda: $('nombre-tienda').value.trim() || 'Mi Tienda',
    mensaje_bienvenida: $('mensaje-bienvenida').value.trim() || '¡Hola! Bienvenido.',
    enlace_compra: $('enlace-compra').value.trim() || 'https://wa.me/',
    telefono_referencia: $('telefono-ref').value.trim() || '',
    activo: $('activo-switch').checked,
    catalogo: obtenerCatalogoActual()
  };
}

// ===== UTILIDADES =====
function mostrarError(id, mensaje) {
  const el = $(id);
  if (el) {
    el.textContent = mensaje;
    el.style.display = 'block';
    setTimeout(() => el.style.display = 'none', 5000);
  }
}

function escapeHtml(t) {
  return String(t ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}