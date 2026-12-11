#!/usr/bin/env node
// Knowledge Manager determinista: un vault Obsidian por empresa (constitución §30–41;
// contrato §11; especificación planificacion_completa/11_memoria_corporativa/).
//
//   node reset/herramientas/conocimiento.mjs init      <empresa_id> --desde <mision>
//   node reset/herramientas/conocimiento.mjs crear     <empresa_id> --agente <id> --tipo <tipo> --titulo "…" (--texto "…" | --archivo <ruta en la misión>) --mision <mision> [--fuentes u1,u2] [--estado E] [--relacionadas r1,r2] [--artefactos a1,a2] [--reemplaza ruta]
//   node reset/herramientas/conocimiento.mjs buscar    <empresa_id> "<consulta>" [--depto d] [--max 8]
//   node reset/herramientas/conocimiento.mjs leer      <empresa_id> <ruta>
//   node reset/herramientas/conocimiento.mjs contexto  <empresa_id> --agente <id> --mision <mision>
//   node reset/herramientas/conocimiento.mjs indice    <empresa_id>
//   node reset/herramientas/conocimiento.mjs exportar  <empresa_id> <mision> [--salida conocimiento.zip]
//
// Raíz: RESET_EMPRESAS (o $HARNESS_HOME/empresas). Nunca sobrescribe una nota, rechaza
// rutas fuera del vault de esa empresa y contenido con secretos. Dueño: samuel.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { IDENTIDADES, RE_EMPRESA, esUrlHttps } from '../contratos/esquemas.mjs';
import { resolverMision, rutaEnMision, leerJson, agregarEvento, fallar } from './mision.mjs';
import { crearZip } from './zip.mjs';

export const ESTADOS_NOTA = ['REPORTADO', 'VERIFICADO', 'ESTIMADO', 'HIPOTESIS', 'PROPUESTO', 'APROBADO', 'OBSOLETO', 'DESCARTADO'];
export const TIPOS = ['investigacion', 'procedimiento', 'informe', 'decision', 'leccion', 'fuente', 'mision'];
const MAX_NOTA = 200 * 1024;
const RE_SECRETO = /(sk-[A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|LOCAL_LLM_API_KEY\s*=|WEB_TOKEN\s*=|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})/;
const RE_ID_MISION = /^[A-Za-z0-9_-]{1,40}$/;
/** Archivos de la misión que viajan como entregables del vault. */
const ENTREGABLES = ['anuncio.mp4', 'investigacion.json', 'finanzas.json', 'brief.json', 'guion.json', 'revision.json', 'resultado.json', 'plan.json', 'informe.md'];

// ── rutas ─────────────────────────────────────────────────────────────────────

export function raizEmpresas(entorno = process.env) {
  const r = entorno.RESET_EMPRESAS || (entorno.HARNESS_HOME ? path.join(entorno.HARNESS_HOME, 'empresas') : '');
  if (!r) throw new Error('define RESET_EMPRESAS (o HARNESS_HOME)');
  fs.mkdirSync(r, { recursive: true });
  return fs.realpathSync(r);
}

export function vaultDe(empresa, entorno = process.env, { crear = false } = {}) {
  if (typeof empresa !== 'string' || !RE_EMPRESA.test(empresa)) throw new Error('empresa_id inválido (emp_ + 10 caracteres [a-z0-9])');
  const dir = path.join(raizEmpresas(entorno), empresa, 'vault');
  if (crear) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(dir)) throw new Error(`la empresa ${empresa} no tiene vault: ejecuta init`);
  return fs.realpathSync(dir);
}

export function rutaEnVault(vault, rel) {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) throw new Error(`ruta no permitida: ${rel}`);
  const destino = path.resolve(vault, rel);
  const r = path.relative(vault, destino);
  if (!r || r.startsWith('..') || path.isAbsolute(r)) throw new Error(`ruta fuera del vault: ${rel}`);
  if (fs.existsSync(destino)) {
    const real = path.relative(vault, fs.realpathSync(destino));
    if (real.startsWith('..') || path.isAbsolute(real)) throw new Error(`enlace que sale del vault: ${rel}`);
  }
  return destino;
}

function idMision(dir) {
  const id = path.basename(dir);
  if (!RE_ID_MISION.test(id)) throw new Error(`nombre de misión inválido: ${id}`);
  return id;
}

// ── utilidades de texto ───────────────────────────────────────────────────────

const normalizar = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const VACIAS = new Set(['para', 'con', 'una', 'los', 'las', 'del', 'que', 'por', 'como', 'mas', 'sus', 'este', 'esta', 'the', 'and']);
export function tokens(t) {
  return normalizar(String(t)).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !VACIAS.has(w));
}
export function slug(t) {
  return normalizar(String(t)).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'nota';
}
function yamlValor(v) {
  if (Array.isArray(v)) return `[${v.map((x) => JSON.stringify(String(x))).join(', ')}]`;
  if (v === null || v === undefined) return '""';
  return JSON.stringify(String(v));
}
export function frontmatter(meta) {
  return `---\n${Object.entries(meta).map(([k, v]) => `${k}: ${yamlValor(v)}`).join('\n')}\n---\n`;
}
export function leerFrontmatter(texto) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(texto);
  const meta = {};
  if (!m) return { meta, cuerpo: texto };
  for (const linea of m[1].split('\n')) {
    const k = /^([A-Za-z_]+):\s*(.*)$/.exec(linea);
    if (!k) continue;
    try { meta[k[1]] = JSON.parse(k[2]); } catch { meta[k[1]] = k[2]; }
  }
  return { meta, cuerpo: texto.slice(m[0].length) };
}
function contieneSecreto(t) {
  return RE_SECRETO.test(t);
}
function escribirNueva(ruta, contenido) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta, contenido, { encoding: 'utf8', flag: 'wx' }); // nunca sobrescribe
}
function listarMd(vault) {
  const out = [];
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) recorrer(p);
      else if (e.isFile() && e.name.endsWith('.md')) out.push(path.relative(vault, p).split(path.sep).join('/'));
    }
  };
  recorrer(vault);
  return out.sort();
}

// ── permisos por rol (§37) ────────────────────────────────────────────────────

/** Carpeta del vault donde `identidad` puede crear una nota de `tipo`, o error. */
export function carpetaPermitida(identidad, tipo, mision) {
  const ident = IDENTIDADES[identidad];
  if (!Object.hasOwn(IDENTIDADES, identidad)) throw new Error(`identidad no registrada: ${identidad}`);
  if (!TIPOS.includes(tipo)) throw new Error(`tipo inválido; válidos: ${TIPOS.join(', ')}`);
  const d = ident.depto;
  const rol = ident.rol;
  const dep = (sub) => `02_departamentos/${d}/${sub}`;
  switch (tipo) {
    case 'fuente': return 'raw/fuentes';
    case 'investigacion': if (rol === 'god') throw new Error('GOD no escribe investigaciones: delega'); return dep('investigaciones');
    case 'procedimiento': return rol === 'god' ? '03_conocimiento/procedimientos_SOP' : dep('procedimientos');
    case 'informe': if (rol === 'especialista') throw new Error('los informes de departamento los escribe el jefe'); return rol === 'god' ? '01_GOD/informes' : dep('informes');
    case 'decision': if (rol === 'especialista') throw new Error('un especialista no registra decisiones: propónla a su jefe'); return rol === 'god' ? '01_GOD/decisiones' : dep('decisiones');
    case 'leccion': if (rol === 'especialista') throw new Error('las lecciones las consolida el jefe o GOD'); return '03_conocimiento/errores_y_lecciones';
    case 'mision': if (rol !== 'god') throw new Error('solo GOD escribe en 05_misiones'); if (!mision) throw new Error('falta --mision'); return `05_misiones/${mision}`;
    default: throw new Error('tipo inválido');
  }
}

// ── comandos ──────────────────────────────────────────────────────────────────

export function init(empresa, dirMision, entorno = process.env) {
  const vault = vaultDe(empresa, entorno, { crear: true });
  const pedido = leerJson(dirMision, 'pedido.json');
  const n = pedido.negocio ?? {};
  const trb = idMision(dirMision);
  const ahora = new Date().toISOString();
  const crearSiFalta = (rel, texto) => {
    const ruta = rutaEnVault(vault, rel);
    if (!fs.existsSync(ruta)) escribirNueva(ruta, texto);
  };
  crearSiFalta('LEEME.md', `# Conocimiento de ${n.nombre ?? empresa}\n\nEste vault lo mantienen los agentes de Reset Enterprise. Ábrelo con Obsidian (*Open folder as vault*). Es tuyo: sigue siendo legible sin nuestra plataforma.\n\n- [[INDEX]]: mapa del contenido.\n- \`00_empresa/\`: quién eres. \`02_departamentos/\`: lo que investigó y decidió cada departamento. \`05_misiones/\`: cada encargo, con su plan, su bitácora y sus resultados. \`06_entregables/\`: los archivos terminados.\n`);
  crearSiFalta('00_empresa/perfil.md', frontmatter({ id: `perfil-${empresa}`, title: 'Perfil de la empresa', empresa_id: empresa, type: 'perfil', status: 'REPORTADO', created_at: ahora, source_refs: [`05_misiones/${trb}/solicitud.md`] }) +
    `# ${n.nombre ?? ''}\n\n| Campo | Valor (dato del propietario) |\n|---|---|\n| Sector | ${n.sector ?? ''} |\n| País | ${n.pais ?? ''} |\n| Mercado | ${n.mercado ?? ''} |\n| Moneda | ${n.moneda ?? ''} |\n| Producto | ${n.producto ?? ''} |\n\n${n.descripcion ?? ''}\n`);
  const f = pedido.finanzas ?? {};
  crearSiFalta(`05_misiones/${trb}/solicitud.md`, frontmatter({ id: `solicitud-${trb}`, title: `Solicitud ${trb}`, empresa_id: empresa, mission_id: trb, type: 'mision', status: 'REPORTADO', created_at: ahora }) +
    `# Lo que pidió el propietario\n\n> ${String(pedido.pedido ?? '').replace(/\n/g, ' ')}\n\n## Datos que entregó\n- Costo unitario: ${f.costo_unitario} ${n.moneda}\n- Otros costos por unidad: ${f.otros_costos_unitarios} ${n.moneda}\n- Comisión: ${f.tasa_comision ?? 'no declarada'}\n- Presupuesto de marketing: ${f.presupuesto_marketing} ${n.moneda}\n- Margen objetivo: ${f.margen_objetivo}\n- Recursos: ${(pedido.recursos ?? []).map((r) => r.id).join(', ') || 'ninguno'}\n`);
  indice(empresa, entorno);
  return vault;
}

export function crear(empresa, op, entorno = process.env) {
  const vault = vaultDe(empresa, entorno);
  const dirMision = op.mision ? resolverMision(op.mision, entorno) : null;
  const trb = dirMision ? idMision(dirMision) : undefined;
  const carpeta = carpetaPermitida(op.agente, op.tipo, trb);
  const titulo = String(op.titulo ?? '').trim();
  if (!titulo || titulo.length > 120) throw new Error('--titulo obligatorio, hasta 120 caracteres');
  let cuerpo;
  if (op.texto !== undefined) cuerpo = String(op.texto);
  else if (op.archivo) {
    if (!dirMision) throw new Error('--archivo necesita --mision (el borrador tiene que estar dentro de la misión)');
    const rel = path.isAbsolute(op.archivo) ? path.relative(dirMision, op.archivo) : op.archivo;
    cuerpo = fs.readFileSync(rutaEnMision(dirMision, rel), 'utf8');
  } else throw new Error('falta --texto o --archivo');
  if (Buffer.byteLength(cuerpo) > MAX_NOTA) throw new Error('la nota supera 200 KB');
  if (contieneSecreto(cuerpo) || contieneSecreto(titulo)) throw new Error('la nota parece contener un secreto (clave o token): no se guarda');
  const estado = op.estado ?? 'REPORTADO';
  if (!ESTADOS_NOTA.includes(estado)) throw new Error(`--estado inválido; válidos: ${ESTADOS_NOTA.join(', ')}`);
  const fuentes = op.fuentes ? String(op.fuentes).split(',').map((s) => s.trim()).filter(Boolean) : [];
  for (const u of fuentes) if (!esUrlHttps(u) && !/^[\w./-]+\.md$/.test(u)) throw new Error(`fuente inválida (URL https o nota del vault): ${u}`);
  const lista = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);
  const relacionadas = lista(op.relacionadas);
  for (const r of [...relacionadas, ...(op.reemplaza ? [op.reemplaza] : [])]) {
    if (!fs.existsSync(rutaEnVault(vault, r))) throw new Error(`no existe la nota enlazada: ${r}`);
  }
  const ident = IDENTIDADES[op.agente];
  const id = `${new Date().toISOString().slice(0, 10)}-${slug(titulo)}-${crypto.randomBytes(3).toString('hex')}`;
  const rel = `${carpeta}/${id}.md`;
  const meta = {
    id, title: titulo, empresa_id: empresa, mission_id: trb ?? '', task_id: op.tarea ?? '',
    department_id: ident.depto, agent_id: op.agente, type: op.tipo, status: estado,
    created_at: new Date().toISOString(), source_refs: fuentes, related_notes: relacionadas,
    artifact_refs: lista(op.artefactos), supersedes: op.reemplaza ?? ''
  };
  const enlaces = relacionadas.length ? `\n\n## Relacionadas\n${relacionadas.map((r) => `- [[${r.replace(/\.md$/, '')}]]`).join('\n')}\n` : '';
  const fuentesTxt = fuentes.length ? `\n\n## Fuentes\n${fuentes.map((u) => `- ${u}`).join('\n')}\n` : '';
  escribirNueva(rutaEnVault(vault, rel), `${frontmatter(meta)}# ${titulo}\n\n${cuerpo.trim()}\n${fuentesTxt}${enlaces}`);
  indice(empresa, entorno);
  if (dirMision) {
    agregarEvento(dirMision, { agente: ident.agente, identidad: op.agente, rol: ident.rol, estado: 'trabajando', mensaje: `Guardó en el conocimiento de la empresa: ${titulo}`.slice(0, 200), ts: new Date().toISOString(), artefacto: null });
  }
  return rel;
}

export function buscar(empresa, consulta, { depto, max = 8 } = {}, entorno = process.env) {
  const vault = vaultDe(empresa, entorno);
  const q = [...new Set(tokens(consulta))];
  if (!q.length) return [];
  const docs = listarMd(vault).filter((r) => r !== 'INDEX.md' && (!depto || r.startsWith(`02_departamentos/${depto}/`)))
    .map((rel) => {
      const texto = fs.readFileSync(path.join(vault, rel), 'utf8');
      const { meta, cuerpo } = leerFrontmatter(texto);
      return { rel, meta, cuerpo, toks: tokens(cuerpo), tit: tokens(meta.title ?? rel) };
    });
  const df = new Map(q.map((w) => [w, docs.filter((d) => d.toks.includes(w) || d.tit.includes(w)).length]));
  return docs.map((d) => {
    let puntaje = 0;
    for (const w of q) {
      const tf = d.toks.filter((x) => x === w).length + 3 * d.tit.filter((x) => x === w).length;
      if (tf) puntaje += (1 + Math.log(tf)) * Math.log(1 + docs.length / (df.get(w) || 1));
    }
    const linea = d.cuerpo.split('\n').find((l) => q.some((w) => normalizar(l).includes(w))) ?? '';
    return { ruta: d.rel, titulo: d.meta.title ?? d.rel, estado: d.meta.status ?? '', puntaje: Number(puntaje.toFixed(3)), extracto: linea.trim().slice(0, 200) };
  }).filter((r) => r.puntaje > 0).sort((a, b) => b.puntaje - a.puntaje).slice(0, max);
}

export function leer(empresa, rel, entorno = process.env) {
  return fs.readFileSync(rutaEnVault(vaultDe(empresa, entorno), rel), 'utf8');
}

export function contexto(empresa, agente, dirMision, entorno = process.env) {
  const vault = vaultDe(empresa, entorno);
  const ident = IDENTIDADES[agente];
  if (!Object.hasOwn(IDENTIDADES, agente)) throw new Error(`identidad no registrada: ${agente}`);
  const trb = idMision(dirMision);
  const partes = [];
  const perfil = path.join(vault, '00_empresa/perfil.md');
  if (fs.existsSync(perfil)) partes.push(`## Perfil de la empresa\n${leerFrontmatter(fs.readFileSync(perfil, 'utf8')).cuerpo.trim()}`);
  const pedido = leerJson(dirMision, 'pedido.json', { opcional: true });
  const consulta = pedido ? `${pedido.negocio?.producto ?? ''} ${pedido.negocio?.mercado ?? ''} ${pedido.negocio?.sector ?? ''} ${pedido.pedido ?? ''}` : '';
  const deMision = listarMd(vault).filter((r) => r.startsWith(`05_misiones/${trb}/`));
  if (deMision.length) partes.push(`## Notas de esta misión\n${deMision.map((r) => `- ${r}`).join('\n')}`);
  const propias = buscar(empresa, consulta, { depto: ident.rol === 'god' ? undefined : ident.depto, max: 5 }, entorno);
  const generales = buscar(empresa, consulta, { max: 5 }, entorno).filter((r) => !propias.some((p) => p.ruta === r.ruta));
  const fmt = (rs) => rs.map((r) => `- ${r.ruta} [${r.estado}] ${r.titulo}${r.extracto ? `\n  > ${r.extracto}` : ''}`).join('\n');
  if (propias.length) partes.push(`## Conocimiento de tu departamento\n${fmt(propias)}`);
  if (generales.length) partes.push(`## Conocimiento de otros departamentos (reutilízalo antes de repetir trabajo)\n${fmt(generales)}`);
  return partes.join('\n\n').slice(0, 8000) || 'Sin conocimiento previo: empieza de cero.';
}

export function indice(empresa, entorno = process.env) {
  const vault = vaultDe(empresa, entorno);
  const notas = listarMd(vault).filter((r) => r !== 'INDEX.md');
  const grupos = new Map();
  for (const rel of notas) {
    const carpeta = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '(raíz)';
    const { meta } = leerFrontmatter(fs.readFileSync(path.join(vault, rel), 'utf8'));
    if (!grupos.has(carpeta)) grupos.set(carpeta, []);
    grupos.get(carpeta).push(`- [[${rel.replace(/\.md$/, '')}|${meta.title ?? path.basename(rel, '.md')}]]${meta.status ? ` · ${meta.status}` : ''}`);
  }
  const cuerpo = [...grupos.entries()].map(([g, ls]) => `## ${g}\n${ls.join('\n')}`).join('\n\n');
  const destino = rutaEnVault(vault, 'INDEX.md');
  const tmp = `${destino}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `# Índice del conocimiento\n\nLo regenera el Knowledge Manager; no se edita a mano.\n\n${cuerpo}\n`, 'utf8');
  fs.renameSync(tmp, destino);
  return notas.length;
}

/** Bitácora observable de la misión a partir de eventos.jsonl (sin razonamiento interno). */
function bitacora(dirMision) {
  const ruta = path.join(dirMision, 'eventos.jsonl');
  if (!fs.existsSync(ruta)) return 'Sin eventos.';
  const filas = fs.readFileSync(ruta, 'utf8').split('\n').filter(Boolean).map((l, i) => {
    try {
      const e = JSON.parse(l);
      const quien = e.identidad ? `${e.identidad}${e.slot ? ` (slot ${e.slot})` : ''}` : e.agente;
      return `| ${i + 1} | ${e.ts} | ${quien} | ${e.estado} | ${String(e.mensaje).replace(/\|/g, '/')} | ${e.artefacto?.ruta ?? ''} |`;
    } catch { return `| ${i + 1} | | | | (línea ilegible) | |`; }
  });
  return `| # | Hora | Quién | Estado | Qué hizo | Archivo |\n|---|---|---|---|---|---|\n${filas.join('\n')}`;
}

function planesMd(dirMision) {
  const carpeta = path.join(dirMision, 'planes');
  if (!fs.existsSync(carpeta)) return 'Sin planes registrados.';
  return fs.readdirSync(carpeta).filter((f) => /^plan-v\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(6), 10) - parseInt(b.slice(6), 10)).map((f) => {
    const p = JSON.parse(fs.readFileSync(path.join(carpeta, f), 'utf8'));
    const acciones = (p.acciones ?? []).map((a) => `- ${a.accion}${a.destino ? ` → ${a.destino}` : ''}${a.tarea ? ` (${a.tarea})` : ''}`).join('\n');
    const tareas = (p.tareas ?? []).map((t) => `- **${t.id}** [${t.agente}] ${t.objetivo} → \`${t.entregable}\``).join('\n');
    return `## Versión ${p.version} · ${p.creado}\n**Motivo:** ${p.motivo}\n\n### Acciones\n${acciones || '-'}\n\n### Tareas\n${tareas || '-'}`;
  }).join('\n\n');
}

function enlacesRotos(vault, notas) {
  const existentes = new Set(notas.map((r) => r.replace(/\.md$/, '')));
  const porNombre = new Set(notas.map((r) => path.basename(r, '.md')));
  const rotos = [];
  for (const rel of notas) {
    const texto = fs.readFileSync(path.join(vault, rel), 'utf8');
    for (const m of texto.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)) {
      const t = m[1].trim().replace(/\.md$/, '');
      if (!existentes.has(t) && !porNombre.has(t) && !fs.existsSync(path.join(vault, t))) rotos.push(`${rel} → [[${t}]]`);
    }
  }
  return rotos;
}

export function exportar(empresa, dirMision, salida = 'conocimiento.zip', entorno = process.env) {
  const vault = vaultDe(empresa, entorno);
  const trb = idMision(dirMision);
  if (!/\.zip$/.test(salida)) throw new Error('--salida tiene que terminar en .zip');
  const ahora = new Date().toISOString();
  // 1) Documentación reproducible de la misión (la escribe el Knowledge Manager)
  const base = `05_misiones/${trb}`;
  const fijo = (rel, texto) => {
    const destino = rutaEnVault(vault, rel);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    const tmp = `${destino}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, texto, 'utf8');
    fs.renameSync(tmp, destino);
  };
  fijo(`${base}/bitacora.md`, `${frontmatter({ id: `bitacora-${trb}`, title: `Bitácora de ${trb}`, empresa_id: empresa, mission_id: trb, type: 'mision', status: 'VERIFICADO', created_at: ahora })}# Bitácora observable\n\nAcciones registradas por los agentes y el sistema, en orden. No incluye razonamientos internos.\n\n${bitacora(dirMision)}\n`);
  fijo(`${base}/planes.md`, `${frontmatter({ id: `planes-${trb}`, title: `Planes de ${trb}`, empresa_id: empresa, mission_id: trb, type: 'mision', status: 'VERIFICADO', created_at: ahora })}# Planes de GOD (todas las versiones)\n\n${planesMd(dirMision)}\n`);
  // 2) Entregables de la misión → 06_entregables/<trb>/
  const copiados = [];
  const copiar = (rel) => {
    const origen = rutaEnMision(dirMision, rel);
    if (!fs.existsSync(origen) || !fs.statSync(origen).isFile()) return;
    const destino = rutaEnVault(vault, `06_entregables/${trb}/${rel}`);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.copyFileSync(origen, destino);
    copiados.push(rel);
  };
  ENTREGABLES.forEach(copiar);
  const recorrer = (relDir) => {
    const abs = path.join(dirMision, relDir);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = `${relDir}/${e.name}`;
      if (e.isDirectory()) recorrer(r);
      else if (e.isFile()) copiar(r);
    }
  };
  recorrer('landing');
  recorrer('planes');
  fijo(`${base}/entregables.md`, `${frontmatter({ id: `entregables-${trb}`, title: `Entregables de ${trb}`, empresa_id: empresa, mission_id: trb, type: 'mision', status: 'VERIFICADO', created_at: ahora })}# Entregables\n\n${copiados.map((r) => `- \`06_entregables/${trb}/${r}\``).join('\n') || 'Ninguno.'}\n`);
  indice(empresa, entorno);
  // 3) ZIP: todo el vault de ESTA empresa, sin ocultos, sin enlaces y sin secretos
  const entradas = [];
  const excluidos = [];
  const manifiesto = [];
  const recorrerVault = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name.endsWith('.tmp')) continue;
      const p = path.join(d, e.name);
      const rel = path.relative(vault, p).split(path.sep).join('/');
      if (e.isSymbolicLink()) { excluidos.push(`${rel} (enlace simbólico)`); continue; }
      if (e.isDirectory()) { recorrerVault(p); continue; }
      if (!e.isFile()) continue;
      const datos = fs.readFileSync(p);
      if (/\.(md|json|html|css|txt|csv)$/i.test(e.name)) {
        const texto = datos.toString('utf8');
        // El informe escapa estos signos en Markdown, incluso dentro de los nombres de variables.
        const visible = e.name === 'informe.md' ? texto.replace(/\\([_=])/g, '$1') : texto;
        if (contieneSecreto(visible)) { excluidos.push(`${rel} (parece contener un secreto)`); continue; }
      }
      entradas.push({ nombre: `${empresa}/${rel}`, datos });
      manifiesto.push(`| ${rel} | ${datos.length} | ${crypto.createHash('sha256').update(datos).digest('hex').slice(0, 16)} |`);
    }
  };
  recorrerVault(vault);
  const rotos = enlacesRotos(vault, listarMd(vault));
  const manifestTxt = `# Manifiesto de exportación\n\n- Empresa: ${empresa}\n- Misión: ${trb}\n- Exportado: ${ahora}\n- Archivos: ${entradas.length}\n\n| Archivo | Bytes | SHA-256 (16) |\n|---|---|---|\n${manifiesto.join('\n')}\n\n## Excluidos\n${excluidos.map((x) => `- ${x}`).join('\n') || '- ninguno'}\n\n## Enlaces rotos\n${rotos.map((x) => `- ${x}`).join('\n') || '- ninguno'}\n`;
  entradas.push({ nombre: `${empresa}/MANIFEST.md`, datos: Buffer.from(manifestTxt) });
  entradas.push({ nombre: `${empresa}/LEEME_OBSIDIAN.md`, datos: Buffer.from('# Cómo abrir este conocimiento\n\n1. Descomprime el ZIP.\n2. Abre Obsidian → *Open folder as vault* → elige esta carpeta.\n3. Empieza por `INDEX.md` y `LEEME.md`.\n\nNo necesitas Reset Enterprise para leerlo.\n') });
  const zip = crearZip(entradas);
  const destino = rutaEnMision(dirMision, salida);
  const tmp = `${destino}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, zip);
  fs.renameSync(tmp, destino);
  agregarEvento(dirMision, { agente: 'ceo', identidad: 'god', rol: 'god', estado: 'trabajando', mensaje: `Conocimiento exportado: ${entradas.length} archivos`, ts: ahora, artefacto: { tipo: 'conocimiento', ruta: salida } });
  return { salida, archivos: entradas.length, excluidos, rotos };
}

// ── CLI ───────────────────────────────────────────────────────────────────────

function parsear(argv) {
  const pos = [];
  const op = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Error(`falta el valor de --${k}`);
      op[k] = v;
      i++;
    } else pos.push(a);
  }
  return { pos, op };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const { pos, op } = parsear(argv);
    const [comando, empresa, extra] = pos;
    switch (comando) {
      case 'init': {
        if (!op.desde) throw new Error('uso: init <empresa_id> --desde <mision>');
        const v = init(empresa, resolverMision(op.desde));
        process.stdout.write(`OK: vault listo para ${empresa}.\n`);
        return v;
      }
      case 'crear': {
        const rel = crear(empresa, op);
        process.stdout.write(`OK: nota creada en ${rel}\n`);
        return rel;
      }
      case 'buscar': {
        const rs = buscar(empresa, extra ?? '', { depto: op.depto, max: op.max ? Number(op.max) : 8 });
        process.stdout.write(rs.length ? `${rs.map((r) => `${r.ruta} · ${r.titulo} · ${r.estado} · ${r.puntaje}\n  > ${r.extracto}`).join('\n')}\n` : 'Sin resultados.\n');
        return rs;
      }
      case 'leer':
        process.stdout.write(leer(empresa, extra));
        return true;
      case 'contexto': {
        if (!op.agente || !op.mision) throw new Error('uso: contexto <empresa_id> --agente <id> --mision <mision>');
        const t = contexto(empresa, op.agente, resolverMision(op.mision));
        process.stdout.write(`${t}\n`);
        return t;
      }
      case 'indice':
        process.stdout.write(`OK: índice con ${indice(empresa)} notas.\n`);
        return true;
      case 'exportar': {
        if (!extra) throw new Error('uso: exportar <empresa_id> <mision> [--salida conocimiento.zip]');
        const r = exportar(empresa, resolverMision(extra), op.salida ?? 'conocimiento.zip');
        process.stdout.write(`OK: ${r.salida} con ${r.archivos} archivos.${r.excluidos.length ? ` Excluidos: ${r.excluidos.length}.` : ''}${r.rotos.length ? ` Enlaces rotos: ${r.rotos.length} (ver MANIFEST.md).` : ''}\n`);
        return r;
      }
      default:
        throw new Error('comandos: init, crear, buscar, leer, contexto, indice, exportar');
    }
  } catch (e) {
    return fallar(e.message);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
