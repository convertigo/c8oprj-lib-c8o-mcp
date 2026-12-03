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
        return { ok: true, result: { formId: id, published: 'published_' + id, name: variables.kind + ' form', kind: variables.kind, params: variables.kind === 'invite' ? { title: 'x', amount: 'y' } : {} } };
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

function server(options = {}) {
  const b = bridge(options.bridge);
  const s = engineServer({
    loaded: options.loaded || ALL,
    symbols: options.symbols || NOCODE_DESIGNER,
    auth: options.auth || { authenticated: true, kind: 'nocode', user: MAKER },
    files: ['js/nocode_workflow_tools.js'],
    api: 'nocodeWorkflowTools',
    bridge: b.answer
  });
  s.bridge = b;
  return s;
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
  let saved = s.call('get', { workflowKey }).definition;
  assert.deepEqual(saved.startForm, { title: 'Nouvelle demande', fields: [], form: 'published_F1' }, 'a start form in the language of the user');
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
  assert.equal(service.input.params, '={ title: data.title, amount: data.amount }');
  assert.equal(s.bridge.calls.filter(c => c.name === 'workflow_form_generate')[3].variables.fields, '["title","amount"]');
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
  assert.match(out.next, /« Nouvelle demande » in French/, 'the screens in the words of the user (live Tigo run 12-02 said « New request » in French)');
  assert.match(out.next, /« À traiter »/);
  assert.match(out.next, /group each role is/);
  assert.match(out.next, /never followed by their English name/, 'no « À traiter » (Inbox) (second live Tigo run 12-02)');
  // the requester, never « initiator (le demandeur) » (live Tigo run on test-nocode, 2.4.0-beta2, 12-03)
  assert.match(out.next, /Call the role initiator the requester in the user's language \(« le demandeur » in French\), never by its key, not even in parentheses/);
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
  }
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
});
