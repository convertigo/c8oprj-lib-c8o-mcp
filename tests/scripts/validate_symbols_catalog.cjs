// The part of lib_ConvertigoMCP in the "Server symbols" page of C8Oforms (Administration): the Private sequence
// SymbolsCatalog and its entries (js/symbols_catalog.js). The shape C8Oforms validates (prefixes, topic, types, levels,
// effects, five languages, lengths), the typing of secrets, the defaults and choices of each entry against the code that
// reads the symbol, and every mcp. or convertigo.mcp. name the code reads either in the catalog or left out with a reason.
// node --test tests/scripts/validate_symbols_catalog.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
// values of another realm compared as plain JSON
const plain = value => JSON.parse(JSON.stringify(value));

function loadCatalog() {
  const sandbox = {};
  vm.runInNewContext(read('js/symbols_catalog.js'), sandbox);
  return sandbox.C8O.mcpSymbolsCatalog;
}
const catalog = loadCatalog();
const symbols = plain(catalog.symbols());
const entry = name => {
  const found = symbols.find(s => s.name === name);
  assert.ok(found, name + ' is in the catalog');
  return found;
};

// what C8Oforms' merge accepts from a library (js/symbols_catalog.js of C8Oforms, the format agreed for 2.4)
const FIELDS = ['name', 'topic', 'type', 'def', 'values', 'level', 'effect', 'readers', 'feature', 'advanced', 'label', 'description'];
const TYPES = ['text', 'number', 'boolean', 'enum', 'url', 'secret'];
const LEVELS = ['app', 'server'];
const EFFECTS = ['now', 'start', 'login', 'run'];
const LANGUAGES = ['en', 'fr', 'es', 'it', 'zh-CN'];
const PROJECTS = ['lib_ConvertigoMCP', 'lib_ConvertigoAssistant', 'lib_ConvertigoAgentBridge'];
const NAME = /^(mcp|convertigo\.mcp)\.[a-z0-9_]+(\.[a-z0-9_]+)*$/;

const SEQUENCE = '_c8oProject/sequences/SymbolsCatalog.yaml';

test('SymbolsCatalog is a Private sequence without variables that answers library, version and symbols', () => {
  const yaml = read(SEQUENCE);
  assert.match(yaml, /^accessibility: Private$/m);
  assert.doesNotMatch(yaml, /RequestableVariable|authenticatedContextRequired/, 'it takes nothing from its caller');
  assert.match(read('c8oProject.yaml'), /^ {2}↓SymbolsCatalog \[sequences\.GenericSequence\]: 🗏 sequences\/SymbolsCatalog\.yaml$/m);
  // one JsonToXmlStep per key of the answer, at its root: { library, version, symbols }
  const steps = [...yaml.matchAll(/^↓(\w+) \[steps\.JsonToXmlStep-\d+\]: \n([\s\S]*?)(?=^↓|(?![\s\S]))/gm)];
  assert.deepEqual(steps.map(m => m[1]), ['library', 'version', 'symbols']);
  for (const [, key, body] of steps) {
    assert.match(body, new RegExp('↑mode: JS\\n {8}- →→: catalog\\.' + key + '\\n'), key + ' is catalog.' + key);
    assert.match(body, new RegExp('↑mode: PLAIN\\n {8}- →→: ' + key + '\\n'), key + ' is its key');
  }
  // the space after "key: " that the Convertigo YAML needs, which an editor may strip
  for (const line of yaml.split('\n')) {
    assert.doesNotMatch(line, /^\s*(↓.*\]|jsonObject|key|- xmlizable|- SmartType):$/, 'trailing space kept: ' + line);
  }
});

test('the step of the sequence builds the answer from js/symbols_catalog.js with the version of the project', () => {
  const block = /^ {2}expression: \|\n((?: {4}.*\n)+)/m.exec(read(SEQUENCE));
  assert.ok(block, 'the Catalog step has a script');
  const sandbox = {
    context: { project: { getVersion: () => '0.3.0-beta.99' } },
    include: file => vm.runInContext(read(file), sandbox)
  };
  vm.createContext(sandbox);
  vm.runInContext(block[1].replace(/^ {4}/gm, ''), sandbox);
  const answer = plain({ library: sandbox.catalog.library, version: sandbox.catalog.version, symbols: sandbox.catalog.symbols });
  assert.deepEqual(answer, { library: 'lib_ConvertigoMCP', version: '0.3.0-beta.99', symbols });
  const first = catalog.symbols();
  first[0].name = 'changed';
  assert.equal(catalog.symbols()[0].name, symbols[0].name, 'each call gets its own copy');
});

test('every entry has the shape C8Oforms accepts from a library, under the mcp. or convertigo.mcp. prefix only', () => {
  assert.equal(catalog.library, 'lib_ConvertigoMCP');
  assert.deepEqual(plain(catalog.prefixes), ['mcp.', 'convertigo.mcp.']);
  assert.deepEqual(plain(catalog.languages), LANGUAGES);
  assert.equal(new Set(symbols.map(s => s.name)).size, symbols.length, 'one entry per name');
  for (const s of symbols) {
    const where = s.name;
    assert.deepEqual(Object.keys(s).filter(key => !FIELDS.includes(key)), [], where + ': no field C8Oforms does not know, never a value');
    assert.match(s.name, NAME, where);
    assert.ok(s.name.length <= 200, where + ': C8Oforms takes names of 200 characters at most');
    assert.equal(s.topic, 'tigo', where);
    assert.ok(TYPES.includes(s.type), where + ': type ' + s.type);
    assert.ok(LEVELS.includes(s.level), where + ': level ' + s.level);
    assert.ok(EFFECTS.includes(s.effect), where + ': effect ' + s.effect);
    assert.ok(Array.isArray(s.readers) && s.readers.length > 0, where + ': readers');
    assert.deepEqual(s.readers.filter(r => !PROJECTS.includes(r)), [], where + ': readers are Tigo projects');
    assert.equal(new Set(s.readers).size, s.readers.length, where + ': readers once each');
    assert.ok(s.def === null || (typeof s.def === 'string' && s.def.length > 0), where + ': def is a text or null');
    if (s.advanced !== undefined) assert.equal(s.advanced, true, where + ': advanced is true or absent');
    for (const field of ['label', 'description']) {
      assert.deepEqual(Object.keys(s[field]), LANGUAGES, where + ': ' + field + ' in the five languages of C8Oforms');
      for (const language of LANGUAGES) {
        const text = s[field][language];
        assert.ok(typeof text === 'string' && text.trim() === text && text.length > 2, where + ': ' + field + '.' + language);
        // C8Oforms cuts a label past 120 characters and a description past 1000
        assert.ok(text.length <= (field === 'label' ? 120 : 1000), where + ': ' + field + '.' + language + ' is too long');
      }
      // a label may be a name kept in every language; a description is a sentence, translated
      if (field === 'description') assert.equal(new Set(LANGUAGES.map(l => s[field][l])).size, LANGUAGES.length, where + ': description translated');
    }
    if (s.type === 'enum') {
      assert.ok(Array.isArray(s.values) && s.values.length >= 2, where + ': values of an enum');
      assert.equal(new Set(s.values).size, s.values.length, where + ': values once each');
      assert.ok(s.values.every(v => typeof v === 'string' && v.length > 0), where + ': values are texts');
      assert.ok(s.def === null || s.values.includes(s.def), where + ': the default is one of the values');
    } else {
      assert.equal(s.values, undefined, where + ': values only for an enum');
    }
    if (s.type === 'boolean') assert.ok([null, 'true', 'false'].includes(s.def), where + ': boolean default');
  }
});

test('a name ending in .secret is a secret, a secret has such a name and no default', () => {
  assert.match(read('js/symbols_catalog.js'), /if \(\/\\\.secret\$\/\.test\(name\)\) \{\n\s+entry\.type = "secret";/);
  for (const s of symbols) {
    assert.equal(/\.secret$/.test(s.name), s.type === 'secret', s.name);
    if (s.type === 'secret') assert.equal(s.def, null, s.name);
  }
});

test('the module is data only: it reads no symbol and no engine state', () => {
  assert.doesNotMatch(read('js/symbols_catalog.js'), /symbolsGetValue|getCompiledValue|Packages|Engine\b|context\./);
});

// The levels are a proposal for the product owner (a security choice): app, a C8Oforms administrator may change it;
// server, the server administrator only.
test('levels: files written on the server and paid model calls are the server administrator\'s', () => {
  assert.deepEqual(Object.fromEntries(symbols.map(s => [s.name, s.level])), {
    'mcp.report.mode': 'server',
    'convertigo.mcp.design.review': 'server'
  });
});

// js/reporting.js with the compiled value of its expression, on a server without the feedback key of Tigo
function reporting(compiled) {
  const sandbox = {
    C8O: { util: { toTrimmedString: v => (v == null ? '' : String(v).trim()) } },
    include: () => {},
    Packages: { com: { twinsoft: { convertigo: { engine: { Engine: {
      isStudioMode: () => false,
      USER_WORKSPACE_PATH: '/ws',
      theApp: { databaseObjectsManager: { symbolsGetValue: () => null, getCompiledValue: () => compiled } }
    } } } } } },
    java: {
      lang: { System: { getenv: () => null } },
      io: { File: class { constructor(base, rel) { this.p = base + '/' + rel; } isFile() { return false; } toString() { return this.p; } } }
    },
    context: { httpServletRequest: {} }
  };
  sandbox.C8O.mcpAuth = { authenticateRequest: () => ({ authenticated: true, kind: 'managed', payload: { sub: 'admin' } }) };
  vm.runInNewContext(read('js/reporting.js'), sandbox);
  return sandbox.C8O.reporting;
}

test('the report mode: its default and its values as js/reporting.js reads them', () => {
  const mode = entry('mcp.report.mode');
  assert.equal(reporting('off')._MODE_EXPRESSION, '${' + mode.name + '=' + mode.def + '}', 'the default compiled in the expression');
  assert.deepEqual(Object.keys(plain(reporting('off')._ALLOWED_MODES)), mode.values);
  assert.equal(reporting(mode.def).resolveMode(), 'off', 'the default: no report without the consent of Tigo\'s feedback');
  assert.equal(reporting('sometimes').resolveMode(), 'off', 'an unknown value');
  for (const value of mode.values.filter(v => v !== 'off')) assert.equal(reporting(value).resolveMode(), value);
  assert.match(read('_c8oProject/sequences/tools_report_create.yaml'), /feedback\/inbox\//, 'the folder the description names');
});

function browserVerify() {
  const sandbox = { C8O: { mcpAuth: { authenticateRequest: () => ({ authenticated: true, scope: 'mcp:full' }) } } };
  for (const file of ['js/subagents.js', 'js/tools_browser_verify.js']) vm.runInNewContext(read(file), sandbox);
  return sandbox.C8O.browserVerify;
}

test('the design review: on unless set to false, as js/tools_browser_verify.js reads it', () => {
  const review = entry('convertigo.mcp.design.review');
  assert.match(read('js/tools_browser_verify.js'), new RegExp('var DESIGN_SYMBOL = "' + review.name.replace(/\./g, '\\.') + '";'));
  assert.match(read('js/tools_browser_verify.js'), /symbolsGetValue\(DESIGN_SYMBOL\)/);
  const api = browserVerify();
  // a call without pages is refused after the setting is read: the review would have run
  const run = value => {
    try {
      return api.run({ url: '', design: true }, { designSetting: () => value });
    } catch (error) {
      return { status: 'refused', reason: String(error.message) };
    }
  };
  for (const value of ['', review.def, 'TRUE', 'on']) {
    assert.equal(run(value).status, 'refused', JSON.stringify(value) + ': the review runs');
    assert.match(run(value).reason, /design needs url/);
  }
  for (const value of ['false', 'off', 'FALSE']) {
    const result = run(value);
    assert.equal(result.status, 'skipped', value + ': the review is off');
    assert.match(result.reason, new RegExp(review.name.replace(/\./g, '\\.') + '='));
  }
});

// Names under the prefixes of this project that its code names: quoted in js/ (constants of symbols and of properties),
// and ${…} in js/ and the YAML.
function namesReadByThisProject() {
  const names = new Set();
  const quoted = /["']((?:mcp|convertigo\.mcp)\.[A-Za-z0-9_.]+)["']/g;
  const compiled = /\$\{((?:mcp|convertigo\.mcp)\.[A-Za-z0-9_.]+?)(?:=[^}]*)?\}/g;
  for (const file of fs.readdirSync(path.join(root, 'js')).filter(f => f.endsWith('.js') && f !== 'symbols_catalog.js')) {
    const text = read('js/' + file);
    for (const m of text.matchAll(quoted)) names.add(m[1]);
    for (const m of text.matchAll(compiled)) names.add(m[1]);
  }
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).forEach(d => {
    if (d.isDirectory()) { walk(dir + '/' + d.name); return; }
    if (d.name.endsWith('.yaml')) for (const m of read(dir + '/' + d.name).matchAll(compiled)) names.add(m[1]);
  });
  walk('_c8oProject');
  return names;
}

test('every mcp. or convertigo.mcp. name the code reads is in the catalog or left out with a reason, and no entry is stale', () => {
  const readHere = namesReadByThisProject();
  const listed = new Set(symbols.map(s => s.name));
  const leftOut = plain(catalog.leftOut);
  for (const name of readHere) {
    assert.ok(listed.has(name) || Object.prototype.hasOwnProperty.call(leftOut, name), name + ' is read: add it to js/symbols_catalog.js or to its leftOut');
  }
  for (const s of symbols) {
    assert.ok(readHere.has(s.name), s.name + ' is read by lib_ConvertigoMCP');
    assert.ok(s.readers.includes('lib_ConvertigoMCP'), s.name + ' readers');
  }
  for (const [name, reason] of Object.entries(leftOut)) {
    assert.ok(readHere.has(name), name + ' is left out but no longer named by the code');
    assert.ok(!listed.has(name), name + ' is both listed and left out');
    assert.ok(reason.length > 20, name + ' says why');
  }
});
