// Contrato ejecutable de Reset Enterprise (MVP Deskathon 2026).
// Fuente: wiki/arquitectura.md del vault del equipo (congelado el 2026-12-10).
// Solo módulos de Node; sin dependencias. Dueño: samuel.
//
// Cada validador devuelve { ok, errores: [{ campo, mensaje }] } y nunca lanza
// por datos malos: los agentes leen los mensajes y corrigen.

export const AGENTES = ['ceo', 'mercado', 'finanzas', 'creativo', 'tecnologia', 'revisor'];
export const AGENTES_EVENTO = ['sistema', ...AGENTES];
export const ESTADOS_AGENTE = ['pendiente', 'trabajando', 'listo', 'error'];
export const ESTADOS_TRABAJO = ['pendiente', 'trabajando', 'revision', 'listo', 'error', 'cancelado'];
export const TIPOS_RESULTADO = ['enlace', 'informe', 'parcial'];

/** Herramientas permitidas por agente (registro de capacidades del MVP). */
export const REGISTRO = Object.freeze({
  ceo: ['validar.mjs', 'evento.mjs'],
  mercado: ['websearch', 'webfetch', 'validar.mjs', 'evento.mjs'],
  finanzas: ['finanzas.mjs', 'validar.mjs', 'evento.mjs'],
  creativo: ['video.mjs', 'validar.mjs', 'evento.mjs'],
  tecnologia: ['landing.mjs', 'validar.mjs', 'evento.mjs'],
  revisor: ['verificar.mjs', 'validar.mjs', 'evento.mjs']
});

/**
 * v2 (constitución, 2026-12-11): las 23 identidades de la organización. `agente` es la clave de
 * departamento que usan los eventos de la API (compatibilidad con v1); `depto` es la
 * carpeta del vault corporativo; `dept_hive` es el id del departamento en el hive (PR #1:
 * sale del nombre en español del sembrado; su director ★ es el jefe y recibe `dept:<id>`).
 */
const H = ['validar.mjs', 'evento.mjs', 'conocimiento.mjs'];
export const IDENTIDADES = Object.freeze({
  god: { rol: 'god', agente: 'ceo', depto: 'direccion', dept_hive: null, herramientas: ['plan.mjs', 'verificar.mjs', ...H] },
  'jefe-mercado': { rol: 'jefe', agente: 'mercado', depto: 'mercado', dept_hive: 'inteligencia-de-mercado', herramientas: [...H] },
  'investigador-mercado': { rol: 'especialista', agente: 'mercado', depto: 'mercado', dept_hive: 'inteligencia-de-mercado', herramientas: ['websearch', 'webfetch', ...H] },
  'analista-consumidor': { rol: 'especialista', agente: 'mercado', depto: 'mercado', dept_hive: 'inteligencia-de-mercado', herramientas: ['conocimiento.mjs'] },
  'analista-tendencias': { rol: 'especialista', agente: 'mercado', depto: 'mercado', dept_hive: 'inteligencia-de-mercado', herramientas: ['conocimiento.mjs'] },
  'analista-resenas': { rol: 'especialista', agente: 'mercado', depto: 'mercado', dept_hive: 'inteligencia-de-mercado', herramientas: ['conocimiento.mjs'] },
  'jefe-finanzas': { rol: 'jefe', agente: 'finanzas', depto: 'finanzas', dept_hive: 'finanzas', herramientas: [...H] },
  'especialista-precios': { rol: 'especialista', agente: 'finanzas', depto: 'finanzas', dept_hive: 'finanzas', herramientas: ['finanzas.mjs', ...H] },
  'analista-costos': { rol: 'especialista', agente: 'finanzas', depto: 'finanzas', dept_hive: 'finanzas', herramientas: ['conocimiento.mjs'] },
  'analista-presupuesto-publicitario': { rol: 'especialista', agente: 'finanzas', depto: 'finanzas', dept_hive: 'finanzas', herramientas: ['conocimiento.mjs'] },
  'analista-escenarios': { rol: 'especialista', agente: 'finanzas', depto: 'finanzas', dept_hive: 'finanzas', herramientas: ['conocimiento.mjs', 'finanzas.mjs'] },
  'jefe-creatividad': { rol: 'jefe', agente: 'creativo', depto: 'creatividad', dept_hive: 'produccion-creativa', herramientas: [...H] },
  'productor-audiovisual': { rol: 'especialista', agente: 'creativo', depto: 'creatividad', dept_hive: 'produccion-creativa', herramientas: ['video.mjs', ...H] },
  guionista: { rol: 'especialista', agente: 'creativo', depto: 'creatividad', dept_hive: 'produccion-creativa', herramientas: ['conocimiento.mjs', 'validar.mjs'] },
  copywriter: { rol: 'especialista', agente: 'creativo', depto: 'creatividad', dept_hive: 'produccion-creativa', herramientas: ['conocimiento.mjs'] },
  'director-arte': { rol: 'especialista', agente: 'creativo', depto: 'creatividad', dept_hive: 'produccion-creativa', herramientas: ['conocimiento.mjs'] },
  'jefe-tecnologia': { rol: 'jefe', agente: 'tecnologia', depto: 'tecnologia', dept_hive: 'tecnologia', herramientas: [...H] },
  'generador-landing': { rol: 'especialista', agente: 'tecnologia', depto: 'tecnologia', dept_hive: 'tecnologia', herramientas: ['landing.mjs', ...H] },
  'arquitecto-web': { rol: 'especialista', agente: 'tecnologia', depto: 'tecnologia', dept_hive: 'tecnologia', herramientas: ['conocimiento.mjs'] },
  'redactor-web-seo': { rol: 'especialista', agente: 'tecnologia', depto: 'tecnologia', dept_hive: 'tecnologia', herramientas: ['conocimiento.mjs'] },
  'especialista-integraciones': { rol: 'especialista', agente: 'tecnologia', depto: 'tecnologia', dept_hive: 'tecnologia', herramientas: ['conocimiento.mjs'] },
  'revisor-codigo': { rol: 'especialista', agente: 'tecnologia', depto: 'tecnologia', dept_hive: 'tecnologia', herramientas: ['conocimiento.mjs'] },
  'qa-web': { rol: 'especialista', agente: 'tecnologia', depto: 'tecnologia', dept_hive: 'tecnologia', herramientas: ['conocimiento.mjs', 'verificar.mjs'] }
});
export const ROLES = ['god', 'jefe', 'especialista', 'sistema'];
export const ACCIONES_GOD = ['PLAN', 'EXTEND_PLAN', 'DELEGATE', 'DELEGATE_PARALLEL', 'REQUEST_INFORMATION', 'REQUEST_DEPARTMENT_REPORT', 'REVIEW', 'REPLAN', 'CHANGE_PRIORITY', 'CANCEL_TASK', 'REQUEST_APPROVAL', 'WAIT', 'COMPLETE', 'FAIL'];
export const MAX_VERSIONES_PLAN = 5;
export const MAX_SLOT = 16;

export const MAX_TAREAS_PLAN = 8;
export const MAX_RECURSOS = 6;
const RE_IMAGEN_BRIEF = /\.(jpe?g|png|webp|svg)$/i;
export const MAX_MENSAJE_EVENTO = 200;

const RE_ISO2 = /^[A-Z]{2}$/;
const RE_ISO4217 = /^[A-Z]{3}$/;
const RE_ID_RECURSO = /^[a-z0-9_-]{1,64}$/;
const RE_WHATSAPP = /^\+?[0-9]{8,15}$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const RE_COLOR = /^#[0-9a-fA-F]{6}$/;
const RE_ID_TAREA = /^[a-z0-9_-]{1,32}$/;
export const RE_EMPRESA = /^emp_[a-z0-9]{10}$/;
export const RE_TRABAJO = /^trb_[a-z0-9]{10}$/;

// ── utilidades ────────────────────────────────────────────────────────────────

function nuevo() {
  const errores = [];
  return {
    errores,
    err(campo, mensaje) { errores.push({ campo, mensaje }); },
    fin() { return { ok: errores.length === 0, errores }; }
  };
}

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const esNumero = (v) => typeof v === 'number' && Number.isFinite(v);

function soloCampos(v, campo, permitidos, err) {
  for (const k of Object.keys(v)) {
    if (!permitidos.includes(k)) err(campo ? `${campo}.${k}` : k, 'campo desconocido');
  }
}

function texto(v, campo, err, { min = 1, max = 120, opcional = false } = {}) {
  if (v === undefined || v === null) {
    if (!opcional) err(campo, 'es obligatorio');
    return;
  }
  if (typeof v !== 'string') return err(campo, 'debe ser texto');
  const t = v.trim();
  if (t.length < min) return err(campo, opcional ? `debe tener al menos ${min} caracteres` : 'es obligatorio');
  if (v.length > max) err(campo, `debe tener como máximo ${max} caracteres`);
}

function numero(v, campo, err, { min, minExclusivo, maxExclusivo, opcional = false } = {}) {
  if (v === undefined || v === null) {
    if (!opcional) err(campo, 'es obligatorio');
    return;
  }
  if (!esNumero(v)) return err(campo, 'debe ser un número');
  if (min !== undefined && v < min) err(campo, `debe ser mayor o igual que ${min}`);
  if (minExclusivo !== undefined && v <= minExclusivo) err(campo, `debe ser mayor que ${minExclusivo}`);
  if (maxExclusivo !== undefined && v >= maxExclusivo) err(campo, `debe ser menor que ${maxExclusivo}`);
}

function maxDosDecimales(v, campo, err) {
  if (esNumero(v) && Math.abs(Math.round(v * 100) - v * 100) > 1e-6) err(campo, 'debe tener como máximo 2 decimales');
}

function listaTextos(v, campo, err, { max = 10, maxLargo = 300, opcional = false } = {}) {
  if (v === undefined) {
    if (!opcional) err(campo, 'es obligatorio (puede ser una lista vacía)');
    return;
  }
  if (!Array.isArray(v)) return err(campo, 'debe ser una lista');
  if (v.length > max) err(campo, `máximo ${max} elementos`);
  v.forEach((x, i) => texto(x, `${campo}[${i}]`, err, { max: maxLargo }));
}

function rutaDeRecurso(v, campo, err) {
  if (typeof v !== 'string') return err(campo, 'debe ser texto');
  if (!v.startsWith('recursos/') || v.includes('..') || v.includes('\\') || v.includes('//')) {
    err(campo, 'debe ser una ruta dentro de recursos/ (sin ..)');
  }
}

export function esUrlHttps(v) {
  if (typeof v !== 'string' || /[\s"'<>\p{Cc}]/u.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Números que aparecen en un texto ("Bs 149", "149,90", "1.499"). */
export function numerosEnTexto(t) {
  if (typeof t !== 'string') return [];
  const out = [];
  for (const m of t.matchAll(/\d[\d.,\s]*\d|\d/g)) {
    const crudo = m[0].replace(/\s/g, '');
    const candidatos = new Set([
      crudo.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.'), // separador de miles
      crudo.replace(',', '.'),
      crudo.replace(/[.,]/g, '')
    ]);
    for (const c of candidatos) {
      const n = Number(c);
      if (Number.isFinite(n)) out.push(n);
    }
  }
  return out;
}

export function textoContienePrecio(t, precio) {
  return numerosEnTexto(t).some((n) => Math.abs(n - precio) < 0.005);
}

// ── pedido (POST /api/trabajos) ───────────────────────────────────────────────

export function validarPedido(p) {
  const { err, fin } = nuevo();
  if (!esObjeto(p)) {
    err('', 'el pedido debe ser un objeto JSON');
    return fin();
  }
  soloCampos(p, '', ['pedido', 'negocio', 'finanzas', 'recursos', 'empresa_id'], err);
  if (p.empresa_id !== undefined && (typeof p.empresa_id !== 'string' || !RE_EMPRESA.test(p.empresa_id))) err('empresa_id', 'formato emp_ + 10 caracteres [a-z0-9]');
  texto(p.pedido, 'pedido', err, { max: 1000 });

  if (!esObjeto(p.negocio)) err('negocio', 'es obligatorio');
  else {
    const n = p.negocio;
    soloCampos(n, 'negocio', ['nombre', 'sector', 'pais', 'mercado', 'moneda', 'producto', 'descripcion', 'whatsapp'], err);
    for (const k of ['nombre', 'sector', 'mercado', 'producto']) texto(n[k], `negocio.${k}`, err);
    if (typeof n.pais !== 'string' || !RE_ISO2.test(n.pais)) err('negocio.pais', 'código de país ISO de 2 letras en mayúsculas (BO)');
    if (typeof n.moneda !== 'string' || !RE_ISO4217.test(n.moneda)) err('negocio.moneda', 'código de moneda ISO 4217 en mayúsculas (BOB)');
    texto(n.descripcion, 'negocio.descripcion', err, { min: 0, max: 1500, opcional: true });
    if (n.whatsapp !== undefined && (typeof n.whatsapp !== 'string' || !RE_WHATSAPP.test(n.whatsapp))) {
      err('negocio.whatsapp', 'número con 8 a 15 dígitos, opcionalmente con +');
    }
  }

  if (!esObjeto(p.finanzas)) err('finanzas', 'es obligatorio');
  else {
    const f = p.finanzas;
    soloCampos(f, 'finanzas', ['costo_unitario', 'otros_costos_unitarios', 'tasa_comision', 'presupuesto_marketing', 'margen_objetivo'], err);
    numero(f.costo_unitario, 'finanzas.costo_unitario', err, { minExclusivo: 0 });
    numero(f.otros_costos_unitarios, 'finanzas.otros_costos_unitarios', err, { min: 0 });
    numero(f.tasa_comision, 'finanzas.tasa_comision', err, { min: 0, maxExclusivo: 1, opcional: true });
    numero(f.presupuesto_marketing, 'finanzas.presupuesto_marketing', err, { min: 0 });
    numero(f.margen_objetivo, 'finanzas.margen_objetivo', err, { minExclusivo: 0, maxExclusivo: 1 });
    for (const k of ['costo_unitario', 'otros_costos_unitarios', 'presupuesto_marketing']) maxDosDecimales(f[k], `finanzas.${k}`, err);
  }

  if (!Array.isArray(p.recursos)) err('recursos', 'es obligatorio (lista, puede estar vacía)');
  else {
    if (p.recursos.length > MAX_RECURSOS) err('recursos', `máximo ${MAX_RECURSOS} recursos`);
    const vistos = new Set();
    p.recursos.forEach((r, i) => {
      const c = `recursos[${i}]`;
      if (!esObjeto(r)) return err(c, 'debe ser { "id": "..." }');
      soloCampos(r, c, ['id'], err);
      if (typeof r.id !== 'string' || !RE_ID_RECURSO.test(r.id)) err(`${c}.id`, 'id de recurso inválido (a-z, 0-9, _ y -)');
      else if (vistos.has(r.id)) err(`${c}.id`, 'recurso repetido');
      else vistos.add(r.id);
    });
  }
  return fin();
}

// ── evento (una línea de eventos.jsonl, sin seq) ──────────────────────────────

export function validarEvento(e) {
  const { err, fin } = nuevo();
  if (!esObjeto(e)) {
    err('', 'el evento debe ser un objeto');
    return fin();
  }
  soloCampos(e, '', ['seq', 'agente', 'estado', 'mensaje', 'ts', 'artefacto', 'identidad', 'rol', 'slot'], err);
  if (e.identidad !== undefined && e.identidad !== null) {
    if (!Object.hasOwn(IDENTIDADES, e.identidad)) err('identidad', 'identidad no registrada');
    else if (e.agente !== undefined && IDENTIDADES[e.identidad].agente !== e.agente) err('agente', `para ${e.identidad} debe ser "${IDENTIDADES[e.identidad].agente}"`);
  }
  if (e.rol !== undefined && e.rol !== null && !ROLES.includes(e.rol)) err('rol', `debe ser uno de: ${ROLES.join(', ')}`);
  if (e.slot !== undefined && e.slot !== null && !(Number.isInteger(e.slot) && e.slot >= 1 && e.slot <= MAX_SLOT)) err('slot', `entero de 1 a ${MAX_SLOT} o null`);
  if (!AGENTES_EVENTO.includes(e.agente)) err('agente', `debe ser uno de: ${AGENTES_EVENTO.join(', ')}`);
  if (!ESTADOS_AGENTE.includes(e.estado)) err('estado', `debe ser uno de: ${ESTADOS_AGENTE.join(', ')}`);
  texto(e.mensaje, 'mensaje', err, { max: MAX_MENSAJE_EVENTO });
  if (typeof e.ts !== 'string' || Number.isNaN(Date.parse(e.ts))) err('ts', 'fecha ISO 8601');
  if (e.artefacto !== undefined && e.artefacto !== null) {
    if (!esObjeto(e.artefacto)) err('artefacto', 'debe ser null o { tipo, ruta }');
    else {
      texto(e.artefacto.tipo, 'artefacto.tipo', err, { max: 40 });
      if (typeof e.artefacto.ruta !== 'string' || e.artefacto.ruta.startsWith('/') || e.artefacto.ruta.includes('..') || e.artefacto.ruta.includes('\\')) {
        err('artefacto.ruta', 'ruta relativa a la misión, sin ..');
      }
    }
  }
  return fin();
}

// ── plan versionado (GOD, v2) ─────────────────────────────────────────────────

/**
 * Valida una propuesta de plan (o una versión ya registrada).
 * `anteriores`: tareas de versiones previas. Cada versión solo declara tareas nuevas.
 */
export function validarPlan(plan, anteriores = []) {
  const { err, fin } = nuevo();
  if (!esObjeto(plan) || !Array.isArray(plan.tareas)) {
    err('tareas', 'el plan debe tener "tareas": [...]');
    return fin();
  }
  soloCampos(plan, '', ['version', 'creado', 'motivo', 'basado_en', 'acciones', 'tareas'], err);
  if (plan.version !== undefined && !(Number.isInteger(plan.version) && plan.version >= 1 && plan.version <= MAX_VERSIONES_PLAN)) {
    err('version', `entero de 1 a ${MAX_VERSIONES_PLAN}`);
  }
  const acciones = Array.isArray(plan.acciones) ? plan.acciones : [];
  const extension = acciones.some((a) => a?.accion === 'EXTEND_PLAN');
  const replan = acciones.some((a) => a?.accion === 'REPLAN');
  if (replan && typeof plan.motivo === 'string' && plan.motivo.trim().length < 20) {
    err('motivo', 'REPLAN exige un motivo de al menos 20 caracteres');
  } else {
    texto(plan.motivo, 'motivo', err, { max: 300 });
  }
  if (plan.basado_en !== undefined && (!Array.isArray(plan.basado_en) || plan.basado_en.some((n) => !Number.isInteger(n) || n < 1))) {
    err('basado_en', 'lista de números de evento (seq)');
  }
  const { tareas } = plan;
  if (tareas.length > MAX_TAREAS_PLAN) err('tareas', `máximo ${MAX_TAREAS_PLAN} tareas por versión`);
  const previas = new Map(anteriores.filter((t) => esObjeto(t) && typeof t.id === 'string').map((t) => [t.id, t]));
  const ids = new Map();
  tareas.forEach((t, i) => {
    const c = `tareas[${i}]`;
    if (!esObjeto(t)) return err(c, 'debe ser un objeto');
    soloCampos(t, c, ['id', 'agente', 'objetivo', 'dependencias', 'herramientas', 'entregable'], err);
    if (typeof t.id !== 'string' || !RE_ID_TAREA.test(t.id)) err(`${c}.id`, 'id inválido');
    else if (extension && previas.has(t.id)) err(`${c}.id`, `EXTEND_PLAN solo agrega tareas nuevas: ${t.id} ya existe`);
    else if (ids.has(t.id) || previas.has(t.id)) err(`${c}.id`, `id repetido (también cuenta en versiones anteriores): ${t.id}`);
    else ids.set(t.id, t);
    const ident = IDENTIDADES[t.agente];
    if (!Object.hasOwn(IDENTIDADES, t.agente)) err(`${c}.agente`, `identidad no registrada: ${t.agente}`);
    texto(t.objetivo, `${c}.objetivo`, err, { max: 300 });
    texto(t.entregable, `${c}.entregable`, err, { max: 80 });
    if (!Array.isArray(t.dependencias)) err(`${c}.dependencias`, 'debe ser una lista');
    if (!Array.isArray(t.herramientas)) err(`${c}.herramientas`, 'debe ser una lista');
    else if (ident) {
      for (const h of t.herramientas) if (!ident.herramientas.includes(h)) err(`${c}.herramientas`, `herramienta no permitida para ${t.agente}: ${h}`);
    }
  });
  const existe = (id) => ids.has(id) || previas.has(id);
  for (const [id, t] of ids) {
    for (const d of Array.isArray(t.dependencias) ? t.dependencias : []) {
      if (!existe(d)) err(`tareas.${id}.dependencias`, `depende de una tarea que no existe: ${d}`);
    }
  }
  // ciclos (solo dentro de esta versión: las anteriores ya fueron validadas)
  const estado = new Map();
  const visitar = (id, camino) => {
    if (estado.get(id) === 'hecho') return false;
    if (estado.get(id) === 'visitando') {
      err('tareas', `ciclo de dependencias: ${[...camino, id].join(' → ')}`);
      return true;
    }
    estado.set(id, 'visitando');
    for (const d of Array.isArray(ids.get(id)?.dependencias) ? ids.get(id).dependencias : []) {
      if (ids.has(d) && visitar(d, [...camino, id])) return true;
    }
    estado.set(id, 'hecho');
    return false;
  };
  for (const id of ids.keys()) if (visitar(id, [])) break;

  if (acciones.length === 0) err('acciones', 'debe ser una lista con al menos una acción');
  acciones.forEach((a, i) => {
    const c = `acciones[${i}]`;
    if (!esObjeto(a)) return err(c, 'debe ser un objeto');
    soloCampos(a, c, ['accion', 'destino', 'tarea', 'nota'], err);
    if (!ACCIONES_GOD.includes(a.accion)) return err(`${c}.accion`, `debe ser una de: ${ACCIONES_GOD.join(', ')}`);
    if (a.nota !== undefined) texto(a.nota, `${c}.nota`, err, { max: 300 });
    if (a.accion === 'DELEGATE' || a.accion === 'DELEGATE_PARALLEL' || a.accion === 'REQUEST_DEPARTMENT_REPORT') {
      if (!Object.hasOwn(IDENTIDADES, a.destino) || IDENTIDADES[a.destino].rol !== 'jefe') err(`${c}.destino`, 'GOD solo delega a jefes de departamento');
    } else if (a.destino !== undefined && !Object.hasOwn(IDENTIDADES, a.destino)) err(`${c}.destino`, 'identidad no registrada');
    if (['DELEGATE', 'DELEGATE_PARALLEL', 'CANCEL_TASK', 'CHANGE_PRIORITY', 'REVIEW'].includes(a.accion)) {
      if (typeof a.tarea !== 'string' || !existe(a.tarea)) err(`${c}.tarea`, 'tiene que nombrar una tarea existente');
    }
    if (extension && ['CANCEL_TASK', 'CHANGE_PRIORITY'].includes(a.accion) && previas.has(a.tarea)) {
      err(`${c}.tarea`, `EXTEND_PLAN debe conservar la tarea existente ${a.tarea}`);
    }
    if ((a.accion === 'DELEGATE' || a.accion === 'DELEGATE_PARALLEL') && ids.has(a.tarea)) {
      const t = ids.get(a.tarea);
      if (IDENTIDADES[t.agente] && IDENTIDADES[a.destino] && IDENTIDADES[t.agente].depto !== IDENTIDADES[a.destino].depto) {
        err(`${c}.destino`, `la tarea ${a.tarea} es de otro departamento`);
      }
    }
  });
  return fin();
}

// ── investigacion.json (mercado) ──────────────────────────────────────────────

export function validarInvestigacion(inv) {
  const { err, fin } = nuevo();
  if (!esObjeto(inv)) {
    err('', 'debe ser un objeto');
    return fin();
  }
  soloCampos(inv, '', ['consultado_en', 'mercado', 'competidores', 'oportunidades', 'limitaciones'], err);
  if (typeof inv.consultado_en !== 'string' || !RE_FECHA.test(inv.consultado_en)) err('consultado_en', 'fecha AAAA-MM-DD');
  texto(inv.mercado, 'mercado', err);
  listaTextos(inv.oportunidades, 'oportunidades', err);
  listaTextos(inv.limitaciones, 'limitaciones', err);
  if (!Array.isArray(inv.competidores)) {
    err('competidores', 'debe ser una lista');
    return fin();
  }
  let nac = 0;
  let intl = 0;
  inv.competidores.forEach((c, i) => {
    const k = `competidores[${i}]`;
    if (!esObjeto(c)) return err(k, 'debe ser un objeto');
    soloCampos(c, k, ['nombre', 'alcance', 'pais', 'producto', 'precio', 'moneda', 'fuente', 'consultado_en', 'nota'], err);
    texto(c.nombre, `${k}.nombre`, err);
    texto(c.producto, `${k}.producto`, err, { max: 200 });
    if (c.alcance === 'nacional') nac++;
    else if (c.alcance === 'internacional') intl++;
    else err(`${k}.alcance`, 'debe ser "nacional" o "internacional"');
    if (typeof c.pais !== 'string' || !RE_ISO2.test(c.pais)) err(`${k}.pais`, 'código ISO de 2 letras');
    if (c.precio !== null) numero(c.precio, `${k}.precio`, err, { minExclusivo: 0 });
    if (typeof c.moneda !== 'string' || !RE_ISO4217.test(c.moneda)) err(`${k}.moneda`, 'código ISO 4217');
    if (!esUrlHttps(c.fuente)) err(`${k}.fuente`, 'debe ser una URL https:// real');
    if (typeof c.consultado_en !== 'string' || !RE_FECHA.test(c.consultado_en)) err(`${k}.consultado_en`, 'fecha AAAA-MM-DD');
    texto(c.nota, `${k}.nota`, err, { min: 0, max: 300, opcional: true });
  });
  if (nac > 3) err('competidores', 'máximo 3 competidores nacionales');
  if (intl > 2) err('competidores', 'máximo 2 referencias internacionales');
  if (inv.competidores.length === 0 && (!Array.isArray(inv.limitaciones) || inv.limitaciones.length === 0)) {
    err('limitaciones', 'sin competidores hay que explicar en limitaciones por qué');
  }
  return fin();
}

// ── finanzas.json (lo escribe finanzas.mjs) ───────────────────────────────────

const NOMBRES_ESTRATEGIAS = ['penetracion', 'competitivo', 'posicionamiento_premium', 'pack_2', 'lanzamiento'];
export const MAX_JUSTIFICACION_PRECIO = 400;

function validarEstrategias(estrategias, err) {
  const porNombre = new Map();
  if (!Array.isArray(estrategias)) {
    err('estrategias', 'debe ser una lista de estrategias');
    return porNombre;
  }
  estrategias.forEach((e, i) => {
    const campo = `estrategias[${i}]`;
    if (!esObjeto(e)) return err(campo, 'debe ser un objeto');
    soloCampos(e, campo, ['nombre', 'precio', 'contribucion_unitaria', 'margen_contribucion',
      'ventas_para_cubrir_presupuesto', 'cpa_maximo', 'viable', 'supuestos'], err);
    if (!NOMBRES_ESTRATEGIAS.includes(e.nombre)) err(`${campo}.nombre`, 'estrategia desconocida');
    else if (porNombre.has(e.nombre)) err(`${campo}.nombre`, 'estrategia repetida');
    else porNombre.set(e.nombre, e);
    if (typeof e.viable !== 'boolean') err(`${campo}.viable`, 'debe ser true o false');
    texto(e.supuestos, `${campo}.supuestos`, err, { max: 300 });
    if (e.precio === null && e.viable === false) {
      for (const k of ['contribucion_unitaria', 'margen_contribucion', 'cpa_maximo', 'ventas_para_cubrir_presupuesto']) {
        if (e[k] !== null) err(`${campo}.${k}`, 'debe ser null cuando no hay precio');
      }
    } else {
      numero(e.precio, `${campo}.precio`, err, { minExclusivo: 0 });
      numero(e.contribucion_unitaria, `${campo}.contribucion_unitaria`, err);
      numero(e.margen_contribucion, `${campo}.margen_contribucion`, err);
      numero(e.cpa_maximo, `${campo}.cpa_maximo`, err, { min: 0 });
      for (const k of ['precio', 'contribucion_unitaria', 'cpa_maximo']) maxDosDecimales(e[k], `${campo}.${k}`, err);
      const ventas = e.ventas_para_cubrir_presupuesto;
      if (!(ventas === null && e.viable === false) && (!Number.isInteger(ventas) || ventas < 0)) {
        err(`${campo}.ventas_para_cubrir_presupuesto`, 'debe ser un entero mayor o igual a 0');
      }
    }
  });
  return porNombre;
}

export function validarFinanzasForma(f) {
  const { err, fin } = nuevo();
  if (!esObjeto(f)) {
    err('', 'debe ser un objeto');
    return fin();
  }
  if (f.calculado_por !== 'reset/herramientas/finanzas.mjs') err('calculado_por', 'finanzas.json solo lo escribe reset/herramientas/finanzas.mjs');
  if (typeof f.viable !== 'boolean') err('viable', 'debe ser true o false');
  if (typeof f.moneda !== 'string' || !RE_ISO4217.test(f.moneda)) err('moneda', 'código ISO 4217');
  for (const k of ['costo_variable_unitario', 'margen_objetivo', 'tasa_comision']) numero(f[k], k, err, { min: 0 });
  if (f.viable) {
    for (const k of ['precio_minimo', 'precio_propuesto', 'contribucion_unitaria', 'cpa_maximo']) numero(f[k], k, err, { minExclusivo: 0 });
  }
  if (!['regla', 'agente', 'mercado', 'estrategia', null].includes(f.origen_precio ?? null)) {
    err('origen_precio', 'debe ser "regla", "agente", "mercado" o "estrategia"');
  }
  listaTextos(f.supuestos, 'supuestos', err, { max: 20 });
  listaTextos(f.advertencias, 'advertencias', err, { max: 20 });
  if (!Array.isArray(f.escenarios)) err('escenarios', 'debe ser una lista');
  const estrategias = f.estrategias === undefined ? undefined : validarEstrategias(f.estrategias, err);
  if (f.origen_precio === 'estrategia') {
    const elegida = estrategias?.get(f.estrategia_elegida);
    if (elegida?.viable !== true) err('estrategia_elegida', 'debe identificar una estrategia viable de la lista');
    else if (elegida.precio !== f.precio_propuesto) err('precio_propuesto', 'debe coincidir con el precio de la estrategia elegida');
    if (f.viable !== true || !esNumero(f.precio_propuesto) || !esNumero(f.precio_minimo) || f.precio_propuesto < f.precio_minimo) {
      err('precio_propuesto', 'debe alcanzar el mínimo viable');
    }
    texto(f.justificacion_precio, 'justificacion_precio', err, { max: MAX_JUSTIFICACION_PRECIO });
  } else {
    for (const k of ['estrategia_elegida', 'justificacion_precio']) {
      if (f[k] !== undefined) err(k, 'requiere origen_precio "estrategia"');
    }
  }
  return fin();
}

// ── brief.json (finanzas; lo leen creativo y tecnología) ──────────────────────

export function validarBrief(b, finanzas) {
  const { err, fin } = nuevo();
  if (!esObjeto(b)) {
    err('', 'debe ser un objeto');
    return fin();
  }
  soloCampos(b, '', ['negocio', 'producto', 'mercado', 'moneda', 'precio_aprobado', 'oferta', 'beneficios', 'mensaje_principal', 'publico', 'identidad_visual', 'recursos', 'llamada_accion', 'restricciones'], err);
  for (const k of ['negocio', 'producto', 'mercado']) texto(b[k], k, err);
  if (typeof b.moneda !== 'string' || !RE_ISO4217.test(b.moneda)) err('moneda', 'código ISO 4217');
  numero(b.precio_aprobado, 'precio_aprobado', err, { minExclusivo: 0 });
  maxDosDecimales(b.precio_aprobado, 'precio_aprobado', err);
  texto(b.oferta, 'oferta', err, { max: 200 });
  texto(b.mensaje_principal, 'mensaje_principal', err, { max: 140 });
  texto(b.publico, 'publico', err, { max: 200 });
  listaTextos(b.beneficios, 'beneficios', err, { max: 6, maxLargo: 120 });
  listaTextos(b.restricciones, 'restricciones', err, { max: 10, maxLargo: 200 });
  if (!esObjeto(b.identidad_visual)) err('identidad_visual', 'es obligatoria');
  else {
    const iv = b.identidad_visual;
    soloCampos(iv, 'identidad_visual', ['color_principal', 'color_secundario', 'tono'], err);
    for (const k of ['color_principal', 'color_secundario']) {
      if (typeof iv[k] !== 'string' || !RE_COLOR.test(iv[k])) err(`identidad_visual.${k}`, 'color #RRGGBB');
    }
    texto(iv.tono, 'identidad_visual.tono', err, { max: 40 });
  }
  if (!Array.isArray(b.recursos)) err('recursos', 'debe ser una lista (puede estar vacía)');
  else b.recursos.forEach((r, i) => {
    rutaDeRecurso(r, `recursos[${i}]`, err);
    // la landing y el video los muestran como imágenes; un pdf o md subido es referencia
    if (typeof r === 'string' && r.startsWith('recursos/') && !RE_IMAGEN_BRIEF.test(r)) {
      err(`recursos[${i}]`, 'debe ser una imagen .jpg, .png, .webp o .svg; los documentos son referencia, no van en el brief');
    }
  });
  if (!esObjeto(b.llamada_accion)) err('llamada_accion', 'es obligatoria');
  else {
    texto(b.llamada_accion.texto, 'llamada_accion.texto', err, { max: 40 });
    const u = b.llamada_accion.url;
    if (u !== null && u !== undefined && !esUrlHttps(u)) err('llamada_accion.url', 'debe ser https:// o null');
  }
  if (finanzas !== undefined) {
    if (!esObjeto(finanzas)) err('finanzas.json', 'no existe o no es válido');
    else {
      if (finanzas.viable !== true) err('precio_aprobado', 'finanzas.json dice que no hay precio viable: no debe existir brief');
      if (b.precio_aprobado !== finanzas.precio_propuesto) err('precio_aprobado', `debe ser igual a finanzas.precio_propuesto (${finanzas.precio_propuesto})`);
      if (b.moneda !== finanzas.moneda) err('moneda', `debe ser igual a finanzas.moneda (${finanzas.moneda})`);
    }
  }
  return fin();
}

// ── guion.json (creativo) ─────────────────────────────────────────────────────

export function validarGuion(g, brief) {
  const { err, fin } = nuevo();
  if (!esObjeto(g)) {
    err('', 'debe ser un objeto');
    return fin();
  }
  soloCampos(g, '', ['escenas', 'cierre'], err);
  let total = 0;
  if (!Array.isArray(g.escenas)) err('escenas', 'debe ser una lista');
  else {
    if (g.escenas.length < 3 || g.escenas.length > 5) err('escenas', 'deben ser de 3 a 5 escenas');
    g.escenas.forEach((e, i) => {
      const c = `escenas[${i}]`;
      if (!esObjeto(e)) return err(c, 'debe ser un objeto');
      soloCampos(e, c, ['texto', 'recurso', 'segundos'], err);
      texto(e.texto, `${c}.texto`, err, { max: 60 });
      if (e.recurso !== null && e.recurso !== undefined) rutaDeRecurso(e.recurso, `${c}.recurso`, err);
      numero(e.segundos, `${c}.segundos`, err, { minExclusivo: 0 });
      if (esNumero(e.segundos)) total += e.segundos;
    });
  }
  if (!esObjeto(g.cierre)) err('cierre', 'es obligatorio');
  else {
    soloCampos(g.cierre, 'cierre', ['texto', 'precio_texto', 'segundos'], err);
    texto(g.cierre.texto, 'cierre.texto', err, { max: 60 });
    texto(g.cierre.precio_texto, 'cierre.precio_texto', err, { max: 30 });
    numero(g.cierre.segundos, 'cierre.segundos', err, { min: 2 });
    if (esNumero(g.cierre.segundos)) total += g.cierre.segundos;
    if (esObjeto(brief) && esNumero(brief.precio_aprobado) && !textoContienePrecio(g.cierre.precio_texto, brief.precio_aprobado)) {
      err('cierre.precio_texto', `debe mostrar el precio aprobado del brief (${brief.precio_aprobado})`);
    }
  }
  if (total < 10 || total > 15) err('escenas', `la duración total (escenas + cierre) debe estar entre 10 y 15 s; ahora es ${total} s`);
  return fin();
}

// ── revision.json (revisor) ───────────────────────────────────────────────────

export function validarRevision(r) {
  const { err, fin } = nuevo();
  if (!esObjeto(r)) {
    err('', 'debe ser un objeto');
    return fin();
  }
  soloCampos(r, '', ['aprobado', 'intento', 'comprobaciones', 'devoluciones'], err);
  if (typeof r.aprobado !== 'boolean') err('aprobado', 'debe ser true o false');
  if (![1, 2, 3].includes(r.intento)) err('intento', 'debe ser 1, 2 o 3 (máximo 2 devoluciones)');
  if (!Array.isArray(r.comprobaciones) || r.comprobaciones.length === 0) err('comprobaciones', 'debe ser una lista no vacía');
  else r.comprobaciones.forEach((c, i) => {
    if (!esObjeto(c) || typeof c.nombre !== 'string' || typeof c.ok !== 'boolean') err(`comprobaciones[${i}]`, 'debe ser { nombre, ok, detalle }');
  });
  if (!Array.isArray(r.devoluciones)) err('devoluciones', 'debe ser una lista (puede estar vacía)');
  else r.devoluciones.forEach((d, i) => {
    if (!esObjeto(d) || !AGENTES.includes(d.agente)) err(`devoluciones[${i}].agente`, 'agente no registrado');
    else texto(d.motivo, `devoluciones[${i}].motivo`, err, { max: 300 });
  });
  if (r.aprobado === true && Array.isArray(r.comprobaciones) && r.comprobaciones.some((c) => c && c.ok === false)) {
    err('aprobado', 'no puede estar aprobado con comprobaciones fallidas');
  }
  return fin();
}

// ── resultado.json (ceo) ──────────────────────────────────────────────────────

export function validarResultado(r) {
  const { err, fin } = nuevo();
  if (!esObjeto(r)) {
    err('', 'debe ser un objeto');
    return fin();
  }
  soloCampos(r, '', ['estado', 'tipo', 'resumen', 'advertencias'], err);
  if (!['listo', 'error'].includes(r.estado)) err('estado', 'debe ser "listo" o "error"');
  if (!TIPOS_RESULTADO.includes(r.tipo)) err('tipo', `debe ser uno de: ${TIPOS_RESULTADO.join(', ')}`);
  texto(r.resumen, 'resumen', err, { max: 280 });
  listaTextos(r.advertencias, 'advertencias', err);
  return fin();
}

/** Archivo de la misión → validador (los que necesitan otros archivos los recibe validar.mjs). */
export const VALIDADORES = Object.freeze({
  'pedido.json': validarPedido,
  'plan.json': validarPlan,
  'investigacion.json': validarInvestigacion,
  'finanzas.json': validarFinanzasForma,
  'brief.json': validarBrief,
  'guion.json': validarGuion,
  'revision.json': validarRevision,
  'resultado.json': validarResultado
});

export const MAX_PRODUCTO = 40;

const sinTildes = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ]+/g, ' ').trim();

/** ¿`t` nombra el precio exacto? «149», «149,00» o «149.90» sí; «1490» o «14,9» no. */
function mencionaPrecio(t, precio) {
  if (typeof t !== 'string' || typeof precio !== 'number' || !(precio > 0)) return false;
  const [entero, dec] = precio.toFixed(2).split('.');
  const numero = dec === '00' ? `${entero}(?:[.,]00?)?` : `${entero}[.,]${dec.replace(/0$/, '')}0?`;
  return new RegExp(`(?<![\\d.,])${numero}(?![\\d]|[.,]\\d)`).test(t);
}

/**
 * Textos del brief que se ven bien en la landing y el video. No es parte de
 * validarBrief: las herramientas que dibujan siguen aceptando briefs viejos; esto
 * lo revisa validar.mjs, que es lo que corre el agente al escribir el brief.
 */
export function revisarTextosBrief(b) {
  const { err, fin } = nuevo();
  if (!esObjeto(b)) return fin();
  if (typeof b.producto === 'string' && b.producto.trim().length > MAX_PRODUCTO) {
    err('producto', `máximo ${MAX_PRODUCTO} caracteres (tiene ${b.producto.trim().length}); deja el detalle para los beneficios`);
  }
  // El precio va en la etiqueta de la landing y en el cierre del video: no en el mensaje.
  if (mencionaPrecio(b.mensaje_principal, b.precio_aprobado)) {
    err('mensaje_principal', `no repitas el precio (${b.precio_aprobado}): la etiqueta de la landing y el cierre del video ya lo muestran`);
  }
  // La sección «Nuestra oferta» va debajo de los beneficios: si los repite, sobra.
  if (typeof b.oferta === 'string' && Array.isArray(b.beneficios)) {
    const oferta = ` ${sinTildes(b.oferta)} `;
    const repetidos = b.beneficios.filter((x) => typeof x === 'string' && sinTildes(x) && oferta.includes(` ${sinTildes(x)} `));
    if (repetidos.length >= 2) {
      err('oferta', `repite los beneficios (${repetidos.map((x) => `«${x}»`).join(', ')}); di qué se ofrece: precio, plazo, regalo o condición`);
    }
  }
  return fin();
}


export const MAX_TEXTO_ESCENA = 40;
const RE_EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{20E3}]/u;

/**
 * Textos del guion que entran en el video. Igual que revisarTextosBrief, no es
 * parte de validarGuion: video.mjs sigue aceptando guiones viejos (los achica o
 * los corta con "…"); esto lo revisa validar.mjs, que corre quien escribe el guion.
 * - Escena: 2 líneas de unos 20 caracteres con la letra condensada → 40 caracteres.
 * - Sin emojis: la fuente no los tiene y video.mjs los borra.
 * - Sin el precio: el cierre ya lo muestra en la etiqueta.
 */
export function revisarTextosGuion(g, brief) {
  const { err, fin } = nuevo();
  if (!esObjeto(g)) return fin();
  const precio = esObjeto(brief) ? brief.precio_aprobado : undefined;
  const revisar = (t, campo, { max } = {}) => {
    if (typeof t !== 'string') return;
    const largo = [...t.trim()].length;
    if (max && largo > max) err(campo, `máximo ${max} caracteres (tiene ${largo}): en el video entran 2 líneas de unos 20`);
    if (RE_EMOJI.test(t)) err(campo, 'sin emojis: la fuente del video no los tiene y se borran');
    if (mencionaPrecio(t, precio)) err(campo, `no repitas el precio (${precio}): el cierre ya lo muestra en la etiqueta`);
  };
  if (Array.isArray(g.escenas)) {
    g.escenas.forEach((e, i) => {
      if (esObjeto(e)) revisar(e.texto, `escenas[${i}].texto`, { max: MAX_TEXTO_ESCENA });
    });
  }
  if (esObjeto(g.cierre)) revisar(g.cierre.texto, 'cierre.texto');
  return fin();
}
