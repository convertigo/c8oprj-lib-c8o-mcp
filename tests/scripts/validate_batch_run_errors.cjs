// Run: node --test tests/scripts/validate_batch_run_errors.cjs
// batch-call answered "ok" when a requestable-execute it ran failed (trial of 23/12): requestable-execute answers a run
// that failed inside its result ({result: {status: "error", error}}), which batch-call read as an applied call. Such a call
// is now failed (phase requestable_run), the batch partial with the run and its cause in its message, and the batch still
// runs to its end as before (a failed run never stopped it). The answers are real answers of an 8.5 engine
// (tests/fixtures/engine-errors/r1222-8.5-fr.json); the batch runs for real (js/tools_batch_call.js) as in
// validate_batch_time_budget.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

// Any engine class the files touch while they load: a function that answers itself for any property, call or new.
function deep(overrides) {
  const target = function () {};
  return new Proxy(target, {
    get: (_t, key) => {
      if (key === Symbol.toPrimitive) return () => '';
      if (overrides && key in overrides) return overrides[key];
      return deep(null);
    },
    apply: () => deep(null),
    construct: () => deep(null)
  });
}

class FakeRequest {
  constructor() { this.attributes = new Map(); }
  setAttribute(key, value) { this.attributes.set(key, value); }
  getAttribute(key) { return this.attributes.has(key) ? this.attributes.get(key) : null; }
  removeAttribute(key) { this.attributes.delete(key); }
}

class FakeLock {
  constructor(free) { this.free = free; this.holds = 0; this.asked = []; }
  tryLock(ms) { this.asked.push(Number(ms)); if (this.free) { this.holds++; return true; } return false; }
  getHoldCount() { return this.holds; }
  unlock() { this.holds--; }
}

// world: the files of the MCP loaded in one scope, as an engine sequence includes them.
function world(options = {}) {
  const clock = { now: 1_800_000_000_000 };
  const request = new FakeRequest();
  const share = new Map();
  const seen = [];
  const answers = options.answers || (() => ({ status: 'ok' }));
  class InternalRequester {
    constructor(map, http) { this.map = map; this.http = http; }
    processRequest() {
      const sequence = this.map.get('__sequence');
      const index = seen.length;
      // what a call of the batch reads of its deadline, on the request the batch shares with it
      seen.push({ sequence, http: this.http, deadline: this.http ? this.http.getAttribute('lib_ConvertigoMCP.batchDeadline') : null, at: clock.now });
      const answer = answers(index, sequence, clock);
      clock.now += answer.ms === undefined ? 1000 : answer.ms;
      const result = Object.assign({}, answer);
      delete result.ms;
      return { getDocumentElement: () => ({ json: { document: result.error ? result : { result } } }) };
    }
  }
  const Engine = {
    isStudioMode: () => true,
    theApp: {
      databaseObjectsManager: { getOriginalProjectByName: () => ({ getSequenceByName: name => ({ getName: () => name, getVariablesList: () => { throw new Error('none'); } }) }) },
      getShareServerMap: () => ({ get: key => (share.has(key) ? share.get(key) : null), set: (key, value) => share.set(key, value) })
    }
  };
  const java = {
    lang: deep({ System: { currentTimeMillis: () => clock.now }, String: deep({}) }),
    util: deep({ HashMap: class extends Map { put(key, value) { this.set(key, value); } }, concurrent: deep({ TimeUnit: { MILLISECONDS: 'ms' } }) }),
    io: deep({ File: function () {} })
  };
  const Packages = deep({
    java: deep({ lang: java.lang, util: java.util, io: java.io }),
    com: deep({ twinsoft: deep({ convertigo: deep({ engine: deep({
      Engine,
      requesters: { InternalRequester },
      util: deep({ XMLUtils: { XmlToJson: node => JSON.stringify(node.json) } })
    }) }) }) })
  });
  const sandbox = { C8O: {}, Packages, java, context: { httpServletRequest: request } };
  sandbox.include = file => vm.runInContext(read(file), sandbox, { filename: file });
  vm.createContext(sandbox);
  return { sandbox, clock, request, share, seen };
}

function batch(w, args) {
  w.sandbox.include('js/tools_batch_call.js');
  return plain(w.sandbox.C8O.mcp.batchCall(args));
}

const REAL = JSON.parse(read('tests/fixtures/engine-errors/r1222-8.5-fr.json'));
const RUN = { tool: 'requestable-execute', arguments: { requestable: 'R1222.okseq' } };
const answersOf = list => index => JSON.parse(JSON.stringify(list[index]));
const failedRun = kind => ({ result: { requestable: 'R1222.' + kind, status: 'error', truncated: false, error: REAL.errors[kind] } });

test('a requestable-execute whose run failed is a failed call, and the batch runs to its end, partial', () => {
  const w = world({ answers: answersOf([REAL.batchOkPayload, REAL.batchRunPayload, REAL.batchOkPayload]) });
  const answer = batch(w, { calls: [Object.assign({ id: 'a' }, RUN), Object.assign({ id: 'b' }, RUN), Object.assign({ id: 'c' }, RUN)] });
  assert.equal(w.seen.length, 3, 'the batch did not stop: a failed run never stopped it');
  assert.equal(answer.status, 'partial');
  assert.equal(answer.stop, null);
  assert.deepEqual(answer.calls.map(c => c.status), ['applied', 'failed', 'applied']);
  assert.equal(answer.calls[1].phase, 'requestable_run');
  assert.equal(answer.calls[1].errors[0].code, 'run_failed');
  assert.deepEqual(answer.summary, Object.assign({}, answer.summary, { successfulCalls: 2, failedCalls: 1 }));
  assert.deepEqual(answer.resume.failedOpIds, ['b']);
  assert.match(answer.message, /^Batch call completed with errors\. Runs that answered an error: b \(R1222\.thrower\): /);
  // the message of an Error the script throws is its own text, quoted as the call's payload already gives it: only quoted
  // values and e-mails are masked (requestable_failure.js withoutValues), not words the script put in its text
  assert.match(answer.message, /R1222\.thrower\): Client Dupont introuvable/);
});

test('the cause of a failed run is the engine message, the names it gives kept and the values masked', () => {
  const w = world({ answers: answersOf([failedRun('runtime'), failedRun('wrapped'), failedRun('compile'), REAL.batchOkPayload]) });
  const answer = batch(w, { calls: [RUN, RUN, RUN, RUN] });
  assert.equal(answer.status, 'partial');
  assert.equal(answer.summary.failedCalls, 3);
  assert.match(answer.message, /R1222\.runtime\): TypeError: Impossible de lire la propri\u00e9t\u00e9 "rows" de null/);
  assert.match(answer.message, /R1222\.wrapped\): Wrapped java\.net\.MalformedURLException: no protocol: nothing/);
  assert.match(answer.message, /R1222\.compile\): erreur de syntaxe/);
});

test('onError stop does not stop on a failed run, as before; a batch of runs that all succeed stays ok', () => {
  const w = world({ answers: answersOf([REAL.batchRunPayload, REAL.batchOkPayload]) });
  const answer = batch(w, { onError: 'stop', calls: [RUN, RUN] });
  assert.equal(w.seen.length, 2);
  assert.equal(answer.status, 'partial');
  const ok = world({ answers: answersOf([REAL.batchOkPayload, REAL.batchOkPayload]) });
  const fine = batch(ok, { calls: [RUN, RUN] });
  assert.equal(fine.status, 'ok');
  assert.equal(fine.message, 'Batch call completed.');
});

test('another tool that answers a status error inside its result is left as before', () => {
  const w = world({ answers: answersOf([{ result: { status: 'error', note: 'its own shape' } }]) });
  const answer = batch(w, { calls: [{ tool: 'project-list' }] });
  assert.equal(answer.calls[0].status, 'applied');
});
