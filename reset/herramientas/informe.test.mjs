import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calcularFinanzas } from './finanzas.mjs';
import { generarInforme } from './informe.mjs';
import { registrar } from './plan.mjs';

const escribir = (dir, nombre, datos) => fs.writeFileSync(path.join(dir, nombre), JSON.stringify(datos));
const leer = (dir, nombre) => fs.readFileSync(path.join(dir, nombre), 'utf8');
const pedidoDe = (dir) => JSON.parse(leer(dir, 'pedido.json'));

function mision(t, { moneda = 'BOB', presupuesto = 1000, comision = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'reset-informe-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  escribir(dir, 'pedido.json', {
    pedido: 'Prepara una campaña comercial',
    negocio: { nombre: 'Perfumería de prueba', sector: 'Perfumería', pais: 'BO', mercado: 'Santa Cruz', moneda, producto: 'Perfume de 50 ml' },
    finanzas: { costo_unitario: 60, otros_costos_unitarios: 25, presupuesto_marketing: presupuesto, margen_objetivo: 0.4, tasa_comision: comision },
    recursos: []
  });
  return dir;
}

function informe(dir) {
  assert.equal(generarInforme(dir), path.join(dir, 'informe.md'));
  return leer(dir, 'informe.md');
}

test('informe: perfume de prueba con precio competitivo, competencia y próximos pasos', (t) => {
  const dir = mision(t);
  const competidores = [
    ['Tienda A de prueba', 190, 'Perfume floral 50 ml', 'floral'],
    ['Tienda B de prueba', 210, 'Extracto 30 ml', 'extracto'],
    ['Tienda C de prueba', 479, 'Perfume fresco 50 ml', 'fresco']
  ].map(([nombre, precio, producto, ruta]) => ({
    nombre, precio, producto, moneda: 'BOB', alcance: 'nacional', pais: 'BO',
    fuente: `https://example.com/${ruta}`, consultado_en: '2026-12-11'
  }));
  const investigacion = { consultado_en: '2026-12-11', mercado: 'Santa Cruz', competidores, oportunidades: [], limitaciones: ['Datos de prueba.'] };
  escribir(dir, 'investigacion.json', investigacion);
  const justificacion = 'Queda por debajo del menor precio comparable.';
  escribir(dir, 'finanzas.json', calcularFinanzas(pedidoDe(dir), investigacion, { elegir: 'competitivo', justificacion }));
  escribir(dir, 'brief.json', {
    negocio: 'Perfumería de prueba', producto: 'Perfume de 50 ml', mercado: 'Santa Cruz', moneda: 'BOB', precio_aprobado: 189,
    oferta: 'Entrega en Santa Cruz', mensaje_principal: 'Tu aroma de todos los días', beneficios: ['Entrega local'], publico: 'Compradores en Santa Cruz',
    identidad_visual: { color_principal: '#1f2937', color_secundario: '#f59e0b', tono: 'amable' }, recursos: [],
    llamada_accion: { texto: 'Pide por WhatsApp', url: 'https://wa.me/59170000000' }, restricciones: []
  });
  const motivos = ['Arrancar con las referencias locales.', 'Ajustar el mensaje al formato del producto.'];
  for (const motivo of motivos) registrar(dir, { motivo, acciones: [{ accion: 'WAIT' }], tareas: [] });
  escribir(dir, 'revision.json', { aprobado: true, intento: 1, comprobaciones: [{ nombre: 'precio', ok: true }], devoluciones: [] });
  escribir(dir, 'resultado.json', { estado: 'listo', tipo: 'enlace', resumen: 'Campaña comercial preparada', advertencias: ['Verifica el stock antes de publicar.'] });

  const md = informe(dir);
  assert.deepEqual([...md.matchAll(/^## (.+)$/gm)].map(([, titulo]) => titulo), [
    'En una frase', 'Tu precio', 'Tu inversión en publicidad', 'Tu competencia', 'Qué cambió durante el trabajo',
    'Tu mensaje', 'Próximos 7 días', 'Limitaciones'
  ]);
  assert.match(md, /Campaña comercial preparada.*precio recomendado es Bs 189\./);
  assert.match(md, /Precio mínimo.*Bs 141\.67/);
  assert.match(md, /te quedan Bs 104 por venta/);
  assert.match(md, /\*\*Competitivo \(elegida\)\*\* \| Bs 189 \| Bs 104 \| Bs 104 \| 10 \| Sí/);
  assert.ok(md.includes(justificacion));
  assert.match(md, /Presupuesto indicado.*Bs 1000/);
  assert.match(md, /No pagues más de Bs 104 por cada venta/);
  assert.match(md, /Ventas para recuperar el presupuesto.*10\./);
  for (const { nombre, precio, producto, fuente } of competidores) {
    assert.ok(md.includes(`| ${nombre} | Bs ${precio} | ${producto} | [Ver fuente](<${fuente}>) |`));
  }
  assert.ok(md.includes(`**Versión 1.** ${motivos[0]}\n- **Versión 2.** ${motivos[1]}`));
  assert.equal(md.split(motivos[1]).length, 2);
  assert.match(md, /Tu aroma de todos los días[\s\S]+- Entrega local/);
  assert.match(md, /Llamada a la acción.*Pide por WhatsApp.*https:\/\/wa\.me\//);
  assert.match(md, /Publica el anuncio.*«Pide por WhatsApp»/);
  assert.match(md, /compáralas con las 10.*\n- Revisa los precios en las fuentes/);
  assert.match(md, /- Verifica el stock antes de publicar\.\n- La contribución unitaria/);
  const datos = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.json')).map((f) => leer(dir, f)).join('\n');
  const cifras = /\d+(?:\.\d+)?/g;
  const registradas = new Set(datos.match(cifras));
  assert.deepEqual(md.replace('Próximos 7 días', '').match(cifras).filter((n) => !registradas.has(n)), []);
  assert.equal(informe(dir), md);
});

test('informe: finanzas antiguas y un único plan, con presupuesto cero y moneda del pedido', (t) => {
  const dir = mision(t, { moneda: 'USD', presupuesto: 0 });
  const { presupuesto_marketing: _presupuesto, ...finanzas } = calcularFinanzas(pedidoDe(dir));
  escribir(dir, 'finanzas.json', finanzas);
  registrar(dir, { motivo: 'Plan inicial.', acciones: [{ accion: 'WAIT' }], tareas: [] });

  const md = informe(dir);
  assert.doesNotMatch(md, /Estrategias de precio|Qué cambió durante el trabajo|Plan inicial\.|Publica el anuncio/);
  assert.match(md, /precio recomendado es USD 149/);
  assert.match(md, /Presupuesto indicado.*USD 0/);
  assert.match(md, /Ventas para recuperar el presupuesto.*0\./);
});

test('informe: una misión sin precio viable conserva las advertencias y evita recomendar cifras o publicar', (t) => {
  const dir = mision(t, { comision: 0.6 });
  escribir(dir, 'finanzas.json', calcularFinanzas(pedidoDe(dir)));
  escribir(dir, 'resultado.json', { estado: 'listo', tipo: 'informe', resumen: 'Se completó el análisis', advertencias: ['Revisa los costos antes de elegir una oferta.'] });

  const md = informe(dir);
  assert.match(md, /precio recomendado queda por definir/);
  assert.match(md, /Revisa los costos antes de elegir una oferta/);
  assert.match(md, /no existe un precio que la cumpla/);
  assert.doesNotMatch(md, /No pagues más|Ventas para recuperar el presupuesto|Publica el anuncio|Bs null/);
});

test('informe: usa el plan vigente si falta su copia histórica y muestra los datos web como texto', (t) => {
  const dir = mision(t);
  registrar(dir, { motivo: 'Arranque.', acciones: [{ accion: 'WAIT' }], tareas: [] });
  escribir(dir, 'plan.json', { ...JSON.parse(leer(dir, 'plan.json')), version: 2, motivo: 'Se ajustó la oferta.' });
  escribir(dir, 'investigacion.json', { competidores: [
    { nombre: 'Tienda | <b>uno</b>\n## Título ajeno', precio: null, producto: '![foto](https://example.com/imagen)', fuente: 'javascript:alert(1)' },
    { nombre: 'Tienda de prueba', precio: 210, moneda: 'EUR', producto: 'Perfume', fuente: 'https://example.com/producto?q=a|b' }
  ] });
  const md = informe(dir);
  assert.match(md, /Versión 1.*Arranque\.\n- \*\*Versión 2.*Se ajustó la oferta\./);
  assert.ok(md.includes(String.raw`Tienda \| \<b\>uno\</b\> \#\# Título ajeno | Sin precio informado | \!\[foto\](https://example.com/imagen) | —`));
  assert.match(md, /EUR 210.*https:\/\/example\.com\/producto\?q=a%7Cb/);
  assert.doesNotMatch(md, /javascript:|^## Título ajeno/m);
});
