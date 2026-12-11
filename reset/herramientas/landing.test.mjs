// Pruebas de landing.mjs
//   node --test reset/herramientas/landing.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERR = path.dirname(fileURLToPath(import.meta.url));
const PLANTILLAS = path.join(HERR, '..', 'plantillas', 'landing');
const RECURSOS_DEMO = path.join(HERR, '..', 'recursos-demo');

function entorno() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-landing-'));
  const misiones = path.join(raiz, 'misiones');
  fs.mkdirSync(misiones);
  const mision = path.join(misiones, 'trb_test0001');
  fs.mkdirSync(mision);
  fs.mkdirSync(path.join(mision, 'recursos'));
  fs.copyFileSync(
    path.join(RECURSOS_DEMO, 'demo-perfume-1.jpg'),
    path.join(mision, 'recursos', 'demo-perfume-1.jpg')
  );
  const brief = {
    pedido: 'Prepara una campaña comercial',
    negocio: { nombre: 'Perfumes Test', sector: 'Perfumería', pais: 'BO', mercado: 'Santa Cruz', moneda: 'BOB', producto: 'Perfume de 50 ml', descripcion: '' },
    finanzas: { costo_unitario: 60, otros_costos_unitarios: 25, presupuesto_marketing: 1000, margen_objetivo: 0.4 },
    recursos: [{ id: 'demo-perfume-1' }]
  };
  fs.writeFileSync(path.join(mision, 'pedido.json'), JSON.stringify(brief));
  const finanzas = {
    viable: true, moneda: 'BOB', precio_propuesto: 149, calculado_por: 'reset/herramientas/finanzas.mjs'
  };
  fs.writeFileSync(path.join(mision, 'finanzas.json'), JSON.stringify(finanzas));
  const briefJson = {
    negocio: 'Perfumes Test', producto: 'Perfume de 50 ml', mercado: 'Santa Cruz', moneda: 'BOB',
    precio_aprobado: 149, oferta: 'Oferta <b>especial</b> para ti',
    beneficios: ['Aroma duradero', 'Ingredientes naturales', '<script>alert(1)</script>'],
    mensaje_principal: 'El perfume que te define',
    publico: 'Mujeres 25-45 años',
    identidad_visual: { color_principal: '#1f2937', color_secundario: '#f59e0b', tono: 'elegante' },
    recursos: ['recursos/demo-perfume-1.jpg'],
    llamada_accion: { texto: 'Pídelo por WhatsApp', url: 'https://wa.me/59170000000' },
    restricciones: ['No prometer resultados']
  };
  fs.writeFileSync(path.join(mision, 'brief.json'), JSON.stringify(briefJson));
  return { raiz, mision };
}

function landingCmd(mision) {
  return spawnSync(process.execPath, [path.join(HERR, 'landing.mjs'), mision], { encoding: 'utf8' });
}

function leerHtml(mision) {
  return fs.readFileSync(path.join(mision, 'landing', 'index.html'), 'utf8');
}

function leerCss(mision) {
  return fs.readFileSync(path.join(mision, 'landing', 'estilos.css'), 'utf8');
}

test('landing: genera index.html, estilos.css e img/', () => {
  const { mision } = entorno();
  const r = landingCmd(mision);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(mision, 'landing', 'index.html')));
  assert.ok(fs.existsSync(path.join(mision, 'landing', 'estilos.css')));
  assert.ok(fs.existsSync(path.join(mision, 'landing', 'img', 'demo-perfume-1.jpg')));
});

test('landing: no contiene <script> en el HTML generado', () => {
  const { mision } = entorno();
  landingCmd(mision);
  const html = leerHtml(mision);
  assert.equal(html.includes('<script'), false);
});

test('landing: escapa HTML en oferta y beneficios', () => {
  const { mision } = entorno();
  landingCmd(mision);
  const html = leerHtml(mision);
  assert.ok(html.includes('&lt;b&gt;especial&lt;/b&gt;'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.equal(html.includes('<b>'), false);
  assert.equal(html.includes('<script>'), false);
});

test('landing: muestra precio "Bs 149" para BOB', () => {
  const { mision } = entorno();
  landingCmd(mision);
  const html = leerHtml(mision);
  assert.ok(html.includes('Bs 149'));
});

test('landing: rechaza URL javascript: en CTA', () => {
  const { raiz, mision } = entorno();
  const briefPath = path.join(mision, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(briefPath, 'utf8'));
  brief.llamada_accion.url = 'javascript:alert(1)';
  fs.writeFileSync(briefPath, JSON.stringify(brief));
  const r = landingCmd(mision);
  assert.notEqual(r.status, 0, 'the contract rejects a non-https CTA');
  assert.match(r.stderr, /llamada_accion\.url/);
  assert.equal(fs.existsSync(path.join(mision, 'landing', 'index.html')), false);
});

test('landing: rechaza imagen con ../ (path traversal)', () => {
  const { raiz, mision } = entorno();
  const briefPath = path.join(mision, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(briefPath, 'utf8'));
  brief.recursos = ['recursos/../etc/passwd'];
  fs.writeFileSync(briefPath, JSON.stringify(brief));
  const r = landingCmd(mision);
  assert.notEqual(r.status, 0, 'the contract rejects a path outside recursos/');
  assert.match(r.stderr, /recursos\[0\]/);
  assert.equal(fs.existsSync(path.join(mision, 'landing', 'img', 'passwd')), false);
});

test('landing: CSS usa variables de color del brief', () => {
  const { mision } = entorno();
  landingCmd(mision);
  const css = leerCss(mision);
  assert.ok(css.includes('--color-principal: #1f2937'));
  assert.ok(css.includes('--color-secundario: #f59e0b'));
});

test('landing: HTML tiene meta viewport', () => {
  const { mision } = entorno();
  landingCmd(mision);
  const html = leerHtml(mision);
  assert.ok(html.includes('<meta name="viewport"'));
});

test('landing: CSS es responsive (media query)', () => {
  const { mision } = entorno();
  landingCmd(mision);
  const css = leerCss(mision);
  assert.ok(css.includes('@media (min-width: 768px)'));
});

test('landing: colores que no son #RRGGBB se rechazan', () => {
  const { raiz, mision } = entorno();
  const briefPath = path.join(mision, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(briefPath, 'utf8'));
  brief.identidad_visual.color_principal = 'rojo';
  brief.identidad_visual.color_secundario = 'azul';
  fs.writeFileSync(briefPath, JSON.stringify(brief));
  const r = landingCmd(mision);
  assert.notEqual(r.status, 0, 'the contract rejects a color that is not #RRGGBB');
  assert.match(r.stderr, /identidad_visual\.color_principal/);
});

test('landing: un recurso que enlaza fuera de la misión no se copia', () => {
  const { mision } = entorno();
  const afuera = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-afuera-'));
  fs.writeFileSync(path.join(afuera, 'secreto.svg'), '<svg/>');
  fs.symlinkSync(path.join(afuera, 'secreto.svg'), path.join(mision, 'recursos', 'secreto.svg'));
  const briefPath = path.join(mision, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(briefPath, 'utf8'));
  brief.recursos = ['recursos/secreto.svg'];
  fs.writeFileSync(briefPath, JSON.stringify(brief));
  const r = landingCmd(mision);
  assert.equal(r.status, 0);
  assert.equal(fs.existsSync(path.join(mision, 'landing', 'img', 'secreto.svg')), false);
  fs.rmSync(afuera, { recursive: true, force: true });
});