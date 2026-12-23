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
  assert.match(read('js/util.js'), /\n  C8O\.requestable\.guardDataResets\(executionPlan\);\n  C8O\.requestable\.runBefore\(executionPlan\);/);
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
  assert.match(read('js/util.js'), /C8O\.requestable\.guardDataResets = function \(executionPlan\) \{\n[^\n]*\n  C8O\.requestable\._clearNotRun\(\);/);
  // no context (a unit test, a caller outside a sequence): the refusal is the same
  assert.throws(() => requestable({ clients: 1 }).guardDataReset(plan('init_schema')), /empties or drops tables that hold rows/);
});

// requestable-execute {requestable: "X.db.other", before: [{requestable: "X.db.init_schema"}]} replaced the rows with the
// demo rows, with nothing said (trial 5 of 23/12): the guard ran for the target of the call only, and before ran its
// items through their own internal requests. Every reset the call would run is now checked once, before anything runs:
// the target, the transactions a target sequence calls, each before item and what it calls. allowDataReset of the call
// covers its target only.
function app(rowsByTable) {
  const marks = new Map();
  const ctx = { C8O: {}, include() {}, Packages: {}, java: {}, context: { set: (k, v) => marks.set(k, v), remove: k => marks.delete(k) } };
  vm.createContext(ctx);
  vm.runInContext(read('js/util.js'), ctx);
  const R = ctx.C8O.requestable;
  const sql = { init_schema: 'CREATE TABLE IF NOT EXISTS clients (id INT);\n\nDELETE FROM clients;\n\nINSERT INTO clients VALUES (1)',
    list_clients: 'SELECT * FROM clients', delete_client: 'DELETE FROM clients WHERE id = {id}', drop_all: 'DROP SCHEMA PUBLIC CASCADE' };
  const list = items => ({ size: () => items.length, get: i => items[i] });
  const step = (className, extra) => Object.assign({ getClass: () => ({ getName: () => 'com.twinsoft.convertigo.beans.steps.' + className }),
    isEnabled: () => true }, extra);
  const callTx = (source, enabled = true) => step('TransactionStep', { getSourceTransaction: () => source, isEnabled: () => enabled });
  const callSeq = source => step('SequenceStep', { getSourceSequence: () => source });
  const block = children => step('BlockStep', { getSteps: () => list(children) });
  const branch = children => step('IfThenElseStep', { getSteps: () => list([step('ThenStep', { getSteps: () => list(children) })]) });
  const sequences = {
    login: [step('SimpleStep')],
    reset_all: [block([callTx('Atelier.db.list_clients'), callTx('Atelier.db.init_schema')])],
    wrapper: [callSeq('Atelier.reset_all')],
    loop: [callSeq('Atelier.loop')],
    off: [callTx('Atelier.db.init_schema', false)],
    lists: [callTx('Atelier.db.list_clients'), callTx('Atelier.db.delete_client')],
    maybe: [branch([callTx('Atelier.db.init_schema')])],
    twice: [branch([callTx('Atelier.db.init_schema')]), callSeq('Atelier.reset_all')],
    loops: [step('IteratorStep', { getSteps: () => list([callSeq('Atelier.reset_all')]) })]
  };
  const connector = { getTransactionByName: name => (sql[name] ? { getSqlQuery: () => sql[name] } : null) };
  const project = { getConnectorByName: name => (name === 'db' ? connector : null),
    getSequenceByName: name => (sequences[name] ? { getSteps: () => list(sequences[name]) } : null) };
  ctx.Packages.com = { twinsoft: { convertigo: { engine: { Engine: { theApp: { databaseObjectsManager: {
    getOriginalProjectByName: name => (name === 'Atelier' ? project : null) } } } } } } };
  R._countRows = (_connector, tables) => tables.map(table => ({ table, rows: table === '*' ? 0 : (rowsByTable[table] || 0) }));
  return { R, marks };
}
const call = (requestable, extra) => {
  const parts = requestable.split('.');
  return Object.assign({ requestable, project: parts[0], connector: parts.length > 2 ? parts[1] : null, name: parts[parts.length - 1],
    isSequence: parts.length === 2 }, extra);
};

test('a reset in before is refused before anything runs, and allowDataReset of the call does not cover it', () => {
  const { R, marks } = app({ clients: 4 });
  for (const extra of [{}, { allowDataReset: true }]) {
    const plan = call('Atelier.db.list_clients', Object.assign({ before: [{ requestable: 'Atelier.db.init_schema' }] }, extra));
    assert.throws(() => R.guardDataResets(plan), err => {
      assert.match(err.message, /^before\[0\] Atelier\.db\.init_schema empties or drops tables that hold rows: clients \(4 rows\)\./);
      assert.match(err.message, /Nothing was run, Atelier\.db\.list_clients included\./);
      assert.match(err.message, /allowDataReset of the call does not cover before/);
      return true;
    });
    assert.equal(plan.beforeDone, undefined, 'before has not started');
    assert.deepEqual(JSON.parse(marks.get(R.NOT_RUN_KEY)), { kind: 'data_reset', requestable: 'Atelier.db.init_schema',
      tables: ['clients (4 rows)'], before: 0 });
  }
  // a before that resets through a sequence it calls, a sequence written like a transaction
  assert.throws(() => R.guardDataResets(call('Atelier.list', { before: ['Atelier.login', 'Atelier.wrapper'] })),
    /^Error: before\[1\] Atelier\.wrapper calls Atelier\.db\.init_schema, which empties or drops tables that hold rows: clients \(4 rows\)/);
  assert.throws(() => R.guardDataResets(call('Atelier.list', { before: ['Atelier.sequences.reset_all'] })),
    /^Error: before\[0\] Atelier\.sequences\.reset_all calls Atelier\.db\.init_schema/);
});

test('the target of the call: a reset transaction, or a sequence that calls one, runs only with allowDataReset', () => {
  const { R, marks } = app({ clients: 4 });
  assert.throws(() => R.guardDataResets(call('Atelier.db.init_schema')), /^Error: Atelier\.db\.init_schema empties or drops tables that hold rows: clients \(4 rows\)\..*Run it with allowDataReset:true only when the user asked/);
  assert.equal(JSON.parse(marks.get(R.NOT_RUN_KEY)).requestable, 'Atelier.db.init_schema', 'crud-proof matches the mark to what it asked');
  assert.throws(() => R.guardDataResets(call('Atelier.wrapper')), /^Error: Atelier\.wrapper calls Atelier\.db\.init_schema, which empties/);
  assert.deepEqual(JSON.parse(marks.get(R.NOT_RUN_KEY)), { kind: 'data_reset', requestable: 'Atelier.wrapper', tables: ['clients (4 rows)'],
    transaction: 'Atelier.db.init_schema' });
  // a reset the user asked for still runs, the sequence that does it too
  R.guardDataResets(call('Atelier.db.init_schema', { allowDataReset: true }));
  R.guardDataResets(call('Atelier.wrapper', { allowDataReset: true }));
  assert.equal(marks.size, 0, 'a call that runs leaves no mark');
  // what empties nothing, a disabled step, a loop of sequences, an unknown target: nothing refused
  for (const requestable of ['Atelier.db.list_clients', 'Atelier.db.delete_client', 'Atelier.lists', 'Atelier.off', 'Atelier.loop',
    'Atelier.login', 'Atelier.nope', 'Nope.db.x']) {
    assert.doesNotThrow(() => R.guardDataResets(call(requestable, { before: ['Atelier.login', 'Atelier.db.list_clients'] })), requestable);
  }
  // empty tables: the first seed of a new app runs, in before too
  const fresh = app({});
  fresh.R.guardDataResets(call('Atelier.db.list_clients', { before: ['Atelier.db.init_schema'] }));
  // checked once per call: the second configure of a sequence written like a transaction does not check again
  const plan = call('Atelier.db.list_clients');
  R.guardDataResets(plan);
  assert.equal(plan.resetsChecked, true);
});

// A step that runs only under a condition (a branch, a loop) is refused all the same, but the message says "may empty"
// (review of 2a88a5a, 23/12); the same transaction also called unconditionally is said to empty.
test('a reset in a branch or a loop is refused as one that may empty the tables', () => {
  const { R, marks } = app({ clients: 4 });
  for (const requestable of ['Atelier.maybe', 'Atelier.loops']) {
    assert.throws(() => R.guardDataResets(call(requestable)), new RegExp('^Error: ' + requestable.replace('.', '\\.') +
      ' calls Atelier\\.db\\.init_schema in a step that runs under a condition \\(a branch or a loop\\), which may empty or drop tables that hold rows: clients \\(4 rows\\)'));
    assert.equal(JSON.parse(marks.get(R.NOT_RUN_KEY)).conditional, true);
  }
  assert.throws(() => R.guardDataResets(call('Atelier.twice')), /^Error: Atelier\.twice calls Atelier\.db\.init_schema, which empties or drops/);
  assert.throws(() => R.guardDataResets(call('Atelier.list', { before: ['Atelier.maybe'] })), /^Error: before\[0\] Atelier\.maybe calls [^,]*, which may empty/);
  // what the scheduler reads: the SQL only, whatever the rows
  const empty = app({});
  assert.deepEqual(JSON.parse(JSON.stringify(empty.R.resetsBySql({ project: 'Atelier', name: 'maybe', isSequence: true }))),
    [{ requestable: 'Atelier.db.init_schema', tables: ['clients'], conditional: true }]);
  assert.deepEqual(JSON.parse(JSON.stringify(empty.R.resetsBySql({ project: 'Atelier', name: 'lists', isSequence: true }))), []);
});
