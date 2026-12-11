#!/usr/bin/env node
// Plan versionado de GOD (constitución §14–15; contrato §9).
//   node reset/herramientas/plan.mjs <mision> registrar <propuesta.json>
//   node reset/herramientas/plan.mjs <mision> actual
//   node reset/herramientas/plan.mjs <mision> historial
// Nunca sobrescribe una versión: escribe planes/plan-v<N>.json y copia la última a
// plan.json. Tope: MAX_VERSIONES_PLAN versiones por misión. Dueño: samuel.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarPlan, MAX_VERSIONES_PLAN } from '../contratos/esquemas.mjs';
import { resolverMision, rutaEnMision, leerJson, escribirJson, agregarEvento, fallar } from './mision.mjs';

const RE_VERSION = /^plan-v(\d+)\.json$/;

/** Versiones registradas, en orden: [{ version, datos }]. */
export function leerVersiones(dir) {
  const carpeta = path.join(dir, 'planes');
  if (!fs.existsSync(carpeta)) return [];
  return fs.readdirSync(carpeta)
    .map((f) => ({ f, m: RE_VERSION.exec(f) }))
    .filter((x) => x.m)
    .map((x) => ({ version: Number(x.m[1]), datos: JSON.parse(fs.readFileSync(path.join(carpeta, x.f), 'utf8')) }))
    .sort((a, b) => a.version - b.version);
}

export function tareasAnteriores(versiones, hasta = Infinity) {
  return versiones.filter((v) => v.version < hasta).flatMap((v) => (Array.isArray(v.datos.tareas) ? v.datos.tareas : []));
}

/** Registra una propuesta como versión nueva. Devuelve { version, ruta }. */
export function registrar(dir, propuesta, ahora = new Date()) {
  const versiones = leerVersiones(dir);
  const version = (versiones.at(-1)?.version ?? 0) + 1;
  if (version > MAX_VERSIONES_PLAN) {
    throw new Error(`se alcanzó el tope de ${MAX_VERSIONES_PLAN} versiones de plan: cierra la misión como "parcial"`);
  }
  const { version: _v, creado: _c, ...limpia } = propuesta ?? {};
  const v = validarPlan(limpia, tareasAnteriores(versiones));
  if (!v.ok) throw new Error(`el plan no cumple el contrato:\n${v.errores.map((e) => `- ${e.campo || '(raíz)'}: ${e.mensaje}`).join('\n')}`);
  const datos = { version, creado: ahora.toISOString(), ...limpia };
  fs.mkdirSync(path.join(dir, 'planes'), { recursive: true });
  const rel = `planes/plan-v${version}.json`;
  const destino = rutaEnMision(dir, rel);
  // 'wx': falla si otra ejecución ya escribió esta versión (nunca se sobrescribe)
  fs.writeFileSync(destino, `${JSON.stringify(datos, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  escribirJson(dir, 'plan.json', datos);
  const mensaje = `Plan v${version}: ${datos.motivo}`.slice(0, 200);
  agregarEvento(dir, {
    agente: 'ceo', identidad: 'god', rol: 'god', estado: 'trabajando',
    mensaje, ts: ahora.toISOString(), artefacto: { tipo: 'plan', ruta: rel }
  });
  return { version, ruta: rel };
}

function resumen(datos) {
  const lineas = [`Plan v${datos.version} (${datos.creado}) — ${datos.motivo}`];
  for (const a of datos.acciones ?? []) lineas.push(`  acción ${a.accion}${a.destino ? ` → ${a.destino}` : ''}${a.tarea ? ` (${a.tarea})` : ''}`);
  for (const t of datos.tareas ?? []) lineas.push(`  tarea ${t.id} [${t.agente}] ${t.objetivo} → ${t.entregable}${t.dependencias?.length ? ` (después de ${t.dependencias.join(', ')})` : ''}`);
  return lineas.join('\n');
}

export function main(argv = process.argv.slice(2)) {
  const [mision, comando, archivo] = argv;
  const uso = 'uso: plan.mjs <mision> registrar <propuesta.json> | actual | historial';
  if (!mision || !comando) return fallar(uso, 2);
  let dir;
  try {
    dir = resolverMision(mision);
  } catch (e) {
    return fallar(e.message, 2);
  }
  try {
    if (comando === 'registrar') {
      if (!archivo) return fallar(uso, 2);
      // la propuesta tiene que estar dentro de la misión (sin .. ni rutas absolutas)
      const rel = path.isAbsolute(archivo) ? path.relative(dir, archivo) : archivo;
      const propuesta = leerJson(dir, rel);
      const r = registrar(dir, propuesta);
      process.stdout.write(`OK: plan v${r.version} registrado en ${r.ruta}.\n`);
      return r;
    }
    if (comando === 'actual') {
      const vs = leerVersiones(dir);
      if (!vs.length) return fallar('todavía no hay plan registrado');
      process.stdout.write(`${resumen(vs.at(-1).datos)}\n`);
      return vs.at(-1);
    }
    if (comando === 'historial') {
      const vs = leerVersiones(dir);
      process.stdout.write(vs.length ? `${vs.map((v) => resumen(v.datos)).join('\n\n')}\n` : 'Sin planes.\n');
      return vs;
    }
    return fallar(uso, 2);
  } catch (e) {
    return fallar(e.message);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
