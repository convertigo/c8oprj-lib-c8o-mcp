if (typeof C8O === "undefined") {
  var C8O = {};
}

// The requestable-execute calls that fail again with the same cause in a conversation.
//
// One transaction answered "unknown token:" 36 times in 5 minutes (TigoAccess 9213aceb, 17/11): the agent changed a
// value or the SQL a little between the calls and nothing told it the cause had not moved (js/mcp_repeated_failures.js
// notes an identical call only, same tool and same arguments). Per requestable, the count of its failures in a row with
// the same cause is kept: from NOTE_FROM on, the answer says so. A cause the database gives while it reads the statement
// (LEXICAL: an unreadable character, a token out of place) comes back for the same SQL and the same values: that same
// run is refused once without running anything. Only once: a setting of the database changed by a statement (HSQLDB
// reads `name` after SET DATABASE SQL SYNTAX MYS TRUE, trial 3 of 23/12) changes how it reads the same text, and no
// digest sees it; the identical call after a refusal runs, and its failure makes the next one refused again. A success of
// the requestable clears its count.
//
// Keyed like js/before_guard.js (a digest of X-Convertigo-Conversation-Id, else of the bearer), in context.server under
// STORE_KEY: a map from that key to a JSON text {"at": <ms>, "c": {<requestable digest>: {"k": <cause digest>, "n": <count>,
// "at": <ms>}}, "s": {<run digest>: {"r": <requestable digest>, "cause": <cause, cut>, "at": <ms>}}}. Digests only (the
// values of a call may hold a password), the cause cut to CAUSE_CHARS. Bounded like the before guard.
(function () {
  var api = C8O.repeatedFailure = C8O.repeatedFailure || {};
  api.STORE_KEY = "lib_ConvertigoMCP.sameCauseFailures";
  api.KEEP_MS = 3600000;
  api.MAX_SCOPES = 64;
  api.MAX_ITEMS = 50;
  api.NOTE_FROM = 3;
  api.CAUSE_CHARS = 160;
  api.LEXICAL = /\b(unknown token|unexpected token|unexpected end of statement|malformed (string|numeric|quoted identifier))\b/i;

  var CONVERSATION_ID = /^[A-Za-z0-9._-]{1,128}$/;

  function text(value) {
    return value === null || value === undefined ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }

  function canonical(value) {
    if (value === null || value === undefined) {
      return "null";
    }
    if (Array.isArray(value)) {
      return "[" + value.map(canonical).join(",") + "]";
    }
    if (typeof value === "object") {
      return "{" + Object.keys(value).sort().map(function (key) {
        return JSON.stringify(key) + ":" + canonical(value[key]);
      }).join(",") + "}";
    }
    return JSON.stringify(String(value));
  }

  // Java behind the engine; the tests give their own.
  api.host = api.host || {
    now: function () {
      return Number(java.lang.System.currentTimeMillis());
    },
    digest: function (value) {
      var bytes = java.security.MessageDigest.getInstance("SHA-256").digest(new java.lang.String(value).getBytes("UTF-8"));
      var hex = "";
      for (var i = 0; i < bytes.length; i++) {
        var n = Number(bytes[i]);
        if (n < 0) {
          n += 256;
        }
        hex += (n < 16 ? "0" : "") + n.toString(16);
      }
      return hex;
    },
    newMap: function () {
      return new java.util.concurrent.ConcurrentHashMap();
    }
  };

  function header(contextObject, name) {
    try {
      var request = contextObject ? contextObject.httpServletRequest : null;
      return request ? text(request.getHeader(name)) : "";
    } catch (_noRequest) {
      return "";
    }
  }

  api.scopeOf = function (contextObject) {
    var id = header(contextObject, "X-Convertigo-Conversation-Id");
    if (CONVERSATION_ID.test(id)) {
      return api.host.digest("repeated-failure 1\nconversation\n" + id);
    }
    var authorization = header(contextObject, "Authorization");
    return authorization.length ? api.host.digest("repeated-failure 1\ntoken\n" + authorization) : "";
  };

  // The cause of an error answer, the same for two failures of the same cause: blanks folded, numbers and quoted values
  // out (a row id, a timestamp, a value of the call).
  api.causeOf = function (error) {
    var raw = error && typeof error === "object" ? text(error.cause || error.message) : text(error);
    return raw.replace(/\s+/g, " ").replace(/'[^']*'|"[^"]*"/g, "''").replace(/\d+/g, "#").substring(0, api.CAUSE_CHARS);
  };

  api.runDigest = function (requestable, variables, source) {
    return api.host.digest("repeated-failure 1\nrun\n" + text(requestable) + "\n" + canonical(variables || {}) + "\n" + String(source || ""));
  };

  function readScope(store, scope, now) {
    var map = store ? store.get(api.STORE_KEY) : null;
    var raw = map == null ? null : map.get(scope);
    var state = null;
    try {
      state = raw == null ? null : JSON.parse(String(raw));
    } catch (_unreadable) {}
    state = state && typeof state === "object" ? state : { at: 0, c: {}, s: {}, e: {} };
    ["c", "s", "e"].forEach(function (part) {
      state[part] = state[part] && typeof state[part] === "object" ? state[part] : {};
      Object.keys(state[part]).forEach(function (key) {
        if (!(now - Number(state[part][key] && state[part][key].at) < api.KEEP_MS)) {
          delete state[part][key];
        }
      });
    });
    return state;
  }

  function writeScope(store, scope, state, now) {
    if (store.get(api.STORE_KEY) == null) {
      store.set(api.STORE_KEY, api.host.newMap());
    }
    var map = store.get(api.STORE_KEY);
    ["c", "s", "e"].forEach(function (part) {
      var keys = Object.keys(state[part]).sort(function (a, b) { return state[part][a].at - state[part][b].at; });
      while (keys.length > api.MAX_ITEMS) {
        delete state[part][keys.shift()];
      }
    });
    state.at = now;
    map.put(scope, JSON.stringify(state));
    var all = map.keySet().toArray();
    var ages = [];
    for (var i = 0; i < all.length; i++) {
      var key = String(all[i]);
      if (key === scope) {
        continue;
      }
      var at = 0;
      try {
        at = Number(JSON.parse(String(map.get(key))).at) || 0;
      } catch (_unreadableScope) {}
      if (!(now - at < api.KEEP_MS)) {
        map.remove(key);
      } else {
        ages.push({ key: key, at: at });
      }
    }
    ages.sort(function (a, b) { return a.at - b.at; });
    while (ages.length + 1 > api.MAX_SCOPES) {
      map.remove(ages.shift().key);
    }
  }

  // The run (its digest, null when the source of the requestable cannot be read) already failed with a cause it gives
  // again, and the identical call before was not refused already: {cause} to refuse it, else null. The refusal is kept on
  // the run ("g"): the identical call after it runs.
  api.check = function (store, scope, run, now) {
    if (!store || !scope || !run) {
      return null;
    }
    var state = readScope(store, scope, now);
    var known = state.s[run];
    if (!known || !api.LEXICAL.test(String(known.cause || "")) || known.g === 1) {
      return null;
    }
    known.g = 1;
    writeScope(store, scope, state, now);
    return { cause: String(known.cause) };
  };

  // A failure of requestable with error: its count of failures in a row with that cause (1 for a new cause).
  api.failed = function (store, scope, requestable, error, run, now) {
    if (!store || !scope) {
      return 0;
    }
    var state = readScope(store, scope, now);
    var req = api.host.digest("repeated-failure 1\nrequestable\n" + text(requestable));
    var cause = api.causeOf(error);
    var kind = api.host.digest("repeated-failure 1\ncause\n" + cause);
    var count = state.c[req] && state.c[req].k === kind ? Number(state.c[req].n || 0) + 1 : 1;
    state.c[req] = { k: kind, n: count, at: now };
    if (run && api.LEXICAL.test(cause)) {
      state.s[run] = { r: req, cause: cause, at: now };
    }
    writeScope(store, scope, state, now);
    return count;
  };

  // A success of requestable: its count and its refused runs go.
  api.succeeded = function (store, scope, requestable, now) {
    if (!store || !scope) {
      return;
    }
    var map = store.get(api.STORE_KEY);
    if (map == null || map.get(scope) == null) {
      return;
    }
    var state = readScope(store, scope, now);
    var req = api.host.digest("repeated-failure 1\nrequestable\n" + text(requestable));
    var changed = state.c[req] !== undefined;
    delete state.c[req];
    Object.keys(state.s).concat(Object.keys(state.e).map(function (k) { return "e:" + k; })).forEach(function (key) {
      var part = key.indexOf("e:") === 0 ? "e" : "s";
      var id = part === "e" ? key.substring(2) : key;
      if (state[part][id] && state[part][id].r === req) {
        delete state[part][id];
        changed = true;
      }
    });
    if (changed) {
      writeScope(store, scope, state, now);
    }
  };

  // ---- A script error that comes back on unchanged code and values ------------------------------------------------
  // A sequence failed 12 times in a row on the same script error (TigoAccess 40903a3a, 22/12). A script error is kept
  // per run: the requestable, the digest of its code (its steps, the sequences and transactions they call and the js/
  // files included, followed through), the values of the call and how it is run (authenticatedUser, the before calls).
  // From the SCRIPT_REFUSE_FROM-th run with this same code, these same values and this same way of running, with nothing
  // written through the MCP since the last failure, a run that failed each time on an error the engine reports as "A
  // Javascript evaluation error" (not a wrapped Java exception) is refused once. That text covers a script Rhino cannot
  // compile, but also a value Rhino cannot convert or a Java method it cannot find for the values given
  // ("new java.lang.String(s).substring(debut)" with debut = "x", trial of 23/12), and such a value may come from what the
  // digest cannot see: a row a transaction of the project updated, the session, a js/ file whose name a variable gives and
  // that was edited outside the MCP (trial 3 of 23/12). So a refusal is never final: the identical call right after it
  // runs; if it fails again the same way, the next one is refused once more. Any other script error (TypeError, a
  // SyntaxError of JSON.parse or eval, ReferenceError) is only noted.
  api.SCRIPT = /\b(EcmaError|EvaluatorException|SyntaxError|ReferenceError|TypeError|RangeError|URIError|InternalError)\b|A Javascript (runtime |evaluation )?error has occured/;
  // The engine's own text for an error Rhino raised while it evaluated the script (Step.java: "A Javascript evaluation
  // error has occured: <Rhino message>", the Rhino message in the engine's language), the fixed part only: a script it
  // cannot compile, a value it cannot convert, a Java method it cannot find. The same text wraps a Java exception of the
  // script ("Wrapped java.net.MalformedURLException…"), which depends on the data and the services called: never refused.
  api.COMPILE = /A Javascript evaluation error has occured: (?!Wrapped )/;
  api.SCRIPT_REFUSE_FROM = 3;

  // {code, values}: the digests a run of requestable is known by, from the digest source of its code; values adds the
  // values of the call and how it runs (how: {authenticatedUser, before}, when given). null without code.
  api.scriptKeys = function (requestable, variables, code, how) {
    if (!text(code).length) {
      return null;
    }
    var base = "repeated-failure 1\nscript\n" + text(requestable) + "\n" + String(code);
    var user = how && typeof how === "object" ? text(how.authenticatedUser) : "";
    var before = how && typeof how === "object" && how.before !== null && how.before !== undefined ? canonical(how.before) : "";
    var values = base + "\n" + canonical(variables || {}) + (user.length || before.length ? "\nuser " + user + "\nbefore " + before : "");
    return { code: api.host.digest(base), values: api.host.digest(values) };
  };

  // All an error answer says: its message and cause, the engine message, the details and the stack trace.
  function errorText(error) {
    if (!error || typeof error !== "object") {
      return text(error);
    }
    return [error.message, error.cause, error.engineMessage, error.details, error.stacktrace,
      error.failure && typeof error.failure === "object" ? error.failure.exception : ""].map(text).join("\n");
  }

  // The cause of an evaluation error as the engine gives it: the first line of the message, and the place the Rhino message
  // names, 300 characters at most.
  api.compileCause = function (error) {
    var e = error && typeof error === "object" ? error : { message: text(error) };
    var line = text(e.message).split("\n")[0].replace(/\.$/, "");
    var place = /A Javascript evaluation error has occured: [^\n]*?(\([^()\n]*#\d+\))\s*$/m.exec(text(e.details));
    if (place && line.indexOf(place[1]) < 0) {
      line += " " + place[1];
    }
    return line.length > 300 ? line.substring(0, 299) + "…" : line;
  };

  // {cause, count} when the run (its keys: same code, same values, same way of running) already failed
  // SCRIPT_REFUSE_FROM - 1 times on the same evaluation error, nothing was written since (writeMark unchanged) and the last
  // identical call was not refused already; else null. A refusal is kept on the run ("g"): the identical call after it
  // runs, and its failure (scriptFailed) makes the next one refused again.
  api.scriptCheck = function (store, scope, keys, now, writeMark) {
    if (!store || !scope || !keys) {
      return null;
    }
    var state = readScope(store, scope, now);
    var known = state.e[keys.values];
    if (!known || known.c !== 1 || Number(known.n) < api.SCRIPT_REFUSE_FROM - 1 || text(known.w) !== text(writeMark) ||
      known.g === 1) {
      return null;
    }
    known.g = 1;
    writeScope(store, scope, state, now);
    return { cause: String(known.cause), count: Number(known.n) };
  };

  // A failure of a run with its keys, counted per code and values when it is a script error: {count, compile}, compile
  // when the engine reports an evaluation error. {count: 0} otherwise.
  api.scriptFailed = function (store, scope, requestable, error, keys, now, writeMark) {
    var all = errorText(error);
    if (!store || !scope || !keys || !api.SCRIPT.test(all)) {
      return { count: 0, compile: false };
    }
    var compile = api.COMPILE.test(all);
    var cause = api.causeOf(error);
    // what the refusal quotes: the step and the Rhino message with its place ("(js/inner.js#1)"), as the engine gave it to
    // this same run (only an evaluation error is ever refused)
    var shown = compile ? api.compileCause(error) : cause;
    var state = readScope(store, scope, now);
    var key = keys.values;
    var kind = api.host.digest("repeated-failure 1\ncause\n" + cause);
    var same = state.e[key] && state.e[key].k === kind && Number(state.e[key].c || 0) === (compile ? 1 : 0) &&
      (!compile || text(state.e[key].w) === text(writeMark));
    var count = same ? Number(state.e[key].n || 0) + 1 : 1;
    state.e[key] = { r: api.host.digest("repeated-failure 1\nrequestable\n" + text(requestable)), k: kind, n: count,
      c: compile ? 1 : 0, w: text(writeMark), cause: shown, at: now };
    writeScope(store, scope, state, now);
    return { count: count, compile: compile };
  };

  api.scriptRefusal = function (contextObject, keys, writeMark) {
    try {
      return api.scriptCheck(contextObject ? contextObject.server : null, api.scopeOf(contextObject), keys, api.host.now(), writeMark);
    } catch (_ignoreScriptCheck) {
      return null;
    }
  };

  api.recordScriptFailure = function (contextObject, requestable, error, keys, writeMark) {
    try {
      return api.scriptFailed(contextObject ? contextObject.server : null, api.scopeOf(contextObject), requestable, error, keys,
        api.host.now(), writeMark);
    } catch (_ignoreScriptRecord) {
      return { count: 0, compile: false };
    }
  };

  // In the engine (C8O.requestable). Never throw.
  api.refusal = function (contextObject, run) {
    try {
      return api.check(contextObject ? contextObject.server : null, api.scopeOf(contextObject), run, api.host.now());
    } catch (_ignoreCheck) {
      return null;
    }
  };

  api.recordFailure = function (contextObject, requestable, error, run) {
    try {
      return api.failed(contextObject ? contextObject.server : null, api.scopeOf(contextObject), requestable, error, run, api.host.now());
    } catch (_ignoreRecord) {
      return 0;
    }
  };

  api.recordSuccess = function (contextObject, requestable) {
    try {
      api.succeeded(contextObject ? contextObject.server : null, api.scopeOf(contextObject), requestable, api.host.now());
    } catch (_ignoreSuccess) {}
  };
})();
