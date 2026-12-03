// Run: C8OFORMS_PROJECT_ROOT=<C8Oforms checkout> node --test tests/scripts/validate_nocode_shared_stylesheets.cjs
// nocode-form-get answers the shared style sheets of an application by name (C8Oforms operation sharedStyleSheets), since
// the form keeps their keys: the whole form and its outline carry sharedStyleSheets (follows "default" or "chosen", its
// sheets, the sheets a choice can name). A C8Oforms without the operation answers the form as before.
// The operation is run by the contract files of the checkout (js/nocode_form_components.js, js/nocode_form_contract.js),
// which it needs alone: a plain checkout, without the AllTypes.json a build generates, is enough.
// Every case is built here, on forms of its own; no real form, token or sheet is involved.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const formsRoot = process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms');
const source = fs.readFileSync(path.join(root, 'js/nocode_forms.js'), 'utf8');
const clone = x => JSON.parse(JSON.stringify(x));
const SHEETS = [
  { key: '1796000000000001', name: 'Charte Acme', description: 'Colors', isDefault: true },
  { key: '1796000000000002', name: 'Thème sombre', description: '', isDefault: false },
];

// The contract of the C8Oforms checkout (no catalog of components: the operation sharedStyleSheets does not read it).
const CONTRACT_FILES = ['js/nocode_form_components.js', 'js/nocode_form_contract.js'];
function contractOf() {
  const sandbox = {};
  vm.createContext(sandbox);
  CONTRACT_FILES.forEach(file => vm.runInContext(fs.readFileSync(path.join(formsRoot, file), 'utf8'), sandbox, { filename: file }));
  return sandbox.c8oNocodeFormContract;
}
const json = value => ({ document: { res: { json: JSON.stringify(value) } } });

// js/nocode_forms.js in a sandbox: NoCode_Form answers the operation sharedStyleSheets with the contract of the C8Oforms
// checkout and the sheets of the server, as C8Oforms NoCode_Form gives them (sheets: null for a C8Oforms without the
// operation, which answers unknown_operation).
function api(transport, sheets) {
  const contract = sheets == null ? null : contractOf();
  const answer = transport;
  transport = (sequence, params) => {
    if (sequence !== 'NoCode_Form' && sequence !== 'NoCode_Contract') return answer(sequence, params);
    if (sequence === 'NoCode_Form' && String(params.operation) === 'sharedStyleSheets' && contract) {
      const input = JSON.parse(String(params.input || '{}'));
      input.options = Object.assign({}, input.options, { sharedStyleSheets: sheets });
      return json(JSON.parse(JSON.stringify(contract.run('sharedStyleSheets', input))));
    }
    return json({ error: { code: 'unknown_operation', message: 'Unknown No Code form operation ' + String(params.operation) } });
  };
  // the C8Oforms project of the server, with the private sequences of the contract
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
  const sandbox = { Packages: packages, java: { util: { UUID: { randomUUID: () => require('node:crypto').randomUUID() } }, lang: { System: { currentTimeMillis: () => 1800000000000 }, String, reflect: { Array: { newInstance: () => [] } } } } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'nocode_forms.js' });
  return sandbox.C8O.nocodeForms;
}

// A C8Oforms server of forms kept in memory: read and the token check.
function harness(sheets, config) {
  const state = { forms: { app: { _id: 'app', _rev: '1-a', name: 'Requests', creator: 'creator@example.invalid', '~c8oAcl': 'creator@example.invalid',
    config: config || {}, pages: [{ name: 'Home', pageTechName: 'Page_1' }], formulaire: [], flows: [] } } };
  const client = api((sequence, params) => {
    if (sequence === 'nocode_validate_token') return { document: { result: { authenticated: true, user: 'creator@example.invalid' } } };
    if (sequence === 'APIV2_getDocument') return { document: { res: clone(state.forms[params.id] || {}) } };
    throw new Error('Unexpected requestable ' + sequence);
  }, sheets);
  return { state, client, auth: { token: 'unit-test-token-not-a-credential' } };
}

// a C8Oforms whose contract has the operation (v64 and later)
const hasSharedSheets = CONTRACT_FILES.every(file => fs.existsSync(path.join(formsRoot, file))) &&
  /sharedStyleSheets: sharedStyleSheetsOperation/.test(fs.readFileSync(path.join(formsRoot, 'js/nocode_form_contract.js'), 'utf8'));

test('nocode-form-get answers the default sheets an application follows by name, with the form and its outline', { skip: !hasSharedSheets && 'C8Oforms without shared style sheets' }, () => {
  const h = harness(SHEETS);
  const whole = clone(h.client.read('app', {}, h.auth));
  assert.equal(whole.form.name, 'Requests');
  assert.deepEqual(whole.sharedStyleSheets, { follows: 'default', sheets: [{ name: 'Charte Acme', isDefault: true }],
    available: [{ name: 'Charte Acme', isDefault: true }, { name: 'Thème sombre', isDefault: false }] });
  assert.deepEqual(clone(h.client.read('app', { outline: true }, h.auth)).sharedStyleSheets.follows, 'default');
});

test('nocode-form-get answers the sheets an application chose by name; a sheet the server no longer has is said', { skip: !hasSharedSheets && 'C8Oforms without shared style sheets' }, () => {
  const h = harness(SHEETS, { sharedStyleSheets: ['1796000000000002', '1796000000000009'] });
  const whole = clone(h.client.read('app', {}, h.auth));
  assert.equal(whole.sharedStyleSheets.follows, 'chosen');
  assert.deepEqual(whole.sharedStyleSheets.sheets, [{ name: 'Thème sombre', isDefault: false }, { key: '1796000000000009', missing: true }]);
  // the form keeps the keys, as the tools write them back
  assert.deepEqual(whole.form.config.sharedStyleSheets, ['1796000000000002', '1796000000000009']);
  assert.doesNotMatch(JSON.stringify(whole.sharedStyleSheets), /css/i);
});

test('with a C8Oforms that has no such operation, nocode-form-get answers the form as before', () => {
  const h = harness(null);
  const whole = clone(h.client.read('app', {}, h.auth));
  assert.equal(whole.status, 'ok');
  assert.equal(whole.form.name, 'Requests');
  assert.equal('sharedStyleSheets' in whole, false);
  assert.equal('sharedStyleSheets' in clone(h.client.read('app', { outline: true }, h.auth)), false);
});
