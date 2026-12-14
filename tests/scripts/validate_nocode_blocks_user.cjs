// Run: C8OFORMS_PROJECT_ROOT=<C8Oforms NGX export with AllTypes.json> node --test tests/scripts/validate_nocode_blocks_user.cjs
// The blocks published on the server (C8Oforms #user-blocks, contract v114 and later): C8Oforms NoCode_Form gives the
// contract the blocks open to every author, and those reserved to a group only when input.options.user names an account
// of that group (js/user_blocks_run.js contractCatalog). The MCP did not name the user, so a block published for a group
// was neither listed to its members by nocode-form-contract-get nor insertable by a server_block. These checks run the
// contract of the C8Oforms export (js/nocode_form_contract.js, js/user_blocks.js instantiate) behind a NoCode_Form that
// picks the blocks as C8Oforms does; the blocks, the groups and the accounts are made up here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { hasContract } = require('../helpers/c8oforms_contract.cjs');
const root = path.resolve(__dirname, '../..');
const formsRoot = process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms');
const source = fs.readFileSync(path.join(root, 'js/nocode_forms.js'), 'utf8');
const clone = x => JSON.parse(JSON.stringify(x));
const ALL_TYPES = 'DisplayObjects/mobile/assets/components/AllTypes.json';
const BLOCK_FILES = ['js/nocode_form_components.js', 'js/hand_styles.js', 'js/nocode_form_contract.js', 'js/form_scripts.js', 'js/user_blocks.js'];
const usable = hasContract(formsRoot) && BLOCK_FILES.every(file => fs.existsSync(path.join(formsRoot, file))) &&
  /server_block/.test(fs.readFileSync(path.join(formsRoot, 'js/nocode_form_contract.js'), 'utf8'));
const skip = !usable && 'C8Oforms export without the blocks of the server (contract v114 and later, AllTypes.json built)';

const MEMBER = 'member@example.invalid';
const OTHER = 'other@example.invalid';
const TOKENS = { 'token-member-not-a-credential': MEMBER, 'token-other-not-a-credential': OTHER };
const GROUPS = { [MEMBER]: ['Atelier Nord'], [OTHER]: [] };
const P = 1800000000000;
const content = (title) => ({ root: String(P + 1), styles: [], components: [
  { id: P + 1, type: 'layout', name: 'carte', childrenRefs: [P + 2], config: { page: 'P1' } },
  { id: P + 2, type: 'description', name: 'titre', parentRef: P + 1, config: { page: 'P1', html: '<p>' + title + '</p>' } }
] });
// the published blocks of the server: one open to every author, one reserved to the group Atelier Nord
const PUBLISHED = [
  { key: '1796000000000001', name: 'Carte contact', category: 'Contacts', groups: [], content: content('Contact') },
  { key: '1796000000000002', name: 'Suivi atelier', category: 'Atelier', groups: ['Atelier Nord'], content: content('Atelier') }
];
// js/user_blocks_run.js contractCatalog(user): the blocks open to every author, and those of the groups of user
function contractCatalog(user) {
  const groups = GROUPS[String(user || '')] || [];
  return PUBLISHED.filter(block => !block.groups.length || block.groups.some(group => groups.includes(group)))
    .map(block => ({ key: block.key, name: block.name, category: block.category, description: '', content: clone(block.content) }));
}

// C8Oforms NoCode_Form: the contract of the export with js/user_blocks.js, the published blocks read as its sequence reads
// them (for the operation contract and an input that names a server_block, with input.options.user when given)
function formsEngine(calls) {
  let engine = null;
  function load() {
    if (engine) return engine;
    class FixedDate extends Date {
      constructor(...args) { if (args.length) super(...args); else super(P); }
      static now() { return P; }
    }
    const sandbox = { Date: FixedDate };
    vm.createContext(sandbox);
    BLOCK_FILES.forEach(file => vm.runInContext(fs.readFileSync(path.join(formsRoot, file), 'utf8'), sandbox, { filename: file }));
    engine = sandbox.c8oNocodeFormContract;
    engine.useCatalog(JSON.parse(fs.readFileSync(path.join(formsRoot, ALL_TYPES), 'utf8')), path.join(formsRoot, ALL_TYPES));
    return engine;
  }
  return params => {
    const operation = String(params.operation);
    const text = String(params.input || '{}');
    const input = JSON.parse(text);
    calls.push({ operation, user: input.options ? input.options.user : undefined });
    if (operation === 'contract' || text.indexOf('server_block') >= 0) {
      const user = input.options && typeof input.options.user === 'string' ? input.options.user : '';
      input.options = Object.assign({}, input.options, { publishedBlocks: contractCatalog(user) });
    }
    return { document: { res: { json: JSON.stringify(clone(load().run(operation, input))) } } };
  };
}

// js/nocode_forms.js in a sandbox, with a C8Oforms of forms in memory and the token check; bearer: the Authorization
// header of the call (the tools of the MCP pass no token in their options)
function harness(bearer) {
  const state = { forms: {}, saves: 0, tokenChecks: 0, calls: [] };
  const guard = {};
  vm.runInNewContext(fs.readFileSync(path.join(formsRoot, 'js/form_write_guard.js'), 'utf8'), guard);
  const noCodeForm = formsEngine(state.calls);
  const transport = (sequence, params) => {
    if (sequence === 'NoCode_Form') return noCodeForm(params);
    if (sequence === 'nocode_validate_token') {
      state.tokenChecks++;
      const user = TOKENS[String(params.token)];
      return { document: { result: user ? { authenticated: true, user } : { authenticated: false } } };
    }
    if (sequence === 'formscommon_ApplicationsList') return { document: { array: [] } };
    if (sequence === 'formscommon_FieldsList') return { document: { array: [] } };
    if (sequence === 'APIV2_getDocument') return { document: { res: clone(state.forms[params.id] || {}) } };
    if (sequence === 'APIV2_updateFormulaireDocument') {
      state.saves++;
      const form = JSON.parse(params.meta);
      const guarded = guard.c8oFormWriteGuard.prepare(form, id => state.forms[id]);
      if (guarded.error) return { document: { res: guarded.error } };
      if (!form._id) { form._id = 'form-' + state.saves; form.creator = MEMBER; }
      const current = state.forms[form._id];
      form._rev = String(current ? Number(current._rev.split('-')[0]) + 1 : 1) + '-saved';
      state.forms[form._id] = clone(form);
      return { document: { res: { ok: true, id: form._id, rev: form._rev } } };
    }
    throw new Error('Unexpected requestable ' + sequence);
  };
  const project = { getDirFile: () => formsRoot, getSequenceByName(name) { if (name === 'NoCode_Form' || name === 'NoCode_Contract') return { name }; throw new Error('no sequence ' + name); } };
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  class HashMap { constructor() { this.values = {}; } put(key, value) { this.values[key] = value; } }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() { const response = transport(this.params.__sequence, this.params); return { getDocumentElement: () => response }; }
    getContext() { return {}; }
  }
  const engine = { theApp: { databaseObjectsManager: { getOriginalProjectByName: () => project }, contextManager: { remove() {} } } };
  const File = { createTempFile: () => ({ deleteOnExit() {}, getAbsolutePath: () => '/tmp/thumbnail-test', delete() {} }) };
  const packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { io: { File }, util: { HashMap, Base64: { getDecoder: () => ({ decode: () => [] }) } } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: { Engine: engine, requesters: { InternalRequester, InternalHttpServletRequest: class {} }, util: { XMLUtils: { XmlToJson: response => JSON.stringify(response) } }, enums: empty } } } };
    if (key === 'org') return { apache: { commons: { io: { FileUtils: empty } } } };
    return empty;
  } });
  const sandbox = { Packages: packages, java: { util: { UUID: { randomUUID: () => require('node:crypto').randomUUID() } }, lang: { System: { currentTimeMillis: () => P }, String, reflect: { Array: { newInstance: () => [] } } } } };
  if (bearer) {
    sandbox.context = { httpServletRequest: { getHeader: name => String(name).toLowerCase() === 'authorization' ? 'Bearer ' + bearer : null } };
  }
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'nocode_forms.js' });
  return { state, client: sandbox.C8O.nocodeForms };
}

const listed = answer => clone(answer.sections['componentAuthoring.blocks'].server_block.available || []).map(block => block.name);
const page = (fields) => ({ name: 'Blocs', pages: [{ name: 'Accueil', fields }] });

test('nocode-form-contract-get lists a block published for a group to its members, with the account of the bearer token', { skip }, () => {
  const member = harness('token-member-not-a-credential');
  const answer = member.client.contract({ sections: ['componentAuthoring.blocks'] });
  assert.deepEqual(listed(answer), ['Carte contact', 'Suivi atelier']);
  assert.ok(member.state.calls.some(call => call.operation === 'contract' && call.user === MEMBER), JSON.stringify(member.state.calls));
  // the internal reads of the contract (unwritten steps and settings) check the token once for the run
  assert.equal(member.state.tokenChecks, 1);

  const other = harness('token-other-not-a-credential');
  assert.deepEqual(listed(other.client.contract({ sections: ['componentAuthoring.blocks'] })), ['Carte contact']);
});

test('without a token, or with a token refused, the contract lists the blocks open to every author, as before', { skip }, () => {
  const anonymous = harness(null);
  assert.deepEqual(listed(anonymous.client.contract({ sections: ['componentAuthoring.blocks'] })), ['Carte contact']);
  assert.equal(anonymous.state.tokenChecks, 0, 'no token: nothing to check');
  assert.ok(anonymous.state.calls.every(call => call.user === undefined));

  const refused = harness('token-unknown-not-a-credential');
  assert.deepEqual(listed(refused.client.contract({ sections: ['componentAuthoring.blocks'] })), ['Carte contact']);
  assert.ok(refused.state.calls.every(call => call.user === undefined));
});

test('two accounts read the same contract version; the blocks of one are never served to the other', { skip }, () => {
  const member = harness('token-member-not-a-credential');
  const other = harness('token-other-not-a-credential');
  const a = member.client.contract({ sections: ['componentAuthoring.blocks'] });
  const b = other.client.contract({ sections: ['componentAuthoring.blocks'] });
  assert.equal(a.contractVersion, b.contractVersion, 'the guidance fingerprint does not depend on the blocks listed');
  assert.equal(member.client.contract({}).contractVersion, a.contractVersion);
  assert.doesNotMatch(JSON.stringify(b), /Suivi atelier/);
  // the core of the contract (what the Agent Bridge keeps by contractVersion) names no published block
  assert.doesNotMatch(JSON.stringify(member.client.contract({})), /Suivi atelier|Carte contact/);
  // one run (one module) with both tokens: the user is read per token, never carried from one to the other
  const both = harness(null);
  assert.deepEqual(listed(both.client.contract({ token: 'token-member-not-a-credential', sections: ['componentAuthoring.blocks'] })), ['Carte contact', 'Suivi atelier']);
  assert.deepEqual(listed(both.client.contract({ token: 'token-other-not-a-credential', sections: ['componentAuthoring.blocks'] })), ['Carte contact']);
  assert.equal(both.state.tokenChecks, 2);
});

test('nocode-form-compile inserts a block published for a group for a member, and refuses it to the others', { skip }, () => {
  const member = harness('token-member-not-a-credential');
  const compiled = member.client.compile(page([{ type: 'server_block', block: 'Suivi atelier', name: 'suivi' }]), {});
  assert.equal(compiled.status, 'ok', JSON.stringify(compiled.validation || compiled.error || compiled));
  assert.ok(compiled.form.formulaire.some(item => item.name === 'suivi' && item.type === 'layout'));
  assert.ok(member.state.calls.some(call => call.operation === 'compile' && call.user === MEMBER));

  const other = harness('token-other-not-a-credential');
  assert.throws(() => other.client.compile(page([{ type: 'server_block', block: 'Suivi atelier' }]), {}), error => {
    assert.equal(error.code, 'unknown_server_block');
    assert.match(String(error.message), /Carte contact/);
    assert.doesNotMatch(String(error.message), /Suivi atelier \(|Atelier Nord/);
    return true;
  });
  // a compilation that names no server_block asks for no user
  const plainCompile = harness('token-member-not-a-credential');
  assert.equal(plainCompile.client.compile(page([{ type: 'text', name: 'nom', label: 'Nom' }]), {}).status, 'ok');
  assert.ok(plainCompile.state.calls.filter(call => call.operation === 'compile').every(call => call.user === undefined));
});

test('nocode-form-edit inserts a block published for a group for a member; add_flow_element names no block and asks no user', { skip }, () => {
  const h = harness('token-member-not-a-credential');
  const created = h.client.create(page([{ type: 'text', name: 'nom', label: 'Nom' }]), {});
  assert.equal(created.saved, true, JSON.stringify(created.validation && created.validation.issues));
  h.state.calls.length = 0;
  const edited = h.client.edit(created.id, [{ action: 'add_component', pageName: 'Accueil', fieldObject: { type: 'server_block', block: 'Suivi atelier', name: 'suivi' } }], {});
  assert.equal(edited.saved, true, JSON.stringify(edited.error || edited.validation || edited));
  assert.ok(h.state.forms[created.id].formulaire.some(item => item.name === 'suivi'));
  assert.ok(h.state.calls.some(call => call.operation === 'edit' && call.user === MEMBER), JSON.stringify(h.state.calls));

  h.state.calls.length = 0;
  const flow = h.client.edit(created.id, [{ action: 'add_flow_element', flowId: 'submit', element: { type: 'toast', message: 'Bonjour' } }], {});
  assert.equal(flow.saved, true, JSON.stringify(flow.error || flow.validation || flow));
  assert.ok(h.state.calls.filter(call => call.operation === 'edit').every(call => call.user === undefined), JSON.stringify(h.state.calls));

  const other = harness('token-other-not-a-credential');
  other.state.forms = h.state.forms;
  const refused = other.client.edit(created.id, [{ action: 'add_component', pageName: 'Accueil', fieldObject: { type: 'server_block', block: 'Suivi atelier' } }], {});
  assert.notEqual(refused.saved, true);
  assert.match(JSON.stringify(refused), /unknown_server_block/);
});
