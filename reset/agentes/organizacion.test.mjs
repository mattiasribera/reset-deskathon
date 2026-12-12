import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { IDENTIDADES } from '../contratos/esquemas.mjs';

test('cada identidad del contrato tiene una entrada coherente y sus instrucciones', () => {
  const ruta = new URL('./organizacion.json', import.meta.url);
  const { identidades } = JSON.parse(readFileSync(ruta, 'utf8'));
  assert.deepEqual(identidades.map(({ id }) => id).sort(), Object.keys(IDENTIDADES).sort());

  for (const identidad of identidades) {
    const { id, director, proveedor, instrucciones, rol_hive } = identidad;
    const contrato = IDENTIDADES[id];
    for (const [campo, valor] of Object.entries(contrato)) {
      assert.deepEqual(identidad[campo], valor, `${id}: ${campo} debe coincidir con IDENTIDADES`);
    }

    assert.equal(director, contrato.rol === 'jefe', `${id}: director`);
    assert.equal(proveedor, 'opencode', `${id}: proveedor`);
    assert.equal(instrucciones, `reset/agentes/${id}.md`, `${id}: ruta de instrucciones`);
    assert.ok(rol_hive.includes(instrucciones), `${id}: rol_hive debe apuntar a sus instrucciones`);
    assert.ok(readFileSync(new URL(`./${id}.md`, ruta), 'utf8').trim(), `${id}: instrucciones vacías`);
  }
});

test('las herramientas del contrato son las que autoriza el archivo de cada agente', () => {
  for (const [id, { herramientas }] of Object.entries(IDENTIDADES)) {
    const texto = readFileSync(new URL(`./${id}.md`, import.meta.url), 'utf8');
    const linea = texto.split('\n').find((l) => /^En los eventos, tu `agente` es/.test(l));
    assert.ok(linea, `${id}: falta la línea de herramientas`);
    const frase = linea.split(/Herramientas[^:]*:/)[1].split(/\.(\s|$)/)[0];
    const enArchivo = [...frase.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort();
    assert.deepEqual([...herramientas].sort(), enArchivo, `${id}: herramientas del contrato y del archivo`);
  }
});

test('GOD, Mercado, Tecnología y Creatividad tienen internet; Finanzas no', () => {
  const { identidades } = JSON.parse(readFileSync(new URL('./organizacion.json', import.meta.url), 'utf8'));
  const conWeb = new Set(['inteligencia-de-mercado', 'tecnologia', 'produccion-creativa']);
  for (const i of identidades) {
    // Finance computes with finanzas.mjs from the market evidence, so its numbers
    // keep one traceable source. GOD reads the web only to understand the business.
    assert.equal(i.acceso_web === true, i.rol === 'god' || conWeb.has(i.dept_hive), `${i.id}: acceso_web`);
  }
  assert.equal(identidades.find((i) => i.id === 'investigador-mercado').acceso_web, true);
});
