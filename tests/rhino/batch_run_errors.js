// Run in Rhino 1.9.3 (validate_rhino_round_2312.cjs): batch-call with a requestable-execute whose run failed, as in
// validate_batch_run_errors.cjs, the engine classes replaced by fakes and the answers real answers of an 8.5 engine.
load("tests/rhino/harness.js");
var REAL = JSON.parse(readText("tests/fixtures/engine-errors/r1222-8.5-fr.json"));
var clock = { now: 1800000000000 };
var queue = [];
var seen = [];

// Any engine class the files touch while they load: a function that answers itself for any property, call or new.
function deep(overrides) {
  var target = function () {};
  return new Proxy(target, {
    get: function (_t, key) {
      if (key === "toString" || key === "valueOf") return function () { return ""; };
      if (overrides && Object.prototype.hasOwnProperty.call(overrides, key)) return overrides[key];
      return deep(null);
    },
    apply: function () { return deep(null); },
    construct: function () { return deep(null); }
  });
}

function InternalRequester(map, http) { this.map = map; this.http = http; }
InternalRequester.prototype.processRequest = function () {
  seen.push(String(this.map.get("__sequence")));
  var result = JSON.parse(JSON.stringify(queue.shift()));
  clock.now += 1000;
  return { getDocumentElement: function () { return { json: { document: result.error ? result : { result: result } } }; } };
};
function HashMap() { this.m = {}; }
HashMap.prototype.put = function (k, v) { this.m[k] = v; };
HashMap.prototype.get = function (k) { return this.m[k] === undefined ? null : this.m[k]; };
HashMap.prototype.set = HashMap.prototype.put;
HashMap.prototype.has = function (k) { return this.m[k] !== undefined; };
var request = { a: {}, setAttribute: function (k, v) { this.a[k] = v; }, getAttribute: function (k) { return this.a[k] === undefined ? null : this.a[k]; }, removeAttribute: function (k) { delete this.a[k]; } };
var share = {};
var Engine = {
  isStudioMode: function () { return true; },
  theApp: {
    databaseObjectsManager: { getOriginalProjectByName: function () { return { getSequenceByName: function (name) { return { getName: function () { return name; }, getVariablesList: function () { throw new Error("none"); } }; } }; } },
    getShareServerMap: function () { return { get: function (k) { return share[k] === undefined ? null : share[k]; }, set: function (k, v) { share[k] = v; } }; }
  }
};
var fakeJava = {
  lang: deep({ System: { currentTimeMillis: function () { return clock.now; } }, String: deep({}) }),
  util: deep({ HashMap: HashMap, concurrent: deep({ TimeUnit: { MILLISECONDS: "ms" } }) }),
  io: deep({ File: function () {} })
};
var C8O = {};
var context = { httpServletRequest: request };
java = fakeJava;
Packages = deep({
  java: deep({ lang: fakeJava.lang, util: fakeJava.util, io: fakeJava.io }),
  com: deep({ twinsoft: deep({ convertigo: deep({ engine: deep({
    Engine: Engine,
    requesters: { InternalRequester: InternalRequester },
    util: deep({ XMLUtils: { XmlToJson: function (node) { return JSON.stringify(node.json); } } })
  }) }) }) })
});
var include = function (file) { return load(file); };
include("js/tools_batch_call.js");

function batch(answers, args) {
  queue = answers.slice();
  seen = [];
  return JSON.parse(JSON.stringify(C8O.mcp.batchCall(args)));
}
var RUN = { tool: "requestable-execute", arguments: { requestable: "R1222.okseq" } };
function failedRun(kind) {
  return { result: { requestable: "R1222." + kind, status: "error", truncated: false, error: REAL.errors[kind] } };
}

test("a failed run is a failed call, and the batch runs to its end, partial", function () {
  var answer = batch([REAL.batchOkPayload, REAL.batchRunPayload, REAL.batchOkPayload], { calls: [RUN, RUN, RUN] });
  assert.equal(seen.length, 3);
  assert.equal(answer.status, "partial");
  assert.equal(answer.calls.map(function (c) { return c.status; }).join(","), "applied,failed,applied");
  assert.equal(answer.calls[1].phase, "requestable_run");
  assert.equal(answer.summary.failedCalls, 1);
  assert.match(answer.message, /^Batch call completed with errors\. Runs that answered an error: call_1 \(R1222\.thrower\): Client Dupont introuvable/);
});

test("the cause keeps the names the French engine message gives", function () {
  var answer = batch([failedRun("runtime"), failedRun("wrapped"), failedRun("compile")], { calls: [RUN, RUN, RUN] });
  assert.equal(answer.summary.failedCalls, 3);
  assert.match(answer.message, /TypeError: Impossible de lire la propri\u00e9t\u00e9 "rows" de null/);
  assert.match(answer.message, /Wrapped java\.net\.MalformedURLException: no protocol: nothing/);
  assert.match(answer.message, /R1222\.compile\): erreur de syntaxe/);
});

test("runs that all succeed leave the batch ok", function () {
  var answer = batch([REAL.batchOkPayload, REAL.batchOkPayload], { calls: [RUN, RUN] });
  assert.equal(answer.status, "ok");
  assert.equal(answer.message, "Batch call completed.");
});

done();
