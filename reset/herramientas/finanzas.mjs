#!/usr/bin/env node
// Motor financiero determinista de Reset Enterprise.
//   node reset/herramientas/finanzas.mjs <mision> [--precio <n> | --mercado] [--estrategias]
//   node reset/herramientas/finanzas.mjs <mision> --elegir <nombre> --justificacion "<texto>"
// Lee pedido.json (e investigacion.json si existe) y escribe finanzas.json.
// El modelo interpreta estos números; nunca los calcula. Todo se calcula en
// centavos enteros. Dueño: samuel. Contrato: wiki/arquitectura.md §5.

import { fileURLToPath } from 'node:url';
import { MAX_JUSTIFICACION_PRECIO, validarPedido, validarInvestigacion } from '../contratos/esquemas.mjs';
import { resolverMision, leerJson, escribirJson, agregarEvento, fallar } from './mision.mjs';

export const CALCULADO_POR = 'reset/herramientas/finanzas.mjs';
/** Subir a la terminación en 9 solo si agrega como máximo este porcentaje. */
export const TOPE_SUBIDA_A_NUEVE = 0.07;

const aCentavos = (x) => Math.round(x * 100);
const aMonto = (c) => (c === null ? null : Number((c / 100).toFixed(2)));
const redondear4 = (x) => Number(x.toFixed(4));
const pct = (x) => `${(x * 100).toLocaleString('es-BO', { maximumFractionDigits: 2 })} %`;

/** Precio mínimo en centavos (redondeado hacia arriba) o null si no existe. */
export function precioMinimoCentavos(costoVariableCent, margen, comision) {
  const denominador = 1 - margen - comision;
  if (!(denominador > 1e-9)) return null;
  return Math.ceil(costoVariableCent / denominador - 1e-9);
}

/** Regla de precio propuesto: entero siguiente y, si cuesta ≤ 7 %, terminación en 9. */
export function precioPorRegla(minimoCent) {
  const entero = Math.ceil(minimoCent / 100);
  let nueve = entero;
  while (nueve % 10 !== 9) nueve++;
  const conNueve = nueve * 100;
  return conNueve - minimoCent <= minimoCent * TOPE_SUBIDA_A_NUEVE ? conNueve : entero * 100;
}

function evaluar(precioCent, costoVariableCent, comision, margenObjetivo) {
  const contribucion = Math.round(precioCent * (1 - comision)) - costoVariableCent;
  const margen = precioCent > 0 ? contribucion / precioCent : 0;
  return {
    precio: aMonto(precioCent),
    costo_variable_unitario: aMonto(costoVariableCent),
    contribucion_unitaria: aMonto(contribucion),
    margen_contribucion: redondear4(margen),
    viable: contribucion > 0 && margen + 1e-9 >= margenObjetivo
  };
}

function mediana(valores) {
  const v = [...valores].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function tamanoProducto(producto) {
  // La primera medida suele describir el formato ofrecido.
  const medida = producto?.match(/(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d+)?)\s*(ml|cl|l|mg|g|kg|oz|lb|mm|cm|m)(?![\p{L}\p{N}])/iu);
  if (!medida) return null;
  const [, cantidad, unidad] = medida;
  return `${Number(cantidad.replace(',', '.'))} ${unidad.toLowerCase()}`;
}

function competidoresDelMismoTamano(competidores, producto) {
  const tamano = tamanoProducto(producto);
  return tamano === null ? [] : competidores.filter((c) => tamanoProducto(c.producto) === tamano);
}

function competidorMasBarato(competidores) {
  return competidores.reduce((menor, c) => menor === null || c.precio < menor.precio ? c : menor, null);
}

function mayorPrecioTerminadoEnNueve(limiteCent) {
  const entero = Math.floor(limiteCent / 100);
  return (entero - (entero + 1) % 10) * 100;
}

function metricasPresupuesto(contribucion, presupuestoCent) {
  const contribucionCent = aCentavos(contribucion);
  return {
    cpa_maximo: contribucionCent > 0 ? contribucion : 0,
    ventas_para_cubrir_presupuesto: contribucionCent > 0 ? Math.ceil(presupuestoCent / contribucionCent) : null
  };
}

function calcularEstrategias({ costoUnitarioCent, comision, margenObjetivo, presupuestoCent, minimoUnitarioCent, moneda, comparables }) {
  function opcion(nombre, precioCent, supuestos, unidades = 1) {
    if (precioCent === null) {
      return {
        nombre, precio: null, contribucion_unitaria: null, margen_contribucion: null,
        cpa_maximo: null, ventas_para_cubrir_presupuesto: null, viable: false, supuestos
      };
    }
    const costoCent = unidades * costoUnitarioCent;
    const minimoCent = precioMinimoCentavos(costoCent, margenObjetivo, comision);
    const resultado = evaluar(precioCent, costoCent, comision, margenObjetivo);
    const viable = resultado.viable && precioCent >= minimoCent;
    const { precio, contribucion_unitaria, margen_contribucion } = resultado;
    return {
      nombre, precio, contribucion_unitaria, margen_contribucion,
      ...metricasPresupuesto(contribucion_unitaria, presupuestoCent), viable,
      supuestos: viable ? supuestos : `${supuestos} No alcanza el margen objetivo de ${pct(margenObjetivo)}.`
    };
  }

  const sinPrecioViable = 'No existe un precio que alcance el margen objetivo con la comisión declarada.';
  const penetracion = minimoUnitarioCent === null
    ? opcion('penetracion', null, sinPrecioViable)
    : opcion('penetracion', precioPorRegla(minimoUnitarioCent), 'Precio por regla, cerca del mínimo viable.');

  const piso = competidorMasBarato(comparables);
  let competitivo;
  if (minimoUnitarioCent === null) competitivo = opcion('competitivo', null, sinPrecioViable);
  else if (piso === null) competitivo = opcion('competitivo', null, `Faltan precios del mismo formato en ${moneda}.`);
  else {
    const pisoCent = aCentavos(piso.precio);
    const precioCent = mayorPrecioTerminadoEnNueve(pisoCent - 1);
    competitivo = precioCent < minimoUnitarioCent
      ? opcion('competitivo', null, `Ningún precio terminado en 9 queda por debajo del piso comparable (${aMonto(pisoCent)} ${moneda}) y alcanza el mínimo.`)
      : opcion('competitivo', precioCent, `Terminación en 9 por debajo del piso de ${piso.nombre} (${aMonto(pisoCent)} ${moneda}).`);
  }

  if (!competitivo.viable) {
    const motivo = 'Requiere un precio competitivo viable.';
    return [penetracion, competitivo, opcion('posicionamiento_premium', null, motivo),
      opcion('pack_2', null, motivo), opcion('lanzamiento', null, motivo)];
  }

  const competitivoCent = aCentavos(competitivo.precio);
  const medianaCent = mediana(comparables.map((c) => aCentavos(c.precio)));
  const premiumCent = mayorPrecioTerminadoEnNueve(medianaCent);
  const premium = premiumCent > competitivoCent
    ? opcion('posicionamiento_premium', premiumCent, `Terminación en 9 hasta la mediana de ${comparables.length} precios comparables (${aMonto(Math.floor(medianaCent))} ${moneda}).`)
    : opcion('posicionamiento_premium', null, 'La mediana comparable no permite una terminación en 9 superior al competitivo.');

  // Prices a customer reads end in 9 like every other option: the discount is
  // "about 10 %", rounded down to the nearest price ending in 9.
  const packCent = mayorPrecioTerminadoEnNueve(competitivoCent + Math.round(competitivoCent * 9 / 10));
  const pack = opcion('pack_2', packCent,
    `Venta de dos unidades a ${aMonto(packCent)} ${moneda}: cerca de 10 % de descuento en la segunda. Margen medio por unidad.`, 2);
  const lanzamientoCent = mayorPrecioTerminadoEnNueve(Math.round(competitivoCent * 9 / 10));
  const lanzamiento = opcion('lanzamiento', lanzamientoCent, 'Oferta temporal con cerca de 10 % de descuento sobre el competitivo, terminada en 9.');
  if (lanzamiento.ventas_para_cubrir_presupuesto !== null) {
    lanzamiento.supuestos += ` Aplica a las primeras ${lanzamiento.ventas_para_cubrir_presupuesto} ventas para cubrir el presupuesto.`;
  }
  return [penetracion, competitivo, premium, pack, lanzamiento];
}

/** Opciones para recalcular una propuesta guardada a partir del pedido y la investigación. */
export function opcionesFinanzasGuardadas(finanzas) {
  const opciones = { estrategias: finanzas.estrategias !== undefined };
  if (finanzas.origen_precio === 'estrategia') {
    return { ...opciones, elegir: finanzas.estrategia_elegida, justificacion: finanzas.justificacion_precio };
  }
  if (finanzas.origen_precio === 'agente' || finanzas.origen_precio === 'mercado') {
    return { ...opciones, precio: finanzas.precio_propuesto, mercado: finanzas.origen_precio === 'mercado' };
  }
  return opciones;
}

/**
 * Cálculo puro (sin archivos). `pedido` ya validado; `investigacion` opcional.
 * `opciones.precio`: precio candidato propuesto por el agente (unidades de moneda).
 * `opciones.mercado`: propone un precio bajo el piso de la competencia.
 * `opciones.estrategias`: compara alternativas sin sustituir la propuesta principal.
 * `opciones.elegir` y `opciones.justificacion`: aplican una alternativa viable.
 */
export function calcularFinanzas(pedido, investigacion, opciones = {}) {
  const f = pedido.finanzas;
  const moneda = pedido.negocio.moneda;
  const comisionDeclarada = f.tasa_comision !== undefined;
  const comision = comisionDeclarada ? f.tasa_comision : 0;
  const margenObjetivo = f.margen_objetivo;
  const costoUnitarioCent = aCentavos(f.costo_unitario) + aCentavos(f.otros_costos_unitarios);
  const presupuestoCent = aCentavos(f.presupuesto_marketing);

  const supuestos = [];
  const advertencias = ['La contribución unitaria no es el beneficio neto: no incluye costos fijos ni impuestos sobre utilidades.'];
  if (!comisionDeclarada) supuestos.push('Sin comisión porcentual declarada: se usó 0 %.');
  supuestos.push('El presupuesto de marketing no se convierte automáticamente en ventas.');
  supuestos.push('CPA máximo = contribución de una venta: lo máximo que se puede pagar por venta sin perder dinero en ella, antes de costos fijos.');

  // Referencia de competencia: solo precios públicos en la misma moneda.
  let referencia = null;
  const competidores = (investigacion?.competidores ?? [])
    .filter((c) => c && c.moneda === moneda && typeof c.precio === 'number' && c.precio > 0);
  const precios = competidores.map((c) => aCentavos(c.precio));
  if (precios.length > 0) {
    referencia = { n: precios.length, minimo: aMonto(Math.min(...precios)), mediana: aMonto(Math.round(mediana(precios))), maximo: aMonto(Math.max(...precios)) };
  } else {
    supuestos.push(`Sin precios de competencia en ${moneda}: el precio se basa solo en costos y margen.`);
  }

  const minimoUnitarioCent = precioMinimoCentavos(costoUnitarioCent, margenObjetivo, comision);
  const comparables = competidoresDelMismoTamano(competidores, pedido.negocio.producto);
  const datosEstrategias = {};
  if (opciones.estrategias || opciones.elegir !== undefined) {
    datosEstrategias.estrategias = calcularEstrategias({ costoUnitarioCent, comision, margenObjetivo, presupuestoCent, minimoUnitarioCent, moneda, comparables });
  }
  let elegida;
  if (opciones.elegir !== undefined) {
    const justificacion = opciones.justificacion;
    if (typeof justificacion !== 'string' || !justificacion.trim() || justificacion.length > MAX_JUSTIFICACION_PRECIO) {
      throw new Error(`--justificacion requiere texto de 1 a ${MAX_JUSTIFICACION_PRECIO} caracteres`);
    }
    elegida = datosEstrategias.estrategias.find(({ nombre }) => nombre === opciones.elegir);
    if (!elegida) throw new Error(`Estrategia desconocida: ${opciones.elegir}`);
    if (!elegida.viable) throw new Error(`La estrategia ${elegida.nombre} no es viable. ${elegida.supuestos}`);
    datosEstrategias.estrategia_elegida = elegida.nombre;
    datosEstrategias.justificacion_precio = justificacion;
    supuestos.push(elegida.supuestos);
  }

  const unidadesPorVenta = elegida?.nombre === 'pack_2' ? 2 : 1;
  const costoVariableCent = costoUnitarioCent * unidadesPorVenta;
  const minimoCent = unidadesPorVenta === 1 ? minimoUnitarioCent : precioMinimoCentavos(costoVariableCent, margenObjetivo, comision);
  const base = {
    moneda,
    costo_variable_unitario: aMonto(costoVariableCent),
    tasa_comision: comision,
    margen_objetivo: margenObjetivo,
    presupuesto_marketing: aMonto(presupuestoCent),
    precio_minimo: aMonto(minimoCent),
    referencia_competencia: referencia
  };

  if (minimoCent === null) {
    advertencias.unshift(`La meta de margen (${pct(margenObjetivo)}) más la comisión (${pct(comision)}) llega o supera el 100 %: no existe un precio que la cumpla.`);
    return {
      ...base,
      precio_propuesto: null,
      origen_precio: null,
      contribucion_unitaria: null,
      margen_contribucion: null,
      cpa_maximo: null,
      ventas_para_cubrir_presupuesto: null,
      viable: false,
      escenarios: [],
      supuestos,
      advertencias,
      calculado_por: CALCULADO_POR,
      ...datosEstrategias
    };
  }

  let precioCent;
  let origen = 'regla';
  if (elegida) {
    precioCent = aCentavos(elegida.precio);
    origen = 'estrategia';
  } else if (opciones.precio !== undefined) {
    if (!(typeof opciones.precio === 'number' && Number.isFinite(opciones.precio) && opciones.precio > 0)) {
      throw new Error('--precio debe ser un número mayor que 0');
    }
    precioCent = aCentavos(opciones.precio);
    origen = 'agente';
  }
  if (opciones.mercado && !elegida) {
    const piso = competidorMasBarato(comparables.length ? comparables : competidores);
    if (piso === null) {
      advertencias.push(`Se usó el precio por regla porque no hay precios de competencia en ${moneda}.`);
    } else {
      const pisoCent = aCentavos(piso.precio);
      // Restar un centavo hace que el límite superior sea estricto incluso si el piso es entero.
      const precioMercadoCent = mayorPrecioTerminadoEnNueve(pisoCent - 1);
      if (precioMercadoCent >= minimoCent) {
        precioCent ??= precioMercadoCent;
        origen = 'mercado';
        supuestos.push(`Piso de mercado tomado de ${piso.nombre} (${aMonto(pisoCent)} ${moneda}).`);
      } else {
        advertencias.push(`Se usó el precio por regla porque ningún precio terminado en 9 alcanza el mínimo viable (${aMonto(minimoCent)} ${moneda}) y queda por debajo del piso de mercado (${aMonto(pisoCent)} ${moneda}).`);
      }
    }
  }
  precioCent ??= precioPorRegla(minimoCent);

  const principal = evaluar(precioCent, costoVariableCent, comision, margenObjetivo);
  const contribucionCent = aCentavos(principal.contribucion_unitaria);
  const viable = precioCent >= minimoCent && contribucionCent > 0;
  if (!viable) {
    advertencias.unshift(`El precio ${aMonto(precioCent)} ${moneda} está por debajo del mínimo viable (${aMonto(minimoCent)} ${moneda}) para un margen de ${pct(margenObjetivo)}.`);
  }
  if (referencia) {
    const precioPorUnidad = precioCent / unidadesPorVenta;
    const sujeto = unidadesPorVenta === 1 ? 'El precio propuesto' : 'El precio por unidad del pack';
    if (precioPorUnidad > aCentavos(referencia.maximo)) {
      advertencias.push(`${sujeto} supera al competidor más caro observado (${referencia.maximo} ${moneda}): la oferta tiene que justificar la diferencia.`);
    } else if (precioPorUnidad < aCentavos(referencia.minimo)) {
      advertencias.push(`${sujeto} está por debajo de todos los competidores observados (${referencia.minimo} ${moneda}). No hace falta bajarlo más solo por la competencia.`);
    }
  }

  const escenarios = [
    { nombre: 'precio -10%', ...evaluar(Math.round(precioCent * 0.9), costoVariableCent, comision, margenObjetivo) },
    { nombre: 'costo +10%', ...evaluar(precioCent, Math.round(costoVariableCent * 1.1), comision, margenObjetivo) }
  ];
  if (referencia) {
    const nombre = unidadesPorVenta === 1 ? 'precio = mediana de la competencia' : 'precio = 2 × mediana de la competencia';
    escenarios.push({ nombre, ...evaluar(unidadesPorVenta * aCentavos(referencia.mediana), costoVariableCent, comision, margenObjetivo) });
  }

  return {
    ...base,
    precio_propuesto: aMonto(precioCent),
    origen_precio: origen,
    contribucion_unitaria: principal.contribucion_unitaria,
    margen_contribucion: principal.margen_contribucion,
    ...metricasPresupuesto(principal.contribucion_unitaria, presupuestoCent),
    viable,
    escenarios,
    supuestos,
    advertencias,
    calculado_por: CALCULADO_POR,
    ...datosEstrategias
  };
}

function leerArgs(argv) {
  const args = { mercado: false, estrategias: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--precio') {
      const v = Number(String(argv[++i] ?? NaN).replace(',', '.'));
      if (!Number.isFinite(v)) throw new Error('--precio necesita un número');
      args.precio = v;
    } else if (argv[i] === '--mercado') args.mercado = true;
    else if (argv[i] === '--estrategias') args.estrategias = true;
    else if (argv[i] === '--elegir') {
      const nombre = argv[++i];
      if (!nombre || nombre.startsWith('--')) throw new Error('--elegir necesita el nombre de una estrategia');
      args.elegir = nombre;
    } else if (argv[i] === '--justificacion') {
      args.justificacion = argv[++i];
      if (args.justificacion === undefined) throw new Error('--justificacion necesita texto');
    } else if (!args.mision && !argv[i].startsWith('--')) args.mision = argv[i];
    else throw new Error(`argumento desconocido: ${argv[i]}`);
  }
  if (args.mercado && args.precio !== undefined) throw new Error('elige --mercado o --precio');
  if (args.elegir !== undefined && (args.mercado || args.precio !== undefined)) throw new Error('--elegir fija el precio sin --mercado ni --precio');
  if (args.justificacion !== undefined && args.elegir === undefined) throw new Error('--justificacion requiere --elegir');
  return args;
}

export function main(argv = process.argv.slice(2)) {
  let args;
  let dir;
  try {
    args = leerArgs(argv);
    if (!args.mision) throw new Error('uso: node reset/herramientas/finanzas.mjs <mision> [--precio <n> | --mercado] [--estrategias]\n' +
      '     node reset/herramientas/finanzas.mjs <mision> --elegir <nombre> --justificacion "<texto>"');
    dir = resolverMision(args.mision);
  } catch (e) {
    return fallar(e.message, 2);
  }
  try {
    const pedido = leerJson(dir, 'pedido.json');
    const vp = validarPedido(pedido);
    if (!vp.ok) throw new Error(`pedido.json no cumple el contrato: ${vp.errores.map((e) => `${e.campo} ${e.mensaje}`).join('; ')}`);
    const investigacion = leerJson(dir, 'investigacion.json', { opcional: true });
    if (investigacion !== undefined) {
      const vi = validarInvestigacion(investigacion);
      if (!vi.ok) throw new Error(`investigacion.json no cumple el contrato (corrígelo antes): ${vi.errores.map((e) => `${e.campo} ${e.mensaje}`).join('; ')}`);
    }
    const soloEstrategias = args.estrategias && args.elegir === undefined && args.precio === undefined && !args.mercado;
    const anterior = soloEstrategias ? leerJson(dir, 'finanzas.json', { opcional: true }) : undefined;
    const opciones = anterior ? { ...opcionesFinanzasGuardadas(anterior), estrategias: true } : args;
    const r = calcularFinanzas(pedido, investigacion, opciones);
    if (anterior && anterior.precio_propuesto !== r.precio_propuesto) {
      throw new Error('El recálculo cambia el precio guardado. Usa --elegir, --precio o --mercado para actualizarlo.');
    }
    escribirJson(dir, 'finanzas.json', r);
    const m = r.moneda;
    const mensaje = r.viable
      ? `Precio mínimo ${r.precio_minimo} ${m}; propuesto ${r.precio_propuesto} ${m}; contribución ${r.contribucion_unitaria} ${m} por venta`
      : r.precio_minimo === null
        ? 'No existe un precio viable: la meta de margen más la comisión llega al 100 %'
        : `El precio ${r.precio_propuesto} ${m} no alcanza la meta de margen; el mínimo viable es ${r.precio_minimo} ${m}`;
    agregarEvento(dir, { agente: 'finanzas', estado: 'trabajando', mensaje, ts: new Date().toISOString(), artefacto: { tipo: 'finanzas', ruta: 'finanzas.json' } });
    process.stdout.write(`OK: finanzas.json escrito. ${mensaje}.\n`);
    if (r.advertencias.length) process.stdout.write(`Advertencias:\n- ${r.advertencias.join('\n- ')}\n`);
    return r;
  } catch (e) {
    return fallar(e.message);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
