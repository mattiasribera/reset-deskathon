import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Deterministic lint of the jefe prompts: a specialist the request explicitly asks for
// must have a reachable trigger in its jefe's instructions (mission trb_katvmsnas2 never
// convoked analista-resenas, guionista, redactor-web-seo or especialista-integraciones).

const { identidades } = JSON.parse(readFileSync(new URL('./organizacion.json', import.meta.url), 'utf8'));
const jefes = identidades.filter(({ rol }) => rol === 'jefe');

function instrucciones(id) {
  return readFileSync(new URL(`./${id}.md`, import.meta.url), 'utf8');
}

function lineasCon(texto, marca) {
  return texto.split(/\r?\n/).filter((linea) => linea.includes(marca));
}

test('el jefe de cada departamento nombra a todos sus especialistas', () => {
  for (const { id, depto } of identidades.filter(({ rol }) => rol === 'especialista')) {
    assert.ok(instrucciones(`jefe-${depto}`).includes(`\`${id}\``), `jefe-${depto}.md no nombra a ${id}`);
  }
});

test('cada jefe obliga a convocar al especialista cuya especialidad nombra el pedido', () => {
  assert.equal(jefes.length, 4);
  for (const { id } of jefes) {
    const texto = instrucciones(id);
    const [regla] = lineasCon(texto, 'Especialidad pedida = convocatoria obligatoria');
    assert.ok(regla, `${id}: falta la regla de especialidad pedida`);
    assert.match(regla, /pedido\.json/, `${id}: la regla debe remitir al pedido`);
    assert.match(regla, /`no requerido` solo vale cuando el pedido no la menciona/, `${id}: la regla debe acotar "no requerido"`);
  }
});

test('Mercado convoca reseñas cuando el pedido las nombra, sin corte por minutos', () => {
  const texto = instrucciones('jefe-mercado');
  assert.doesNotMatch(texto, /menos de 5 minutos/);
  const reglas = lineasCon(texto, '`analista-resenas`');
  assert.ok(reglas.some((l) => /reseñas/.test(l) && /opiniones/.test(l) && /obligatori/i.test(l)),
    'jefe-mercado: analista-resenas debe ser obligatorio cuando el pedido nombra reseñas u opiniones');
  assert.ok(reglas.some((l) => /OPINIONES=0/.test(l)), 'jefe-mercado: falta qué hacer si el investigador trae OPINIONES=0');
});

test('Creatividad encarga el guion por lo que pide el pedido, no por la cantidad de fotos', () => {
  const texto = instrucciones('jefe-creatividad');
  const reglas = lineasCon(texto, '`guionista`');
  assert.ok(reglas.some((l) => /guion/.test(l) && /obligatori/i.test(l)), 'jefe-creatividad: falta la regla obligatoria del guionista');
  for (const linea of reglas) {
    assert.doesNotMatch(linea, /solo si hay \d+ o más fotos/, 'jefe-creatividad: el guionista no puede depender solo de las fotos');
  }
  assert.match(texto, /10 y 15 s/);
});

test('Tecnología lee el pedido y tiene disparadores para SEO y WhatsApp', () => {
  const texto = instrucciones('jefe-tecnologia');
  assert.match(texto, /<MISION>\/pedido\.json/);
  assert.ok(lineasCon(texto, '`redactor-web-seo`').some((l) => /SEO/.test(l)), 'jefe-tecnologia: el disparador de redactor-web-seo debe nombrar SEO');
  assert.ok(lineasCon(texto, '`especialista-integraciones`').some((l) => /WhatsApp/.test(l)),
    'jefe-tecnologia: el disparador de especialista-integraciones debe nombrar WhatsApp');
});
