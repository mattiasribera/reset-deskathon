import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validarRevision } from '../contratos/esquemas.mjs';
import { calcularFinanzas } from './finanzas.mjs';
import { escribirJson, leerJson } from './mision.mjs';
import { registrar } from './plan.mjs';
import { validarArchivo } from './validar.mjs';
import { main as ejecutarVerificador, verificarMision } from './verificar.mjs';

const VIDEO = { codec_name: 'h264', width: 720, height: 1280, duration: '12.000000' };
const VIEWPORT = '<meta content="width=device-width, initial-scale=1" name=viewport>';
const FALTA_FFMPEG = { error: { code: 'ENOENT' }, status: null };

function respuestaFfprobe(video = VIDEO, duracion = video.duration) {
  return { status: 0, stdout: JSON.stringify({ streams: [video], format: { duration: duracion } }) };
}

function escribirLanding(dir, html) {
  fs.writeFileSync(path.join(dir, 'landing', 'index.html'), html);
}

function misionDePrueba(t, { piso = 150, soloComercial = false, ...opciones } = {}) {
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
  const finanzas = calcularFinanzas(pedido, investigacion, opciones);
  const brief = {
    negocio: 'Demo', producto: 'Perfume 50 ml', mercado: 'Santa Cruz', moneda: 'BOB', precio_aprobado: finanzas.precio_propuesto,
    oferta: 'Envío gratis', beneficios: [], mensaje_principal: 'Elige tu aroma', publico: 'Perfumería en Santa Cruz',
    identidad_visual: { color_principal: '#1f2937', color_secundario: '#f59e0b', tono: 'elegante' },
    recursos: [], llamada_accion: { texto: 'Pídelo aquí', url: null }, restricciones: []
  };
  for (const [nombre, datos] of Object.entries({ pedido, investigacion, finanzas, brief })) {
    escribirJson(dir, `${nombre}.json`, datos);
  }
  if (soloComercial) return dir;

  const guion = {
    escenas: ['Tu nuevo perfume', 'Presentación de 50 ml', 'Envío gratis'].map((texto) => ({ texto, recurso: null, segundos: 3 })),
    cierre: { texto: 'Pídelo aquí', precio_texto: `Bs ${brief.precio_aprobado}`, segundos: 3 }
  };
  escribirJson(dir, 'guion.json', guion);
  fs.mkdirSync(path.join(dir, 'landing'));
  escribirLanding(dir, `${VIEWPORT}<main><h1>Perfume 50 ml</h1><p class="precio">Bs&nbsp;<strong>${brief.precio_aprobado}</strong></p></main>`);
  fs.writeFileSync(path.join(dir, 'anuncio.mp4'), 'Archivo de prueba para la respuesta simulada de ffprobe');
  return dir;
}

function revisar(dir, respuesta = respuestaFfprobe()) {
  return verificarMision(dir, {
    ffprobe: 'ffprobe-de-prueba',
    ffmpeg: 'ffmpeg-de-prueba',
    ejecutar: (comando) => comando === 'ffprobe-de-prueba' ? respuesta : FALTA_FFMPEG
  });
}

function comprobacion(revision, nombre) {
  const resultado = revision.comprobaciones.find((c) => c.nombre === nombre);
  assert.ok(resultado, `falta la comprobación ${nombre}`);
  return resultado;
}

test('la CLI comercial reproduce el recálculo pendiente de trb_fgyc30zqyb antes de producción', (t) => {
  const dir = misionDePrueba(t, { soloComercial: true });
  const pedido = leerJson(dir, 'pedido.json');
  pedido.finanzas.tasa_comision = 0;
  escribirJson(dir, 'pedido.json', pedido);
  const investigacion = leerJson(dir, 'investigacion.json');
  const [referencia] = investigacion.competidores;
  // Selección de los datos archivados en raw/misiones/trb_fgyc30zqyb/investigacion.json.
  investigacion.competidores = [
    { ...referencia, nombre: 'Casa Mirra', precio: 190, fuente: 'https://casamirrabolivia.com' },
    { ...referencia, nombre: 'Dunas Perfumes', precio: 479, fuente: 'https://dunasperfumes.com/coleccion/aroma-floral' },
    { ...referencia, nombre: 'PARFUM SHOP Bolivia', producto: 'Perfume 15/100 ml', precio: 120, fuente: 'https://www.parfumshopbolivia.com' }
  ];
  investigacion.oportunidades = ['Rango de precios de 190 a 479 Bs.'];
  escribirJson(dir, 'finanzas.json', calcularFinanzas(pedido));
  escribirJson(dir, 'investigacion.json', investigacion);

  function ejecutar() {
    const codigoAnterior = process.exitCode;
    process.exitCode = 0;
    try {
      ejecutarVerificador([dir, '--etapa', 'comercial']);
      return process.exitCode;
    } finally {
      process.exitCode = codigoAnterior;
    }
  }
  assert.equal(ejecutar(), 1);
  const primeraRevision = leerJson(dir, 'revision-comercial.json');
  assert.deepEqual(validarRevision(primeraRevision).errores, []);
  assert.deepEqual(primeraRevision.comprobaciones.filter(({ ok }) => !ok).map(({ nombre }) => nombre), ['finanzas_recalculadas']);
  assert.match(comprobacion(primeraRevision, 'finanzas_recalculadas').detalle, /^Finanzas:/);
  assert.equal(fs.existsSync(path.join(dir, 'revision.json')), false);
  assert.equal(fs.existsSync(path.join(dir, 'eventos.jsonl')), false);

  const finalPrevia = revisar(dir);
  assert.equal(finalPrevia.aprobado, false);
  assert.equal(comprobacion(finalPrevia, 'anuncio_ffprobe').ok, false);
  const eventosPrevios = fs.readFileSync(path.join(dir, 'eventos.jsonl'), 'utf8');
  const recalculadas = calcularFinanzas(pedido, investigacion);
  assert.equal(recalculadas.precio_propuesto, 149);
  escribirJson(dir, 'finanzas.json', recalculadas);
  assert.equal(ejecutar(), 0);

  const revision = leerJson(dir, 'revision-comercial.json');
  assert.equal(revision.aprobado, true);
  assert.equal(revision.intento, 2);
  assert.deepEqual(revision.comprobaciones.map(({ nombre }) => nombre), [
    'esquema_pedido', 'esquema_investigacion', 'esquema_finanzas', 'esquema_brief', 'fuente_https',
    'finanzas_recalculadas', 'brief_coherente_con_investigacion', 'oportunidades_con_numeros_reales',
    'precio_brief_igual_finanzas'
  ]);
  assert.deepEqual(leerJson(dir, 'revision.json'), finalPrevia);
  assert.equal(fs.readFileSync(path.join(dir, 'eventos.jsonl'), 'utf8'), eventosPrevios);
});

test('la revisión comercial indica quién debe corregir una fuente o el brief', (t) => {
  const dir = misionDePrueba(t, { soloComercial: true });
  const investigacion = leerJson(dir, 'investigacion.json');
  investigacion.competidores[0].fuente = 'http://example.com/perfume';
  investigacion.oportunidades = ['Vender a 499 BOB permite captar el mercado.'];
  escribirJson(dir, 'investigacion.json', investigacion);
  const brief = leerJson(dir, 'brief.json');
  brief.precio_aprobado -= 1;
  brief.restricciones = ['Sin precios de competencia'];
  escribirJson(dir, 'brief.json', brief);

  const revision = verificarMision(dir, { etapa: 'comercial' });
  assert.equal(revision.aprobado, false);
  for (const [nombre, detalle] of [
    ['fuente_https', /^Mercado:/],
    ['oportunidades_con_numeros_reales', /^Mercado: .*499/],
    ['brief_coherente_con_investigacion', /^Autor del brief:/],
    ['precio_brief_igual_finanzas', /^Autor del brief: .*148.*149/]
  ]) {
    const resultado = comprobacion(revision, nombre);
    assert.equal(resultado.ok, false);
    assert.match(resultado.detalle, detalle);
  }
});

test('aprueba una campaña completa antes de resultado.json, guarda la revisión y agrega su evento', (t) => {
  const dir = misionDePrueba(t);
  const revision = verificarMision(dir, {
    ffprobe: 'ffprobe-de-prueba',
    ffmpeg: 'ffmpeg-de-prueba',
    ejecutar(comando, args, opciones) {
      if (comando === 'ffmpeg-de-prueba') return FALTA_FFMPEG;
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
  const dir = misionDePrueba(t, { mercado: true, piso: 140, estrategias: true });
  const finanzas = leerJson(dir, 'finanzas.json');
  assert.equal(finanzas.origen_precio, 'regla');
  assert.ok(finanzas.advertencias.some((a) => a.includes('piso de mercado')));

  const revision = revisar(dir);
  assert.ok(revision.aprobado, JSON.stringify(revision.comprobaciones));
});

test('aprueba una campaña que publica el precio y los importes de la estrategia elegida', (t) => {
  for (const [elegir, precio, costo, contribucion, minimo, ventas] of [
    ['competitivo', 189, 85, 104, 141.67, 10],
    ['pack_2', 359, 170, 189, 283.34, 6],
    ['lanzamiento', 169, 85, 84, 141.67, 12]
  ]) {
    const dir = misionDePrueba(t, { piso: 190, elegir, justificacion: 'Oferta respaldada por el escenario de prueba.' });
    const finanzas = leerJson(dir, 'finanzas.json');
    assert.equal(finanzas.precio_propuesto, precio);
    assert.equal(finanzas.costo_variable_unitario, costo);
    assert.equal(finanzas.precio_minimo, minimo);
    assert.equal(finanzas.contribucion_unitaria, contribucion);
    assert.equal(finanzas.ventas_para_cubrir_presupuesto, ventas);
    const revision = revisar(dir);
    assert.ok(revision.aprobado, JSON.stringify(revision.comprobaciones));
  }
});

test('rechaza selecciones ausentes, precios manipulados y estrategias que pierden viabilidad', (t) => {
  const dir = misionDePrueba(t, { piso: 190, elegir: 'pack_2', justificacion: 'Oferta de dos unidades para la prueba.' });
  const original = leerJson(dir, 'finanzas.json');
  const sinElegida = original.estrategias.filter((e) => e.nombre !== 'pack_2');
  escribirJson(dir, 'finanzas.json', { ...original, estrategias: sinElegida });
  assert.match(comprobacion(revisar(dir), 'esquema_finanzas').detalle, /estrategia_elegida.*viable/);

  const conPrecioBajo = original.estrategias.map((e) => e.nombre === 'pack_2' ? { ...e, precio: 280 } : e);
  escribirJson(dir, 'finanzas.json', { ...original, precio_propuesto: 280, estrategias: conPrecioBajo });
  assert.match(comprobacion(revisar(dir), 'finanzas_recalculadas').detalle, /mínimo viable/);

  const conOtroPrecio = original.estrategias.map((e) => e.nombre === 'pack_2' ? { ...e, precio: 350 } : e);
  escribirJson(dir, 'finanzas.json', { ...original, precio_propuesto: 350, estrategias: conOtroPrecio });
  assert.match(comprobacion(revisar(dir), 'finanzas_recalculadas').detalle, /precio_propuesto.*estrategias/);

  escribirJson(dir, 'finanzas.json', original);
  const investigacion = leerJson(dir, 'investigacion.json');
  investigacion.competidores[0].precio = 150;
  escribirJson(dir, 'investigacion.json', investigacion);
  assert.match(comprobacion(revisar(dir), 'finanzas_recalculadas').detalle, /pack_2 no es viable/);
});

test('cita las restricciones contradictorias aunque cambien las tildes o mayúsculas', (t) => {
  const dir = misionDePrueba(t);
  const brief = leerJson(dir, 'brief.json');
  const nombre = 'brief_coherente_con_investigacion';
  brief.restricciones = ['No hay precios de competencia en BOB', 'SÍN PRÉCIO de la competencia'];
  escribirJson(dir, 'brief.json', brief);
  const contradiccion = comprobacion(revisar(dir), nombre);
  assert.equal(contradiccion.ok, false);
  for (const restriccion of brief.restricciones) assert.ok(contradiccion.detalle.includes(restriccion));

  const restriccionesOriginales = brief.restricciones;
  brief.restricciones = ['Evitar comparativas de precio en publicidad'];
  escribirJson(dir, 'brief.json', brief);
  assert.equal(comprobacion(revisar(dir), nombre).ok, true);

  const investigacion = leerJson(dir, 'investigacion.json');
  investigacion.competidores[0].precio = null;
  escribirJson(dir, 'investigacion.json', investigacion);
  escribirJson(dir, 'brief.json', { ...brief, restricciones: restriccionesOriginales });
  assert.equal(comprobacion(revisar(dir), nombre).ok, true);
});

test('contrasta ambos extremos de un rango con valores JSON y acepta decimales, porcentajes y tolerancia', (t) => {
  const dir = misionDePrueba(t);
  const investigacion = leerJson(dir, 'investigacion.json');
  investigacion.competidores.push({ ...investigacion.competidores[0], nombre: 'Otro competidor de prueba', precio: 3.8 });
  investigacion.limitaciones.push('Texto de prueba con 349, 369 y 380');
  const oportunidadConRespaldo = 'Hay hasta 7 opciones; el margen es 40 %, con referencias de Bs 151 y Bs 3,80.';
  investigacion.oportunidades = [oportunidadConRespaldo, 'Rango Bs 349-369, con un máximo de Bs 380.'];
  escribirJson(dir, 'investigacion.json', investigacion);
  escribirJson(dir, 'finanzas.json', calcularFinanzas(leerJson(dir, 'pedido.json'), investigacion));

  const nombre = 'oportunidades_con_numeros_reales';
  const sinRespaldo = comprobacion(revisar(dir), nombre);
  assert.equal(sinRespaldo.ok, false);
  // numbers written only in limitaciones never back an opportunity
  assert.match(sinRespaldo.detalle, /oportunidades\[1\] \(«Rango Bs 349-369, con un máximo de Bs 380\.»\): 349, 369, 380\./);
  assert.doesNotMatch(sinRespaldo.detalle, /oportunidades\[0\]/);

  investigacion.oportunidades = [oportunidadConRespaldo];
  escribirJson(dir, 'investigacion.json', investigacion);
  assert.equal(comprobacion(revisar(dir), nombre).ok, true);
});

test('una medida del producto (50 ml, 100 g, 2 unidades) no es una cifra que necesite respaldo', (t) => {
  const dir = misionDePrueba(t);
  const investigacion = leerJson(dir, 'investigacion.json');
  for (const precio of [190, 479]) investigacion.competidores.push({ ...investigacion.competidores[0], nombre: `Competidor ${precio}`, precio });
  // el texto de la misión trb_9mydaat0gz
  investigacion.oportunidades = ['Rango nacional 190–479 Bs para 50 ml; packs de 12 unidades o de 250 g, frascos de 30 ML.'];
  escribirJson(dir, 'investigacion.json', investigacion);
  escribirJson(dir, 'finanzas.json', calcularFinanzas(leerJson(dir, 'pedido.json'), investigacion));
  const nombre = 'oportunidades_con_numeros_reales';
  assert.equal(comprobacion(revisar(dir), nombre).ok, true, comprobacion(revisar(dir), nombre).detalle);

  // un monto sin respaldo sigue fallando aunque esté junto a una medida
  investigacion.oportunidades = ['Rango nacional 190–479 Bs para 50 ml; el líder cobra 777 Bs.'];
  escribirJson(dir, 'investigacion.json', investigacion);
  assert.match(comprobacion(revisar(dir), nombre).detalle, /oportunidades\[0\] \(«.*»\): 777\. Cada cifra/);
});

const REMEDIO_OPORTUNIDADES = 'Cada cifra debe estar como número en competidores o finanzas, o en competidores[].nota. ' +
  'investigacion.json no admite campos nuevos: quita la cifra o escríbela sin dígitos y deja el dato en el informe del jefe.';

test('oportunidades de trb_katvmsnas2: años e identificadores de evidencia no piden respaldo; 233 % y 4,3 % sí', (t) => {
  const dir = misionDePrueba(t);
  const pedido = leerJson(dir, 'pedido.json');
  pedido.finanzas.tasa_comision = 0.05;
  escribirJson(dir, 'pedido.json', pedido);
  const investigacion = leerJson(dir, 'investigacion.json');
  const [referencia] = investigacion.competidores;
  // competidores y oportunidades copiados de investigacion.json de trb_katvmsnas2
  investigacion.competidores = [
    { ...referencia, nombre: 'Wonder', precio: 180, nota: 'directo: Tubbees Sweet Caramel EDP unisex 50 ml, precio regular Bs 180 (promo -17% a Bs 150); tienda en Cochabamba, envíos a todo Bolivia; segmento económico (marca árabe Tubbees/Grandeur); 0 valoraciones visibles' },
    { ...referencia, nombre: 'Mishlah', precio: null, nota: 'indirecto: Mishlah (Lattafa) EDP unisex a Bs 250 por 100 ml, otro formato; sede en Cochabamba, envíos a todo Bolivia; garantía de originalidad; calificación agregada 9.4/10' },
    { ...referencia, nombre: 'CK One', precio: null, nota: 'indirecto: CK One de Calvin Klein, unisex importado, a Bs 610 por 200 ml, otro formato; no se verificó la ciudad de la tienda ni la concentración' }
  ];
  investigacion.oportunidades = [
    'El único precio regular publicado en formato comparable (EDP unisex 50 ml) está fuera de Santa Cruz (Wonder, Cochabamba): el formato de autor 50 ml casi no se publica en línea; los 2 otros catálogos observados son de 100-200 ml.',
    'Las tiendas nicho de Santa Cruz (Valverde Parfums, Perfumería Rossa, Aromas del Cielo) venden por WhatsApp, Facebook y ferias sin catálogo público con precios: hay espacio para un catálogo en línea con precio visible.',
    'Las reseñas de clientes son escasas en el e-commerce boliviano de perfumes (0 valoraciones en la única oferta comparable directa): un programa visible de reseñas diferenciaria a Aurora Perfumes.',
    'Tendencia 2026 con respaldo numérico: interés por vainilla +233 % a fines de 2025 (Scento, E-08, nivel B) y nicho de autor creciendo 4,3 % en LatAm hacia 2026 (GVR/La República, nivel A; sin dato Bolivia). Aurora Noir (vainilla, cuero, pimienta rosa, unisex) entra en esa corriente.'
  ];
  escribirJson(dir, 'investigacion.json', investigacion);
  const finanzas = calcularFinanzas(pedido, investigacion);
  assert.equal(finanzas.tasa_comision, 0.05);
  escribirJson(dir, 'finanzas.json', finanzas);

  const nombre = 'oportunidades_con_numeros_reales';
  const fallo = comprobacion(verificarMision(dir, { etapa: 'comercial' }), nombre);
  assert.equal(fallo.ok, false);
  assert.equal(fallo.detalle, 'Mercado: Faltan valores de respaldo en investigación o finanzas para ' +
    'oportunidades[3] («Tendencia 2026 con respaldo numérico: interés por vainilla +…»): 233%, 4.3%. ' + REMEDIO_OPORTUNIDADES);

  investigacion.oportunidades[3] = 'Tendencia 2026: el interés por la vainilla subió con fuerza a fines de 2025 (Scento, E-08, nivel B) y el nicho de autor crece en LatAm hacia 2026 (GVR/La República, nivel A; sin dato Bolivia).';
  escribirJson(dir, 'investigacion.json', investigacion);
  const corregida = comprobacion(verificarMision(dir, { etapa: 'comercial' }), nombre);
  assert.equal(corregida.ok, true, corregida.detalle);
});

test('conteos "n de m", rangos con unidad, años y cifras de competidores[].nota no piden respaldo; limitaciones no respalda', (t) => {
  const dir = misionDePrueba(t);
  const investigacion = leerJson(dir, 'investigacion.json');
  investigacion.competidores[0].nota = 'indirecto: Bs 613 por 200 ml, otro formato';
  investigacion.limitaciones = ['Un importado de 100 ml cuesta Bs 727'];
  investigacion.oportunidades = ['Visto en 37 de 41 tiendas; frascos de 310-420 ml; un importado cuesta Bs 613 desde 1999.'];
  escribirJson(dir, 'investigacion.json', investigacion);
  const nombre = 'oportunidades_con_numeros_reales';
  const aceptada = comprobacion(revisar(dir), nombre);
  assert.equal(aceptada.ok, true, aceptada.detalle);

  investigacion.oportunidades = ['Un importado de 100 ml cuesta Bs 727.'];
  escribirJson(dir, 'investigacion.json', investigacion);
  const rechazada = comprobacion(revisar(dir), nombre);
  assert.equal(rechazada.ok, false);
  assert.match(rechazada.detalle, /oportunidades\[0\] \(«Un importado de 100 ml cuesta Bs 727\.»\): 727\. Cada cifra/);
});

test('un porcentaje solo lo respalda una fracción cercana (±0,5 puntos) o el mismo valor (±1)', (t) => {
  const dir = misionDePrueba(t);
  const pedido = leerJson(dir, 'pedido.json');
  pedido.finanzas.tasa_comision = 0.05;
  escribirJson(dir, 'pedido.json', pedido);
  const investigacion = leerJson(dir, 'investigacion.json');
  escribirJson(dir, 'finanzas.json', calcularFinanzas(pedido, investigacion));
  const nombre = 'oportunidades_con_numeros_reales';

  investigacion.oportunidades = ['Comisión de 5,2 % y margen del 40 %.'];
  escribirJson(dir, 'investigacion.json', investigacion);
  const aceptada = comprobacion(revisar(dir), nombre);
  assert.equal(aceptada.ok, true, aceptada.detalle);

  investigacion.oportunidades = ['El nicho crece 4,3 % al año.'];
  escribirJson(dir, 'investigacion.json', investigacion);
  const rechazada = comprobacion(revisar(dir), nombre);
  assert.equal(rechazada.ok, false);
  assert.match(rechazada.detalle, /: 4\.3%\. Cada cifra/);
});

test('una restricción que prohíbe afirmar la falta de precios no contradice la investigación', (t) => {
  const dir = misionDePrueba(t);
  const brief = leerJson(dir, 'brief.json');
  const nombre = 'brief_coherente_con_investigacion';
  brief.restricciones = ['No decir "sin precios de competencia"', 'No afirmar que no hay precios en Santa Cruz', 'Evitar decir sin precio publicado'];
  escribirJson(dir, 'brief.json', brief);
  const aceptada = comprobacion(revisar(dir), nombre);
  assert.equal(aceptada.ok, true, aceptada.detalle);

  brief.restricciones = ['No decir "sin precios de competencia"', 'Sin precios de competencia en BOB'];
  escribirJson(dir, 'brief.json', brief);
  const rechazada = comprobacion(revisar(dir), nombre);
  assert.equal(rechazada.ok, false);
  assert.match(rechazada.detalle, /restricciones «Sin precios de competencia en BOB»\.$/);
});

test('precio_texto del guion admite una medida del producto, pero no otro importe', (t) => {
  const dir = misionDePrueba(t);
  const guion = leerJson(dir, 'guion.json');
  const nombre = 'precio_guion_igual_brief';
  guion.cierre.precio_texto = 'Bs 149 · 50 ml';
  escribirJson(dir, 'guion.json', guion);
  const aceptada = comprobacion(revisar(dir), nombre);
  assert.equal(aceptada.ok, true, aceptada.detalle);

  guion.cierre.precio_texto = '2x Bs 380';
  escribirJson(dir, 'guion.json', guion);
  const rechazada = comprobacion(revisar(dir), nombre);
  assert.equal(rechazada.ok, false);
  assert.match(rechazada.detalle, /muestra 2, 380\. El brief indica 149 BOB\./);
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

test('guarda un fotograma en el punto medio de cada escena y del cierre', (t) => {
  const dir = misionDePrueba(t);
  const guion = leerJson(dir, 'guion.json');
  guion.escenas[0].segundos = 2;
  guion.escenas[1].segundos = 4;
  escribirJson(dir, 'guion.json', guion);

  const capturas = [];
  const revision = verificarMision(dir, {
    ffprobe: 'ffprobe-de-prueba',
    ffmpeg: 'ffmpeg-de-prueba',
    ejecutar(comando, args, opciones) {
      if (comando === 'ffprobe-de-prueba') return respuestaFfprobe();
      capturas.push({ comando, args, opciones });
      fs.writeFileSync(args.at(-1), 'Fotograma simulado');
      return { status: 0 };
    }
  });

  assert.equal(revision.aprobado, true);
  assert.deepEqual(capturas.map(({ args }) => Number(args[args.indexOf('-ss') + 1])), [1, 4, 7.5, 10.5]);
  for (const { comando, args, opciones } of capturas) {
    assert.equal(comando, 'ffmpeg-de-prueba');
    assert.equal(opciones.shell, false);
    assert.ok(args.indexOf('-ss') < args.indexOf('-i'));
    assert.equal(args[args.indexOf('-i') + 1], path.join(dir, 'anuncio.mp4'));
    assert.equal(args[args.indexOf('-frames:v') + 1], '1');
  }
  const archivos = ['cierre.jpg', 'escena-1.jpg', 'escena-2.jpg', 'escena-3.jpg'];
  assert.deepEqual(fs.readdirSync(path.join(dir, 'revision')).sort(), archivos);
  const video = comprobacion(leerJson(dir, 'revision.json'), 'anuncio_ffprobe');
  assert.equal(video.ok, true);
  for (const archivo of archivos) assert.ok(video.detalle.includes(`revision/${archivo}`));
});

test('la falta de ffmpeg omite los fotogramas sin afectar la aprobación del video', (t) => {
  const dir = misionDePrueba(t);
  let intentos = 0;
  const revision = verificarMision(dir, {
    ffprobe: 'ffprobe-de-prueba',
    ffmpeg: 'ffmpeg-de-prueba',
    ejecutar(comando) {
      if (comando === 'ffprobe-de-prueba') return respuestaFfprobe();
      intentos++;
      return FALTA_FFMPEG;
    }
  });

  assert.equal(revision.aprobado, true);
  assert.deepEqual(comprobacion(revision, 'anuncio_ffprobe'), { nombre: 'anuncio_ffprobe', ok: true, detalle: '' });
  assert.equal(intentos, 1);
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

// ── landing_completa: la página no quedó a medio armar ──
test('landing_completa: la landing real que genera landing.mjs pasa', async (t) => {
  const dir = misionDePrueba(t);
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'landing.mjs'), dir], { encoding: 'utf8', env: { ...process.env, RESET_MISIONES: '' } });
  assert.equal(r.status, 0, r.stderr);
  const c = comprobacion(revisar(dir), 'landing_completa');
  assert.equal(c.ok, true, c.detalle);
});

test('landing_completa: rechaza marcas de plantilla sin llenar y texto de relleno visible', (t) => {
  const dir = misionDePrueba(t);
  escribirLanding(dir, `${VIEWPORT}<h1>{{producto}}</h1><p class="precio">Bs 149</p><p>placeholder image</p><p>Lorem ipsum dolor</p>`);
  const c = comprobacion(revisar(dir), 'landing_completa');
  assert.equal(c.ok, false);
  assert.match(c.detalle, /Quedó sin llenar en landing\/index\.html: \{\{producto\}\}/);
  assert.match(c.detalle, /Texto de relleno visible en landing\/index\.html: «placeholder image»/);
  assert.match(c.detalle, /«Lorem ipsum dolor»/);
});

test('landing_completa: cada imagen, estilo y fuente que usa la página existe y es lo que dice ser', (t) => {
  const dir = misionDePrueba(t);
  const l = path.join(dir, 'landing');
  fs.mkdirSync(path.join(l, 'img'));
  fs.writeFileSync(path.join(l, 'img', 'foto.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]));
  fs.writeFileSync(path.join(l, 'img', 'falsa.jpg'), '%PDF-1.4');
  fs.writeFileSync(path.join(l, 'img', 'relleno.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><text>placeholder image</text></svg>');
  fs.writeFileSync(path.join(l, 'estilos.css'), '@font-face { src: url("fuentes/letra.woff2") format("woff2"); }');
  escribirLanding(dir, `${VIEWPORT}<link rel="stylesheet" href="estilos.css"><link rel="stylesheet" href="otro.css"><p class="precio">Bs 149</p>
    <img src="img/foto.jpg" alt="a"><img src="img/falta.jpg" alt="b"><img src="img/falsa.jpg" alt="c"><img src="img/relleno.svg" alt="d"><img src="../brief.json" alt="e">`);
  const c = comprobacion(revisar(dir), 'landing_completa');
  assert.equal(c.ok, false);
  for (const falta of ['img/falta.jpg no existe', 'otro.css no existe', 'fuentes/letra.woff2 no existe', 'img/falsa.jpg no es una imagen jpg, png, webp o svg',
    'img/relleno.svg es una imagen de relleno', '../brief.json apunta fuera de landing/']) {
    assert.ok(c.detalle.includes(falta), `falta «${falta}» en:\n${c.detalle}`);
  }
  assert.ok(!c.detalle.includes('img/foto.jpg'), 'la foto real no es un error');
});

test('landing_completa: los enlaces externos y los datos en línea no se buscan en el disco', (t) => {
  const dir = misionDePrueba(t);
  escribirLanding(dir, `${VIEWPORT}<p class="precio">Bs 149</p><a href="https://wa.me/591700">WhatsApp</a><img src="data:image/png;base64,iVBO" alt="x"><a href="#oferta">Ver</a>`);
  assert.equal(comprobacion(revisar(dir), 'landing_completa').ok, true);
});
