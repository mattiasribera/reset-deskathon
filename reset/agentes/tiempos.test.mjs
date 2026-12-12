import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Deterministic lint of the prompts that set the mission's critical path. Mission
// trb_xv6lm3wrmy (42 min) lost ~5 min to a second Finance pass after the market
// research arrived and ~8 min to Technology running its supports one after another.

function instrucciones(id) {
  return readFileSync(new URL(`./${id}.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
}

function seccion(texto, titulo) {
  const inicio = texto.indexOf(titulo);
  assert.ok(inicio >= 0, `missing section: ${titulo}`);
  const resto = texto.slice(inicio + titulo.length);
  const fin = resto.search(/\n## /);
  return fin < 0 ? resto : resto.slice(0, fin);
}

test('GOD tells Finance as soon as the market research is ready, without waiting for its report', () => {
  const god = instrucciones('god');
  assert.match(god, /INVESTIGACION_LISTA t2/);
  assert.match(god, /Finanzas todavía no reportó/);
});

test('Finance switches to the market price on INVESTIGACION_LISTA and never writes the brief by rule once the research validates', () => {
  const finanzas = instrucciones('jefe-finanzas');
  const lista = seccion(finanzas, '## `TASK_REQUEST` de GOD con asunto `INVESTIGACION_LISTA t2`');
  assert.match(lista, /CRITERIO: mercado/);
  assert.match(finanzas, /Nunca escribes `brief\.json` con `origen_precio: regla` si `investigacion\.json` ya pasa `validar\.mjs`/);
});

test('Technology asks its specification supports in the same turn as the architect', () => {
  const tecnologia = instrucciones('jefe-tecnologia');
  const pedido = seccion(tecnologia, '## `TASK_REQUEST` de GOD');
  assert.match(pedido, /en el mismo turno/);
  for (const id of ['arquitecto-web', 'redactor-web-seo', 'especialista-integraciones']) assert.ok(pedido.includes(`\`${id}\``), id);
});

test('Technology runs code review and QA in parallel on the same version', () => {
  const ciclo = seccion(instrucciones('jefe-tecnologia'), '## Ciclo de la landing');
  assert.match(ciclo, /`revisor-codigo` y `qa-web` en paralelo/);
  assert.doesNotMatch(ciclo, /`arquitecto-web` → `generador-landing` → `revisor-codigo` → `qa-web`/);
});

test('GOD has internet only to understand the business, not to replace Market', () => {
  const { identidades } = JSON.parse(readFileSync(new URL('./organizacion.json', import.meta.url), 'utf8'));
  assert.equal(identidades.find(({ id }) => id === 'god').acceso_web, true);
  assert.match(instrucciones('god'), /Tienes internet/);
  assert.match(instrucciones('god'), /la investigación de competidores es de Mercado/);
});
