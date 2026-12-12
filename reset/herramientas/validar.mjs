#!/usr/bin/env node
// Valida un archivo de la misión contra el contrato (y contra los archivos de los que depende).
//   node reset/herramientas/validar.mjs <mision> <archivo>
// archivo: pedido.json | plan.json | investigacion.json | finanzas.json | brief.json
//          | guion.json | revision.json | resultado.json | eventos.jsonl
// Código 0 = cumple; 1 = no cumple (los errores salen en español). Dueño: samuel.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { VALIDADORES, validarPedido, validarEvento, revisarTextosBrief, revisarTextosGuion } from '../contratos/esquemas.mjs';
import { calcularFinanzas, opcionesFinanzasGuardadas } from './finanzas.mjs';
import { leerVersiones, tareasAnteriores } from './plan.mjs';
import { resolverMision, rutaEnMision, leerJson, fallar } from './mision.mjs';

const CAMPOS_FINANZAS = [
  'precio_minimo', 'precio_propuesto', 'contribucion_unitaria', 'margen_contribucion',
  'cpa_maximo', 'ventas_para_cubrir_presupuesto', 'viable', 'costo_variable_unitario', 'moneda'
];

/** Devuelve { ok, errores } para `archivo` dentro de la misión `dir`. */
export function validarArchivo(dir, archivo) {
  if (archivo === 'eventos.jsonl') {
    const ruta = rutaEnMision(dir, archivo);
    if (!fs.existsSync(ruta)) return { ok: false, errores: [{ campo: archivo, mensaje: 'no existe' }] };
    const errores = [];
    fs.readFileSync(ruta, 'utf8').split('\n').forEach((linea, i) => {
      if (!linea.trim()) return;
      try {
        const v = validarEvento(JSON.parse(linea));
        for (const e of v.errores) errores.push({ campo: `línea ${i + 1}: ${e.campo}`, mensaje: e.mensaje });
      } catch {
        errores.push({ campo: `línea ${i + 1}`, mensaje: 'no es JSON válido' });
      }
    });
    return { ok: errores.length === 0, errores };
  }

  const validador = VALIDADORES[archivo];
  if (!validador) {
    return { ok: false, errores: [{ campo: archivo, mensaje: `archivo desconocido; válidos: ${[...Object.keys(VALIDADORES), 'eventos.jsonl'].join(', ')}` }] };
  }
  const datos = leerJson(dir, archivo);

  if (archivo === 'brief.json') {
    // además del contrato, los textos tienen que verse bien en la landing y el video
    const r = validador(datos, leerJson(dir, 'finanzas.json', { opcional: true }) ?? null);
    r.errores.push(...revisarTextosBrief(datos).errores);
    r.ok = r.errores.length === 0;
    return r;
  }
  if (archivo === 'guion.json') {
    // además del contrato, cada texto tiene que entrar en el video (2 líneas, sin emojis ni precio)
    const brief = leerJson(dir, 'brief.json', { opcional: true });
    const r = validador(datos, brief);
    r.errores.push(...revisarTextosGuion(datos, brief).errores);
    r.ok = r.errores.length === 0;
    return r;
  }
  if (archivo === 'plan.json') {
    // v2: plan.json es la copia de la última versión de planes/; las dependencias pueden
    // apuntar a tareas de versiones anteriores.
    const vs = leerVersiones(dir);
    const r = validador(datos, tareasAnteriores(vs, datos.version ?? Infinity));
    if (vs.length && datos.version !== vs.at(-1).version) r.errores.push({ campo: 'version', mensaje: `plan.json tiene que ser la última versión registrada (v${vs.at(-1).version}); usa plan.mjs registrar` });
    if (!vs.length) r.errores.push({ campo: 'planes/', mensaje: 'no hay versiones registradas; usa plan.mjs registrar' });
    r.ok = r.errores.length === 0;
    return r;
  }

  const r = validador(datos);
  if (archivo === 'finanzas.json' && r.ok) {
    // finanzas.json tiene que coincidir con un recálculo: nadie lo edita a mano.
    const pedido = leerJson(dir, 'pedido.json');
    if (!validarPedido(pedido).ok) return { ok: false, errores: [{ campo: 'pedido.json', mensaje: 'no cumple el contrato' }] };
    const investigacion = leerJson(dir, 'investigacion.json', { opcional: true });
    // Mismo recálculo que usa finanzas.mjs para una propuesta guardada: respeta el origen del
    // precio (regla, agente, mercado o estrategia) para no rechazar un precio de mercado legítimo.
    const esperado = calcularFinanzas(pedido, investigacion, opcionesFinanzasGuardadas(datos));
    for (const k of CAMPOS_FINANZAS) {
      if (JSON.stringify(esperado[k]) !== JSON.stringify(datos[k])) {
        r.errores.push({ campo: k, mensaje: `no coincide con el recálculo (${JSON.stringify(esperado[k])}); vuelve a ejecutar finanzas.mjs` });
      }
    }
    r.ok = r.errores.length === 0;
  }
  return r;
}

export function main(argv = process.argv.slice(2)) {
  const [mision, archivo] = argv;
  if (!mision || !archivo || argv.length > 2) return fallar('uso: node reset/herramientas/validar.mjs <mision> <archivo>', 2);
  let r;
  try {
    r = validarArchivo(resolverMision(mision), archivo);
  } catch (e) {
    return fallar(e.message);
  }
  if (r.ok) {
    process.stdout.write(`OK: ${archivo} cumple el contrato.\n`);
    return r;
  }
  process.stderr.write(`NO CUMPLE: ${archivo}\n${r.errores.map((e) => `- ${e.campo || '(raíz)'}: ${e.mensaje}`).join('\n')}\n`);
  process.exitCode = 1;
  return r;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
