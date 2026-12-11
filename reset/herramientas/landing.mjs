#!/usr/bin/env node
// Generador de landing page para Reset Enterprise.
//   node reset/herramientas/landing.mjs <mision>
// Lee brief.json y plantillas de reset/plantillas/landing/
// Escribe landing/index.html, landing/estilos.css, landing/img/
// Dueño: Cris. Contrato: wiki/arquitectura.md §5, §6.

import { fileURLToPath } from 'node:url';
import { resolverMision, rutaEnMision, leerJson, escribirArchivo, leerArchivo, agregarEvento, fallar } from './mision.mjs';
import { validarBrief } from '../contratos/esquemas.mjs';
import fs from 'node:fs';
import path from 'node:path';

function escaparHtml(texto) {
  if (typeof texto !== 'string') return '';
  return texto
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatearPrecio(precio, moneda) {
  if (moneda === 'BOB') return `Bs ${precio}`;
  try {
    return new Intl.NumberFormat('es', { style: 'currency', currency: moneda, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(precio);
  } catch {
    return `${precio} ${moneda}`;
  }
}

function validarColor(color) {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color);
}

function copiarImagenes(brief, dirMision, dirLandingImg) {
  const recursos = Array.isArray(brief.recursos) ? brief.recursos : [];
  const copiadas = [];
  for (const r of recursos) {
    if (typeof r !== 'string') continue;
    if (!r.startsWith('recursos/') || r.includes('..')) continue;
    // rutaEnMision also follows symlinks: a resource that links outside the
    // mission is skipped, not copied into the public landing.
    let origen;
    try { origen = rutaEnMision(dirMision, r); } catch { continue; }
    const nombre = path.basename(r);
    const destino = path.join(dirLandingImg, nombre);
    if (fs.existsSync(origen)) {
      fs.copyFileSync(origen, destino);
      copiadas.push(`img/${nombre}`);
    }
  }
  return copiadas;
}

/**
 * Motor de plantillas mínimo, en una sola pasada:
 * - {{#if ruta}} … {{else}} … {{/if}}, anidables; vale si el dato es verdadero
 *   y, si es una lista, no está vacía. `ruta` admite puntos (o.p).
 * - {{#each lista}} … {{this}} … {{/each}}, anidable; {{this}} se escapa.
 * - {{variable}}: se inserta tal cual (quien llama ya escapó los datos); sin
 *   dato queda escrita. Un valor que trae "{{…}}" no se vuelve a expandir.
 * Un bloque sin cerrar o mal cerrado es un error, no HTML roto.
 */
export function renderizarPlantilla(plantilla, datos) {
  const marcas = /\{\{(#if|#each)\s+([\w.]+)\s*\}\}|\{\{(else|\/if|\/each)\}\}|\{\{(this|[\w.]+)\}\}/g;
  const raiz = { tipo: 'raiz', partes: [] };
  const pila = [raiz];
  let ultimo = 0;
  for (const m of plantilla.matchAll(marcas)) {
    const actual = pila[pila.length - 1];
    if (m.index > ultimo) actual.partes.push(plantilla.slice(ultimo, m.index));
    ultimo = m.index + m[0].length;
    if (m[1]) {
      const nodo = { tipo: m[1].slice(1), ruta: m[2], partes: [], sino: null };
      actual.partes.push(nodo);
      pila.push(nodo);
    } else if (m[3] === 'else') {
      if (actual.tipo !== 'if' || actual.sino) throw new Error('plantilla: {{else}} fuera de un {{#if}}');
      actual.sino = [];
      actual.si = actual.partes;
      actual.partes = actual.sino;
    } else if (m[3]) {
      const tipo = m[3].slice(1);
      if (actual.tipo === 'raiz') throw new Error(`plantilla: {{/${tipo}}} sin abrir`);
      if (actual.tipo !== tipo) throw new Error(`plantilla: {{/${tipo}}} cierra un {{#${actual.tipo}}}`);
      if (actual.sino) actual.partes = actual.si;
      pila.pop();
    } else {
      actual.partes.push({ tipo: 'var', nombre: m[4], texto: m[0] });
    }
  }
  if (pila.length > 1) throw new Error(`plantilla: falta {{/${pila[pila.length - 1].tipo}}}`);
  raiz.partes.push(plantilla.slice(ultimo));

  const valor = (ruta, item) => (ruta === 'this' ? item : ruta.split('.').reduce((o, k) => o?.[k], datos));
  const vale = (v) => Boolean(v) && (!Array.isArray(v) || v.length > 0);
  const pintar = (partes, item) => partes.map((n) => {
    if (typeof n === 'string') return n;
    if (n.tipo === 'if') return pintar(vale(valor(n.ruta, item)) ? n.partes : (n.sino ?? []), item);
    if (n.tipo === 'each') {
      const lista = valor(n.ruta, item);
      return Array.isArray(lista) ? lista.map((x) => pintar(n.partes, x)).join('') : '';
    }
    if (n.nombre === 'this') return item === undefined ? n.texto : escaparHtml(String(item));
    const v = valor(n.nombre, item);
    return v === undefined ? n.texto : String(v ?? '');
  }).join('');
  return pintar(raiz.partes, undefined);
}

function main(argv = process.argv.slice(2)) {
  if (argv.length !== 1) return fallar('uso: node reset/herramientas/landing.mjs <mision>');
  const [misionArg] = argv;

  let dirMision;
  try {
    dirMision = resolverMision(misionArg);
  } catch (e) {
    return fallar(e.message, 2);
  }

  try {
    const brief = leerJson(dirMision, 'brief.json');
    const v = validarBrief(brief);
    if (!v.ok) return fallar(`brief.json inválido: ${v.errores.map(e => `${e.campo} ${e.mensaje}`).join('; ')}`);

    const dirPlantillas = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plantillas', 'landing');
    const plantillaHtml = leerArchivo(path.join(dirPlantillas, 'index.html'));
    const plantillaCss = leerArchivo(path.join(dirPlantillas, 'estilos.css'));

    const dirLanding = path.join(dirMision, 'landing');
    const dirLandingImg = path.join(dirLanding, 'img');
    fs.mkdirSync(dirLandingImg, { recursive: true });

    const imagenes = copiarImagenes(brief, dirMision, dirLandingImg);

    const colorPrincipal = validarColor(brief.identidad_visual?.color_principal) ? brief.identidad_visual.color_principal : '#1f2937';
    const colorSecundario = validarColor(brief.identidad_visual?.color_secundario) ? brief.identidad_visual.color_secundario : '#f59e0b';

    const ctaUrl = (brief.llamada_accion?.url && String(brief.llamada_accion.url).startsWith('https://')) ? escaparHtml(String(brief.llamada_accion.url)) : '';

    const imagenPrincipal = imagenes.length > 0 ? imagenes[0] : '';
    const datos = {
      negocio: escaparHtml(brief.negocio),
      producto: escaparHtml(brief.producto),
      mensaje_principal: escaparHtml(brief.mensaje_principal),
      precio: escaparHtml(formatearPrecio(brief.precio_aprobado, brief.moneda)),
      oferta: escaparHtml(brief.oferta),
      publico: escaparHtml(brief.publico),
      cta_texto: escaparHtml(brief.llamada_accion?.texto || ''),
      cta_url: ctaUrl,
      color_principal: colorPrincipal,
      color_secundario: colorSecundario,
      beneficios: Array.isArray(brief.beneficios) ? brief.beneficios.map(b => String(b)) : [],
      imagenes,
      imagen_principal: imagenPrincipal
    };

    const html = renderizarPlantilla(plantillaHtml, datos);
    const css = renderizarPlantilla(plantillaCss, {
      color_principal: colorPrincipal,
      color_secundario: colorSecundario
    });

    escribirArchivo(path.join(dirLanding, 'index.html'), html);
    escribirArchivo(path.join(dirLanding, 'estilos.css'), css);

    agregarEvento(dirMision, {
      agente: 'tecnologia',
      estado: 'listo',
      mensaje: `Landing generada en landing/index.html`,
      ts: new Date().toISOString(),
      artefacto: { tipo: 'landing', ruta: 'landing/index.html' }
    });

    process.stdout.write('OK: landing generada.\n');
    return { ok: true };
  } catch (e) {
    return fallar(e.message);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();