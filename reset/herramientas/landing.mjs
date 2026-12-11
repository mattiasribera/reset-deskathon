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

function renderizarPlantilla(plantilla, datos) {
  let html = plantilla;
  
  // {{#each}} blocks first
  html = html.replace(/\{\{#each\s+(\w+)\}\}([\s\S]*?)\{\{\/each\}\}/g, (_, k, contenido) => {
    const arr = datos[k];
    if (!Array.isArray(arr)) return '';
    return arr.map(item => contenido.replace(/\{\{this\}\}/g, escaparHtml(String(item)))).join('');
  });
  
  // {{#if}} blocks
  html = html.replace(/\{\{#if\s+([\w.]+)\}\}([\s\S]*?)\{\{else\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, k, ifTrue, ifFalse) => {
    const v = k.split('.').reduce((o, p) => o?.[p], datos);
    return (v && (Array.isArray(v) ? v.length > 0 : true)) ? ifTrue : ifFalse;
  });
  html = html.replace(/\{\{#if\s+([\w.]+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, k, contenido) => {
    const v = k.split('.').reduce((o, p) => o?.[p], datos);
    return (v && (Array.isArray(v) ? v.length > 0 : true)) ? contenido : '';
  });
  
  // {{variable}} replacements
  for (const [clave, valor] of Object.entries(datos)) {
    const regex = new RegExp(`\\{\\{${clave}\\}\\}`, 'g');
    html = html.replace(regex, String(valor ?? ''));
  }
  
  return html;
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