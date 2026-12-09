// Run: node --test tests/scripts/validate_batch_time_budget.cjs
// batch-call chained its calls with no time bound of its own: each lock wait was bounded (30 s for a write, 120 s for a
// requestable-execute in a Studio) but not their sum, so a batch ran 66 s and the client ended it as mcp_timeout without
// a word on what ran (feedback group de16fa01, ACOSS, x4). A batch now starts no call after about 40 s and answers
// partial with resume.fromOpIndex; the lock waits of its calls stop at its deadline, read on the HTTP request they share.
// The batch runs here for real (js/tools_batch_call.js), on a fake clock, with an internal requester that answers each
// call after the time it is given.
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

const LIST = n => Array.from({ length: n }, () => ({ tool: 'project-list' }));

test('a batch starts no call after about 40 s: partial, the calls left not_run, resume.fromOpIndex', () => {
  const w = world({ answers: () => ({ status: 'ok', ms: 15000 }) });
  const answer = batch(w, { calls: LIST(5) });
  assert.equal(w.seen.length, 3, 'three calls of 15 s: the fourth would start at 45 s');
  assert.equal(answer.status, 'partial');
  assert.equal(answer.stop.code, 'time_budget');
  assert.equal(answer.stop.opIndex, 3);
  assert.equal(answer.resume.fromOpIndex, 3);
  assert.equal(answer.resume.remaining, 2);
  assert.equal(answer.resume.canResume, true);
  assert.deepEqual(answer.calls.map(c => c.status), ['applied', 'applied', 'applied', 'not_run', 'not_run']);
  assert.deepEqual(answer.calls.slice(3).map(c => c.phase), ['time_budget', 'time_budget']);
  assert.equal(answer.summary.notRunCalls, 2);
  assert.equal(answer.summary.failedCalls, 0);
  assert.match(answer.message, /time budget of 40 s/);
  assert.match(answer.message, /resumeFrom: 3/);
});

test('the calls of the batch read its deadline on the request they share, and it is gone after the batch', () => {
  const w = world({ answers: () => ({ status: 'ok', ms: 2000 }) });
  const started = w.clock.now;
  const answer = batch(w, { calls: LIST(3) });
  assert.equal(answer.status, 'ok');
  assert.equal(answer.stop, null);
  w.seen.forEach(call => {
    assert.equal(call.http, w.request, 'the batch passes its own HTTP request to its calls');
    assert.equal(Number(call.deadline), started + 40000);
  });
  assert.equal(w.request.getAttribute('lib_ConvertigoMCP.batchDeadline'), null);
});

test('sent again with resumeFrom, the batch runs the calls left', () => {
  const w = world({ answers: () => ({ status: 'ok', ms: 15000 }) });
  const answer = batch(w, { calls: LIST(5), resumeFrom: '3' });
  assert.equal(w.seen.length, 2);
  assert.equal(answer.status, 'ok');
  assert.equal(answer.summary.skippedCalls, 3);
  assert.equal(answer.resume.fromOpIndex, 5);
});

test('one call longer than the budget still runs: a batch always makes progress', () => {
  const w = world({ answers: () => ({ status: 'ok', ms: 50000 }) });
  const answer = batch(w, { calls: LIST(2) });
  assert.equal(w.seen.length, 1);
  assert.equal(answer.resume.fromOpIndex, 1);
  assert.equal(answer.status, 'partial');
});

test('a call whose lock wait the deadline ended changed nothing: not_run, and the batch resumes at it', () => {
  const cut = 'Another write has held the projects of this Studio for more than 12 s: this call waited and changed nothing. ' +
    'Send it again in a moment; if it keeps failing, a Studio dialog may be waiting for an answer. (the time budget of the batch-call ended this wait.)';
  const w = world({ answers: index => (index === 1 ? { error: { message: cut }, ms: 12000 } : { status: 'ok', ms: 1000 }) });
  const answer = batch(w, { calls: LIST(3) });
  assert.equal(w.seen.length, 2);
  assert.equal(answer.status, 'partial');
  assert.equal(answer.stop.code, 'time_budget');
  assert.equal(answer.resume.fromOpIndex, 1, 'the call that changed nothing runs again');
  assert.deepEqual(answer.calls.map(c => c.status), ['applied', 'not_run', 'not_run']);
  assert.equal(answer.summary.failedCalls, 0);
  assert.deepEqual(answer.resume.failedOpIds, []);
  // a lock wait that failed on its own bound stays a failed call, as before
  const other = world({ answers: index => (index === 1 ? { error: { message: 'Another write has held the projects of this Studio for more than 30 s: this call waited and changed nothing.' } } : { status: 'ok' }) });
  const failed = batch(other, { calls: LIST(3) });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.resume.fromOpIndex, 2);
});

test('the write lock of the Studio waits until the batch deadline at most, and says so', () => {
  const w = world();
  w.sandbox.include('js/util.js');
  w.sandbox.include('js/databaseobject_studio.js');
  const lock = new FakeLock(false);
  w.share.set('lib_ConvertigoMCP.studioTree', lock);
  w.request.setAttribute('lib_ConvertigoMCP.batchDeadline', String(w.clock.now + 7000));
  assert.throws(() => w.sandbox.C8O.dbo.withStudioLock(() => 'ran', 'tree-apply under App'), error => {
    assert.match(error.message, /more than 7 s/);
    assert.match(error.message, /the time budget of the batch-call ended this wait/);
    return true;
  });
  assert.deepEqual(lock.asked, [7000]);
  // past the deadline: one second, not 30
  w.request.setAttribute('lib_ConvertigoMCP.batchDeadline', String(w.clock.now - 5000));
  assert.throws(() => w.sandbox.C8O.dbo.withStudioLock(() => 'ran', 'x'));
  assert.equal(lock.asked[1], 1000);
  // outside a batch: the usual 30 s, and the usual words
  w.request.removeAttribute('lib_ConvertigoMCP.batchDeadline');
  assert.throws(() => w.sandbox.C8O.dbo.withStudioLock(() => 'ran', 'x'), error => {
    assert.match(error.message, /more than 30 s/);
    assert.doesNotMatch(error.message, /time budget/);
    return true;
  });
  assert.equal(lock.asked[2], 30000);
  // a free lock runs the work
  w.share.set('lib_ConvertigoMCP.studioTree', new FakeLock(true));
  assert.equal(w.sandbox.C8O.dbo.withStudioLock(() => 'ran', 'x'), 'ran');
});

test('a requestable-execute in a Studio waits until the batch deadline at most, not 120 s', () => {
  const w = world();
  w.sandbox.include('js/util.js');
  const lock = new FakeLock(false);
  w.share.set('lib_ConvertigoMCP.studioExecute', lock);
  w.request.setAttribute('lib_ConvertigoMCP.batchDeadline', String(w.clock.now + 9000));
  const plan = { requestable: 'App.list', authenticatedUser: '' };
  assert.throws(() => w.sandbox.C8O.requestable.beginStudioExecution(plan), error => {
    assert.match(error.message, /Nothing ran/);
    assert.match(error.message, /the time budget of the batch-call ended this wait/);
    return true;
  });
  assert.deepEqual(lock.asked, [9000]);
  w.request.removeAttribute('lib_ConvertigoMCP.batchDeadline');
  assert.throws(() => w.sandbox.C8O.requestable.beginStudioExecution({ requestable: 'App.list' }), error => {
    assert.doesNotMatch(error.message, /time budget/);
    return true;
  });
  assert.equal(lock.asked[1], 120000);
});

test('the tool description tells the budget and how to resume', () => {
  const yaml = read('_c8oProject/sequences/tools_batch_call.yaml');
  assert.match(yaml, /A batch starts no call after about 40 s, so the client does not end it: the calls left answer not_run and changed nothing; send the same calls again with resumeFrom set to resume\.fromOpIndex\./);
});
