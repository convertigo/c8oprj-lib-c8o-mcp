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
