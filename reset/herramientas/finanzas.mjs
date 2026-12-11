#!/usr/bin/env node
// Motor financiero determinista de Reset Enterprise.
//   node reset/herramientas/finanzas.mjs <mision> [--precio <n> | --mercado]
// Lee pedido.json (e investigacion.json si existe) y escribe finanzas.json.
// El modelo interpreta estos números; nunca los calcula. Todo se calcula en
// centavos enteros. Dueño: samuel. Contrato: wiki/arquitectura.md §5.

import { fileURLToPath } from 'node:url';
import { validarPedido, validarInvestigacion } from '../contratos/esquemas.mjs';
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
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
}

function tamanoProducto(producto) {
  // La primera medida suele describir el formato ofrecido.
  const medida = producto?.match(/(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d+)?)\s*(ml|cl|l|mg|g|kg|oz|lb|mm|cm|m)(?![\p{L}\p{N}])/iu);
  if (!medida) return null;
  const [, cantidad, unidad] = medida;
  return `${Number(cantidad.replace(',', '.'))} ${unidad.toLowerCase()}`;
}

function competidorMasBarato(competidores, producto) {
  if (!competidores.length) return null;
  const tamano = tamanoProducto(producto);
  const mismoTamano = tamano === null ? [] : competidores.filter((c) => tamanoProducto(c.producto) === tamano);
  const comparables = mismoTamano.length ? mismoTamano : competidores;
  return comparables.reduce((menor, c) => c.precio < menor.precio ? c : menor);
}

/**
 * Cálculo puro (sin archivos). `pedido` ya validado; `investigacion` opcional.
 * `opciones.precio`: precio candidato propuesto por el agente (unidades de moneda).
 * `opciones.mercado`: propone un precio bajo el piso de la competencia.
 * El verificador combina las dos opciones para recalcular con el precio de mercado guardado.
 */
export function calcularFinanzas(pedido, investigacion, opciones = {}) {
  const f = pedido.finanzas;
  const moneda = pedido.negocio.moneda;
  const comisionDeclarada = f.tasa_comision !== undefined;
  const comision = comisionDeclarada ? f.tasa_comision : 0;
  const margenObjetivo = f.margen_objetivo;
  const costoVariableCent = aCentavos(f.costo_unitario) + aCentavos(f.otros_costos_unitarios);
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
    referencia = { n: precios.length, minimo: aMonto(Math.min(...precios)), mediana: aMonto(mediana(precios)), maximo: aMonto(Math.max(...precios)) };
  } else {
    supuestos.push(`Sin precios de competencia en ${moneda}: el precio se basa solo en costos y margen.`);
  }

  const minimoCent = precioMinimoCentavos(costoVariableCent, margenObjetivo, comision);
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
      calculado_por: CALCULADO_POR
    };
  }

  let precioCent;
  let origen = 'regla';
  if (opciones.precio !== undefined) {
    if (!(typeof opciones.precio === 'number' && Number.isFinite(opciones.precio) && opciones.precio > 0)) {
      throw new Error('--precio debe ser un número mayor que 0');
    }
    precioCent = aCentavos(opciones.precio);
    origen = 'agente';
  }
  if (opciones.mercado) {
    const piso = competidorMasBarato(competidores, pedido.negocio.producto);
    if (piso === null) {
      advertencias.push(`Se usó el precio por regla porque no hay precios de competencia en ${moneda}.`);
    } else {
      const pisoCent = aCentavos(piso.precio);
      // Restar un centavo hace que el límite superior sea estricto incluso si el piso es entero.
      const enteroInferior = Math.floor((pisoCent - 1) / 100);
      const precioMercadoCent = (enteroInferior - (enteroInferior + 1) % 10) * 100;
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
    if (precioCent > aCentavos(referencia.maximo)) {
      advertencias.push(`El precio propuesto supera al competidor más caro observado (${referencia.maximo} ${moneda}): la oferta tiene que justificar la diferencia.`);
    } else if (precioCent < aCentavos(referencia.minimo)) {
      advertencias.push(`El precio propuesto está por debajo de todos los competidores observados (${referencia.minimo} ${moneda}). No hace falta bajarlo más solo por la competencia.`);
    }
  }

  const escenarios = [
    { nombre: 'precio -10%', ...evaluar(Math.round(precioCent * 0.9), costoVariableCent, comision, margenObjetivo) },
    { nombre: 'costo +10%', ...evaluar(precioCent, Math.round(costoVariableCent * 1.1), comision, margenObjetivo) }
  ];
  if (referencia) {
    escenarios.push({ nombre: 'precio = mediana de la competencia', ...evaluar(aCentavos(referencia.mediana), costoVariableCent, comision, margenObjetivo) });
  }

  return {
    ...base,
    precio_propuesto: aMonto(precioCent),
    origen_precio: origen,
    contribucion_unitaria: principal.contribucion_unitaria,
    margen_contribucion: principal.margen_contribucion,
    cpa_maximo: contribucionCent > 0 ? principal.contribucion_unitaria : 0,
    ventas_para_cubrir_presupuesto: contribucionCent > 0 ? Math.ceil(presupuestoCent / contribucionCent) : null,
    viable,
    escenarios,
    supuestos,
    advertencias,
    calculado_por: CALCULADO_POR
  };
}

function leerArgs(argv) {
  const args = { mision: undefined, precio: undefined, mercado: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--precio') {
      const v = Number(String(argv[++i] ?? '').replace(',', '.'));
      if (!Number.isFinite(v)) throw new Error('--precio necesita un número');
      args.precio = v;
    } else if (argv[i] === '--mercado') args.mercado = true;
    else if (!args.mision) args.mision = argv[i];
    else throw new Error(`argumento desconocido: ${argv[i]}`);
  }
  if (args.mercado && args.precio !== undefined) throw new Error('elige --mercado o --precio');
  return args;
}

export function main(argv = process.argv.slice(2)) {
  let args;
  let dir;
  try {
    args = leerArgs(argv);
    if (!args.mision) throw new Error('uso: node reset/herramientas/finanzas.mjs <mision> [--precio <n> | --mercado]');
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
    const r = calcularFinanzas(pedido, investigacion, { precio: args.precio, mercado: args.mercado });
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
