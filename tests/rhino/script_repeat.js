// Run in Rhino 1.9.3 (validate_rhino_round_2312.cjs): the refusal of a run that failed twice on the same evaluation error
// with the same code and the same values, with the real Java of the engine (SHA-256, ConcurrentHashMap) and real error
// answers of an 8.5 engine (tests/fixtures/engine-errors/r1222-8.5-fr.json). The engine writes "A Javascript evaluation
// error has occured: <Rhino message in its language>" for a script Rhino cannot compile, and also for a value it cannot
// convert or a Java method it cannot find; the same words before "Wrapped …" for a Java exception of the data.
load("tests/rhino/harness.js");
var C8O = {};
load("js/repeated_failure.js");
var R = C8O.repeatedFailure;
var REAL = JSON.parse(readText("tests/fixtures/engine-errors/r1222-8.5-fr.json"));

function conversation(id) {
  var server = {};
  return {
    server: { get: function (k) { return server[k] === undefined ? null : server[k]; }, set: function (k, v) { server[k] = v; } },
    httpServletRequest: { getHeader: function (name) { return name === "X-Convertigo-Conversation-Id" ? id : null; } }
  };
}

test("the evaluation errors are the ones the engine reports so: not a wrapped Java exception, a TypeError, JSON.parse, new Function", function () {
  var ctx = conversation("rhino-1");
  var keys = R.scriptKeys("R1222.x", {}, "code");
  var kinds = { compile: true, includer: true, convert: true, sleep: true, nullConvert: true, missingMethod: true, runtime: false,
    parse: false, wrapped: false, thrower: false, newFunction: false };
  Object.keys(kinds).forEach(function (kind) {
    var out = R.recordScriptFailure(ctx, "R1222." + kind, REAL.errors[kind], R.scriptKeys("R1222." + kind, {}, "code"), "");
    assert.equal(out.count, 1, kind + " is a script error");
    assert.equal(out.compile, kinds[kind], kind);
  });
  assert.equal(R.recordScriptFailure(ctx, "R1222.x", REAL.errors.unknownSequence, keys, "").count, 0, "not a script error");
});

test("the third run with the same code and the same values is refused, with a readable cause and its place", function () {
  var ctx = conversation("rhino-2");
  var keys = R.scriptKeys("R1222.includer", {}, "steps and js/outer.js, js/inner.js");
  assert.equal(R.scriptRefusal(ctx, keys, ""), null);
  R.recordScriptFailure(ctx, "R1222.includer", REAL.errors.includer, keys, "");
  assert.equal(R.scriptRefusal(ctx, keys, ""), null, "one failure is not enough");
  var second = R.recordScriptFailure(ctx, "R1222.includer", REAL.errors.includer, keys, "");
  assert.equal(second.count, 2);
  var refusal = R.scriptRefusal(ctx, keys, "");
  assert.ok(refusal, "refused at the third run");
  assert.equal(refusal.cause, "Step R1222.sq:includer.st:Script (SimpleStep) failed: erreur de syntaxe (js/inner.js#1)");
  // something written in the conversation lifts it, and so does a change of the code or of the values (an include whose
  // name comes from a variable, a branch the values choose)
  assert.equal(R.scriptRefusal(ctx, keys, "1798025900000:1"), null);
  assert.equal(R.scriptRefusal(ctx, R.scriptKeys("R1222.includer", {}, "fixed code"), ""), null);
  assert.equal(R.scriptRefusal(ctx, R.scriptKeys("R1222.includer", { fichier: "good" }, "steps and js/outer.js, js/inner.js"), ""), null);
});

test("a value Rhino cannot convert: two failures with debut = x, the run with debut = 2 goes (trial of 23/12)", function () {
  ["convert", "sleep", "nullConvert", "missingMethod"].forEach(function (kind) {
    var ctx = conversation("rhino-data-" + kind);
    var code = "var s = new java.lang.String('abcdef'); s.substring(debut);";
    var wrong = R.scriptKeys("R1223." + kind, { debut: "x" }, code);
    R.recordScriptFailure(ctx, "R1223." + kind, REAL.errors[kind], wrong, "");
    assert.equal(R.recordScriptFailure(ctx, "R1223." + kind, REAL.errors[kind], wrong, "").compile, true, kind);
    assert.equal(R.scriptRefusal(ctx, R.scriptKeys("R1223." + kind, { debut: "2" }, code), ""), null, kind + ": the right value runs");
    assert.ok(R.scriptRefusal(ctx, wrong, ""), kind + ": the same wrong value a third time is refused");
  });
});

test("a refusal is given once: the identical call after it runs, and a new failure brings it back (trial 3 of 23/12)", function () {
  var ctx = conversation("rhino-once");
  var code = "var s = new java.lang.String('abcdef'); s.substring(debut);";
  var keys = R.scriptKeys("R1223.convert", { debut: "x" }, code);
  R.recordScriptFailure(ctx, "R1223.convert", REAL.errors.convert, keys, "");
  R.recordScriptFailure(ctx, "R1223.convert", REAL.errors.convert, keys, "");
  assert.ok(R.scriptRefusal(ctx, keys, ""), "refused at the third run");
  assert.equal(R.scriptRefusal(ctx, keys, ""), null, "the identical call after the refusal runs");
  assert.equal(R.recordScriptFailure(ctx, "R1223.convert", REAL.errors.convert, keys, "").count, 3);
  assert.ok(R.scriptRefusal(ctx, keys, ""), "failing again the same way, refused once more");
  assert.equal(R.scriptRefusal(ctx, keys, ""), null, "and the call after it runs");
  // another signed-in user or other before calls make another run
  assert.equal(R.scriptRefusal(ctx, R.scriptKeys("R1223.convert", { debut: "x" }, code, { authenticatedUser: "user@example.test" }), ""), null);
  assert.equal(R.scriptRefusal(ctx, R.scriptKeys("R1223.convert", { debut: "x" }, code, { before: [{ requestable: "R1223.login" }] }), ""), null);
  assert.equal(R.scriptKeys("R1223.convert", { debut: "x" }, code, { authenticatedUser: "", before: null }).values, keys.values,
    "an anonymous call without before is the same run");
});

test("data errors are never refused, however many times they come back", function () {
  var ctx = conversation("rhino-3");
  ["runtime", "parse", "wrapped", "thrower", "newFunction"].forEach(function (kind) {
    var keys = R.scriptKeys("R1222." + kind, { v: "same" }, "code");
    for (var i = 1; i <= 5; i++) {
      assert.equal(R.recordScriptFailure(ctx, "R1222." + kind, REAL.errors[kind], keys, "").count, i, kind);
    }
    assert.equal(R.scriptRefusal(ctx, keys, ""), null, kind);
  });
});

test("the compile cause keeps the step and the place the engine gives", function () {
  assert.equal(R.compileCause(REAL.errors.compile), "Step R1222.sq:compile.st:Script (SimpleStep) failed: erreur de syntaxe (expression#1)");
});

done();
