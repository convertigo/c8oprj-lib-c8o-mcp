// Run: C8OFORMS_PROJECT_ROOT=<C8Oforms NGX export> node --test tests/scripts/validate_nocode_ui_labels.cjs
// The names of No Code Studio's menus and buttons in its five languages (usage feedback M44, 09/12: nocode-form-version-
// create named "Version history" to a French user, whose Studio shows « Historique des versions »). The answers name an
// element in English and add uiLabels, read from the translation files of the C8Oforms of the server (js/nocode_ui_labels.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function load(files, extra) {
  const sandbox = Object.assign({ C8O: {} }, extra || {});
  vm.createContext(sandbox);
  for (const file of files) vm.runInContext(read(file), sandbox, { filename: file });
  return sandbox;
}

const labels = load(['js/nocode_ui_labels.js']).C8O.nocodeUiLabels;
const i18n = path.join(process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms'), 'DisplayObjects/mobile/assets/i18n');
const noFiles = fs.existsSync(path.join(i18n, 'fr.json')) ? false : 'no C8Oforms translation files: set C8OFORMS_PROJECT_ROOT to an export of NGX';

test('each element shows a key of the five translation files of C8Oforms, and its English label is theirs', { skip: noFiles }, () => {
  const files = Object.fromEntries(labels.LANGUAGES.map(lang => [lang, JSON.parse(fs.readFileSync(path.join(i18n, lang + '.json'), 'utf8'))]));
  for (const [id, element] of Object.entries(labels.ELEMENTS)) {
    for (const lang of labels.LANGUAGES) {
      assert.equal(typeof files[lang][element.key], 'string', `${id}: ${element.key} in ${lang}.json`);
      assert.ok(files[lang][element.key].trim().length, `${id}: ${element.key} in ${lang}.json`);
    }
    assert.equal(files.en[element.key], element.en, `${id}: the English label of en.json`);
  }
  // the menu of the version history named in French as the French Studio shows it
  const host = { files: () => Object.fromEntries(labels.LANGUAGES.map(lang => [lang, { stamp: '1' }])), read: lang => files[lang], store: () => null };
  assert.deepEqual(plain(labels.of(['versionHistory'], host)), { 'Version history': { fr: 'Historique des versions', es: 'Historial de versiones', it: 'Cronologia delle versioni', 'zh-CN': '版本历史' } });
  assert.deepEqual(plain(labels.of(['groups'], host)).Groups.fr, 'Groupes');
});

test('the Studio files on the engine are read once per change of a file, and an unreadable C8Oforms keeps the English names', () => {
  const values = new Map();
  const store = { get: k => values.has(k) ? values.get(k) : null, set: (k, v) => values.set(k, v) };
  let reads = 0;
  let stamp = '1';
  const host = {
    files: () => ({ en: { stamp }, fr: { stamp } }),
    read: lang => { reads++; return lang === 'fr' ? { version_history: stamp === '1' ? 'Historique des versions' : 'Historique' } : { version_history: 'Version history' }; },
    store: () => store
  };
  assert.deepEqual(plain(labels.of(['versionHistory'], host)), { 'Version history': { fr: 'Historique des versions' } });
  assert.deepEqual(plain(labels.of(['versionHistory'], host)), { 'Version history': { fr: 'Historique des versions' } });
  assert.equal(reads, 2, 'two files, read once');
  stamp = '2';
  assert.deepEqual(plain(labels.of(['versionHistory'], host)), { 'Version history': { fr: 'Historique' } });
  assert.equal(reads, 4, 'read again after a change');
  // the same label as English is not repeated; an unknown element, no files or a failing host give nothing
  assert.deepEqual(plain(labels.build(['administration', 'nothing'], { en: { menu_admin_dashboard: 'Administration' }, fr: { menu_admin_dashboard: 'Administration' } })), {});
  assert.deepEqual(plain(labels.of(['versionHistory'], { files: () => null, read: () => ({}), store: () => null })), {});
  assert.deepEqual(plain(labels.of(['versionHistory'], { files: () => { throw new Error('no project'); }, read: () => ({}), store: () => null })), {});
  const answer = { status: 'ok' };
  assert.equal(labels.withLabels(answer, ['versionHistory']), answer, 'without the engine the answer stays as it is');
  assert.equal(answer.uiLabels, undefined);
  assert.equal(labels.path(['administration', 'groups']), 'Administration → Groups');
});

// The tools that name an element of the Studio, with labels to read: the answer carries them.
function withFakeLabels(files) {
  const sandbox = load(['js/nocode_ui_labels.js']);
  const french = { version_history: 'Historique des versions', shareapp_modal_title: "Partager l'application", Home_db: 'Accueil (Base de données)',
    menu_title_workflows: 'Workflows', workflows_tab_new: 'Nouvelle demande', workflows_tab_inbox: 'À traiter', menu_admin_dashboard: 'Administration', Groups: 'Groupes' };
  sandbox.C8O.nocodeUiLabels.javaHost = () => ({ files: () => ({ en: { stamp: '1' }, fr: { stamp: '1' } }), read: lang => (lang === 'fr' ? french : {}), store: () => null });
  for (const file of files) vm.runInContext(read(file), sandbox, { filename: file });
  return sandbox;
}

test('nocode-form-version-create names the version history in the languages of the Studio', () => {
  const sandbox = withFakeLabels([]);
  const calls = [];
  class HashMap { constructor() { this.values = {}; } put(key, value) { this.values[key] = value; } }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() { calls.push(this.params.__sequence); return { getDocumentElement: () => ({ document: { res: { ok: 'true', entry: { id: 'h1', label: 'v1' } } } }) }; }
    getContext() { return {}; }
  }
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  sandbox.Packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { util: { HashMap } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: { Engine: { theApp: { contextManager: { remove() {} } } }, requesters: { InternalRequester, InternalHttpServletRequest: class {} }, util: { XMLUtils: { XmlToJson: r => JSON.stringify(r) } }, enums: empty } } } };
    return empty;
  } });
  sandbox.java = { util: { UUID: { randomUUID: () => 'u' } }, lang: { String, reflect: { Array: { newInstance: () => [] } } } };
  sandbox.org = { apache: { log4j: { MDC: { put() {} } } } };
  sandbox.C8O.nocodeForms = { get: () => ({ _id: 'abc', name: 'Cat tree', c8o_view_type_drafts_form: true }) };
  vm.runInContext(read('js/nocode_form_version.js'), sandbox, { filename: 'js/nocode_form_version.js' });
  const made = plain(sandbox.C8O.nocodeFormVersion.create('abc', 'v1', {}));
  assert.equal(made.status, 'ok');
  assert.match(made.message, /then Version history\)/);
  assert.deepEqual(made.uiLabels, { 'Version history': { fr: 'Historique des versions' } });
});

test('the answers that name a screen, a menu or a button of the Studio say which element they name', () => {
  const sources = {
    'js/nocode_form_version.js': [/withLabels\(\{\n\s+status: "ok",\n\s+created: true,[\s\S]*?then Version history\)[\s\S]*?\}, \["versionHistory"\]\);/],
    'js/nocode_publish.js': [/in Share the application of this application[\s\S]{0,200}\["shareApplication"\]\);/],
    'js/nocode_workflow_tools.js': [/its menu Workflows shows when they are loaded[\s\S]{0,120}\["workflows"\]\);/,
      /side menu Administration → Groups[\s\S]*?noCodeUiLabels\(out, \["workflows", "newRequest", "inbox", "administration", "groups"\]\)/],
    'js/nocode_app.js': [/open Home \(Database\) in the side menu of No Code Studio once\.", workspaces: choice\.error\.workspaces \}, ui: choice\.error\.code === "workspace_required" \? \[\] : \["homeDatabase"\] \};/]
  };
  for (const [file, patterns] of Object.entries(sources)) {
    for (const pattern of patterns) assert.match(read(file), pattern, file);
  }
  const baserow = read('js/nocode_baserow.js');
  // one more since rows-create and rows-update (2026-12-10-2 M7), which share one message
  assert.equal((baserow.match(/open Home \(Database\) in the side menu of No Code Studio once/g) || []).length, 5);
  assert.equal((baserow.match(/Home \(Database\) in the side menu of No Code Studio once, then retry; this tool does not create a workspace/g) || []).length, 1);
  assert.equal((baserow.match(/\["homeDatabase"\]/g) || []).length, 6);
  for (const file of ['js/nocode_baserow.js', 'js/nocode_app.js', 'js/nocode_publish.js', 'js/nocode_workflow_tools.js', 'js/nocode_form_version.js']) {
    assert.doesNotMatch(read(file), /No Code Studio data tab|Manage access rights|Settings, Group management|« Nouvelle demande » in French/, file);
  }
});

test('a Baserow account that cannot be opened is told with the name of the database home in each language', () => {
  const sandbox = withFakeLabels([]);
  const french = sandbox.C8O.nocodeUiLabels.withLabels({ status: 'unauthorized' }, ['homeDatabase']);
  assert.deepEqual(plain(french.uiLabels), { 'Home (Database)': { fr: 'Accueil (Base de données)' } });
  const workflows = sandbox.C8O.nocodeUiLabels.withLabels({}, ['workflows', 'newRequest', 'inbox', 'administration', 'groups']);
  assert.deepEqual(plain(workflows.uiLabels), { 'New request': { fr: 'Nouvelle demande' }, Inbox: { fr: 'À traiter' }, Groups: { fr: 'Groupes' } });
});
