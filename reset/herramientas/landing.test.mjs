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
    path.join(RECURSOS_DEMO, 'demo-perfume-1.svg'),
    path.join(mision, 'recursos', 'demo-perfume-1.svg')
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
    recursos: ['recursos/demo-perfume-1.svg'],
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
  assert.ok(fs.existsSync(path.join(mision, 'landing', 'img', 'demo-perfume-1.svg')));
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
// ── Motor de plantillas: bloques anidados y una sola pasada ──────────────────
const { renderizarPlantilla } = await import('./landing.mjs');

test('plantilla: un #if simple antes de un #if con else se empareja bien', () => {
  const t = '{{#if a}}A{{/if}}|{{#if b}}B{{else}}sin B{{/if}}';
  assert.equal(renderizarPlantilla(t, { a: 'x', b: '' }), 'A|sin B');
  assert.equal(renderizarPlantilla(t, { a: '', b: 'x' }), '|B');
  assert.equal(renderizarPlantilla(t, { a: 'x', b: 'x' }), 'A|B');
});

test('plantilla: #if anidados, con y sin else, también dentro de #each', () => {
  const t = '{{#if a}}[{{#if b}}ab{{else}}a{{/if}}]{{else}}{{#if b}}b{{else}}nada{{/if}}{{/if}}';
  assert.equal(renderizarPlantilla(t, { a: 1, b: 1 }), '[ab]');
  assert.equal(renderizarPlantilla(t, { a: 1, b: 0 }), '[a]');
  assert.equal(renderizarPlantilla(t, { a: 0, b: 1 }), 'b');
  assert.equal(renderizarPlantilla(t, { a: 0, b: 0 }), 'nada');
  const lista = '{{#if xs}}<ul>{{#each xs}}<li>{{#if marca}}★{{/if}}{{this}}</li>{{/each}}</ul>{{else}}vacía{{/if}}';
  assert.equal(renderizarPlantilla(lista, { xs: ['a<b', 'c'], marca: 1 }), '<ul><li>★a&lt;b</li><li>★c</li></ul>');
  assert.equal(renderizarPlantilla(lista, { xs: [] }), 'vacía');
  assert.equal(renderizarPlantilla('{{#if o.p}}sí{{/if}}', { o: { p: 1 } }), 'sí');
});

test('plantilla: un valor que trae {{otra}} no se vuelve a expandir', () => {
  const t = '{{oferta}} · {{precio}}';
  assert.equal(renderizarPlantilla(t, { oferta: 'Lleva 2 por {{precio}}', precio: 'Bs 149' }), 'Lleva 2 por {{precio}} · Bs 149');
});

test('plantilla: una variable sin dato queda escrita; un bloque sin cerrar es un error', () => {
  assert.equal(renderizarPlantilla('a {{nada}} b', {}), 'a {{nada}} b');
  assert.throws(() => renderizarPlantilla('{{#if a}}sin cierre', { a: 1 }), /plantilla: falta \{\{\/if\}\}/);
  assert.throws(() => renderizarPlantilla('x{{/if}}', {}), /plantilla: \{\{\/if\}\} sin abrir/);
  assert.throws(() => renderizarPlantilla('{{#each xs}}{{/if}}', { xs: [] }), /plantilla: \{\{\/if\}\} cierra un \{\{#each\}\}/);
  assert.throws(() => renderizarPlantilla('{{else}}', {}), /plantilla: \{\{else\}\} fuera de un \{\{#if\}\}/);
});

// ── Plantilla "vitrina": siempre presentable, sin rellenos ni precio repetido ──
function conBrief(cambio) {
  const e = entorno();
  const p = path.join(e.mision, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(p, 'utf8'));
  cambio(brief);
  fs.writeFileSync(p, JSON.stringify(brief));
  const r = landingCmd(e.mision);
  assert.equal(r.status, 0, r.stderr);
  return { ...e, html: leerHtml(e.mision), css: leerCss(e.mision) };
}

test('vitrina: la fuente viaja con la landing (sin CDN) y lleva su licencia', () => {
  const { mision, css, html } = conBrief(() => {});
  for (const f of ['bricolage-grotesque-latin.woff2', 'OFL.txt']) assert.ok(fs.existsSync(path.join(mision, 'landing', 'fuentes', f)), f);
  assert.match(css, /url\("fuentes\/bricolage-grotesque-latin\.woff2"\) format\("woff2"\)/);
  assert.doesNotMatch(css + html, /https?:\/\/(fonts\.|cdn)/);
});

test('vitrina: una imagen de relleno no se muestra; sin foto real el arco lleva la inicial del negocio', () => {
  const { html } = conBrief(() => {});
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /class="vitrina-inicial"[^>]*>P</);
  assert.doesNotMatch(html, /placeholder/i);
});

test('vitrina: una foto real va en el arco', () => {
  const e = entorno();
  fs.writeFileSync(path.join(e.mision, 'recursos', 'foto.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  const p = path.join(e.mision, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(p, 'utf8'));
  brief.recursos = ['recursos/demo-perfume-1.svg', 'recursos/foto.jpg'];
  fs.writeFileSync(p, JSON.stringify(brief));
  assert.equal(landingCmd(e.mision).status, 0);
  const html = leerHtml(e.mision);
  assert.match(html, /<img src="img\/foto\.jpg" alt="Perfume de 50 ml"/);
  assert.doesNotMatch(html, /vitrina-inicial/);
});

test('vitrina: el botón no repite el precio que ya muestra la etiqueta', () => {
  const { html } = conBrief((b) => { b.llamada_accion.texto = 'Pide por WhatsApp (149 Bs)'; });
  assert.match(html, />Pide por WhatsApp</);
  assert.doesNotMatch(html, /\(149 Bs\)/);
  assert.equal(html.match(/Bs 149/g).length, 1, 'el precio formateado aparece una vez, en la etiqueta');
});

test('vitrina: el texto sobre los colores de la marca siempre se lee (contraste)', () => {
  const claro = conBrief((b) => { b.identidad_visual = { color_principal: '#F5E04B', color_secundario: '#FFFFFF', tono: 'x' }; }).css;
  assert.match(claro, /--tinta-sobre-principal: #1[0-9a-f]{5};/i);
  assert.match(claro, /--tinta-sobre-secundario: #1[0-9a-f]{5};/i);
  // un principal claro no sirve como color de títulos sobre el papel: se oscurece
  const titulo = /--titulo: (#[0-9a-f]{6});/i.exec(claro)[1];
  assert.notEqual(titulo.toLowerCase(), '#f5e04b');
  // si el principal no se lee pero el secundario sí, los títulos usan el secundario
  const rosa = conBrief((b) => { b.identidad_visual = { color_principal: '#F2C6D3', color_secundario: '#7A1F3D', tono: 'x' }; }).css;
  assert.match(rosa, /--titulo: #7a1f3d;/i);
  const oscuro = conBrief((b) => { b.identidad_visual = { color_principal: '#1F3A5F', color_secundario: '#E8B04B', tono: 'x' }; }).css;
  assert.match(oscuro, /--tinta-sobre-principal: #fff[0-9a-f]{3};/i);
  assert.match(oscuro, /--titulo: #1f3a5f;/i);
});

test('vitrina: un documento subido (pdf o md) nunca va a la landing como imagen', () => {
  const e = entorno();
  fs.writeFileSync(path.join(e.mision, 'recursos', 'rec_abcdefghij.pdf'), '%PDF-1.4\n');
  fs.writeFileSync(path.join(e.mision, 'recursos', 'rec_klmnopqrst.md'), '# Lista de precios\n');
  fs.writeFileSync(path.join(e.mision, 'recursos', 'foto.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  const p = path.join(e.mision, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(p, 'utf8'));
  brief.recursos = ['recursos/rec_abcdefghij.pdf', 'recursos/rec_klmnopqrst.md', 'recursos/foto.jpg'];
  fs.writeFileSync(p, JSON.stringify(brief));
  const r = landingCmd(e.mision);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /brief.json inválido: recursos\[0\] debe ser una imagen \.jpg, \.png, \.webp o \.svg; los documentos son referencia, no van en el brief/);
  assert.match(r.stderr, /recursos\[1\]/);
  assert.equal(fs.existsSync(path.join(e.mision, 'landing', 'img', 'rec_abcdefghij.pdf')), false, 'el documento no se publica');
});
