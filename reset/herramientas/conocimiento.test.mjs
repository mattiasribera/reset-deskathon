// Pruebas de plan.mjs (plan versionado) y conocimiento.mjs (memoria corporativa).
//   node --test "reset/**/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { registrar, leerVersiones } from './plan.mjs';
import { leerZip } from './zip.mjs';
import { crear, exportar, init, leer, leerFrontmatter } from './conocimiento.mjs';
import { MAX_VERSIONES_PLAN } from '../contratos/esquemas.mjs';

const HERR = path.dirname(fileURLToPath(import.meta.url));
const EMP = 'emp_prueba0001';

function entorno() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-'));
  const misiones = path.join(raiz, 'misiones');
  const empresas = path.join(raiz, 'empresas');
  fs.mkdirSync(misiones);
  const mision = path.join(misiones, 'trb_prueba0001');
  fs.mkdirSync(mision);
  fs.writeFileSync(path.join(mision, 'pedido.json'), JSON.stringify({
    pedido: 'Prepara una campaña comercial',
    negocio: { nombre: 'Perfumes de prueba', sector: 'Perfumería', pais: 'BO', mercado: 'Santa Cruz', moneda: 'BOB', producto: 'Perfume de 50 ml' },
    finanzas: { costo_unitario: 60, otros_costos_unitarios: 25, presupuesto_marketing: 1000, margen_objetivo: 0.4 },
    recursos: []
  }));
  return { raiz, mision, env: { ...process.env, RESET_MISIONES: misiones, RESET_EMPRESAS: empresas } };
}

function km(env, ...args) {
  return spawnSync(process.execPath, [path.join(HERR, 'conocimiento.mjs'), ...args], { encoding: 'utf8', env });
}

const planV1 = () => ({
  motivo: 'Plan inicial: mercado y finanzas',
  acciones: [
    { accion: 'DELEGATE_PARALLEL', destino: 'jefe-mercado', tarea: 't1' },
    { accion: 'DELEGATE_PARALLEL', destino: 'jefe-finanzas', tarea: 't2' }
  ],
  tareas: [
    { id: 't1', agente: 'investigador-mercado', objetivo: 'Competencia', dependencias: [], herramientas: ['websearch', 'webfetch'], entregable: 'investigacion.json' },
    { id: 't2', agente: 'especialista-precios', objetivo: 'Precio', dependencias: ['t1'], herramientas: ['finanzas.mjs'], entregable: 'finanzas.json' }
  ]
});

// ── plan.mjs ──
test('plan: registra versiones sin sobrescribir y deja plan.json en la última', () => {
  const { mision } = entorno();
  assert.equal(registrar(mision, planV1()).version, 1);
  const v2 = { motivo: 'REPLAN: no viable al precio de la competencia', basado_en: [2], acciones: [{ accion: 'REPLAN' }, { accion: 'CANCEL_TASK', tarea: 't2' }, { accion: 'DELEGATE', destino: 'jefe-mercado', tarea: 't3' }], tareas: [{ id: 't3', agente: 'investigador-mercado', objetivo: 'Competencia premium', dependencias: ['t1'], herramientas: ['websearch'], entregable: 'investigacion.json' }] };
  assert.equal(registrar(mision, v2).version, 2);
  const vs = leerVersiones(mision);
  assert.deepEqual(vs.map((v) => v.version), [1, 2]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(mision, 'plan.json'), 'utf8')).version, 2);
  const eventos = fs.readFileSync(path.join(mision, 'eventos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.match(eventos.at(-1).mensaje, /^Plan v2: REPLAN/);
  assert.equal(eventos.at(-1).identidad, 'god');
  // validar.mjs acepta plan.json v2 (con dependencias a la v1)
  const v = spawnSync(process.execPath, [path.join(HERR, 'validar.mjs'), mision, 'plan.json'], { encoding: 'utf8', env: { ...process.env, RESET_MISIONES: '' } });
  assert.equal(v.status, 0, v.stderr);
});

test('plan: rechaza un plan inválido y respeta el tope de versiones', () => {
  const { mision } = entorno();
  const malo = planV1();
  malo.acciones[0].destino = 'investigador-mercado';
  assert.throws(() => registrar(mision, malo), /solo delega a jefes/);
  assert.equal(leerVersiones(mision).length, 0);
  registrar(mision, planV1());
  for (let i = 2; i <= MAX_VERSIONES_PLAN; i++) registrar(mision, { motivo: `v${i}`, acciones: [{ accion: 'WAIT' }], tareas: [] });
  assert.throws(() => registrar(mision, { motivo: 'una más', acciones: [{ accion: 'WAIT' }], tareas: [] }), /tope/);
});

// ── conocimiento.mjs ──
test('conocimiento: init crea el vault con perfil y solicitud', () => {
  const { mision, env, raiz } = entorno();
  const r = km(env, 'init', EMP, '--desde', mision);
  assert.equal(r.status, 0, r.stderr);
  const vault = path.join(raiz, 'empresas', EMP, 'vault');
  for (const f of ['LEEME.md', 'INDEX.md', '00_empresa/perfil.md', '05_misiones/trb_prueba0001/solicitud.md']) assert.ok(fs.existsSync(path.join(vault, f)), f);
});

test('conocimiento: permisos por rol y por departamento', () => {
  const { mision, env } = entorno();
  km(env, 'init', EMP, '--desde', mision);
  const ok = km(env, 'crear', EMP, '--agente', 'investigador-mercado', '--tipo', 'investigacion', '--titulo', 'Precios de perfumes en Santa Cruz', '--texto', 'La Tienda B vende el perfume de 50 ml a 150 BOB.', '--mision', mision, '--fuentes', 'https://example.com/b');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /02_departamentos\/mercado\/investigaciones\//);
  assert.equal(km(env, 'crear', EMP, '--agente', 'investigador-mercado', '--tipo', 'decision', '--titulo', 'x', '--texto', 'x', '--mision', mision).status, 1);
  assert.equal(km(env, 'crear', EMP, '--agente', 'jefe-finanzas', '--tipo', 'mision', '--titulo', 'x', '--texto', 'x', '--mision', mision).status, 1);
  assert.equal(km(env, 'crear', EMP, '--agente', 'intruso', '--tipo', 'fuente', '--titulo', 'x', '--texto', 'x', '--mision', mision).status, 1);
  const decision = km(env, 'crear', EMP, '--agente', 'jefe-finanzas', '--tipo', 'decision', '--titulo', 'Precio aprobado 149 BOB', '--texto', 'Aprobado.', '--mision', mision);
  assert.match(decision.stdout, /02_departamentos\/finanzas\/decisiones\//);
});

test('conocimiento: analista-costos puede escribir investigaciones en Finanzas y los informes quedan reservados al jefe', () => {
  const { mision, env } = entorno();
  init(EMP, mision, env);
  const opciones = {
    agente: 'analista-costos', titulo: 'Costos y faltantes', texto: 'Falta confirmar el costo de envío.', mision
  };
  const ruta = crear(EMP, { ...opciones, tipo: 'investigacion' }, env);
  assert.match(ruta, /^02_departamentos\/finanzas\/investigaciones\/[^/]+\.md$/);
  const { meta } = leerFrontmatter(leer(EMP, ruta, env));
  assert.equal(meta.agent_id, 'analista-costos');
  assert.equal(meta.department_id, 'finanzas');
  assert.equal(meta.type, 'investigacion');

  assert.throws(() => crear(EMP, { ...opciones, tipo: 'informe' }, env), /los informes de departamento los escribe el jefe/);
});

test('conocimiento: no sobrescribe, rechaza secretos, rutas con .. y archivos fuera de la misión', () => {
  const { mision, env, raiz } = entorno();
  km(env, 'init', EMP, '--desde', mision);
  const a = km(env, 'crear', EMP, '--agente', 'jefe-mercado', '--tipo', 'informe', '--titulo', 'Mismo título', '--texto', 'uno', '--mision', mision);
  const b = km(env, 'crear', EMP, '--agente', 'jefe-mercado', '--tipo', 'informe', '--titulo', 'Mismo título', '--texto', 'dos', '--mision', mision);
  assert.notEqual(a.stdout, b.stdout);
  assert.equal(km(env, 'crear', EMP, '--agente', 'jefe-mercado', '--tipo', 'informe', '--titulo', 'x', '--texto', 'clave sk-abcdefghijklmnopqrstuvwxyz', '--mision', mision).status, 1);
  assert.equal(km(env, 'leer', EMP, '../../../etc/passwd').status, 1);
  const fuera = path.join(raiz, 'fuera.md');
  fs.writeFileSync(fuera, 'secreto del servidor');
  assert.equal(km(env, 'crear', EMP, '--agente', 'jefe-mercado', '--tipo', 'informe', '--titulo', 'x', '--archivo', fuera, '--mision', mision).status, 1);
  fs.writeFileSync(path.join(mision, 'borrador.md'), 'Borrador permitido');
  assert.equal(km(env, 'crear', EMP, '--agente', 'jefe-mercado', '--tipo', 'informe', '--titulo', 'Desde borrador', '--archivo', 'borrador.md', '--mision', mision).status, 0);
});

test('conocimiento: Finanzas encuentra la investigación de Mercado (memoria compartida)', () => {
  const { mision, env } = entorno();
  km(env, 'init', EMP, '--desde', mision);
  km(env, 'crear', EMP, '--agente', 'investigador-mercado', '--tipo', 'investigacion', '--titulo', 'Competencia de perfumes en Santa Cruz', '--texto', 'Tres tiendas venden perfume de 50 ml entre 120 y 189 BOB.', '--mision', mision, '--fuentes', 'https://example.com/a');
  const ctx = km(env, 'contexto', EMP, '--agente', 'especialista-precios', '--mision', mision);
  assert.equal(ctx.status, 0, ctx.stderr);
  assert.match(ctx.stdout, /otros departamentos/);
  assert.match(ctx.stdout, /Competencia de perfumes/);
  const b = km(env, 'buscar', EMP, 'precio perfume santa cruz');
  assert.match(b.stdout, /02_departamentos\/mercado\/investigaciones/);
});

test('conocimiento: exportar arma un ZIP válido con vault, bitácora, planes, entregables y sin secretos', () => {
  const { mision, env, raiz } = entorno();
  km(env, 'init', EMP, '--desde', mision);
  registrar(mision, planV1());
  km(env, 'crear', EMP, '--agente', 'investigador-mercado', '--tipo', 'investigacion', '--titulo', 'Competencia', '--texto', 'Datos con fuente.', '--mision', mision, '--fuentes', 'https://example.com/a');
  fs.writeFileSync(path.join(mision, 'finanzas.json'), '{"viable":true}');
  fs.mkdirSync(path.join(mision, 'landing'));
  fs.writeFileSync(path.join(mision, 'landing', 'index.html'), '<!doctype html><title>x</title>');
  // un archivo con secreto metido a mano en el vault no debe exportarse
  fs.writeFileSync(path.join(raiz, 'empresas', EMP, 'vault', 'colado.md'), 'WEB_TOKEN=abc');
  const r = km(env, 'exportar', EMP, mision);
  assert.equal(r.status, 0, r.stderr);
  const entradas = leerZip(fs.readFileSync(path.join(mision, 'conocimiento.zip')));
  const nombres = entradas.map((e) => e.nombre);
  for (const n of ['INDEX.md', 'LEEME.md', 'MANIFEST.md', 'LEEME_OBSIDIAN.md', '05_misiones/trb_prueba0001/bitacora.md', '05_misiones/trb_prueba0001/planes.md', '06_entregables/trb_prueba0001/finanzas.json', '06_entregables/trb_prueba0001/landing/index.html', '06_entregables/trb_prueba0001/planes/plan-v1.json']) {
    assert.ok(nombres.includes(`${EMP}/${n}`), n);
  }
  assert.ok(!nombres.some((n) => n.endsWith('colado.md')));
  const manifest = entradas.find((e) => e.nombre.endsWith('MANIFEST.md')).datos.toString('utf8');
  assert.match(manifest, /colado\.md \(parece contener un secreto\)/);
  const planes = entradas.find((e) => e.nombre.endsWith('planes.md')).datos.toString('utf8');
  assert.match(planes, /Versión 1/);
  const { meta } = leerFrontmatter(entradas.find((e) => e.nombre.endsWith('bitacora.md')).datos.toString('utf8'));
  assert.equal(meta.mission_id, 'trb_prueba0001');
});

test('conocimiento: exportar incluye el informe si existe y filtra credenciales escapadas en Markdown', (t) => {
  const { raiz, mision, env } = entorno();
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  init(EMP, mision, env);
  const exportarZip = () => {
    exportar(EMP, mision, 'conocimiento.zip', env);
    return leerZip(fs.readFileSync(path.join(mision, 'conocimiento.zip')));
  };
  assert.ok(!exportarZip().some((e) => e.nombre.endsWith('/informe.md')));

  const informe = '# Tu plan de acción\n\nPrecio recomendado para la prueba — Bs 189.\n';
  fs.writeFileSync(path.join(mision, 'informe.md'), informe);
  const entrada = exportarZip().find((e) => e.nombre === `${EMP}/06_entregables/trb_prueba0001/informe.md`);
  assert.equal(entrada?.datos.toString('utf8'), informe);

  fs.writeFileSync(path.join(mision, 'informe.md'), 'WEB\\_TOKEN=valor-de-prueba');
  const entradas = exportarZip();
  assert.ok(!entradas.some((e) => e.nombre.endsWith('/informe.md')));
  const manifest = entradas.find((e) => e.nombre.endsWith('MANIFEST.md')).datos.toString('utf8');
  assert.match(manifest, /informe\.md \(parece contener un secreto\)/);
});

test('conocimiento: empresa_id inválido o de otra raíz se rechaza', () => {
  const { env } = entorno();
  assert.equal(km(env, 'buscar', '../emp', 'x').status, 1);
  assert.equal(km(env, 'buscar', 'emp_noexiste01', 'x').status, 1);
});
