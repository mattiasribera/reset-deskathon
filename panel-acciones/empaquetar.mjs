import { copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Script } from 'node:vm';

const archivo = (ruta) => new URL(ruta, import.meta.url);

export async function empaquetar(destino = fileURLToPath(archivo('../dist/reset-enterprise-acciones/'))) {
  const [fuente, acciones] = await Promise.all([
    readFile(archivo('../reset/herramientas/finanzas.mjs'), 'utf8'),
    readFile(archivo('./acciones.js'), 'utf8')
  ]);

  // La sección pura vive entre los imports de Node y la CLI. Si cambia su
  // estructura, falla el empaquetado en vez de publicar un cálculo distinto.
  const inicio = fuente.indexOf('export const CALCULADO_POR');
  const fin = fuente.indexOf('function leerArgs(argv)');
  if (inicio < 0 || fin <= inicio) throw new Error('No se encontró la sección pura de finanzas.mjs.');
  const motor = fuente.slice(inicio, fin).replace(/^export /gm, '').trimEnd();
  if (/^\s*(?:import|export)\b/m.test(motor) || /\b(?:process|require)\b/.test(motor)) {
    throw new Error('La sección de finanzas contiene código que requiere Node.');
  }

  const versionPanel = [
    '// Generado por panel-acciones/empaquetar.mjs.',
    '(() => {',
    "  'use strict';",
    motor,
    acciones.trimEnd(),
    'iniciarPanel({ aCentavos, aMonto, precioMinimoCentavos, calcularFinanzas, evaluar });',
    '})();',
    ''
  ].join('\n');
  // Compila como script clásico para detectar dependencias de módulos o errores de sintaxis.
  new Script(versionPanel, { filename: 'acciones.js' });

  await mkdir(destino, { recursive: true });
  const carpeta = await realpath(destino);
  if (carpeta === await realpath(archivo('./'))) throw new Error('Elige una carpeta distinta de panel-acciones.');
  await Promise.all([
    ...['panel.json', 'index.html'].map((nombre) => copyFile(archivo(nombre), resolve(carpeta, nombre))),
    writeFile(resolve(carpeta, 'acciones.js'), versionPanel, 'utf8')
  ]);
  return carpeta;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  console.log(await empaquetar(process.argv[2]));
}
