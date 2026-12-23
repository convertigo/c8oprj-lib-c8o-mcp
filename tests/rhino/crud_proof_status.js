// Run in Rhino 1.9.3 (validate_rhino_round_2312.cjs): crud-proof reads the run requestable-execute reports, on real
// answers of an 8.5 engine (tests/fixtures/engine-errors/r1224-crud-proof-8.5-fr.json): a sequence that throws or does
// not exist is no proof; a sequence that answers normally without a status field is one.
load("tests/rhino/harness.js");
var C8O = {};
function include(file) {
  load(file);
}
load("js/crud_proof.js");
var P = C8O.crudProof;
var REAL = JSON.parse(readText("tests/fixtures/engine-errors/r1224-crud-proof-8.5-fr.json")).answers;
var NOT_RUN = JSON.parse(readText("tests/fixtures/engine-errors/r1225-crud-proof-not-run-8.5-fr.json")).answers;
for (var key in NOT_RUN) {
  REAL[key] = NOT_RUN[key];
}
// as js/tools_crud.js gives them to the proof
function normalizeStatus(value, fallback) {
  var text = value == null ? "" : String(value).trim();
  if (!text.length) {
    text = fallback == null ? "" : String(fallback);
  }
  return text.length ? text : (fallback || "");
}
var ctx = {
  normalizedIdentifier: function (v) { return String(v || "").replace(/[^A-Za-z0-9_]/g, "_").toLowerCase(); },
  ensureWarnings: function (result) { return (result.warnings = result.warnings || []); },
  normalizeStatus: normalizeStatus,
  isSuccessLikeStatus: function (value) {
    var status = normalizeStatus(value, "ok").toLowerCase();
    return status !== "error" && status !== "failed" && status !== "not_found";
  }
};
function proof(name) {
  return P.summarizeRequestableProof(ctx, JSON.parse(JSON.stringify(REAL[name].payload)), REAL[name].requestable, { warnings: [] });
}

test("failed runs are no proof: a sequence that throws, an unknown sequence or project, a failed transaction", function () {
  ["sequenceThrows", "unknownSequence", "unknownProject", "transactionFails", "sequenceStatusError"].forEach(function (name) {
    var out = proof(name);
    assert.equal(out.ok, false, name);
    assert.equal(out.status, "error", name);
    assert.ok(String(out.message || "").length > 0, name + " says why");
  });
  assert.match(proof("unknownSequence").message, /There is no sequence named nexiste_pas in project R1224/);
});

test("runs that answer normally are proofs, with no status field of their own", function () {
  ["sequenceOk", "transactionOk"].forEach(function (name) {
    var out = proof(name);
    assert.equal(out.ok, true, name);
    assert.equal(out.status, "ok", name);
  });
});

// trial 4 of 23/12: init_schema refused to keep the rows is not run, known by the mark of the guard in error.context
test("init_schema refused to keep the rows is not run; a real failure stays one", function () {
  var refused = proof("initSchemaRefused");
  assert.equal(refused.status, "not_run");
  assert.equal(refused.notRun, true);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "data_reset");
  assert.match(refused.message, /contacts \(2 rows\), companies \(2 rows\)/);
  assert.equal(/allowDataReset/.test(refused.message), false);
  var unmarked = JSON.parse(JSON.stringify(REAL.initSchemaRefused.payload));
  delete unmarked.error.context;
  assert.equal(P.summarizeRequestableProof(ctx, unmarked, "MiniCRM.appdb.init_schema", { warnings: [] }).status, "error");
  ["resetTransactionFails", "businessSequenceSignedIn"].forEach(function (name) {
    assert.equal(proof(name).status, "error", name);
  });
  assert.equal(proof("listOk").ok, true);
});

done();
