// Country table shared by the order endpoint and the landing form.
//   node --test reset/contratos/paises.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import { PAISES, paisDe, validarTelefono, direccionGenerica, columnasPedido } from './paises.mjs';

test('MX phone: 10 digits with or without +52', () => {
  assert.deepEqual(validarTelefono('MX', '55 1234 5678'), { ok: true, e164: '+525512345678' });
  assert.deepEqual(validarTelefono('MX', '+52 55 1234 5678'), { ok: true, e164: '+525512345678' });
  assert.equal(validarTelefono('MX', '7001234').ok, false);
});

test('BO phone: 8 digits with or without +591', () => {
  assert.deepEqual(validarTelefono('BO', '70012345'), { ok: true, e164: '+59170012345' });
  assert.deepEqual(validarTelefono('BO', '+591 700 12345'), { ok: true, e164: '+59170012345' });
  assert.equal(validarTelefono('BO', '5512345678').ok, false);
});

test('phone for an unknown country is rejected with a message', () => {
  const r = validarTelefono('ZZ', '70012345');
  assert.equal(r.ok, false);
  assert.equal(typeof r.mensaje, 'string');
});

test('address fields per country', () => {
  assert.deepEqual(paisDe('MX').campos.map((c) => c.campo), ['calle', 'colonia', 'municipio', 'estado', 'codigo_postal']);
  assert.deepEqual(paisDe('BO').campos.map((c) => c.campo), ['direccion', 'zona', 'ciudad', 'departamento']);
  assert.ok(paisDe('MX').campos.every((c) => c.requerido && c.etiqueta));
  assert.equal(paisDe('ZZ'), null);
  assert.equal(paisDe('mx').codigo, 'MX');
  assert.deepEqual(Object.keys(PAISES).sort(), ['BO', 'MX']);
});

test('generic address maps both countries to the same columns', () => {
  assert.deepEqual(direccionGenerica('MX', { calle: 'Av. Juárez 10', colonia: 'Centro', municipio: 'Cuauhtémoc', estado: 'CDMX', codigo_postal: '06000' }),
    { direccion: 'Av. Juárez 10', zona: 'Centro', ciudad: 'Cuauhtémoc', region: 'CDMX', codigo_postal: '06000' });
  assert.deepEqual(direccionGenerica('BO', { direccion: 'Calle 1', zona: 'Equipetrol', ciudad: 'Santa Cruz', departamento: 'Santa Cruz' }),
    { direccion: 'Calle 1', zona: 'Equipetrol', ciudad: 'Santa Cruz', region: 'Santa Cruz', codigo_postal: '' });
});

test('the sheet header is fixed across countries', () => {
  assert.deepEqual(columnasPedido, ['Fecha', 'Pedido', 'Producto', 'Cantidad', 'Precio unitario', 'Total', 'Moneda', 'Nombre',
    'WhatsApp', 'Correo', 'Dirección', 'Zona', 'Ciudad', 'Región', 'Código postal', 'País', 'Nota', 'Landing', 'Estado']);
});
