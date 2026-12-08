// Run: node --test tests/scripts/validate_nocode_token_check_retry.cjs
// A redeploy of C8Oforms unloads it for about 46 s, and the check of a No Code MCP token (a C8Oforms sequence) answered
// 503 nocode_token_check_unavailable at once for every call in that time: two such answers ended a No Code Tigo turn on
// test-nocode (08/12). js/mcp_auth.js now asks the check again with a backoff, within 50 s of the first try and 60 s of
// the start of the outage the engine saw, then answers 503; a refusal of C8Oforms is never asked again. The harness is
// the one of validate_handshake_auth.cjs, with a fake clock that sleeps move and a fake C8Oforms.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const sleeps = [];
const clock = { now: Date.UTC(2026, 10, 16, 14, 34, 0) };

class ConcurrentHashMap {
  constructor() { this.map = new Map(); }
  get(key) { return this.map.has(String(key)) ? this.map.get(String(key)) : null; }
  put(key, value) { const previous = this.get(key); this.map.set(String(key), String(value)); return previous; }
  remove(key) { const previous = this.get(key); this.map.delete(String(key)); return previous; }
  replace(key, oldValue, newValue) {
    if (this.get(key) !== String(oldValue)) { return false; }
    this.map.set(String(key), String(newValue));
    return true;
  }
  size() { return this.map.size; }
  clear() { this.map.clear(); }
  entrySet() {
    const map = this.map;
    const keys = [...map.keys()];
    let at = -1;
    return { iterator: () => ({
      hasNext: () => at + 1 < keys.length,
      next: () => { at++; const key = keys[at]; return { getKey: () => key, getValue: () => map.get(key) }; },
      remove: () => map.delete(keys[at])
    }) };
  }
}

class JavaString {
  constructor(value) { this.text = Buffer.isBuffer(value) ? value.toString('utf8') : String(value); }
  getBytes() { return Buffer.from(this.text, 'utf8'); }
  toString() { return this.text; }
}

const known = {
  'java.lang.String': JavaString,
  'java.lang.System': { currentTimeMillis: () => clock.now, getProperty: () => null },
  'java.util.Date': class { constructor(ms) { this.ms = ms; } },
  'java.text.SimpleDateFormat': class { setTimeZone() {} format(date) { return new Date(date.ms).toISOString(); } },
  'java.util.TimeZone': { getTimeZone: () => null },
  'java.util.UUID': { randomUUID: () => crypto.randomUUID() },
  'java.util.Base64': {
    getUrlEncoder: () => ({ withoutPadding: () => ({ encodeToString: (bytes) => Buffer.from(bytes).toString('base64url') }) }),
    getUrlDecoder: () => ({ decode: (text) => Buffer.from(String(text), 'base64url') })
  },
  'java.security.MessageDigest': {
    isEqual: (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0,
    getInstance: () => ({ digest: (bytes) => crypto.createHash('sha256').update(bytes).digest() })
  },
  'javax.crypto.Mac': {
    getInstance: () => {
      let key = null;
      return { init(spec) { key = spec.key; }, doFinal: (bytes) => crypto.createHmac('sha256', key).update(bytes).digest() };
    }
  },
  'javax.crypto.spec.SecretKeySpec': class { constructor(bytes) { this.key = Buffer.from(bytes); } },
  'java.util.concurrent.ConcurrentHashMap': ConcurrentHashMap,
  'org.mozilla.javascript.Synchronizer': function (fn) { return fn; },
  'java.nio.charset.StandardCharsets': { UTF_8: 'UTF-8' },
  'java.lang.Thread': { sleep: (ms) => { sleeps.push(Number(ms)); clock.now += Number(ms); } }
};

function javaPackage(prefix) {
  return new Proxy(function () {}, {
    get(_target, property) {
      if (typeof property === 'symbol') { return () => ''; }
      const name = prefix ? prefix + '.' + property : property;
      return Object.prototype.hasOwnProperty.call(known, name) ? known[name] : javaPackage(name);
    },
    apply() { return javaPackage(prefix + '()'); },
    construct() { return javaPackage(prefix + '()'); }
  });
}

// The signing key and the admin check read the token store and the session: replaced by fixed answers. Each full check
// (validate) is counted.
function loadAuth() {
  const source = fs.readFileSync(path.join(root, 'js/mcp_auth.js'), 'utf8')
    .replace('function signingKey() {', 'function signingKey() { return "test-signing-key-0123456789abcdefghijklmnop";')
    .replace('function requireWebAdmin(contextObject) {', 'function requireWebAdmin(contextObject) { return;')
    .replace('function validate(token, contextObject) {', 'function validate(token, contextObject) { C8O.checks = (C8O.checks || 0) + 1;')
    .replace('function callSequence(contextObject, project, sequence, variables) {',
      'function callSequence(contextObject, project, sequence, variables) { if (C8O.fakeCallSequence) { return C8O.fakeCallSequence(project, sequence, variables); }');
  const Packages = javaPackage('');
  const sandbox = { Packages, java: Packages.java, javax: Packages.javax, C8O: {} };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'mcp_auth.js' });
  const auth = sandbox.C8O.mcpAuth;
  auth.checks = () => sandbox.C8O.checks || 0;
  auth.c8oforms = (fn) => { sandbox.C8O.fakeCallSequence = fn; };
  return auth;
}


function engine() {
  const shared = new Map();
  return { get: (key) => (shared.has(key) ? shared.get(key) : null), set: (key, value) => shared.set(key, value), shared };
}

function httpRequest(server, token) {
  const attributes = new Map();
  return {
    server,
    httpServletRequest: {
      getHeader: (name) => (String(name).toLowerCase() === 'authorization' && token ? 'Bearer ' + token : null),
      getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : null),
      setAttribute: (name, value) => attributes.set(name, value)
    }
  };
}

// A token C8Oforms signed (the MCP only decodes it and asks C8Oforms).
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const NOCODE_TOKEN = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ iss: 'C8Oforms', user: 'u1', scope: 'forms:write' }), 'sig'].join('.');
const CALL = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nocode-form-list', arguments: {} } });
const ACCEPTED = { status: 'ok', authenticated: true, user: 'gregoryv@convertigo.com', payload: { scope: 'forms:write', user: 'u1' } };

// C8Oforms unloaded until upAt: the engine throws "Unknown project", then it answers.
function redeployedUntil(upAt, calls) {
  return (project, sequence) => {
    calls.push({ project, sequence, at: clock.now });
    if (clock.now < upAt) {
      throw new Error('Unknown project "C8Oforms"');
    }
    return ACCEPTED;
  };
}

test('a check during a redeploy of 46 s waits for C8Oforms with a backoff, then authenticates', () => {
  const auth = loadAuth();
  const server = engine();
  const calls = [];
  const t0 = clock.now;
  sleeps.length = 0;
  auth.c8oforms(redeployedUntil(t0 + 46000, calls));
  const result = auth.authenticateRequest(httpRequest(server, NOCODE_TOKEN), CALL);
  assert.equal(result.authenticated, true);
  assert.equal(result.kind, 'nocode');
  assert.equal(result.user, 'gregoryv@convertigo.com');
  assert.deepEqual(sleeps.slice(0, 6), [500, 1000, 2000, 3000, 4000, 4000]);
  assert.ok(clock.now - t0 >= 46000 && clock.now - t0 <= 46000 + 4000, String(clock.now - t0));
  assert.equal(server.get('lib_ConvertigoMCP.nocodeCheckOutage'), null, 'the check that ran clears the outage');
});

test('C8Oforms still down after 50 s: 503 nocode_token_check_unavailable, retryable, under the hosts\' 60 s', () => {
  const auth = loadAuth();
  const server = engine();
  const calls = [];
  const t0 = clock.now;
  auth.c8oforms(redeployedUntil(Infinity, calls));
  const result = auth.authenticateRequest(httpRequest(server, NOCODE_TOKEN), CALL);
  assert.equal(result.authenticated, false);
  assert.equal(result.retryable, true);
  assert.equal(result.error.code, 'nocode_token_check_unavailable');
  assert.match(result.error.message, /^C8Oforms could not check the MCP token for (4\d|50) s \(it is probably being deployed\)\. The token was not refused: retry the call\.$/);
  assert.match(result.error.details, /Unknown project "C8Oforms"/);
  assert.ok(clock.now - t0 <= 50000, String(clock.now - t0));
  assert.ok(calls.length >= 10, 'asked again: ' + calls.length);
});

test('the outage is shared: a call late in it waits for what is left of 60 s, a call after it fails at once', () => {
  const auth = loadAuth();
  const server = engine();
  const calls = [];
  const t0 = clock.now;
  auth.c8oforms(redeployedUntil(Infinity, calls));
  auth.authenticateRequest(httpRequest(server, NOCODE_TOKEN), CALL);
  // 50 s after the outage started (the first call gave up then): 10 s of the 60 s of the outage left
  clock.now = t0 + 50000;
  let started = clock.now;
  const late = auth.authenticateRequest(httpRequest(server, NOCODE_TOKEN), CALL);
  assert.equal(late.error.code, 'nocode_token_check_unavailable');
  assert.ok(clock.now - started <= 10000 && clock.now - started >= 9000, String(clock.now - started));
  // 70 s after it started: no wait at all
  clock.now = t0 + 70000;
  started = clock.now;
  const before = calls.length;
  const after = auth.authenticateRequest(httpRequest(server, NOCODE_TOKEN), CALL);
  assert.equal(after.error.code, 'nocode_token_check_unavailable');
  assert.equal(clock.now, started, 'answered at once');
  assert.equal(calls.length, before + 1, 'one try');
  assert.match(after.error.message, /just now/);
  // two quiet minutes without a failed check: a new outage gets its whole budget again
  clock.now += 120000;
  started = clock.now;
  auth.authenticateRequest(httpRequest(server, NOCODE_TOKEN), CALL);
  assert.ok(clock.now - started >= 40000, String(clock.now - started));
});

test('a token C8Oforms refused is answered at once, never asked again', () => {
  const auth = loadAuth();
  const server = engine();
  const calls = [];
  auth.c8oforms((project, sequence) => { calls.push(sequence); return { status: 'error', authenticated: false, error: { code: 'revoked_token', message: 'MCP token has been revoked.' } }; });
  const started = clock.now;
  const result = auth.authenticateRequest(httpRequest(server, NOCODE_TOKEN), CALL);
  assert.equal(result.authenticated, false);
  assert.equal(result.retryable, undefined);
  assert.equal(result.error.code, 'revoked_token');
  assert.equal(calls.length, 1);
  assert.equal(clock.now, started);
});

test('an error document of the engine instead of the answer of C8Oforms is a check that did not run, not a refusal', () => {
  const auth = loadAuth();
  const server = engine();
  let n = 0;
  auth.c8oforms(() => (++n < 3 ? { document: { error: { code: '-1', message: 'Project C8Oforms is being loaded' } } } : ACCEPTED));
  const result = auth.authenticateRequest(httpRequest(server, NOCODE_TOKEN), CALL);
  assert.equal(result.authenticated, true);
  assert.equal(n, 3);
});

test('the endpoint still answers a check that did not run with 503, and tells the Bridge', () => {
  const endpoint = fs.readFileSync(path.join(root, '_c8oProject/sequences/mcp_endpoint.yaml'), 'utf8');
  assert.match(endpoint, /if \(mcpAuthentication && mcpAuthentication\.retryable === true\) \{/);
  assert.match(endpoint, /status: "503",/);
  assert.match(endpoint, /C8O\.mcpAuth\.noteRetryableAnswer\(context, 503, parseError\.data\.code\);/);
});
