// Run: node --test tests/scripts/validate_call_variable_values.cjs
// A Toulouse agent gave a call variable fkX the value "idX", the name of the caller's variable: the engine sent the text
// "idX" (feedback group f1ed8472, 30/11). With no source, a StepVariable takes the JavaScript variable of its own name, then
// the context, then its value as literal text (RequestableStep.prepareForRequestable of the engine). Two guides of this MCP
// taught value: <requestVariable>. The guides no longer do, tree-apply warns on such a write, and project-lint reports it
// (SEQ-CALL-VARIABLE-NAME).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function api() {
  const ctx = { C8O: {} };
  vm.createContext(ctx);
  vm.runInContext(read('js/call_variable_values.js'), ctx, { filename: 'js/call_variable_values.js' });
  return ctx.C8O.callVariableValues;
}

test('a call variable whose value is the name of a sequence variable is reported, with the fix', () => {
  const A = api();
  const other = plain(A.finding({ qname: 'App.sq:save.st:call.fkClient', variable: 'fkClient', value: 'idClient', hasSource: false, callerVariables: ['idClient', 'label'] }));
  assert.equal(other.severity, 'error');
  assert.match(other.message, /value "idClient" is a literal text, not the sequence variable idClient: the call receives the text "idClient"/);
  assert.match(other.fix, /var fkClient = idClient;/);
  const own = plain(A.finding({ variable: 'q', value: 'q', callerVariables: ['q'] }));
  assert.equal(own.severity, 'warning');
  assert.match(own.message, /sent as the text "q" when q is empty/);
  assert.match(own.fix, /Leave value empty/);
});

test('a real default, a source, or a name the sequence does not have is not reported', () => {
  const A = api();
  assert.equal(A.finding({ variable: 'format', value: 'json', callerVariables: ['q'] }), null, 'a literal default');
  assert.equal(A.finding({ variable: 'fkClient', value: 'idClient', hasSource: true, callerVariables: ['idClient'] }), null, 'a source wins');
  assert.equal(A.finding({ variable: 'limit', value: '20', callerVariables: ['20'] }), null, 'not a name');
  assert.equal(A.finding({ variable: 'q', value: '', callerVariables: ['q'] }), null, 'no value');
  assert.equal(A.finding({ variable: 'mode', value: 'list items', callerVariables: ['list'] }), null, 'a sentence');
});

// A bean of the engine as databaseobject_batch.js reads it.
function bean(className, name, parent, extra = {}) {
  return Object.assign({
    getClass: () => ({ getName: () => 'com.twinsoft.convertigo.beans.' + className }),
    getName: () => name,
    getParent: () => parent || null,
    getQName: () => name,
    getFullQName: () => (parent && parent.getFullQName ? parent.getFullQName() + '.' : '') + name
  }, extra);
}

function list(items) {
  return { size: () => items.length, get: i => items[i] };
}

// Any engine class a warning probes (instanceof checks): a class nothing is an instance of.
const javaProxy = new Proxy(function () {}, { get: () => javaProxy, apply: () => javaProxy, construct: () => javaProxy });

function batch() {
  const ctx = { C8O: { dbo: {} }, Packages: javaProxy, java: { lang: { System: { currentTimeMillis: () => 0 } } } };
  ctx.include = file => vm.runInContext(read(file), ctx, { filename: file });
  vm.createContext(ctx);
  vm.runInContext(read('js/http_path.js'), ctx);
  vm.runInContext(read('js/databaseobject_batch.js'), ctx);
  return ctx.C8O.dbo;
}

test('tree-apply warns when it writes such a value on a StepVariable', () => {
  const D = batch();
  const sequence = bean('sequences.GenericSequence', 'save', null, { getVariablesList: () => list([bean('variables.RequestableVariable', 'idClient'), bean('variables.RequestableVariable', 'q')]) });
  const call = bean('steps.TransactionStep', 'call', bean('steps.IfStep', 'check', sequence));
  const fk = bean('variables.StepVariable', 'fkClient', call, { getSourceDefinition: () => list([]) });
  const warnings = plain(D.batchNodeWarnings(fk, { className: 'variables.StepVariable', name: 'fkClient', properties: { value: 'idClient' } }));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /fkClient: value "idClient" is a literal text, not the sequence variable idClient/);
  // a real default, or a source written with it: nothing
  assert.deepEqual(plain(D.batchNodeWarnings(fk, { properties: { value: 'json' } })), []);
  assert.deepEqual(plain(D.batchNodeWarnings(fk, { properties: { value: 'idClient', sourceDefinition: ['123', './document'] } })), []);
  // not a StepVariable
  const variable = bean('variables.RequestableVariable', 'x', sequence);
  assert.deepEqual(plain(D.batchNodeWarnings(variable, { properties: { value: 'q' } })), []);
});

test('project-lint runs the rule on the variables of every TransactionStep and SequenceStep', () => {
  const lint = read('js/tools_project_lint.js');
  assert.match(lint, /include\("js\/call_variable_values\.js"\);/);
  assert.match(lint, /if \(\(className === "TransactionStep" \|\| className === "SequenceStep"\) && C8O\.callVariableValues\) \{/);
  assert.match(lint, /var callValue = str\(call\(callVariables\[cv\], "getValueOrNull"\)\) \|\| str\(call\(callVariables\[cv\], "getDefaultValue"\)\);/);
  assert.match(lint, /value: callValue, hasSource: callSource != null/);
  assert.match(lint, /callerVariables: Object\.keys\(variableNames\)/);
  assert.match(lint, /add\(C8O\.callVariableValues\.RULE, callFinding\.severity, callVariables\[cv\], callFinding\.message, callFinding\.fix\);/);
});

test('the guides no longer teach a variable name as a StepVariable value', () => {
  const workflow = read('resources/guides/http-sequence/mandatory-workflow-3.md');
  assert.doesNotMatch(workflow, /set its `value` to the business sequence variable name/);
  assert.doesNotMatch(workflow, /`st:<TransactionStep>\.vr:<requestVariable>` with `value: <requestVariable>`/);
  assert.match(workflow, /create a `StepVariable` with the same object name and no `value`/);
  assert.match(workflow, /`var fkX = idX;`/);
  const vibe = read('resources/guides/vibe/http-variables.md');
  assert.doesNotMatch(vibe, /set the `StepVariable\.value` to that same variable name/);
  assert.match(vibe, /leave `StepVariable\.value` empty/);
  const app = read('resources/guides/http-app/business-sequence.md');
  assert.doesNotMatch(app, /`StepVariable` names\/values must match/);
});
