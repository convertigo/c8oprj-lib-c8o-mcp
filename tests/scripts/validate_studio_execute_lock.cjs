const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// In the Studio every request runs on the one copy of each project the Studio edits, and a transaction runs on that
// copy: nine requestable-execute calls of an agent at once (Promise.all) all answered the branch of an invalid number,
// the same calls one by one answered right (passage A-legacy, 04/12). On an engine put in Studio mode the same sequence
// gave 24 wrong answers out of 24 in parallel, 0 out of 96 with the calls run one at a time; on a server, 0 out of 39.

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// java.util.concurrent.locks.ReentrantLock as the helpers use it. other: the hold of another thread, if any.
class FakeLock {
  constructor() { this.holds = 0; this.other = 0; this.waits = []; }
  tryLock(ms, unit) { this.waits.push([ms, unit]); if (this.other > 0) return false; this.holds++; return true; }
  getHoldCount() { return this.holds; }
  unlock() { if (this.holds < 1) throw new Error('IllegalMonitorStateException'); this.holds--; }
}

function load({ studio }) {
  const shared = new Map();
  const share = { get: key => (shared.has(key) ? shared.get(key) : null), set: (key, value) => { if (value == null) shared.delete(key); else shared.set(key, value); } };
  const monitors = [];
  const clock = { now: 50000 };
  const ctx = {
    C8O: {},
    context: { setAuthenticatedUser() {}, removeAuthenticatedUser() {} },
    java: {
      lang: { String: function (text) { this.intern = () => 'interned:' + text; }, System: { currentTimeMillis: () => clock.now } },
      util: { concurrent: { TimeUnit: { MILLISECONDS: 'ms' }, locks: { ReentrantLock: FakeLock } } }
    },
    Packages: {
      com: { twinsoft: { convertigo: { engine: { Engine: { isStudioMode: () => studio, theApp: { getShareServerMap: () => share } } } } } },
      org: { mozilla: { javascript: { Synchronizer: function (fn, lock) { return () => { monitors.push(lock); return fn(); }; } } } }
    }
  };
  vm.createContext(ctx);
  ctx.include = file => vm.runInContext(read(file), ctx, { filename: file });
  ctx.include('js/util.js');
  const R = ctx.C8O.requestable;
  R.endBefore = () => {};
  return { R, share, monitors, clock, lock: () => share.get('lib_ConvertigoMCP.studioExecute') };
}

test('on a server nothing waits: each call has its own copy of the project', () => {
  const { R, lock } = load({ studio: false });
  const plan = { requestable: 'Bonjour.Bonjour' };
  assert.equal(R.beginStudioExecution(plan), false);
  R.endStudioExecution(plan);
  R.endCall(plan);
  assert.equal(lock(), null, 'no lock is made');
});

test('in the Studio a call holds one JVM-wide lock from its start to the end of its call, and gives it back once', () => {
  const { R, share, monitors, lock } = load({ studio: true });
  const plan = { requestable: 'Bonjour.Bonjour' };
  assert.equal(R.beginStudioExecution(plan), true);
  assert.ok(lock() instanceof FakeLock);
  assert.deepEqual(monitors, ['interned:lib_ConvertigoMCP.studioExecute'], 'made once under an interned monitor');
  assert.deepEqual(lock().waits, [[120000, 'ms']], 'a call waits 2 min at most');
  assert.equal(lock().holds, 1);
  assert.deepEqual(JSON.parse(share.get('lib_ConvertigoMCP.studioExecute.holder')), { requestable: 'Bonjour.Bonjour', since: 50000 });
  assert.equal(R.beginStudioExecution(plan), false, 'the same call does not take it twice');
  R.endStudioExecution(plan);
  assert.equal(lock().holds, 0);
  assert.equal(share.get('lib_ConvertigoMCP.studioExecute.holder'), null);
  R.endStudioExecution(plan);
  R.endCall(plan);
  assert.equal(lock().holds, 0, 'given back once');
  const next = { requestable: 'Bonjour.Bonjour' };
  R.beginStudioExecution(next);
  R.endCall(next);
  assert.equal(lock().holds, 0, 'the end of the call gives it back when the step after the call did not');
  assert.equal(next.callEnded, true);
});

test('a call that waits more than 2 min runs nothing, ends its call and names the call that holds the lock', () => {
  const { R, share, clock, lock } = load({ studio: true });
  const first = { requestable: 'Bonjour.Bonjour' };
  R.beginStudioExecution(first);
  R.endStudioExecution(first);
  lock().other = 1;
  share.set('lib_ConvertigoMCP.studioExecute.holder', JSON.stringify({ requestable: 'Shop.sq:orders', since: 50000 }));
  clock.now = 92000;
  const plan = { requestable: 'Bonjour.Bonjour' };
  assert.throws(() => R.beginStudioExecution(plan), error => {
    assert.equal(error.code, 'studio_execute_in_progress');
    assert.match(error.message, /^Another requestable-execute call runs in this Studio \(Shop\.sq:orders, for 42 s\): in the Studio the calls run one at a time, because they share the projects the Studio edits\. Nothing ran; call again once it ends, and run the calls of a Studio one after another, not in parallel\.$/);
    return true;
  });
  assert.equal(plan.callEnded, true, 'the call is ended: authenticated user and before sessions given back');
  assert.equal(plan.studioExecutionHeld, undefined);
  assert.equal(lock().holds, 0);
});

test('a hold this thread kept from a call that stopped before its release is given back first', () => {
  const { R, lock } = load({ studio: true });
  const stopped = { requestable: 'Bonjour.Bonjour' };
  R.beginStudioExecution(stopped);
  assert.equal(lock().holds, 1, 'the call stopped here: no release');
  const plan = { requestable: 'Bonjour.Bonjour' };
  assert.equal(R.beginStudioExecution(plan), true);
  assert.equal(lock().holds, 1, 'one hold, the new one');
  R.endStudioExecution(plan);
  assert.equal(lock().holds, 0);
});

test('requestable-execute waits before it resets and configures the target, and gives the lock back right after the call', () => {
  const yaml = read('_c8oProject/sequences/tools_requestable_execute.yaml');
  assert.match(yaml, /↓ConfigureCalls \[steps\.SimpleStep-1763055844366\]: \n.*\n  expression: C8O\.requestable\.beginStudioExecution\(executionPlan\); C8O\.requestable\.configureExecutor\(executionPlan\);\n/);
  assert.match(yaml, /↓EndTargetLogs \[steps\.SimpleStep-1795772117204\]: \n    expression: C8O\.requestable\.endTargetLogs\(previousTargetNoLog\); C8O\.requestable\.endStudioExecution\(executionPlan\);\n/);
  const order = ['↓ConfigureCalls', '↓CallWrapper', '↓SwitchTarget', '↓EndTargetLogs', '↓BuildCompactResult'].map(step => yaml.indexOf(step));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'begin, call, release, then the end of the call');
  assert.ok(order.every(index => index > 0));
  const build = yaml.slice(order[4], yaml.indexOf('\n↓', order[4] + 1));
  assert.match(build, /C8O\.requestable\.endCall\(executionPlan\)/, 'the end of the call gives the lock back too');
});
