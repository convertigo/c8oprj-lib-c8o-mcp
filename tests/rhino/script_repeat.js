// Run in Rhino 1.9.3 (validate_rhino_round_2312.cjs): the refusal of a script the engine cannot compile, with the real
// Java of the engine (SHA-256, ConcurrentHashMap) and real error answers of an 8.5 engine
// (tests/fixtures/engine-errors/r1222-8.5-fr.json). The engine writes "A Javascript evaluation error has occured: <Rhino
// message in its language>" for a compile error, the same words before "Wrapped …" for a Java exception of the data.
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

test("only the compile errors are compile errors: not a wrapped Java exception, a TypeError, JSON.parse, new Function", function () {
  var ctx = conversation("rhino-1");
  var keys = R.scriptKeys("R1222.x", {}, "code");
  var kinds = { compile: true, includer: true, runtime: false, parse: false, wrapped: false, thrower: false, newFunction: false };
  Object.keys(kinds).forEach(function (kind) {
    var out = R.recordScriptFailure(ctx, "R1222." + kind, REAL.errors[kind], R.scriptKeys("R1222." + kind, {}, "code"), "");
    assert.equal(out.count, 1, kind + " is a script error");
    assert.equal(out.compile, kinds[kind], kind);
  });
  assert.equal(R.recordScriptFailure(ctx, "R1222.x", REAL.errors.unknownSequence, keys, "").count, 0, "not a script error");
});

test("the third run of the same code that does not compile is refused, with a readable cause and its place", function () {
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
  // something written in the conversation lifts it, and so does a change of the code
  assert.equal(R.scriptRefusal(ctx, keys, "1798025900000:1"), null);
  assert.equal(R.scriptRefusal(ctx, R.scriptKeys("R1222.includer", {}, "fixed code"), ""), null);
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
