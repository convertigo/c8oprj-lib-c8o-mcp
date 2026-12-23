// The test harness of the scripts run in Rhino 1.9.3 (tests/scripts/RhinoRound.java run): test, assert, readText, done.
// Loaded first by each script, in a fresh scope; the engine's Java (java.*) is the real one unless a script replaces it.
var JFiles = java.nio.file.Files;
var JPaths = java.nio.file.Paths;
var JString = java.lang.String;
var results = [];

function readText(file) {
  return String(new JString(JFiles.readAllBytes(JPaths.get(ROOT, file)), "UTF-8"));
}

function show(value) {
  try {
    return JSON.stringify(value);
  } catch (_cycle) {
    return String(value);
  }
}

var assert = {
  ok: function (value, message) {
    if (!value) {
      throw new Error((message || "expected a true value") + ", got " + show(value));
    }
  },
  equal: function (actual, expected, message) {
    if (actual !== expected) {
      throw new Error((message ? message + ": " : "") + "expected " + show(expected) + ", got " + show(actual));
    }
  },
  match: function (value, re, message) {
    if (!re.test(String(value))) {
      throw new Error((message ? message + ": " : "") + show(String(value)) + " does not match " + re);
    }
  },
  doesNotMatch: function (value, re, message) {
    if (re.test(String(value))) {
      throw new Error((message ? message + ": " : "") + show(String(value)) + " matches " + re);
    }
  },
  throws: function (fn, re, message) {
    var thrown = null;
    try {
      fn();
    } catch (e) {
      thrown = e;
    }
    if (!thrown) {
      throw new Error("Missing expected exception" + (message ? ": " + message : ""));
    }
    var text = String(thrown && thrown.message !== undefined ? thrown.message : thrown);
    if (re && !re.test(text)) {
      throw new Error((message ? message + ": " : "") + show(text) + " does not match " + re);
    }
  }
};

function test(name, fn) {
  try {
    fn();
    results.push("ok " + name);
  } catch (e) {
    results.push("FAIL " + name + ": " + (e && e.message !== undefined ? e.message : e));
  }
}

// The last expression of a script: its count, or an error that lists the failed tests.
function done() {
  var failed = results.filter(function (r) { return r.indexOf("FAIL") === 0; });
  if (failed.length) {
    throw new Error(failed.length + " of " + results.length + " failed\n" + failed.join("\n"));
  }
  return results.length + " tests";
}
