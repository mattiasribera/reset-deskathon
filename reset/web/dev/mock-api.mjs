#!/usr/bin/env node
// Mock API server para desarrollo de reset/web/
// Sirve reset/web/ en /app/ y finge /api/trabajos con eventos guionados
// Simula v2: 9 identidades, 8 slots, REPLAN, conocimiento.zip
// Solo para desarrollo. Nunca se despliega.
// Dueño: Cris. Contrato: wiki/arquitectura.md §2, §8, §9, §10, §11

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(__dirname, '..');
const PUERTO = 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

const TRABAJOS = new Map();
let seqGlobal = 0;

// 9 identidades v2 (arquitectura §9)
const IDENTIDADES = {
  'god': { rol: 'god', agente: 'ceo', depto: 'Dirección' },
  'jefe-mercado': { rol: 'jefe', agente: 'mercado', depto: 'Mercado' },
  'investigador-mercado': { rol: 'especialista', agente: 'mercado', depto: 'Mercado' },
  'jefe-finanzas': { rol: 'jefe', agente: 'finanzas', depto: 'Finanzas' },
  'especialista-precios': { rol: 'especialista', agente: 'finanzas', depto: 'Finanzas' },
  'jefe-creatividad': { rol: 'jefe', agente: 'creativo', depto: 'Creatividad' },
  'productor-audiovisual': { rol: 'especialista', agente: 'creativo', depto: 'Creatividad' },
  'jefe-tecnologia': { rol: 'jefe', agente: 'tecnologia', depto: 'Tecnología' },
  'generador-landing': { rol: 'especialista', agente: 'tecnologia', depto: 'Tecnología' }
};

// Eventos con identidad, rol, slot (v2)
const EVENTOS_SIMULADOS = [
  { identidad: 'god', agente: 'ceo', estado: 'trabajando', mensaje: 'Analizando pedido y creando plan v1', delay: 500 },
  { identidad: 'jefe-mercado', agente: 'mercado', estado: 'trabajando', mensaje: 'Jefe Mercado: delegando investigación', delay: 1000 },
  { identidad: 'investigador-mercado', agente: 'mercado', estado: 'trabajando', mensaje: 'Investigando competidores en Santa Cruz', delay: 1500 },
  { identidad: 'investigador-mercado', agente: 'mercado', estado: 'listo', mensaje: 'Encontrados 3 competidores nacionales', delay: 3000 },
  { identidad: 'jefe-mercado', agente: 'mercado', estado: 'listo', mensaje: 'Investigación completada y revisada', delay: 3200 },
  { identidad: 'jefe-finanzas', agente: 'finanzas', estado: 'trabajando', mensaje: 'Jefe Finanzas: calculando precio viable', delay: 3500 },
  { identidad: 'especialista-precios', agente: 'finanzas', estado: 'trabajando', mensaje: 'Calculando precio con margen 40%', delay: 3800 },
  { identidad: 'especialista-precios', agente: 'finanzas', estado: 'listo', mensaje: 'Precio mínimo 141.67 BOB, propuesto 149 BOB', delay: 4500 },
  { identidad: 'jefe-finanzas', agente: 'finanzas', estado: 'listo', mensaje: 'Brief aprobado con precio 149 BOB', delay: 4700 },
  // REPLAN: GOD cambia el plan
  { identidad: 'god', agente: 'ceo', estado: 'trabajando', mensaje: 'Plan v2: Reposicionar oferta, precio competencia >150 BOB', delay: 5000 },
  { identidad: 'jefe-mercado', agente: 'mercado', estado: 'trabajando', mensaje: 'Buscando 2 competidores premium (>150 BOB)', delay: 5500 },
  { identidad: 'investigador-mercado', agente: 'mercado', estado: 'trabajando', mensaje: 'Investigando competidores premium', delay: 6000 },
  { identidad: 'investigador-mercado', agente: 'mercado', estado: 'listo', mensaje: 'Encontrados 2 competidores premium a 165 y 179 BOB', delay: 7000 },
  { identidad: 'jefe-finanzas', agente: 'finanzas', estado: 'trabajando', mensaje: 'Recalculando precio con nueva referencia', delay: 7200 },
  { identidad: 'especialista-precios', agente: 'finanzas', estado: 'listo', mensaje: 'Precio ajustado a 159 BOB, sigue viable', delay: 7800 },
  { identidad: 'jefe-creatividad', agente: 'creativo', estado: 'trabajando', mensaje: 'Jefe Creatividad: produciendo anuncio', delay: 8000 },
  { identidad: 'productor-audiovisual', agente: 'creativo', estado: 'trabajando', mensaje: 'Escribiendo guion y renderizando video', delay: 8500 },
  { identidad: 'productor-audiovisual', agente: 'creativo', estado: 'listo', mensaje: 'Anuncio generado: anuncio.mp4 (12s)', delay: 9500 },
  { identidad: 'jefe-tecnologia', agente: 'tecnologia', estado: 'trabajando', mensaje: 'Jefe Tecnología: construyendo landing', delay: 9700 },
  { identidad: 'generador-landing', agente: 'tecnologia', estado: 'trabajando', mensaje: 'Generando landing con plantilla', delay: 10000 },
  { identidad: 'generador-landing', agente: 'tecnologia', estado: 'listo', mensaje: 'Landing lista en landing/index.html', delay: 10800 },
  { identidad: 'revisor', agente: 'revisor', estado: 'trabajando', mensaje: 'Verificando paquete completo', delay: 11000 },
  { identidad: 'revisor', agente: 'revisor', estado: 'listo', mensaje: 'Paquete aprobado en intento 1', delay: 11800 }
];

function nuevoTrabajoId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'trb_';
  for (let i = 0; i < 10; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

function crearEvento(identidad, agente, estado, mensaje, trabajoId, slot = null) {
  seqGlobal++;
  const evt = {
    seq: seqGlobal,
    agente,
    identidad,
    rol: IDENTIDADES[identidad]?.rol || 'sistema',
    estado,
    mensaje,
    ts: new Date().toISOString(),
    artefacto: null
  };
  if (slot !== null) evt.slot = slot;
  return evt;
}

function asignarSlots(eventos) {
  // Simular asignación de slots (máx 8 concurrentes)
  const slotsEnUso = new Map(); // identidad -> slot
  let siguienteSlot = 1;
  const maxSlots = 8;
  
  return eventos.map((e, i) => {
    if (e.estado === 'trabajando' && !slotsEnUso.has(e.identidad)) {
      // Liberar slots de agentes que terminaron
      const terminados = eventos.slice(0, i).filter(ev => 
        ev.identidad !== e.identidad && ev.estado === 'listo' && slotsEnUso.has(ev.identidad)
      );
      terminados.forEach(t => {
        slotsEnUso.delete(t.identidad);
      });
      
      // Buscar slot libre
      while (siguienteSlot <= maxSlots && Array.from(slotsEnUso.values()).includes(siguienteSlot)) {
        siguienteSlot++;
      }
      if (siguienteSlot <= maxSlots) {
        slotsEnUso.set(e.identidad, siguienteSlot);
        e.slot = siguienteSlot;
        siguienteSlot++;
      }
    } else if (e.estado === 'listo' && slotsEnUso.has(e.identidad)) {
      e.slot = slotsEnUso.get(e.identidad);
    }
    return e;
  });
}

function iniciarSimulacion(trabajoId, parcial = false) {
  const trabajo = TRABAJOS.get(trabajoId);
  if (!trabajo) return;
  trabajo.eventos = [];
  trabajo.slots = { usados: 0, maximo: 8, ocupantes: [] };
  trabajo.plan_version = 1;
  let acumulado = 0;

  const eventosBase = parcial ? EVENTOS_SIMULADOS.slice(0, 9) : [...EVENTOS_SIMULADOS];
  const eventosConSlots = asignarSlots(eventosBase.map(e => ({ ...e })));
  
  eventosConSlots.forEach((e, i) => {
    acumulado += e.delay;
    setTimeout(() => {
      const evt = crearEvento(e.identidad, e.agente, e.estado, e.mensaje, trabajoId, e.slot);
      trabajo.eventos.push(evt);
      
      // Actualizar slots en tiempo real
      actualizarSlotsTrabajo(trabajo);
      
      // Detectar REPLAN (plan v2+)
      if (evt.mensaje.startsWith('Plan v')) {
        const version = parseInt(evt.mensaje.match(/Plan v(\d+)/)?.[1] || '1');
        trabajo.plan_version = version;
      }
      
      if (i === eventosConSlots.length - 1) {
        if (parcial) {
          trabajo.estado = 'error';
          trabajo.resultado = {
            tipo: 'parcial',
            url: `/resultados/${trabajoId}/`,
            resumen: 'Se agotó el tiempo: pasaron 30 minutos sin resultado'
          };
          trabajo.error = {
            codigo: 'TIEMPO_AGOTADO',
            mensaje: 'Se agotó el tiempo: pasaron 30 minutos sin resultado'
          };
          trabajo.advertencias = ['TIEMPO_AGOTADO', '⚠ DATOS DE PRUEBA - Mock API de desarrollo'];
          trabajo.entregables = [
            { tipo: 'investigacion', url: `/resultados/${trabajoId}/investigacion.json`, agente: 'mercado' },
            { tipo: 'finanzas', url: `/resultados/${trabajoId}/finanzas.json`, agente: 'finanzas' }
          ];
        } else {
          trabajo.estado = 'listo';
          trabajo.resultado = {
            tipo: 'enlace',
            url: `/resultados/${trabajoId}/`,
            resumen: 'Campaña comercial preparada'
          };
          trabajo.entregables = [
            { tipo: 'investigacion', url: `/resultados/${trabajoId}/investigacion.json`, agente: 'mercado' },
            { tipo: 'finanzas', url: `/resultados/${trabajoId}/finanzas.json`, agente: 'finanzas' },
            { tipo: 'video', url: `/resultados/${trabajoId}/anuncio.mp4`, agente: 'creativo' },
            { tipo: 'landing', url: `/resultados/${trabajoId}/landing/`, agente: 'tecnologia' },
            { tipo: 'revision', url: `/resultados/${trabajoId}/revision.json`, agente: 'revisor' },
            { tipo: 'conocimiento', url: `/resultados/${trabajoId}/conocimiento.zip`, agente: 'ceo' }
          ];
        }
        trabajo.actualizado = new Date().toISOString();
        actualizarSlotsTrabajo(trabajo);
      }
    }, acumulado);
  });
}

function actualizarSlotsTrabajo(trabajo) {
  const ocupantes = [];
  const agentesActivos = new Set();
  
  // Último evento de cada identidad
  const ultimos = new Map();
  trabajo.eventos.forEach(e => {
    if (e.identidad && (e.estado === 'trabajando' || e.estado === 'listo')) {
      ultimos.set(e.identidad, e);
    }
  });
  
  ultimos.forEach((evt, identidad) => {
    if (evt.slot) {
      ocupantes.push({
        slot: evt.slot,
        identidad: evt.identidad,
        rol: evt.rol,
        desde: evt.ts
      });
      agentesActivos.add(identidad);
    }
  });
  
  trabajo.slots = {
    usados: agentesActivos.size,
    maximo: 8,
    ocupantes: ocupantes.sort((a, b) => a.slot - b.slot)
  };
}

function servirArchivo(res, archivo, codigo = 200) {
  const ext = path.extname(archivo);
  const tipo = MIME[ext] || 'application/octet-stream';
  fs.readFile(archivo, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end('No encontrado');
      return;
    }
    res.writeHead(codigo, { 'Content-Type': tipo, 'Access-Control-Allow-Origin': '*' });
    res.end(data);
  });
}

function apiPostTrabajos(req, res, url) {
  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', () => {
    try {
      const pedido = JSON.parse(body);
      if (!pedido.pedido || !pedido.negocio || !pedido.finanzas) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: { codigo: 'PEDIDO_INVALIDO', campo: 'pedido', mensaje: 'Faltan campos obligatorios' } }));
        return;
      }
      if (TRABAJOS.size >= 2) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: { codigo: 'DEMASIADOS_TRABAJOS', mensaje: 'Hay muchas campañas en curso' } }));
        return;
      }
      const parcial = url.searchParams.get('parcial') === '1'
        || String(pedido.negocio?.nombre || '').toLowerCase().includes('parcial');
      const id = nuevoTrabajoId();
      const trabajo = {
        id,
        estado: 'pendiente',
        creado: new Date().toISOString(),
        actualizado: new Date().toISOString(),
        pedido,
        eventos: [],
        resultado: null,
        error: null,
        entregables: [],
        advertencias: ['⚠ DATOS DE PRUEBA - Mock API de desarrollo'],
        slots: { usados: 0, maximo: 8, ocupantes: [] },
        plan_version: 1
      };
      TRABAJOS.set(id, trabajo);
      iniciarSimulacion(id, parcial);
      res.writeHead(201, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ id }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ error: { codigo: 'JSON_INVALIDO', mensaje: 'Cuerpo no es JSON válido' } }));
    }
  });
}

function apiGetTrabajo(req, res, id, url) {
  const trabajo = TRABAJOS.get(id);
  const forzarParcial = url.searchParams.get('parcial') === '1';
  if (!trabajo && !forzarParcial) {
    res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ error: { codigo: 'NO_ENCONTRADO', mensaje: 'Trabajo no existe' } }));
    return;
  }
  if (forzarParcial) {
    const respuesta = {
      id,
      estado: 'error',
      creado: trabajo?.creado || new Date().toISOString(),
      actualizado: new Date().toISOString(),
      resultado: {
        tipo: 'parcial',
        url: `/resultados/${id}/`,
        resumen: 'Se agotó el tiempo: pasaron 30 minutos sin resultado'
      },
      entregables: [
        { tipo: 'investigacion', url: `/resultados/${id}/investigacion.json`, agente: 'mercado' },
        { tipo: 'finanzas', url: `/resultados/${id}/finanzas.json`, agente: 'finanzas' }
      ],
      advertencias: ['TIEMPO_AGOTADO', '⚠ DATOS DE PRUEBA - Mock API de desarrollo'],
      slots: trabajo?.slots || { usados: 0, maximo: 8, ocupantes: [] },
      plan_version: trabajo?.plan_version || 1,
      error: {
        codigo: 'TIEMPO_AGOTADO',
        mensaje: 'Se agotó el tiempo: pasaron 30 minutos sin resultado'
      }
    };
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(respuesta));
    return;
  }
  let estado = trabajo.estado || 'pendiente';
  if (trabajo.eventos.some(e => e.estado === 'error')) estado = 'error';
  else if (trabajo.estado !== 'error' && trabajo.resultado) estado = 'listo';
  else if (trabajo.eventos.length > 0 && estado === 'pendiente') estado = 'trabajando';
  const respuesta = {
    id: trabajo.id,
    estado,
    creado: trabajo.creado,
    actualizado: trabajo.actualizado,
    resultado: trabajo.resultado,
    entregables: trabajo.entregables,
    advertencias: trabajo.advertencias,
    slots: trabajo.slots,
    plan_version: trabajo.plan_version,
    error: trabajo.error || (estado === 'error' ? { codigo: 'ERROR_MISION', mensaje: 'Error en la simulación' } : null)
  };
  res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(respuesta));
}

function apiGetEventos(req, res, id) {
  const trabajo = TRABAJOS.get(id);
  if (!trabajo) {
    res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ error: { codigo: 'NO_ENCONTRADO' } }));
    return;
  }
  const url = new URL(req.url, `http://localhost:${PUERTO}`);
  const desde = parseInt(url.searchParams.get('desde') || '0', 10);
  const eventos = trabajo.eventos.filter(e => e.seq > desde);
  let estado = 'pendiente';
  if (trabajo.eventos.some(e => e.estado === 'error')) estado = 'error';
  else if (trabajo.resultado) estado = 'listo';
  else if (trabajo.eventos.length > 0) estado = 'trabajando';
  const respuesta = {
    eventos,
    ultimo_seq: trabajo.eventos.length > 0 ? trabajo.eventos[trabajo.eventos.length - 1].seq : 0,
    estado,
    slots: trabajo.slots,
    plan_version: trabajo.plan_version
  };
  res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(respuesta));
}

function apiGetEventosSSE(req, res, id) {
  const trabajo = TRABAJOS.get(id);
  if (!trabajo) {
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end('No encontrado');
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });
  res.write('\n');
  let ultimoEnviado = 0;
  const interval = setInterval(() => {
    if (res.destroyed) { clearInterval(interval); return; }
    const nuevos = trabajo.eventos.filter(e => e.seq > ultimoEnviado);
    nuevos.forEach(e => {
      res.write(`id: ${e.seq}\nevent: evento\ndata: ${JSON.stringify(e)}\n\n`);
      ultimoEnviado = e.seq;
    });
    if (trabajo.resultado && ultimoEnviado >= trabajo.eventos.length) {
      res.write('event: fin\ndata: {}\n\n');
      clearInterval(interval);
      res.end();
    }
  }, 1000);
  req.on('close', () => clearInterval(interval));
}

function apiGetResultados(req, res, pathname) {
  const partes = pathname.split('/').filter(Boolean);
  if (partes.length < 2) {
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end('No encontrado');
    return;
  }
  const trabajoId = partes[1];
  const trabajo = TRABAJOS.get(trabajoId);
  if (!trabajo) {
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end('Trabajo no encontrado');
    return;
  }
  if (partes.length === 2 || (partes.length === 3 && partes[2] === '')) {
    servirArchivo(res, path.join(WEB_DIR, 'paquete.html'));
    return;
  }
  const recurso = partes.slice(2).join('/');
  if (recurso === 'estilos.css' || recurso === 'efectos.css' || recurso === 'efectos.js') {
    servirArchivo(res, path.join(WEB_DIR, recurso));
    return;
  }
  if (recurso === 'landing/') {
    const html = `<!DOCTYPE html><html><head><title>Landing Mock</title></head><body><h1>Landing de prueba para ${trabajoId}</h1><p>DATOS DE PRUEBA</p></body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(html);
    return;
  }
  if (recurso.startsWith('landing/')) {
    const archivo = path.join(WEB_DIR, '..', 'plantillas', 'landing', recurso.replace('landing/', ''));
    if (fs.existsSync(archivo)) return servirArchivo(res, archivo);
  }
  if (recurso === 'conocimiento.zip') {
    // Generar ZIP vacío mock
    const zip = Buffer.from('UEsDBAoAAAAA'); // Minimal ZIP header
    res.writeHead(200, { 
      'Content-Type': 'application/zip', 
      'Content-Disposition': `attachment; filename="conocimiento-${trabajoId}.zip"`,
      'Access-Control-Allow-Origin': '*'
    });
    res.end(zip);
    return;
  }
  const mockData = {
    'investigacion.json': { consultado_en: '2026-12-11', mercado: 'Santa Cruz, BO', competidores: [{ nombre: 'Competidor Demo', alcance: 'nacional', pais: 'BO', producto: 'Perfume 50 ml', precio: 150, moneda: 'BOB', fuente: 'https://example.com/demo', consultado_en: '2026-12-11', nota: 'DATOS DE PRUEBA' }, { nombre: 'Premium Perfumes', alcance: 'nacional', pais: 'BO', producto: 'Perfume 50 ml', precio: 165, moneda: 'BOB', fuente: 'https://example.com/premium', consultado_en: '2026-12-11', nota: 'DATOS DE PRUEBA' }, { nombre: 'Luxury Scents', alcance: 'nacional', pais: 'BO', producto: 'Perfume 50 ml', precio: 179, moneda: 'BOB', fuente: 'https://example.com/luxury', consultado_en: '2026-12-11', nota: 'DATOS DE PRUEBA' }], oportunidades: [], limitaciones: ['DATOS DE PRUEBA'] },
    'finanzas.json': { viable: true, moneda: 'BOB', costo_variable_unitario: 85, tasa_comision: 0, margen_objetivo: 0.4, precio_minimo: 141.67, precio_propuesto: 159, origen_precio: 'regla', contribucion_unitaria: 74, margen_contribucion: 0.465, cpa_maximo: 74, ventas_para_cubrir_presupuesto: 14, referencia_competencia: { n: 5, minimo: 120, mediana: 150, maximo: 179 }, supuestos: ['DATOS DE PRUEBA'], advertencias: ['DATOS DE PRUEBA'], escenarios: [], calculado_por: 'reset/herramientas/finanzas.mjs' },
    'revision.json': { aprobado: true, intento: 1, comprobaciones: [{ nombre: 'precio_landing_igual_brief', ok: true, detalle: '' }], devoluciones: [] }
  };
  if (mockData[recurso]) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(mockData[recurso], null, 2));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
  res.end('No encontrado');
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PUERTO}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
    res.end();
    return;
  }

  if (pathname === '/api/ejemplo' && req.method === 'GET') {
    const id = 'trb_ejemplo001';
    if (!TRABAJOS.has(id)) {
      TRABAJOS.set(id, {
        id,
        estado: 'listo',
        creado: new Date().toISOString(),
        actualizado: new Date().toISOString(),
        pedido: { pedido: 'Demo', negocio: { nombre: 'Perfumes Aurora' } },
        eventos: [],
        resultado: { tipo: 'enlace', url: `/resultados/${id}/`, resumen: 'Campaña de ejemplo lista' },
        error: null,
        entregables: [
          { tipo: 'investigacion', url: `/resultados/${id}/investigacion.json`, agente: 'mercado' },
          { tipo: 'finanzas', url: `/resultados/${id}/finanzas.json`, agente: 'finanzas' },
          { tipo: 'landing', url: `/resultados/${id}/landing/`, agente: 'tecnologia' },
          { tipo: 'revision', url: `/resultados/${id}/revision.json`, agente: 'revisor' },
          { tipo: 'conocimiento', url: `/resultados/${id}/conocimiento.zip`, agente: 'ceo' }
        ],
        advertencias: ['⚠ DATOS DE PRUEBA - Mock API de desarrollo'],
        slots: { usados: 0, maximo: 8, ocupantes: [] },
        plan_version: 2
      });
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ id, url: `/resultados/${id}/` }));
    return;
  }
  if (pathname === '/api/trabajos' && req.method === 'POST') return apiPostTrabajos(req, res, url);
  if (pathname.startsWith('/api/trabajos/') && req.method === 'GET') {
    const id = pathname.split('/')[3];
    if (pathname.endsWith('/eventos')) {
      const accept = req.headers.accept || '';
      if (accept.includes('text/event-stream')) return apiGetEventosSSE(req, res, id);
      return apiGetEventos(req, res, id);
    }
    return apiGetTrabajo(req, res, id, url);
  }
  if (pathname.startsWith('/resultados/')) return apiGetResultados(req, res, pathname);

  let archivo;
  if (pathname === '/' || pathname === '/app/') {
    archivo = path.join(WEB_DIR, 'index.html');
  } else if (pathname.startsWith('/app/')) {
    archivo = path.join(WEB_DIR, pathname.replace('/app/', ''));
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end('No encontrado');
    return;
  }
  if (archivo.includes('..')) {
    res.writeHead(403, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end('Prohibido');
    return;
  }
  servirArchivo(res, archivo);
});

server.listen(PUERTO, () => {
  console.log(`Mock API escuchando en http://localhost:${PUERTO}`);
  console.log(`Web del consumidor: http://localhost:${PUERTO}/app/`);
  console.log('Simula: 9 identidades, 8 slots, REPLAN (Plan v2), conocimiento.zip');
  console.log('Solo para desarrollo. Nunca se despliega.');
});