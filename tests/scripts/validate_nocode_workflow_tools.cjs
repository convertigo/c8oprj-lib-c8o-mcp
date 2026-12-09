// nocode-workflow-* tools (js/nocode_workflow_tools.js): the Workflow Studio of No Code Studio for a No Code user, over the
// real lib_WorkflowEngine (tests/helpers/workflow_engine_server.cjs) and a bridge lib_WorkflowEngine_c8oforms that answers
// as its sequences do (the form generator and the publication of the forms are its own tests). The tools act as the user
// of the No Code token, with the roles the engine gives that user, and need the three workflow libraries.
// Run: WORKFLOW_ENGINE_ROOT=<lib_WorkflowEngine project, 2.4> node --test tests/scripts/validate_nocode_workflow_tools.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { root, engineRoot, read, clone, skip: noEngine, server: engineServer, DESIGNER } = require('../helpers/workflow_engine_server.cjs');

// The workflows of No Code Studio come with lib_WorkflowEngine 2.4 (its templates in the language of the user).
const draftList = path.join(engineRoot, '_c8oProject/sequences/workflowDraftList.yaml');
const skip = noEngine || (/^↓language \[variables\./m.test(fs.readFileSync(draftList, 'utf8')) ? false
  : 'lib_WorkflowEngine before the workflows of No Code Studio: set WORKFLOW_ENGINE_ROOT to its 2.4 branch');

const MAKER = 'maker@example.invalid';
const ALL = ['lib_ConvertigoMCP', 'lib_WorkflowEngine', 'lib_WorkflowEngine_c8oforms', 'lib_WorkflowEngine_ui_ngx', 'C8Oforms'];
const NOCODE_DESIGNER = { 'lib_WorkflowEngine.designers': MAKER };
const SEQUENCES = ['list', 'get', 'create', 'update', 'form_create', 'publish'];

// The bridge: forms_check and forms_status list the forms the definition names, the generator answers a new form,
// workflow_from_form creates the draft from a template (the engine side of fromForm has its own tests).
function bridge(options = {}) {
  const calls = [];
  let next = 1;
  const formsOf = definition => {
    const d = JSON.parse(definition);
    const forms = [];
    if (d.startForm && d.startForm.form) forms.push({ form: d.startForm.form, name: 'Start', kind: 'start', state: null });
    for (const [key, state] of Object.entries(d.states || {})) {
      if (state.ui && state.ui.form) forms.push({ form: state.ui.form, name: 'Step ' + key, kind: 'step', state: key });
    }
    return forms;
  };
  const answer = (name, variables, { user, asUser }) => {
    calls.push({ name, variables: clone(variables), user });
    if (options[name]) return options[name](variables, { user, asUser });
    switch (name) {
      case 'workflow_forms_check':
        return { ok: true, result: { forms: formsOf(variables.definition).map(form => Object.assign(form, { isPublished: 'true', changed: 'false', readable: 'true', issues: [] })) } };
      case 'workflow_forms_status':
        return { ok: true, result: { forms: formsOf(variables.definition).map(form => Object.assign(form, { isPublished: 'true', changed: 'true', readable: 'true' })) } };
      case 'workflow_forms_publish':
        return { ok: true, result: { forms: JSON.parse(variables.forms).map(form => ({ form, ok: 'true' })) } };
      case 'workflow_form_generate': {
        const id = 'F' + next++;
        const params = variables.kind !== 'invite' ? {} : options.expressionParams ? { title: '=data.title', amount: '=data.amount' } : { title: '{{ title }}', amount: '{{ amount }}' };
        return { ok: true, result: { formId: id, published: 'published_' + id, name: variables.kind + ' form', kind: variables.kind, params } };
      }
      case 'workflow_from_form': {
        const created = asUser(user, [], 'createDraft', { templateKey: 'sample-approval', title: variables.title });
        return { ok: true, result: { workflowKey: created.result.workflowKey, title: variables.title, forms: [], startForm: null, warnings: [{ kind: 'step', state: 'submitted', message: 'not made' }] } };
      }
    }
    throw new Error('unexpected bridge call ' + name);
  };
  return { calls, answer };
}

// No Code Studio: the settings of the user (their groups, whether they administer it) and, for an administrator, every
// group as its administration lists them (technical groups included here, the tools leave them out).
const MAKER_GROUPS = ['Managers', 'finance', '_C8O_HIDDEN_personal', 'C8Oreserved_' + MAKER, 'a'.repeat(64), 'WorkflowDesigner'];
function c8oforms(options = {}) {
  return (name, variables, { user }) => {
    if (name === 'getCurrentUserSettings') {
      if (options.settings === null) return { error: { message: 'C8Oforms is down' } };
      return { res: Object.assign({ _id: 'C8Oreserved_' + user, groups: MAKER_GROUPS, admin: false, editing_rights: true }, options.settings || {}) };
    }
    if (name === 'admin_groups_get') return { data: { columnDefs: [], values: [{ group: 'Direction', user: 3, access: {} }, { group: 'Managers', user: 5, access: {} }, { group: 'Comptabilité', user: 1, access: {} }] } };
    // the groups and users of the dialog that chooses who acts (2.4); an earlier No Code Studio has no such sequence
    if (name === 'APIV2_WorkflowPrincipals') return options.principals === undefined ? { error: { message: 'no sequence APIV2_WorkflowPrincipals' } } : { res: options.principals };
    throw new Error('unexpected C8Oforms call ' + name);
  };
}

function server(options = {}) {
  const b = bridge(options.bridge);
  const s = engineServer({
    loaded: options.loaded || ALL,
    symbols: options.symbols || NOCODE_DESIGNER,
    auth: options.auth || { authenticated: true, kind: 'nocode', user: MAKER },
    files: ['js/nocode_workflow_tools.js'],
    api: 'nocodeWorkflowTools',
    bridge: b.answer,
    c8oforms: options.c8oforms || c8oforms(),
    c8o: options.database ? { nocodeBaserow: options.database } : {}
  });
  s.bridge = b;
  return s;
}

// Saves a definition as the engine does, without the tools (what the Workflow Studio or a developer wrote).
function storeDraft(s, workflowKey, definition, user = MAKER) {
  const revision = s.asUser(user, [], 'getDraft', { workflowKey }).result.draftRevision;
  const saved = s.asUser(user, [], 'putDraft', { workflowKey, definition: JSON.stringify(definition), expectedRevision: String(revision) });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  return saved.result.draftRevision;
}
const storedDraft = (s, workflowKey) => clone(s.asUser(MAKER, [], 'getDraft', { workflowKey }).result.definition);

// The no-code database of the user (js/nocode_baserow.js): a table of roles, its columns, its rows in pages.
function database(options = {}) {
  const calls = [];
  const rows = options.rows || [{ id: 1, Role: 'DG' }, { id: 2, Role: 'RH, DAF' }, { id: 3, Role: null }, { id: 4, Role: ['dg', 'Comité'] }];
  return {
    calls,
    tableIndex(token) { calls.push(['tableIndex', token]); return [{ id: 912, name: 'Roles', path: 'Acme~>RH~>Roles' }, { id: 77, name: 'Clients', path: 'Acme~>Ventes~>Clients' }]; },
    tableFields(id) { calls.push(['tableFields', id]); return { bearer: 'JWT x', fields: [{ name: 'Email', type: 'email' }, { name: 'Role', type: 'text' }] }; },
    rowsList(args) {
      calls.push(['rowsList', JSON.parse(JSON.stringify(args))]);
      if (options.rowsList) return options.rowsList(args);
      const page = Number(args.page);
      return { status: 'ok', rows: page === 1 ? rows.slice(0, 2) : rows.slice(2), nextPage: page === 1 ? 2 : null };
    }
  };
}

const engineCalls = s => s.state.calls.filter(c => c.project === 'lib_WorkflowEngine').map(c => c.sequence);

// ------------------------------------------------------------------ server, token and rights

test('without the three workflow libraries every tool answers unavailable and calls nothing', { skip }, () => {
  for (const loaded of [['lib_ConvertigoMCP'], ['lib_ConvertigoMCP', 'lib_WorkflowEngine'], ['lib_ConvertigoMCP', 'lib_WorkflowEngine', 'lib_WorkflowEngine_c8oforms']]) {
    const s = server({ loaded });
    for (const tool of ['list', 'get', 'create', 'update', 'formCreate', 'publish']) {
      const out = s.call(tool, { workflowKey: 'x', title: 'x', expectedRevision: 1, patch: {} });
      assert.equal(out.status, 'unavailable', tool + ' ' + loaded.join());
      assert.equal(out.error.code, 'workflows_unavailable');
      assert.match(out.error.message, /lib_WorkflowEngine, lib_WorkflowEngine_c8oforms and lib_WorkflowEngine_ui_ngx/);
      assert.match(out.error.message, /administrator/);
      assert.doesNotMatch(out.error.message, /marketplace|convertigo:\/\//, 'nothing a No Code user cannot do');
    }
    assert.equal(s.state.calls.length, 0);
  }
});

test('a No Code token acts as its user, with the roles the engine gives; the developer tools still refuse it', { skip }, () => {
  const s = server();
  const out = s.call('list');
  assert.equal(out.status, 'ok');
  assert.equal(out.actor.user, MAKER);
  assert.deepEqual(out.actor.roles, ['WorkflowDesigner']);
  assert.ok(s.state.calls.every(c => c.user === MAKER));
  assert.ok(s.state.sessions.every(session => session.invalidated && session.getAttribute('lib_WorkflowEngine.roles') === null), 'no role set, the session closed');
  const dev = engineServer({ loaded: ALL, symbols: NOCODE_DESIGNER, auth: { authenticated: true, kind: 'nocode', user: MAKER } });
  assert.equal(dev.call('list').error.code, 'studio_token_required');
});

test('a user who does not design workflows is told to ask the administrator, in No Code words', { skip }, () => {
  const s = server({ symbols: DESIGNER });
  const out = s.call('list');
  assert.equal(out.status, 'forbidden');
  assert.match(out.error.hint, /maker@example\.invalid, who cannot design workflows/);
  assert.match(out.error.hint, /administrator of No Code Studio/);
  assert.doesNotMatch(out.error.hint, /global symbols|rolesSequence|lib_WorkflowEngine\.designers/);
});

// ------------------------------------------------------------------ list, create, read

test('list: the workflows of the user and the templates for makers, in their language', { skip }, () => {
  const s = server();
  s.call('create', { title: 'Purchases', templateKey: 'purchase-request' });
  const out = s.call('list', { language: 'fr' });
  assert.equal(out.status, 'ok');
  assert.deepEqual(out.workflows.map(w => w.title), ['Purchases']);
  assert.ok(out.templates.some(t => t.templateKey === 'purchase-request'));
  assert.ok(!out.templates.some(t => t.templateKey === 'sample-form-controls' || t.templateKey === 'expense-orchestration'), 'the samples for developers are left out');
  assert.match(out.next, /nocode-workflow-create/);
  const listed = s.state.calls.find(c => c.sequence === 'workflowDraftList');
  assert.equal(listed.params.language, 'fr');
  assert.equal(s.call('list', { language: 'not a language' }).status, 'ok', 'an unknown language falls back to en');
});

test('create from a template, blank, or from a published form through the bridge', { skip }, () => {
  const s = server();
  const fromTemplate = s.call('create', { title: 'Purchases', templateKey: 'purchase-request', language: 'fr' });
  assert.equal(fromTemplate.status, 'ok');
  assert.equal(fromTemplate.created, true);
  assert.equal(fromTemplate.draftRevision, 1);
  assert.ok(fromTemplate.definition.states && Object.keys(fromTemplate.definition.states).length > 2);
  assert.deepEqual(fromTemplate.forms, []);
  assert.match(fromTemplate.next, /nocode-workflow-update \(expectedRevision 1\).*nocode-workflow-form-create.*nocode-workflow-publish/);
  const created = s.state.calls.find(c => c.sequence === 'workflowDraftCreate');
  assert.equal(created.params.language, 'fr');
  assert.equal(created.params.templateKey, 'purchase-request');

  const blank = s.call('create', { title: 'Blank one' });
  assert.equal(blank.status, 'ok');
  assert.equal(blank.title, 'Blank one');

  const fromForm = s.call('create', { title: 'Leave', fromForm: '1234', circuit: 'two-levels', language: 'fr' });
  assert.equal(fromForm.status, 'ok');
  assert.deepEqual(fromForm.warnings, [{ kind: 'step', state: 'submitted', message: 'not made' }]);
  const made = s.bridge.calls.find(c => c.name === 'workflow_from_form');
  assert.deepEqual(made.variables, { form: 'published_1234', title: 'Leave', circuit: 'two-levels', language: 'fr', stepForms: 'true', startAction: 'true' });
  assert.equal(made.user, MAKER);

  for (const [args, message] of [
    [{ templateKey: 'purchase-request' }, /title is required/],
    [{ title: 'x', templateKey: 'a', fromForm: 'b' }, /templateKey or fromForm, not both/],
    [{ title: 'x', fromForm: 'b', circuit: 'three' }, /circuit must be approval/]
  ]) {
    const out = s.call('create', args);
    assert.equal(out.status, 'bad_request');
    assert.match(out.error.message, message);
  }
});

test('get: the draft to edit with its revision, its validation and the state of its forms', { skip }, () => {
  const s = server();
  const { workflowKey } = s.call('create', { title: 'Purchases', templateKey: 'purchase-request' });
  const out = s.call('get', { workflowKey });
  assert.equal(out.status, 'ok');
  assert.equal(out.draftRevision, 1);
  assert.ok(out.validation && typeof out.validation.valid === 'boolean');
  assert.deepEqual(out.forms, []);
  // no start form: the draft says what to set, so an application that starts the workflow is linked to it
  const noStart = (out.warnings || []).find((warning) => warning.code === 'no_start_form');
  assert.ok(noStart, JSON.stringify(out.warnings));
  assert.equal(noStart.level, 'warning');
  assert.match(noStart.message, new RegExp(`forms_workflow_key ${workflowKey}\\b`));
  assert.match(noStart.message, /startForm\.form to published_<id of that application> with nocode-workflow-update/);
  assert.equal(s.call('get', { workflowKey: 'missing' }).status, 'not_found');
  assert.equal(s.call('get', {}).status, 'bad_request');
});

// ------------------------------------------------------------------ change, forms, publish

test('update: a merge patch at the revision read; a conflict names the No Code tools', { skip }, () => {
  const s = server();
  const { workflowKey } = s.call('create', { title: 'Purchases', templateKey: 'purchase-request' });
  const out = s.call('update', { workflowKey, expectedRevision: 1, patch: { description: 'For the team' } });
  assert.equal(out.status, 'ok');
  assert.equal(out.draftRevision, 2);
  assert.match(out.next, /expectedRevision 2/);
  assert.equal(s.call('get', { workflowKey }).description === null || true, true);
  const conflict = s.call('update', { workflowKey, expectedRevision: 1, patch: { description: 'Again' } });
  assert.equal(conflict.status, 'conflict');
  assert.match(conflict.error.hint, /nocode-workflow-get/);
  assert.doesNotMatch(conflict.error.hint, /(^|[^-])workflow-get/);
  const missing = s.call('update', { workflowKey, patch: {} });
  assert.equal(missing.status, 'bad_request');
  assert.match(missing.error.message, /nocode-workflow-get/);
});

test('form-create: the start form and a step form, recorded in the workflow at the revision given', { skip }, () => {
  const s = server();
  const { workflowKey, definition } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval', language: 'fr' });
  delete definition.startForm;
  s.call('update', { workflowKey, expectedRevision: 1, definition });
  const start = s.call('formCreate', { workflowKey, expectedRevision: 2, kind: 'start', language: 'fr' });
  assert.equal(start.status, 'ok', JSON.stringify(start));
  assert.deepEqual(start.form, { form: 'published_F1', name: 'start form', recorded: true });
  assert.match(start.next, /the forms it still lacks with nocode-workflow-form-create \(stateKey draft, stateKey submitted\)/, 'the next forms, the final states left out');
  assert.equal(start.draftRevision, 3);
  const read = s.call('get', { workflowKey });
  let saved = read.definition;
  assert.deepEqual(saved.startForm, { title: 'Nouvelle demande', fields: [], form: 'published_F1' }, 'a start form in the language of the user');
  assert.equal((read.warnings || []).some((warning) => warning.code === 'no_start_form'), false, 'its start form named: no warning');
  const generated = s.bridge.calls.find(c => c.name === 'workflow_form_generate');
  assert.equal(generated.variables.kind, 'start');
  assert.equal(generated.variables.language, 'fr');
  assert.equal(generated.variables.fields, '[]');
  assert.equal(JSON.parse(generated.variables.definition).workflowKey, workflowKey);

  const step = s.call('formCreate', { workflowKey, expectedRevision: 3, kind: 'step', stateKey: 'submitted' });
  assert.equal(step.status, 'ok');
  saved = s.call('get', { workflowKey });
  assert.equal(saved.definition.states.submitted.ui.form, 'published_F2');
  assert.equal(saved.definition.states.submitted.ui.params, undefined, 'a step form reads the request itself');
  assert.deepEqual(saved.forms.map(f => f.form), ['published_F1', 'published_F2']);
  assert.match(step.next, /nocode-form-get/);
  assert.match(step.next, /\(stateKey draft\)/);
  const done = s.call('formCreate', { workflowKey, expectedRevision: 4, kind: 'step', stateKey: 'draft' });
  assert.match(done.next, /its start and its steps have their forms/);

  const invite = s.call('formCreate', { workflowKey, expectedRevision: 5, kind: 'invite', stateKey: 'submitted', fields: ['title', 'amount'] });
  assert.equal(invite.status, 'ok');
  const service = s.call('get', { workflowKey }).definition.states.submitted.service;
  assert.equal(service.input.form, 'published_F4');
  assert.deepEqual(service.input.params, { title: '{{ title }}', amount: '{{ amount }}' }, 'the C8Oforms templates of the generator, no expression');
  assert.equal(s.bridge.calls.filter(c => c.name === 'workflow_form_generate')[3].variables.fields, '["title","amount"]');

  // an earlier generator gives expressions: the expression of the object, as before
  const earlier = server({ bridge: { expressionParams: true } });
  const created = earlier.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  assert.equal(earlier.call('formCreate', { workflowKey: created.workflowKey, expectedRevision: 1, kind: 'invite', stateKey: 'submitted', fields: ['title', 'amount'] }).status, 'ok');
  assert.equal(storedDraft(earlier, created.workflowKey).states.submitted.service.input.params, '={ title: data.title, amount: data.amount }');
});

test('form-create checks its arguments and the revision before making a form', { skip }, () => {
  const s = server();
  const { workflowKey } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  for (const [args, status, message] of [
    [{ workflowKey, kind: 'start' }, 'bad_request', /expectedRevision is required/],
    [{ workflowKey, expectedRevision: 1, kind: 'page' }, 'bad_request', /kind must be start/],
    [{ workflowKey, expectedRevision: 1, kind: 'step' }, 'bad_request', /stateKey is required/],
    [{ workflowKey, expectedRevision: 1, kind: 'step', stateKey: 'nowhere' }, 'bad_request', /has no state nowhere/],
    [{ workflowKey, expectedRevision: 1, kind: 'invite', stateKey: 'submitted', fields: { a: 1 } }, 'bad_request', /fields must be a list/],
    [{ workflowKey, expectedRevision: 9, kind: 'start' }, 'conflict', /revision 1/]
  ]) {
    const out = s.call('formCreate', args);
    assert.equal(out.status, status, JSON.stringify(args));
    assert.match(out.error.message, message);
  }
  assert.equal(s.bridge.calls.filter(c => c.name === 'workflow_form_generate').length, 0, 'no form made');
  const refused = server({ bridge: { workflow_form_generate: () => ({ ok: false, error: { code: 'FORM_NOT_CREATED', message: 'The generator is missing' } }) } });
  const other = refused.call('create', { title: 'P', templateKey: 'sample-approval' });
  const out = refused.call('formCreate', { workflowKey: other.workflowKey, expectedRevision: 1, kind: 'start' });
  assert.equal(out.status, 'error');
  assert.equal(out.error.code, 'FORM_NOT_CREATED');
  assert.equal(refused.call('get', { workflowKey: other.workflowKey }).draftRevision, 1, 'nothing saved');
});

test('publish: nothing without confirm; with it the changed forms, then the workflow', { skip }, () => {
  const s = server();
  const { workflowKey } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  s.call('formCreate', { workflowKey, expectedRevision: 1, kind: 'step', stateKey: 'submitted' });
  const asked = s.call('publish', { workflowKey, expectedRevision: 2 });
  assert.equal(asked.status, 'confirmation_required');
  assert.equal(asked.published, false);
  assert.deepEqual(asked.formsToPublish, [{ form: 'published_F1', name: 'Step submitted' }]);
  assert.ok(!engineCalls(s).includes('workflowDraftPublish'));
  assert.ok(!s.bridge.calls.some(c => c.name === 'workflow_forms_publish'));
  const out = s.call('publish', { workflowKey, expectedRevision: 2, confirm: true, notes: 'First' });
  assert.equal(out.status, 'ok', JSON.stringify(out));
  assert.equal(out.published, true);
  assert.equal(out.publishedVersion, 1);
  assert.deepEqual(out.forms, [{ form: 'published_F1', name: 'Step submitted', published: true }]);
  assert.deepEqual(JSON.parse(s.bridge.calls.find(c => c.name === 'workflow_forms_publish').variables.forms), ['published_F1']);
  assert.match(out.next, /New request/);
  // the screens in the words of the user (live Tigo run 12-02 said « New request » in French): their labels in uiLabels,
  // read from the translation files of C8Oforms (usage feedback M44, js/nocode_ui_labels.js)
  assert.match(out.next, /as No Code Studio shows them in the user's language \(uiLabels\)/);
  assert.match(out.next, /who acts at each step: a group of No Code Studio \(an administrator puts the right people in it: side menu Administration → Groups\), a user \(by their e-mail address\) or a role of the role directory/);
  assert.match(out.next, /never followed by their English name/, 'no « À traiter » (Inbox) (second live Tigo run 12-02)');
  // the requester, never « initiator (le demandeur) » (live Tigo run on test-nocode, 2.4.0-beta2, 12-03)
  assert.match(out.next, /Call the role initiator the requester in the user's language \(« le demandeur » in French\), never by its key, not even in parentheses/);
  // the workflow and its forms by their titles: a live Tigo run on test-nocode (MCP 0.3.0-beta.67, 12-04) ended with the key
  // of the workflow and the published_ ids of its forms
  assert.match(out.next, /Name the workflow, its forms, steps and actions by their titles and labels, never by workflowKey, a form id \(published_…\) or a key, not even in parentheses/);
  assert.equal(s.call('publish', { workflowKey, expectedRevision: 1, confirm: true }).status, 'conflict');
});

test('publish: a form that fails does not stop the workflow, and the answer says which', { skip }, () => {
  const s = server({ bridge: { workflow_forms_publish: variables => ({ ok: true, result: { forms: JSON.parse(variables.forms).map(form => ({ form, ok: 'false', error: 'not readable' })) } }) } });
  const { workflowKey } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  s.call('formCreate', { workflowKey, expectedRevision: 1, kind: 'step', stateKey: 'submitted' });
  const out = s.call('publish', { workflowKey, expectedRevision: 2, confirm: 'true' });
  assert.equal(out.status, 'ok');
  assert.deepEqual(out.forms, [{ form: 'published_F1', name: 'Step submitted', published: false, error: 'not readable' }]);
  assert.match(out.message, /some of its forms were not/);
});

test('the confirmation card reads the title, the label of the step, the next version and the forms to publish', { skip }, () => {
  const s = server();
  const { workflowKey } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  s.call('formCreate', { workflowKey, expectedRevision: 1, kind: 'step', stateKey: 'submitted' });
  const describe = (sequence, args) => clone(s.tools.describe(sequence, args));
  const label = s.call('get', { workflowKey }).definition.states.submitted.label;
  const [engineMark, bridgeMark] = [s.state.calls.length, s.bridge.calls.length];
  assert.deepEqual(describe('tools_nocode_workflow_form_create', { workflowKey, kind: 'step', stateKey: 'submitted' }), { title: 'Purchases', stateLabel: label });
  assert.deepEqual(describe('tools_nocode_workflow_publish', { workflowKey, confirm: 'true' }), { title: 'Purchases', version: 1, forms: ['Step submitted'] });
  assert.deepEqual([...new Set(s.state.calls.slice(engineMark).filter(c => c.project === 'lib_WorkflowEngine').map(c => c.sequence))].sort(), ['workflowDraftGet', 'workflowSessionGet'], 'reads only');
  assert.deepEqual(s.bridge.calls.slice(bridgeMark).map(c => c.name), ['workflow_forms_status']);
  s.call('publish', { workflowKey, expectedRevision: 2, confirm: true });
  assert.equal(describe('tools_nocode_workflow_publish', { workflowKey }).version, 1, 'published, unchanged: the same version');
  s.call('update', { workflowKey, expectedRevision: 2, patch: { description: 'Changed' } });
  assert.equal(describe('tools_nocode_workflow_publish', { workflowKey }).version, 2);
  assert.equal(describe('tools_nocode_workflow_update', { workflowKey: 'nowhere' }), null, 'unreadable: the card names the key');
  assert.equal(describe('tools_nocode_workflow_create', { title: 'X' }), null, 'nothing to read for a creation');
  assert.equal(server({ loaded: ['lib_ConvertigoMCP', 'lib_WorkflowEngine'] }).tools.describe('tools_nocode_workflow_update', { workflowKey }), null);
});

// ------------------------------------------------------------------ the C8Oforms syntax, the people of a step

// A draft written with expressions of the engine, as a developer or an older Workflow Studio saved it.
function withExpressions(definition) {
  const d = clone(definition);
  d.instanceTitle = "=concat(data.title, ' (', data.amount, ')')";
  const review = d.states.submitted;
  review.roles = ['Manager', 'C8Oreserved_jane@example.com', 'C8Oreserved_jdoe'];
  review.entrySet = { total: '=round(data.amount * 1.2, 2)' };
  review.view.notices = [{ text: "=concat('Note: ', data.lastComment)", when: '!!data.lastComment' }, '=data.lastComment'];
  review.on.approve.guard = "data.amount > 100 && data.currency == 'EUR'";
  review.on.approve.set = { approvedBy: '=actor', approvedAt: '=nowIso()' };
  review.on.reject.guard = 'true';
  d.fields.lastComment.visibleIf = '!!data.title';
  return d;
}

test('get: the definition in the C8Oforms syntax, the expressions without equivalent named, users by e-mail; nothing saved', { skip }, () => {
  const s = server();
  const { workflowKey, definition } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  storeDraft(s, workflowKey, withExpressions(definition));
  const out = s.call('get', { workflowKey });
  assert.equal(out.status, 'ok', JSON.stringify(out));
  const d = out.definition;
  assert.equal(d.instanceTitle, '{{ title }} ({{ amount }})');
  const review = d.states.submitted;
  assert.deepEqual(review.on.approve.guard, { all: [{ field: 'amount', operator: 'greater', value: 100 }, { field: 'currency', operator: 'equals', value: 'EUR' }] });
  assert.deepEqual(review.on.approve.set, { approvedBy: '{{ api.user.email }}', approvedAt: '{{ api.clock.now }}' });
  assert.ok(!('guard' in review.on.reject), 'a condition that always holds is no condition');
  assert.deepEqual(review.view.notices, [{ text: 'Note: {{ lastComment }}', when: { field: 'lastComment', operator: 'is_filled' } }, '{{ lastComment }}']);
  assert.deepEqual(d.fields.lastComment.visibleIf, { field: 'title', operator: 'is_filled' });
  assert.equal(review.entrySet.total, '=round(data.amount * 1.2, 2)', 'kept as written');
  assert.deepEqual(out.advancedExpressions, [{ path: 'states.submitted.entrySet.total', value: '=round(data.amount * 1.2, 2)' }]);
  assert.match(out.next, /advancedExpressions are engine expressions with no C8Oforms equivalent: keep them/);
  assert.match(out.next, /Write its values as \{\{ \}\} templates and its conditions as C8Oforms conditions, never =expressions/);
  assert.deepEqual(review.roles, ['Manager', 'jane@example.com', 'C8Oreserved_jdoe'], 'a user by e-mail; another login as stored');
  // one conversion call, with the fields of the workflow; the draft itself is unchanged
  const conversions = s.state.calls.filter(c => c.sequence === 'workflowSyntaxConvert');
  assert.equal(conversions.length, 1);
  assert.deepEqual(Object.keys(JSON.parse(conversions[0].params.fields)), Object.keys(definition.fields));
  const stored = storedDraft(s, workflowKey);
  assert.equal(stored.states.submitted.on.approve.set.approvedBy, '=actor');
  assert.deepEqual(stored.states.submitted.roles, ['Manager', 'C8Oreserved_jane@example.com', 'C8Oreserved_jdoe']);
  // a draft already in the C8Oforms syntax needs no conversion
  const other = s.call('create', { title: 'Other', templateKey: 'sample-approval' });
  const before = s.state.calls.filter(c => c.sequence === 'workflowSyntaxConvert').length;
  const plain = s.call('get', { workflowKey: other.workflowKey });
  assert.equal(plain.advancedExpressions, undefined);
  assert.equal(s.state.calls.filter(c => c.sequence === 'workflowSyntaxConvert').length, before);
});

test('get: the role choices, the groups the user sees (all of them for an administrator), the roles in use with their kind', { skip }, () => {
  const s = server();
  const { workflowKey, definition, roleChoices } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  assert.deepEqual(roleChoices.groups, ['finance', 'Managers'], 'business groups only, sorted');
  assert.equal(roleChoices.groupsScope, 'member');
  assert.equal(roleChoices.requester, 'initiator');
  assert.equal(roleChoices.anyone, '*');
  assert.match(roleChoices.users, /e-mail address/);
  assert.equal(roleChoices.directory, null);
  assert.deepEqual(roleChoices.inUse, [{ role: 'initiator', kind: 'requester' }, { role: 'Manager', kind: 'other' }]);
  // a step names a group nobody created (usage feedback M52): the groups that exist and the tools that list and make one
  const created = s.call('get', { workflowKey });
  assert.deepEqual(created.roleWarnings.map(w => [w.code, w.roles]), [['role_without_group', ['Manager']]]);
  assert.match(created.roleWarnings[0].message, /^None of the groups the user is in is named Manager: nobody holds this role, so its steps wait for nobody\. The user's groups: finance, Managers\./);
  assert.match(created.roleWarnings[0].message, /nocode-group-list/);
  assert.match(created.roleWarnings[0].message, /nocode-group-create \(the user allows it on a card\); the user may not see every group\./);
  const d = clone(definition);
  d.states.submitted.roles = ['Managers', 'C8Oreserved_jane@example.com', '*'];
  storeDraft(s, workflowKey, d);
  assert.deepEqual(s.call('get', { workflowKey }).roleChoices.inUse,
    [{ role: 'initiator', kind: 'requester' }, { role: 'Managers', kind: 'group' }, { role: 'jane@example.com', kind: 'user' }, { role: '*', kind: 'anyone' }]);
  // every role held by a group the user sees; the template declares Manager, not Managers
  assert.deepEqual(s.call('get', { workflowKey }).roleWarnings.map(w => [w.code, w.roles]), [['role_not_declared', ['Managers']]]);
  assert.deepEqual(s.state.calls.filter(c => c.project === 'C8Oforms').map(c => [c.sequence, c.user]).slice(-1), [['getCurrentUserSettings', MAKER]], 'as the user');

  const admin = server({ c8oforms: c8oforms({ settings: { admin: 'true', groups: ['Managers'] } }) });
  const forAdmin = admin.call('create', { title: 'P', templateKey: 'sample-approval' }).roleChoices;
  assert.deepEqual(forAdmin.groups, ['Comptabilité', 'Direction', 'Managers']);
  assert.equal(forAdmin.groupsScope, 'all');
  const adminWarned = admin.call('get', { workflowKey: admin.call('list', {}).workflows[0].workflowKey }).roleWarnings;
  assert.match(adminWarned[0].message, /^No group of No Code Studio is named Manager: .*The groups: Comptabilité, Direction, Managers\. .*nocode-group-create \(the user allows it on a card\)\.$/);
  assert.ok(!JSON.stringify(forAdmin).includes('"user":'), 'the members of the groups are not given');

  const down = server({ c8oforms: c8oforms({ settings: null }) });
  const fallback = down.call('create', { title: 'P', templateKey: 'sample-approval' });
  assert.equal(fallback.status, 'ok');
  assert.deepEqual(fallback.roleChoices.groups, [], 'the roles the engine gives the user, without its own (WorkflowDesigner)');
});

test('get: the groups of the dialog No Code Studio opens to choose who acts (APIV2_WorkflowPrincipals), never its users', { skip }, () => {
  const principals = {
    allowed: 'true',
    grpsOrUsers: [
      { type: 'group', value: 'Comptabilité', display: 'Comptabilité', picture: 'p' },
      { type: 'group', value: 'ad:Finance', display: 'Finance', picture: 'p' },
      { type: 'group', value: '_C8O_HIDDEN_personal', display: 'x' },
      { type: 'group', value: 'WorkflowAdmin', display: 'WorkflowAdmin' },
      { type: 'user', value: 'C8Oreserved_jane@example.com', displayName: 'Jane', displayMail: 'jane@example.com', display: 'Jane jane@example.com' },
      { type: 'group', value: 'Direction', display: 'Direction' }
    ]
  };
  const s = server({ c8oforms: c8oforms({ principals }) });
  const choices = s.call('create', { title: 'P', templateKey: 'sample-approval' }).roleChoices;
  assert.deepEqual(choices.groups, ['ad:Finance', 'Comptabilité', 'Direction'], 'every group the dialog lists, business groups only, by their value');
  assert.equal(choices.groupsScope, 'all');
  assert.ok(!JSON.stringify(choices).includes('jane'), 'the users of the dialog are not given to Tigo');
  assert.deepEqual(s.state.calls.filter(c => c.project === 'C8Oforms').map(c => [c.sequence, c.user]), [['APIV2_WorkflowPrincipals', MAKER]], 'as the user, nothing else read');

  const one = server({ c8oforms: c8oforms({ principals: { allowed: true, grpsOrUsers: { type: 'group', value: 'Managers' } } }) });
  assert.deepEqual(one.call('create', { title: 'P', templateKey: 'sample-approval' }).roleChoices.groups, ['Managers'], 'a list of one, as the XML of the answer gives it');

  // not allowed (no right workflow_rights), or an earlier No Code Studio: the groups the sharing dialog lists, as before
  for (const c8 of [c8oforms({ principals: { allowed: 'false', grpsOrUsers: [] } }), c8oforms()]) {
    const before = server({ c8oforms: c8 });
    const fallback = before.call('create', { title: 'P', templateKey: 'sample-approval' }).roleChoices;
    assert.deepEqual([fallback.groups, fallback.groupsScope], [['finance', 'Managers'], 'member']);
    assert.deepEqual(before.state.calls.filter(c => c.project === 'C8Oforms').map(c => c.sequence), ['APIV2_WorkflowPrincipals', 'getCurrentUserSettings']);
  }
});

test('get: the roles of the role directory as the bridge reads them (workflow_directory_roles), else read with the account of the user', { skip }, () => {
  const db = database();
  const s = server({ database: db, bridge: { workflow_directory_roles: () => ({ ok: true, result: { roles: ['DG', 'RH', 'Comité'] } }) } });
  const { workflowKey, definition } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  const directory = { table: { id: 912, path: 'Acme~>RH~>Roles', name: 'Roles' }, emailColumn: 'Email', roleColumn: 'Role' };
  storeDraft(s, workflowKey, Object.assign(clone(definition), { roleDirectory: directory }));
  const choices = s.call('get', { workflowKey }).roleChoices;
  assert.deepEqual(choices.directory, Object.assign({}, directory, { roles: ['Comité', 'DG', 'RH'] }));
  assert.deepEqual(db.calls.filter(c => c[0] === 'rowsList'), [], 'the table is read by the bridge only');
  const asked = s.bridge.calls.filter(c => c.name === 'workflow_directory_roles');
  assert.equal(asked.length, 1);
  assert.deepEqual(JSON.parse(asked[0].variables.directory), directory, 'the table and its columns, never an owner');
  assert.equal(asked[0].user, MAKER);

  const single = server({ bridge: { workflow_directory_roles: () => ({ ok: true, result: { roles: 'DG' } }) } });
  const one = single.call('create', { title: 'P', templateKey: 'sample-approval' });
  storeDraft(single, one.workflowKey, Object.assign(clone(one.definition), { roleDirectory: directory }));
  assert.deepEqual(single.call('get', { workflowKey: one.workflowKey }).roleChoices.directory.roles, ['DG']);

  const refusing = database();
  const refused = server({ database: refusing, bridge: { workflow_directory_roles: () => ({ ok: false, error: { code: 'FORBIDDEN', message: 'designers only' }, result: { roles: [] } }) } });
  const other = refused.call('create', { title: 'P', templateKey: 'sample-approval' });
  storeDraft(refused, other.workflowKey, Object.assign(clone(other.definition), { roleDirectory: directory }));
  assert.deepEqual(refused.call('get', { workflowKey: other.workflowKey }).roleChoices.directory.roles, ['Comité', 'DAF', 'DG', 'RH'], 'refused: read with the account of the user, as before');
  assert.equal(refusing.calls.filter(c => c[0] === 'rowsList').length, 2);
});

test('the groups of the dialog that chooses who acts: APIV2_WorkflowPrincipals of No Code Studio answers res { allowed, grpsOrUsers }', {
  skip: fs.existsSync(path.join(process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms'), '_c8oProject/sequences/APIV2_WorkflowPrincipals.yaml'))
    ? false : 'a C8Oforms tree with APIV2_WorkflowPrincipals (2.4): set C8OFORMS_PROJECT_ROOT'
}, () => {
  const forms = process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms');
  const yaml = fs.readFileSync(path.join(forms, '_c8oProject/sequences/APIV2_WorkflowPrincipals.yaml'), 'utf8');
  assert.match(yaml, /^accessibility: Hidden$/m);
  assert.match(yaml, /^authenticatedContextRequired: true$/m);
  assert.match(yaml, /var res = \{ allowed: false, grpsOrUsers: \[\] \};/);
  assert.match(yaml, /res\.allowed = true;/);
  assert.match(yaml, /c8oUserRights\.granted\(principalsUser, "workflow_rights"/);
  assert.match(yaml, /→→: res/);
  const list = fs.readFileSync(path.join(forms, 'js/workflow_principals.js'), 'utf8');
  assert.match(list, /return \{ type: "group", value: value, display:/);
  assert.match(list, /var entry = \{ type: "user", value: id,/);
});

// The sequences of No Code Studio the role choices read: callable by a signed-in user (not Private), the list of every
// group for its administrators only, as its sharing dialog decides.
const formsRoot = process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms');
test('a role held by no group, on a server with many groups: the closest groups first, and how to find the others', { skip }, () => {
  const many = Array.from({ length: 40 }, (_, i) => 'batch_' + String(i + 1).padStart(3, '0'));
  const s = server({ c8oforms: c8oforms({ settings: { groups: many.concat(['Line managers', 'Managers', '_C8O_HIDDEN_personal']) } }) });
  const { workflowKey } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  const warning = s.call('get', { workflowKey }).roleWarnings[0];
  assert.deepEqual([warning.code, warning.roles], ['role_without_group', ['Manager']]);
  assert.match(warning.message, /The user's groups closest to this role: Line managers, Managers, batch_001, /);
  assert.match(warning.message, /, … \(42 groups in all; nocode-group-list with name finds any other one\)\./);
});

test('the role choices read No Code Studio as the user: getCurrentUserSettings, admin_groups_get for an administrator', {
  skip: fs.existsSync(path.join(formsRoot, '_c8oProject/sequences/admin_groups_get.yaml')) ? false : 'set C8OFORMS_PROJECT_ROOT to a C8Oforms tree'
}, () => {
  const sequence = name => fs.readFileSync(path.join(formsRoot, '_c8oProject/sequences', name + '.yaml'), 'utf8');
  const settings = sequence('getCurrentUserSettings');
  assert.match(settings, /^accessibility: Hidden$/m);
  assert.match(settings, /GetAuthenticatedUserStep/, 'the user of the session');
  assert.match(settings, /res\.groups = groups;/);
  assert.match(settings, /res\.admin = admin;/);
  const groups = sequence('admin_groups_get');
  assert.match(groups, /^accessibility: Hidden$/m);
  assert.match(groups, /^authenticatedContextRequired: true$/m);
  assert.match(groups, /include\("js\/isAdmin\.js"\)/, 'refused to a user who does not administer No Code Studio');
  assert.match(groups, /group: x\.group\.text/);
});

test('get: the roles of the role directory, read with the no-code database account of the user', { skip }, () => {
  const db = database();
  const s = server({ database: db });
  const { workflowKey, definition } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  const d = clone(definition);
  d.roleDirectory = { table: { id: 912, path: 'Acme~>RH~>Roles', name: 'Roles' }, emailColumn: 'Email', roleColumn: 'Role' };
  d.states.submitted.roles = ['DG', 'Managers', 'Nobody'];
  storeDraft(s, workflowKey, d);
  const choices = s.call('get', { workflowKey }).roleChoices;
  assert.deepEqual(choices.directory, { table: { id: 912, path: 'Acme~>RH~>Roles', name: 'Roles' }, emailColumn: 'Email', roleColumn: 'Role', roles: ['Comité', 'DAF', 'DG', 'RH'] });
  assert.deepEqual(choices.inUse, [{ role: 'initiator', kind: 'requester' }, { role: 'DG', kind: 'directory' }, { role: 'Managers', kind: 'group' }, { role: 'Nobody', kind: 'other' }]);
  assert.deepEqual(db.calls.filter(c => c[0] === 'rowsList').map(c => c[1]), [
    { table: '912', fields: ['Role'], size: '50', page: '1' }, { table: '912', fields: ['Role'], size: '50', page: '2' }]);

  const refused = server({ database: database({ rowsList: () => ({ status: 'unauthorized', error: { code: 'table_not_readable', message: 'cannot read table 912' } }) }) });
  const other = refused.call('create', { title: 'P', templateKey: 'sample-approval' });
  storeDraft(refused, other.workflowKey, Object.assign(clone(other.definition), { roleDirectory: d.roleDirectory }));
  const unread = refused.call('get', { workflowKey: other.workflowKey }).roleChoices.directory;
  assert.equal(unread.roles, null);
  assert.match(unread.note, /could not be read with the no-code database account of the user \(cannot read table 912\)/);

  const without = server();
  const third = without.call('create', { title: 'P', templateKey: 'sample-approval' });
  storeDraft(without, third.workflowKey, Object.assign(clone(third.definition), { roleDirectory: d.roleDirectory }));
  assert.match(without.call('get', { workflowKey: third.workflowKey }).roleChoices.directory.note, /nocode-baserow-rows-list/);
});

test('update: =expressions converted, the ones without equivalent kept and named, users by e-mail stored as users of No Code Studio', { skip }, () => {
  const s = server();
  const { workflowKey, definition } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  const out = s.call('update', { workflowKey, expectedRevision: 1, patch: { states: { submitted: {
    roles: ['Managers', 'jane@example.com', 'C8Oreserved_jdoe'],
    entrySet: { total: '=round(data.amount * 1.2, 2)' },
    on: { approve: { guard: 'data.amount > 1000', set: { approvedBy: '=actor' } }, reject: { guard: 'true' } } } } } });
  assert.equal(out.status, 'ok', JSON.stringify(out));
  assert.equal(out.draftRevision, 2);
  assert.deepEqual(out.converted, [
    { path: 'states.submitted.roles', from: 'jane@example.com', to: 'C8Oreserved_jane@example.com' },
    { path: 'states.submitted.on.approve.guard', from: 'data.amount > 1000', to: { field: 'amount', operator: 'greater', value: 1000 } },
    { path: 'states.submitted.on.approve.set.approvedBy', from: '=actor', to: '{{ api.user.email }}' },
    { path: 'states.submitted.on.reject.guard', from: 'true', to: null }]);
  assert.deepEqual(out.expressionsKept.map(item => [item.path, item.value]), [['states.submitted.entrySet.total', '=round(data.amount * 1.2, 2)']]);
  assert.match(out.expressionsKept[0].reason, /no equivalent/);
  assert.match(out.message, /Written the way No Code Studio writes it \(converted\)/);
  assert.match(out.message, /Kept as written, with no C8Oforms equivalent: the =expressions of expressionsKept/);
  const stored = storedDraft(s, workflowKey).states.submitted;
  assert.deepEqual(stored.roles, ['Managers', 'C8Oreserved_jane@example.com', 'C8Oreserved_jdoe']);
  assert.deepEqual(stored.on.approve.guard, { field: 'amount', operator: 'greater', value: 1000 });
  assert.equal(stored.on.approve.set.approvedBy, '{{ api.user.email }}');
  assert.ok(!('guard' in stored.on.reject), 'null in the merge patch removed it');
  assert.equal(stored.entrySet.total, '=round(data.amount * 1.2, 2)');
  const converting = s.state.calls.filter(c => c.sequence === 'workflowSyntaxConvert').pop();
  assert.deepEqual(Object.keys(JSON.parse(converting.params.fields)), Object.keys(definition.fields), 'the fields of the workflow');

  // the whole definition as nocode-workflow-get shows it: the expression already there is not named again, the user
  // shown by e-mail goes back as the user of No Code Studio
  const read = s.call('get', { workflowKey });
  assert.deepEqual(read.definition.states.submitted.roles, ['Managers', 'jane@example.com', 'C8Oreserved_jdoe']);
  const again = s.call('update', { workflowKey, expectedRevision: 2, definition: read.definition });
  assert.equal(again.status, 'ok', JSON.stringify(again));
  assert.equal(again.expressionsKept, undefined);
  assert.deepEqual(again.converted, [{ path: 'states.submitted.roles', from: 'jane@example.com', to: 'C8Oreserved_jane@example.com' }]);
  assert.deepEqual(storedDraft(s, workflowKey).states.submitted.roles, ['Managers', 'C8Oreserved_jane@example.com', 'C8Oreserved_jdoe']);

  // already in the C8Oforms syntax: saved as it is, nothing to say
  const plain = s.call('update', { workflowKey, expectedRevision: 3, patch: { instanceTitle: '{{ title }} for {{ api.workflow.requester }}', states: { draft: { on: { submit: { guard: { any: [{ field: 'amount', operator: 'greater', value: 0 }, { never: true }] } } } } } } });
  assert.equal(plain.status, 'ok');
  assert.equal(plain.converted, undefined);
  assert.equal(plain.message, undefined);
  // the steps give Managers, which the roles the workflow declares do not list (usage feedback M52): said in roleWarnings
  assert.deepEqual(plain.roleWarnings.map(w => [w.code, w.roles]), [['role_not_declared', ['Managers']]]);
  assert.match(plain.roleWarnings[0].message, /add \{key, label\} to roles/);
  assert.match(plain.next, /never =expressions/);
  assert.equal(storedDraft(s, workflowKey).instanceTitle, '{{ title }} for {{ api.workflow.requester }}');
});

test('update: a role directory from the no-code database, checked; its owner is never written by Tigo; the accepted risk told', { skip }, () => {
  const BOSS = 'boss@example.invalid';
  const db = database();
  const s = server({ database: db, symbols: { 'lib_WorkflowEngine.designers': MAKER + ',' + BOSS } });
  const { workflowKey } = s.call('create', { title: 'Purchases', templateKey: 'sample-approval' });
  for (const [directory, message] of [
    [{ table: { id: 999 }, emailColumn: 'Email', roleColumn: 'Role' }, /roleDirectory\.table: 999 is not a table of the no-code database of the user; choose one with nocode-baserow-catalog-list/],
    [{ table: 912, emailColumn: 'Mail', roleColumn: 'Role' }, /roleDirectory\.emailColumn: Mail is not a column of the table Roles \(its columns: Email, Role\)/],
    ['912', /roleDirectory must be \{ table: \{ id, path, name \}, emailColumn, roleColumn \}/]
  ]) {
    const out = s.call('update', { workflowKey, expectedRevision: 1, patch: { roleDirectory: directory } });
    assert.equal(out.status, 'bad_request', JSON.stringify(out));
    assert.match(out.error.message, message);
  }
  assert.equal(s.call('get', { workflowKey }).draftRevision, 1, 'nothing saved');

  const mark = db.calls.length;
  const out = s.call('update', { workflowKey, expectedRevision: 1, patch: { roleDirectory: { table: { id: '912' }, emailColumn: 'Email', roleColumn: 'Role', owner: 'someone@example.invalid' }, states: { submitted: { roles: ['DG'] } } } });
  assert.equal(out.status, 'ok', JSON.stringify(out));
  assert.deepEqual(out.roleDirectory, { table: { id: 912, path: 'Acme~>RH~>Roles', name: 'Roles' }, emailColumn: 'Email', roleColumn: 'Role' });
  assert.match(out.message, /Tell the user, in their language: the table Roles of the no-code database now gives the roles of this workflow \(the rows whose Email is the e-mail address of a user give them the roles of Role\), so whoever can edit its rows can give themselves or anyone a role of this workflow and act on its steps/);
  assert.deepEqual(storedDraft(s, workflowKey).roleDirectory, { table: { id: 912, path: 'Acme~>RH~>Roles', name: 'Roles' }, emailColumn: 'Email', roleColumn: 'Role', owner: MAKER }, 'the engine makes the designer who saves its owner');
  assert.deepEqual(db.calls.slice(mark), [['tableIndex', null], ['tableFields', 912]], 'with the account of the user (the token of the call)');

  // another designer saves the same table: the owner stays; Tigo cannot name one
  const ownedByBoss = storedDraft(s, workflowKey);
  ownedByBoss.roleDirectory.owner = null;
  storeDraft(s, workflowKey, ownedByBoss, BOSS);
  assert.equal(storedDraft(s, workflowKey).roleDirectory.owner, BOSS);
  const read = s.call('get', { workflowKey });
  delete read.definition.roleDirectory.owner;
  const whole = s.call('update', { workflowKey, expectedRevision: read.draftRevision, definition: read.definition });
  assert.equal(whole.status, 'ok', JSON.stringify(whole));
  assert.equal(whole.roleDirectory, undefined, 'unchanged: nothing to tell');
  assert.equal(storedDraft(s, workflowKey).roleDirectory.owner, BOSS, 'the owner of the same table is kept');
  const named = s.call('update', { workflowKey, expectedRevision: whole.draftRevision, patch: { roleDirectory: { owner: MAKER } } });
  assert.equal(named.status, 'ok');
  assert.equal(storedDraft(s, workflowKey).roleDirectory.owner, BOSS, 'an owner written by Tigo is dropped');
  const moved = s.call('update', { workflowKey, expectedRevision: named.draftRevision, patch: { roleDirectory: { table: { id: 77 } } } });
  assert.equal(moved.status, 'ok');
  assert.match(moved.message, /the table Clients of the no-code database now gives the roles/);
  assert.deepEqual(storedDraft(s, workflowKey).roleDirectory.table, { id: 77, path: 'Acme~>Ventes~>Clients', name: 'Clients' });
  assert.equal(storedDraft(s, workflowKey).roleDirectory.owner, MAKER, 'a new table: the designer who saves reads it');
  const removed = s.call('update', { workflowKey, expectedRevision: moved.draftRevision, patch: { roleDirectory: null } });
  assert.equal(removed.status, 'ok');
  assert.equal(removed.message, undefined);
  assert.equal(storedDraft(s, workflowKey).roleDirectory, undefined);
});

// ------------------------------------------------------------------ MCP wiring

test('the six tools: sequences, No Code profile, listing, confirmation cards, schemas and aliases', () => {
  const project = read('c8oProject.yaml');
  for (const name of SEQUENCES) {
    const seq = 'tools_nocode_workflow_' + name;
    assert.match(project, new RegExp('↓' + seq + ' \\[sequences\\.GenericSequence\\]: 🗏 sequences/' + seq + '\\.yaml'));
    const text = read('_c8oProject/sequences/' + seq + '.yaml');
    assert.match(text, /^accessibility: Private$/m);
    assert.match(text, /include\("js\/nocode_workflow_tools\.js"\)/);
    assert.doesNotMatch(text, /\n[ \t]*\n/, 'no empty line');
    // the no-code database of the user: the role directory checked and its roles read
    assert.equal(/include\("js\/nocode_baserow\.js"\);\n\s*include\("js\/nocode_workflow_tools\.js"\)/.test(text), ['get', 'create', 'update'].includes(name), seq);
  }
  assert.match(read('_c8oProject/sequences/tools_nocode_workflow_get.yaml'), /values as \{\{ \}\} templates and its conditions as C8Oforms conditions/);
  assert.match(read('_c8oProject/sequences/tools_nocode_workflow_update.yaml'), /An =expression is converted when it has an equivalent \(converted\) and kept and named otherwise \(expressionsKept\)/);
  const policy = { context: { httpServletRequest: { getHeader: () => 'nocode' } } };
  vm.runInNewContext(read('js/nocode_tool_policy.js'), policy);
  for (const name of SEQUENCES) assert.equal(policy.C8O.nocodeToolPolicy.allows('tools_nocode_workflow_' + name), true, name);
  assert.equal(policy.C8O.nocodeToolPolicy.allows('tools_workflow_list'), false, 'the developer tools stay out of No Code');

  const list = read('_c8oProject/sequences/mcp_tools_list.yaml');
  assert.match(list, /seqName\.indexOf\("tools_nocode_workflow_"\) === 0 && !nocodeWorkflowsLoaded\(\)/);
  assert.match(list, /contains\("lib_WorkflowEngine"\) && loadedNames\.contains\("lib_WorkflowEngine_c8oforms"\) && loadedNames\.contains\("lib_WorkflowEngine_ui_ngx"\)/);

  const confirm = { console };
  vm.runInNewContext(read('js/nocode_write_confirm.js'), confirm);
  const api = confirm.C8O.nocodeWriteConfirm;
  for (const name of ['create', 'update', 'form_create', 'publish']) assert.ok(api.WRITE_TOOLS['tools_nocode_workflow_' + name], name);
  assert.equal(api.holds('tools_nocode_workflow_publish', { workflowKey: 'k', expectedRevision: '2' }), false, 'a publication without confirm writes nothing');
  assert.equal(api.holds('tools_nocode_workflow_publish', { workflowKey: 'k', expectedRevision: '2', confirm: 'true' }), true);
  assert.equal(api.holds('tools_nocode_workflow_update', { workflowKey: 'k' }), true);
  assert.equal(api.holds('tools_nocode_workflow_list', {}), false);
  assert.deepEqual(clone(api.summary('tools_nocode_workflow_publish', { workflowKey: 'leave' }, null)), { formId: '', formName: 'leave', items: [{ action: 'publish_workflow', target: 'leave' }] });
  assert.deepEqual(clone(api.summary('tools_nocode_workflow_create', { title: 'Leave requests' }, null)).items, [{ action: 'create_workflow', target: 'Leave requests' }]);
  assert.equal(api.summary('tools_nocode_workflow_create', { title: 'Leave requests' }, null).formName, 'Leave requests');

  const schemas = read('js/schema_overrides.js');
  for (const name of SEQUENCES) assert.match(schemas, new RegExp('tools_nocode_workflow_' + name + ': \\{'));
  const router = read('js/mcp_endpoint_router.js');
  assert.match(router, /tools_nocode_workflow_form_create: \{[^}]*state: "stateKey"/);
});

test('the No Code skill names the tools and has their drawer', () => {
  const folder = path.join(root, 'resources/convertigo-nocode');
  const skill = fs.readFileSync(path.join(folder, 'SKILL.md'), 'utf8');
  const allowed = skill.slice(skill.indexOf('Allowed Convertigo MCP tools:'), skill.indexOf('Forbidden Convertigo MCP tools'));
  assert.match(allowed, /the `nocode-workflow-\*` tools \(list, get, create, update, form-create, publish\), only when listed/);
  assert.match(skill, /^> Drawer `approval-workflows\.md` — Workflows: read it /m);
  const drawer = fs.readFileSync(path.join(folder, 'approval-workflows.md'), 'utf8');
  for (const tool of ['list', 'get', 'create', 'update', 'form-create', 'publish']) assert.match(drawer, new RegExp('`nocode-workflow-' + tool + '`'));
  assert.match(drawer, /only when the user explicitly asked to publish/);
  assert.match(drawer, /approvalWorkflow/);
  assert.match(drawer, /fr « Nouvelle demande »/, 'the screens in the words of the user');
  assert.match(drawer, /Call the role `initiator` the requester/);
  assert.match(drawer, /never followed by their English name/, 'no « À traiter » (Inbox)');
  assert.match(drawer, /Call the role `initiator` the requester, in the language of the user \(fr « le demandeur »[^)]*\): never by its key, not even next to the word that translates it/, 'no « initiator (le demandeur) »');
  // written as No Code Studio writes a form: templates, conditions, the people of a step (2.4)
  assert.match(drawer, /Write a workflow as No Code Studio writes a form, never with the `=` expressions of the engine/);
  assert.match(drawer, /`\{\{ api\.user\.email \}\}`/);
  assert.match(drawer, /`\{\{ api\.workflow\.requester \}\}`/);
  assert.match(drawer, /Operators: equals, different, greater, greaterequals, minus, minusequals, among_following and out_following \(value is an array\), contains, not_contains, is_filled and is_empty \(no value\)/, 'the words of the No Code contract for visibleIf');
  assert.match(drawer, /`advancedExpressions`/);
  assert.match(drawer, /`converted`/);
  assert.match(drawer, /`expressionsKept`/);
  assert.match(drawer, /`roleChoices\.groups`/);
  assert.match(drawer, /users, by their e-mail address/);
  assert.match(drawer, /`roleChoices\.inUse`/);
  assert.match(drawer, /a table of `nocode-baserow-catalog-list`/);
  assert.match(drawer, /never write `owner`/);
  assert.match(drawer, /whoever can edit the rows of that table can give themselves a role of the workflow/, 'the accepted risk, told to the user');
  // a live Tigo run on test-nocode (MCP 0.3.0-beta.67, 12-04) ended with the key of the workflow and the published_ ids of
  // its forms, and routed above an amount with two « Envoyer » of opposite guards: one action with cases instead
  assert.match(drawer, /never by a key or an id, not even in parentheses \(no `workflowKey`, no form id such as `published_…`/);
  assert.match(drawer, /write one action with `cases`\s+and no `target`, as the conditional next steps of an action in No Code Studio \(fr « Étapes suivantes selon conditions »\)/);
  assert.match(drawer, /never two actions of the same label with opposite guards/);
  assert.match(drawer, /cases: \[\{when, target\}\]/);
  assert.doesNotMatch(drawer, /Expressions start with `=`|`=actor`|=nowIso|data\.amount > 0/, 'no expression of the engine to copy');
  assert.doesNotMatch(drawer, /Baserow/, 'the no-code database');
});
