#!/usr/bin/env node
// Registra un evento de progreso en la misión (una línea en eventos.jsonl).
//   node reset/herramientas/evento.mjs <mision> <agente> <estado> "<mensaje>" [--artefacto <tipo>:<ruta>]
// El servidor numera las líneas (seq) y las publica en /api/trabajos/{id}/eventos.
// Dueño: samuel. Contrato: wiki/arquitectura.md §4.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AGENTES_EVENTO, ESTADOS_AGENTE, MAX_MENSAJE_EVENTO, validarEvento } from '../contratos/esquemas.mjs';
import { resolverMision, rutaEnMision, agregarEvento, fallar } from './mision.mjs';

export function construirEvento(agente, estado, mensaje, artefacto, ahora = new Date()) {
  let texto = String(mensaje ?? '').replace(/\s+/g, ' ').trim();
  if (texto.length > MAX_MENSAJE_EVENTO) texto = `${texto.slice(0, MAX_MENSAJE_EVENTO - 1)}…`;
  const evento = { agente, estado, mensaje: texto, ts: ahora.toISOString(), artefacto: artefacto ?? null };
  const v = validarEvento(evento);
  if (!v.ok) throw new Error(v.errores.map((e) => `${e.campo}: ${e.mensaje}`).join('; '));
  return evento;
}

export function main(argv = process.argv.slice(2)) {
  try {
    const pos = [];
    let artefacto = null;
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === '--artefacto') {
        const v = String(argv[++i] ?? '');
        const k = v.indexOf(':');
        if (k <= 0) throw new Error('--artefacto debe ser <tipo>:<ruta>, por ejemplo video:anuncio.mp4');
        artefacto = { tipo: v.slice(0, k), ruta: v.slice(k + 1) };
      } else pos.push(argv[i]);
    }
    const [mision, agente, estado, ...resto] = pos;
    if (!mision || !agente || !estado || resto.length === 0) {
      throw new Error(`uso: evento.mjs <mision> <agente> <estado> "<mensaje>"\n  agentes: ${AGENTES_EVENTO.join(', ')}\n  estados: ${ESTADOS_AGENTE.join(', ')}`);
    }
    const dir = resolverMision(mision);
    if (artefacto) {
      const ruta = rutaEnMision(dir, artefacto.ruta);
      if (!fs.existsSync(ruta)) throw new Error(`el artefacto no existe en la misión: ${artefacto.ruta}`);
    }
    const evento = construirEvento(agente, estado, resto.join(' '), artefacto);
    agregarEvento(dir, evento);
    process.stdout.write(`OK: evento ${agente}/${estado} registrado.\n`);
    return evento;
  } catch (e) {
    return fallar(e.message);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
