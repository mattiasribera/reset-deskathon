#!/usr/bin/env node
//   node reset/herramientas/informe.mjs <mision>
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { esUrlHttps } from '../contratos/esquemas.mjs';
import { fallar, leerJson, resolverMision, rutaEnMision } from './mision.mjs';

const ESTRATEGIAS = new Map([
  ['penetracion', 'Precio de entrada'],
  ['competitivo', 'Competitivo'],
  ['posicionamiento_premium', 'Posicionamiento premium'],
  ['pack_2', 'Paquete de dos'],
  ['lanzamiento', 'Lanzamiento']
]);

// Mantiene los datos en su línea o celda, sin HTML ni sintaxis de Obsidian.
function texto(valor) {
  if (typeof valor !== 'string') return '';
  return valor.trim().replace(/\s+/g, ' ')
    .replace(/[\\`*_\[\]<>#|~!&^$]|=(?==)|%(?=%)/g, '\\$&')
    .replace(/^([-+]) /, '\\$1 ')
    .replace(/^(\d{1,9})([.)]) /, '$1\\$2 ');
}

function enlace(url, etiqueta) {
  if (!esUrlHttps(url)) return '';
  const destino = new URL(url).href.replaceAll('|', '%7C');
  return `[${etiqueta}](<${destino}>)`;
}

function dinero(valor, moneda) {
  if (!Number.isFinite(valor)) return '';
  return `${moneda === 'BOB' ? 'Bs' : texto(moneda)} ${valor}`.trim();
}

function lista(lineas) {
  return lineas.filter(Boolean).map((linea) => `- ${linea}`).join('\n');
}

function tabla(columnas, filas) {
  const fila = (celdas) => `| ${celdas.map((celda) => celda || '—').join(' | ')} |`;
  return [fila(columnas), fila(columnas.map(() => '---')), ...filas.map(fila)].join('\n');
}

function cambiosDelPlan(dir) {
  const actual = leerJson(dir, 'plan.json', { opcional: true });
  const carpeta = rutaEnMision(dir, 'planes');
  const versiones = new Map();
  if (Number.isInteger(actual?.version)) versiones.set(actual.version, actual);
  if (fs.existsSync(carpeta)) {
    for (const archivo of fs.readdirSync(carpeta, { withFileTypes: true })) {
      const coincidencia = /^plan-v(\d+)\.json$/.exec(archivo.name);
      if (archivo.isFile() && coincidencia) {
        versiones.set(Number(coincidencia[1]), leerJson(dir, `planes/${archivo.name}`));
      }
    }
  }
  if (versiones.size < 2) return '';
  return lista([...versiones.entries()].sort(([a], [b]) => a - b).map(([version, plan]) => {
    const motivo = texto(plan?.motivo);
    return motivo && `**Versión ${version}.** ${motivo}`;
  }));
}

export function generarInforme(dir) {
  const pedido = leerJson(dir, 'pedido.json');
  const opcional = (nombre) => leerJson(dir, nombre, { opcional: true });
  const investigacion = opcional('investigacion.json');
  const finanzas = opcional('finanzas.json');
  const brief = opcional('brief.json');
  const revision = opcional('revision.json');
  const resultado = opcional('resultado.json');
  const cambios = cambiosDelPlan(dir);

  const moneda = finanzas?.moneda ?? pedido.negocio?.moneda;
  const monto = (valor) => dinero(valor, moneda);
  const producto = texto(pedido.negocio?.producto) || 'tu producto';
  const precio = monto(finanzas?.precio_propuesto);
  const recomendado = finanzas?.viable === true ? precio : '';
  const minimo = monto(finanzas?.precio_minimo);
  const contribucion = monto(finanzas?.contribucion_unitaria);
  const presupuesto = monto(finanzas?.presupuesto_marketing ?? pedido.finanzas?.presupuesto_marketing);
  const cpa = monto(finanzas?.cpa_maximo);
  const ventas = finanzas?.ventas_para_cubrir_presupuesto;
  const tieneVentas = Number.isInteger(ventas) && ventas >= 0;
  const cta = texto(brief?.llamada_accion?.texto);
  const urlCta = enlace(brief?.llamada_accion?.url, 'Enlace para tus clientes');
  const mensaje = texto(brief?.mensaje_principal);
  const resumen = texto(resultado?.resumen);
  const introduccion = resumen ? `El resultado para ${producto} es «${resumen}»` : `Reunimos los datos disponibles para ${producto}`;
  const bloques = ['# Tu plan de acción'];
  const seccion = (titulo, contenido) => bloques.push(`## ${titulo}\n\n${contenido}`);

  seccion('En una frase', `${introduccion} y ${recomendado ? `el precio recomendado es ${recomendado}` : 'el precio recomendado queda por definir'}.`);

  const lineasPrecio = lista([
    precio && `**${recomendado ? 'Precio recomendado' : 'Precio evaluado'}.** ${precio}.`,
    minimo && `**Precio mínimo para lograr tu meta de margen.** ${minimo}.`,
    contribucion && (recomendado ? `Antes de publicidad, te quedan ${contribucion} por venta.` : `**Resultado por venta antes de publicidad al precio evaluado.** ${contribucion}.`)
  ]);
  const detallesPrecio = [lineasPrecio || 'El precio queda por definir.'];
  if (finanzas?.estrategias?.length) {
    const filas = finanzas.estrategias.map((e) => {
      const nombre = ESTRATEGIAS.get(e.nombre) ?? texto(e.nombre);
      return [e.nombre === finanzas.estrategia_elegida ? `**${nombre} (elegida)**` : nombre,
        monto(e.precio), monto(e.contribucion_unitaria), monto(e.cpa_maximo), e.ventas_para_cubrir_presupuesto?.toString(),
        e.viable ? 'Sí' : 'No', texto(e.supuestos)];
    });
    detallesPrecio.push('### Estrategias de precio', tabla(
      ['Estrategia', 'Precio', 'Te queda por venta', 'Tope de publicidad por venta', 'Ventas para cubrir el presupuesto', 'Cumple tu meta', 'Qué supone'], filas
    ));
    const justificacion = texto(finanzas.justificacion_precio);
    if (justificacion) detallesPrecio.push(`**Por qué se eligió.** ${justificacion}`);
  }
  seccion('Tu precio', detallesPrecio.join('\n\n'));

  seccion('Tu inversión en publicidad', lista([
    presupuesto && `**Presupuesto indicado.** ${presupuesto}.`,
    cpa && (recomendado ? `**Tope de publicidad.** No pagues más de ${cpa} por cada venta que genere la publicidad.` : `**Tope de publicidad por venta al precio evaluado.** ${cpa}.`),
    tieneVentas && `**Ventas para recuperar el presupuesto.** ${ventas}${recomendado ? '' : ' al precio evaluado'}.`
  ]) || 'El cálculo de la inversión queda pendiente.');

  const competidores = investigacion?.competidores ?? [];
  const competencia = competidores.length ? tabla(['Nombre', 'Precio', 'Formato', 'Fuente'], competidores.map((c) => [
    texto(c.nombre), dinero(c.precio, c.moneda) || 'Sin precio informado', texto(c.producto), enlace(c.fuente, 'Ver fuente')
  ])) : 'La investigación disponible no incluye competidores.';
  const limitesMercado = lista((investigacion?.limitaciones ?? []).map(texto));
  seccion('Tu competencia', [competencia, limitesMercado].filter(Boolean).join('\n\n'));

  if (cambios) seccion('Qué cambió durante el trabajo', cambios);

  const beneficios = lista((brief?.beneficios ?? []).map(texto));
  seccion('Tu mensaje', [
    mensaje && `**Mensaje principal.** ${mensaje}`,
    beneficios && `**Beneficios**\n\n${beneficios}`,
    cta && `**Llamada a la acción.** «${cta}»${urlCta ? ` ${urlCta}` : ''}`
  ].filter(Boolean).join('\n\n') || 'El mensaje de la campaña queda pendiente.');

  const pasos = [];
  const requiereRevision = revision?.aprobado === false || resultado?.estado === 'error';
  if (cta && recomendado && !requiereRevision && resultado?.tipo !== 'informe') {
    const publicacion = resultado?.estado === 'listo' && resultado.tipo === 'enlace'
      ? 'Publica el anuncio'
      : 'Cuando el anuncio esté listo, publícalo';
    pasos.push(`${publicacion} con la llamada a la acción «${cta}».`);
  } else if (cta && requiereRevision) {
    pasos.push('Revisa las observaciones de la campaña antes de publicar el anuncio.');
  }
  if (recomendado && tieneVentas) pasos.push(`Anota las ventas que genere la publicidad y compáralas con las ${ventas} que cubren el presupuesto.`);
  if (competidores.some((c) => esUrlHttps(c.fuente))) pasos.push('Revisa los precios en las fuentes de la tabla de competencia.');
  seccion('Próximos 7 días', lista(pasos) || 'Completa los datos pendientes para preparar los próximos pasos.');

  const advertencias = [...(resultado?.advertencias ?? []), ...(finanzas?.advertencias ?? [])].map(texto);
  seccion('Limitaciones', lista([...new Set(advertencias)]) || 'Sin advertencias registradas.');

  const destino = rutaEnMision(dir, 'informe.md');
  const temporal = `${destino}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporal, `${bloques.join('\n\n')}\n`, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temporal, destino);
  } finally {
    fs.rmSync(temporal, { force: true });
  }
  return destino;
}

export function main(argv = process.argv.slice(2)) {
  if (argv.length !== 1) return fallar('uso: node reset/herramientas/informe.mjs <mision>', 2);
  try {
    const destino = generarInforme(resolverMision(argv[0]));
    process.stdout.write(`OK: ${path.basename(destino)} generado.\n`);
  } catch (e) {
    return fallar(e.message);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
