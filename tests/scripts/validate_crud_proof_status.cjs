// Run: node --test tests/scripts/validate_crud_proof_status.cjs
// crud-proof answered status success, ok true, for proofRequestables ["Carnet.nexiste_pas"], and for a sequence that
// throws (trial 3 of 23/12): requestable-execute reports the run in an envelope ({ result: { requestable, status, error,
// payload } }) and the engine answers a call that cannot start with its own error document ({ error }), while the proof
// read a status at the top, found none and took it for "ok". The proof now reads the status of the run, and the status
// the requestable's own answer gives at its top; a sequence of the project that answers normally without a status field
// is still a success. The answers are real ones of an 8.5 engine (tests/fixtures/engine-errors/r1224-crud-proof-8.5-fr.json);
// the same cases run in Rhino 1.9.3 (validate_rhino_round_2312.cjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const REAL = JSON.parse(read('tests/fixtures/engine-errors/r1224-crud-proof-8.5-fr.json')).answers;
Object.assign(REAL, JSON.parse(read('tests/fixtures/engine-errors/r1225-crud-proof-not-run-8.5-fr.json')).answers);

// normalizeStatus and isSuccessLikeStatus as js/tools_crud.js has them (its proof context hands them to crud_proof.js)
function crudStatusFunctions() {
  const source = read('js/tools_crud.js');
  const pick = name => {
    const at = source.indexOf('  function ' + name + '(');
    assert.ok(at >= 0, name + ' is in js/tools_crud.js');
    const end = source.indexOf('\n  }\n', at);
    return source.substring(at, end + 4);
  };
  const ctx = { trimmed: v => (v == null ? '' : String(v).trim()) };
  vm.createContext(ctx);
  vm.runInContext(pick('normalizeStatus') + pick('isSuccessLikeStatus') +
    'this.normalizeStatus = normalizeStatus; this.isSuccessLikeStatus = isSuccessLikeStatus;', ctx);
  return { normalizeStatus: ctx.normalizeStatus, isSuccessLikeStatus: ctx.isSuccessLikeStatus };
}

function crudProof() {
  const context = { C8O: {} };
  vm.createContext(context);
  context.include = file => vm.runInContext(read(file), context, { filename: file });
  context.include('js/crud_proof.js');
  const status = crudStatusFunctions();
  const ctx = {
    normalizedIdentifier: v => String(v || '').replace(/[^A-Za-z0-9_]/g, '_').toLowerCase(),
    ensureWarnings: result => (result.warnings = result.warnings || []),
    normalizeStatus: status.normalizeStatus,
    isSuccessLikeStatus: status.isSuccessLikeStatus
  };
  return { P: context.C8O.crudProof, ctx };
}

const summary = (name, payload) => {
  const { P, ctx } = crudProof();
  return P.summarizeRequestableProof(ctx, payload === undefined ? JSON.parse(JSON.stringify(REAL[name].payload)) : payload,
    name === null ? 'X.y' : REAL[name].requestable, { warnings: [] });
};

test('a run that failed is no proof: a sequence that throws, a failed transaction, an unknown sequence or project', () => {
  const throws = summary('sequenceThrows');
  assert.equal(throws.ok, false);
  assert.equal(throws.status, 'error');
  assert.match(throws.message, /boom from the project/);
  const tx = summary('transactionFails');
  assert.equal(tx.ok, false);
  assert.match(tx.message, /user lacks privilege or object not found/);
  // the engine's own error document, no envelope: the call could not start
  const unknown = summary('unknownSequence');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.status, 'error');
  assert.match(unknown.message, /There is no sequence named nexiste_pas in project R1224/);
  const project = summary('unknownProject');
  assert.equal(project.ok, false);
  assert.match(project.message, /There is no project named "Nowhere" found/);
});

test('a run that answers normally is a proof, with or without a status field of its own', () => {
  const plain = summary('sequenceOk');
  assert.equal(plain.ok, true, 'a sequence that answers no status field is a success');
  assert.equal(plain.status, 'ok');
  assert.equal(plain.message, undefined);
  const tx = summary('transactionOk');
  assert.equal(tx.ok, true);
  // its own answer says error at its top: no proof
  const own = summary('sequenceStatusError');
  assert.equal(own.ok, false);
  assert.equal(own.status, 'error');
  assert.equal(own.message, 'no stock left');
  // its own answer says success
  const success = summary(null, { result: { requestable: 'X.y', status: 'ok', payload: { status: 'success', rows: [{ id: 1 }, { id: 2 }] } } });
  assert.equal(success.ok, true);
  assert.equal(success.itemCount, 2, 'the rows of the answer itself are counted');
});

test('an answer with no run in it proves nothing', () => {
  for (const payload of [null, {}, { text: 'x' }, 'text']) {
    const out = summary(null, payload);
    assert.equal(out.ok, false, JSON.stringify(payload));
    assert.equal(out.message, 'requestable-execute gave no result');
  }
  // requestablePayload's own answer when the internal call threw
  const threw = summary(null, { status: 'error', error: 'JavaException: boom' });
  assert.equal(threw.ok, false);
  assert.equal(threw.message, 'JavaException: boom');
});

test('crud-proof, upsert-crud schema learning and the relation proofs read the run through summarizeRequestableProof', () => {
  const source = read('js/crud_proof.js');
  assert.match(source, /var run = executionRun\(safe\);/);
  assert.doesNotMatch(source, /ok: ctx\.isSuccessLikeStatus\(safe && safe\.status\)/);
  assert.match(read('js/crud_backend.js'), /var summary = ctx\.summarizeRequestableProof\(payload, requestable, result\);/);
});

// crud-proof answered partial on a healthy CRUD when the proof list of the guides named init_schema: on an app with rows
// requestable-execute refuses it, which is right, and the proof counted the refusal as a missing proof (trial 4 of
// 23/12). The refusal is neither a failure nor a proof: crud-proof reads the mark the guard leaves in the engine's error
// document (error.context), not the text of the refusal. Real answers: r1225-crud-proof-not-run-8.5-fr.json.
const clone = value => JSON.parse(JSON.stringify(value));

test('init_schema refused to keep the rows is not run: neither failed nor proven, with the tables it keeps', () => {
  const out = summary('initSchemaRefused');
  assert.equal(out.status, 'not_run');
  assert.equal(out.notRun, true);
  assert.equal(out.ok, false, 'no proof either');
  assert.equal(out.reason, 'data_reset');
  assert.equal(out.requestable, 'MiniCRM.appdb.init_schema');
  assert.match(out.message, /^Not run: MiniCRM\.appdb\.init_schema empties or drops tables that hold rows \(contacts \(2 rows\), companies \(2 rows\)\)/);
  assert.match(out.message, /neither a failure nor a proof/);
  assert.doesNotMatch(out.message, /allowDataReset/, 'never a hint that the reset flag is needed to succeed');
});

test('the refusal is known by the mark of the guard, never by its text', () => {
  // the same refusal without its mark: a failure like any other
  const payload = clone(REAL.initSchemaRefused.payload);
  delete payload.error.context;
  const unmarked = summary(null, payload);
  assert.equal(unmarked.status, 'error');
  assert.equal(unmarked.notRun, undefined);
  // a mark for another requestable does not make this one not run
  const other = clone(REAL.initSchemaRefused.payload);
  other.error.context.variable.attr.value = other.error.context.variable.attr.value.replace('MiniCRM.appdb.init_schema', 'Other.db.init_schema');
  assert.equal(summary('initSchemaRefused', other).status, 'error');
  // a sequence that calls a reset transaction (trial 5 of 23/12): not run either, and the message names what it calls
  const via = clone(REAL.initSchemaRefused.payload);
  via.error.context.variable.attr.value = JSON.stringify({ kind: 'data_reset', requestable: 'MiniCRM.reset_demo',
    transaction: 'MiniCRM.appdb.init_schema', tables: ['contacts (2 rows)'] });
  const sequence = summary(null, via);
  assert.equal(summary('initSchemaRefused', via).status, 'error', 'the mark of another requestable');
  const { P, ctx } = crudProof();
  const viaOut = P.summarizeRequestableProof(ctx, via, 'MiniCRM.reset_demo', { warnings: [] });
  assert.equal(viaOut.status, 'not_run');
  assert.match(viaOut.message, /^Not run: MiniCRM\.reset_demo calls MiniCRM\.appdb\.init_schema, which empties or drops tables that hold rows \(contacts \(2 rows\)\)/);
  assert.equal(sequence.status, 'error', 'X.y is not the requestable of the mark');
  // in a branch or a loop: it may empty them
  const maybe = clone(via);
  maybe.error.context.variable.attr.value = JSON.stringify(Object.assign(JSON.parse(via.error.context.variable.attr.value), { conditional: true }));
  assert.match(P.summarizeRequestableProof(ctx, maybe, 'MiniCRM.reset_demo', { warnings: [] }).message,
    /^Not run: MiniCRM\.reset_demo calls MiniCRM\.appdb\.init_schema, which may empty or drop tables that hold rows/);
  // the engine lists every variable of the context: the mark is found among them
  const many = clone(REAL.initSchemaRefused.payload);
  many.error.context.variable = [{ text: '', attr: { name: 'userAgent', value: 'x' } }, many.error.context.variable];
  assert.equal(summary('initSchemaRefused', many).status, 'not_run');
});

test('a real failure stays a failure: a reset transaction the database refuses, a business sequence without a user', () => {
  const reset = summary('resetTransactionFails');
  assert.equal(reset.ok, false);
  assert.equal(reset.status, 'error');
  assert.match(reset.message, /object not found: NOWHERE_TABLE/);
  const signedIn = summary('businessSequenceSignedIn');
  assert.equal(signedIn.ok, false);
  assert.equal(signedIn.message, 'Authentication required');
  assert.equal(summary('listOk').ok, true);
});

test('crud-proof keeps a transaction not run out of missing and of its status, and says how to prove a signed-in sequence', () => {
  const source = read('js/crud_proof.js');
  const loop = source.substring(source.indexOf('var proof = ctx.proofRequestable(qname, {}, result);'));
  const notRun = loop.indexOf('if (proof.notRun === true) {');
  assert.ok(notRun > 0 && notRun < loop.indexOf('pushMissing('), 'a transaction not run is set apart before missing');
  assert.match(loop.substring(notRun), /^if \(proof\.notRun === true\) \{\n[^\n]*\n[^\n]*\n\s*result\.notRun\.push\([^\n]*\);\n\s*continue;/);
  assert.match(source, /result\.status = result\.missing\.length \? "partial" : "success";/);
  assert.match(source, /requires a signed-in user \(authenticatedContextRequired\) and crud-proof runs without one[\s\S]{0,200}Prove it with requestable-execute and authenticatedUser/);
  assert.doesNotMatch(source.substring(source.indexOf('function notRunSummary'), source.indexOf('function notRunSummary') + 1200), /allowDataReset/);
  assert.match(source, /sequence\.getAuthenticatedContextRequired\(\) == true/, 'the sequence object says it, not the error text');
  // the answer of the tool carries the list, and its closed output schema declares it
  assert.match(read('_c8oProject/sequences/tools_crud_proof.yaml'), /↓notRun \[steps\.JsonToXmlStep-\d+\]: \n[\s\S]*?crudProofResult\.notRun : \[\]/);
  const schemas = read('js/schema_overrides_crud.js');
  assert.match(schemas, /notRun: \{\n\s*type: "array",/);
  assert.match(schemas, /notRun: \{ type: "boolean", description: "true: requestable-execute did not run it/);
});

test('no proof list of the guides names init_schema or a business sequence', () => {
  const { guidanceText } = require('../helpers/guide_transport.cjs');
  for (const file of ['resources/guides/crud/existing-project-edit-rail.md', 'resources/guides/crud-cases/overview.md']) {
    const text = guidanceText(file);
    const list = text.substring(text.search(/proof requestables/i));
    assert.doesNotMatch(list.split('\n\n').slice(0, 2).join('\n'), /- `init_schema`/, file);
    assert.doesNotMatch(text, /- `crud_list_/, file);
  }
  for (const file of ['resources/guides/mariadb/mandatory-proof-sequence.md', 'resources/guides/postgresql/mandatory-proof-sequence.md',
    'resources/guides/hsqldb/canonical-sql-statements.md']) {
    assert.match(guidanceText(file), /1\. At creation only, on a new database: `requestable-execute` on `<PROJECT_NAME>\.<CONNECTOR_NAME>\.init_schema`[^\n]*\n[^\n]*Never on an app in use/, file);
  }
});

// crud-proof with the short name of a sequence (crud_list_agents) answered "There is no transaction named..." without the
// help on signing in (trial 5 of 23/12): a short name is a transaction of the connector, or else a sequence of the project.
test('a short proof name is the transaction of the connector, or else the sequence of the project', () => {
  const { P, ctx } = crudProof();
  ctx.trimmed = v => (v == null ? '' : String(v).trim());
  const known = new Set(['Shop.db.list_agents', 'Shop.crud_list_agents', 'Shop.both', 'Shop.db.both']);
  ctx.resolveQName = qname => (known.has(qname) ? { qname } : null);
  assert.equal(P.resolveProofRequestableQName(ctx, 'list_agents', 'Shop', 'db'), 'Shop.db.list_agents');
  assert.equal(P.resolveProofRequestableQName(ctx, 'crud_list_agents', 'Shop', 'db'), 'Shop.crud_list_agents');
  assert.equal(P.resolveProofRequestableQName(ctx, 'both', 'Shop', 'db'), 'Shop.db.both', 'the transaction first, as before');
  assert.equal(P.resolveProofRequestableQName(ctx, 'nowhere', 'Shop', 'db'), 'Shop.db.nowhere', 'unknown: as before');
  assert.equal(P.resolveProofRequestableQName(ctx, 'Shop.crud_list_agents', 'Shop', 'db'), 'Shop.crud_list_agents');
});
