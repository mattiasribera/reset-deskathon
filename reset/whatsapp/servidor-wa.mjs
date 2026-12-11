/**
 * Servidor HTTP para WhatsApp Business - Reset Enterprise
 * Puerto: 3090
 * Endpoints JSON con CORS
 */

import http from 'node:http';
import { servicioWhatsApp, ESTADOS } from './servicio-whatsapp.mjs';

const PUERTO = 3090;

function corsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function json(res, status, data) {
  corsHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  corsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, `http://localhost:${PUERTO}`);
  const path = url.pathname;

  // GET /api/wa/estado
  if (path === '/api/wa/estado' && req.method === 'GET') {
    return json(res, 200, servicioWhatsApp.obtenerEstadoPublico());
  }

  // POST /api/wa/conectar
  if (path === '/api/wa/conectar' && req.method === 'POST') {
    try {
      const estado = await servicioWhatsApp.iniciar();
      return json(res, 200, { ok: true, ...estado });
    } catch (error) {
      return json(res, 500, { ok: false, error: error.message });
    }
  }

  // POST /api/wa/desconectar
  if (path === '/api/wa/desconectar' && req.method === 'POST') {
    try {
      await servicioWhatsApp.desconectar();
      return json(res, 200, { ok: true, estado: 'desconectado' });
    } catch (error) {
      return json(res, 500, { ok: false, error: error.message });
    }
  }

  // POST /api/wa/config
  if (path === '/api/wa/config' && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const config = await servicioWhatsApp.guardarConfig(body);
      return json(res, 200, { ok: true, config });
    } catch (error) {
      return json(res, 400, { ok: false, error: error.message });
    }
  }

  // POST /api/wa/importar-mision
  if (path === '/api/wa/importar-mision' && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const { resultadoJson, finanzasJson } = body;
      const ok = await servicioWhatsApp.importarDeMision(resultadoJson, finanzasJson);
      return json(res, 200, { ok, mensaje: ok ? 'Catálogo actualizado desde misión' : 'No hay datos para importar' });
    } catch (error) {
      return json(res, 400, { ok: false, error: error.message });
    }
  }

  // 404
  json(res, 404, { error: 'Endpoint no encontrado' });
});

server.listen(PUERTO, () => {
  console.log(`[WhatsApp Server] Escuchando en http://localhost:3090`);
  console.log(`[WhatsApp Server] Endpoints:`);
  console.log(`  GET  /api/wa/estado`);
  console.log(`  POST /api/wa/conectar`);
  console.log(`  POST /api/wa/desconectar`);
  console.log(`  POST /api/wa/config`);
  console.log(`  POST /api/wa/importar-mision`);
});

export default server;