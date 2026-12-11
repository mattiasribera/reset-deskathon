#!/usr/bin/env node
// Arma el anuncio vertical de la misión a partir de brief.json y guion.json.
//   node reset/herramientas/video.mjs <mision>
// Resultado: <mision>/anuncio.mp4 (720×1280, H.264, 30 fps, 10–15 s, audio silencioso),
// verificado con ffprobe, más una línea en eventos.jsonl.
// Variables opcionales: RESET_FFMPEG, RESET_FFPROBE, RESET_FUENTE.
// Solo módulos de Node. Dueño: alexis. Contrato: wiki/arquitectura.md §3–§6.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validarBrief, validarGuion, validarEvento } from '../contratos/esquemas.mjs';
import { resolverMision, rutaEnMision, leerJson, agregarEvento, fallar, esImagenDeRelleno } from './mision.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PLANTILLA = path.join(AQUI, '..', 'plantillas', 'video', 'predeterminada.json');
const RE_COLOR = /^#[0-9a-fA-F]{6}$/;
const RE_IMAGEN = /\.(jpe?g|png|webp)$/i;
const LIMITE_MS = 120000; // ffmpeg colgado no debe retener un slot
const FUENTES_SISTEMA = [
  'C:/Windows/Fonts/arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/TTF/DejaVuSans.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/Library/Fonts/Arial.ttf'
];

export function binarios(entorno = process.env) {
  // una ruta relativa se resuelve aquí: ffmpeg corre después con cwd en una carpeta temporal
  const ruta = (v, defecto) => (!v ? defecto : /[\\/]/.test(v) ? path.resolve(v) : v);
  return { ffmpeg: ruta(entorno.RESET_FFMPEG, 'ffmpeg'), ffprobe: ruta(entorno.RESET_FFPROBE, 'ffprobe') };
}

/** true si el binario responde a -version. */
export function hayBinario(bin) {
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8' });
  return !r.error && r.status === 0;
}

export function cargarPlantilla(ruta = PLANTILLA) {
  try {
    const p = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    // una fuente relativa se busca junto a la plantilla (la que viaja en el repo)
    if (typeof p.fuente === 'string' && !path.isAbsolute(p.fuente)) p.fuente = path.join(path.dirname(ruta), p.fuente);
    return p;
  } catch (e) {
    throw new Error(`no se pudo leer la plantilla de video (${ruta}): ${e.message}`);
  }
}

/** RESET_FUENTE → plantilla.fuente → fuente común del sistema. */
export function buscarFuente(plantilla, entorno = process.env) {
  const candidatas = [entorno.RESET_FUENTE, plantilla.fuente, ...FUENTES_SISTEMA].filter(Boolean);
  for (const f of candidatas) if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  throw new Error('no encontré una fuente TTF: define RESET_FUENTE con la ruta de un archivo .ttf');
}

/** Parte un texto en líneas de hasta `max` caracteres, sin cortar palabras. */
export function envolver(texto, max) {
  const lineas = [];
  let actual = '';
  for (const palabra of String(texto).trim().split(/\s+/)) {
    if (!actual) actual = palabra;
    else if (actual.length + 1 + palabra.length <= max) actual += ` ${palabra}`;
    else {
      lineas.push(actual);
      actual = palabra;
    }
  }
  if (actual) lineas.push(actual);
  return lineas.join('\n');
}

const colorFfmpeg = (hex) => `0x${hex.slice(1)}`;
const fmt = (n) => Number(n.toFixed(3)).toString();

/** Valida brief y guion; devuelve el plan de escenas con rutas absolutas de recursos. */
export function prepararEscenas(dir, brief, guion) {
  const vb = validarBrief(brief);
  if (!vb.ok) throw new Error(`brief.json no cumple el contrato: ${vb.errores.map((e) => `${e.campo}: ${e.mensaje}`).join('; ')}`);
  const v = validarGuion(guion, brief);
  if (!v.ok) throw new Error(`guion.json no cumple el contrato: ${v.errores.map((e) => `${e.campo}: ${e.mensaje}`).join('; ')}`);
  const color = brief?.identidad_visual?.color_principal;
  if (typeof color !== 'string' || !RE_COLOR.test(color)) throw new Error('brief.json: identidad_visual.color_principal debe ser #RRGGBB');
  const secundario = RE_COLOR.test(brief.identidad_visual.color_secundario ?? '') ? brief.identidad_visual.color_secundario : color;
  if (typeof brief.negocio !== 'string' || !brief.negocio.trim()) throw new Error('brief.json: falta negocio');
  const cta = brief?.llamada_accion?.texto;
  if (typeof cta !== 'string' || !cta.trim()) throw new Error('brief.json: falta llamada_accion.texto');

  const escenas = guion.escenas.map((e, i) => {
    let imagen = null;
    if (e.recurso) {
      imagen = rutaEnMision(dir, e.recurso);
      if (!RE_IMAGEN.test(e.recurso)) throw new Error(`escenas[${i}].recurso debe ser una imagen .jpg, .png o .webp: ${e.recurso}`);
      if (!fs.existsSync(imagen) || !fs.statSync(imagen).isFile()) throw new Error(`escenas[${i}].recurso no existe en la misión: ${e.recurso}`);
    }
    // un relleno de demo no se muestra: la escena usa el degradado de la marca
    return { texto: e.texto, segundos: e.segundos, imagen: imagen && esImagenDeRelleno(imagen) ? null : imagen };
  });
  return {
    escenas,
    cierre: { ...guion.cierre, negocio: brief.negocio.trim(), cta: cta.trim() },
    color,
    secundario,
    total: escenas.reduce((s, e) => s + e.segundos, 0) + guion.cierre.segundos
  };
}

/** Oscurece un color #RRGGBB (factor 0–1) para el segundo tono de un degradado. */
function oscurecer(hex, factor) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * (1 - factor)));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Tamaño de letra y caracteres por línea para que un texto quepa en 2 líneas como máximo. */
/**
 * La llamada a la acción sin el precio, que el cierre ya dibuja en grande:
 * "Pide por WhatsApp (149 Bs)" → "Pide por WhatsApp". Solo quita el número
 * exacto de precio_texto, con su moneda, paréntesis y la preposición que lo
 * introduce; otros números ("Pack de 2", "1490") quedan.
 */
export function quitarPrecio(cta, precioTexto) {
  const texto = String(cta ?? '');
  const num = (String(precioTexto ?? '').match(/\d+(?:[.,]\d+)?/) ?? [])[0];
  if (!num) return texto;
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const propia = String(precioTexto).replace(num, '').trim();
  const moneda = [propia && esc(propia), 'Bs\\.?', 'BOB'].filter(Boolean).join('|');
  const numero = num.split(/[.,]/).map(esc).join('[.,]');
  const re = new RegExp(`(?:\\s+(?:a|por|en|desde)(?=\\s))?\\s*\\(?\\s*(?:(?:${moneda})\\s*)?(?<![\\d.,])${numero}(?![\\d])(?:\\s*(?:${moneda}))?\\s*\\)?`, 'giu');
  return texto.replace(re, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,;!?¡¿])(?=\s|$)/g, '$1')
    .replace(/^[\s—–\-:,·]+|[\s—–\-:,·]+$/g, '')
    .trim();
}

export function ajustarTexto(texto, tam, max) {
  for (const f of [1, 0.85, 0.72, 0.64]) {
    const c = Math.floor(max / f);
    if (envolver(texto, c).split('\n').length <= 2) return { tam: Math.round(tam * f), max: c };
  }
  return { tam: Math.round(tam * 0.64), max: Math.floor(max / 0.64) };
}

/** Líneas listas para dibujar: corta palabras más largas que la línea y deja como máximo 2, con "…" si sobra texto. */
export function dosLineas(texto, max) {
  const partido = String(texto).trim().split(/\s+/)
    .flatMap((w) => (w.length <= max ? [w] : w.match(new RegExp(`.{1,${max - 1}}`, 'gu')).map((t, i, a) => (i < a.length - 1 ? `${t}-` : t))))
    .join(' ');
  const l = envolver(partido, max).split('\n');
  if (l.length <= 2) return l;
  return [l[0], `${l[1].slice(0, max - 1).trimEnd()}…`];
}

/** Negro o blanco, el que contraste más con el color de fondo #RRGGBB. */
export function colorSobre(hex, claro = 'white') {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 160 ? 'black' : claro;
}

/** Movimiento de cámara de la escena con foto número `n` (alterna acercar, alejar y paneo). */
export function camara(n, cuadros, zoom) {
  const a = fmt(zoom - 1);
  const centroY = `y='ih/2-(ih/zoom/2)'`;
  switch (n % 3) {
    case 0: return `z='min(1+${a}*on/${cuadros},${zoom})':x='iw/2-(iw/zoom/2)':${centroY}`;
    case 1: return `z='max(${zoom}-${a}*on/${cuadros},1)':x='iw/2-(iw/zoom/2)':${centroY}`;
    default: return `z='${zoom}':x='(iw-iw/zoom)*on/${cuadros}':${centroY}`;
  }
}

const TRANSICIONES = ['fade', 'slideleft', 'smoothup', 'slideright'];

/** Construye los argumentos de FFmpeg. Los textos y la fuente van como archivos relativos a `cwd`. */
export function argumentosFfmpeg(plan, p, salida) {
  const { fps, ancho: W, alto: H } = p;
  const mov = p.movimiento ?? {};
  const args = ['-nostdin', '-y', '-hide_banner', '-loglevel', 'error'];
  const filtros = [];
  const textos = {};
  // Recuadro del texto: el color de la marca ("principal") o uno fijo; la tinta, la que se lea encima.
  const colorCaja = p.colores.caja === 'principal' ? plan.color : p.colores.caja;
  const tintaCaja = p.colores.texto === 'auto' ? colorSobre(colorCaja.startsWith('#') ? colorCaja : '#000000') : p.colores.texto;
  const caja = `box=1:boxcolor=${colorCaja.startsWith('#') ? colorFfmpeg(colorCaja) : colorCaja}@${p.colores.caja_opacidad}:boxborderw=${p.margenes.caja_borde}`;
  // La fuente no trae emojis: saldrían como cuadraditos (▯).
  const limpiar = (t) => String(t ?? '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, '').replace(/\s+/g, ' ').trim();
  // El texto entra con fundido y un deslizamiento corto hacia arriba; `t` cuenta desde el
  // inicio de cada parte (setpts=PTS-STARTPTS). Las expresiones van entre comillas simples
  // porque llevan comas.
  const entrada = (demora) => `min(1,max(0,(t-${fmt(demora)})/${fmt(mov.entrada_segundos ?? 0.35)}))`;
  // expansion=none: un texto con %{...} se dibuja tal cual, sin evaluarse
  const dt = (archivo, tam, y, demora = 0) => `drawtext=fontfile=fuente.ttf:textfile=${archivo}:expansion=none:fontsize=${tam}:fontcolor=${tintaCaja}`
    + `:${caja}:alpha='${entrada(demora)}':x=(w-text_w)/2:y='${y}+${mov.deslizamiento ?? 24}*(1-${entrada(demora)})'`;
  // Un drawtext por línea, sin saltos en el archivo: FFmpeg 8 dibuja el \n de un
  // textfile como un glifo (▯). Las cajas de líneas seguidas se tocan sin encimarse.
  const lineas = (nombre, texto, max, tam, y, demora = 0) => (Array.isArray(texto) ? texto : envolver(texto, max).split('\n')).map((l, j) => {
    textos[`${nombre}-${j}.txt`] = limpiar(l);
    return dt(`${nombre}-${j}.txt`, tam, j ? `${y}+${j * (tam + 2 * p.margenes.caja_borde)}` : y, demora + j * 0.08);
  }).join(',');
  const degradado = (c0, c1, dur) => `gradients=s=${W}x${H}:c0=${colorFfmpeg(c0)}:c1=${colorFfmpeg(c1)}:x0=0:y0=0:x1=${W}:y1=${H}:nb_colors=2:speed=${mov.velocidad_degradado ?? 0.01}:r=${fps}:d=${fmt(dur + 1)}`;
  const segundoTono = plan.secundario.toLowerCase() === plan.color.toLowerCase() ? oscurecer(plan.color, 0.45) : plan.secundario;

  // Barra de marca: el nombre del negocio sobre su color principal, en todas las escenas.
  const barra = mov.barra_alto ?? 96;
  // la interfaz de TikTok y Reels tapa el 14 % superior: la barra empieza debajo
  const barraY = Math.round(H * (mov.barra_y ?? 0.14));
  plan = { ...plan, cierre: { ...plan.cierre, negocio: limpiar(plan.cierre.negocio), precio_texto: limpiar(plan.cierre.precio_texto) } };
  textos['marca.txt'] = plan.cierre.negocio.length > 34 ? `${plan.cierre.negocio.slice(0, 33).trimEnd()}…` : plan.cierre.negocio;
  // 0,7 × tamaño por carácter cubre DejaVuSans (más ancha que Arial) con 40 px de margen
  const tamMarca = Math.min(mov.marca_tamano ?? 36, Math.floor((W - 40) / (Math.max(1, [...textos['marca.txt']].length) * 0.7)));
  const capaMarca = `drawbox=x=0:y=${barraY}:w=iw:h=${barra}:color=${colorFfmpeg(plan.color)}@0.92:t=fill,`
    + `drawtext=fontfile=fuente.ttf:textfile=marca.txt:expansion=none:fontsize=${tamMarca}:fontcolor=${colorSobre(plan.color, p.colores.texto === 'auto' ? 'white' : p.colores.texto)}:x=(w-text_w)/2:y=${barraY}+(${barra}-text_h)/2`;

  // Cuadros enteros por escena; el cierre absorbe el redondeo para que el total sea exacto.
  const cuadros = plan.escenas.map((e) => Math.max(1, Math.round(e.segundos * fps)));
  const totalCuadros = Math.round(plan.total * fps);
  const cuadrosCierre = Math.max(fps, totalCuadros - cuadros.reduce((a, b) => a + b, 0));
  // Cada escena se alarga lo que dura la transición y xfade la superpone con la siguiente:
  // el total no cambia. La transición nunca pasa de un tercio de la parte más corta.
  const cruce = Math.max(1, Math.min(Math.round((mov.transicion_segundos ?? 0.4) * fps), Math.floor(Math.min(...cuadros, cuadrosCierre) / 3)));
  const fundidoInicial = fmt(Math.min(p.fundido_segundos, cuadros[0] / fps / 3));

  let fotos = 0;
  plan.escenas.forEach((e, i) => {
    const frames = cuadros[i] + cruce;
    const dur = frames / fps;
    let base;
    if (e.imagen) {
      args.push('-f', 'image2', '-i', e.imagen);
      base = `[${i}:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},`
        + `zoompan=${camara(fotos++, frames, p.zoom_maximo)}:d=${frames}:s=${W}x${H}:fps=${fps}`;
    } else {
      // escena sin foto: un degradado limpio de un color de la marca, alternando principal y secundario
      const tono = i % 2 === 0 ? plan.color : segundoTono;
      args.push('-f', 'lavfi', '-i', degradado(tono, oscurecer(tono, 0.3), dur));
      base = `[${i}:v]null`;
    }
    const { tam, max } = ajustarTexto(e.texto, p.tamanos.escena, p.caracteres_por_linea);
    filtros.push(`${base},setsar=1,format=yuv420p,trim=end_frame=${frames},setpts=PTS-STARTPTS,fps=${fps},settb=1/${fps},${capaMarca},`
      // con foto el texto va abajo para no taparla; sin foto es el protagonista, más arriba
      + `${lineas(`t${i}`, dosLineas(e.texto, max), max, tam, `h*${e.imagen ? p.margenes.texto_escena_y : (p.margenes.texto_escena_sin_foto_y ?? p.margenes.texto_escena_y)}`, 0.15)}`
      + `${i === 0 ? `,fade=t=in:st=0:d=${fundidoInicial}` : ''}[v${i}]`);
  });

  const k = plan.escenas.length;
  const c = plan.cierre;
  const durC = cuadrosCierre / fps;
  const fondo = p.colores.fondo_cierre === 'secundario' ? plan.secundario : plan.color;
  args.push('-f', 'lavfi', '-i', degradado(fondo, oscurecer(fondo, 0.45), durC));
  textos['precio.txt'] = c.precio_texto;
  // si el texto del cierre repite la llamada a la acción, se dibuja una sola vez
  const igual = (a, b) => String(a).toLowerCase().replace(/\s+/g, '') === String(b).toLowerCase().replace(/\s+/g, '');
  // tampoco si ya trae el precio: el precio se dibuja una sola vez, en grande
  const numPrecio = (String(c.precio_texto).match(/\d+(?:[.,]\d+)?/) ?? [])[0];
  const repitePrecio = numPrecio && new RegExp(`(^|[^\\d])${numPrecio.replace('.', '\\.')}([^\\d]|$)`).test(String(c.texto));
  // la llamada a la acción tampoco repite el precio (la misión trb_9mydaat0gz salió con "149 Bs" dos veces)
  const cta = quitarPrecio(c.cta, c.precio_texto);
  const conCierre = !igual(c.texto, cta) && !repitePrecio;
  // Dos líneas como máximo (se achica la letra si hace falta) y la última termina
  // arriba de la zona que tapan los subtítulos y botones de TikTok y Reels.
  const { tam: ctaTam, max: ctaMax } = ajustarTexto(cta, p.tamanos.llamada_accion, p.caracteres_por_linea);
  const ctaLineas = cta ? dosLineas(cta, ctaMax) : [];
  const altoLinea = ctaTam + 2 * p.margenes.caja_borde;
  const ctaY = Math.round(Math.min(H * (mov.cta_y ?? 0.68), H * (mov.cta_limite_y ?? 0.8) - ctaLineas.length * altoLinea));
  // el precio se achica si es largo, para que no se salga del ancho
  const tamPrecio = Math.min(p.tamanos.precio, Math.floor((W - 80) / (Math.max(1, c.precio_texto.length) * 0.6)));
  filtros.push(`[${k}:v]setsar=1,format=yuv420p,trim=end_frame=${cuadrosCierre},setpts=PTS-STARTPTS,fps=${fps},settb=1/${fps},`
    + `${lineas('negocio', c.negocio, p.caracteres_por_linea, p.tamanos.nombre, 'h*0.18', 0.1)},`
    + (conCierre ? `${lineas('cierre', c.texto, p.caracteres_por_linea + 6, p.tamanos.cierre_texto, 'h*0.32', 0.3)},` : '')
    + (cta ? `${lineas('cta', ctaLineas, ctaMax, ctaTam, String(ctaY), 0.8)},` : '')
    + `null[cierre]`);
  // La etiqueta de precio, como en la landing: el secundario de fondo, colgada de un
  // hilo con su clavito. Se dibuja en una capa transparente que gira alrededor del
  // centro: entra a -20° y se asienta en -7° con un balanceo que se apaga.
  const colorEtiqueta = p.colores.etiqueta === 'secundario' ? plan.secundario : (p.colores.etiqueta ?? plan.secundario);
  const altoEtiqueta = tamPrecio + 56;
  const hilo = 90;
  const hiloY = Math.round(H / 2 - altoEtiqueta / 2 - hilo);
  const giro = `if(lt(t,0.5),-0.349,-0.122-0.227*exp(-2.4*(t-0.5))*cos(7*(t-0.5)))`;
  filtros.push(`color=c=black@0:s=${W}x${H}:r=${fps}:d=${fmt(durC + 1)},format=rgba,`
    + `drawbox=x=${W / 2 - 1}:y=${hiloY}:w=3:h=${hilo}:color=${colorFfmpeg(colorSobre(fondo) === 'black' ? '#17130f' : '#fffdf8')}@0.75:t=fill:replace=1,`
    + `drawbox=x=${W / 2 - 8}:y=${hiloY - 8}:w=16:h=16:color=${colorFfmpeg(colorEtiqueta)}@1:t=fill:replace=1,`
    + `drawtext=fontfile=fuente.ttf:textfile=precio.txt:expansion=none:fontsize=${tamPrecio}:fontcolor=${colorSobre(colorEtiqueta)}`
    + `:box=1:boxcolor=${colorFfmpeg(colorEtiqueta)}@1:boxborderw=28|40|28|40:alpha='${entrada(0.4)}':x=(w-text_w)/2:y=(h-text_h)/2,`
    + `rotate=a='${giro}':c=none,fade=t=in:st=0.4:d=${fmt(mov.entrada_segundos ?? 0.35)}:alpha=1,trim=end_frame=${cuadrosCierre},setpts=PTS-STARTPTS[etiqueta]`);
  filtros.push(`[cierre][etiqueta]overlay=x=0:y=40:format=auto:shortest=1,format=yuv420p,`
    // el anuncio no corta en seco: los últimos 0,4 s (o un tercio del cierre) se funden a negro
    + `fade=t=out:st=${fmt(durC - Math.min(0.4, durC / 3))}:d=${fmt(Math.min(0.4, durC / 3))}[v${k}]`);

  const total = (cuadros.reduce((a, b) => a + b, 0) + cuadrosCierre) / fps;
  // Encadena las partes con xfade: cada una empieza donde termina la anterior sin su cruce.
  let previo = '[v0]';
  let acumulado = cuadros[0];
  for (let i = 1; i <= k; i++) {
    const salidaXf = i === k ? '[v]' : `[x${i}]`;
    filtros.push(`${previo}[v${i}]xfade=transition=${i === k ? 'fade' : TRANSICIONES[(i - 1) % TRANSICIONES.length]}:duration=${fmt(cruce / fps)}:offset=${fmt(acumulado / fps)}${salidaXf}`);
    previo = salidaXf;
    if (i < k) acumulado += cuadros[i];
  }
  args.push('-f', 'lavfi', '-t', fmt(total), '-i', 'anullsrc=r=44100:cl=stereo');
  args.push('-filter_complex', filtros.join(';'), '-map', '[v]', '-map', `${k + 1}:a`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', String(fps), '-preset', 'veryfast', '-crf', '23',
    '-c:a', 'aac', '-b:a', '64k', '-shortest', '-movflags', '+faststart', salida);
  return { args, textos, total };
}

/** Lee códec, tamaño y duración con ffprobe. */
export function sondear(ffprobe, archivo) {
  const r = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', archivo], { encoding: 'utf8', timeout: LIMITE_MS });
  if (r.error || r.status !== 0) throw new Error(`ffprobe falló: ${(r.stderr || r.error?.message || '').trim()}`);
  const j = JSON.parse(r.stdout);
  const s = j.streams?.find((x) => x.codec_type === 'video') ?? {};
  const a = j.streams?.find((x) => x.codec_type === 'audio');
  return { codec: s.codec_name, ancho: s.width, alto: s.height, audio: a?.codec_name ?? null, duracion: Number(j.format?.duration) };
}

export function comprobarSondeo(s) {
  const fallas = [];
  if (s.codec !== 'h264') fallas.push(`códec ${s.codec} (se esperaba h264)`);
  if (s.ancho !== 720 || s.alto !== 1280) fallas.push(`tamaño ${s.ancho}×${s.alto} (se esperaba 720×1280)`);
  // margen de 0,04 s: el empaquetado AAC puede alargar el contenedor menos de un cuadro
  if (!(s.duracion >= 9.96 && s.duracion <= 15.04)) fallas.push(`duración ${s.duracion} s (se esperaba de 10 a 15 s)`);
  return fallas;
}

/** Genera anuncio.mp4 en la misión. Lanza Error con mensaje en español si algo falla. */
export function generarVideo(mision, { entorno = process.env, ahora = new Date() } = {}) {
  const dir = resolverMision(mision, entorno);
  const brief = leerJson(dir, 'brief.json');
  const guion = leerJson(dir, 'guion.json');
  const plan = prepararEscenas(dir, brief, guion);
  const plantilla = cargarPlantilla();
  const fuente = buscarFuente(plantilla, entorno);
  const { ffmpeg, ffprobe } = binarios(entorno);
  if (!hayBinario(ffmpeg)) throw new Error(`no encuentro ffmpeg (${ffmpeg}); instálalo o define RESET_FFMPEG`);
  if (!hayBinario(ffprobe)) throw new Error(`no encuentro ffprobe (${ffprobe}); instálalo o define RESET_FFPROBE`);

  const final = rutaEnMision(dir, 'anuncio.mp4');
  const temporal = rutaEnMision(dir, 'anuncio.tmp.mp4');
  const trabajo = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-video-'));
  try {
    fs.copyFileSync(fuente, path.join(trabajo, 'fuente.ttf'));
    const { args, textos } = argumentosFfmpeg(plan, plantilla, temporal);
    for (const [nombre, contenido] of Object.entries(textos)) fs.writeFileSync(path.join(trabajo, nombre), contenido, 'utf8');
    const r = spawnSync(ffmpeg, args, { cwd: trabajo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: LIMITE_MS, killSignal: 'SIGKILL' });
    if (r.error?.code === 'ETIMEDOUT') throw new Error(`ffmpeg tardó más de ${LIMITE_MS / 1000} s y se detuvo`);
    if (r.error || r.status !== 0) throw new Error(`ffmpeg falló: ${(r.stderr || r.error?.message || '').trim().slice(-800)}`);
    const sondeo = sondear(ffprobe, temporal);
    const fallas = comprobarSondeo(sondeo);
    if (fallas.length) throw new Error(`el video no cumple el contrato: ${fallas.join('; ')}`);
    fs.renameSync(temporal, final);

    const segundos = Math.round(sondeo.duracion);
    const evento = {
      agente: 'creativo', identidad: 'productor-audiovisual', rol: 'especialista', estado: 'listo',
      mensaje: `Anuncio de ${segundos} s listo`, ts: ahora.toISOString(), artefacto: { tipo: 'video', ruta: 'anuncio.mp4' }
    };
    const v = validarEvento(evento);
    if (!v.ok) throw new Error(`evento inválido: ${v.errores.map((e) => `${e.campo}: ${e.mensaje}`).join('; ')}`);
    agregarEvento(dir, evento);
    return { ruta: final, sondeo, evento };
  } finally {
    fs.rmSync(trabajo, { recursive: true, force: true });
    if (fs.existsSync(temporal)) fs.rmSync(temporal, { force: true });
  }
}

export function main(argv = process.argv.slice(2)) {
  try {
    if (!argv[0]) throw new Error('uso: video.mjs <carpeta_mision>');
    const { sondeo } = generarVideo(argv[0]);
    process.stdout.write(`OK: anuncio.mp4 (${sondeo.codec}, ${sondeo.ancho}×${sondeo.alto}, ${sondeo.duracion.toFixed(2)} s)\n`);
  } catch (e) {
    fallar(e.message);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
