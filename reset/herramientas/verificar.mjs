#!/usr/bin/env node
// Revisa el paquete comercial antes de que GOD cierre la misión.
//   node reset/herramientas/verificar.mjs <mision> [--etapa comercial]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { esUrlHttps, validarFinanzasForma, validarRevision } from '../contratos/esquemas.mjs';
import { calcularFinanzas, opcionesFinanzasGuardadas } from './finanzas.mjs';
import { agregarEvento, escribirJson, esImagenDeRelleno, fallar, leerJson, resolverMision, rutaEnMision } from './mision.mjs';
import { validarArchivo } from './validar.mjs';

const CIFRAS = String.raw`\d+(?:(?:[.,]| (?=\d{3}(?!\d)))\d+)*`;
const MONTO = `-?${CIFRAS}`;
const MONTOS = new RegExp(MONTO, 'g');
const NUMEROS_OPORTUNIDADES = new RegExp(String.raw`(?:(?<![\d%])[-−])?${CIFRAS}(?: *%)?`, 'g');
// Medidas del producto o cantidades ("50 ml", "250 g", "12 unidades"): describen
// el formato, no son cifras de mercado que haya que respaldar.
const UNIDADES = String.raw`(?:ml|cl|l|lt|litros?|mg|g|gr|gramos?|kg|oz|cm|mm|unidades|unidad|uds?|piezas?)(?![\p{L}\d])`;
const UNIDAD_DE_MEDIDA = new RegExp(String.raw`^ *${UNIDADES}`, 'iu');
// First end of a range whose unit follows the second end ("100-200 ml").
const RANGO_CON_UNIDAD = new RegExp(String.raw`^ *[-–—−] *${CIFRAS} *${UNIDADES}`, 'iu');
// Evidence IDs ("E-08") and source counts ("en 2 de 3") are references, not market figures.
const ID_EVIDENCIA = /\bE-\d+\b/g;
const CONTEO = /(?<![\d.,])\d+ de \d+(?![\d%]|[.,]\d)/giu;
const MONEDA_PREVIA = /(?:\bBs\.?|\bBOB|\bUSD|\$) *$/i;
const PROHIBE_AFIRMAR = /\b(?:no|nunca|evitar?|prohibido)\s+(?:decir|afirmar|escribir|usar|mencionar|indicar|sugerir|poner|publicar|declarar|prometer)\b/;
const REMEDIO_OPORTUNIDADES = 'Cada cifra debe estar como número en competidores o finanzas, o en competidores[].nota. ' +
  'investigacion.json no admite campos nuevos: quita la cifra o escríbela sin dígitos y deja el dato en el informe del jefe.';
const ETIQUETAS_VACIAS = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const BLOQUES = new Set('address article blockquote br dd div dl dt footer h1 h2 h3 h4 h5 h6 header hr li main nav ol p section table td th tr ul'.split(' '));
const TEXTO_LITERAL = new Set(['script', 'style', 'title', 'textarea', 'noscript']);
const ENTIDADES = { amp: '&', dollar: '$', gt: '>', lt: '<', nbsp: ' ', numsp: ' ', period: '.', thinsp: ' ', quot: '"', apos: "'" };

function decodificar(texto) {
  return texto.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (original, entidad) => {
    if (!entidad.startsWith('#')) return Object.hasOwn(ENTIDADES, entidad) ? ENTIDADES[entidad] : original;
    const hex = entidad[1].toLowerCase() === 'x';
    const codigo = Number.parseInt(entidad.slice(hex ? 2 : 1), hex ? 16 : 10);
    return codigo <= 0x10ffff ? String.fromCodePoint(codigo) : original;
  });
}

// Lee texto y atributos del HTML que genera la plantilla, sin ejecutar la página.
function inspeccionarLanding(html) {
  const tokens = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(\/?)([a-z][\w:-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>|[^<]+|</gi;
  const pila = [];
  const precios = [];
  let texto = '';
  let script = false;
  let viewport = false;
  const referencias = [];

  function cerrar(indice) {
    for (const nodo of pila.splice(indice)) {
      if (nodo.precio) precios.push(texto.slice(nodo.inicio));
    }
  }

  for (const [token, cierre, etiqueta, atributos] of html.matchAll(tokens)) {
    const nombre = etiqueta?.toLowerCase();
    const padre = pila.at(-1);
    if (TEXTO_LITERAL.has(padre?.nombre) && !(cierre && padre.nombre === nombre)) continue;
    if (!nombre) {
      if (!padre?.oculto && !token.startsWith('<!')) texto += decodificar(token).replace(/[\r\n\f]+/g, ' ');
      continue;
    }
    if (cierre) {
      const indice = pila.findLastIndex((nodo) => nodo.nombre === nombre);
      if (indice >= 0) cerrar(indice);
      if (!pila.at(-1)?.oculto && BLOQUES.has(nombre)) texto += '\n';
      continue;
    }

    const valores = new Map();
    for (const [, clave, doble, simple, libre] of atributos.matchAll(/([^\s=/'"<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const k = clave.toLowerCase();
      if (!valores.has(k)) valores.set(k, decodificar(doble ?? simple ?? libre ?? ''));
    }
    const oculto = padre?.oculto || valores.has('hidden') || nombre === 'template' || TEXTO_LITERAL.has(nombre);
    if (nombre === 'script') script = true;
    if (nombre === 'img' && valores.get('src')) referencias.push({ ruta: valores.get('src'), imagen: true });
    if (nombre === 'link' && valores.get('href') && /\bstylesheet\b/i.test(valores.get('rel') ?? '')) referencias.push({ ruta: valores.get('href'), estilo: true });
    if (nombre === 'meta' && !padre?.oculto && valores.get('name')?.trim().toLowerCase() === 'viewport') viewport = true;
    if (!oculto && BLOQUES.has(nombre)) texto += '\n';
    if (!ETIQUETAS_VACIAS.has(nombre)) {
      const precio = !oculto && (valores.has('data-precio') || /\b(?:precio|price)\b/i.test(`${valores.get('id')} ${valores.get('class')}`));
      pila.push({ nombre, oculto, precio, inicio: texto.length });
    }
  }
  cerrar(0);
  return { texto, precios, script, viewport, referencias };
}

const EXTERNA = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

/** jpg, png, webp o svg por sus primeros bytes. */
function esImagenReal(ruta) {
  const b = fs.readFileSync(ruta);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return true;
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(b.subarray(0, 2048).toString('utf8'));
}

/**
 * La landing no quedó a medio armar: sin marcas de plantilla ni texto de relleno,
 * y cada imagen, hoja de estilos y fuente que usa existe dentro de landing/.
 */
function verificarLandingCompleta(dir, html, landing) {
  const raiz = path.dirname(rutaEnMision(dir, 'landing/index.html'));
  const errores = [];
  const marcas = [...new Set(html.match(/\{\{[^{}]{0,60}\}\}/g) ?? [])];
  if (marcas.length) errores.push(`Quedó sin llenar en landing/index.html: ${marcas.join(', ')}.`);
  const relleno = [...new Set((landing.texto.match(/\b(?:placeholder\b|lorem ipsum)[^\n.,;]{0,20}/gi) ?? []).map((x) => x.trim()))];
  if (relleno.length) errores.push(`Texto de relleno visible en landing/index.html: ${relleno.map((x) => `«${x}»`).join(', ')}.`);

  const revisar = (ref, base, { imagen = false, estilo = false } = {}) => {
    if (EXTERNA.test(ref)) return;
    const limpia = decodeURIComponent(ref.split(/[?#]/)[0]);
    const ruta = path.resolve(base, limpia);
    if (ruta !== raiz && !ruta.startsWith(raiz + path.sep)) return errores.push(`${ref} apunta fuera de landing/.`);
    if (!fs.statSync(ruta, { throwIfNoEntry: false })?.isFile()) return errores.push(`${ref} no existe en landing/.`);
    if (imagen && !esImagenReal(ruta)) return errores.push(`${ref} no es una imagen jpg, png, webp o svg.`);
    if (imagen && esImagenDeRelleno(ruta)) return errores.push(`${ref} es una imagen de relleno ("placeholder").`);
    if (estilo) {
      for (const [, , url] of fs.readFileSync(ruta, 'utf8').matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) revisar(url.trim(), path.dirname(ruta));
    }
  };
  for (const r of landing.referencias) revisar(r.ruta, raiz, r);
  return errores.join('\n');
}

function valorMonto(texto, maxDecimales = 2) {
  const partes = /^(-?)(\d{1,3}([., ])\d{3}(?:\3\d{3})*|\d+)(?:([.,])(\d+))?$/.exec(texto);
  if (!partes || (partes[3] && partes[3] === partes[4])) return null;
  const [, signo, entero, , , decimales] = partes;
  if ((decimales?.length ?? 0) > maxDecimales) return null;
  return Number(`${signo}${entero.replace(/[., ]/g, '')}.${decimales ?? '0'}`);
}

function normalizarEspacios(texto) {
  return texto.replace(/[ \t\u00a0\u2007\u2009\u202f]+/g, ' ');
}

function preciosLanding({ texto, precios }, moneda) {
  const montosMarcados = precios.flatMap((precio) => normalizarEspacios(precio).match(MONTOS) ?? []);
  if (montosMarcados.length) return montosMarcados;

  const simbolo = new Intl.NumberFormat('es-BO', { style: 'currency', currency: moneda })
    .formatToParts(0).find(({ type }) => type === 'currency')?.value;
  const monedas = [...new Set([moneda, simbolo, ...(moneda === 'BOB' ? ['Bs.', 'Bs'] : [])])];
  const divisa = monedas.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const limite = String.raw`(?<![\p{L}\d.,-])`;
  const patron = new RegExp(`${limite}(?:${divisa}|precio *:?) *(${MONTO})(?!\\d|[.,]\\d)|${limite}(${MONTO}) *(?:${divisa})(?![\\p{L}\\d])`, 'giu');
  return Array.from(normalizarEspacios(texto).matchAll(patron), (m) => m[1] ?? m[2]);
}

function compararPrecio(fuente, montos, brief) {
  const esperado = `${brief.precio_aprobado} ${brief.moneda}`;
  if (!montos.length) return `${fuente} no muestra un precio identificable. Se esperaba ${esperado}.`;
  if (montos.some((monto) => valorMonto(monto) !== brief.precio_aprobado)) {
    return `${fuente} muestra ${[...new Set(montos)].join(', ')}. El brief indica ${esperado}.`;
  }
  return '';
}

function verificarVideo(ruta, ejecutar, ffprobe) {
  const r = ejecutar(ffprobe, [
    '-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-select_streams', 'V:0',
    '-show_entries', 'stream=codec_name,width,height,duration:format=duration', '-of', 'json', '-i', ruta
  ], { encoding: 'utf8', timeout: 15_000, maxBuffer: 64 * 1024, windowsHide: true });
  if (r.error?.code === 'ENOENT') return 'ffprobe no está disponible. Configura RESET_FFPROBE o el PATH.';
  if (r.error?.code === 'ETIMEDOUT') return 'ffprobe excedió el tiempo de espera.';
  if (r.error) return `No se pudo ejecutar ffprobe (${r.error.code ?? 'error'}).`;
  if (r.status !== 0) return 'ffprobe no pudo leer anuncio.mp4.';

  let datos;
  try {
    datos = JSON.parse(r.stdout);
  } catch {
    return 'ffprobe devolvió una respuesta que no es JSON válido.';
  }
  const video = datos?.streams?.[0];
  if (!video) return 'ffprobe no encontró una pista de video en anuncio.mp4.';
  const duraciones = [video.duration, datos.format?.duration].filter((d) => d !== undefined && d !== 'N/A');
  if (video.codec_name !== 'h264' || video.width !== 720 || video.height !== 1280 ||
      !duraciones.length || duraciones.some((d) => !(Number(d) >= 10 && Number(d) <= 15))) {
    return `Se esperaba H.264, 720×1280 y 10–15 s. ffprobe detectó ${video.codec_name ?? 'códec desconocido'}, ` +
      `${video.width ?? '?'}×${video.height ?? '?'} y ${duraciones.join(' / ') || 'duración desconocida'} s.`;
  }
  return '';
}

function guardarFotogramas(dir, video, ejecutar, ffmpeg) {
  const guardados = [];
  try {
    const guion = leerJson(dir, 'guion.json');
    if (!Array.isArray(guion?.escenas) || guion.escenas.length > 5) return guardados;
    const duraciones = [...guion.escenas, guion.cierre].map((parte) => parte?.segundos);
    if (duraciones.some((segundos) => !Number.isFinite(segundos) || segundos <= 0)) return guardados;

    const carpeta = rutaEnMision(dir, 'revision');
    fs.mkdirSync(carpeta, { recursive: true });
    const temporal = fs.mkdtempSync(path.join(carpeta, '.fotogramas-'));
    try {
      let inicio = 0;
      for (const [indice, segundos] of duraciones.entries()) {
        const medio = inicio + segundos / 2;
        inicio += segundos;
        const nombre = indice === guion.escenas.length ? 'cierre.jpg' : `escena-${indice + 1}.jpg`;
        const relativa = `revision/${nombre}`;
        const destino = rutaEnMision(dir, relativa);
        const salida = path.join(temporal, nombre);
        const r = ejecutar(ffmpeg, [
          '-nostdin', '-v', 'error', '-ss', medio.toFixed(6), '-protocol_whitelist', 'file',
          '-f', 'mov', '-i', video, '-map', '0:V:0', '-frames:v', '1', '-update', '1', salida
        ], { shell: false, timeout: 15_000, maxBuffer: 64 * 1024, windowsHide: true });
        if (r.error?.code === 'ENOENT') break;
        if (r.error || r.status !== 0 || !fs.statSync(salida, { throwIfNoEntry: false })?.size) continue;
        fs.renameSync(salida, destino);
        guardados.push(relativa);
      }
    } finally {
      fs.rmSync(temporal, { recursive: true, force: true });
    }
  } catch {
    // La extracción es opcional. Conserva las capturas que ya se publicaron.
  }
  return guardados;
}

function archivosPlan(dir) {
  const carpeta = rutaEnMision(dir, 'planes');
  if (!fs.existsSync(carpeta)) return [];
  return fs.readdirSync(carpeta)
    .filter((nombre) => /^plan-v\d+\.json$/.test(nombre))
    .map((nombre) => rutaEnMision(dir, `planes/${nombre}`));
}

function verificarEsquema(dir, archivo, comercial = false) {
  if (archivo === 'plan.json') archivosPlan(dir); // Comprueba las rutas antes de que validarArchivo lea el historial.
  let validacion;
  if (archivo === 'finanzas.json') {
    const finanzas = leerJson(dir, archivo);
    // Los importes de mercado y de la estrategia se recalculan en finanzas_recalculadas.
    if (comercial || ['mercado', 'estrategia'].includes(finanzas?.origen_precio)) validacion = validarFinanzasForma(finanzas);
  }
  const { errores } = validacion ?? validarArchivo(dir, archivo);
  return errores.map(({ campo, mensaje }) => `${archivo}${campo ? ` · ${campo}` : ''}: ${mensaje}`).join('\n');
}

function verificarFinanzas(dir) {
  const pedido = leerJson(dir, 'pedido.json');
  const investigacion = leerJson(dir, 'investigacion.json');
  const original = leerJson(dir, 'finanzas.json');
  const origen = original.origen_precio;
  const opciones = opcionesFinanzasGuardadas(original);
  const esperado = calcularFinanzas(pedido, investigacion, opciones);
  if ((origen === 'mercado' || origen === 'estrategia') &&
      (!esperado.viable || original.precio_propuesto < esperado.precio_minimo)) {
    return 'El precio propuesto debe alcanzar el mínimo viable calculado por finanzas.mjs.';
  }
  const campos = [...new Set([...Object.keys(esperado), ...Object.keys(original)])];
  const diferencias = campos.filter((campo) => !isDeepStrictEqual(esperado[campo], original[campo]));
  if (origen === 'regla' && diferencias.length === 1 && diferencias[0] === 'advertencias') {
    // --mercado también puede devolver el precio por regla con una advertencia adicional.
    if (isDeepStrictEqual(calcularFinanzas(pedido, investigacion, { ...opciones, mercado: true }), original)) return '';
  }
  return diferencias.length ? `El recálculo de finanzas.mjs difiere en ${diferencias.join(', ')}.` : '';
}

function verificarCoherenciaBrief(dir) {
  const competidores = leerJson(dir, 'investigacion.json')?.competidores;
  if (!Array.isArray(competidores) || !competidores.some((c) => Number.isFinite(c?.precio))) return '';
  const restricciones = leerJson(dir, 'brief.json')?.restricciones;
  if (!Array.isArray(restricciones)) return '';

  // A restriction that forbids the claim ("No decir 'sin precios…'") agrees with the research.
  const contradicciones = restricciones.filter((texto) => {
    if (typeof texto !== 'string') return false;
    const normal = texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return Array.from(normal.matchAll(/\b(?:no\s+hay|sin)\s+precios?\b/g))
      .some(({ index }) => !PROHIBE_AFIRMAR.test(normal.slice(0, index)));
  });
  return contradicciones.length
    ? `La investigación registra precios de competencia y contradice las restricciones ${contradicciones.map((texto) => `«${texto}»`).join(', ')}.`
    : '';
}

function valoresNumericos(dato) {
  if (Number.isFinite(dato)) return [dato];
  return dato && typeof dato === 'object' ? Object.values(dato).flatMap(valoresNumericos) : [];
}

function verificarNumerosOportunidades(dir) {
  const investigacion = leerJson(dir, 'investigacion.json');
  const oportunidades = investigacion?.oportunidades;
  if (!Array.isArray(oportunidades) || !oportunidades.length) return '';
  const finanzas = leerJson(dir, 'finanzas.json');
  // Indirect prices are written as text in competidores[].nota (investigador-mercado.md); limitaciones never back.
  const valoresNota = (Array.isArray(investigacion.competidores) ? investigacion.competidores : [])
    .filter((c) => typeof c?.nota === 'string')
    .flatMap(({ nota }) => cifrasDeTexto(nota).flatMap(({ numero }) => [numero, Math.abs(numero)]));
  const valores = [...valoresNumericos(investigacion), ...valoresNumericos(finanzas), ...valoresNota];
  const fallas = [];
  for (const [i, texto] of oportunidades.entries()) {
    if (typeof texto !== 'string') continue;
    const sinRespaldo = new Set();
    for (const { numero, porcentaje } of cifrasDeTexto(texto, { omitirReferencias: true })) {
      const respaldado = valores.some((valor) => Math.abs(valor - numero) <= 1 ||
        (porcentaje && Math.abs(valor) <= 1 && Math.abs(valor * 100 - numero) <= 0.5));
      if (!respaldado) sinRespaldo.add(`${numero}${porcentaje ? '%' : ''}`);
    }
    if (!sinRespaldo.size) continue;
    const resumen = normalizarEspacios(texto).trim();
    const vista = resumen.length > 60 ? `${resumen.slice(0, 60).trimEnd()}…` : resumen;
    fallas.push(`oportunidades[${i}] («${vista}»): ${[...sinRespaldo].join(', ')}`);
  }
  return fallas.length
    ? `Faltan valores de respaldo en investigación o finanzas para ${fallas.join('; ')}. ${REMEDIO_OPORTUNIDADES}`
    : '';
}

// Market figures of a text with two or more digits. Product measures ("50 ml", "100-200 ml") are skipped;
// with omitirReferencias, evidence IDs, "n de m" counts and bare years are skipped too.
function cifrasDeTexto(texto, { omitirReferencias = false } = {}) {
  let normal = normalizarEspacios(texto);
  if (omitirReferencias) normal = normal.replace(ID_EVIDENCIA, ' ').replace(CONTEO, ' ');
  const cifras = [];
  for (const m of normal.matchAll(NUMEROS_OPORTUNIDADES)) {
    const [literal] = m;
    const porcentaje = literal.endsWith('%');
    const resto = normal.slice(m.index + literal.length);
    if (!porcentaje && (UNIDAD_DE_MEDIDA.test(resto) || RANGO_CON_UNIDAD.test(resto))) continue;
    const monto = literal.replace(/ *%$/, '').replace(/^−/, '-');
    if (monto.replace(/\D/g, '').length < 2) continue;
    if (omitirReferencias && !porcentaje && /^(?:19|20)\d\d$/.test(monto) &&
      !MONEDA_PREVIA.test(normal.slice(0, m.index))) continue;
    const numero = valorMonto(monto, Infinity);
    if (numero !== null) cifras.push({ numero, porcentaje });
  }
  return cifras;
}

function verificarPrecioBrief(dir) {
  const aprobado = leerJson(dir, 'brief.json')?.precio_aprobado;
  const propuesto = leerJson(dir, 'finanzas.json')?.precio_propuesto;
  if (!Number.isFinite(propuesto)) return 'Confirma con Finanzas que finanzas.json indique un precio propuesto.';
  return aprobado === propuesto
    ? '' : `brief.precio_aprobado (${aprobado ?? 'sin precio'}) debe ser igual a finanzas.precio_propuesto (${propuesto}).`;
}

function exigirArchivoRegular(dir, archivo) {
  const info = fs.lstatSync(rutaEnMision(dir, archivo), { throwIfNoEntry: false });
  if (info && !info.isFile()) throw new Error(`${archivo} debe ser un archivo regular de la misión`);
}

function guardarRevision(dir, archivo, comprobaciones) {
  exigirArchivoRegular(dir, archivo);
  const anterior = leerJson(dir, archivo, { opcional: true });
  const previa = validarRevision(anterior).ok ? anterior : undefined;
  const revision = {
    aprobado: comprobaciones.every(({ ok }) => ok),
    intento: Math.min((previa?.intento ?? 0) + 1, 3),
    comprobaciones,
    devoluciones: previa?.devoluciones ?? []
  };
  escribirJson(dir, archivo, revision);
  return revision;
}

/** Ejecuta la revisión en la misión resuelta. Solo la revisión final registra un evento. */
export function verificarMision(dir, {
  etapa = 'final',
  ejecutar = spawnSync,
  ffprobe = process.env.RESET_FFPROBE || 'ffprobe',
  ffmpeg = process.env.RESET_FFMPEG || 'ffmpeg'
} = {}) {
  if (etapa !== 'final' && etapa !== 'comercial') throw new Error(`etapa de revisión desconocida: ${etapa}`);
  const comercial = etapa === 'comercial';
  const comprobaciones = [];
  function comprobar(nombre, revisar, responsable) {
    let resultado;
    try {
      const detalle = revisar();
      resultado = typeof detalle === 'string' ? { ok: !detalle, detalle } : detalle;
    } catch (e) {
      const detalle = e.code ? `No se pudo completar la comprobación (${e.code}).` : e.message;
      resultado = { ok: false, detalle };
    }
    if (comercial && !resultado.ok) resultado.detalle = `${responsable}: ${resultado.detalle}`;
    comprobaciones.push({ nombre, ...resultado });
  }

  for (const [nombre, responsable] of [
    ['pedido', 'Finanzas, con GOD para corregir el pedido'],
    ['investigacion', 'Mercado'],
    ['finanzas', 'Finanzas'],
    ['brief', 'Autor del brief']
  ]) {
    comprobar(`esquema_${nombre}`, () => verificarEsquema(dir, `${nombre}.json`, comercial), responsable);
  }
  let tipoResultado;
  if (!comercial) {
    const presentes = new Set(fs.readdirSync(dir));
    comprobar('esquema_guion', () => verificarEsquema(dir, 'guion.json'));
    if (presentes.has('plan.json')) comprobar('esquema_plan', () => verificarEsquema(dir, 'plan.json'));
    if (presentes.has('resultado.json')) {
      comprobar('esquema_resultado', () => {
        tipoResultado = leerJson(dir, 'resultado.json')?.tipo;
        return verificarEsquema(dir, 'resultado.json');
      });
    }
  }
  comprobar('fuente_https', () => {
    const competidores = leerJson(dir, 'investigacion.json')?.competidores;
    return Array.isArray(competidores) && competidores.some((c) => esUrlHttps(c?.fuente))
      ? '' : 'investigacion.json debe incluir al menos un competidor con una fuente HTTPS.';
  }, 'Mercado');
  comprobar('finanzas_recalculadas', () => verificarFinanzas(dir), 'Finanzas');
  comprobar('brief_coherente_con_investigacion', () => verificarCoherenciaBrief(dir), 'Autor del brief');
  comprobar('oportunidades_con_numeros_reales', () => verificarNumerosOportunidades(dir), 'Mercado');
  if (comercial) {
    comprobar('precio_brief_igual_finanzas', () => verificarPrecioBrief(dir), 'Autor del brief');
    return guardarRevision(dir, 'revision-comercial.json', comprobaciones);
  }

  let brief;
  function comprobarPrecio(nombre, montos) {
    brief ??= leerJson(dir, 'brief.json');
    if (!Number.isFinite(brief?.precio_aprobado) || !/^[A-Z]{3}$/.test(brief?.moneda ?? '')) {
      return 'brief.json debe indicar un precio aprobado y su moneda.';
    }
    return compararPrecio(nombre, montos(brief.moneda), brief);
  }
  comprobar('precio_guion_igual_brief', () => comprobarPrecio('El cierre de guion.json', () => {
    const precio = leerJson(dir, 'guion.json')?.cierre?.precio_texto;
    if (typeof precio !== 'string') return [];
    // A product measure next to the price ("Bs 209 · 50 ml") is not another amount.
    const texto = normalizarEspacios(precio);
    return Array.from(texto.matchAll(MONTOS))
      .filter((m) => !UNIDAD_DE_MEDIDA.test(texto.slice(m.index + m[0].length)))
      .map(([monto]) => monto);
  }));

  let landing;
  let htmlLanding = '';
  comprobar('landing_html', () => {
    const ruta = rutaEnMision(dir, 'landing/index.html');
    if (!fs.statSync(ruta, { throwIfNoEntry: false })?.isFile()) return 'Falta el archivo landing/index.html.';
    htmlLanding = fs.readFileSync(ruta, 'utf8');
    landing = inspeccionarLanding(htmlLanding);
    return '';
  });
  const faltaLanding = 'No se pudo leer landing/index.html.';
  comprobar('precio_landing_igual_brief', () => landing
    ? comprobarPrecio('landing/index.html', (moneda) => preciosLanding(landing, moneda)) : faltaLanding);
  comprobar('landing_sin_script', () => !landing ? faltaLanding : landing.script ? 'landing/index.html contiene una etiqueta <script>.' : '');
  comprobar('landing_meta_viewport', () => !landing ? faltaLanding : landing.viewport ? '' : 'Falta meta viewport en landing/index.html.');
  comprobar('landing_completa', () => !landing ? faltaLanding : verificarLandingCompleta(dir, htmlLanding, landing), 'Tecnología');
  comprobar('anuncio_ffprobe', () => {
    const ruta = rutaEnMision(dir, 'anuncio.mp4');
    if (!fs.statSync(ruta, { throwIfNoEntry: false })?.isFile()) return 'Falta el archivo anuncio.mp4.';
    const error = verificarVideo(ruta, ejecutar, ffprobe);
    const fotogramas = guardarFotogramas(dir, ruta, ejecutar, ffmpeg);
    const detalleFotogramas = fotogramas.length ? `Fotogramas guardados en ${fotogramas.join(', ')}.` : '';
    return { ok: !error, detalle: [error, detalleFotogramas].filter(Boolean).join('\n') };
  });

  if (tipoResultado === 'enlace') {
    comprobar('conocimiento_zip', () => fs.statSync(rutaEnMision(dir, 'conocimiento.zip'), { throwIfNoEntry: false })?.isFile()
      ? '' : 'El resultado de tipo enlace requiere el archivo conocimiento.zip.');
    comprobar('plan_versionado', () => archivosPlan(dir).some((ruta) => /plan-v[1-9]\d*\.json$/.test(ruta) && fs.statSync(ruta).isFile())
      ? '' : 'El resultado de tipo enlace requiere al menos una versión en planes/ (plan-v<N>.json).');
  }

  exigirArchivoRegular(dir, 'eventos.jsonl');
  const revision = guardarRevision(dir, 'revision.json', comprobaciones);
  agregarEvento(dir, {
    agente: 'ceo', identidad: 'god', rol: 'god', estado: revision.aprobado ? 'listo' : 'error',
    mensaje: revision.aprobado ? 'Revisión determinista aprobada' : 'La revisión determinista encontró comprobaciones pendientes',
    ts: new Date().toISOString(), artefacto: { tipo: 'revision', ruta: 'revision.json' }
  });
  return revision;
}

export function main(argv = process.argv.slice(2)) {
  const [mision, bandera, etapa] = argv;
  if (!mision || (argv.length !== 1 && (argv.length !== 3 || bandera !== '--etapa' || etapa !== 'comercial'))) {
    return fallar('uso: node reset/herramientas/verificar.mjs <mision> [--etapa comercial]', 2);
  }
  const archivo = etapa === 'comercial' ? 'revision-comercial.json' : 'revision.json';
  let revision;
  try {
    revision = verificarMision(resolverMision(mision), { etapa });
  } catch (e) {
    return fallar(e.message);
  }
  if (!revision.aprobado) {
    const fallidas = revision.comprobaciones.filter(({ ok }) => !ok);
    process.stderr.write(`RECHAZADO: ${archivo} escrito.\n${fallidas.map(({ nombre, detalle }) => `- ${nombre}: ${detalle}`).join('\n')}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`OK: revisión aprobada y ${archivo} escrito.\n`);
  }
  return revision;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
