// Run: node --test tests/scripts/validate_nocode_flow_values.cjs
// An agent wrote flows blind for several turns, each told « validé »: <img src="{{ ... }}"> in a description, a formula
// step placed before the submit it read, actions.<step> read as the value in JavaScript, an "already exists" check by
// is_empty on a grid, a save of computed values through hidden fields. Measured in the viewer of C8Oforms 2.4 (contract
// v122, 52fea93c0) on a headless bench, 11/12 (~/dev/test-assistant/recettes-flux-1211/rapport.md):
// - JavaScript: actions.<step> is { name, type, value }; a submit's value is { document } (an HTTP call) or the row a
//   saveTo wrote; each run of a flow empties the values of its steps first; a formula step is computed once.
// - {{ }} texts: actions.<step> is the value itself; a {{ }} inside a tag is not read; a formula returning the tag is.
// - saveTo { value: "{{ }}" } is saved with its braces; a $$START reference to a formula or a step is resolved.
// - is_empty on a grid tests its selected row; a filtered source read right after its key changed gives the old rows,
//   refresh_grid first gives the new ones.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readSkillFile, drawerLines } = require('../helpers/nocode_skill.cjs');

test('the recipes of flow values are a drawer the agent reads before writing a flow that reads a step or a formula', () => {
  const drawer = drawerLines().find(p => p.file === 'flow-values.md');
  assert.ok(drawer, 'SKILL.md names flow-values.md');
  assert.match(drawer.when, /read it before a step, a condition or a text reads a step or a formula/);
  const text = readSkillFile('flow-values.md');
  // (b) a step read in a formula and in a condition
  assert.match(text, /read `actions\.<step>\.value`\. A `submit` holds the answer of its last action/);
  assert.match(text, /The tools save it as the reference No Code Studio writes, so that opening the step there changes nothing\. Never use `actions\.<step>` alone/);
  assert.match(text, /Run such a flow from a button or a change of the key, never a change of the list/);
  assert.match(text, /In a `\{\{ \}\}` text, `actions\.<step>` is already the value: `\{\{ actions\.lookup\.document\.object\.title \}\}`/);
  assert.match(text, /Each run of a flow first empties the values of its own steps, and a step is computed once, when the flow reaches it/);
  assert.match(text, /An `if_else` `\{ expression \}` takes « then » only when it gives `true` \(or 1\): a text, an object or `"true"` takes « else »/);
  assert.match(text, /or in a formula of the `formulas` flow: that one, and every text showing it, is computed again each time the step answers/);
  assert.match(text, /tests its selected row, not its rows/);
  assert.match(text, /Whether a list read rows: `has_no_row` \/ `has_rows` if the contract has them, else `api\.rows\('<list>'\)\.length == 0`/);
  assert.match(text, /Put `\{ type: "refresh_grid", targetGrid: "<list>", waitRows: true \}` before the step that reads it/);
  // (a) an image whose address comes from an action
  assert.match(text, /A `\{\{ \}\}` inside an HTML tag \(`src`, `href`, `style`\) is not read/);
  assert.match(text, /expression: "actions\.lookup\.value \? '<img alt=\\"\\" src=\\"' \+ api\.escape\(actions\.lookup\.value\.document\.object\.image\)/);
  // a computed value saved without hidden fields
  assert.match(text, /A `\{\{ \}\}` in `\{ value \}` is saved as written, braces included/);
  assert.match(text, /`saveTo\.values` saves a formula or a step: `\{ formula: "total" \}`, `\{ formula: "item", path: "title" \}`, `\{ step: "lookup", path: "document\.object\.title" \}`/);
  // (c) look in a table first, else call the service and keep the row
  // one complete reduced example, copiable, of about fifteen lines
  const example = text.slice(text.indexOf('```\n') + 4, text.lastIndexOf('```'));
  assert.ok(example.split('\n').filter(Boolean).length <= 16, example);
  assert.match(example, /\{ type: "refresh_grid", targetGrid: "known", waitRows: true \}/);
  assert.match(example, /Title: \{ step: "lookup", path: "document\.object\.title" \}/);
  assert.match(text, /after the save it is read again in the same flow, so the text shows the row in both cases/);
  // generic: no name of an application, and no tool-call markup pasted by mistake
  assert.doesNotMatch(text, /<\/?(invoke|parameter|function_calls|antml)/);
  assert.ok(text.length < 6000, 'flow-values.md stays short: ' + text.length);
});

// An agent asked to call a web service read neither drawer that describes the step and told the user that no form can
// call one (test-nocode, 11/12): the drawer line, the limitation line of the core and the drawer name it.
test('the call of a web service is named in the core of the skill and in the drawer read before it', () => {
  const drawer = drawerLines().find(p => p.file === 'flow-values.md');
  assert.equal(drawer.title, 'Flow values and web services');
  assert.match(drawer.when, /, or a flow calls a web service \(an HTTP API\)$/);
  assert.match(readSkillFile('SKILL.md'), /If the requested change cannot be completed with the allowed tools \(a flow does call web services: `flow-values\.md`\), stop and say exactly which no-code limitation blocks it\./);
  const text = readSkillFile('flow-values.md');
  assert.match(text, /A flow calls a web service \(an HTTP API, a URL answering JSON or text\) with a `submit` whose action is `lib_HttpAction\.forms_HttpCall`/);
  assert.match(text, /It needs the library `lib_HttpAction` on the server: `nocode-form-contract-get` `flowAuthoring\.steps` says in `webService\.state` whether this server has it\./);
  assert.match(text, /Never tell the user a form cannot call a web service; if the library is missing, say so: an administrator installs it\./);
});

// C8Oforms 2.4.0-beta26 warns text_value_looks_like_code on a value written as an expression without {{ }}; an agent that
// corrected it with update_flow_element believed it done while nothing changed (test-nocode, 11/12).
test('a value that reads data is written in {{ }}, and a saved step is corrected with update_flow_element', () => {
  const text = readSkillFile('flow-values.md');
  assert.match(text, /`placeholder_saved_as_text` and `text_value_looks_like_code` when one is broken\./);
  assert.match(text, /^- A value reading data \(`api\.…`, `fields\.…`, `actions\.…`\) goes in `\{\{ \}\}` or `expression`, else it is that text: fix a saved step with the `update_flow_element` its warning gives\.$/m);
  // no example of the guidance gives such a value without braces
  for (const file of require('node:fs').readdirSync(require('node:path').join(__dirname, '../../resources/convertigo-nocode'))) {
    assert.doesNotMatch(readSkillFile(file), /value: ["']?(api|fields|actions)\.[A-Za-z]/, file);
  }
});

test('an "already exists" check is no longer told to use is_empty on a grid, which tests its selected row', () => {
  const quality = readSkillFile('generation-quality.md');
  assert.doesNotMatch(quality, /its emptiness \(`disabledIf`\/`visibleIf` `is_empty` on that grid\)/);
  assert.match(quality, /empty when `api\.rows\('<grid>'\)\.length == 0` \(`is_empty` on a grid tests its selected row: `flow-values\.md`\)/);
});

test('the final answer tells a flow saved and valid from a flow run and seen working, and a trial in the application is announced and removed', () => {
  // in the drawer read before writing a flow: the core of the skill has no room left (15,000 characters)
  assert.match(readSkillFile('flow-values.md'), /^A flow saved with a clean validation is written, not tried\. Call it tried only when you ran it and saw it work \(a capture, rows read back\); otherwise tell the user it is saved but untried, and what to do and see to try it\. A trial in their application \(a row, a step, a component\) is announced first and removed after\.$/m);
  assert.doesNotMatch(readSkillFile('SKILL.md'), /No tool runs a flow/);
});

// ---- the warnings of validation (js/nocode_forms.js flowValueWarnings), on native forms shaped as the tools save them
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const plain = value => JSON.parse(JSON.stringify(value));
function forms() {
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  const sandbox = { Packages: empty, java: { lang: { String } } };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/nocode_forms.js'), 'utf8'), sandbox, { filename: 'nocode_forms.js' });
  return sandbox.C8O.nocodeForms;
}
const F = forms();
let nextId = 5000;
const ts = str => ({ self: { enabled: true, vars: { selfVar: { str, type: 'ts' } } } });
const text = str => ({ self: { enabled: true, vars: { selfVar: { str, type: 'text' } } } });
const call = (name, extra = {}) => ({ id: ++nextId, name, type: 'submit', cat: 'action', config: { page: 'PAGE1' }, actions: { 'lib_HttpAction.forms_HttpCall': { enabled: true, vars: { forms_http_url: { str: 'https://api.example.com/items', html: false } } } }, ...extra });
const save = (name, freeVars, extra = {}) => ({ id: ++nextId, name, type: 'submit', cat: 'action', config: { page: 'PAGE1' }, actions: { 'lib_BaseRow.forms_AddRowFromData': { enabled: true, vars: { forms_freeVars: freeVars.map(([n, str]) => ({ name: n, str })) } } }, ...extra });
const formula = (name, expression, extra = {}) => ({ id: ++nextId, name, type: 'business_logic', cat: 'action', sources: ts(expression), config: { page: 'formulas' }, ...extra });
const setValue = (expression, extra = {}) => ({ id: ++nextId, name: 'set_value' + nextId, type: 'set_value', cat: 'action', sources: ts(expression), config: { targetElement: 1 }, ...extra });
const ifElse = (expression, extra = {}) => ({ id: ++nextId, name: 'if_else' + nextId, type: 'if_else', sources: { self: { enabled: true, vars: { selfVar: { str: expression, type: 'ts', html: false } } } }, ...extra });
function app({ html = [], formulas = [], flows = [] }) {
  return {
    _id: 'f', name: 'Test', pages: [{ name: 'Page', pageTechName: 'PAGE1' }],
    formulaire: html.map((h, i) => ({ id: ++nextId, type: 'description', name: 'text' + i, config: { page: 'PAGE1', html: h } })),
    flows: [{ id: 'formulas', name: 'Formulas', elements: formulas }, { id: 'submit', elements: [] }].concat(flows.map(([id, elements]) => ({ id, name: id, elements })))
  };
}
const codes = form => plain(F.flowValueWarnings(form)).map(w => w.code);
const ref = (name, p = '') => '$$START' + name + '{"c8otype":"path","c8opath":"' + p + '"}END' + name + '$$';

test('a step read before it runs in its own flow is warned, with where to read it instead', () => {
  const lookup = call('lookup');
  const form = app({ flows: [['search', [formula('title_before', "actions.lookup && actions.lookup.value ? actions.lookup.value.document.object.title : ''"), lookup, setValue('actions.lookup.value.document.object.title')]]] });
  const found = plain(F.flowValueWarnings(form));
  assert.deepEqual(found.map(w => w.code), ['step_read_before_it_runs']);
  assert.match(found[0].message, /^Flow search: the formula step title_before reads actions\.lookup before the step lookup runs/);
  assert.match(found[0].message, /Read it in a step placed after lookup, or in a formula of the formulas flow/);
  assert.equal(found[0].path, '/flows/2/elements/0');
  // the same read by its reference, and by an if_else before the call
  assert.deepEqual(codes(app({ flows: [['s', [setValue('String(' + ref(String(lookup.id), 'value') + ')'), lookup]]] })), ['step_read_before_it_runs']);
  assert.deepEqual(codes(app({ flows: [['s', [ifElse('actions.lookup.value.document.object.n > 0'), call('lookup')]]] })), ['step_read_before_it_runs']);
});

test('the step read after it runs, in a formula of the formulas flow, from another flow or in a loop is not warned', () => {
  const lookup = call('lookup');
  assert.deepEqual(codes(app({
    formulas: [formula('cover', "actions.lookup && actions.lookup.value ? '<img alt=\"\" src=\"' + api.escape(actions.lookup.value.document.object.image) + '\">' : ''")],
    html: ['<p>{{ actions.cover }}</p><p>{{ actions.lookup.document.object.title }}</p>'],
    flows: [['search', [lookup, setValue('actions.lookup.value.document.object.title'), ifElse('actions.lookup.value.document.object.n > 0 && actions.cover.value != ""')]],
      ['other', [setValue('actions.lookup && actions.lookup.value ? 1 : 0')]]]
  })), []);
  const loop = { id: ++nextId, name: 'each', type: 'for_loop', sources: ts("api.rows('known')") };
  assert.deepEqual(codes(app({ flows: [['loop', [loop, setValue('actions.step2.value', { parentRef: loop.id }), call('step2', { parentRef: loop.id })]]] })), []);
  // a guard against a missing entry compares with null: not the value
  assert.deepEqual(codes(app({ flows: [['s', [call('lookup'), setValue('actions.lookup != null && actions.lookup.value ? 1 : 0')]]] })), []);
});

// Tester feedback 2026-12-14-2 M1: the order compared is the order the flow runs its steps, blocks and branches included,
// not the flat list (a step added into a block was put right after the block)
test('a step of a branch placed before the formula that reads it is not warned, whatever the flat list', () => {
  const block = ifElse('fields.known == ""');
  const lookup = call('lookup', { parentRef: block.id });
  const reader = formula('book', "actions.lookup && actions.lookup.value ? actions.lookup.value.document.object.title : ''");
  block.childrenRefs = [lookup.id];
  // in the order it runs, then the flat list as add_flow_element left it: the branch step after the formula
  assert.deepEqual(codes(app({ flows: [['s', [block, lookup, reader]]] })), []);
  assert.deepEqual(codes(app({ flows: [['s', [block, reader, lookup]]] })), []);
  // inside one block: a step of the else read by a step of the then still runs later
  const outer = ifElse('fields.a == ""');
  const early = setValue('actions.late.value', { parentRef: outer.id });
  const late = call('late', { parentRef: outer.id });
  outer.childrenRefs = [early.id];
  outer.childrenRefsElse = [late.id];
  assert.deepEqual(codes(app({ flows: [['s', [outer, late, early]]] })), ['step_read_before_it_runs']);
  // a block placed after the reader: still warned
  const after = ifElse('fields.b == ""');
  const inAfter = call('inafter', { parentRef: after.id });
  after.childrenRefs = [inAfter.id];
  assert.deepEqual(codes(app({ flows: [['s', [setValue('actions.inafter.value'), after, inAfter]]] })), ['step_read_before_it_runs']);
});

test('the entry of a step compared in JavaScript, its answer read without .value, and .value in a text are warned', () => {
  const compared = plain(F.flowValueWarnings(app({ flows: [['s', [formula('total', '3'), ifElse("actions.total == 3")]]] })));
  assert.deepEqual(compared.map(w => w.code), ['step_value_path']);
  assert.match(compared[0].message, /actions\.total is compared as is\. In JavaScript actions\.total is the entry of the step, \{ name, type, value \}: compare actions\.total\.value\./);
  const document = plain(F.flowValueWarnings(app({ flows: [['s', [call('lookup'), ifElse('actions.lookup.document && actions.lookup.document.object.n > 0')]]] })));
  assert.deepEqual(document.map(w => w.code), ['step_value_path']);
  assert.match(document[0].message, /actions\.lookup\.document is undefined in JavaScript: the answer of the step is under actions\.lookup\.value\.document/);
  const shown = plain(F.flowValueWarnings(app({ html: ['<p>{{ actions.lookup.value.document.object.title }}</p>'], flows: [['s', [call('lookup')]]] })));
  assert.deepEqual(shown.map(w => w.code), ['step_value_path']);
  assert.match(shown[0].message, /\{\{ actions\.lookup\.document\.object\.<key> \}\} for a call to a server/);
});

test('a {{ }} inside an HTML tag is warned with the formula that returns the tag instead; a reference or a text is not', () => {
  const found = plain(F.flowValueWarnings(app({ html: ['<p><img alt="" src="{{ actions.cover_url }}"></p><a href=\'{{ link }}\'>x</a>'] })));
  assert.deepEqual(found.map(w => w.code), ['placeholder_in_attribute']);
  assert.match(found[0].message, /puts \{\{ \}\} inside an HTML tag \(<img alt="" src="\{\{ actions\.cover_url \}\}">, <a href='\{\{ link \}\}'>\): the viewer does not read it there/);
  assert.match(found[0].message, /Make a formula of the formulas flow return the whole tag, its address escaped with api\.escape\(\.\.\.\), and show it with \{\{ actions\.<formula> \}\}/);
  assert.deepEqual(codes(app({ html: ['<p class="x">{{ title }}</p><img src=\'' + ref('cover_url') + '\'><!-- {{ note }} -->'] })), []);
});

test('a save of { value: "{{ }}" } is warned: it is written with its braces; a reference is not', () => {
  const found = plain(F.flowValueWarnings(app({ flows: [['s', [call('lookup'), save('keep', [['Key', ref('1234')], ['Title', '{{ actions.lookup.document.object.title }}'], ['N', '{{ actions.n }}']])]]] })));
  assert.deepEqual(found.map(w => w.code), ['placeholder_saved_as_text']);
  assert.match(found[0].message, /the save keep writes \{\{ \}\} into Title, N as text, braces included/);
  assert.match(found[0].message, /Save the formula or the step itself: \{ formula: "<name>" \}, \{ formula: "<name>", path: "<key>" \} or \{ step: "<name>", path: "document\.object\.<key>" \}/);
  assert.deepEqual(codes(app({ flows: [['s', [call('lookup'), save('keep', [['Title', ref('lookup', 'value.document.object.title')]])]]] })), []);
});

test('one step name in two flows is warned only when something reads it', () => {
  const read = plain(F.flowValueWarnings(app({ html: ['<p>{{ actions.lookup.document.object.title }}</p>'], flows: [['a', [call('lookup')]], ['b', [call('lookup')]]] })));
  assert.deepEqual(read.map(w => w.code), ['step_name_reused']);
  assert.match(read[0].message, /^2 steps are named lookup \(flows a, b\): they are not one value/);
  // the templates of No Code Studio name the saves of several flows alike, and nothing reads them
  assert.deepEqual(codes(app({ flows: [['a', [save('save_1', [['Title', ref('1')]])]], ['b', [save('save_1', [['Title', ref('1')]])]]] })), []);
});

test('the validation of a form adds these warnings to the ones of C8Oforms', () => {
  const source = fs.readFileSync(path.join(root, 'js/nocode_forms.js'), 'utf8');
  const hook = source.slice(source.indexOf('function withStructureWarnings'), source.indexOf('function formBindingCount'));
  assert.match(hook, /found = found\.concat\(flowValueWarnings\(form\)\)/);
});

// saveTo.values { formula, path } and { step, path } (11/12): the C8Oforms compiler takes a component, { field, path },
// { user } or { value }; the tools write the reference the viewer resolves, measured on the bench: a formula's key and
// a step's answer read at c8opath value.<path>, a formula's whole value at "".
test('saveTo.values takes { formula, path } and { step, path }, written as the reference the viewer reads', () => {
  const reduced = { flows: [{ id: 'search', elements: [{ type: 'if_else', condition: { expression: "api.rows('known').length == 0" }, then: [
    { type: 'submit', name: 'keep', saveTo: { table: 7, values: { Key: 'key', Title: { step: 'lookup', path: 'document.object.title' }, Total: { formula: 'total' },
      N: { formula: 'item', path: ['n'] }, Note: { value: 'kept' } } } }] }] }] };
  const values = plain(F.writeSaveReferences(reduced, [], 'reduced')).flows[0].elements[0].then[0].saveTo.values;
  assert.deepEqual(values, {
    Key: 'key',
    Title: { value: '$$STARTlookup{"c8otype":"path","c8opath":"value.document.object.title"}ENDlookup$$' },
    Total: { value: '$$STARTtotal{"c8otype":"path","c8opath":""}ENDtotal$$' },
    N: { value: '$$STARTitem{"c8otype":"path","c8opath":"value.n"}ENDitem$$' },
    Note: { value: 'kept' }
  });
  assert.throws(() => F.writeSaveReferences({ saveTo: { values: { A: { formula: 'a b' } } } }, [], 'reduced'), /reduced\.saveTo\.values\.A: saveTo\.values \{ formula, path \} takes the name of a formula/);
  assert.throws(() => F.writeSaveReferences({ saveTo: { values: { A: { step: 'x', path: 'a', table: 1 } } } }, [], 'reduced'), /nothing else/);
  // a create, a compilation, a patch of nocode-form-update and the operations of nocode-form-edit go through it
  const source = fs.readFileSync(path.join(root, 'js/nocode_forms.js'), 'utf8');
  for (const call of ['writeSaveReferences(reduced, styleRepairs, "reduced")', 'writeSaveReferences(patch, styleRepairs, "patch")', 'writeSaveReferences(requestedOperations, keyRepairs, "operations")']) {
    assert.ok(source.includes(call), call);
  }
});

// test-nocode, C8Oforms 2.4.0-beta23 (11/12): the formula editor of No Code Studio saves actions.<x>.<rest> as a reference
// { c8opath: "<x>.<rest>", pathPrefix: "actions" }, read as the value of x then <rest>; code saved raw as actions.x.value
// became value.value once the user opened it there. The tools save it as that reference (bench: formula, set_value,
// if_else, a method after the reference, saveTo, all read right).
test('a step read in the code of a flow is saved as No Code Studio writes it, so that opening it in the Studio changes nothing', () => {
  const lookup = call('lookup');
  const total = formula('total', '3');
  const keep = save('keep', [['Title', '$$START' + lookup.id + '{"c8otype":"path","c8opath":"value.document.object.title"}END' + lookup.id + '$$'], ['Total', '$$START' + total.id + '{"c8otype":"path","c8opath":""}END' + total.id + '$$'], ['Key', '$$START1{"c8otype":"path","c8opath":"key"}END1$$']]);
  const condition = ifElse("actions.lookup.value.document.object.n > 0 && actions.lookup.value.document.object.title.trim() != '' && actions.total.value == 3 && actions.lookup && actions.other.value");
  const form = app({ formulas: [total], flows: [['search', [lookup, condition, keep]]] });
  const pill = (step, p) => '$$START' + step.id + JSON.stringify({ c8otype: 'path', c8opath: p, c8oPrettyPath: null, c8obuiltin: 'false', id: step.id, pathPrefix: 'actions', nested: null, name: step.name }) + 'END' + step.id + '$$';
  assert.equal(F.writeStudioActionReferences(form), 5);
  assert.equal(condition.sources.self.vars.selfVar.str, pill(lookup, 'lookup.document.object.n') + " > 0 && " + pill(lookup, 'lookup.document.object.title') + ".trim() != '' && " +
    pill(total, '') + " == 3 && actions.lookup && actions.other.value");
  assert.deepEqual(plain(keep.actions['lib_BaseRow.forms_AddRowFromData'].vars.forms_freeVars), [
    { name: 'Title', str: pill(lookup, 'lookup.document.object.title') }, { name: 'Total', str: pill(total, '') }, { name: 'Key', str: '$$START1{"c8otype":"path","c8opath":"key"}END1$$' }]);
  assert.equal(F.writeStudioActionReferences(form), 0, 'written once');
  // two steps of one name: left as written (step_name_reused tells it)
  const twice = app({ flows: [['a', [call('lookup'), setValue('actions.lookup.value.n')]], ['b', [call('lookup')]]] });
  assert.equal(F.writeStudioActionReferences(twice), 0);
  const source = fs.readFileSync(path.join(root, 'js/nocode_forms.js'), 'utf8');
  const saveForm = source.slice(source.indexOf('function saveForm(form, options)'), source.indexOf('formsRun("prepareSave"'));
  assert.match(saveForm, /writeStudioActionReferences\(form\)/);
});
