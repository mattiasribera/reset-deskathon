#!/usr/bin/env node
// Mock API server para desarrollo de reset/web/
// Sirve reset/web/ en /app/ y finge /api/trabajos con eventos guionados
// Solo para desarrollo. Nunca se despliega.
// Dueño: Cris. Contrato: wiki/arquitectura.md §2, §8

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

const AGENTES_EVENTOS = [
  { agente: 'sistema', estado: 'trabajando', mensaje: 'Campaña recibida, creando misión', delay: 0 },
  { agente: 'ceo', estado: 'trabajando', mensaje: 'Analizando pedido y creando plan', delay: 500 },
  { agente: 'mercado', estado: 'trabajando', mensaje: 'Investigando competidores en Santa Cruz', delay: 1500 },
  { agente: 'mercado', estado: 'listo', mensaje: 'Encontrados 3 competidores nacionales', delay: 3000 },
  { agente: 'finanzas', estado: 'trabajando', mensaje: 'Calculando precio viable con margen 40%', delay: 3500 },
  { agente: 'finanzas', estado: 'listo', mensaje: 'Precio mínimo 141.67 BOB, propuesto 149 BOB', delay: 4500 },
  { agente: 'creativo', estado: 'trabajando', mensaje: 'Escribiendo guion y produciendo anuncio', delay: 5000 },
  { agente: 'creativo', estado: 'listo', mensaje: 'Anuncio generado: anuncio.mp4 (12s)', delay: 6500 },
  { agente: 'tecnologia', estado: 'trabajando', mensaje: 'Construyendo landing page con plantilla', delay: 7000 },
  { agente: 'tecnologia', estado: 'listo', mensaje: 'Landing lista en landing/index.html', delay: 8000 },
  { agente: 'revisor', estado: 'trabajando', mensaje: 'Verificando paquete completo', delay: 8500 },
  { agente: 'revisor', estado: 'listo', mensaje: 'Paquete aprobado en intento 1', delay: 9500 }
];

function nuevoTrabajoId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'trb_';
  for (let i = 0; i < 10; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

function crearEvento(agente, estado, mensaje, trabajoId) {
  seqGlobal++;
  return {
    seq: seqGlobal,
    agente,
    estado,
    mensaje,
    ts: new Date().toISOString(),
    artefacto: null
  };
}

function iniciarSimulacion(trabajoId) {
  const trabajo = TRABAJOS.get(trabajoId);
  if (!trabajo) return;
  trabajo.eventos = [];
  let acumulado = 0;
  AGENTES_EVENTOS.forEach((e, i) => {
    acumulado += e.delay;
    setTimeout(() => {
      const evt = crearEvento(e.agente, e.estado, e.mensaje, trabajoId);
      trabajo.eventos.push(evt);
      if (i === AGENTES_EVENTOS.length - 1) {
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
          { tipo: 'revision', url: `/resultados/${trabajoId}/revision.json`, agente: 'revisor' }
        ];
        trabajo.actualizado = new Date().toISOString();
      }
    }, acumulado);
  });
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

function apiPostTrabajos(req, res) {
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
      const id = nuevoTrabajoId();
      const trabajo = {
        id,
        estado: 'pendiente',
        creado: new Date().toISOString(),
        actualizado: new Date().toISOString(),
        pedido,
        eventos: [],
        resultado: null,
        entregables: [],
        advertencias: ['⚠ DATOS DE PRUEBA - Mock API de desarrollo']
      };
      TRABAJOS.set(id, trabajo);
      iniciarSimulacion(id);
      res.writeHead(201, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ id }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ error: { codigo: 'JSON_INVALIDO', mensaje: 'Cuerpo no es JSON válido' } }));
    }
  });
}

function apiGetTrabajo(req, res, id) {
  const trabajo = TRABAJOS.get(id);
  if (!trabajo) {
    res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ error: { codigo: 'NO_ENCONTRADO', mensaje: 'Trabajo no existe' } }));
    return;
  }
  let estado = 'pendiente';
  if (trabajo.eventos.some(e => e.estado === 'error')) estado = 'error';
  else if (trabajo.resultado) estado = 'listo';
  else if (trabajo.eventos.length > 0) estado = 'trabajando';
  const respuesta = {
    id: trabajo.id,
    estado,
    creado: trabajo.creado,
    actualizado: trabajo.actualizado,
    resultado: trabajo.resultado,
    entregables: trabajo.entregables,
    advertencias: trabajo.advertencias,
    error: estado === 'error' ? 'Error en la simulación' : null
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
    estado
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
  const mockData = {
    'investigacion.json': { consultado_en: '2026-12-11', mercado: 'Santa Cruz, BO', competidores: [{ nombre: 'Competidor Demo', alcance: 'nacional', pais: 'BO', producto: 'Perfume 50 ml', precio: 150, moneda: 'BOB', fuente: 'https://example.com/demo', consultado_en: '2026-12-11', nota: 'DATOS DE PRUEBA' }], oportunidades: [], limitaciones: ['DATOS DE PRUEBA'] },
    'finanzas.json': { viable: true, moneda: 'BOB', costo_variable_unitario: 85, tasa_comision: 0, margen_objetivo: 0.4, precio_minimo: 141.67, precio_propuesto: 149, origen_precio: 'regla', contribucion_unitaria: 64, margen_contribucion: 0.4295, cpa_maximo: 64, ventas_para_cubrir_presupuesto: 16, referencia_competencia: { n: 3, minimo: 120, mediana: 150, maximo: 189 }, supuestos: ['DATOS DE PRUEBA'], advertencias: ['DATOS DE PRUEBA'], escenarios: [], calculado_por: 'reset/herramientas/finanzas.mjs' },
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

  if (pathname === '/api/trabajos' && req.method === 'POST') return apiPostTrabajos(req, res);
  if (pathname.startsWith('/api/trabajos/') && req.method === 'GET') {
    const id = pathname.split('/')[3];
    if (pathname.endsWith('/eventos')) {
      const accept = req.headers.accept || '';
      if (accept.includes('text/event-stream')) return apiGetEventosSSE(req, res, id);
      return apiGetEventos(req, res, id);
    }
    return apiGetTrabajo(req, res, id);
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
  console.log('Solo para desarrollo. Nunca se despliega.');
});