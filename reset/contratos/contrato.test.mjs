// Pruebas del contrato ejecutable y de las herramientas de Samuel.
//   node --test "reset/**/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  IDENTIDADES, validarPedido, validarPlan, validarInvestigacion, validarFinanzasForma, validarBrief, validarGuion,
  validarRevision, validarResultado, validarEvento, textoContienePrecio, esUrlHttps
} from './esquemas.mjs';
import { calcularFinanzas, main as ejecutarFinanzas, precioPorRegla, precioMinimoCentavos } from '../herramientas/finanzas.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HERR = path.join(RAIZ, 'reset', 'herramientas');

const pedidoDemo = () => ({
  pedido: 'Prepara una campaña comercial para mi negocio',
  negocio: { nombre: 'Empresa de demostración', sector: 'Perfumería', pais: 'BO', mercado: 'Santa Cruz', moneda: 'BOB', producto: 'Perfume de 50 ml', descripcion: 'Demo' },
  finanzas: { costo_unitario: 60, otros_costos_unitarios: 25, presupuesto_marketing: 1000, margen_objetivo: 0.4 },
  recursos: []
});

// Fixture de PRUEBA: las URLs son de ejemplo y nunca se presentan como investigación real.
const investigacionDemo = () => ({
  consultado_en: '2026-12-11',
  mercado: 'Santa Cruz, BO',
  competidores: [
    { nombre: 'Tienda A (prueba)', alcance: 'nacional', pais: 'BO', producto: 'Perfume 50 ml', precio: 120, moneda: 'BOB', fuente: 'https://example.com/a', consultado_en: '2026-12-11' },
    { nombre: 'Tienda B (prueba)', alcance: 'nacional', pais: 'BO', producto: 'Perfume 50 ml', precio: 150, moneda: 'BOB', fuente: 'https://example.com/b', consultado_en: '2026-12-11' },
    { nombre: 'Tienda C (prueba)', alcance: 'nacional', pais: 'BO', producto: 'Perfume 50 ml', precio: 189, moneda: 'BOB', fuente: 'https://example.com/c', consultado_en: '2026-12-11' },
    { nombre: 'Ref. intl (prueba)', alcance: 'internacional', pais: 'MX', producto: 'Perfume 50 ml', precio: 500, moneda: 'MXN', fuente: 'https://example.com/mx', consultado_en: '2026-12-11' }
  ],
  oportunidades: ['Envío el mismo día'],
  limitaciones: ['Datos de prueba']
});

function investigacionPerfume() {
  const investigacion = investigacionDemo();
  // Valores de la misión archivada. Las URLs del fixture siguen siendo de ejemplo.
  investigacion.competidores = investigacion.competidores.slice(0, 3);
  Object.assign(investigacion.competidores[0], { nombre: 'Casa Mirra', producto: 'Perfume floral de 50 ml', precio: 190 });
  Object.assign(investigacion.competidores[1], { nombre: 'PARFUM SHOP Bolivia', producto: 'Extracto de 30 ml, sin formato de 50 ml', precio: 210 });
  Object.assign(investigacion.competidores[2], { nombre: 'Dunas Perfumes', producto: 'Mykonos Glitch 50 ml', precio: 479 });
  return investigacion;
}

const briefDemo = (precio = 149) => ({
  negocio: 'Empresa de demostración', producto: 'Perfume de 50 ml', mercado: 'Santa Cruz', moneda: 'BOB',
  precio_aprobado: precio, oferta: 'Envío gratis en Santa Cruz', beneficios: ['Fragancia duradera'],
  mensaje_principal: 'Tu aroma, todo el día', publico: 'Mujeres de 25 a 40 años en Santa Cruz',
  identidad_visual: { color_principal: '#1f2937', color_secundario: '#f59e0b', tono: 'elegante' },
  recursos: ['recursos/demo-perfume-1.jpg'],
  llamada_accion: { texto: 'Pídelo por WhatsApp', url: 'https://wa.me/59170000000' },
  restricciones: ['No prometer resultados']
});

function misionTemporal(archivos = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trb_prueba'));
  for (const [nombre, datos] of Object.entries(archivos)) fs.writeFileSync(path.join(dir, nombre), JSON.stringify(datos));
  return dir;
}

function correr(herramienta, args, env = {}) {
  return spawnSync(process.execPath, [path.join(HERR, herramienta), ...args], { encoding: 'utf8', env: { ...process.env, RESET_MISIONES: '', ...env } });
}

// ── pedido ──
test('pedido: el ejemplo del contrato es válido', () => {
  assert.deepEqual(validarPedido(pedidoDemo()).errores, []);
});

test('pedido: campo faltante, desconocido y valores fuera de rango', () => {
  const p = pedidoDemo();
  delete p.finanzas.otros_costos_unitarios;
  p.finanzas.margen_objetivo = 40;
  p.negocio.pais = 'Bolivia';
  p.extra = 1;
  const campos = validarPedido(p).errores.map((e) => e.campo);
  for (const c of ['finanzas.otros_costos_unitarios', 'finanzas.margen_objetivo', 'negocio.pais', 'extra']) assert.ok(campos.includes(c), c);
});

test('pedido: empresa_id opcional con formato', () => {
  const p = pedidoDemo();
  p.empresa_id = 'emp_abc123def4';
  assert.equal(validarPedido(p).ok, true);
  p.empresa_id = '../otra';
  assert.equal(validarPedido(p).ok, false);
});

test('pedido: recursos solo como ids, nunca rutas', () => {
  const p = pedidoDemo();
  p.recursos = [{ id: '../../etc/passwd' }];
  assert.equal(validarPedido(p).ok, false);
  p.recursos = [{ id: 'demo-perfume-1' }];
  assert.equal(validarPedido(p).ok, true);
});

// ── finanzas ──
test('finanzas: ejemplo del contrato (85 Bs, 40 %) → mínimo 141,67 y propuesto 149', () => {
  const r = calcularFinanzas(pedidoDemo(), investigacionDemo());
  assert.equal(r.costo_variable_unitario, 85);
  assert.equal(r.precio_minimo, 141.67);
  assert.equal(r.precio_propuesto, 149);
  assert.equal(r.origen_precio, 'regla');
  assert.equal(r.contribucion_unitaria, 64);
  assert.equal(r.margen_contribucion, 0.4295);
  assert.equal(r.cpa_maximo, 64);
  assert.equal(r.ventas_para_cubrir_presupuesto, 16);
  assert.equal(r.viable, true);
  assert.deepEqual(r.referencia_competencia, { n: 3, minimo: 120, mediana: 150, maximo: 189 }); // MXN no se mezcla
  assert.ok(r.supuestos.some((s) => s.includes('comisión')));
  assert.ok(r.advertencias.some((s) => s.includes('no es el beneficio neto')));
});

test('finanzas: con comisión, la fórmula usa 1 - margen - comisión', () => {
  const p = pedidoDemo();
  p.finanzas.tasa_comision = 0.1;
  const r = calcularFinanzas(p);
  assert.equal(r.precio_minimo, 170); // 85 / 0.5
  assert.equal(r.viable, true);
  assert.ok(r.margen_contribucion >= 0.4);
});

test('finanzas: margen + comisión ≥ 100 % → no viable, sin precio', () => {
  const p = pedidoDemo();
  p.finanzas.margen_objetivo = 0.7;
  p.finanzas.tasa_comision = 0.3;
  const r = calcularFinanzas(p);
  assert.equal(r.viable, false);
  assert.equal(r.precio_minimo, null);
  assert.equal(r.precio_propuesto, null);
});

test('finanzas: precio del agente debajo del mínimo → no viable con advertencia', () => {
  const r = calcularFinanzas(pedidoDemo(), undefined, { precio: 130 });
  assert.equal(r.viable, false);
  assert.equal(r.origen_precio, 'agente');
  assert.match(r.advertencias[0], /por debajo del mínimo/);
});

test('finanzas: regla de redondeo (terminación en 9 solo si sube ≤ 7 %)', () => {
  assert.equal(precioPorRegla(14167), 14900);
  assert.equal(precioPorRegla(1300), 1300); // 13 → 19 sería +46 %
  assert.equal(precioPorRegla(141667), 141900);
  assert.equal(precioMinimoCentavos(6000, 0.4, 0), 10000); // sin ruido de coma flotante
});

test('finanzas: --mercado escribe Bs 189 con los valores de trb_6febydvna2', (t) => {
  const pedido = pedidoDemo();
  pedido.finanzas.tasa_comision = 0;
  const investigacion = investigacionPerfume();
  const dir = misionTemporal({ 'pedido.json': pedido, 'investigacion.json': investigacion });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  ejecutarFinanzas([dir, '--mercado']);
  const r = JSON.parse(fs.readFileSync(path.join(dir, 'finanzas.json'), 'utf8'));
  assert.equal(r.precio_minimo, 141.67);
  assert.equal(r.precio_propuesto, 189);
  assert.equal(r.origen_precio, 'mercado');
  assert.equal(r.contribucion_unitaria, 104);
  assert.equal(r.viable, true);
  assert.ok(r.supuestos.some((s) => /Casa Mirra.*190 BOB/.test(s)));
});

test('finanzas: --mercado prioriza el tamaño entre los precios publicados en la misma moneda', () => {
  const pedido = pedidoDemo();
  const investigacion = investigacionDemo();
  const [otroTamano, mismoTamano, sinPrecio, otraMoneda] = investigacion.competidores;
  Object.assign(otroTamano, { producto: 'Perfume 150 ml, no disponible en 50 ml', precio: 170 });
  Object.assign(mismoTamano, { producto: 'Perfume 50ML', precio: 190 });
  sinPrecio.precio = null;
  otraMoneda.precio = 110;

  const comparable = calcularFinanzas(pedido, investigacion, { mercado: true });
  assert.equal(comparable.precio_propuesto, 189);
  assert.ok(comparable.supuestos.some((s) => /Tienda B.*190 BOB/.test(s)));
  assert.deepEqual(comparable.referencia_competencia, { n: 2, minimo: 170, mediana: 180, maximo: 190 });

  pedido.negocio.producto = 'Perfume de 100 ml';
  const sinMismoTamano = calcularFinanzas(pedido, investigacion, { mercado: true });
  assert.equal(sinMismoTamano.precio_propuesto, 169);
  assert.equal(sinMismoTamano.origen_precio, 'mercado');
  assert.ok(sinMismoTamano.supuestos.some((s) => /Tienda A.*170 BOB/.test(s)));
});

test('finanzas: --mercado incluye el mínimo y exige quedar estrictamente por debajo del piso', () => {
  const pedido = pedidoDemo();
  pedido.finanzas.otros_costos_unitarios = 14.5;
  pedido.finanzas.margen_objetivo = 0.5;
  const investigacion = investigacionDemo();
  investigacion.competidores = [investigacion.competidores[0]];
  const [competidor] = investigacion.competidores;
  competidor.precio = 149.01;

  const enElMinimo = calcularFinanzas(pedido, investigacion, { mercado: true });
  assert.equal(enElMinimo.precio_minimo, 149);
  assert.equal(enElMinimo.precio_propuesto, 149);
  assert.equal(enElMinimo.origen_precio, 'mercado');

  competidor.precio = 149;
  const enElPiso = calcularFinanzas(pedido, investigacion, { mercado: true });
  assert.equal(enElPiso.precio_propuesto, 149);
  assert.equal(enElPiso.origen_precio, 'regla');
  assert.ok(enElPiso.advertencias.some((a) => a.includes('piso de mercado')));
});

test('finanzas: --mercado conserva Bs 149 y advierte si el piso es Bs 140 o faltan precios', () => {
  const investigacion = investigacionDemo();
  investigacion.competidores = [investigacion.competidores[0]];
  investigacion.competidores[0].precio = 140;
  const conPisoBajo = calcularFinanzas(pedidoDemo(), investigacion, { mercado: true });
  assert.equal(conPisoBajo.precio_propuesto, 149);
  assert.equal(conPisoBajo.origen_precio, 'regla');
  assert.ok(conPisoBajo.advertencias.some((a) => /mínimo viable \(141\.67 BOB\).*piso de mercado \(140 BOB\)/.test(a)));

  const sinPrecios = calcularFinanzas(pedidoDemo(), undefined, { mercado: true });
  assert.equal(sinPrecios.precio_propuesto, 149);
  assert.equal(sinPrecios.origen_precio, 'regla');
  assert.ok(sinPrecios.advertencias.some((a) => a.includes('no hay precios de competencia en BOB')));
});

test('finanzas: --estrategias compara las cinco ofertas del perfume y conserva el precio principal', (t) => {
  const dir = misionTemporal({ 'pedido.json': pedidoDemo(), 'investigacion.json': investigacionPerfume() });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const r = ejecutarFinanzas([dir, '--estrategias']);
  assert.equal(r.precio_propuesto, 149);
  assert.equal(r.origen_precio, 'regla');
  assert.deepEqual(r.estrategias.map((e) => [
    e.nombre, e.precio, e.contribucion_unitaria, e.margen_contribucion, e.cpa_maximo, e.ventas_para_cubrir_presupuesto, e.viable
  ]), [
    ['penetracion', 149, 64, 0.4295, 64, 16, true],
    ['competitivo', 189, 104, 0.5503, 104, 10, true],
    ['posicionamiento_premium', 329, 244, 0.7416, 244, 5, true],
    ['pack_2', 359, 189, 0.5265, 189, 6, true],
    ['lanzamiento', 169, 84, 0.497, 84, 12, true]
  ]);
  assert.match(r.estrategias[2].supuestos, /2 precios comparables \(334\.5 BOB\)/);
  assert.match(r.estrategias[4].supuestos, /temporal.*primeras 12 ventas/);
  // Prices a customer reads: whole numbers ending in 9, never 359.1 or 170.1.
  for (const e of r.estrategias.filter((x) => x.precio !== null)) {
    assert.ok(Number.isInteger(e.precio) && e.precio % 10 === 9, `${e.nombre}: ${e.precio}`);
  }
  assert.deepEqual(validarFinanzasForma(r).errores, []);

  ejecutarFinanzas([dir, '--mercado']);
  const mercado = ejecutarFinanzas([dir, '--estrategias']);
  assert.equal(mercado.precio_propuesto, 189);
  assert.equal(mercado.origen_precio, 'mercado');
  assert.deepEqual(mercado.estrategias, r.estrategias);

  ejecutarFinanzas([dir, '--precio', '179']);
  const agente = ejecutarFinanzas([dir, '--estrategias']);
  assert.equal(agente.precio_propuesto, 179);
  assert.equal(agente.origen_precio, 'agente');
});

test('finanzas: premium admite igualdad con la mediana y nunca la excede', () => {
  const investigacion = investigacionPerfume();
  const [piso, , otroComparable] = investigacion.competidores;
  otroComparable.precio = 210;
  piso.precio = 187.99; // La mediana exacta de los dos es 198,995.
  const premium = () => calcularFinanzas(pedidoDemo(), investigacion, { estrategias: true }).estrategias[2];
  assert.equal(premium().precio, 189);
  piso.precio = 188;
  assert.equal(premium().precio, 199);
  piso.precio = 190;
  otroComparable.precio = null;
  assert.equal(premium().precio, null);
  assert.equal(premium().viable, false);
});

test('finanzas: marca las estrategias sin respaldo o por debajo del margen como no viables', () => {
  const pedido = pedidoDemo();
  const investigacion = investigacionPerfume();
  investigacion.competidores[0].precio = 150;
  const [, competitivo, , pack, lanzamiento] = calcularFinanzas(pedido, investigacion, { estrategias: true }).estrategias;
  assert.equal(competitivo.precio, 149);
  assert.equal(pack.precio, 279);
  assert.equal(pack.margen_contribucion, 0.3907);
  assert.equal(pack.viable, false);
  assert.match(pack.supuestos, /No alcanza el margen objetivo de 40 %/);
  assert.equal(lanzamiento.precio, 129);
  assert.equal(lanzamiento.viable, false);

  pedido.negocio.producto = 'Perfume de 100 ml';
  const sinComparables = calcularFinanzas(pedido, investigacion, { estrategias: true });
  assert.equal(sinComparables.estrategias[0].viable, true);
  assert.ok(sinComparables.estrategias.slice(1).every((e) => !e.viable && e.precio === null));
  assert.deepEqual(validarFinanzasForma(sinComparables).errores, []);

  pedido.finanzas.tasa_comision = 0.6;
  const sinPrecioViable = calcularFinanzas(pedido, undefined, { estrategias: true });
  assert.equal(sinPrecioViable.precio_propuesto, null);
  assert.ok(sinPrecioViable.estrategias.every((e) => !e.viable && e.precio === null));
});

test('finanzas: --elegir competitivo guarda 189 y conserva la elección al comparar de nuevo', (t) => {
  const dir = misionTemporal({ 'pedido.json': pedidoDemo(), 'investigacion.json': investigacionPerfume() });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const argumentos = [dir, '--elegir', 'competitivo', '--justificacion', 'Queda debajo del piso comparable.'];
  const salida = correr('finanzas.mjs', argumentos);
  assert.equal(salida.status, 0, salida.stderr);
  const ruta = path.join(dir, 'finanzas.json');
  const r = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.equal(r.precio_propuesto, 189);
  assert.equal(r.origen_precio, 'estrategia');
  assert.equal(r.estrategia_elegida, 'competitivo');
  assert.equal(r.justificacion_precio, argumentos.at(-1));
  assert.deepEqual(validarFinanzasForma(r).errores, []);
  assert.deepEqual(ejecutarFinanzas([dir, '--estrategias']), r);
});

test('finanzas: rechaza elecciones inválidas sin sobrescribir finanzas.json', (t) => {
  const investigacion = investigacionPerfume();
  investigacion.competidores[0].precio = 150;
  const dir = misionTemporal({ 'pedido.json': pedidoDemo(), 'investigacion.json': investigacion });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  ejecutarFinanzas([dir, '--estrategias']);
  const ruta = path.join(dir, 'finanzas.json');
  const anterior = fs.readFileSync(ruta, 'utf8');
  for (const [args, error] of [
    [['pack_2', '--justificacion', 'Oferta de dos unidades.'], /no es viable/],
    [['otra', '--justificacion', 'Explicación.'], /Estrategia desconocida/],
    [['competitivo'], /--justificacion requiere/],
    [['competitivo', '--justificacion', '   '], /--justificacion requiere/],
    [['competitivo', '--justificacion', 'a'.repeat(401)], /400 caracteres/]
  ]) {
    const salida = correr('finanzas.mjs', [dir, '--elegir', ...args]);
    assert.equal(salida.status, 1, salida.stderr);
    assert.match(salida.stderr, error);
    assert.equal(fs.readFileSync(ruta, 'utf8'), anterior);
  }
});

// ── otros esquemas ──
test('plan v2: identidades, acciones de GOD, dependencias y ciclos', () => {
  const bueno = {
    motivo: 'Plan inicial',
    acciones: [{ accion: 'DELEGATE_PARALLEL', destino: 'jefe-mercado', tarea: 't1' }],
    tareas: [
      { id: 't1', agente: 'investigador-mercado', objetivo: 'x', dependencias: [], herramientas: ['websearch'], entregable: 'investigacion.json' },
      { id: 't2', agente: 'especialista-precios', objetivo: 'x', dependencias: ['t1'], herramientas: ['finanzas.mjs'], entregable: 'finanzas.json' }
    ]
  };
  assert.deepEqual(validarPlan(bueno).errores, []);
  const malo = structuredClone(bueno);
  malo.tareas[0].agente = 'hacker';
  malo.tareas[1].herramientas = ['bash'];
  malo.tareas[1].dependencias = ['t9'];
  assert.equal(validarPlan(malo).ok, false);
  assert.ok(validarPlan(malo).errores.length >= 3);
  const ciclo = structuredClone(bueno);
  ciclo.tareas[0].dependencias = ['t2'];
  assert.ok(validarPlan(ciclo).errores.some((e) => e.mensaje.includes('ciclo')));
  const aEspecialista = structuredClone(bueno);
  aEspecialista.acciones[0].destino = 'investigador-mercado';
  assert.ok(validarPlan(aEspecialista).errores.some((e) => e.mensaje.includes('solo delega a jefes')));
  const otroDepto = structuredClone(bueno);
  otroDepto.acciones[0].destino = 'jefe-finanzas';
  assert.ok(validarPlan(otroDepto).errores.some((e) => e.mensaje.includes('otro departamento')));
  // una versión nueva puede depender de tareas de versiones anteriores, pero no repetir ids
  const v2 = { motivo: 'Ampliar el análisis al segmento premium', acciones: [{ accion: 'REPLAN' }], tareas: [{ id: 't3', agente: 'jefe-mercado', objetivo: 'y', dependencias: ['t1'], herramientas: [], entregable: 'investigacion.json' }] };
  assert.deepEqual(validarPlan(v2, bueno.tareas).errores, []);
  v2.tareas[0].id = 't1';
  assert.equal(validarPlan(v2, bueno.tareas).ok, false);
});

test('PLAN declara tareas y EXTEND_PLAN agrega tareas conservando las previas', () => {
  const previa = {
    id: 't1', agente: 'investigador-mercado', objetivo: 'Identificar precios comparables',
    dependencias: [], herramientas: ['websearch'], entregable: 'investigacion.json'
  };
  const inicial = { motivo: 'Primera fase', acciones: [{ accion: 'PLAN' }], tareas: [previa] };
  assert.deepEqual(validarPlan(inicial).errores, []);

  const extension = {
    motivo: 'Programar el cálculo de precios',
    acciones: [{ accion: 'EXTEND_PLAN' }, { accion: 'DELEGATE', destino: 'jefe-finanzas', tarea: 't2' }],
    tareas: [{
      id: 't2', agente: 'especialista-precios', objetivo: 'Calcular el precio',
      dependencias: ['t1'], herramientas: ['finanzas.mjs'], entregable: 'finanzas.json'
    }]
  };
  assert.deepEqual(validarPlan(extension, inicial.tareas).errores, []);
  const modifica = { ...extension, tareas: [...extension.tareas, { ...previa, objetivo: 'Buscar en otro mercado' }] };
  assert.ok(validarPlan(modifica, inicial.tareas).errores.some((e) => e.campo === 'tareas[1].id' && /EXTEND_PLAN/.test(e.mensaje)));

  for (const accion of ['CANCEL_TASK', 'CHANGE_PRIORITY']) {
    const altera = { ...extension, acciones: [...extension.acciones, { accion, tarea: 't1' }] };
    assert.ok(validarPlan(altera, inicial.tareas).errores.some((e) => e.campo === 'acciones[2].tarea' && /EXTEND_PLAN/.test(e.mensaje)));
  }
});

test('REPLAN exige un motivo de al menos 20 caracteres sin espacios en los extremos', () => {
  const plan = { acciones: [{ accion: 'REPLAN' }], tareas: [] };
  for (const motivo of [undefined, '   ', `   ${'a'.repeat(19)}   `]) {
    assert.ok(validarPlan({ ...plan, motivo }).errores.some(({ campo }) => campo === 'motivo'));
  }
  assert.deepEqual(validarPlan({ ...plan, motivo: 'a'.repeat(20) }).errores, []);
});

test('investigación: fuente https obligatoria', () => {
  const inv = investigacionDemo();
  assert.deepEqual(validarInvestigacion(inv).errores, []);
  inv.competidores[0].fuente = 'http://example.com';
  assert.equal(validarInvestigacion(inv).ok, false);
});

test('URL HTTPS: rechaza espacios, comillas, ángulos y caracteres de control', () => {
  assert.equal(esUrlHttps('https://www.ejemplo.com/a?b=1'), true);
  for (const caracter of [' ', '\u00a0', '"', "'", '<', '>', '\n', '\u0000', '\u007f', '\u009f']) {
    assert.equal(esUrlHttps(`https://www.ejemplo.com/a${caracter}b`), false, JSON.stringify(caracter));
  }
});

test('brief: el precio tiene que ser el de finanzas y la URL https', () => {
  const fin = calcularFinanzas(pedidoDemo(), investigacionDemo());
  assert.deepEqual(validarBrief(briefDemo(149), fin).errores, []);
  assert.equal(validarBrief(briefDemo(139), fin).ok, false);
  const b = briefDemo();
  b.llamada_accion.url = 'javascript:alert(1)';
  b.recursos = ['../secreto.jpg'];
  assert.equal(validarBrief(b, fin).errores.length, 2);
});

test('guion: duración total con cierre y precio del brief', () => {
  const g = { escenas: [{ texto: 'a', recurso: null, segundos: 3 }, { texto: 'b', recurso: 'recursos/x.jpg', segundos: 3 }, { texto: 'c', recurso: null, segundos: 3 }], cierre: { texto: 'Pídelo ya', precio_texto: 'Bs 149', segundos: 3 } };
  assert.deepEqual(validarGuion(g, briefDemo()).errores, []);
  g.cierre.precio_texto = 'Bs 139';
  assert.equal(validarGuion(g, briefDemo()).ok, false);
  assert.ok(textoContienePrecio('Bs 1.499,00', 1499));
  assert.ok(textoContienePrecio('$149.90', 149.9));
});

test('revisión, resultado y evento', () => {
  assert.equal(validarRevision({ aprobado: true, intento: 1, comprobaciones: [{ nombre: 'x', ok: false, detalle: '' }], devoluciones: [] }).ok, false);
  assert.equal(validarResultado({ estado: 'listo', tipo: 'enlace', resumen: 'Campaña lista', advertencias: [] }).ok, true);
  assert.equal(validarEvento({ agente: 'mercado', estado: 'trabajando', mensaje: 'ok', ts: new Date().toISOString(), artefacto: { tipo: 'x', ruta: '../a' } }).ok, false);
  const ts = new Date().toISOString();
  assert.equal(validarEvento({ agente: 'finanzas', identidad: 'especialista-precios', rol: 'especialista', slot: 3, estado: 'trabajando', mensaje: 'ok', ts }).ok, true);
  assert.equal(validarEvento({ agente: 'mercado', identidad: 'especialista-precios', estado: 'trabajando', mensaje: 'ok', ts }).ok, false); // agente no coincide
  assert.equal(validarEvento({ agente: 'ceo', identidad: 'god', rol: 'god', slot: 99, estado: 'trabajando', mensaje: 'ok', ts }).ok, false);
});

// ── herramientas por línea de comandos ──
test('CLI: finanzas.mjs escribe finanzas.json y validar.mjs detecta una edición a mano', () => {
  const dir = misionTemporal({ 'pedido.json': pedidoDemo(), 'investigacion.json': investigacionDemo() });
  const r = correr('finanzas.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  const fin = JSON.parse(fs.readFileSync(path.join(dir, 'finanzas.json'), 'utf8'));
  assert.equal(fin.precio_propuesto, 149);
  assert.equal(correr('validar.mjs', [dir, 'finanzas.json']).status, 0);
  fin.precio_propuesto = 99;
  fs.writeFileSync(path.join(dir, 'finanzas.json'), JSON.stringify(fin));
  const v = correr('validar.mjs', [dir, 'finanzas.json']);
  assert.equal(v.status, 1);
  assert.match(v.stderr, /no coincide con el recálculo/);
  // eventos.jsonl quedó con el evento de finanzas y es válido
  assert.equal(correr('validar.mjs', [dir, 'eventos.jsonl']).status, 0);
});

test('CLI: validar.mjs acepta finanzas.json con precio de mercado o de estrategia y rechaza una edición a mano', (t) => {
  // Regresión de trb_t0dnpyoe8j: validar.mjs solo reconstruía el origen "agente" y rechazaba
  // todo precio de --mercado o --elegir, aunque lo hubiera escrito finanzas.mjs.
  const investigacion = investigacionDemo();
  investigacion.competidores = investigacion.competidores.filter((c) => c.moneda === 'BOB').slice(0, 2)
    .map((c, i) => ({ ...c, producto: 'Perfume 50 ml', precio: [250, 290][i] }));
  for (const args of [['--mercado'], ['--mercado', '--estrategias'], ['--estrategias'], ['--elegir', 'competitivo', '--justificacion', 'Queda bajo el piso comparable sin regalar margen.']]) {
    const dir = misionTemporal({ 'pedido.json': pedidoDemo(), 'investigacion.json': investigacion });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const r = correr('finanzas.mjs', [dir, ...args]);
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
    const v = correr('validar.mjs', [dir, 'finanzas.json']);
    assert.equal(v.status, 0, `${args.join(' ')}: ${v.stderr}`);
    const fin = JSON.parse(fs.readFileSync(path.join(dir, 'finanzas.json'), 'utf8'));
    fin.precio_propuesto += 10;
    fs.writeFileSync(path.join(dir, 'finanzas.json'), JSON.stringify(fin));
    assert.equal(correr('validar.mjs', [dir, 'finanzas.json']).status, 1, `${args.join(' ')}: una edición a mano tiene que fallar`);
  }
});

test('CLI: evento.mjs agrega líneas, recorta mensajes largos y rechaza agentes desconocidos', () => {
  const dir = misionTemporal();
  assert.equal(correr('evento.mjs', [dir, 'mercado', 'trabajando', 'Consultando', 'precios']).status, 0);
  assert.equal(correr('evento.mjs', [dir, 'creativo', 'listo', 'x'.repeat(500)]).status, 0);
  assert.equal(correr('evento.mjs', [dir, 'intruso', 'listo', 'hola']).status, 1);
  assert.equal(correr('evento.mjs', [dir, 'creativo', 'listo', 'v', '--artefacto', 'video:anuncio.mp4']).status, 1); // no existe
  const lineas = fs.readFileSync(path.join(dir, 'eventos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lineas.length, 2);
  assert.equal(lineas[0].mensaje, 'Consultando precios');
  assert.equal(lineas[1].mensaje.length, 200);
});

test('CLI: RESET_MISIONES impide trabajar fuera de la raíz de misiones', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'misiones'));
  const fuera = misionTemporal({ 'pedido.json': pedidoDemo() });
  const r = correr('finanzas.mjs', [fuera], { RESET_MISIONES: raiz });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /RESET_MISIONES/);
});

test('CLI: brief sin finanzas.json no valida', () => {
  const dir = misionTemporal({ 'brief.json': briefDemo() });
  assert.equal(correr('validar.mjs', [dir, 'brief.json']).status, 1);
});

test('identidades: dept_hive coincide con los ids que genera el hive para el sembrado en español', () => {
  // misma regla que saveDepartment en src/main/hive.ts
  const slugHive = (n) => n.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const es = JSON.parse(fs.readFileSync(path.join(RAIZ, 'src/renderer/src/i18n/locales/es.json'), 'utf8'));
  const sembrado = Object.values(es.org.starter).map((d) => slugHive(d.name));
  for (const [id, i] of Object.entries(IDENTIDADES)) {
    if (i.rol === 'god') assert.equal(i.dept_hive, null);
    else assert.ok(sembrado.includes(i.dept_hive), `${id}: ${i.dept_hive} no está en el sembrado`);
  }
});

test('identidades: 23 en total, con un jefe y al menos cuatro especialistas por departamento', () => {
  const identidades = Object.values(IDENTIDADES);
  const departamentos = ['inteligencia-de-mercado', 'finanzas', 'produccion-creativa', 'tecnologia'];
  assert.equal(identidades.length, 23);
  assert.equal(identidades.filter((i) => i.rol === 'god').length, 1);
  assert.deepEqual(new Set(identidades.map((i) => i.dept_hive)), new Set([null, ...departamentos]));

  for (const depto of departamentos) {
    const miembros = identidades.filter((i) => i.dept_hive === depto);
    assert.equal(miembros.filter((i) => i.rol === 'jefe').length, 1, depto);
    const especialistas = miembros.filter((i) => i.rol === 'especialista').length;
    if (depto === 'tecnologia') assert.equal(especialistas, 6, depto);
    else assert.ok(especialistas >= 4, `${depto}: ${especialistas} especialistas`);
  }
});

// ── Textos del brief que se ven bien en la landing y el video ──
function briefConFinanzas(cambios) {
  const fin = calcularFinanzas(pedidoDemo(), investigacionDemo());
  const dir = misionTemporal({ 'finanzas.json': fin, 'brief.json': { ...briefDemo(fin.precio_propuesto), ...cambios } });
  try { return correr('validar.mjs', [dir, 'brief.json']); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('brief: el mensaje principal no repite el precio (la etiqueta y el cierre del video ya lo muestran)', () => {
  for (const mensaje of ['Tu aroma, todo el día. 149 Bs.', 'Tu aroma por Bs 149 en Santa Cruz', 'Solo 149 bolivianos']) {
    const r = briefConFinanzas({ mensaje_principal: mensaje });
    assert.equal(r.status, 1, mensaje);
    assert.match(r.stderr, /mensaje_principal: no repitas el precio \(149\): la etiqueta de la landing y el cierre del video ya lo muestran/);
  }
  // otros números no son el precio: 50 ml, 1490, 14,9
  for (const mensaje of ['Tu aroma de 50 ml, todo el día', 'Más de 1490 clientas', 'Dura 14,9 horas']) {
    assert.equal(briefConFinanzas({ mensaje_principal: mensaje }).status, 0, mensaje);
  }
});

test('brief: la oferta no repite la lista de beneficios', () => {
  const r = briefConFinanzas({
    beneficios: ['Perfume floral de larga duración', 'Hecho en Bolivia', 'Entrega en Santa Cruz'],
    oferta: 'Perfume floral de larga duración, hecho en Bolivia, con entrega en Santa Cruz.'
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /oferta: repite los beneficios \(«Perfume floral de larga duración», «Hecho en Bolivia», «Entrega en Santa Cruz»\); di qué se ofrece: precio, plazo, regalo o condición/);
  // compartir una sola idea con un beneficio está bien
  assert.equal(briefConFinanzas({
    beneficios: ['Perfume floral de larga duración', 'Hecho en Bolivia'],
    oferta: 'Envío gratis en Santa Cruz hasta el 27 de mayo, hecho en Bolivia'
  }).status, 0);
});

test('brief: el nombre del producto cabe en el título de la landing (40 caracteres)', () => {
  const r = briefConFinanzas({ producto: 'Perfume floral artesanal de larga duración con notas de jazmín' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /producto: máximo 40 caracteres \(tiene 62\); deja el detalle para los beneficios/);
  assert.equal(briefConFinanzas({ producto: 'Perfume floral de 50 ml' }).status, 0);
});

test('brief: los recursos son imágenes (un pdf o md subido no va a la landing ni al video)', () => {
  const fin = calcularFinanzas(pedidoDemo(), investigacionDemo());
  for (const r of ['recursos/rec_abcdefghij.pdf', 'recursos/rec_abcdefghij.md', 'recursos/notas.txt']) {
    const v = validarBrief({ ...briefDemo(fin.precio_propuesto), recursos: [r] }, fin);
    assert.equal(v.ok, false, r);
    assert.deepEqual(v.errores, [{ campo: 'recursos[0]', mensaje: 'debe ser una imagen .jpg, .png, .webp o .svg; los documentos son referencia, no van en el brief' }]);
  }
  for (const r of ['recursos/foto.jpg', 'recursos/foto.JPEG', 'recursos/a.png', 'recursos/a.webp', 'recursos/demo-perfume-1.svg']) {
    assert.deepEqual(validarBrief({ ...briefDemo(fin.precio_propuesto), recursos: [r] }, fin).errores, [], r);
  }
});


// ── Textos del guion que entran en el video ──
function guionConBrief(cambiar) {
  const fin = calcularFinanzas(pedidoDemo(), investigacionDemo());
  const guion = {
    escenas: [
      { texto: 'Tu aroma dura todo el día', recurso: null, segundos: 3 },
      { texto: 'Floral, hecho en Bolivia', recurso: null, segundos: 3 },
      { texto: 'Te llega a casa en Santa Cruz', recurso: null, segundos: 3 }
    ],
    cierre: { texto: 'Pídelo hoy', precio_texto: `Bs ${fin.precio_propuesto}`, segundos: 3 }
  };
  cambiar?.(guion);
  const dir = misionTemporal({ 'finanzas.json': fin, 'brief.json': briefDemo(fin.precio_propuesto), 'guion.json': guion });
  try { return correr('validar.mjs', [dir, 'guion.json']); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('guion: un guion corto, sin emojis ni precio, pasa', () => {
  const r = guionConBrief();
  assert.equal(r.status, 0, r.stderr);
});

test('guion: el texto de cada escena entra en 2 líneas (40 caracteres)', () => {
  const r = guionConBrief((g) => { g.escenas[1].texto = 'Un perfume floral que te acompaña desde la mañana'; });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /escenas\[1\]\.texto: máximo 40 caracteres \(tiene 49\): en el video entran 2 líneas de unos 20/);
  // 40 justos pasan; los espacios de los extremos no cuentan
  assert.equal(guionConBrief((g) => { g.escenas[1].texto = ` ${'a'.repeat(19)} ${'b'.repeat(20)} `; }).status, 0);
});

test('guion: sin emojis en las escenas ni en el cierre (la fuente no los tiene)', () => {
  for (const [donde, poner] of [
    ['escenas\\[0\\]\\.texto', (g) => { g.escenas[0].texto = 'Tu aroma todo el día ✨'; }],
    ['cierre\\.texto', (g) => { g.cierre.texto = 'Pídelo hoy 🛍️'; }]
  ]) {
    const r = guionConBrief(poner);
    assert.equal(r.status, 1, donde);
    assert.match(r.stderr, new RegExp(`${donde}: sin emojis: la fuente del video no los tiene y se borran`));
  }
});

test('guion: las escenas y el cierre no repiten el precio (va en la etiqueta del cierre)', () => {
  for (const texto of ['Solo Bs 149', 'Tu aroma a 149 bolivianos', 'Hoy 149,00 Bs']) {
    const r = guionConBrief((g) => { g.escenas[2].texto = texto; });
    assert.equal(r.status, 1, texto);
    assert.match(r.stderr, /escenas\[2\]\.texto: no repitas el precio \(149\): el cierre ya lo muestra en la etiqueta/);
  }
  const r = guionConBrief((g) => { g.cierre.texto = 'Llévalo por Bs 149'; });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cierre\.texto: no repitas el precio \(149\)/);
  // otros números no son el precio
  for (const texto of ['Frasco de 50 ml', 'Más de 1490 clientas']) {
    assert.equal(guionConBrief((g) => { g.escenas[2].texto = texto; }).status, 0, texto);
  }
});
