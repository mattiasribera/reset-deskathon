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
import { resolverMision, rutaEnMision, leerJson, agregarEvento, fallar } from './mision.mjs';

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
    return JSON.parse(fs.readFileSync(ruta, 'utf8'));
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
    return { texto: e.texto, segundos: e.segundos, imagen };
  });
  return {
    escenas,
    cierre: { ...guion.cierre, negocio: brief.negocio.trim(), cta: cta.trim() },
    color,
    secundario,
    total: escenas.reduce((s, e) => s + e.segundos, 0) + guion.cierre.segundos
  };
}

/** Construye los argumentos de FFmpeg. Los textos y la fuente van como archivos relativos a `cwd`. */
export function argumentosFfmpeg(plan, p, salida) {
  const { fps, ancho: W, alto: H } = p;
  // el fundido nunca dura más de un tercio de la escena
  const fundido = (dur) => fmt(Math.min(p.fundido_segundos, dur / 3));
  const caja = `box=1:boxcolor=${p.colores.caja}@${p.colores.caja_opacidad}:boxborderw=${p.margenes.caja_borde}`;
  // expansion=none: un texto con %{...} se dibuja tal cual, sin evaluarse
  const dt = (archivo, tam, y) => `drawtext=fontfile=fuente.ttf:textfile=${archivo}:expansion=none:fontsize=${tam}:fontcolor=${p.colores.texto}:${caja}:x=(w-text_w)/2:y=${y}`;
  const args = ['-nostdin', '-y', '-hide_banner', '-loglevel', 'error'];
  const filtros = [];
  const textos = {};
  // Un drawtext por línea, sin saltos en el archivo: FFmpeg 8 dibuja el \n de un
  // textfile como un glifo (▯). Las cajas de líneas seguidas se tocan sin encimarse.
  const lineas = (nombre, texto, max, tam, y) => envolver(texto, max).split('\n').map((l, j) => {
    textos[`${nombre}-${j}.txt`] = l;
    return dt(`${nombre}-${j}.txt`, tam, j ? `${y}+${j * (tam + 2 * p.margenes.caja_borde)}` : y);
  }).join(',');

  // Cuadros enteros por escena; el cierre absorbe el redondeo para que el total sea exacto.
  const cuadros = plan.escenas.map((e) => Math.max(1, Math.round(e.segundos * fps)));
  const totalCuadros = Math.round(plan.total * fps);
  const cuadrosCierre = Math.max(fps, totalCuadros - cuadros.reduce((a, b) => a + b, 0));

  plan.escenas.forEach((e, i) => {
    const frames = cuadros[i];
    const dur = frames / fps;
    let base;
    if (e.imagen) {
      args.push('-f', 'image2', '-i', e.imagen);
      base = `[${i}:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},`
        + `zoompan=z='min(1+${fmt(p.zoom_maximo - 1)}*on/${frames},${p.zoom_maximo})':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`;
    } else {
      args.push('-f', 'lavfi', '-i', `color=c=${colorFfmpeg(plan.color)}:s=${W}x${H}:r=${fps}:d=${fmt(dur + 1)}`);
      base = `[${i}:v]null`;
    }
    filtros.push(`${base},setsar=1,format=yuv420p,trim=end_frame=${frames},setpts=PTS-STARTPTS,`
      + `${lineas(`t${i}`, e.texto, p.caracteres_por_linea, p.tamanos.escena, `h*${p.margenes.texto_escena_y}`)},`
      + `fade=t=in:st=0:d=${fundido(dur)},fade=t=out:st=${fmt(Math.max(0, dur - Number(fundido(dur))))}:d=${fundido(dur)}[v${i}]`);
  });

  const k = plan.escenas.length;
  const c = plan.cierre;
  const durC = cuadrosCierre / fps;
  const fondo = p.colores.fondo_cierre === 'secundario' ? plan.secundario : plan.color;
  args.push('-f', 'lavfi', '-i', `color=c=${colorFfmpeg(fondo)}:s=${W}x${H}:r=${fps}:d=${fmt(durC + 1)}`);
  textos['precio.txt'] = c.precio_texto;
  // si el texto del cierre repite la llamada a la acción, se dibuja una sola vez
  const igual = (a, b) => String(a).toLowerCase().replace(/\s+/g, '') === String(b).toLowerCase().replace(/\s+/g, '');
  const conCierre = !igual(c.texto, c.cta);
  // el precio se achica si es largo, para que no se salga del ancho
  const tamPrecio = Math.min(p.tamanos.precio, Math.floor((W - 80) / (Math.max(1, c.precio_texto.length) * 0.6)));
  filtros.push(`[${k}:v]setsar=1,format=yuv420p,trim=end_frame=${cuadrosCierre},setpts=PTS-STARTPTS,`
    + `${lineas('negocio', c.negocio, p.caracteres_por_linea, p.tamanos.nombre, 'h*0.18')},`
    + (conCierre ? `${lineas('cierre', c.texto, p.caracteres_por_linea + 6, p.tamanos.cierre_texto, 'h*0.32')},` : '')
    + `${dt('precio.txt', tamPrecio, '(h-text_h)/2+40')},`
    + `${lineas('cta', c.cta, p.caracteres_por_linea, p.tamanos.llamada_accion, 'h*0.72')},`
    + `fade=t=in:st=0:d=${fundido(durC)}[v${k}]`);

  const total = (cuadros.reduce((a, b) => a + b, 0) + cuadrosCierre) / fps;
  args.push('-f', 'lavfi', '-t', fmt(total), '-i', 'anullsrc=r=44100:cl=stereo');
  const etiquetas = Array.from({ length: k + 1 }, (_, i) => `[v${i}]`).join('');
  filtros.push(`${etiquetas}concat=n=${k + 1}:v=1:a=0[v]`);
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
