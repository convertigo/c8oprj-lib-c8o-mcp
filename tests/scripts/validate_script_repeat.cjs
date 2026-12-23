// Run: node --test tests/scripts/validate_script_repeat.cjs
// A sequence failed 12 times on the same script error while its code did not change (TigoAccess 40903a3a, 22/12).
// requestable-execute keeps a script error of a sequence per run: the digest of its code, followed through (its steps,
// the sequences and transactions they call, the js/ files included and the files they include), and the values of the
// call. Only an error the engine reports as "A Javascript evaluation error has occured" (not a wrapped Java exception) is
// refused at the third run with the same code and the same values, and only while nothing was written in the
// conversation since: that text covers a script Rhino cannot compile, but also a value it cannot convert or a Java
// method it cannot find for the values given (trial of 23/12), so other values always run. Any other script error
// (TypeError, a SyntaxError of JSON.parse, a wrapped Java exception, a thrown Error) may depend on the data and is only
// noted. The error texts are real answers of an 8.5 engine; the same cases run in Rhino 1.9.3
// (validate_rhino_round_2312.cjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

class FakeMap {
  constructor() { this.map = new Map(); }
  get(key) { return this.map.has(key) ? this.map.get(key) : null; }
  put(key, value) { this.map.set(key, value); }
  remove(key) { this.map.delete(key); }
  size() { return this.map.size; }
  keySet() { const keys = [...this.map.keys()]; return { toArray: () => keys }; }
}

function engine(code) {
  const clock = { now: Date.UTC(2026, 11, 22, 9, 0, 0) };
  const headers = { 'X-Convertigo-Conversation-Id': 'conv-1' };
  const values = new Map();
  const mark = { value: '' };
  const server = { get: key => (values.has(key) ? values.get(key) : null), set: (key, value) => values.set(key, value) };
  const host = { now: () => clock.now, digest: value => crypto.createHash('sha256').update(value, 'utf8').digest('hex'), newMap: () => new FakeMap() };
  const jlist = items => ({ size: () => items.length, get: i => items[i] });
  const step = (name, text, extra) => Object.assign({ getName: () => name, getClass: () => ({ getName: () => 'SimpleStep' }),
    toXml: () => '<step name="' + name + '">' + text() + '</step>' }, extra || {});
  // a called sequence (its step includes a file) and a called transaction
  const called = { getName: () => 'helper', getQName: () => 'Shop.helper', getClass: () => ({ getName: () => 'GenericSequence' }),
    toXml: () => '<sequence/>', getAllSteps: () => jlist([step('helperStep', () => code.helper)]) };
  const transaction = { getName: () => 'list', getQName: () => 'Shop.db.list', getClass: () => ({ getName: () => 'SqlTransaction' }),
    toXml: () => '<transaction sql="' + code.sql + '"/>' };
  const inner = step('inner', () => code.inner);
  const sequence = { getName: () => 'importAll', getQName: () => 'Shop.importAll', getClass: () => ({ getName: () => 'GenericSequence' }),
    toXml: () => '<sequence/>', getAllSteps: () => jlist([step('main', () => code.main),
      step('loop', () => '', { getSteps: () => jlist([inner]) }),
      step('callHelper', () => '', { getTargetSequence: () => called }),
      step('callList', () => '', { getTargetTransaction: () => transaction, getSourceTransaction: () => 'Shop.db.list' })]) };
  const project = { getDirPath: () => '/projects/Shop', getSequenceByName: () => sequence };
  const Engine = { theApp: { databaseObjectsManager: { getOriginalProjectByName: () => project } } };
  const XMLUtils = { getDefaultDocumentBuilder: () => ({ newDocument: () => ({}) }), prettyPrintDOM: node => String(node) };
  const ctx = {
    C8O: { writeJournal: { writeMark: () => mark.value } },
    java: {
      lang: { System: { currentTimeMillis: () => clock.now }, String: function (bytes) { return { toString: () => bytes }; } },
      nio: { file: { Paths: { get: (dir, file) => file }, Files: { readAllBytes: file => {
        if (!(file in code.files)) { throw new Error('no file ' + file); }
        return code.files[file];
      } } } }
    },
    Packages: { com: { twinsoft: { convertigo: { engine: { Engine, util: { XMLUtils } } } } } },
    context: { server, httpServletRequest: { getHeader: name => headers[name] || null } }
  };
  vm.createContext(ctx);
  ctx.include = file => {
    if (file === 'js/repeated_failure.js') {
      ctx.C8O.repeatedFailure = { host };
    }
    if (file === 'js/before_guard.js') {
      ctx.C8O.beforeGuard = { host };
    }
    vm.runInContext(read(file), ctx, { filename: file });
  };
  ctx.include('js/util.js');
  return { R: ctx.C8O.requestable, project, sequence, headers, mark, server: { values } };
}

const plan = variables => ({ requestable: 'Shop.importAll', project: 'Shop', name: 'importAll', isSequence: true, variables });
// Real answers of an 8.5 engine (French locale), tests/fixtures/engine-errors/r1222-8.5-fr.json: a script the engine
// cannot compile (in the step, in a file included by an included file), errors of a script that runs (TypeError, a
// SyntaxError of JSON.parse, a wrapped Java exception, a thrown Error), and an error that is no script error.
const REAL = JSON.parse(read('tests/fixtures/engine-errors/r1222-8.5-fr.json'));
const fail = kind => ({ status: 'error', error: JSON.parse(JSON.stringify(REAL.errors[kind])) });
const failure = fail;
const COMPILE = 'compile';

const code0 = () => ({ main: 'include("js/import.js"); main();', inner: 'x = 1;', helper: 'include("js/helper.js");', sql: 'SELECT 1',
  files: { 'js/import.js': 'include("js/lib.js"); function main() { }', 'js/lib.js': 'var a = 1 b', 'js/helper.js': 'var h = 1;' } });

function run(e, variables, answer) {
  const call = plan(variables);
  e.R.guardScriptRun(call, e.project, e.sequence);
  e.R.afterCall(call, answer);
  return answer;
}

const refusedRun = e => assert.throws(() => e.R.guardScriptRun(plan({ id: '1' }), e.project, e.sequence), /Refused without running anything/);
const runs = (e, why) => assert.doesNotThrow(() => e.R.guardScriptRun(plan({ id: '1' }), e.project, e.sequence), why);

test('an evaluation error is refused at the third run with the same code and the same values; other values run', () => {
  const code = code0();
  const e = engine(code);
  run(e, { id: '1' }, fail(COMPILE));
  const second = run(e, { id: '1' }, fail(COMPILE));
  assert.match(second.error.scriptNote, /^Failure 2 of Shop\.importAll with this same script error, on this same code and these same values: the next run with this code and these values is refused, until one of them changes or something is written\./);
  // the cause as the engine gives it, with the place the Rhino message names; the refusal never says the script cannot
  // compile: the same run failed twice, change the code or the values
  assert.throws(() => e.R.guardScriptRun(plan({ id: '1' }), e.project, e.sequence),
    /^Error: Refused without running anything: this same run of Shop\.importAll, with the same code \(its steps, the sequences and transactions they call, the js\/ files included\) and the same values, already failed 2 times in this conversation on this error, with nothing written since: "Step R1222\.sq:compile\.st:Script \(SimpleStep\) failed: erreur de syntaxe \(expression#1\)"\. Running it again as it is gives that error\. Change the code .* or the values of the call, then run it;/);
  assert.doesNotThrow(() => e.R.guardScriptRun(plan({ id: '3' }), e.project, e.sequence), 'other values run');
  // failures with values that change each time are never refused
  const changing = engine(code0());
  for (let i = 0; i < 4; i++) {
    assert.doesNotThrow(() => changing.R.guardScriptRun(plan({ id: String(i) }), changing.project, changing.sequence));
    run(changing, { id: String(i) }, fail(COMPILE));
  }
  // a compile error in a file included by an included file names that file
  const inc = engine(code0());
  run(inc, { id: '1' }, fail('includer'));
  run(inc, { id: '1' }, fail('includer'));
  assert.throws(() => inc.R.guardScriptRun(plan({ id: '1' }), inc.project, inc.sequence), /with nothing written since: "Step R1222\.sq:includer\.st:Script \(SimpleStep\) failed: erreur de syntaxe \(js\/inner\.js#1\)"/);
  e.headers['X-Convertigo-Conversation-Id'] = 'conv-2';
  runs(e, 'another conversation runs it');
  e.headers['X-Convertigo-Conversation-Id'] = 'conv-1';
  refusedRun(e);
});

test('a value Rhino cannot convert, or a Java method it cannot find for the values, never blocks the run with the right value (trial of 23/12)', () => {
  // the engine reports these as "A Javascript evaluation error" too: substring(debut) with debut = "x", Thread.sleep("dix"),
  // ArrayList.get(null) with a variable left out
  for (const kind of ['convert', 'sleep', 'missingMethod']) {
    assert.match(REAL.errors[kind].details, /A Javascript evaluation error has occured: (?!Wrapped )/, kind + ' is an evaluation error');
    const e = engine(code0());
    run(e, { debut: 'x' }, fail(kind));
    run(e, { debut: 'x' }, fail(kind));
    assert.doesNotThrow(() => e.R.guardScriptRun(plan({ debut: '2' }), e.project, e.sequence), kind + ': the corrected value runs');
    run(e, { debut: '2' }, { status: 'ok', payload: {} });
    assert.doesNotThrow(() => e.R.guardScriptRun(plan({ debut: 'x' }), e.project, e.sequence), kind + ': a success forgot the failures');
    // the same wrong value a third time, nothing changed: it fails again, the run is refused
    run(e, { debut: 'x' }, fail(kind));
    run(e, { debut: 'x' }, fail(kind));
    assert.throws(() => e.R.guardScriptRun(plan({ debut: 'x' }), e.project, e.sequence), /this same run of Shop\.importAll/, kind);
  }
});

test('a fix anywhere in the code it runs, or any write of the conversation, runs it again (case a)', () => {
  const changes = [
    ['a file included by an included file', c => { c.files['js/lib.js'] = 'var a = 1; var b;'; }],
    ['a file included by a called sequence', c => { c.files['js/helper.js'] = 'var h = 2;'; }],
    ['a step of a called sequence', c => { c.helper = 'include("js/helper.js"); h++;'; }],
    ['a called transaction', c => { c.sql = 'SELECT 2'; }],
    ['a nested step', c => { c.inner = 'x = 2;'; }]
  ];
  for (const [what, change] of changes) {
    const code = code0();
    const e = engine(code);
    run(e, { id: '1' }, fail(COMPILE));
    run(e, { id: '1' }, fail(COMPILE));
    refusedRun(e);
    change(code);
    runs(e, what);
  }
  // a write recorded in the conversation (a fix outside what the digest follows): it runs, and counts from 1 again
  const e = engine(code0());
  run(e, { id: '1' }, fail(COMPILE));
  run(e, { id: '1' }, fail(COMPILE));
  refusedRun(e);
  e.mark.value = '1766400000000:1';
  runs(e, 'a write since the last failure');
  run(e, { id: '1' }, fail(COMPILE));
  runs(e, 'one failure after the write');
  run(e, { id: '1' }, fail(COMPILE));
  refusedRun(e);
});

test('an error of a script that runs is only noted: the data may change it (case b)', () => {
  for (const kind of ['runtime', 'parse', 'wrapped', 'thrower', 'newFunction']) {
    const e = engine(code0());
    run(e, { id: '1' }, fail(kind));
    const second = run(e, { id: '1' }, fail(kind));
    assert.match(second.error.scriptNote, /with this same script error, on this same code and these same values: it fails again unless the data, the symbols or the session it reads changed\./);
    runs(e, 'rows added since: the same values run again');
    run(e, { id: '1' }, fail(kind));
    runs(e, 'never refused');
  }
  // a success forgets the failures; a failure that is no script error is not counted here
  const e = engine(code0());
  run(e, { id: '1' }, fail(COMPILE));
  run(e, { id: '1' }, fail(COMPILE));
  e.mark.value = 'x';
  run(e, { id: '4' }, { status: 'ok', payload: {} });
  e.mark.value = '';
  runs(e, 'a success cleared the count');
  const e2 = engine(code0());
  for (let i = 0; i < 3; i++) {
    run(e2, { id: '1' }, fail('unknownSequence'));
  }
  runs(e2, 'not a script error');
});

test('requestable-execute guards a sequence before running it, and keeps digests and the cause only', () => {
  assert.match(read('js/util.js'), /C8O\.requestable\.guardSignIn\(executionPlan, knownSequence\);\n[^\n]*\n\s+C8O\.requestable\.guardScriptRun\(executionPlan, seqProject, knownSequence\);/);
  const code = code0();
  code.main = 'var password = "Secret-Value-42"; }';
  const e = engine(code);
  run(e, { password: 'Other-Secret-7' }, fail(COMPILE));
  const kept = JSON.stringify([...e.server.values.get('lib_ConvertigoMCP.sameCauseFailures').map.values()]);
  assert.match(kept, /erreur de syntaxe/);
  assert.doesNotMatch(kept, /Secret-Value-42|Other-Secret-7/);
});
