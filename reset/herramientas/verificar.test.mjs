import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { calcularFinanzas } from './finanzas.mjs';
import { escribirJson, leerJson } from './mision.mjs';
import { registrar } from './plan.mjs';
import { validarArchivo } from './validar.mjs';
import { verificarMision } from './verificar.mjs';

const VIDEO = { codec_name: 'h264', width: 720, height: 1280, duration: '12.000000' };
const VIEWPORT = '<meta content="width=device-width, initial-scale=1" name=viewport>';

function respuestaFfprobe(video = VIDEO, duracion = video.duration) {
  return { status: 0, stdout: JSON.stringify({ streams: [video], format: { duration: duracion } }) };
}

function escribirLanding(dir, html) {
  fs.writeFileSync(path.join(dir, 'landing', 'index.html'), html);
}

function misionDePrueba(t, { precio, mercado, piso = 150 } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reset-verificar-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pedido = {
    pedido: 'Prepara una campaña de prueba',
    negocio: { nombre: 'Demo', sector: 'Perfumería', pais: 'BO', mercado: 'Santa Cruz', moneda: 'BOB', producto: 'Perfume de 50 ml' },
    finanzas: { costo_unitario: 60, otros_costos_unitarios: 25, presupuesto_marketing: 1000, margen_objetivo: 0.4 },
    recursos: []
  };
  // Datos ficticios. example.com solo prueba el formato de fuente del contrato.
  const investigacion = {
    consultado_en: '2026-12-11', mercado: 'Santa Cruz, BO', oportunidades: [], limitaciones: ['Fixture de prueba'],
    competidores: [{
      nombre: 'Tienda de prueba', alcance: 'nacional', pais: 'BO', producto: 'Perfume 50 ml',
      precio: piso, moneda: 'BOB', fuente: 'https://example.com/perfume', consultado_en: '2026-12-11'
    }]
  };
  const finanzas = calcularFinanzas(pedido, investigacion, { precio, mercado });
  const brief = {
    negocio: 'Demo', producto: 'Perfume 50 ml', mercado: 'Santa Cruz', moneda: 'BOB', precio_aprobado: finanzas.precio_propuesto,
    oferta: 'Envío gratis', beneficios: [], mensaje_principal: 'Elige tu aroma', publico: 'Perfumería en Santa Cruz',
    identidad_visual: { color_principal: '#1f2937', color_secundario: '#f59e0b', tono: 'elegante' },
    recursos: [], llamada_accion: { texto: 'Pídelo aquí', url: null }, restricciones: []
  };
  const guion = {
    escenas: ['Tu nuevo perfume', 'Presentación de 50 ml', 'Envío gratis'].map((texto) => ({ texto, recurso: null, segundos: 3 })),
    cierre: { texto: 'Pídelo aquí', precio_texto: `Bs ${brief.precio_aprobado}`, segundos: 3 }
  };
  for (const [nombre, datos] of Object.entries({ pedido, investigacion, finanzas, brief, guion })) {
    escribirJson(dir, `${nombre}.json`, datos);
  }
  fs.mkdirSync(path.join(dir, 'landing'));
  escribirLanding(dir, `${VIEWPORT}<main><h1>Perfume 50 ml</h1><p class="precio">Bs&nbsp;<strong>${brief.precio_aprobado}</strong></p></main>`);
  fs.writeFileSync(path.join(dir, 'anuncio.mp4'), 'Archivo de prueba para la respuesta simulada de ffprobe');
  return dir;
}

function revisar(dir, respuesta = respuestaFfprobe()) {
  return verificarMision(dir, { ejecutar: () => respuesta });
}

function comprobacion(revision, nombre) {
  const resultado = revision.comprobaciones.find((c) => c.nombre === nombre);
  assert.ok(resultado, `falta la comprobación ${nombre}`);
  return resultado;
}

test('aprueba una campaña completa antes de resultado.json, guarda la revisión y agrega su evento', (t) => {
  const dir = misionDePrueba(t);
  const revision = verificarMision(dir, {
    ffprobe: 'ffprobe-de-prueba',
    ejecutar(comando, args, opciones) {
      assert.equal(comando, 'ffprobe-de-prueba');
      assert.equal(args.at(-1), path.join(dir, 'anuncio.mp4'));
      assert.ok(args.includes('V:0'));
      assert.ok(args.includes('json'));
      assert.equal(opciones.encoding, 'utf8');
      return respuestaFfprobe();
    }
  });
  assert.ok(revision.aprobado, JSON.stringify(revision.comprobaciones));
  assert.equal(revision.intento, 1);
  assert.deepEqual(revision.devoluciones, []);
  assert.deepEqual(leerJson(dir, 'revision.json'), revision);
  assert.deepEqual(validarArchivo(dir, 'revision.json').errores, []);
  assert.deepEqual(validarArchivo(dir, 'eventos.jsonl').errores, []);
  const evento = JSON.parse(fs.readFileSync(path.join(dir, 'eventos.jsonl'), 'utf8'));
  assert.equal(evento.agente, 'ceo');
  assert.equal(evento.identidad, 'god');
  assert.equal(evento.estado, 'listo');
  assert.deepEqual(evento.artefacto, { tipo: 'revision', ruta: 'revision.json' });
});

test('rechaza la landing con otro precio y detalla el importe observado y el esperado', (t) => {
  const dir = misionDePrueba(t);
  escribirLanding(dir, `${VIEWPORT}<h1>Perfume modelo 149</h1><p>129 BOB</p><!-- Bs 149 -->`);
  const revision = revisar(dir);
  assert.equal(revision.aprobado, false);
  assert.deepEqual(revision.comprobaciones.filter((c) => !c.ok).map((c) => c.nombre), ['precio_landing_igual_brief']);
  assert.match(comprobacion(revision, 'precio_landing_igual_brief').detalle, /129.*149 BOB/);
  assert.deepEqual(leerJson(dir, 'revision.json'), revision);
});

test('acepta miles y decimales con separadores locales y exige el importe completo en el guion', (t) => {
  const dir = misionDePrueba(t, { precio: 1499.9 });
  const guion = leerJson(dir, 'guion.json');
  guion.cierre.precio_texto = 'Bs 1.499,90';
  escribirJson(dir, 'guion.json', guion);
  escribirLanding(dir, `${VIEWPORT}<p>1,499.90&nbsp;BOB</p><p>1499,90 Bs.</p>`);
  const revision = revisar(dir);
  assert.ok(revision.aprobado, JSON.stringify(revision.comprobaciones));

  guion.cierre.precio_texto = 'Bs 149,990';
  escribirJson(dir, 'guion.json', guion);
  assert.match(comprobacion(revisar(dir), 'precio_guion_igual_brief').detalle, /149,990.*1499\.9 BOB/);
});

test('rechaza un precio solo presente en atributos y detecta scripts aunque varíen mayúsculas o atributos', (t) => {
  const dir = misionDePrueba(t);
  escribirLanding(dir, '<!-- <meta name="viewport"> --><div title="Bs 149" data-precio="149">Perfume</div><SCRIPT src="demo.js"></SCRIPT>');
  const revision = revisar(dir);
  assert.match(comprobacion(revision, 'precio_landing_igual_brief').detalle, /no muestra un precio/);
  assert.equal(comprobacion(revision, 'landing_sin_script').ok, false);
  assert.equal(comprobacion(revision, 'landing_meta_viewport').ok, false);
});

test('exige una fuente HTTPS aunque el esquema admita investigar sin competidores', (t) => {
  const dir = misionDePrueba(t);
  const investigacion = leerJson(dir, 'investigacion.json');
  investigacion.competidores = [];
  escribirJson(dir, 'investigacion.json', investigacion);
  escribirJson(dir, 'finanzas.json', calcularFinanzas(leerJson(dir, 'pedido.json'), investigacion));
  const revision = revisar(dir);
  assert.equal(revision.aprobado, false);
  assert.equal(comprobacion(revision, 'esquema_investigacion').ok, true);
  assert.equal(comprobacion(revision, 'fuente_https').ok, false);
});

test('recalcula también los campos financieros que quedan fuera de la comparación de validarArchivo', (t) => {
  const dir = misionDePrueba(t);
  const finanzas = leerJson(dir, 'finanzas.json');
  finanzas.escenarios[0].precio += 1;
  escribirJson(dir, 'finanzas.json', finanzas);
  const revision = revisar(dir);
  assert.equal(revision.aprobado, false);
  assert.equal(comprobacion(revision, 'esquema_finanzas').ok, true);
  assert.match(comprobacion(revision, 'finanzas_recalculadas').detalle, /escenarios/);
});

test('acepta una campaña con precio de mercado y respeta el precio guardado al recalcular', (t) => {
  const dir = misionDePrueba(t, { mercado: true, piso: 190, precio: 179 });
  const finanzas = leerJson(dir, 'finanzas.json');
  assert.equal(finanzas.origen_precio, 'mercado');
  assert.equal(finanzas.precio_propuesto, 179);

  const revision = revisar(dir);
  assert.ok(revision.aprobado, JSON.stringify(revision.comprobaciones));
});

test('rechaza un precio de mercado por debajo del mínimo viable aunque coincidan los importes', (t) => {
  const dir = misionDePrueba(t, { mercado: true, piso: 190, precio: 139 });
  const finanzas = leerJson(dir, 'finanzas.json');
  assert.equal(finanzas.viable, false);
  assert.equal(finanzas.origen_precio, 'mercado');

  const revision = revisar(dir);
  assert.equal(revision.aprobado, false);
  assert.match(comprobacion(revision, 'finanzas_recalculadas').detalle, /mínimo viable/);
});

test('acepta el precio por regla con advertencia cuando el piso de mercado es insuficiente', (t) => {
  const dir = misionDePrueba(t, { mercado: true, piso: 140 });
  const finanzas = leerJson(dir, 'finanzas.json');
  assert.equal(finanzas.origen_precio, 'regla');
  assert.ok(finanzas.advertencias.some((a) => a.includes('piso de mercado')));

  const revision = revisar(dir);
  assert.ok(revision.aprobado, JSON.stringify(revision.comprobaciones));
});

test('un documento inválido queda reflejado en revision.json', (t) => {
  const dir = misionDePrueba(t);
  fs.writeFileSync(path.join(dir, 'pedido.json'), '{');
  const revision = revisar(dir);
  assert.equal(revision.aprobado, false);
  assert.match(comprobacion(revision, 'esquema_pedido').detalle, /pedido\.json no es JSON válido/);
  assert.deepEqual(leerJson(dir, 'revision.json'), revision);
});

test('rechaza video ilegible, códec, tamaño o duración incorrectos y acepta los límites inclusivos', (t) => {
  const dir = misionDePrueba(t);
  for (const respuesta of [
    { status: 1 }, { status: 0, stdout: '{' },
    respuestaFfprobe({ ...VIDEO, codec_name: 'hevc' }),
    respuestaFfprobe({ ...VIDEO, width: 1280, height: 720 }),
    respuestaFfprobe({ ...VIDEO, duration: '9.99' }, '12.00'),
    respuestaFfprobe(VIDEO, '15.01')
  ]) {
    assert.equal(comprobacion(revisar(dir, respuesta), 'anuncio_ffprobe').ok, false);
  }
  for (const duration of ['10', '15']) {
    assert.equal(comprobacion(revisar(dir, respuestaFfprobe({ ...VIDEO, duration })), 'anuncio_ffprobe').ok, true);
  }
});

test('rechaza la misión y registra el motivo cuando falta ffprobe', (t) => {
  const dir = misionDePrueba(t);
  const revision = revisar(dir, { error: { code: 'ENOENT' }, status: null });
  assert.equal(revision.aprobado, false);
  assert.match(comprobacion(revision, 'anuncio_ffprobe').detalle, /ffprobe no está disponible/);
  assert.deepEqual(leerJson(dir, 'revision.json'), revision);
  const evento = JSON.parse(fs.readFileSync(path.join(dir, 'eventos.jsonl'), 'utf8'));
  assert.equal(evento.estado, 'error');
  assert.equal(evento.identidad, 'god');
});

test('un enlace exige ZIP y plan registrado; la revisión conserva las devoluciones y limita el contador', (t) => {
  const dir = misionDePrueba(t);
  escribirJson(dir, 'resultado.json', { estado: 'listo', tipo: 'enlace', resumen: 'Campaña de prueba', advertencias: [] });
  const primera = revisar(dir);
  assert.equal(comprobacion(primera, 'conocimiento_zip').ok, false);
  assert.equal(comprobacion(primera, 'plan_versionado').ok, false);
  primera.devoluciones.push({ agente: 'tecnologia', motivo: 'Incluir documentación' });
  escribirJson(dir, 'revision.json', primera);

  fs.writeFileSync(path.join(dir, 'conocimiento.zip'), 'Fixture de existencia del ZIP');
  registrar(dir, { motivo: 'Plan de prueba', acciones: [{ accion: 'WAIT' }], tareas: [] });
  const segunda = revisar(dir);
  assert.ok(segunda.aprobado, JSON.stringify(segunda.comprobaciones));
  assert.equal(segunda.intento, 2);
  assert.deepEqual(segunda.devoluciones, primera.devoluciones);
  assert.equal(revisar(dir).intento, 3);
  assert.equal(revisar(dir).intento, 3);
});
