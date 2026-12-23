const { guidanceText } = require('../helpers/guide_transport.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// An agent ran init_schema by hand on an app in use to apply a schema change: its seed deleted every row and inserted
// the demo rows again (usage tests 29/10, two runs out of two). requestable-execute now refuses a transaction that
// empties or drops a table holding rows unless allowDataReset is true.

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function requestable(rowsByTable, marks) {
  const ctx = { C8O: {}, include() {}, Packages: {}, java: {} };
  if (marks) {
    ctx.context = { set: (key, value) => marks.set(key, value), remove: key => marks.delete(key) };
  }
  vm.createContext(ctx);
  vm.runInContext(read('js/util.js'), ctx);
  const R = ctx.C8O.requestable;
  const sql = { init_schema: 'CREATE TABLE IF NOT EXISTS t (id INT);\n\nDELETE FROM interventions;\n\nDELETE FROM clients;\n\nINSERT INTO clients (nom) VALUES (\'a\')',
    delete_one: 'DELETE FROM clients WHERE id = {id}', alter: 'ALTER TABLE interventions ADD COLUMN p VARCHAR(10)' };
  const connector = { getTransactionByName: name => ({ getSqlQuery: () => sql[name] }) };
  ctx.Packages.com = { twinsoft: { convertigo: { engine: { Engine: { theApp: { databaseObjectsManager: {
    getOriginalProjectByName: () => ({ getConnectorByName: () => connector }) } } } } } } };
  R._countRows = (_connector, tables) => tables.map(table => ({ table, rows: rowsByTable[table] || 0 }));
  return R;
}

const plan = (name, extra) => Object.assign({ requestable: 'Atelier.Atelierdb.' + name, project: 'Atelier', connector: 'Atelierdb', name }, extra);

test('the tables a SQL text empties or drops', () => {
  const R = requestable({});
  assert.deepEqual(JSON.parse(JSON.stringify(R.resetTables('DELETE FROM a; DELETE FROM b WHERE id = 1; TRUNCATE TABLE c;\n drop table if exists "PUBLIC"."D"; -- DELETE FROM e\nDROP SCHEMA PUBLIC CASCADE'))),
    ['a', 'c', 'D', '*']);
  assert.deepEqual(JSON.parse(JSON.stringify(R.resetTables('UPDATE a SET x = 1; INSERT INTO a VALUES (1); ALTER TABLE a ADD COLUMN y INT'))), []);
});

test('a reset of tables holding rows is refused unless allowDataReset, a reset of empty tables runs', () => {
  const R = requestable({ interventions: 5, clients: 3 });
  assert.throws(() => R.guardDataReset(plan('init_schema')),
    /Atelier\.Atelierdb\.init_schema empties or drops tables that hold rows: interventions \(5 rows\), clients \(3 rows\)\..*upsert-crud.*allowDataReset:true/);
  assert.doesNotThrow(() => R.guardDataReset(plan('init_schema', { allowDataReset: true })));
  assert.doesNotThrow(() => R.guardDataReset(plan('delete_one')));
  assert.doesNotThrow(() => R.guardDataReset(plan('alter')));
  assert.doesNotThrow(() => requestable({}).guardDataReset(plan('init_schema')), 'a fresh database is seeded as before');
});

test('requestable-execute takes allowDataReset, and upsert-crud passes it only for its own seed', () => {
  const yaml = read('_c8oProject/sequences/tools_requestable_execute.yaml');
  assert.match(yaml, /↓allowDataReset \[variables\.RequestableVariable-\d+\]: \n/);
  assert.match(yaml, /allowDataReset: allowResetFlag === true,/);
  assert.match(read('js/util.js'), /C8O\.requestable\.guardDataReset\(executionPlan\);\n\s*txStep\.setSourceTransaction/);
  const backend = read('js/crud_backend.js');
  assert.match(backend, /\{ recordSchema: true, allowDataReset: !existingDatabase\.keep \}/);
  assert.match(backend, /if \(spec\.entities\.length && !existingDatabase\.keep\) \{\n\s*ctx\.requestablePayload\([^\n]*\{ allowDataReset: true \}\);/);
});

// Asked to get the cents of one row back, an agent deleted the table and inserted the demo rows again, with
// allowDataReset:true on its first call (usage tests 29/10, S2 replay): the flag's description is what it reads then.
test('the reset flag says a fix of values is an UPDATE, not a reset', () => {
  const schema = read('js/schema_overrides.js');
  const yaml = read('_c8oProject/sequences/tools_requestable_execute.yaml');
  for (const text of [schema, yaml]) {
    assert.match(text, /Set true only when the user's own words ask to empty or reset the data[^\n]*UPDATE the rows concerned/);
  }
  assert.match(guidanceText('resources/convertigo_crud_edit_fastpath.md'), /fixed with an UPDATE of the rows concerned/);
});

// crud-proof counted the refusal of init_schema on an app with rows as a missing proof (trial 4 of 23/12). The guard now
// leaves a mark in the context of the call, which the engine copies into the error document: crud-proof reads the
// mark, not the text, and shows the transaction as not run.
test('the refusal leaves its mark in the context of the call, and only the refusal does', () => {
  const marks = new Map();
  const R = requestable({ interventions: 5, clients: 3 }, marks);
  assert.equal(R.NOT_RUN_KEY, 'lib_ConvertigoMCP.notRun');
  assert.throws(() => R.guardDataReset(plan('init_schema')));
  assert.deepEqual(JSON.parse(marks.get(R.NOT_RUN_KEY)), { kind: 'data_reset', requestable: 'Atelier.Atelierdb.init_schema',
    tables: ['interventions (5 rows)', 'clients (3 rows)'] });
  R._clearNotRun();
  assert.equal(marks.has(R.NOT_RUN_KEY), false, 'the next call of the same context starts without it');
  R.guardDataReset(plan('init_schema', { allowDataReset: true }));
  R.guardDataReset(plan('delete_one'));
  requestable({}, marks).guardDataReset(plan('init_schema'));
  assert.equal(marks.size, 0, 'no mark when it runs');
  assert.match(read('js/util.js'), /C8O\.requestable\.runBefore\(executionPlan\);\n[^\n]*\n  C8O\.requestable\._clearNotRun\(\);/);
  // no context (a unit test, a caller outside a sequence): the refusal is the same
  assert.throws(() => requestable({ clients: 1 }).guardDataReset(plan('init_schema')), /empties or drops tables that hold rows/);
});
