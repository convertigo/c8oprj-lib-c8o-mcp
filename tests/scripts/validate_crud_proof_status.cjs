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
