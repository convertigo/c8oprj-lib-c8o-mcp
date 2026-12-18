// Run: C8OFORMS_PROJECT_ROOT=<C8Oforms checkout> node --test tests/scripts/validate_nocode_light_edits.cjs
// The No Code writes after the usage feedback of 11/12 (test-nocode, an application of 105,000 characters): what an
// edit and an update answer (what changed, not the form), the warnings of an edit, the alignment of the components of a
// row, the flow steps the tools do not write and the inputs a save leaves out.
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

// The answer pages of the endpoint (js/mcp_answer_pages.js), to weigh an answer as a client gets it.
function pagesApi() {
  const ctx = { C8O: { mcpAuth: { authenticateRequest: () => ({ authenticated: true, kind: 'nocode', user: 'testuser' }) } } };
  vm.createContext(ctx);
  vm.runInContext(read('js/mcp_answer_pages.js'), ctx);
  const pages = ctx.C8O.mcpAnswerPages;
  const maps = [];
  pages.host = {
    now: () => 1_000_000,
    randomId: () => crypto.randomBytes(16).toString('hex'),
    digest: value => crypto.createHash('sha256').update(value).digest('hex'),
    newMap: () => {
      const map = new Map();
      const fake = { get: key => (map.has(key) ? map.get(key) : null), put: (key, value) => map.set(key, value), remove: key => map.delete(key), size: () => map.size,
        entrySet: () => { const keys = [...map.keys()]; let at = -1; return { iterator: () => ({ hasNext: () => at + 1 < keys.length, next: () => { at++; const key = keys[at]; return { getKey: () => key, getValue: () => map.get(key) }; }, remove: () => map.delete(keys[at]) }) }; } };
      maps.push(fake);
      return fake;
    },
    locked: (lock, task) => task(),
    warn() {},
    info() {}
  };
  const values = {};
  const store = { get: key => (key in values ? values[key] : null), set: (key, value) => { values[key] = value; } };
  const context = { server: store, httpServletRequest: { getHeader: name => (name === 'Authorization' ? 'Bearer token-of-testuser' : null) } };
  // {chars: what the client weighs (JSON indented by 2), pages: the pages it comes in, reads: the answer-page calls an
  // agent that follows "read pages 2 to N" makes}
  return (sequence, value) => {
    const first = pages.bound(context, { sequence, value });
    const chars = JSON.stringify(value, null, 2).length;
    return first ? { chars, pages: first.structured.partialAnswer.pages, reads: first.structured.partialAnswer.pages - 1 } : { chars, pages: 1, reads: 0 };
  };
}

// An application of about 100,000 characters as the tools answer it: pages of a list, a form and its save flow.
function largeApp(pages) {
  const reduced = { name: 'Bibliothèque', navigationMode: 'custom', pages: [], flows: [] };
  for (let p = 0; p < pages; p++) {
    const fields = [{ type: 'description', name: 'intro_' + p, description: '<p>Rayon ' + p + '</p>' }];
    for (let f = 0; f < 8; f++) {
      fields.push({ type: 'text', name: 'champ_' + p + '_' + f, label: 'Champ ' + p + '.' + f, placeholder: 'Saisir la valeur ' + f });
    }
    fields.push({ type: 'text', name: 'total_' + p, label: 'Total ' + p, defaultFrom: { source: 'expression', expression: "String((fields.champ_" + p + "_0 || '').length)", mode: 'reactive' } });
    fields.push({ type: 'text', name: 'code_' + p, label: 'Code ' + p });
    fields.push({ type: 'button', name: 'chercher_' + p, label: 'Chercher', flow: 'chercher_' + p });
    fields.push({ type: 'button', name: 'vide_' + p, label: 'Plus tard', flow: 'chercher_' + p });
    reduced.pages.push({ name: 'Rayon ' + p, fields });
    reduced.flows.push({ id: 'chercher_' + p, name: 'Chercher ' + p, elements: [{ type: 'toast', message: 'Recherche ' + p, color: 'success' }] });
  }
  return reduced;
}

function created(h, reduced) {
  const r = h.client.create(reduced, h.auth);
  assert.equal(r.saved, true, JSON.stringify(r.validation && r.validation.issues));
  return r.id;
}

function largeForm(h) {
  let pages = 14;
  let id = created(h, largeApp(pages));
  let size = JSON.stringify(clone(h.client.read(id, { whole: true }, h.auth)).form).length;
  while (size < 100000) {
    pages += Math.ceil(pages * (100000 - size) / size) + 1;
    id = created(h, largeApp(pages));
    size = JSON.stringify(clone(h.client.read(id, { whole: true }, h.auth)).form).length;
  }
  return { id, size };
}

// ---- 1. what an edit and an update answer ---------------------------------------------------------------------------

test('an edit of a 100,000-character application answers what it changed in one page, the form only when asked', () => {
  const h = harness();
  const weigh = pagesApi();
  const { id, size } = largeForm(h);
  assert.ok(size >= 100000, 'the application as the tools answer it: ' + size + ' characters');
  const oneLine = [{ action: 'update_field', fieldName: 'champ_3_2', patch: { config: { label: 'Titre du livre' } } }];

  // asked whole, as every edit answered before: the saved form, in many pages an agent told to read them reads
  const before = clone(h.client.edit(id, oneLine, Object.assign({ whole: true }, h.auth)));
  assert.equal(before.saved, true);
  assert.ok(Array.isArray(before.form.formulaire), 'whole:true answers the saved form');
  const heavy = weigh('tools_nocode_form_edit', before);
  assert.ok(heavy.pages >= 8, 'the whole form comes in pages: ' + JSON.stringify(heavy));

  const r = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'champ_3_2', patch: { config: { label: 'Titre' } } }], h.auth));
  assert.equal(r.saved, true);
  assert.equal(r.status, 'ok');
  assert.equal(r.id, id);
  assert.equal(r.rev, h.state.forms[id]._rev, 'the new revision');
  assert.deepEqual(r.form, { _id: id, _rev: h.state.forms[id]._rev, name: 'Bibliothèque' }, 'the id, revision and name of the form, which the Tigo panel reads');
  assert.match(r.formNotAnswered, /whole:true/);
  assert.match(r.formNotAnswered, /nocode-form-get component, page or flow/);
  const field = h.state.forms[id].formulaire.find(f => f.name === 'champ_3_2');
  assert.deepEqual(r.changed.components.updated.map(c => [c.id, c.name, c.type, c.page]), [[String(field.id), 'champ_3_2', 'text', 'Rayon 3']]);
  assert.ok(r.changed.components.updated[0].keys.includes('config.label'), JSON.stringify(r.changed));
  assert.equal(r.changed.components.added, undefined);
  assert.equal(r.changed.flows, undefined);
  assert.ok(r.validation && typeof r.validation.valid === 'boolean', 'the validation');
  const light = weigh('tools_nocode_form_edit', r);
  assert.deepEqual([light.pages, light.reads], [1, 0], 'one page: ' + JSON.stringify(light));
  assert.ok(light.chars < 6000, 'a one-line edit answers ' + light.chars + ' characters');
  console.log('# measure, application of ' + size + ' characters: whole ' + JSON.stringify(heavy) + ', changed only ' + JSON.stringify(light));
});

test('changed gives the ids and places of what a write added, moved and removed, flows and pages too', () => {
  const h = harness();
  const { id } = largeForm(h);
  const r = clone(h.client.edit(id, [
    { action: 'add_field', pageName: 'Rayon 2', after: 'intro_2', fieldObject: { type: 'layout', name: 'rangee_code', cols: [{ size: 8 }, { size: 4 }, { size: 0 }, { size: 0 }, { size: 0 }, { size: 0 }], children: [] } },
    { action: 'move_field', fieldName: 'code_2', parentFieldId: 'rangee_code', index: 0 },
    { action: 'move_field', fieldName: 'chercher_2', parentFieldId: 'rangee_code', index: 1 },
    { action: 'remove_field', fieldName: 'vide_2' },
    { action: 'add_flow', flowData: { id: 'prevenir', name: 'Prévenir', elements: [{ type: 'toast', message: 'Fait', color: 'success' }] } },
    { action: 'add_flow_element', flowId: 'chercher_2', element: { type: 'toast', message: 'Encore', color: 'warning' } },
    { action: 'add_page', name: 'Aide' }
  ], h.auth));
  assert.equal(r.saved, true, JSON.stringify(r.error || r.validation));
  const saved = h.state.forms[id];
  const row = saved.formulaire.find(f => f.name === 'rangee_code');
  assert.deepEqual(r.changed.components.added.map(c => [c.id, c.name, c.type, c.page, c.after]), [[String(row.id), 'rangee_code', 'layout', 'Rayon 2', 'intro_2']]);
  assert.deepEqual(r.changed.components.moved.map(c => [c.name, c.container, c.position, c.after]).sort((a, b) => a[2].localeCompare(b[2])),
    [['code_2', 'rangee_code', '1 of 2', undefined], ['chercher_2', 'rangee_code', '2 of 2', 'code_2']]);
  assert.deepEqual(r.changed.components.removed.map(c => c.name), ['vide_2']);
  assert.equal(r.changed.components.updated, undefined, 'the container of a moved component is not listed as changed: ' + JSON.stringify(r.changed.components.updated));
  const flow = saved.flows.find(f => f.id === 'prevenir');
  assert.deepEqual(r.changed.flows.added, [{ id: 'prevenir', name: 'Prévenir', steps: [{ id: String(flow.elements[0].id), type: 'toast' }] }]);
  assert.deepEqual(r.changed.flows.updated.map(f => [f.id, f.stepsAdded.map(s => s.type)]), [['chercher_2', ['toast']]]);
  assert.deepEqual(r.changed.pages.added.map(p => p.name), ['Aide']);
  assert.equal(r.changed.pages.added[0].pageTechName, saved.pages.find(p => p.name === 'Aide').pageTechName);
  assert.ok(r.operations.length === 7, 'the operations applied are answered as before');
});

test('an update answers what it changed too; an edit nothing was saved for answers its issues by name, not the form', () => {
  const h = harness();
  const weigh = pagesApi();
  const { id } = largeForm(h);
  const u = clone(h.client.update(id, { name: 'Bibliothèque de quartier' }, h.auth));
  assert.equal(u.saved, true);
  assert.deepEqual(u.form, { _id: id, _rev: h.state.forms[id]._rev, name: 'Bibliothèque de quartier' });
  assert.ok(u.changed.form.includes('name'), JSON.stringify(u.changed));
  assert.equal(weigh('tools_nocode_form_update', u).pages, 1);
  const whole = clone(h.client.update(id, { name: 'Bibliothèque' }, Object.assign({ whole: true }, h.auth)));
  assert.ok(Array.isArray(whole.form.formulaire), 'whole:true answers the saved form');

  const refused = clone(h.client.edit(id, [{ action: 'add_flow', flowData: { id: 'aller', name: 'Aller', elements: [{ type: 'push_page', targetPage: 'Page absente' }] } },
    { action: 'update_field', fieldName: 'chercher_1', patch: { flow: 'aller' } }], h.auth));
  assert.equal(refused.saved, false);
  assert.equal(refused.form.formulaire, undefined, 'no form in a refusal');
  assert.match(refused.formNotAnswered, /Nothing was saved/);
  assert.equal(refused.changed, undefined);
  assert.ok(refused.validation.issues.some(issue => issue.code === 'unknown_navigation_target' && issue.flow === 'Aller'), JSON.stringify(refused.validation.issues));
  assert.equal(weigh('tools_nocode_form_edit', refused).pages, 1);
});

test('a write that changes hundreds of components still answers in one page, with the count of those not listed', () => {
  const h = harness();
  const weigh = pagesApi();
  const { id } = largeForm(h);
  const names = h.state.forms[id].formulaire.filter(f => f.type === 'text').map(f => f.name);
  assert.ok(names.length > 100);
  const r = clone(h.client.edit(id, names.map(name => ({ action: 'update_field', fieldName: name, patch: { config: { placeholder: 'Nouveau texte' } } })), h.auth));
  assert.equal(r.saved, true);
  const listed = r.changed.components.updated;
  const last = listed[listed.length - 1];
  assert.equal(listed.length - 1 + last.more, names.length, 'every changed component is listed or counted');
  assert.match(last.note, /outline:true/);
  const more = r.operations[r.operations.length - 1];
  assert.equal(r.operations.length - 1 + more.more, names.length, 'the operations applied: the first ones and the count of the others');
  assert.equal(weigh('tools_nocode_form_edit', r).pages, 1);
});

// ---- 2. the warnings of an edit ---------------------------------------------------------------------------------------

// An application with a handful of warnings, as No Code Studio leaves them: buttons without a flow and computed fields.
function fewWarnings(h) {
  const id = created(h, { name: 'Boîtes', navigationMode: 'custom', pages: [
    { name: 'Carte', fields: [
      { type: 'text', name: 'recherche', label: 'Rechercher' },
      { type: 'text', name: 'compte', label: 'Compte', defaultFrom: { source: 'expression', expression: "String((fields.recherche || '').length)", mode: 'reactive' } },
      { type: 'text', name: 'resume', label: 'Résumé', defaultFrom: { source: 'expression', expression: "'Recherche : ' + (fields.recherche || '')", mode: 'reactive' } },
      { type: 'button', name: 'ajouter', label: 'Ajouter', flow: 'aller' },
      { type: 'button', name: 'plus_tard', label: 'Plus tard', flow: 'aller' }
    ] },
    { name: 'Ajout', fields: [{ type: 'text', name: 'titre', label: 'Titre' }, { type: 'button', name: 'retour', label: 'Retour', flow: 'revenir' }] }
  ], flows: [
    { id: 'aller', name: 'Aller', elements: [{ type: 'push_page', targetPage: 'Ajout' }] },
    { id: 'revenir', name: 'Revenir', elements: [{ type: 'push_page', targetPage: 'Carte' }] }
  ] });
  // as No Code Studio saves a button dropped on a page: a flow of its own, without any step yet
  const form = h.state.forms[id];
  form.flows.push(Object.assign(clone(form.flows[0]), { id: 'flow_plus_tard', name: 'Flow button1', elements: [] }));
  form.formulaire.find(f => f.name === 'plus_tard').flow = 'flow_plus_tard';
  return id;
}

test('an edit answers only the warnings it brought or touched, even when the form has a few, and counts the others', () => {
  const h = harness();
  const id = fewWarnings(h);
  const all = clone(h.client.read(id, { warnings: true }, h.auth)).validation;
  assert.ok(all.warningCount >= 3 && all.warningCount <= 10, 'a form with a few warnings: ' + all.warningCount + ' ' + all.warnings.map(w => w.code));
  assert.ok(all.warnings.some(w => w.code === 'empty_button_flow'));

  // a change of one label, unrelated to every warning: none is repeated
  const label = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'titre', patch: { config: { label: 'Titre du livre' } } }], h.auth));
  assert.equal(label.saved, true);
  assert.deepEqual(label.validation.warnings, [], JSON.stringify(label.validation.warnings));
  assert.equal(label.validation.warningCount, 0);
  assert.equal(label.validation.otherWarnings.count, all.warningCount, 'the others, as one number');
  assert.ok(label.validation.otherWarnings.byCode.empty_button_flow >= 1);
  assert.match(label.validation.otherWarnings.note, /nocode-form-get warnings:true/);
  assert.match(label.validation.otherWarnings.note, /nothing to do about them for this write/);

  // a warning the edit brings is answered, with the component it is on; so are those of a component it changed
  const brought = clone(h.client.edit(id, [
    { action: 'add_field', pageName: 'Ajout', fieldObject: { type: 'text', name: 'longueur', label: 'Longueur', defaultFrom: { source: 'expression', expression: "String((fields.titre || '').length)", mode: 'reactive' } } },
    { action: 'update_field', fieldName: 'plus_tard', patch: { config: { label: 'Plus tard !' } } }
  ], h.auth));
  assert.equal(brought.saved, true);
  const on = brought.validation.warnings.map(w => w.component).filter(Boolean);
  assert.ok(on.includes('longueur'), 'the warning of the new field: ' + JSON.stringify(brought.validation.warnings));
  assert.ok(brought.validation.warnings.some(w => w.code === 'empty_button_flow' && w.component === 'plus_tard'), 'the warning of the changed button');
  assert.ok(!on.includes('compte') && !on.includes('resume'), 'not those of the fields it did not touch');
  assert.ok(brought.validation.otherWarnings.count >= 2);

  // the same for an update
  const updated = clone(h.client.update(id, { name: 'Boîtes à lire' }, h.auth));
  assert.ok(!updated.validation.warnings.some(w => w.code === 'empty_button_flow'));
  assert.ok(updated.validation.otherWarnings.count >= 3);
});

test('the tools take whole, and the sequences give it to the write', () => {
  const ctx = { C8O: {} };
  ctx.include = file => vm.runInContext(read(file), ctx, { filename: file });
  vm.createContext(ctx);
  vm.runInContext(read('js/schema_overrides.js'), ctx, { filename: 'js/schema_overrides.js' });
  for (const name of ['edit', 'update']) {
    const sequence = read('_c8oProject/sequences/tools_nocode_form_' + name + '.yaml');
    assert.match(sequence, /writeOptions\.whole = \(typeof whole !== "undefined"\) \? whole : false;/);
    assert.match(sequence, /\n↓whole \[variables\.RequestableVariable-\d+\]: \n/, 'the variable, its line ending with a space');
    const schema = ctx.C8O.schemaOverrides.applyInput('tools_nocode_form_' + name, { type: 'object', properties: {} }, null);
    assert.equal(schema.properties.whole.type, 'boolean');
    assert.match(schema.properties.whole.description, /what the write changed/);
  }
  // the quick reference of the contract says what each write answers
  assert.match(JSON.stringify(harness().client.contract({})), /r\.form after a create, r\.changed after an edit/);
});

// ---- 4. two components side by side, at the first try ---------------------------------------------------------------

// A search input above its button, as an agent finds them before being asked to put them on one line.
function searchPage() {
  return { name: 'Recherche', navigationMode: 'custom', pages: [{ name: 'Accueil', fields: [
    { type: 'text', name: 'recherche', label: 'Recherche' },
    { type: 'button', name: 'scanner', label: 'Scanner', flow: 'scan' }
  ] }], flows: [{ id: 'scan', name: 'Scan', elements: [{ type: 'toast', message: 'Scan', color: 'success' }] }] };
}
const SIX = sizes => sizes.concat([0, 0, 0, 0, 0, 0]).slice(0, 6).map(size => ({ size }));

test('an input and its button go on one line at the first try: the CSS word of verticalAlign is written as its value', () => {
  const h = harness();
  const id = h.client.create(searchPage(), h.auth).id;
  const r = clone(h.client.edit(id, [
    { action: 'add_field', pageName: 'Accueil', field: { type: 'layout', name: 'ligne_recherche', cols: SIX([9, 3]), boxStyle: { verticalAlign: 'bottom' } } },
    { action: 'move_field', fieldName: 'recherche', parentFieldId: 'ligne_recherche', index: 0 },
    { action: 'move_field', fieldName: 'scanner', parentFieldId: 'ligne_recherche', index: 1 }
  ], h.auth));
  assert.equal(r.status, 'ok', JSON.stringify(r.validation || r.error));
  assert.equal(r.saved, true);
  const row = h.state.forms[id].formulaire.find(f => f.name === 'ligne_recherche');
  assert.equal(row.config.boxStyle.verticalAlign, 'end', 'the row aligns the bottom edges of its children');
  assert.deepEqual(r.repairs.map(repair => [repair.code, repair.at]), [['style_word_replaced', 'operations[0].field.boxStyle.verticalAlign']]);
  assert.match(r.repairs[0].message, /"bottom" was written "end".*start, center, end or stretch/);
  assert.deepEqual(r.changed.components.added.map(c => c.name), ['ligne_recherche']);
  assert.deepEqual(r.changed.components.moved.map(c => [c.name, c.container]).sort(), [['recherche', 'ligne_recherche'], ['scanner', 'ligne_recherche']]);
  assert.equal(pagesApi()('tools_nocode_form_edit', r).pages, 1, 'the answer is one page');

  // an update and a creation too, in every box style and its variants; a value that is none of the four stays refused
  const updated = clone(h.client.update(id, { formulaire: h.state.forms[id].formulaire.map(f => f.name === 'ligne_recherche' ?
    Object.assign(clone(f), { config: Object.assign(clone(f.config), { boxStyle: { verticalAlign: 'Middle' } }) }) : clone(f)) }, h.auth));
  assert.equal(updated.saved, true, JSON.stringify(updated.validation || updated.error));
  assert.equal(h.state.forms[id].formulaire.find(f => f.name === 'ligne_recherche').config.boxStyle.verticalAlign, 'center');
  assert.ok(updated.repairs.some(repair => repair.code === 'style_word_replaced' && /^patch\.formulaire\[\d+\]\.config\.boxStyle\.verticalAlign$/.test(repair.at)));
  const reduced = searchPage();
  reduced.pages[0].fields = [{ type: 'layout', name: 'ligne', cols: SIX([9, 3]), layoutChildrenStyle: { default: { verticalAlign: 'flex-end' } }, children: reduced.pages[0].fields }];
  const compiled = clone(h.client.compile(reduced, h.auth));
  assert.equal(compiled.validation.valid, true, JSON.stringify(compiled.validation.issues));
  assert.ok(compiled.repairs.some(repair => repair.at === 'reduced.pages[0].fields[0].layoutChildrenStyle.default.verticalAlign'));
});

test('verticalAlign words are replaced in box styles only, and a refused value says where a row is aligned', () => {
  const h = harness();
  const repairs = [];
  const value = { boxStyle: { verticalAlign: 'top', screens: { phone: { verticalAlign: 'bottom' } }, margin: 'bottom' }, questionBoxStyle: { verticalAlign: 'stretch' },
    config: { legend: { verticalAlign: 'bottom' }, titleBoxStyle: { verticalAlign: 'middle' } }, verticalAlign: 'bottom', label: 'bottom' };
  h.client.repairStyleWords(value, repairs, 'x');
  assert.deepEqual(clone(value), { boxStyle: { verticalAlign: 'start', screens: { phone: { verticalAlign: 'end' } }, margin: 'bottom' }, questionBoxStyle: { verticalAlign: 'stretch' },
    config: { legend: { verticalAlign: 'bottom' }, titleBoxStyle: { verticalAlign: 'center' } }, verticalAlign: 'bottom', label: 'bottom' });
  assert.equal(repairs.length, 3);

  const id = h.client.create(searchPage(), h.auth).id;
  const saves = h.state.saves;
  const refused = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'scanner', patch: { boxStyle: { verticalAlign: 'baseline' } } }], h.auth));
  assert.equal(refused.saved, false);
  assert.equal(h.state.saves, saves);
  const issue = refused.validation.issues.find(item => item.code === 'invalid_style_value');
  assert.ok(issue, JSON.stringify(refused.validation.issues));
  assert.equal(issue.component, 'scanner');
  assert.match(issue.way, /set boxStyle\.verticalAlign on their layout, not on each of them: "end" aligns their bottom edges/);
  assert.match(issue.way, /generationQuality\.actionBar\.inlineField/);
  // another refused style value does not get the way of a row
  const other = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'scanner', patch: { boxStyle: { borderRadius: 'round' } } }], h.auth));
  assert.equal(other.saved, false);
  assert.ok(other.validation.issues.every(item => item.way == null), JSON.stringify(other.validation.issues));
});

test('the guidance shows an input and its button on one line, and the capture rule forbids reporting what the image denies', () => {
  const h = harness();
  const answer = clone(h.client.contract({ sections: 'generationQuality.pages' }));
  assert.ok(JSON.stringify(answer, null, 2).length <= 12500, 'the part still fits one answer: ' + JSON.stringify(answer, null, 2).length);
  const inline = answer.sections['generationQuality.pages'].actionBar.inlineField;
  assert.match(inline.rule, /verticalAlign \\?"end\\?" on the layout itself/);
  assert.match(inline.rule, /never top, middle, bottom/);
  assert.equal(inline.example.boxStyle.verticalAlign, 'end');
  // the example is a row the tools save as it is written
  const reduced = searchPage();
  reduced.flows[0].id = 'search_go';
  reduced.pages[0].fields = [inline.example];
  const created = clone(h.client.create(reduced, h.auth));
  assert.equal(created.saved, true, JSON.stringify(created.validation || created.error));
  assert.equal(created.repairs, undefined);
  assert.equal(h.state.forms[created.id].formulaire.find(f => f.name === 'search_row').config.boxStyle.verticalAlign, 'end');

  const checks = read('resources/convertigo-nocode/checks.md');
  assert.match(checks, /Report what the last capture shows, not what your edit intended: never write that components are aligned/);
  assert.match(checks, /may have been refused: read `saved` and `validation\.issues`/);
  assert.match(read('resources/convertigo-nocode/native-design.md'), /`boxStyle\.verticalAlign:"end"` on the layout itself/);
});

// ---- 5. a flow that calls a server: the steps there are, and the HTTP call --------------------------------------------

function callPage(elements) {
  return { name: 'Recherche de livre', navigationMode: 'custom', pages: [{ name: 'Accueil', fields: [
    { type: 'text', name: 'isbn', label: 'ISBN' }, { type: 'text', name: 'title', label: 'Titre' },
    { type: 'button', name: 'chercher', label: 'Chercher', flow: 'recherche' }
  ] }], flows: [{ id: 'recherche', name: 'Recherche', elements }] };
}

test('a step name that does not exist is refused with the steps there are and the way to call a server', () => {
  const h = harness();
  const refused = clone(h.client.create(callPage([{ type: 'http_call', url: 'https://api.example.com' }]), h.auth));
  assert.equal(refused.saved, false);
  const issue = refused.validation.issues.find(item => item.code === 'unsupported_flow_element');
  assert.match(issue.message, /^Unsupported flow element: http_call\. http_call is not a step of a flow: the steps are business_logic, toast, .*submit \(flowAuthoring/);
  assert.match(issue.message, /is a submit step with actions, never a step type of its own: generationQuality\.data\.serverCalls\.$/);
  assert.ok(issue.knownSteps.includes('submit') && issue.knownSteps.includes('if_else'));
  assert.equal(issue.addInNoCodeStudio, undefined, 'nothing to ask the user: the step does not exist');

  // in an edit too; a step only No Code Studio writes keeps its own refusal (ask the user, where)
  const id = h.client.create(callPage([{ type: 'toast', message: 'Cherché', color: 'success' }]), h.auth).id;
  const edited = clone(h.client.edit(id, [{ action: 'add_flow_element', flowId: 'recherche', element: { type: 'api_call', url: 'https://api.example.com' } },
    { action: 'add_flow_element', flowId: 'recherche', element: { type: 'set_properties' } }], h.auth));
  assert.equal(edited.saved, false);
  const made = edited.validation.issues.find(item => /api_call/.test(item.message));
  assert.ok(made.knownSteps.includes('submit'));
  assert.equal(made.flow, 'Recherche');
  const editorOnly = edited.validation.issues.find(item => /set_properties/.test(item.message));
  assert.equal(editorOnly.knownSteps, undefined);
  assert.match(editorOnly.message, /Ask the user to add it/);
});

test('the call of an HTTP API is a submit step the tools write and read back, described with what it answers', () => {
  const h = harness();
  const answer = clone(h.client.contract({ sections: 'generationQuality.data' }));
  assert.ok(JSON.stringify(answer, null, 2).length <= 12500, 'the part still fits one answer: ' + JSON.stringify(answer, null, 2).length);
  const calls = answer.sections['generationQuality.data'].data.serverCalls;
  assert.match(calls.rule, /through a submit step, never a step type of its own/);
  assert.match(calls.result, /actions\.<step name>\.value is \{ document: <the answer of the sequence> \}/);
  assert.equal(calls.httpCall.action, 'lib_HttpAction.forms_HttpCall');
  // what a run on an engine showed (11/12): where the status and a text answer are, and that an error status goes on
  assert.match(calls.httpCall.result, /value\.document\.object\.<key>.*HttpInfo\.puredata.*HttpInfo\.status\.attr\.code, a text.*does not stop the flow.*cannot be reached stops the flow/);
  assert.deepEqual(Object.keys(calls.httpCall.vars), ['forms_http_url', 'forms_http_verb', 'forms_http_headers', 'forms_http_body']);
  assert.match(calls.httpCall.result, /value\.document\.object\.<key>/);
  assert.match(calls.httpCall.limits, /never write a secret key yourself/);

  // its example is saved as written, the reference to a component by its name written with its id
  const created = clone(h.client.create(callPage([calls.httpCall.example, calls.httpCall.read]), h.auth));
  assert.equal(created.saved, true, JSON.stringify(created.validation || created.error));
  const saved = h.state.forms[created.id];
  const step = saved.flows.find(flow => flow.id === 'recherche').elements[0];
  assert.equal(step.type, 'submit');
  assert.equal(step.name, 'lookup');
  const action = step.actions['lib_HttpAction.forms_HttpCall'];
  assert.equal(action.enabled, true);
  assert.equal(action.vars.forms_http_verb.str, 'GET');
  const isbn = saved.formulaire.find(f => f.name === 'isbn');
  assert.ok(action.vars.forms_http_url.str.startsWith('https://api.example.com/books?isbn=$$START' + isbn.id + '{'), action.vars.forms_http_url.str);
  assert.ok(action.vars.forms_http_url.str.endsWith('END' + isbn.id + '$$'));
  assert.equal(action.vars.forms_http_headers.str, '[{"name":"Accept","value":"application/json"}]', 'a list is stored as its JSON text');
  assert.equal(action.vars.forms_http_headers.html, false);
  // read back by its flow, with the variables of the action as saved
  const read = clone(h.client.read(created.id, { flow: 'recherche' }, h.auth));
  assert.match(JSON.stringify(read), /lib_HttpAction\.forms_HttpCall/);
  assert.match(JSON.stringify(read), /forms_http_url/);
  // and changed in place
  const changed = clone(h.client.edit(created.id, [{ action: 'update_flow_element', flowId: 'recherche', elementId: String(step.id),
    patch: { actions: { 'lib_HttpAction.forms_HttpCall': { enabled: true, vars: Object.assign({}, action.vars, { forms_http_verb: { str: 'POST', html: false }, forms_http_body: { str: '{"isbn":"1"}', html: false } }) } } } }], h.auth));
  assert.equal(changed.saved, true, JSON.stringify(changed.validation || changed.error));
  assert.equal(h.state.forms[created.id].flows.find(flow => flow.id === 'recherche').elements[0].actions['lib_HttpAction.forms_HttpCall'].vars.forms_http_verb.str, 'POST');
  assert.deepEqual(changed.changed.flows.updated.map(flow => [flow.id, flow.stepsUpdated.map(s => s.type)]), [['recherche', ['submit']]]);
});

// Asked to call a web service, an agent read backendActions.catalog of the contract (the e-mail and the no-code database
// only), told the user that no form can call one and filed it as a missing capability (test-nocode, 11/12). The step is
// named where the agent looks, with whether this server has lib_HttpAction, read at each call.
test('the call of a web service is named where an agent looks, with whether this server has the library', () => {
  const h = harness();
  const size = answer => JSON.stringify(answer, null, 2).length;
  const core = clone(h.client.contract({}));
  // the flows line of the quick reference (also in the instructions of a managed agent) and the index of the sections
  assert.match(core.quickReference.flows, /or actions \(backendActions; a web service \(an HTTP API\): submit with actions lib_HttpAction\.forms_HttpCall, when that library is installed \(flowAuthoring\.steps\.webService\)\)/);
  assert.match(core.sectionIndex.flowAuthoring, /a web service call in \.steps \(\d+ KB, parts \.triggers \.steps \.overlays \.examples \.webService\)$/);
  assert.match(core.sectionIndex.backendActions, /an HTTP API call \(\d+ KB, parts \.rules \.catalog/);
  assert.ok(size(core) <= 12500, 'core ' + size(core));
  // flowAuthoring.steps: the step, how its answer is read, and the truth of this server (this runtime cannot tell)
  const steps = clone(h.client.contract({ sections: ['flowAuthoring.steps'] }));
  const step = steps.sections['flowAuthoring.steps'].webService;
  assert.deepEqual(Object.keys(steps.sections['flowAuthoring.steps']).slice(1, 3), ['backendActions', 'webService'], 'next to the actions of a submit');
  assert.match(step.rule, /^A flow calls a web service \(an HTTP API, a URL that answers JSON or text\) with a submit step whose action is lib_HttpAction\.forms_HttpCall/);
  assert.match(step.rule, /Never tell the user that a form cannot call a web service: when the library is missing, say that it is missing on this server\./);
  assert.equal(step.installed, null);
  assert.match(step.state, /^Whether lib_HttpAction is installed could not be read: No Code Studio lists « Appeler une API HTTP »/);
  assert.ok(size(steps) <= 12000, 'the part keeps its margin: ' + size(steps));
  // the catalog of the actions of a submit lists it too
  const catalog = clone(h.client.contract({ sections: ['backendActions.catalog'] }));
  const entry = catalog.sections['backendActions.catalog'].knownNoCodeBackendActions.libraries['lib_HttpAction.forms_HttpCall'];
  assert.deepEqual(entry, { purpose: 'Call a web service (an HTTP API) from the server.', displayName: 'Call an HTTP API.', how: 'flowAuthoring.steps.webService', installed: null });
  assert.ok(size(catalog) <= 12000, 'the part keeps its margin: ' + size(catalog));
  // the example in its own part: a table read first, else the service called and its answer kept
  const example = clone(h.client.contract({ sections: ['flowAuthoring.webService'] })).sections['flowAuthoring.webService'].webServiceExample;
  assert.equal(example.flow.elements[1].then[0].actions['lib_HttpAction.forms_HttpCall'].vars.forms_http_url, step.step.actions['lib_HttpAction.forms_HttpCall'].vars.forms_http_url);
  assert.deepEqual(example.flow.elements[1].then[1].saveTo.values.Title, { step: 'lookup', path: 'document.object.title' });
  // generic: no application, book or service of a test
  assert.doesNotMatch(JSON.stringify([step, entry, example, core.quickReference.flows]), /isbn|book|livre|openlibrary/i);
});

test('whether this server has lib_HttpAction is read at each call, and the step of the contract is saved as written', () => {
  const h = harness();
  const loaded = h.client.projectLoaded;
  const asked = [];
  h.client.projectLoaded = (name, sequence) => { asked.push(name + '.' + sequence); return true; };
  const yes = clone(h.client.contract({ sections: ['flowAuthoring.steps'] })).sections['flowAuthoring.steps'].webService;
  assert.deepEqual([yes.installed, yes.state], [true, 'lib_HttpAction is installed on this server: the step runs here.']);
  h.client.projectLoaded = () => false;
  const no = clone(h.client.contract({ sections: ['flowAuthoring.steps', 'backendActions.catalog'] }));
  assert.equal(no.sections['flowAuthoring.steps'].webService.installed, false);
  assert.match(no.sections['flowAuthoring.steps'].webService.state, /^lib_HttpAction is not installed on this server: the step cannot run here\. Tell the user that an administrator installs it/);
  assert.deepEqual(asked, ['lib_HttpAction.forms_HttpCall']);
  h.client.projectLoaded = loaded;
  // the guidance version weighs the texts, never the state of the server
  assert.equal(clone(h.client.contract({ sections: ['flowAuthoring.steps'] })).contractVersion, no.contractVersion);
  // the step as the contract gives it is saved, its reference to a component written with its id
  const step = clone(h.client.contract({ sections: ['flowAuthoring.steps'] })).sections['flowAuthoring.steps'].webService.step;
  const page = { name: 'Recherche', navigationMode: 'custom', pages: [{ name: 'Accueil', fields: [
    { type: 'text', name: 'key', label: 'Code' }, { type: 'button', name: 'find', label: 'Chercher', flow: 'find' }] }],
    flows: [{ id: 'find', name: 'Chercher', elements: [step] }] };
  const created = clone(h.client.create(page, h.auth));
  assert.equal(created.saved, true, JSON.stringify(created.validation || created.error));
  const saved = h.state.forms[created.id];
  const key = saved.formulaire.find(f => f.name === 'key');
  assert.equal(saved.flows.find(flow => flow.id === 'find').elements[0].actions['lib_HttpAction.forms_HttpCall'].vars.forms_http_url.str,
    'https://api.example.com/items?key=$$START' + key.id + '{"c8otype":"path","c8opath":""}END' + key.id + '$$');
});

// An agent asked flowAuthoring with parts: ["steps"] (refused by its client: no such argument), then read the same part
// twice from scripts that returned slices of it, each slice missing what it looked for (test-nocode, 11/12).
test('nocode-form-contract-get says that a part is asked by its dotted name in sections, read once and whole', () => {
  const sandbox = { C8O: {} };
  sandbox.include = file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/schema_overrides.js'), 'utf8'), sandbox);
  const schema = JSON.parse(JSON.stringify(sandbox.C8O.schemaOverrides.applyInput('tools_nocode_form_contract_get', {}, null)));
  assert.deepEqual(Object.keys(schema.properties).sort(), ['includeAllTypes', 'page', 'project', 'sections']);
  assert.equal(schema.additionalProperties, false);
  assert.match(schema.properties.sections.description, /each asked by its dotted name in sections \(sections:\["flowAuthoring\.steps"\]; there is no parts argument\)/);
  assert.match(schema.properties.sections.description, /a part fits in one: read it once, whole \(from a script, return it whole\), and look in that answer for what you need instead of asking it again/);
  const core = clone(harness().client.contract({}));
  assert.match(core.moreSections, /a part by its dotted name \(flowAuthoring\.steps\)/);
  // a part asked by its dotted name comes alone, whole, without remaining
  const part = clone(harness().client.contract({ sections: ['flowAuthoring.steps'] }));
  assert.deepEqual([Object.keys(part.sections), part.remaining], [['flowAuthoring.steps'], undefined]);
});

// Asked to empty two fields at the end of a flow, an agent emptied the whole page: the shape it read named one targetField
// (test-nocode, 11/12). The quick reference and readable-interface.md say how to aim at some fields; both ways are saved.
test('reset_fields: some fields of a page are one step each, or the page with except, never the whole page', () => {
  const h = harness();
  const core = clone(h.client.contract({}));
  assert.match(core.quickReference.flows, /reset_fields \{ scope: page\|component\|application, targetPage, targetField, except \} \(targetField: one component and what it holds; some fields of a page: one step each, or the page with except\)/);
  assert.equal(core.quickReference.flows.split('one step each').length, 2, 'said once');
  assert.match(fs.readFileSync(path.join(root, 'resources/convertigo-nocode/readable-interface.md'), 'utf8'),
    /to empty some fields of a page, write one step per field one after the other, or the page with `except` naming the components that keep their value; never the whole page for some of its fields\./);
  const page = elements => ({ name: 'Demande', navigationMode: 'custom', pages: [{ name: 'Demande', fields: [
    { type: 'text', name: 'nom', label: 'Nom' }, { type: 'text', name: 'email', label: 'E-mail' }, { type: 'text', name: 'service', label: 'Service' },
    { type: 'button', name: 'valider', label: 'Valider', flow: 'valider' }] }], flows: [{ id: 'valider', name: 'Valider la demande', elements }] });
  const each = clone(h.client.create(page([{ type: 'reset_fields', targetField: 'nom' }, { type: 'reset_fields', targetField: 'email' }]), h.auth));
  assert.equal(each.saved, true, JSON.stringify(each.validation || each.error));
  let form = h.state.forms[each.id];
  const id = name => form.formulaire.find(f => f.name === name).id;
  assert.deepEqual(form.flows.find(f => f.id === 'valider').elements.map(e => [e.config.scope, e.config.targetElement]), [['component', id('nom')], ['component', id('email')]]);
  const kept = clone(h.client.create(page([{ type: 'reset_fields', scope: 'page', targetPage: 'Demande', except: ['service', 'valider'] }]), h.auth));
  assert.equal(kept.saved, true, JSON.stringify(kept.validation || kept.error));
  form = h.state.forms[kept.id];
  const step = form.flows.find(f => f.id === 'valider').elements[0];
  assert.equal(step.config.scope, 'page');
  assert.deepEqual(step.config.except.map(String).sort(), [id('service'), id('valider')].map(String).sort());
});

// update_flow_element { patch: { value: "{{ api.event.value }}" } } on a set_value or a switch answered saved, and the
// value stayed the old one: the reduced key was merged beside the step, read by nothing (test-nocode, C8Oforms
// 2.4.0-beta26, 11/12). The keys a step as saved does not have are read as add_flow_element reads them; a key that changes
// nothing or adds steps is refused; a write that leaves the application as it was is not saved.
function clickFlowPage() {
  return { name: 'Clic', navigationMode: 'custom', pages: [{ name: 'Accueil', fields: [
    { type: 'text', name: 'choix', label: 'Choix' }, { type: 'text', name: 'autre', label: 'Autre' },
    { type: 'description', name: 'zone', description: '<p data-c8o-click="a">A</p>' }] }],
    flows: [{ id: 'clic', name: 'Clic', triggers: [{ on: 'content_click', field: 'zone' }], elements: [
      { type: 'set_value', name: 'pose', targetField: 'choix', value: 'api.event.value' },
      { type: 'switch', name: 'aiguille', value: 'api.event.value', cases: [{ equals: 'a', then: [{ type: 'toast', message: 'A' }] }] },
      { type: 'toast', name: 'msg', message: 'Bonjour' }] }] };
}
test('update_flow_element reads a patch in the reduced shape as add_flow_element does, and says what it wrote', () => {
  const h = harness();
  const created = clone(h.client.create(clickFlowPage(), h.auth));
  assert.equal(created.saved, true, JSON.stringify(created.validation || created.error));
  const form = () => h.state.forms[created.id];
  const step = name => form().flows.find(f => f.id === 'clic').elements.find(e => e.name === name);
  const selfStr = name => step(name).sources.self.vars.selfVar.str;
  const edit = (name, patch) => clone(h.client.edit(created.id, [{ action: 'update_flow_element', flowId: 'clic', elementName: name, patch }], h.auth));
  for (const name of ['pose', 'aiguille']) {
    const fixed = edit(name, { value: '{{ api.event.value }}' });
    assert.equal(fixed.saved, true, JSON.stringify(fixed.error));
    assert.equal(selfStr(name), '{{ api.event.value }}');
    assert.equal(step(name).value, undefined, 'never merged beside the step');
    assert.deepEqual(fixed.changed.flows.updated[0].stepsUpdated.map(s => s.name), [name]);
    assert.match(fixed.repairs.find(r => r.code === 'step_patch_compiled').message, new RegExp('^update_flow_element: patch\\.value of the (set_value|switch) step "' + name + '" written as add_flow_element compiles it and No Code Studio stores it \\(.*sources\\.self\\.vars\\.selfVar\\.str'));
  }
  assert.equal(edit('msg', { message: 'Salut', color: 'danger' }).saved, true);
  assert.deepEqual([selfStr('msg'), step('msg').config.color], ['Salut', 'danger']);
  assert.equal(edit('pose', { targetField: 'autre' }).saved, true);
  assert.equal(String(step('pose').config.targetElement), String(form().formulaire.find(f => f.name === 'autre').id));
  assert.equal(edit('pose', { expression: 'api.event.value' }).saved, true);
  assert.deepEqual(step('pose').sources.self.vars.selfVar, { str: 'api.event.value', type: 'ts' });
});

// #2203: a « Message » step turned « Envoyer » through update_flow_element kept the text and the settings of the toast. A
// patch of another type replaces the step in C8Oforms (c8oforms-v140); its reduced keys are no longer probed on the old type.
test('update_flow_element with another type replaces the step, its reduced keys read for the new type (#2203)', () => {
  const h = harness();
  const created = clone(h.client.create(clickFlowPage(), h.auth));
  assert.equal(created.saved, true, JSON.stringify(created.validation || created.error));
  const steps = () => h.state.forms[created.id].flows.find(f => f.id === 'clic').elements;
  const before = steps().find(e => e.name === 'msg');
  const order = steps().map(e => String(e.id));
  const r = clone(h.client.edit(created.id, [{ action: 'update_flow_element', flowId: 'clic', elementName: 'msg', patch: { type: 'set_value', targetField: 'autre', value: '{{ api.event.value }}' } }], h.auth));
  assert.equal(r.saved, true, JSON.stringify(r.error || r.validation));
  const step = steps().find(e => e.name === 'msg');
  assert.equal(step.type, 'set_value');
  assert.equal(String(step.id), String(before.id));
  assert.deepEqual(steps().map(e => String(e.id)), order);
  assert.equal(String(step.config.targetElement), String(h.state.forms[created.id].formulaire.find(f => f.name === 'autre').id));
  assert.equal(step.sources.self.vars.selfVar.str, '{{ api.event.value }}');
  for (const key of ['position', 'color', 'duration', 'closeBtn']) { assert.ok(!(key in step.config), 'config.' + key + ' of the toast is gone'); }
});

test('update_flow_element refuses a key that changes nothing or adds steps, and a write that changes nothing is not saved', () => {
  const h = harness();
  const created = clone(h.client.create(clickFlowPage(), h.auth));
  const saves = () => h.state.saves;
  const edit = (name, patch) => clone(h.client.edit(created.id, [{ action: 'update_flow_element', flowId: 'clic', elementName: name, patch }], h.auth));
  let before = saves();
  const unknown = edit('msg', { nope: 1 });
  assert.deepEqual([unknown.saved, unknown.error.code], [false, 'unread_operation_key']);
  assert.equal(unknown.error.message, 'Nothing was saved: operations[0] (update_flow_element): patch.nope changes nothing on the toast step "msg": it is neither a key of the step as saved (cat, type, sources, config) nor a key of the reduced toast step that add_flow_element takes (flowAuthoring of nocode-form-contract-get).');
  const cases = edit('aiguille', { cases: [{ equals: 'b', then: [{ type: 'toast', message: 'B' }] }] });
  assert.deepEqual([cases.saved, cases.error.code], [false, 'unread_operation_key']);
  assert.match(cases.error.message, /patch\.cases adds steps under the switch step "aiguille": change them one at a time \(add_flow_element \{ flowId, parentId, element \}, update_flow_element, remove_flow_element\)/);
  assert.equal(saves(), before, 'nothing saved');
  // the value it already has: not saved, not answered as a change
  const same = edit('msg', { message: 'Bonjour' });
  assert.deepEqual([same.status, same.saved, same.error.code], ['error', false, 'no_change']);
  assert.match(same.error.message, /^These operations leave the application as it was/);
  assert.equal(saves(), before);
  // native keys still merge as stored
  assert.equal(edit('msg', { config: { duration: '5' } }).saved, true);
  assert.equal(h.state.forms[created.id].flows.find(f => f.id === 'clic').elements.find(e => e.name === 'msg').config.duration, '5');
});

test('text_value_looks_like_code names the saved step and the edit that corrects it, and goes once corrected', (t) => {
  const h = harness();
  const page = clickFlowPage();
  // contract v127: a value no {{ }} reads is written as an expression, and the value of a case is warned too
  page.flows[0].elements.push({ type: 'set_value', name: 'compte', targetField: 'autre', value: 'api.selectedTexts.length' },
    { type: 'switch', name: 'cas', value: '{{ api.event.value }}', cases: [{ equals: 'api.event.value', then: [{ type: 'toast', message: 'C' }] }] });
  const created = clone(h.client.create(page, h.auth));
  const warned = (created.validation.warnings || []).filter(w => w.code === 'text_value_looks_like_code');
  if (!warned.length) { t.skip('the C8Oforms of C8OFORMS_PROJECT_ROOT has no text_value_looks_like_code (contract v125)'); return; }
  const flow = h.state.forms[created.id].flows.find(f => f.id === 'clic');
  const id = name => String(flow.elements.find(e => e.name === name).id);
  assert.ok(warned.every(w => typeof w.way === 'string'), JSON.stringify(warned));
  assert.equal(warned.find(w => w.message.startsWith('pose:')).way, 'In the saved application: nocode-form-edit { operations: [{ action: "update_flow_element", flowId: "clic", elementId: "' +
    id('pose') + '", patch: {"value":"{{ api.event.value }}"} }] }.');
  // the edit each warning gives, sent as it is, corrects its step, and no warning is left
  const ops = warned.map(w => {
    const m = /flowId: ("[^"]*"), elementId: ("[^"]*"), patch: (\{.*\}) \}\] \}\.$/.exec(w.way);
    return { action: 'update_flow_element', flowId: JSON.parse(m[1]), elementId: JSON.parse(m[2]), patch: JSON.parse(m[3]) };
  });
  const fixed = clone(h.client.edit(created.id, ops, h.auth));
  assert.equal(fixed.saved, true, JSON.stringify(fixed.error));
  const left = clone(h.client.validate(h.state.forms[created.id], h.auth));
  assert.deepEqual(((left.validation || left).warnings || []).filter(w => w.code === 'text_value_looks_like_code'), []);
  const step = name => h.state.forms[created.id].flows.find(f => f.id === 'clic').elements.find(e => e.name === name);
  assert.equal(step('pose').sources.self.vars.selfVar.str, '{{ api.event.value }}');
  const expression = warned.find(w => w.message.startsWith('compte:') && /write expression:/.test(w.message));
  if (expression) { assert.deepEqual(step('compte').sources.self.vars.selfVar, { str: 'api.selectedTexts.length', type: 'ts' }); }
  if (warned.some(w => /\/config\/values\/0$/.test(w.path))) {
    const kase = h.state.forms[created.id].flows.find(f => f.id === 'clic').elements.find(e => e.type === 'switch_case' && String(e.parentRef) === id('cas'));
    assert.deepEqual(kase.config.values, ['{{ api.event.value }}']);
  }
});

// ---- 6. a column that leaves a save by name --------------------------------------------------------------------------

// An entry page saved by forms_AddRow: the inputs named like the columns of the table (Reference is one, Notes is not).
function entryPage() {
  return { name: 'Saisie', navigationMode: 'custom', pages: [{ name: 'Accueil', fields: [
    { type: 'text', name: 'Reference', label: 'Référence' }, { type: 'text', name: 'Notes', label: 'Notes' },
    { type: 'button', name: 'enregistrer', label: 'Enregistrer', flow: 'enregistrer' }
  ] }], flows: [{ id: 'enregistrer', name: 'Enregistrer', elements: [
    { type: 'submit', name: 'ajout', actions: { 'lib_BaseRow.forms_AddRow': { vars: { forms_config: { table_id: '12', table_id_int: 12 }, forms_id: '' } } } }] }] };
}
const leftSave = answer => (answer.validation.warnings || []).filter(w => w.code === 'column_left_save');

test('a write that takes a column out of a save by name warns; a read-only input stays saved, and the outline says so', () => {
  const h = harness();
  const id = h.client.create(entryPage(), h.auth).id;
  // read-only (a computed value): still saved, no warning, and the outline keeps it among what the save writes
  const readOnly = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'Reference', patch: { disabled: true } }], h.auth));
  assert.equal(readOnly.saved, true);
  assert.deepEqual(leftSave(readOnly), []);
  assert.equal(h.state.forms[id].formulaire.find(f => f.name === 'Reference').config.disabled, true);
  const outline = clone(h.client.read(id, { outline: 'app' }, h.auth)).appOutline.join('\n');
  assert.match(outline, /add a row to table 12 \{Reference, Notes\}/);
  // an input that is not a column of the table may be renamed
  const other = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'Notes', patch: { name: 'remarques' } }], h.auth));
  assert.deepEqual(leftSave(other), []);
  // renamed: the column is no longer written, and the edit says it with the way back
  const renamed = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'Reference', patch: { name: 'ref_calculee' } }], h.auth));
  assert.equal(renamed.saved, true);
  const [warning] = leftSave(renamed);
  assert.ok(warning, JSON.stringify(renamed.validation));
  assert.equal(warning.flow, 'Enregistrer');
  assert.deepEqual(warning.columns, ['Reference']);
  assert.match(warning.message, /The save «ajout» of flow «Enregistrer» writes the inputs named like the columns of its table 12 \(forms_AddRow\)/);
  assert.match(warning.message, /no input has the name "Reference" \(renamed "ref_calculee"\): that column is no longer written/);
  assert.match(warning.message, /saveTo: \{ table, values: \{ "Reference": "<input name>" \} \}/);
  assert.match(warning.message, /A read-only input \(disabled: true\) is still saved; componentDisabled is not\./);
  assert.equal(pagesApi()('tools_nocode_form_edit', renamed).pages, 1);
  // named back: nothing to say; turned off, then removed: said each time, by an update too
  assert.deepEqual(leftSave(clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'ref_calculee', patch: { name: 'Reference' } }], h.auth))), []);
  const off = clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'Reference', patch: { componentDisabled: true } }], h.auth));
  assert.match(leftSave(off)[0].message, /"Reference" \(turned off \(componentDisabled\)\)/);
  assert.doesNotMatch(clone(h.client.read(id, { outline: 'app' }, h.auth)).appOutline.join('\n'), /\{[^}]*Reference[^}]*\}/, 'the outline no longer lists it in the save');
  assert.deepEqual(leftSave(clone(h.client.edit(id, [{ action: 'update_field', fieldName: 'Reference', patch: { componentDisabled: false } }], h.auth))), []);
  const removed = clone(h.client.update(id, { formulaire: h.state.forms[id].formulaire.filter(f => f.name !== 'Reference').map(f => clone(f)) }, h.auth));
  assert.equal(removed.saved, true, JSON.stringify(removed.validation || removed.error));
  assert.match(leftSave(removed)[0].message, /"Reference" \(removed\)/);

  // a form without such a save reads no table and says nothing
  const plain = harness();
  const plainId = plain.client.create(searchPage(), plain.auth).id;
  assert.deepEqual(leftSave(clone(plain.client.edit(plainId, [{ action: 'update_field', fieldName: 'recherche', patch: { name: 'mots' } }], plain.auth))), []);
  // the guidance says what a save by name writes
  assert.match(clone(h.client.contract({ sections: 'generationQuality.data' })).sections['generationQuality.data'].data.savedInputs, /a read-only input too \(disabled: true, the way to hold a computed value\), not one turned off \(componentDisabled\)/);
});

// ---- 3. the first read of an application --------------------------------------------------------------------------------

test('a form larger than one answer is read by its outline first, whole only when asked', t => {
  const h = harness();
  const { id } = largeForm(h);
  const weigh = pagesApi();
  const whole = clone(h.client.read(id, { whole: true }, h.auth));
  const before = weigh('tools_nocode_form_get', whole);
  assert.ok(whole.form && before.pages > 5, JSON.stringify(before));
  const first = clone(h.client.read(id, {}, h.auth));
  const after = weigh('tools_nocode_form_get', first);
  t.diagnostic('measure nocode-form-get (application of ' + JSON.stringify(whole.form).length + ' characters): whole ' + JSON.stringify(before) + ', first read ' + JSON.stringify(after));
  assert.equal(first.form, undefined);
  assert.equal(after.pages, 1);
  assert.ok(after.chars < 8000, after.chars + ' characters');
  assert.equal(first.formNotAnswered.pages, before.pages);
  assert.match(first.formNotAnswered.reason, /^The form is \d+ characters, about \d+ answer pages: its outline is answered instead\.$/);
  assert.match(first.formNotAnswered.read, /Read only the part you need: component, page or flow \(names from the outline\), find for a word, warnings for the validation/);
  assert.match(first.formNotAnswered.read, /whole:true answers the form whole \(about \d+ answer pages\): rarely needed/);
  assert.match(first.appOutline[0], /^Application « Bibliothèque »/);
  assert.ok(first.appOutline.some(line => /code_2/.test(line)), 'the names an edit takes');
  // a part is read as before, and a form that fits one answer is still answered whole
  assert.equal(clone(h.client.read(id, { component: 'code_2' }, h.auth)).components.length, 1);
  const small = h.client.create(searchPage(), h.auth).id;
  const smallRead = clone(h.client.read(small, {}, h.auth));
  assert.ok(smallRead.form && smallRead.form.formulaire.length === 2);
  assert.equal(smallRead.formNotAnswered, undefined);
  // the tool says so
  assert.match(read('_c8oProject/sequences/tools_nocode_form_get.yaml'), /a form that fits one answer is answered whole and a larger one by that outline of the application with formNotAnswered/);
});
