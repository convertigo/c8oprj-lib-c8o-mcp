#!/usr/bin/env node
'use strict';

// project-list-symbols lists a .secret symbol by name and tells whether it is set, with or without includeValues.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../js/tools_project_list_symbols.js'), 'utf8');
const between = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));

function entryOf(name, value, includeFullValues) {
  const list = [];
  const sandbox = {
    includeFullValues, filterText: '', symbolsList: { add: e => list.push(e) }, seenKeys: { contains: () => false, add: () => {} },
    LinkedHashMap: function () { this.put = (k, v) => { this[k] = v; }; }, java: { lang: { Boolean: { valueOf: v => v } } }
  };
  vm.runInNewContext(between('function trimmed(value)', 'function hasKey(') + between('// A symbol whose name ends in .secret', 'var symbolsList')
    + between('function addSymbol(', 'function loadProperties(') + `;addSymbol('', ${JSON.stringify(name)}, 'global', 'resolved', ${JSON.stringify(value)}, 'f');`, sandbox);
  return list[0];
}

test('a .secret symbol only tells that it is set', () => {
  for (const full of [true, false]) {
    const entry = entryOf('App.reader.password.secret', 'abcdefghij', full);
    assert.equal(entry.value, '');
    assert.equal(entry.valuePreview, '****');
    assert.equal(entry.hasValue, true);
  }
  assert.equal(entryOf('App.reader.password.secret', '', true).hasValue, false);
});

test('other symbols keep their behaviour', () => {
  assert.equal(entryOf('App.url', 'abcdefghij', true).value, 'abcdefghij');
  assert.equal(entryOf('App.url', 'abcdefghij', false).valuePreview, 'ab****ij');
});
