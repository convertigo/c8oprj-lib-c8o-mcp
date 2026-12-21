// Run: C8OFORMS_PROJECT_ROOT=<C8Oforms checkout> node --test tests/scripts/validate_nocode_keep_user_work.cjs
// The No Code writes after the usage feedback of 11/12 (test-nocode): a user had made an empty flow with its trigger
// in No Code Studio and asked the agent to wire it. The agent could not complete it (add_flow refused with "Duplicate
// flow id" and nothing else, update_flow listed nowhere), added a flow of its own, removed the user's flow and five
// buttons in one edit, and answered that it was in place; the click it had wired did nothing.
// What is checked here: the refusal that names update_flow, update_flow on a flow made in No Code Studio, the removals
// an edit answers apart, the warning of a click trigger nothing can raise, and the guidance.
// Every case is built here, on forms of its own; no real form, token, table or row is involved.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { formsEngine } = require('../helpers/c8oforms_contract.cjs');
const root = path.resolve(__dirname, '../..');
const formsRoot = process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('js/nocode_forms.js');
const clone = x => JSON.parse(JSON.stringify(x));

// js/nocode_forms.js in a sandbox: NoCode_Contract and NoCode_Form answered by the contract of the C8Oforms checkout,
// the other requestables by transport.
function api(transport) {
  const forms = formsEngine(formsRoot);
  const answer = transport;
  transport = (sequence, params) => forms.handles(sequence) ? forms.sequence(sequence, params) : answer ? answer(sequence, params) : undefined;
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  class HashMap { constructor() { this.values = {}; } put(key, value) { this.values[key] = value; } }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() { const response = transport(this.params.__sequence, this.params); return { getDocumentElement: () => response }; }
    getContext() { return {}; }
  }
  const engine = { theApp: { databaseObjectsManager: { getOriginalProjectByName: () => forms.project() }, contextManager: { remove() {} } } };
  const File = { createTempFile: () => ({ deleteOnExit() {}, getAbsolutePath: () => '/tmp/thumbnail-test', delete() {} }) };
  const packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { io: { File }, util: { HashMap, Base64: { getDecoder: () => ({ decode: () => [] }) } } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: { Engine: engine, requesters: { InternalRequester, InternalHttpServletRequest: class {} }, util: { XMLUtils: { XmlToJson: response => JSON.stringify(response) } }, enums: empty } } } };
    if (key === 'org') return { apache: { commons: { io: { FileUtils: empty } } } };
    return empty;
  } });
  const sandbox = { Packages: packages, java: { util: { UUID: { randomUUID: () => crypto.randomUUID() } }, lang: { System: { currentTimeMillis: () => 1800000000000 }, String, reflect: { Array: { newInstance: () => [] } } } } };
  vm.createContext(sandbox);
  // the outline of an application, loaded when first needed as on the engine
  sandbox.include = file => { if (file === 'js/nocode_app_outline.js') vm.runInContext(read(file), sandbox, { filename: file }); else throw new Error('not loaded here: ' + file); };
  vm.runInContext(source, sandbox, { filename: 'nocode_forms.js' });
  return sandbox.C8O.nocodeForms;
}

// A C8Oforms server of forms kept in memory: read, save (with the revision check) and the token check.
function harness() {
  const state = { forms: {}, saves: 0, user: 'creator@example.invalid' };
  const guard = {};
  vm.runInNewContext(fs.readFileSync(path.join(formsRoot, 'js/form_write_guard.js'), 'utf8'), guard);
  const client = api((sequence, params) => {
    if (sequence === 'nocode_validate_token') return { document: { result: { authenticated: true, user: state.user } } };
    if (sequence === 'formscommon_ApplicationsList') return { document: { array: [] } };
    if (sequence === 'formscommon_FieldsList') return { document: { array: [{ name: 'Reference', type: 'text' }] } };
    if (sequence === 'APIV2_getDocument') return { document: { res: clone(state.forms[params.id] || {}) } };
    if (sequence === 'APIV2_updateFormulaireDocument') {
      state.saves++;
      const form = JSON.parse(params.meta);
      const guarded = guard.c8oFormWriteGuard.prepare(form, id => state.forms[id]);
      if (guarded.error) return { document: { res: guarded.error } };
      if (!form._id) { form._id = 'form-' + state.saves; form.creator = state.user; }
      const current = state.forms[form._id];
      form._rev = String(current ? Number(current._rev.split('-')[0]) + 1 : 1) + '-saved';
      state.forms[form._id] = clone(form);
      return { document: { res: { ok: true, id: form._id, rev: form._rev } } };
    }
    throw new Error('Unexpected requestable ' + sequence);
  });
  return { state, client, auth: { token: 'unit-test-token-not-a-credential' } };
}

function created(h, reduced) {
  const r = h.client.create(reduced, h.auth);
  assert.equal(r.saved, true, JSON.stringify(r.validation && r.validation.issues));
  return r.id;
}

// A home page of cards with a button under each, and the page each button opens.
function catalogue() {
  return {
    name: 'Catalogue', navigationMode: 'custom',
    pages: [
      { name: 'Accueil', fields: [
        { type: 'description', name: 'carte_fruits', description: '<h3>Fruits</h3><p>Pommes, poires</p>' },
        { type: 'button', name: 'voir_fruits', label: 'Voir les fruits', flow: 'voir_fruits' },
        { type: 'description', name: 'carte_legumes', description: '<h3>Légumes</h3><p>Carottes, poireaux</p>' },
        { type: 'button', name: 'voir_legumes', label: 'Voir les légumes', flow: 'voir_legumes' }
      ] },
      { name: 'Fruits', fields: [{ type: 'text', name: 'fruit', label: 'Fruit' }, { type: 'button', name: 'retour_fruits', label: 'Retour', flow: 'retour' }] },
      { name: 'Légumes', fields: [{ type: 'text', name: 'legume', label: 'Légume' }, { type: 'button', name: 'retour_legumes', label: 'Retour', flow: 'retour' }] }
    ],
    flows: [
      { id: 'voir_fruits', name: 'Voir les fruits', elements: [{ type: 'push_page', targetPage: 'Fruits' }] },
      { id: 'voir_legumes', name: 'Voir les légumes', elements: [{ type: 'push_page', targetPage: 'Légumes' }] },
      { id: 'retour', name: 'Retour', elements: [{ type: 'push_page', targetPage: 'Accueil' }] }
    ]
  };
}

// The flow a user adds in No Code Studio (editorPage addFlow: an id from the clock, the default name, no step), with
// the trigger « Clic dans le contenu » chosen on a description, as the editor stores it.
const USER_FLOW = 'flow_1797000000000';
function withUserFlow(h, id, description) {
  const form = h.state.forms[id];
  const target = form.formulaire.find(f => f.name === description);
  form.flows.push({ id: USER_FLOW, name: 'Flux 4', elements: [], triggers: [{ type: 'content_click', element: target.id }] });
  form._rev = String(Number(form._rev.split('-')[0]) + 1) + '-saved';
  return target;
}
const flowOf = (h, id, flowId) => h.state.forms[id].flows.find(f => f.id === flowId);

// ---- 1. a flow the form has is completed ----------------------------------------------------------------------------

test('add_flow with the id of a flow the form has is refused with the way to complete that flow', () => {
  const h = harness();
  const id = created(h, catalogue());
  withUserFlow(h, id, 'carte_legumes');
  const stored = JSON.stringify(h.state.forms[id]);
  const r = clone(h.client.edit(id, [{ action: 'add_flow', flowId: USER_FLOW, name: 'Flux 4', flowData: { triggers: [{ on: 'content_click', field: 'carte_legumes' }], elements: [{ type: 'push_page', targetPage: 'Légumes' }] } }], h.auth));
  assert.equal(r.saved, false);
  assert.equal(r.status, 'invalid');
  assert.equal(JSON.stringify(h.state.forms[id]), stored, 'nothing saved');
  const issue = r.validation.issues.find(i => i.code === 'duplicate_flow_id');
  assert.ok(issue, JSON.stringify(r.validation.issues));
  assert.match(issue.way, /The form already has the flow "Flux 4" with this id \(no step yet, triggers: content_click\)/);
  assert.match(issue.way, /update_flow \{ flowId: "flow_1797000000000", patch: \{ triggers: \[\.\.\.\], elements: \[\.\.\.\], name \} \}/);
  assert.match(issue.way, /add_flow_element \{ flowId, element \}/);
  assert.match(issue.way, /Never remove it to add another one in its place/);
  // the same new id twice in one edit: no flow of the form to complete, the refusal of C8Oforms as it is
  const twice = clone(h.client.edit(id, [{ action: 'add_flow', flowId: 'nouveau', name: 'Nouveau', flowData: { elements: [] } }, { action: 'add_flow', flowId: 'nouveau', name: 'Nouveau bis', flowData: { elements: [] } }], h.auth));
  const same = (twice.validation && twice.validation.issues || []).find(i => i.code === 'duplicate_flow_id');
  assert.ok(same, JSON.stringify(twice));
  assert.equal(same.way, undefined);
});

test('update_flow completes an empty flow made in No Code Studio: a trigger and steps, its id and name kept', () => {
  const h = harness();
  const id = created(h, catalogue());
  const legumes = withUserFlow(h, id, 'carte_legumes');
  const fruits = h.state.forms[id].formulaire.find(f => f.name === 'carte_fruits');
  const at = h.state.forms[id].flows.findIndex(f => f.id === USER_FLOW);
  const r = clone(h.client.edit(id, [{ action: 'update_flow', flowId: USER_FLOW, patch: {
    triggers: [{ type: 'content_click', element: legumes.id }, { on: 'content_click', field: 'carte_fruits', action: 'ouvrir' }],
    elements: [{ type: 'push_page', targetPage: 'Légumes' }, { type: 'toast', message: 'Ouvert', color: 'success' }]
  } }], h.auth));
  assert.equal(r.saved, true, JSON.stringify(r.error || r.validation));
  const flow = h.state.forms[id].flows[at];
  assert.equal(flow.id, USER_FLOW, 'the same flow, at the same place');
  assert.equal(flow.name, 'Flux 4');
  assert.equal(h.state.forms[id].flows.filter(f => f.id === USER_FLOW).length, 1);
  assert.deepEqual(clone(flow.triggers), [{ type: 'content_click', element: legumes.id }, { type: 'content_click', element: fruits.id, action: 'ouvrir' }]);
  assert.deepEqual(flow.elements.map(e => e.type), ['push_page', 'toast']);
  const page = h.state.forms[id].pages.find(p => p.name === 'Légumes');
  assert.equal(flow.elements[0].config.targetPage, page.pageTechName, 'the reduced step is compiled: the page by its technical name');
  assert.ok(flow.elements.every(e => e.id != null && e.config), 'each step as C8Oforms stores it');
  // the answer says what happened to the flow, and that the steps went through add_flow_element
  assert.deepEqual(r.changed.flows.updated.map(f => [f.id, f.name, f.stepsAdded.map(s => s.type), f.keys]), [[USER_FLOW, 'Flux 4', ['push_page', 'toast'], ['triggers']]]);
  assert.equal(r.changed.flows.added, undefined);
  assert.equal(r.changed.flows.removed, undefined);
  assert.ok(r.repairs.some(x => x.code === 'operation_rewritten' && /the 2 reduced steps of patch\.elements were added to the flow "Flux 4"/.test(x.message)), JSON.stringify(r.repairs));

  // a trigger alone, by the name of the flow: the steps stay
  const again = clone(h.client.edit(id, [{ action: 'update_flow', flowName: 'Flux 4', patch: { name: 'Ouvrir les légumes', triggers: [{ on: 'content_click', field: 'carte_legumes' }] } }], h.auth));
  assert.equal(again.saved, true, JSON.stringify(again.error || again.validation));
  assert.equal(flowOf(h, id, USER_FLOW).name, 'Ouvrir les légumes');
  assert.deepEqual(clone(flowOf(h, id, USER_FLOW).triggers), [{ type: 'content_click', element: legumes.id }]);
  assert.deepEqual(flowOf(h, id, USER_FLOW).elements.map(e => e.type), ['push_page', 'toast']);
});

test('update_flow with reduced steps on a flow that has steps is refused before anything is saved, with the operations of one step', () => {
  const h = harness();
  const id = created(h, catalogue());
  const stored = JSON.stringify(h.state.forms[id]);
  const saves = h.state.saves;
  const r = clone(h.client.edit(id, [{ action: 'update_flow', flowId: 'voir_fruits', patch: { elements: [{ type: 'toast', message: 'Autre', color: 'success' }] } }], h.auth));
  assert.equal(r.saved, false);
  assert.equal(r.error.code, 'reduced_flow_elements');
  assert.match(r.error.message, /patch\.elements replaces every step of the flow "Voir les fruits", which has 1 of them/);
  assert.match(r.error.message, /add_flow_element \{ flowId, element \} adds a step written in the reduced shape, update_flow_element changes one, remove_flow_element removes one/);
  assert.equal(h.state.saves, saves);
  assert.equal(JSON.stringify(h.state.forms[id]), stored);
  // the steps as saved are stored as given: the flow read, a step changed, the list sent back
  const steps = clone(flowOf(h, id, 'voir_fruits').elements);
  const page = h.state.forms[id].pages.find(p => p.name === 'Légumes');
  steps[0].config.targetPage = page.pageTechName;
  const native = clone(h.client.edit(id, [{ action: 'update_flow', flowId: 'voir_fruits', patch: { elements: steps } }], h.auth));
  assert.equal(native.saved, true, JSON.stringify(native.error || native.validation));
  assert.equal(flowOf(h, id, 'voir_fruits').elements[0].config.targetPage, page.pageTechName);
  assert.equal(native.repairs, undefined);
});

// Tester feedback 2026-12-14-2 M4: the steps of a flow written again in one call, its old steps removed first in the same
// call, or with replace: true
test('update_flow writes the steps of a flow again in one call: after remove_flow_element, or with replace: true', () => {
  const h = harness();
  const id = created(h, catalogue());
  const old = clone(flowOf(h, id, 'voir_fruits').elements);
  assert.ok(old.length > 0);
  const removed = clone(h.client.edit(id, old.filter(e => e.parentRef == null).map(e => ({ action: 'remove_flow_element', flowId: 'voir_fruits', elementId: String(e.id) }))
    .concat([{ action: 'update_flow', flowId: 'voir_fruits', patch: { elements: [{ type: 'toast', message: 'Un', color: 'success' }] } }]), h.auth));
  assert.equal(removed.saved, true, JSON.stringify(removed.error || removed.validation));
  assert.deepEqual(flowOf(h, id, 'voir_fruits').elements.map(e => e.type), ['toast']);
  assert.ok(removed.repairs.some(x => x.code === 'operation_rewritten' && /which had none left/.test(x.message)), JSON.stringify(removed.repairs));
  const replaced = clone(h.client.edit(id, [{ action: 'update_flow', flowId: 'voir_fruits', replace: true, patch: { elements: [
    { type: 'push_page', targetPage: 'Légumes' }, { type: 'toast', message: 'Deux', color: 'success' }] } }], h.auth));
  assert.equal(replaced.saved, true, JSON.stringify(replaced.error || replaced.validation));
  const steps = flowOf(h, id, 'voir_fruits').elements;
  assert.deepEqual(steps.map(e => e.type), ['push_page', 'toast']);
  assert.equal(steps[1].sources.self.vars.selfVar.str, 'Deux');
  assert.equal(steps[0].config.targetPage, h.state.forms[id].pages.find(p => p.name === 'Légumes').pageTechName);
  assert.ok(replaced.repairs.some(x => x.code === 'operation_rewritten' && /after its 1 step was removed \(replace: true\)/.test(x.message)), JSON.stringify(replaced.repairs));
  // the refusal without them names both ways
  const refused = clone(h.client.edit(id, [{ action: 'update_flow', flowId: 'voir_fruits', patch: { elements: [{ type: 'toast', message: 'Trois' }] } }], h.auth));
  assert.equal(refused.saved, false);
  assert.match(refused.error.message, /add replace: true \(update_flow \{ flowId, replace: true, patch: \{ elements: \[\.\.\.\] \} \} removes its steps, then adds these/);
  assert.match(refused.error.message, /or remove its steps first in the same call \(remove_flow_element\)/);
});

// #2227: update_flow { replace: true } with the steps as saved (id, config, parentRef, childrenRefs) was refused with
// reduced_flow_elements, whose message said to add replace: true. The steps as saved now replace those of the flow, replace
// read at the root or in the patch; an empty flow takes them with no option; steps of both shapes in one list are refused
// with a message that says so, not to add replace: true.
test('#2227 update_flow with replace: true and the steps as saved replaces the steps of the flow', () => {
  const h = harness();
  const id = created(h, catalogue());
  const page = h.state.forms[id].pages.find(p => p.name === 'Légumes');
  const steps = clone(flowOf(h, id, 'voir_fruits').elements);
  assert.ok(steps.length > 0 && steps.every(e => e.id != null && e.config));
  steps[0].config.targetPage = page.pageTechName;
  for (const operation of [
    { action: 'update_flow', flowId: 'voir_fruits', replace: true, patch: { name: 'Voir les légumes', elements: steps } },
    { action: 'update_flow', flowId: 'voir_fruits', patch: { replace: true, name: 'Les légumes', elements: steps } }
  ]) {
    const r = clone(h.client.edit(id, [operation], h.auth));
    assert.equal(r.saved, true, JSON.stringify(r.error || r.validation));
    const flow = flowOf(h, id, 'voir_fruits');
    assert.equal(flow.name, operation.patch.name);
    assert.deepEqual(flow.elements.map(e => String(e.id)), steps.map(e => String(e.id)));
    assert.equal(flow.elements[0].config.targetPage, page.pageTechName);
    assert.equal(flow.replace, undefined, 'replace is not stored');
  }
});

test('#2227 an empty flow takes the steps of patch.elements with no option, in either shape', () => {
  const h = harness();
  const id = created(h, catalogue());
  const full = clone(flowOf(h, id, 'voir_fruits').elements);
  const emptied = clone(h.client.edit(id, [{ action: 'add_flow', flowId: 'vide', name: 'Vide', flowData: { elements: [] } }], h.auth));
  assert.equal(emptied.saved, true, JSON.stringify(emptied.error || emptied.validation));
  const reduced = clone(h.client.edit(id, [{ action: 'update_flow', flowId: 'vide', patch: { elements: [{ type: 'toast', message: 'Un', color: 'success' }] } }], h.auth));
  assert.equal(reduced.saved, true, JSON.stringify(reduced.error || reduced.validation));
  assert.deepEqual(flowOf(h, id, 'vide').elements.map(e => e.type), ['toast']);
  const other = clone(h.client.edit(id, [{ action: 'add_flow', flowId: 'vide2', name: 'Vide 2', flowData: { elements: [] } }], h.auth));
  assert.equal(other.saved, true);
  const saved = full.map(e => Object.assign(clone(e), { id: String(e.id) + '9' }));
  saved.forEach(e => {
    if (e.parentRef != null) { e.parentRef = String(e.parentRef) + '9'; }
    ['childrenRefs', 'childrenRefsElse'].forEach(key => { if (Array.isArray(e[key])) { e[key] = e[key].map(ref => String(ref) + '9'); } });
  });
  const asSaved = clone(h.client.edit(id, [{ action: 'update_flow', flowId: 'vide2', patch: { elements: saved } }], h.auth));
  assert.equal(asSaved.saved, true, JSON.stringify(asSaved.error || asSaved.validation));
  assert.equal(flowOf(h, id, 'vide2').elements.length, saved.length);
});

test('#2227 steps of both shapes in one list are refused, with a message that names the shapes, not replace', () => {
  const h = harness();
  const id = created(h, catalogue());
  const stored = JSON.stringify(h.state.forms[id]);
  const steps = clone(flowOf(h, id, 'voir_fruits').elements);
  const r = clone(h.client.edit(id, [{ action: 'update_flow', flowId: 'voir_fruits', replace: true, patch: { elements: steps.concat([{ type: 'toast', message: 'Plus' }]) } }], h.auth));
  assert.equal(r.saved, false);
  assert.equal(r.error.code, 'reduced_flow_elements');
  assert.match(r.error.message, /patch\.elements mixes \d+ steps? as saved \(with id and config\) and 1 in the reduced shape/);
  assert.match(r.error.message, /Write them all in one shape/);
  assert.doesNotMatch(r.error.message, /add replace: true/);
  assert.equal(JSON.stringify(h.state.forms[id]), stored);
});

test('update_flow is listed wherever the tools list the edit operations', () => {
  const h = harness();
  const editTool = clone(h.client.contract({ sections: ['editTool'] })).sections.editTool;
  const listed = editTool.commonOperations.filter(o => o.action === 'update_flow');
  assert.equal(listed.length, 1, 'once: ' + JSON.stringify(editTool.commonOperations.map(o => o.action)));
  assert.deepEqual(listed[0].requiredOneOf, ['flowId', 'flowName']);
  assert.match(listed[0].note, /never add_flow with its id \(duplicate_flow_id\), never remove it to add another one/);
  assert.deepEqual(Object.keys(listed[0].example.patch), ['triggers', 'elements']);
  // its example is an edit the tools save
  const id = created(h, catalogue());
  h.state.forms[id].flows.push({ id: listed[0].example.flowId, name: 'Flux 4', elements: [] });
  const example = clone(listed[0].example);
  example.patch.triggers = [{ on: 'page_enter', page: 'Fruits' }];
  const r = clone(h.client.edit(id, [example], h.auth));
  assert.equal(r.saved, true, JSON.stringify(r.error || r.validation));
  // the edit line of the core: add_flow, then update_flow, once
  const edit = clone(h.client.contract({})).quickReference.edit;
  assert.match(edit, /add_flow, update_flow \(completes a flow the form has\), add_flow_element, update_flow_element/);
  assert.equal(edit.split('update_flow (').length, 2);
  // the tool: its action, its examples and its description
  const ctx = { C8O: {} };
  ctx.include = file => vm.runInContext(read(file), ctx, { filename: file });
  vm.createContext(ctx);
  vm.runInContext(read('js/schema_overrides.js'), ctx, { filename: 'js/schema_overrides.js' });
  const schema = ctx.C8O.schemaOverrides.applyInput('tools_nocode_form_edit', { type: 'object', properties: {} }, null);
  const operation = schema.properties.operations.oneOf[0].items;
  assert.match(operation.properties.action.description, /update_flow \(completes a flow the form has, never add_flow with its id\)/);
  assert.ok(operation.examples.some(e => e.action === 'update_flow' && e.patch.triggers), JSON.stringify(operation.examples));
  const line = /update_flow, to complete a flow the form has \(never add_flow with its id\): \{action:"update_flow", flowId:"flow_open", patch:\{triggers:/;
  assert.match(read('_c8oProject/sequences/tools_nocode_form_edit.yaml'), line);
  assert.match(read('TOOLS.md'), line);
  assert.match(read('resources/convertigo-nocode/readable-interface.md'), /A flow the form has is completed with `update_flow` `\{flowId, patch: \{name, triggers, elements\}\}`/);
});

test('a C8Oforms that lists update_flow itself is not completed', () => {
  const forms = { quickReference: { edit: 'add_flow, update_flow, add_flow_element' }, editOperations: [{ action: 'update_flow', example: {} }], sections: {} };
  const client = harness().client;
  assert.equal(client.quickReferenceContract(forms).edit, 'add_flow, update_flow, add_flow_element');
  assert.equal(client.guidanceSections(forms).editTool.commonOperations.filter(o => o.action === 'update_flow').length, 1);
  assert.equal(client.guidanceSections({ sections: {} }).editTool.commonOperations.filter(o => o.action === 'update_flow').length, 1, 'a C8Oforms that lists no operation');
});

// ---- 2. what a write took out of the application, apart --------------------------------------------------------------

test('an edit that removes a button and flows answers them apart and first, by the names the user sees', () => {
  const h = harness();
  const id = created(h, catalogue());
  withUserFlow(h, id, 'carte_legumes');
  const previous = h.state.forms[id]._rev;
  const r = clone(h.client.edit(id, [
    { action: 'remove_field', fieldName: 'voir_legumes' },
    { action: 'remove_flow', flowId: 'voir_legumes' },
    { action: 'remove_flow', flowId: USER_FLOW },
    { action: 'add_flow', flowData: { id: 'clic_legumes', name: 'Clic légumes', triggers: [{ on: 'content_click', field: 'carte_legumes' }], elements: [{ type: 'push_page', targetPage: 'Légumes' }] } },
    { action: 'update_field', fieldName: 'voir_fruits', patch: { config: { label: 'Fruits' } } }
  ], h.auth));
  assert.equal(r.saved, true, JSON.stringify(r.error || r.validation));
  assert.deepEqual(Object.keys(r).slice(0, 5), ['id', 'rev', 'status', 'saved', 'removed'], 'what left the application comes before the rest of the answer');
  assert.deepEqual(r.removed.components, [{ label: 'Voir les légumes', type: 'button', page: 'Accueil' }]);
  assert.deepEqual(r.removed.flows, [{ name: 'Voir les légumes', steps: 1 }, { name: 'Flux 4', steps: 0, triggers: ['content_click'] }]);
  assert.equal(r.removed.pages, undefined);
  assert.equal(r.removed.steps, undefined);
  assert.match(r.removed.say, /Name each one to the user, by these names, at the start of your answer, apart from the other changes/);
  assert.match(r.removed.say, /One the user did not ask in so many words to remove: say so and offer to put it back/);
  assert.ok(r.removed.say.includes('nocode-form-get with rev "' + previous + '" still reads it'), r.removed.say);
  assert.ok(!/voir_legumes|flow_1797|\d{10}/.test(JSON.stringify(r.removed.components) + JSON.stringify(r.removed.flows)), 'no id nor technical name: ' + JSON.stringify(r.removed));
  // changed still gives the ids
  assert.deepEqual(r.changed.components.removed.map(c => c.name), ['voir_legumes']);
  assert.deepEqual(r.changed.flows.removed.map(f => f.id), ['voir_legumes', USER_FLOW]);
  assert.ok(JSON.stringify(r.removed).length < 900, 'short: ' + JSON.stringify(r.removed).length);
});

test('a removed page comes with its components, a container with what it held, a step with its flow', () => {
  const h = harness();
  const app = catalogue();
  app.pages[0].fields.push({ type: 'section', name: 'bloc_contact', title: 'Nous écrire', fields: [{ type: 'text', name: 'courriel', label: 'Courriel' }, { type: 'text', name: 'message', label: 'Message' }] });
  app.flows[2].elements.push({ type: 'toast', message: 'Retour à l’accueil', color: 'success' });
  const id = created(h, app);
  const toast = flowOf(h, id, 'retour').elements.find(e => e.type === 'toast');
  const r = clone(h.client.edit(id, [
    { action: 'remove_field', fieldName: 'voir_fruits' },
    { action: 'remove_flow', flowId: 'voir_fruits' },
    { action: 'remove_page', pageName: 'Fruits' },
    { action: 'remove_field', fieldName: 'bloc_contact' },
    { action: 'remove_flow_element', flowId: 'retour', elementId: String(toast.id) }
  ], h.auth));
  assert.equal(r.saved, true, JSON.stringify(r.error || r.validation));
  assert.deepEqual(r.removed.pages, [{ name: 'Fruits', components: 2 }]);
  assert.deepEqual(r.removed.components, [
    { label: 'Voir les fruits', type: 'button', page: 'Accueil' },
    { label: 'bloc_contact', type: 'layout', page: 'Accueil', held: ['Nous écrire', 'Courriel', 'Message'] }
  ], 'the inputs of the removed page are not listed again, the content of the section is named with it');
  assert.deepEqual(r.removed.flows, [{ name: 'Voir les fruits', steps: 1 }]);
  assert.deepEqual(r.removed.steps, [{ flow: 'Retour', step: 'toast' }]);
});

test('a write that removes nothing answers no removed; a merge patch and whole:true answer it too', () => {
  const h = harness();
  const id = created(h, catalogue());
  const kept = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'voir_fruits', patch: { config: { label: 'Fruits' } } }, { action: 'move_field', fieldName: 'voir_fruits', pageName: 'Accueil', index: 0 }], h.auth));
  assert.equal(kept.saved, true, JSON.stringify(kept.error || kept.validation));
  assert.equal(kept.removed, undefined);
  assert.deepEqual(Object.keys(kept).slice(0, 4), ['id', 'rev', 'status', 'saved']);
  // many removals stay short: the first ones and a count
  const many = { name: 'Longue', pages: [{ name: 'Une', fields: [] }] };
  for (let i = 0; i < 20; i++) many.pages[0].fields.push({ type: 'text', name: 'champ_' + i, label: 'Champ ' + i });
  const long = created(h, many);
  const emptied = clone(h.client.edit(long, many.pages[0].fields.slice(1).map(f => ({ action: 'remove_field', fieldName: f.name })), Object.assign({ whole: true }, h.auth)));
  assert.equal(emptied.saved, true, JSON.stringify(emptied.error || emptied.validation));
  assert.ok(Array.isArray(emptied.form.formulaire), 'whole:true answers the form');
  assert.equal(emptied.removed.components.length, 13);
  assert.deepEqual(emptied.removed.components[12], { more: 7, note: 'components removed too: changed lists them' });
  assert.equal(emptied.removed.components[0].label, 'Champ 1');
  // nocode-form-update: flows replaced by a merge patch
  const flows = clone(h.state.forms[id].flows).filter(f => f.id !== 'retour');
  const form = h.state.forms[id];
  form.formulaire = form.formulaire.filter(f => f.name !== 'retour_fruits' && f.name !== 'retour_legumes');
  const patched = clone(h.client.update(id, { flows }, h.auth));
  assert.equal(patched.saved, true, JSON.stringify(patched.error || patched.validation));
  assert.deepEqual(patched.removed.flows, [{ name: 'Retour', steps: 1 }]);
});

test('the tools and the skill say that a write answers what it removed', () => {
  const answers = clone(harness().client.contract({})).quickReference.answers;
  assert.match(answers, /r\.removed when it took something out of the application \(the names to tell the user\)/);
  for (const file of ['_c8oProject/sequences/tools_nocode_form_edit.yaml', '_c8oProject/sequences/tools_nocode_form_update.yaml', 'TOOLS.md']) {
    assert.match(read(file), /apart what it took out of the application \(removed: the components, flows and pages by the names the user sees, to tell them\)/, file);
  }
  // a script that returns a part of the answer returns removed
  assert.match(read('resources/convertigo-nocode/SKILL.md'), /return `\{ status, saved, id, rev, removed, changed, validation, next \}`/);
});

// ---- 3. a click in a description that nothing raises -----------------------------------------------------------------

// Descriptions with a mark of a click written in their HTML, one returned by a formula, none, one the viewer removes, and
// the flows of their clicks (the marks honored: checked in the viewer of C8Oforms 52fea93c0 on a bench, 11/12).
function clicks() {
  return {
    name: 'Clics', navigationMode: 'custom',
    pages: [
      { name: 'Accueil', fields: [
        { type: 'description', name: 'statique', description: '<div data-c8o-click="fruits" data-c8o-action="ouvrir"><h3>Fruits</h3></div>' },
        { type: 'description', name: 'formule', description: '<p>Rayons</p>{{ cartes }}' },
        { type: 'description', name: 'sans', description: '<h3>Légumes</h3><p>Carottes</p>' },
        { type: 'description', name: 'orpheline', description: '<p data-c8o-click="x">Orpheline</p>' },
        { type: 'description', name: 'mauvaise', description: "<p data-c8o-click='x' data-c8o-action='1 mauvais'>Mauvaise</p>" },
        { type: 'description', name: 'calculee', description: '{{ autre }}' }
      ] },
      { name: 'Suite', fields: [{ type: 'text', name: 'valeur', label: 'Valeur' }] }
    ],
    flows: [
      { id: 'formulas', name: 'Formules', elements: [
        { type: 'business_logic', name: 'cartes', expression: "`${['A', 'B'].map(n => `<div ${api.clickable(n, 'voir')}>${api.escape(n)}</div>`).join('')}`" },
        { type: 'business_logic', name: 'autre', expression: 'actions.cartes.value' }
      ] },
      { id: 'c_statique', name: 'Clic statique', triggers: [{ on: 'content_click', field: 'statique', action: 'ouvrir' }], elements: [{ type: 'push_page', targetPage: 'Suite' }] },
      { id: 'c_formule', name: 'Clic formule', triggers: [{ on: 'content_click', field: 'formule', action: 'voir' }], elements: [{ type: 'set_value', targetField: 'valeur', value: '{{ api.event.value }}' }] },
      { id: 'c_calculee', name: 'Clic calculé', triggers: [{ on: 'content_click', field: 'calculee' }], elements: [{ type: 'push_page', targetPage: 'Suite' }] }
    ]
  };
}
const clickCodes = validation => validation.warnings.filter(w => /^content_click_/.test(w.code));

test('content_click on a description that has no mark of a click warns content_click_unmarked; marks the viewer keeps do not', () => {
  const h = harness();
  const id = created(h, clicks());
  const valid = clone(h.client.validate(h.state.forms[id], h.auth));
  // marks written in the HTML, marks of a formula, a formula that reads another one: nothing told; only the marks no flow
  // listens to
  assert.deepEqual(clickCodes(valid.validation).map(w => w.code + ' ' + w.path), ['content_click_unheard /formulaire/3']);
  // the user's flow, completed on a description without a mark: the edit warns, on the flow it changed
  withUserFlow(h, id, 'sans');
  const r = clone(h.client.edit(id, [{ action: 'update_flow', flowId: USER_FLOW, patch: { elements: [{ type: 'push_page', targetPage: 'Suite' }] } }], h.auth));
  assert.equal(r.saved, true, JSON.stringify(r.error || r.validation));
  const told = clickCodes(r.validation);
  assert.deepEqual(told.map(w => [w.code, w.flow]), [['content_click_unmarked', 'Flux 4']], 'told on the flow the edit changed, the others counted apart');
  assert.match(told[0].message, /^The flow "Flux 4" runs on a click in the description sans, but its HTML has no mark of a click \(data-c8o-click\), and no formula it shows marks one \(api\.clickable\): a click there does nothing\./);
  assert.match(told[0].message, /Only an element marked data-c8o-click="<value>"/);
  // a mark added to its HTML: nothing to tell
  const marked = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'sans', patch: { htmlEdit: [{ find: '<h3>', replace: '<h3 data-c8o-click="legumes">' }] } }], h.auth));
  assert.equal(marked.saved, true, JSON.stringify(marked.error || marked.validation));
  assert.deepEqual(clickCodes(marked.validation), []);
});

test('the action a trigger listens to, marks the viewer removes and marks no flow listens to are told', () => {
  const h = harness();
  const app = clicks();
  app.flows[2].triggers[0].action = 'autre';
  app.flows.push({ id: 'c_mauvaise', name: 'Clic mauvais', triggers: [{ on: 'content_click', field: 'mauvaise' }], elements: [{ type: 'push_page', targetPage: 'Suite' }] });
  const id = created(h, app);
  const told = clone(h.client.validate(h.state.forms[id], h.auth)).validation.warnings.filter(w => /^content_click_/.test(w.code));
  const messages = told.map(w => w.code + ': ' + w.message.split(': a click there does nothing.')[0]);
  assert.deepEqual(messages, [
    'content_click_unmarked: The flow "Clic formule" runs on a click in the description formule, but the trigger listens to the action "autre" and its marks name "voir"',
    'content_click_unmarked: The flow "Clic mauvais" runs on a click in the description mauvaise, but its marks of a click are removed by the viewer (a data-c8o-click value of more than 256 characters, or a data-c8o-action that is no name: a letter, then letters, digits, _ or -)',
    'content_click_unheard: The description formule has elements to click (data-c8o-click, action voir), but no flow listens to these marks',
    'content_click_unheard: The description orpheline has elements to click (data-c8o-click), but no flow listens to a click in it'
  ]);
  assert.ok(told.every(w => w.message.length < 700), told.map(w => w.message.length).join(','));
  // the skill says how a click in a description is wired
  assert.match(read('resources/convertigo-nocode/readable-interface.md'), /`<div data-c8o-click="fruits"><h3>Fruits<\/h3><\/div>` and the trigger `\{on:"content_click", field:"carte_fruits"\}`/);
});

// #2201: a description that shows {{ actions.<step> }}, whose step of computation marks its parts with api.clickable, was
// told content_click_unmarked while the click worked in the preview. The marks are read through {{ actions.<step> }} and
// through the steps a formula reads; a formula that marks nothing is still told.
test('content_click reads the marks of a step shown as {{ actions.<step> }} and of the steps it reads (#2201)', () => {
  const h = harness();
  const id = created(h, { name: 'Arbre', navigationMode: 'custom', pages: [{ name: 'A', fields: [
    { type: 'description', name: 'arbre', description: '<p>Arbre</p>{{ actions.dessin }}' },
    { type: 'description', name: 'relayee', description: '{{ actions.relais }}' },
    { type: 'description', name: 'muette', description: '{{ actions.texte }}' },
    { type: 'text', name: 'ouverts', label: 'Ouverts' }
  ] }], flows: [
    { id: 'formulas', name: 'Formules', elements: [
      { type: 'business_logic', name: 'dessin', expression: "['a', 'b'].map(k => `<li ${api.clickable(k, 'toggle')}>${api.escape(k)}</li>`).join('')" },
      { type: 'business_logic', name: 'relais', expression: '`<ul>${actions.dessin}</ul>`' },
      { type: 'business_logic', name: 'texte', expression: "'<p>Rien</p>'" }
    ] },
    { id: 'c_arbre', name: 'Clic arbre', triggers: [{ on: 'content_click', field: 'arbre', action: 'toggle' }], elements: [{ type: 'set_value', targetField: 'ouverts', value: '{{ api.event.value }}', mode: 'toggle' }] },
    { id: 'c_relayee', name: 'Clic relayé', triggers: [{ on: 'content_click', field: 'relayee', action: 'toggle' }], elements: [{ type: 'set_value', targetField: 'ouverts', value: '{{ api.event.value }}', mode: 'toggle' }] },
    { id: 'c_muette', name: 'Clic muet', triggers: [{ on: 'content_click', field: 'muette' }], elements: [{ type: 'set_value', targetField: 'ouverts', value: '{{ api.event.value }}' }] }
  ] });
  const form = h.state.forms[id];
  assert.equal(form.formulaire.find(item => item.name === 'arbre').config.html, '<p>Arbre</p>{{ actions.dessin }}', 'the HTML keeps the token as written');
  const told = clickCodes(clone(h.client.validate(form, h.auth)).validation);
  assert.deepEqual(told.map(w => w.code + ' ' + w.message.split(', but ')[0]), ['content_click_unmarked The flow "Clic muet" runs on a click in the description muette']);
  assert.match(told[0].message, /its HTML has no mark of a click \(data-c8o-click\), and no formula it shows marks one/);
});

// ---- 4. the rules of every turn --------------------------------------------------------------------------------------

test('the core of the skill, read at every turn, keeps the user\'s work and answers questions, within its budget', () => {
  const core = read('resources/convertigo-nocode/SKILL.md');
  const section = core.split("## The user's request and work\n")[1].split('\n## ')[0];
  const rules = section.trim().split('\n');
  assert.equal(rules.length, 4, section);
  assert.match(rules[0], /A message that asks a question \(where is…, how…, I did not understand…\) gets its answer: write only what a message asks you to do\./);
  assert.match(rules[1], /What the user made \(a flow, a page, a component\) is completed where it is \(`update_flow` for a flow\), never removed nor made again under another name\./);
  assert.match(rules[2], /Removing anything the user did not ask in so many words to remove is one question to them first\./);
  assert.match(rules[3], /Keep a path that works \(buttons that open the pages\) until its replacement is checked; one you cannot check \(a capture does not test a click\) keeps the old path, and you say so\./);
  assert.ok(section.length < 700, 'a few sentences: ' + section.length);
  assert.ok(core.length < 15000, 'SKILL.md: ' + core.length);
  // the section sits in the core, before the drawers: not in a drawer read once
  assert.ok(core.indexOf("## The user's request and work") < core.indexOf('## Workflow'));
  // no tool-call markup pasted by mistake in the texts an agent reads
  const texts = fs.readdirSync(path.join(root, 'resources/convertigo-nocode')).map(f => read('resources/convertigo-nocode/' + f)).join('\n') + read('js/nocode_forms.js') + read('TOOLS.md');
  assert.ok(!/<\/?(?:invoke|parameter|function_calls)\b|antml:/.test(texts), 'tool-call markup in the guidance');
});
