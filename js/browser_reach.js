if (typeof C8O === "undefined") {
  var C8O = {};
}

// The Studio browser that a Tigo agent and its verifier drive (CDP), when it does not answer.
//
// With the CDP port of the Studio browser refusing connections, the agent's Playwright failed with
// "connect ECONNREFUSED 127.0.0.1:<port>"; mobile-builder-open already answered browserControlReady:false, but its hint
// said to poll again, and the agent waited and retried for 5 minutes before reporting (feedback reports 25/11). Now
// mobile-builder-open, browser-verify and the verifier of subagent-run probe the endpoint once and, when it does not
// answer, say so at once: the cause, and that browser proof is impossible in this turn (one retry after about 10 s at
// most, then prove the backend and report every page and visual check as not verified). The verifier tools answer
// before they start, so they spend none of their time budget.
(function () {
  var api = C8O.browserReach = C8O.browserReach || {};

  api.INSTRUCTION = "Browser proof is impossible in this turn: retry at most once, after about 10 s; if the browser still " +
    "does not answer, stop waiting: prove the backend with requestable-execute and report every page and visual check as " +
    "NOT verified (never \"fixed\", \"works\" or \"build OK\").";

  function text(value) {
    return value === null || value === undefined ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }

  // http://127.0.0.1:39084/json -> 127.0.0.1:39084
  api.hostPort = function (endpoint) {
    var t = text(endpoint);
    var m = /^[a-z]+:\/\/([^\/?#]+)/i.exec(t);
    return m ? m[1] : t.replace(/\/.*$/, "");
  };

  // The cause of a failed connection, from a Java exception (its class and message) or a JavaScript error.
  api.causeOf = function (error, timeoutMs) {
    var javaError = error && error.javaException ? error.javaException : error;
    var className = "";
    var message = "";
    try {
      className = javaError && javaError.getClass ? String(javaError.getClass().getName()) : text(error && error.name);
    } catch (_noClass) {}
    try {
      message = javaError && javaError.getMessage ? text(javaError.getMessage()) : text(error && error.message);
    } catch (_noMessage) {}
    if (/ConnectException$/.test(className) || /connection refused|ECONNREFUSED/i.test(message)) {
      return "connection refused";
    }
    if (/SocketTimeoutException$|HttpConnectTimeoutException$|HttpTimeoutException$/.test(className) || /timed? ?out/i.test(message)) {
      var seconds = (Number(timeoutMs) || 1500) / 1000;
      return "no answer within " + (seconds % 1 ? seconds.toFixed(1) : String(seconds)) + " s";
    }
    if (/UnknownHostException$/.test(className)) {
      return "unknown host";
    }
    return message.length ? message.substring(0, 160) : (className || "no answer");
  };

  // "the Studio browser does not answer on 127.0.0.1:<port>: connection refused"
  api.errorText = function (endpoint, cause) {
    return "the Studio browser does not answer on " + api.hostPort(endpoint) + ": " + (text(cause) || "no answer");
  };

  // The message of a tool that cannot start because of it.
  api.refusal = function (endpoint, cause) {
    return "browserControlReady false: " + api.errorText(endpoint, cause) + ". " + api.INSTRUCTION;
  };

  // ---- The viewer address of the conversation, and the refusals of browser verification ------------------------------
  // viewer-sign-in and browser-verify refused the viewer address of an Eclipse Studio 8 times in 5 turns (TigoAccess
  // 01958cb5, c18e4f67), with a refusal that did not say which address it wanted; with the Studio browser closed, the
  // agent called them 5 times in a minute (bf747331, f4ad6e82). mobile-builder-open now remembers the address it gives
  // (per conversation, like js/before_guard.js: a digest of X-Convertigo-Conversation-Id, else of the bearer): without a
  // url, these tools take it; with one, its origin is accepted and a refusal names it. From the REFUSALS_UNAVAILABLE-th
  // refusal of either tool in a conversation, the answer says that browser verification is unavailable here.
  api.VIEWER_STORE_KEY = "lib_ConvertigoMCP.viewerAddresses";
  api.VIEWER_KEEP_MS = 12 * 3600000;
  api.REFUSAL_KEEP_MS = 30 * 60000;
  api.REFUSALS_UNAVAILABLE = 2;
  api.MAX_SCOPES = 64;
  api.UNAVAILABLE = "Browser verification is unavailable here: do not call viewer-sign-in, browser-verify or the browser " +
    "tools again for it in this turn. Prove the backend with requestable-execute (the sequences the pages call, with the " +
    "values asked), report every page and visual check as NOT verified, and ask the user to look at the page.";

  var CONVERSATION_ID = /^[A-Za-z0-9._-]{1,128}$/;
  // A local address of this Studio: loopback, *.localhost, with or without a path.
  api.LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?(\/|$)/i;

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
      return api.host.digest("viewer-address 1\nconversation\n" + id);
    }
    var authorization = header(contextObject, "Authorization");
    return authorization.length ? api.host.digest("viewer-address 1\ntoken\n" + authorization) : "";
  };

  function storeOf(contextObject) {
    return contextObject && contextObject.server ? contextObject.server : null;
  }

  function readState(store, scope, now) {
    var map = store ? store.get(api.VIEWER_STORE_KEY) : null;
    var raw = map == null || !scope ? null : map.get(scope);
    var state = null;
    try {
      state = raw == null ? null : JSON.parse(String(raw));
    } catch (_unreadable) {}
    state = state && typeof state === "object" ? state : {};
    state.v = state.v && typeof state.v === "object" ? state.v : {};
    state.r = Array.isArray(state.r) ? state.r.filter(function (at) { return now - Number(at) < api.REFUSAL_KEEP_MS; }) : [];
    Object.keys(state.v).forEach(function (project) {
      if (!(now - Number(state.v[project] && state.v[project].at) < api.VIEWER_KEEP_MS)) {
        delete state.v[project];
      }
    });
    if (state.last && !state.v[state.last]) {
      delete state.last;
    }
    return state;
  }

  function writeState(store, scope, state, now) {
    if (store.get(api.VIEWER_STORE_KEY) == null) {
      store.set(api.VIEWER_STORE_KEY, api.host.newMap());
    }
    var map = store.get(api.VIEWER_STORE_KEY);
    state.at = now;
    map.put(scope, JSON.stringify(state));
    if (map.size() > api.MAX_SCOPES) {
      var keys = map.keySet().toArray();
      for (var i = 0; i < keys.length && map.size() > api.MAX_SCOPES; i++) {
        if (String(keys[i]) !== scope) {
          map.remove(keys[i]);
        }
      }
    }
  }

  // The origin of an address (scheme, host and port), lower case: "" when it is not an http(s) address.
  api.originOf = function (url) {
    var m = /^(https?:\/\/[^\/?#]+)/i.exec(text(url));
    return m ? m[1].toLowerCase() : "";
  };

  // mobile-builder-open's answer: the address of the live app (viewerHomeUrl, else viewerUrl) for its project.
  api.rememberViewer = function (contextObject, project, result) {
    try {
      var url = text(result && (result.viewerHomeUrl || result.viewerUrl));
      var name = text(project);
      var store = storeOf(contextObject);
      var scope = api.scopeOf(contextObject);
      if (!url.length || !api.originOf(url).length || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !store || !scope) {
        return;
      }
      var now = api.host.now();
      var state = readState(store, scope, now);
      state.v[name] = { url: url, base: text(result.viewerBaseUrl), at: now };
      state.last = name;
      writeState(store, scope, state, now);
    } catch (_ignoreRemember) {}
  };

  // {project, url, base} of the last mobile-builder-open of the conversation (for that project when one is named), or null.
  api.lastViewer = function (contextObject, project) {
    try {
      var store = storeOf(contextObject);
      var scope = api.scopeOf(contextObject);
      if (!store || !scope) {
        return null;
      }
      var state = readState(store, scope, api.host.now());
      var name = text(project) || text(state.last);
      var entry = state.v[name];
      return entry ? { project: name, url: text(entry.url), base: text(entry.base) } : null;
    } catch (_ignoreLast) {
      return null;
    }
  };

  // An address the Studio browser may open for the conversation: a local address of this Studio, or one on the origin of
  // the viewer mobile-builder-open gave (the Eclipse Studio can serve it on the machine's own name or address).
  api.viewerUrlAccepted = function (url, viewer) {
    var value = text(url);
    if (api.LOCAL_URL.test(value)) {
      return true;
    }
    var origin = api.originOf(value);
    return origin.length > 0 && !!viewer && (origin === api.originOf(viewer.url) || origin === api.originOf(viewer.base));
  };

  // The refusal of an address: the one expected, named.
  api.viewerUrlRefusal = function (url, viewer) {
    return "url must be the viewerHomeUrl of mobile-builder-open (a local address of this Studio)" +
      (viewer ? ": " + viewer.url + " for " + viewer.project + ", or leave url out to use it" :
        ": call mobile-builder-open on the project first, then call again without url") +
      " (got " + text(url).substring(0, 120) + ").";
  };

  // A refusal of browser verification in the conversation: the message, with UNAVAILABLE from the
  // REFUSALS_UNAVAILABLE-th one in REFUSAL_KEEP_MS.
  api.refused = function (contextObject, message) {
    var out = text(message);
    try {
      var store = storeOf(contextObject);
      var scope = api.scopeOf(contextObject);
      if (!store || !scope) {
        return out;
      }
      var now = api.host.now();
      var state = readState(store, scope, now);
      state.r.push(now);
      writeState(store, scope, state, now);
      if (state.r.length >= api.REFUSALS_UNAVAILABLE) {
        return out + " " + api.UNAVAILABLE;
      }
    } catch (_ignoreCount) {}
    return out;
  };

  // {ok: true} or {ok: false, cause}: GET <endpoint>/json/version within timeoutMs. open(url, timeoutMs) returns the HTTP
  // status and throws as java.net does; the tests give their own.
  api.probe = function (endpoint, timeoutMs, open) {
    var base = text(endpoint).replace(/\/+$/, "").replace(/\/json(\/(list|version))?$/, "");
    if (!base.length) {
      return { ok: false, cause: "no Studio browser for this conversation" };
    }
    var timeout = Number(timeoutMs) || 1500;
    var opener = open || function (url, ms) {
      var connection = new java.net.URL(url).openConnection();
      connection.setConnectTimeout(ms);
      connection.setReadTimeout(ms);
      try {
        return Number(connection.getResponseCode());
      } finally {
        try {
          connection.disconnect();
        } catch (_ignoreDisconnect) {}
      }
    };
    try {
      var status = opener(base + "/json/version", timeout);
      if (status >= 200 && status < 300) {
        return { ok: true };
      }
      return { ok: false, cause: "HTTP " + status + " on /json/version" };
    } catch (error) {
      return { ok: false, cause: api.causeOf(error, timeout) };
    }
  };
})();
