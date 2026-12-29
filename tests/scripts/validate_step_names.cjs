#!/usr/bin/env node
'use strict';

// Naming a block step does not fill its empty condition.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../js/databaseobject.js'), 'utf8');
const sandbox = { C8O: { dbo: {} } };
const start = source.indexOf('C8O.dbo.setName = ');
vm.runInNewContext(source.slice(start, source.indexOf('C8O.dbo.instantiateForCreate = ', start)), sandbox);
const dbo = sandbox.C8O.dbo;

// setName as BlockStep.onBeanNameChanged does it: a condition the old name starts with becomes the new name
function block(name, condition) {
  return {
    getCondition: () => condition, setCondition: value => { condition = value; },
    setName(value) { if (name.startsWith(condition.trim())) { condition = value; } name = value; }, getName: () => name
  };
}

test('an empty condition stays empty when the step is named', () => {
  const iterator = block('Iterator', '');
  dbo.setName(iterator, 'Rows');
  assert.equal(iterator.getName(), 'Rows');
  assert.equal(iterator.getCondition(), '');
  const blank = block('IfStep', ' ');
  dbo.setName(blank, 'Guard');
  assert.equal(blank.getCondition(), ' ');
  const same = block('done', 'done');
  dbo.setName(same, 'ready');
  assert.equal(same.getCondition(), 'ready', 'a condition that follows the name still does');
  const test = block('IfStep', 'rows.length > 0');
  dbo.setName(test, 'HasRows');
  assert.equal(test.getCondition(), 'rows.length > 0');
});

test('a rename made by the engine keeps the empty condition and its answer', () => {
  const iterator = block('Iterator', '');
  assert.equal(dbo.keepEmptyCondition(iterator, () => { iterator.setName('Rows'); return 'done'; }), 'done');
  assert.equal(iterator.getCondition(), '');
  assert.equal(dbo.keepEmptyCondition({}, () => 'other'), 'other');
});

test('the edits name an object through this function', () => {
  assert.match(source.slice(source.indexOf('C8O.dbo.applyPropertyUpdates = ')), /C8O\.dbo\.setName\(dbo, compiledValue\)/);
  const batch = fs.readFileSync(path.join(__dirname, '../../js/databaseobject_batch.js'), 'utf8');
  assert.match(batch, /C8O\.dbo\.setName\(dbo, name\)/);
  const ops = fs.readFileSync(path.join(__dirname, '../../js/databaseobject_ops.js'), 'utf8');
  assert.match(ops, /keepEmptyCondition\(dbo, function \(\) \{\s*return changeBeanNameMethod\.invoke/);
});
