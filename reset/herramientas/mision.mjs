// Utilidades compartidas por las herramientas de reset/herramientas/.
// Solo módulos de Node. Dueño: samuel.

import fs from 'node:fs';
import path from 'node:path';

/** Sale con un mensaje en español y código 1 (o el indicado). */
export function fallar(mensaje, codigo = 1) {
  process.stderr.write(`ERROR: ${mensaje}\n`);
  process.exit(codigo);
}

/**
 * Resuelve y valida la carpeta de misión. Si RESET_MISIONES está definido,
 * la misión tiene que estar dentro de esa raíz (sin enlaces que escapen).
 */
export function resolverMision(arg, entorno = process.env) {
  if (!arg) throw new Error('falta la carpeta de misión');
  let dir;
  try {
    dir = fs.realpathSync(path.resolve(arg));
  } catch {
    throw new Error(`no existe la carpeta de misión: ${arg}`);
  }
  if (!fs.statSync(dir).isDirectory()) throw new Error(`no es una carpeta: ${arg}`);
  const raiz = entorno.RESET_MISIONES;
  if (raiz) {
    let raizReal;
    try {
      raizReal = fs.realpathSync(path.resolve(raiz));
    } catch {
      throw new Error(`RESET_MISIONES no existe: ${raiz}`);
    }
    const rel = path.relative(raizReal, dir);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('la misión no está dentro de RESET_MISIONES');
  }
  return dir;
}

/** Ruta de un archivo dentro de la misión; rechaza .., absolutas y escapes por enlaces. */
export function rutaEnMision(dir, relativa) {
  if (typeof relativa !== 'string' || !relativa || path.isAbsolute(relativa) || relativa.split(/[\\/]/).includes('..')) {
    throw new Error(`ruta no permitida: ${relativa}`);
  }
  const destino = path.resolve(dir, relativa);
  const rel = path.relative(dir, destino);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`ruta fuera de la misión: ${relativa}`);
  if (fs.existsSync(destino)) {
    const real = fs.realpathSync(destino);
    const relReal = path.relative(dir, real);
    if (relReal.startsWith('..') || path.isAbsolute(relReal)) throw new Error(`enlace que sale de la misión: ${relativa}`);
  }
  return destino;
}

export function leerJson(dir, nombre, { opcional = false } = {}) {
  const ruta = rutaEnMision(dir, nombre);
  if (!fs.existsSync(ruta)) {
    if (opcional) return undefined;
    throw new Error(`falta ${nombre} en la misión`);
  }
  try {
    return JSON.parse(fs.readFileSync(ruta, 'utf8'));
  } catch (e) {
    throw new Error(`${nombre} no es JSON válido: ${e.message}`);
  }
}

/** Escribe JSON de forma atómica (temporal + rename). */
export function escribirJson(dir, nombre, datos) {
  const ruta = rutaEnMision(dir, nombre);
  const tmp = `${ruta}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(datos, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, ruta);
  return ruta;
}

/** Agrega una línea a eventos.jsonl (una sola escritura con O_APPEND). */
export function agregarEvento(dir, evento) {
  const ruta = rutaEnMision(dir, 'eventos.jsonl');
  fs.appendFileSync(ruta, `${JSON.stringify(evento)}\n`, 'utf8');
}

/** Lee un archivo de texto (fuera de la misión, p.ej. plantillas). */
export function leerArchivo(ruta) {
  try {
    return fs.readFileSync(ruta, 'utf8');
  } catch (e) {
    throw new Error(`no se pudo leer ${ruta}: ${e.message}`);
  }
}

/** Escribe un archivo de texto (dentro de la misión). */
export function escribirArchivo(ruta, contenido) {
  fs.writeFileSync(ruta, contenido, 'utf8');
}

/**
 * True si la imagen es un relleno de demo (un SVG que dice "placeholder") o el
 * PNG/JPG generado a partir de uno (mismo nombre, extensión .svg al lado).
 * La landing y el video no muestran rellenos: usan los colores de la marca.
 */
export function esImagenDeRelleno(ruta) {
  const svg = ruta.replace(/\.(png|jpe?g|webp)$/i, '.svg');
  if (!svg.toLowerCase().endsWith('.svg') || !fs.existsSync(svg)) return false;
  try { return /placeholder/i.test(fs.readFileSync(svg, 'utf8')); } catch { return false; }
}
