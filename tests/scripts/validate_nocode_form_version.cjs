// Run: node --test tests/scripts/validate_nocode_form_version.cjs
// nocode-form-version-create (usage feedback 07/12: no tool made a named version of the version history, a user opened
// the editor, its menu and the history to type a name and click, before and after each batch of changes): the version
// is made by C8Oforms.APIV2_CreateApplicationVersion, the sequence of the Create a version button, for the draft read
// with the user's token; the application does not change.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const plain = value => JSON.parse(JSON.stringify(value));

function load({ draft, answer }) {
  const calls = [];
  class HashMap { constructor() { this.values = {}; } put(key, value) { this.values[key] = value; } }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() {
      calls.push({ project: this.params.__project[0], sequence: this.params.__sequence, id: this.params.id, label: this.params.label });
      return { getDocumentElement: () => (typeof answer === 'function' ? answer(this.params) : answer) };
    }
    getContext() { return {}; }
  }
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  const packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { util: { HashMap } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: { Engine: { theApp: { contextManager: { remove() {} } } }, requesters: { InternalRequester, InternalHttpServletRequest: class {} }, util: { XMLUtils: { XmlToJson: response => JSON.stringify(response) } }, enums: empty } } } };
    return empty;
  } });
  const reads = [];
  const sandbox = {
    Packages: packages,
    java: { util: { UUID: { randomUUID: () => 'u' } }, lang: { String, reflect: { Array: { newInstance: () => [] } } } },
    org: { apache: { log4j: { MDC: { put() {} } } } },
    C8O: { nocodeForms: { get: (id, options) => { reads.push({ id, options }); return typeof draft === 'function' ? draft(id) : draft; } } }
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/nocode_form_version.js'), 'utf8'), sandbox, { filename: 'js/nocode_form_version.js' });
  return { api: sandbox.C8O.nocodeFormVersion, calls, reads };
}

const DRAFT = { _id: 'abc', _rev: '7-x', name: 'Cat tree', c8o_view_type_drafts_form: true };
const MADE = { document: { res: { ok: 'true', entry: { id: 'history_abc_1', createdAt: '1800000000000', origin: 'manual', label: 'Before the new menu' } } } };

test('a named version is made by C8Oforms for the draft read with the user\'s token', () => {
  const { api, calls, reads } = load({ draft: DRAFT, answer: MADE });
  const result = plain(api.create('abc', '  Before   the new menu ', { token: 't' }));
  assert.equal(result.status, 'ok');
  assert.equal(result.created, true);
  assert.deepEqual(result.version, { id: 'history_abc_1', name: 'Before the new menu', createdAt: '1800000000000', origin: 'manual' });
  assert.match(result.message, /Version "Before the new menu" of Cat tree is in its version history .*Version history.*The application did not change/);
  assert.deepEqual(plain(calls), [{ project: 'C8Oforms', sequence: 'APIV2_CreateApplicationVersion', id: 'abc', label: 'Before the new menu' }]);
  assert.deepEqual(plain(reads), [{ id: 'abc', options: { project: 'C8Oforms', token: 't' } }]);
});

test('what is refused before C8Oforms is called: no id, a published id, no name, a name too long, not a draft', () => {
  const { api, calls } = load({ draft: DRAFT, answer: MADE });
  assert.equal(api.create('', 'v1').error.code, 'missing_id');
  assert.equal(api.create('published_abc', 'v1').error.code, 'published_id');
  assert.equal(api.create('abc', '   ').error.code, 'missing_name');
  const long = api.create('abc', 'x'.repeat(121));
  assert.equal(long.error.code, 'name_too_long');
  assert.match(long.error.message, /120 characters at most \(this one has 121\)/);
  assert.equal(calls.length, 0);
  const published = load({ draft: { _id: 'p', c8o_view_type_published_form: true }, answer: MADE });
  assert.equal(published.api.create('p', 'v1').error.code, 'not_a_draft');
  assert.equal(published.calls.length, 0);
});

test('a draft the user cannot read is answered as nocode-form-get answers it, and nothing is made', () => {
  const unavailable = { status: 'unavailable', fetched: false, error: { code: 'form_unavailable', message: 'missing or not accessible' } };
  const { api, calls } = load({ draft: unavailable, answer: MADE });
  const result = plain(api.create('abc', 'v1'));
  assert.deepEqual(result, { status: 'unavailable', error: { code: 'form_unavailable', message: 'missing or not accessible' }, created: false });
  assert.equal(calls.length, 0);
  const auth = load({ draft: { status: 'auth_required', authentication: { authenticated: false } }, answer: MADE });
  assert.equal(auth.api.create('abc', 'v1').status, 'auth_required');
});

test('the refusals of C8Oforms and a C8Oforms without version history are said, never retried', () => {
  const said = answer => plain(load({ draft: DRAFT, answer }).api.create('abc', 'v1'));
  assert.equal(said({ document: { res: { error: 'unauthorized' } } }).error.code, 'not_an_editor');
  assert.equal(said({ document: { res: { error: 'not_found' } } }).error.code, 'form_unavailable');
  const failed = said({ document: { res: { error: 'history_failed' } } });
  assert.equal(failed.error.code, 'version_create_failed');
  assert.match(failed.error.message, /history_failed\)\. Nothing was changed/);
  // C8Oforms 2.1: the engine answers that the sequence does not exist
  const old = said({ document: { error: { message: 'Requestable "APIV2_CreateApplicationVersion" not found in project C8Oforms' } } });
  assert.equal(old.status, 'unavailable');
  assert.equal(old.error.code, 'version_history_unavailable');
  assert.match(old.error.message, /C8Oforms 2\.2 and later/);
  assert.equal(said({ document: {} }).error.code, 'version_create_failed');
});

test('the tool runs the module as the engine runs its step, with the caller\'s token', () => {
  const yaml = fs.readFileSync(path.join(root, '_c8oProject/sequences/tools_nocode_form_version_create.yaml'), 'utf8');
  assert.match(yaml, /^accessibility: Private$/m);
  const block = yaml.match(/\n {2}expression: \|\n((?: {4}.*\n)+)/)[1];
  const expression = block.replace(/^ {4}/gm, '').trim().replace(/^'|'$/g, '').replace(/''/g, "'");
  const seen = [];
  const sandbox = {
    include: file => seen.push(file),
    C8O: {
      nocodeForms: { callerToken: options => 'caller:' + options.token },
      nocodeFormVersion: { create: (id, name, options) => ({ id, name, options }) }
    },
    id: 'abc', name: 'v1', project: 'C8Oforms', token: 't'
  };
  vm.createContext(sandbox);
  vm.runInContext(expression, sandbox);
  assert.deepEqual(seen, ['js/nocode_forms.js', 'js/nocode_form_version.js']);
  assert.deepEqual(plain(sandbox.result), { id: 'abc', name: 'v1', options: { project: 'C8Oforms', token: 'caller:t' } });
  const variables = yaml.match(/^↓(\w+) \[variables\.RequestableVariable-\d+\]/gm).map(line => line.slice(1).split(' ')[0]);
  assert.deepEqual(variables, ['project', 'id', 'name', 'token']);
});
