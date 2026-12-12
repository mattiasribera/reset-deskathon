#!/usr/bin/env node
// Loads the organization roster (reset/agentes/organizacion.json) into a running
// web server's hive, without starting any agent: the process manager starts each
// one when it gets mail. Safe to run again (idempotent).
//
//   node tools/cargar-organizacion.mjs [--url ws://127.0.0.1:8890/cth/v1]
//        [--token-file ~/.reset-deska/web-token] [--cwd <repo root>] [--reemplazar]
//
// For every identity: registers it (hive.register), sets its hive role text,
// pins "Mis instrucciones: reset/agentes/<id>.md…" at the top of its memory.md
// (reset/agentes/README.md, "Cómo se cargan en el hive") and puts it in its
// department, jefes as directors. Missing departments are created.
// --reemplazar also archives agents that are not in the roster (never GOD or the
// assistant) and deletes departments the roster does not use.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');

/** Display names: the hive derives a department id from its name (lowercase, no accents). */
const NOMBRES_DEPTO = {
  'inteligencia-de-mercado': 'Inteligencia de Mercado',
  finanzas: 'Finanzas',
  'produccion-creativa': 'Producción Creativa',
  tecnologia: 'Tecnología'
};

function opciones(argv) {
  const o = {
    url: 'ws://127.0.0.1:8890/cth/v1',
    tokenFile: path.join(os.homedir(), '.reset-deska', 'web-token'),
    cwd: REPO,
    reemplazar: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') o.url = argv[++i];
    else if (a === '--token-file') o.tokenFile = argv[++i];
    else if (a === '--cwd') o.cwd = path.resolve(argv[++i]);
    else if (a === '--reemplazar') o.reemplazar = true;
    else if (a === '--help' || a === '-h') {
      console.log('uso: node tools/cargar-organizacion.mjs [--url ws://…/cth/v1] [--token-file ruta] [--cwd raíz del repo] [--reemplazar]');
      process.exit(0);
    } else throw new Error(`opción desconocida: ${a}`);
  }
  return o;
}

function conectar(url, token) {
  const u = new URL(url);
  u.searchParams.set('token', token);
  const ws = new WebSocket(u.toString(), { headers: { Origin: `http://${u.host}` } });
  let n = 0;
  const pendientes = new Map();
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.id && pendientes.has(m.id)) { pendientes.get(m.id)(m); pendientes.delete(m.id); }
  });
  const llamar = (method, params = {}) => new Promise((resolver, rechazar) => {
    const id = `org-${++n}`;
    const t = setTimeout(() => rechazar(new Error(`${method}: sin respuesta`)), 20000);
    pendientes.set(id, (m) => {
      clearTimeout(t);
      if (!m.ok) rechazar(new Error(`${method}: ${m.error?.message ?? JSON.stringify(m.error)}`));
      else resolver(m.data);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return new Promise((resolver, rechazar) => {
    ws.on('open', () => resolver({ llamar, cerrar: () => ws.close() }));
    ws.on('error', rechazar);
  });
}

async function main() {
  const o = opciones(process.argv.slice(2));
  const org = JSON.parse(fs.readFileSync(path.join(REPO, 'reset', 'agentes', 'organizacion.json'), 'utf8'));
  const token = fs.readFileSync(o.tokenFile, 'utf8').trim();
  const { llamar, cerrar } = await conectar(o.url, token);
  try {
    const ids = new Set(org.identidades.map((i) => i.id));
    const deptos = [...new Set(org.identidades.map((i) => i.dept_hive).filter(Boolean))];

    const existentes = new Set((await llamar('hive.departments')).map((d) => d.id));
    for (const d of deptos) {
      if (existentes.has(d)) continue;
      const nombre = NOMBRES_DEPTO[d];
      if (!nombre) throw new Error(`falta el nombre del departamento ${d} en NOMBRES_DEPTO`);
      const r = await llamar('hive.saveDepartment', { input: { name: nombre } });
      if (!r.ok || r.department.id !== d) throw new Error(`el departamento ${nombre} quedó como ${r.department?.id ?? r.error}`);
      console.log(`departamento creado: ${d}`);
    }

    for (const i of org.identidades) {
      await llamar('hive.register', {
        // acceso_web grants internet access; an absent value leaves whatever the registry has.
        agent: { id: i.id, name: i.nombre, cwd: o.cwd, provider: i.proveedor ?? 'opencode', role: i.rol_hive, isGod: i.rol === 'god', ...(i.acceso_web === true ? { webAccess: true } : {}) },
        memoryFirstLine: `Mis instrucciones: ${i.instrucciones}. Léelas antes de cada turno.`
      });
      const rol = await llamar('hive.patchAgentRole', { id: i.id, role: i.rol_hive });
      if (rol && rol.ok === false) throw new Error(`rol de ${i.id}: ${rol.error}`);
      if (i.dept_hive) {
        const r = await llamar('hive.setAgentDepartment', { agentId: i.id, departmentId: i.dept_hive, isDirector: i.director === true });
        if (!r.ok) throw new Error(`departamento de ${i.id}: ${r.error}`);
      }
      console.log(`identidad lista: ${i.id}${i.dept_hive ? ` (${i.dept_hive}${i.director ? ', director' : ''})` : ''}`);
    }

    if (o.reemplazar) {
      const reg = await llamar('hive.registry');
      for (const [id, a] of Object.entries(reg.agents)) {
        if (ids.has(id) || a.isGod || a.isAssistant || id === reg.godId || a.archived) continue;
        await llamar('hive.setArchived', { id, archived: true });
        console.log(`archivado: ${id}`);
      }
      for (const d of await llamar('hive.departments')) {
        if (deptos.includes(d.id)) continue;
        const r = await llamar('hive.deleteDepartment', { id: d.id });
        if (!r.ok) throw new Error(`no se pudo borrar ${d.id}: ${r.error}`);
        console.log(`departamento borrado: ${d.id}`);
      }
    }
  } finally {
    cerrar();
  }
}

main().catch((e) => {
  console.error(`cargar-organizacion: ${e.message}`);
  process.exit(1);
});
