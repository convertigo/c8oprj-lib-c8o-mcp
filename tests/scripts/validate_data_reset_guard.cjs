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

// The forms the guard let through (issue 22): each one empties or drops the table on the databases that have it.
const RESET_FORMS = [
  ['DELETE FROM `contact`', ['contact']], ['DELETE FROM `app`.`contact`;', ['contact']],
  ['DELETE FROM [dbo].[contact]', ['contact']], ['DELETE FROM [my contacts]', ['my contacts']], ['DELETE FROM app . contact', ['contact']],
  ['TRUNCATE contact', ['contact']], ['truncate contact RESTART IDENTITY CASCADE', ['contact']], ['TRUNCATE TABLE a, "b", app.c', ['a', 'b', 'c']],
  ['DELETE FROM contact c', ['contact']], ['DELETE FROM contact AS c', ['contact']], ['DELETE contact', ['contact']],
  ['DROP TABLE a, b', ['a', 'b']], ['DROP TABLE IF EXISTS `a`,\n  `b` CASCADE', ['a', 'b']],
  ['DELETE FROM contact WHERE 1=1', ['contact']], ['DELETE FROM contact c WHERE (1 = 1)', ['contact']], ['delete from contact\nwhere true', ['contact']],
  ["INSERT INTO t VALUES ('it\\'s'); DELETE FROM contact; INSERT INTO t VALUES ('C:\\'), ('b')", ['contact']],
  ["-- don't keep the rows\nDELETE FROM contact; INSERT INTO t VALUES ('a')", ['contact']],
  ["INSERT INTO t VALUES ('-- '); DELETE FROM contact", ['contact']],
  ['TRUNCATE SCHEMA PUBLIC AND COMMIT', ['*']],
  // the engine cuts at every ; and runs what follows it, in a -- comment too
  ['-- old; DELETE FROM contact', ['contact']], ['UPDATE t SET a = 1 -- old; DELETE FROM contact', ['contact']],
  // a string left open does not end the reading: the engine skips a statement that starts with --, and a database may
  // read the string otherwise (a comment within a comment, q'')
  ["-- seed\nINSERT INTO t VALUES (1, 'l'ancien'); DELETE FROM contact", ['contact']],
  ["/* a /* b */ l'ancien */ UPDATE t SET a = 1; DELETE FROM contact", ['contact']],
  ["/* a * /* b */ l'ancien */ UPDATE t SET a = 1; DELETE FROM contact", ['contact']],
  ["DROP TABLE contact /* a /* b */ l'ancien */", ['contact']],
  ["INSERT INTO t VALUES (nq'[it's]'); DELETE FROM contact", ['contact']], ["INSERT INTO faq VALUES ('a;DROP TABLE t;b')", ['t']],
  // SQLite runs a statement whose comment is not closed
  ['UPDATE t SET a = 1 /* old; DELETE FROM contact; */', ['contact']], ["UPDATE t SET a = 1 /* it's; */; DELETE FROM contact", ['contact']],
  // and puts a statement on one line: the comment hides the WHERE
  ['DELETE FROM contact -- old rows\nWHERE id = -1', ['contact']], ['DELETE FROM contact\n-- old rows\nWHERE id = -1', ['contact']],
  // a \ before a quote ends the string or not, a # opens a comment or not: both readings count
  ["UPDATE t SET p = 'C:\\' WHERE id = 1; DELETE FROM contact; UPDATE t SET p = 'x' WHERE id = 2", ['contact']],
  ['INSERT INTO t VALUES (3, "a \\" b"); DELETE FROM contact; INSERT INTO t VALUES (4, "x")', ['contact']],
  ["INSERT INTO faq VALUES ('it\\'s; DELETE FROM contact; x')", ['contact']],
  ["UPDATE t SET a = 1 # don't\n; DELETE FROM contact; UPDATE t SET b = 'x'", ['contact']], ['DELETE FROM contact # all', ['contact']],
  ['DELETE FROM #work', ['#work']], ["INSERT INTO t VALUES ($$it's$$); DELETE FROM contact; SELECT 'x'", ['contact']],
  ["SELECT * FROM [l'age]; DELETE FROM contact", ['contact']],
  // no space before a quoted name, parentheses, words around the name
  ['DELETE FROM`contact`', ['contact']], ['TRUNCATE TABLE`contact`', ['contact']], ['DROP TABLE IF EXISTS"a",[b]', ['a', 'b']],
  ['DELETE FROM contact WHERE ((1=1))', ['contact']], ["DELETE FROM contact WHERE '1'='1'", ['contact']], ['DELETE FROM contact WHERE(1=1)', ['contact']],
  ['DELETE FROM ONLY contact', ['contact']], ['TRUNCATE ONLY contact', ['contact']], ['TRUNCATE TABLE IF EXISTS contact', ['contact']],
  ['DELETE c FROM contact c', ['contact']], ['DELETE FROM contact RETURNING id', ['contact']]
];
// What must never be refused: a normal DELETE, and SQL words that are only text.
const NO_RESET = [
  'DELETE FROM contact WHERE id = 1', 'DELETE FROM contact WHERE id = {id}', 'DELETE FROM contact WHERE id = {{id}}', 'DELETE FROM contact {{where}}',
  'DELETE contact WHERE id = 1', 'DELETE FROM `contact` WHERE `id` = 1', 'DELETE FROM [contact] WHERE [id] = 1', 'DELETE FROM contact c WHERE c.id = 1',
  'DELETE FROM contact WHERE 1=1 AND id = 3', 'DELETE FROM contact WHERE 1 = 10', 'DELETE FROM contact WHERE 1=0', 'DELETE FROM contact WHERE active = TRUE',
  'DELETE FROM contact WHERE id IN (SELECT id FROM old)', 'DELETE FROM contact WHERE EXISTS (SELECT 1 FROM old WHERE 1=1)',
  'DELETE FROM contact WHERE id = 1 -- WHERE 1=1', "DELETE FROM contact WHERE name = 'C:\\\\' AND id = 1",
  'DELETE c FROM contact c WHERE c.id = 1', 'DELETE FROM contact WHERE id = #{id}', 'DELETE FROM #work WHERE id = 1', 'DELETE FROM`contact`WHERE id = 1',
  "DELETE FROM contact WHERE name = 'a' -- it's\n", "DELETE FROM contact WHERE ('1'='1' AND id = 2)", 'DELETE FROM contact WHERE id IS NOT NULL',
  'DELETE FROM contact LIMIT 10', 'DELETE FROM contact USING old WHERE contact.id = old.id',
  "INSERT INTO faq VALUES ('DROP TABLE t')", "INSERT INTO faq VALUES ('it''s DELETE FROM t')", "DELETE FROM contact WHERE name = 'a;b'",
  "DELETE FROM contact WHERE 'a;b' = name", 'DELETE FROM "a;b" WHERE id = 1', "DELETE FROM contact WHERE 1 = 'a;b'",
  "DELETE FROM contact WHERE name = 'a;b' AND id = 1; SELECT 1", "INSERT INTO t VALUES ('a; b'); DELETE FROM contact WHERE id = 1",
  'INSERT INTO faq VALUES ("TRUNCATE t")', "UPDATE faq SET q = 'DELETE FROM t' WHERE id = 1",
  '-- DELETE FROM t\nSELECT 1', '-- DELETE FROM t;\nSELECT 1', "SELECT '/*'; -- DROP TABLE t",
  'ALTER TABLE t TRUNCATE PARTITION p0', 'ALTER TABLE a ADD FOREIGN KEY (b) REFERENCES b (id) ON DELETE CASCADE', 'SELECT TRUNCATE(price, 2) FROM t', 'DROP INDEX i ON t', ''
];

test('the other forms of a reset: quoted names, no TABLE, no FROM, an alias, a list, a WHERE that is always true', () => {
  const R = requestable({});
  RESET_FORMS.forEach(([sql, tables]) => assert.deepEqual(JSON.parse(JSON.stringify(R.resetTables(sql))), tables, sql));
});

test('a normal DELETE and SQL words in strings or comments are no reset', () => {
  const R = requestable({});
  NO_RESET.forEach(sql => assert.deepEqual(JSON.parse(JSON.stringify(R.resetTables(sql))), [], sql));
});

// The count read the name alone: the rows of app.contact were those of contact, or none (issue 22, second reading).
test('the rows are counted in the table the SQL empties: its schema and its quotes first', () => {
  const R = requestable({});
  const ctx = {};
  R._countRows = (_connector, tables, written) => { Object.assign(ctx, { tables: [...tables], written: [...written] }); return tables.map(table => ({ table, rows: 1 })); };
  assert.throws(() => R.guardDataReset(plan('init_schema')), /interventions \(1 rows\)/);
  assert.deepEqual(ctx, { tables: ['interventions', 'clients'], written: ['interventions', 'clients'] });
  assert.deepEqual([...R._resetTargets('DELETE FROM app.contact; DELETE FROM "Contact"; TRUNCATE `lab`.`a`, b')], ['app.contact', '"Contact"', '`lab`.`a`', 'b']);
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
