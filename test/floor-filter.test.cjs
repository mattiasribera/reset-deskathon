'use strict';

/** A department opens its own office: the floor shows the CEO plus the
 *  department's members, and the whole company when no department is open. */

const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

const { visibleOnFloor } = loadTs('src/renderer/src/scene/office/floorFilter.ts');

const membership = { cfo: 'finance', analyst: 'finance', dev: 'technology' };
const agents = [
  { id: 'god', isGod: true },
  { id: 'cfo' },
  { id: 'analyst' },
  { id: 'dev' },
  { id: 'loner' }
];
const ids = (deptId) => agents.filter((a) => visibleOnFloor(a, deptId, membership)).map((a) => a.id);

test('no open department → every agent is on the floor', () => {
  assert.deepEqual(ids(null), ['god', 'cfo', 'analyst', 'dev', 'loner']);
});

test('open department → only the CEO and that department\'s members', () => {
  assert.deepEqual(ids('finance'), ['god', 'cfo', 'analyst']);
  assert.deepEqual(ids('technology'), ['god', 'dev']);
});

test('department with no members → only the CEO', () => {
  assert.deepEqual(ids('audit-risk'), ['god']);
});
