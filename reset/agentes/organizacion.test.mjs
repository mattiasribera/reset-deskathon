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
