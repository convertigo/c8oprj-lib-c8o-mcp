'use strict';
// js/project_source_sync.js: the check of project-source-sync on the files of a legacy-format project. The fixture is
// the Bonjour exercise project (its NGX application trimmed of its themes); the faults are the twelve of the reload
// survey of 04/12 (8.5.0 build 31124 and 8.4.7 build 30129), where the engine unloaded the project (1-4, 12) or
// reloaded it different from its files without an error (5, 7, 8, 9, 11). The engine's knowledge (classes,
// properties, parents) is a stand-in built from the fixture: the real one is proven on an engine.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');
const fixture = path.join(root, 'tests', 'fixtures', 'project-source-sync', 'Bonjour');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function load() {
  const sandbox = {};
  vm.runInNewContext(read('js/yaml_line_check.js'), sandbox);
  vm.runInNewContext(read('js/http_path.js'), sandbox);
  vm.runInNewContext(read('js/authoring_hints.js'), sandbox);
  vm.runInNewContext(read('js/project_source_sync.js'), sandbox);
  return sandbox.C8O;
}

// The fixture's files: {relativePath: text}, c8oProject.yaml under its real name.
function baseFiles() {
  const files = {};
  const walk = (dir, relative) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) {
        walk(full, relative + name + '/');
      } else {
        files[(relative + name).replace(/\.fixture$/, '')] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(fixture, '');
  return files;
}

const TYPES = { contextTimeout: 'java.lang.Integer', httpSessionTimeout: 'java.lang.Integer', port: 'java.lang.Integer', https: 'java.lang.Boolean' };

// The engine stand-in: the classes and properties the base uses (plus steps.SimpleStep), a SimpleStep refused under
// a transaction.
function envFrom(C8O, files) {
  const parsed = C8O.projectSourceSync.parseProject(rel => (rel in files ? files[rel] : null));
  const classes = { 'steps.SimpleStep': { props: { comment: 'java.lang.String', expression: 'java.lang.String' } } };
  const walk = bean => {
    const info = classes[bean.cls] || (classes[bean.cls] = { props: {} });
    for (const name of Object.keys(bean.props)) {
      info.props[name] = TYPES[name] || 'java.lang.String';
    }
    bean.children.forEach(walk);
  };
  walk(parsed.project);
  return current => ({
    classInfo: cls => classes[cls] || null,
    accepts: (parent, child) => (child === 'steps.SimpleStep' && /^transactions\./.test(parent) ? false : true),
    requestableExists: () => null,
    yamlFiles: () => Object.keys(current).filter(rel => rel.startsWith('_c8oProject/') && rel.endsWith('.yaml')).sort()
  });
}

// The whole check of the tool on files: the line grammar, then the rules ({errors, warnings}).
function checkFiles(C8O, files, env) {
  const errors = [];
  for (const rel of Object.keys(files).filter(r => r === 'c8oProject.yaml' || (r.startsWith('_c8oProject/') && r.endsWith('.yaml'))).sort()) {
    const exists = relative => ('_c8oProject/' + relative) in files;
    for (const e of C8O.yamlLineCheck.checkText(files[rel], exists)) {
      errors.push({ rule: 'SRC-LINE', file: rel, line: e.line, message: e.message });
    }
  }
  const warnings = [];
  const parsed = C8O.projectSourceSync.parseProject(rel => (rel in files ? files[rel] : null));
  for (const issue of C8O.projectSourceSync.check(parsed, env(files))) {
    // as run() does: the line grammar already names a missing 🗏 file
    if (issue.rule === 'SRC-MISSING-FILE' && errors.some(e => e.file === issue.file && e.line === issue.line)) {
      continue;
    }
    (issue.severity === 'error' ? errors : warnings).push(issue);
  }
  return { errors, warnings };
}

const SEQ = '_c8oProject/sequences/chercher.yaml';
const L_CALL = '↓CallGetUser [steps.TransactionStep-1796331493065]: ';
const L_COMMENT = '  comment: Appelle la transaction getUser avec le numero saisi';

function withChange(files, rel, before, after) {
  assert.ok(files[rel].includes(before), `${rel} has ${before}`);
  return { ...files, [rel]: files[rel].replace(before, after) };
}

const FAULTS = [
  ['1 trailing space lost', f => withChange(f, SEQ, L_CALL + '\n', L_CALL.trimEnd() + '\n'), { rule: 'SRC-LINE', file: SEQ, line: 2 }],
  ['2 tab', f => withChange(f, SEQ, L_COMMENT, '\t' + L_COMMENT.trimStart()), { rule: 'SRC-LINE', file: SEQ, line: 3 }],
  ['3 blank line', f => withChange(f, SEQ, L_CALL + '\n', L_CALL + '\n\n'), { rule: 'SRC-LINE', file: SEQ, line: 3 }],
  ['4 missing 🗏 file', f => { const g = { ...f }; delete g[SEQ]; return g; }, { rule: 'SRC-LINE', file: 'c8oProject.yaml', line: 10 }],
  ['5 unknown class', f => withChange(f, SEQ, '[steps.TransactionStep-', '[steps.TransactionStepX-'), { rule: 'SRC-UNKNOWN-CLASS', file: SEQ, line: 2 }],
  ['7 duplicate priority', f => withChange(f, SEQ, '[steps.XMLCopyStep-1796331518537]', '[steps.XMLCopyStep-1796331493065]'), { rule: 'SRC-DUPLICATE-PRIORITY', file: SEQ, line: 7 }],
  ['8 duplicate name', f => withChange(f, SEQ, '↓ExtractUser [', '↓CallGetUser ['), { rule: 'SRC-DUPLICATE-NAME', file: SEQ, line: 7 }],
  ['9 broken reference', f => withChange(f, SEQ, 'sourceTransaction: Bonjour.jsonplaceholder.getUser', 'sourceTransaction: Bonjour.jsonplaceholder.getUserX'), { rule: 'SRC-BROKEN-REFERENCE', file: SEQ, line: 4 }],
  ['11 unreadable number', f => withChange(f, 'c8oProject.yaml', 'contextTimeout: 59', 'contextTimeout: abc'), { rule: 'SRC-BAD-NUMBER', file: 'c8oProject.yaml', line: 4 }],
  ['12 child of the wrong type', f => withChange(f, '_c8oProject/connectors/jsonplaceholder.yaml', '↓numero [variables.RequestableHttpVariable-', '↓numero [steps.SimpleStep-'), { rule: 'SRC-WRONG-PARENT', file: '_c8oProject/connectors/jsonplaceholder.yaml', line: 9 }],
  ['broken step source', f => withChange(f, SEQ, '- ↑value: 1796331493065', '- ↑value: 1796331493099'), { rule: 'SRC-BROKEN-SOURCE', file: SEQ, line: 14 }]
];

test('the base project passes, with every bean and its lines', () => {
  const C8O = load();
  const files = baseFiles();
  const env = envFrom(C8O, files);
  const parsed = C8O.projectSourceSync.parseProject(rel => (rel in files ? files[rel] : null));
  assert.equal(parsed.project.name, 'Bonjour');
  assert.equal(parsed.version, '8.4.0.m006');
  const sequence = parsed.project.children.find(c => c.name === 'chercher');
  assert.equal(sequence.file, 'c8oProject.yaml');
  assert.equal(sequence.line, 10);
  assert.deepEqual(JSON.parse(JSON.stringify(sequence.children.map(c => [c.name, c.cls, c.priority, c.file, c.line]))), [
    ['CallGetUser', 'steps.TransactionStep', '1796331493065', SEQ, 2],
    ['ExtractUser', 'steps.XMLCopyStep', '1796331518537', SEQ, 7],
    ['numero', 'variables.RequestableVariable', '1796331452796', SEQ, 17]
  ]);
  assert.equal(parsed.project.props.contextTimeout.value, '59');
  assert.equal(parsed.project.props.contextTimeout.line, 4);
  const { errors, warnings } = checkFiles(C8O, files, env);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

for (const [title, apply, expected] of FAULTS) {
  test(`fault ${title}: refused with its file and line`, () => {
    const C8O = load();
    const base = baseFiles();
    const env = envFrom(C8O, base);
    const { errors } = checkFiles(C8O, apply(base), env);
    assert.ok(errors.length > 0, 'an error');
    assert.deepEqual({ rule: errors[0].rule, file: errors[0].file, line: errors[0].line }, expected, JSON.stringify(errors, null, 1));
  });
}

test('fault 2 tab: the line error only, no property read from it', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const { errors, warnings } = checkFiles(C8O, withChange(base, SEQ, L_COMMENT, '\t' + L_COMMENT.trimStart()), env);
  assert.deepEqual(errors.map(e => [e.rule, e.line]), [['SRC-LINE', 3]]);
  assert.deepEqual(warnings, []);
});

test('fault 6 unknown property: a warning, nothing refused', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const { errors, warnings } = checkFiles(C8O, withChange(base, SEQ, L_CALL + '\n', L_CALL + '\n  fooBarBaz: 1\n'), env);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings.map(w => [w.rule, w.file, w.line]), [['SRC-UNKNOWN-PROPERTY', SEQ, 3]]);
});

test('fault 10 quote not doubled in a | block: read as written, as the engine does', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const { errors, warnings } = checkFiles(C8O, withChange(base, '_c8oProject/mobilePages/Page.yaml', '"Justify": "plain:start"', '"Justify": "plain:l\'start"'), env);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

test('fault 12 also warns on the property its new class does not have', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const { warnings } = checkFiles(C8O, withChange(base, '_c8oProject/connectors/jsonplaceholder.yaml', '↓numero [variables.RequestableHttpVariable-', '↓numero [steps.SimpleStep-'), env);
  assert.deepEqual(warnings.map(w => [w.rule, w.line]), [['SRC-UNKNOWN-PROPERTY', 11]]);
});

test('a .yaml file nothing references is a warning', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const { errors, warnings } = checkFiles(C8O, { ...base, '_c8oProject/sequences/oublie.yaml': 'comment: forgotten\n' }, env);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings.map(w => [w.rule, w.file]), [['SRC-ORPHAN-FILE', '_c8oProject/sequences/oublie.yaml']]);
});

test('a name is unique per kind: a step and a variable may share one', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const { errors } = checkFiles(C8O, withChange(base, SEQ, '↓ExtractUser [', '↓numero ['), env);
  assert.deepEqual(errors, []);
});

test('a value with a ${symbol} or quotes is read as the engine reads it', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  assert.deepEqual(checkFiles(C8O, withChange(base, 'c8oProject.yaml', 'contextTimeout: 59', 'contextTimeout: ${timeout=59}'), env).errors, []);
  assert.deepEqual(checkFiles(C8O, withChange(base, 'c8oProject.yaml', 'contextTimeout: 59', "contextTimeout: '59'"), env).errors, []);
  assert.equal(checkFiles(C8O, withChange(base, '_c8oProject/connectors/jsonplaceholder.yaml', 'https: true', 'https: yes'), env).errors[0].rule, 'SRC-BAD-BOOLEAN');
});

test('a broken reference the loaded project already has is a warning: a placeholder set at run time, an old call', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const changed = withChange(base, SEQ, 'sourceTransaction: Bonjour.jsonplaceholder.getUser', 'sourceTransaction: Bonjour.jsonplaceholder.getUserX');
  const loadedWithIt = files => ({ ...env(files), memoryProperty: (qname, prop) => (qname === 'Bonjour.chercher.CallGetUser' && prop === 'sourceTransaction' ? 'Bonjour.jsonplaceholder.getUserX' : null) });
  const { errors, warnings } = checkFiles(C8O, changed, loadedWithIt);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings.map(w => [w.rule, w.line]), [['SRC-BROKEN-REFERENCE', 4]]);
  const loadedWithout = files => ({ ...env(files), memoryProperty: () => 'Bonjour.jsonplaceholder.getUser' });
  assert.equal(checkFiles(C8O, changed, loadedWithout).errors[0].rule, 'SRC-BROKEN-REFERENCE');
});

const PAGE = '_c8oProject/mobilePages/Page.yaml';
const L_PAGE_CALL = `beanData: '{"ionBean":"CallSequenceAction","requestable":"plain:Bonjour.chercher"}'`;

test('a page action that calls a sequence the project does not have is refused: the page builds, the call fails in the app', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const missing = checkFiles(C8O, withChange(base, PAGE, L_PAGE_CALL, L_PAGE_CALL.replace('Bonjour.chercher', 'Bonjour.seqGetUser')), env);
  assert.deepEqual(missing.errors.map(e => [e.rule, e.file, e.line]), [['SRC-BROKEN-REFERENCE', PAGE, 224]]);
  assert.match(missing.errors[0].message, /calls the sequence Bonjour\.seqGetUser, which does not exist/);
  // the QName of the Studio: the app asks for a sequence named "sq:chercher"
  const qname = checkFiles(C8O, withChange(base, PAGE, L_PAGE_CALL, L_PAGE_CALL.replace('Bonjour.chercher', 'Bonjour.sq:chercher')), env);
  assert.match(qname.errors[0].message, /write Bonjour\.chercher, not the QName/);
  // a | block, as the engine writes a long beanData
  const folded = `beanData: |\n          '{\n           "ionBean": "CallSequenceAction",\n           "requestable": "plain:Bonjour.nothere"\n          }'`;
  assert.deepEqual(checkFiles(C8O, withChange(base, PAGE, L_PAGE_CALL, folded), env).errors.map(e => [e.rule, e.line]), [['SRC-BROKEN-REFERENCE', 224]]);
  // another project the engine does not know, a script target: nothing to tell
  assert.deepEqual(checkFiles(C8O, withChange(base, PAGE, L_PAGE_CALL, L_PAGE_CALL.replace('Bonjour.chercher', 'lib_Other.seq')), env).errors, []);
  assert.deepEqual(checkFiles(C8O, withChange(base, PAGE, L_PAGE_CALL, L_PAGE_CALL.replace('plain:Bonjour.chercher', 'script:page.target')), env).errors, []);
});

test('a page action whose missing sequence the loaded project already calls is a warning', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const changed = withChange(base, PAGE, L_PAGE_CALL, L_PAGE_CALL.replace('Bonjour.chercher', 'Bonjour.seqGetUser'));
  const loaded = target => files => ({ ...env(files), memoryProperty: (qname, prop) => (/\.CallChercher$/.test(qname) && prop === 'beanData' ? `{"ionBean":"CallSequenceAction","requestable":"plain:${target}"}` : null) });
  const kept = checkFiles(C8O, changed, loaded('Bonjour.seqGetUser'));
  assert.deepEqual(kept.errors, []);
  assert.deepEqual(kept.warnings.map(w => [w.rule, w.line]), [['SRC-BROKEN-REFERENCE', 224]]);
  assert.equal(checkFiles(C8O, changed, loaded('Bonjour.chercher')).errors[0].rule, 'SRC-BROKEN-REFERENCE');
  // the engine's unshrunk beanData names the bean 'name' and holds requestable as {mode, value}
  const engineForm = target => files => ({ ...env(files), memoryProperty: (qname, prop) => (/\.CallChercher$/.test(qname) && prop === 'beanData'
    ? JSON.stringify({ name: 'CallSequenceAction', properties: { requestable: { name: 'requestable', mode: 'plain', value: target } } }) : null) });
  assert.deepEqual(checkFiles(C8O, changed, engineForm('Bonjour.seqGetUser')).errors, []);
  assert.equal(checkFiles(C8O, changed, engineForm('Bonjour.chercher')).errors[0].rule, 'SRC-BROKEN-REFERENCE');
});

// e4r-A-cli (07/12): quotes escaped on a MobileSmartSourceType line were accepted by the sync and the lint, and the page
// compiled an empty {{}}; 19 requests went into finding it. A source: binding must be JSON where it is written.
test('a smart value between double quotes is refused at its line, single quotes are read', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const page = base[PAGE].split('\n');
  const line = page.find(l => l.includes('MobileSmartSourceType: source:') && l.includes('?.numero'));
  const text = quoted => line.replace(/MobileSmartSourceType: .*$/, 'MobileSmartSourceType: ' + quoted);
  const r = checkFiles(C8O, withChange(base, PAGE, line, text('"plain:Delete l\'item"')), env);
  assert.deepEqual(r.errors.map(e => [e.rule, e.file, e.line]), [['SRC-DOUBLE-QUOTED', PAGE, page.indexOf(line) + 1]]);
  assert.match(r.errors[0].message, /between double quotes.*single quotes, each apostrophe inside doubled/);
  // the loaded project already has it: the engine holds an empty plain text there, and another edit is not refused
  const known = current => ({ ...env(current), memoryProperty: () => 'plain:' });
  const loaded = checkFiles(C8O, withChange(base, PAGE, line, text('"plain:Delete l\'item"')), known);
  assert.deepEqual([loaded.errors.map(e => e.rule), loaded.warnings.filter(w => w.rule === 'SRC-DOUBLE-QUOTED').length], [[], 1]);
  for (const right of ["'plain:Delete l''item'", 'plain:Delete', "'script:local?.a ? \"x\" : \"y\"'", 'script:"x" + local?.a']) {
    assert.deepEqual(checkFiles(C8O, withChange(base, PAGE, line, text(right)), env).errors, []);
  }
});

test('a source: binding that is not JSON is refused at its line, on a MobileSmartSourceType line or in a beanData', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const page = base[PAGE].split('\n');
  const line = page.find(l => l.includes('MobileSmartSourceType: source:') && l.includes('?.numero'));
  const at = page.indexOf(line) + 1;
  // the form an agent copied from a beanData: \" on a line where the engine reads the JSON as written
  const escaped = line.replace(/source:(.*)$/, (m, json) => 'source:' + json.replace(/"/g, '\\"'));
  let r = checkFiles(C8O, withChange(base, PAGE, line, escaped), env);
  assert.deepEqual(r.errors.map(e => [e.rule, e.file, e.line]), [['SRC-BAD-SOURCE', PAGE, at]]);
  assert.match(r.errors[0].message, /is not strict JSON .*an empty \{\{\}\}.*On a MobileSmartSourceType line its JSON is written as is: no backslash before its quotes\.$/);
  assert.doesNotMatch(r.errors[0].message, /"/);
  // in a beanData, the escaped form is the right one; a broken JSON there is refused at the line of its key
  const binding = page.find(l => l.includes('"DoubleBinding": "source:'));
  r = checkFiles(C8O, withChange(base, PAGE, binding, binding.replace('\\"filter\\":', '\\"filter:')), env);
  assert.deepEqual(r.errors.map(e => [e.rule, e.line]), [['SRC-BAD-SOURCE', page.indexOf(binding) + 1]]);
  assert.match(r.errors[0].message, /^The source: binding 'DoubleBinding' in the beanData of .*each of its quotes has a backslash before it\.$/);
  // a beanData that is not JSON at all is refused at its line
  r = checkFiles(C8O, withChange(base, PAGE, L_PAGE_CALL, L_PAGE_CALL.replace('"ionBean":', '"ionBean":,')), env);
  assert.deepEqual(r.errors.map(e => e.rule), ['SRC-BAD-BEANDATA']);
  assert.equal(r.errors[0].line, page.findIndex(l => l.includes(L_PAGE_CALL)) + 1);
  // the mirror mistake: a source: written as is inside a beanData is pointed at its own line, not at the block's
  const unescaped = binding.replace(/\\"/g, '"');
  r = checkFiles(C8O, withChange(base, PAGE, binding, unescaped), env);
  assert.deepEqual(r.errors.map(e => [e.rule, e.line]), [['SRC-BAD-BEANDATA', page.indexOf(binding) + 1]]);
  assert.match(r.errors[0].message, /This line has a source: whose quotes have no backslash before them\./);
  // the key's own line, not a line whose value names the key (Fable, 07/12)
  const control = page[page.indexOf(binding) - 1];
  r = checkFiles(C8O, withChange(withChange(base, PAGE, control, control.replace(/"plain:[^"]*"/, '"DoubleBinding"')), PAGE, binding,
    binding.replace('\\"filter\\":', '\\"filter:')), env);
  assert.deepEqual(r.errors.map(e => [e.rule, e.line]), [['SRC-BAD-SOURCE', page.indexOf(binding) + 1]]);
  // a beanData that parses to something else than an object is refused; an empty source: is the engine's {}; the mode
  // is read whatever its case
  r = checkFiles(C8O, withChange(base, PAGE, L_PAGE_CALL, "beanData: 'null'"), env);
  assert.deepEqual(r.errors.map(e => e.rule), ['SRC-BAD-BEANDATA']);
  assert.deepEqual(checkFiles(C8O, withChange(base, PAGE, line, line.replace(/source:.*$/, 'source:')), env).errors, []);
  assert.deepEqual(checkFiles(C8O, withChange(base, PAGE, line, line.replace(/source:.*$/, 'Source:{bad')), env).errors.map(e => e.rule), ['SRC-BAD-SOURCE']);
  // plain: and script: values are not JSON, and the base page (both forms, right) passes
  assert.deepEqual(checkFiles(C8O, withChange(base, PAGE, line, line.replace(/source:.*$/, 'script:local?.numero')), env).errors, []);
  assert.deepEqual(checkFiles(C8O, base, env).errors, []);
});

// a beanData written with a backslash before each quote, as an agent that reads tool output JSON-encoded writes it
// (e4r2-A-cli, 07/12): named for what it is, the first time in full, then in short
test('a beanData whose quotes all have a backslash is named for it, at its first escaped line', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const page = base[PAGE].split('\n');
  const escape = l => l.replace(/^(\s*)(.*)$/, (m, indent, body) => indent + JSON.stringify(body).slice(1, -1));
  const start = page.findIndex(l => l.includes('"ionBean": "Input"'));
  const end = page.findIndex((l, i) => i > start && l.trim() === "}'");
  const block = page.slice(start, end).join('\n');
  let files = withChange(base, PAGE, block, page.slice(start, end).map(escape).join('\n'));
  files = withChange(files, PAGE, L_PAGE_CALL, "beanData: '" + JSON.stringify(L_PAGE_CALL.slice(11, -1)).slice(1, -1) + "'");
  const r = checkFiles(C8O, files, env);
  assert.deepEqual(r.errors.map(e => e.rule), ['SRC-BAD-BEANDATA', 'SRC-BAD-BEANDATA']);
  const [first, second] = r.errors.slice().sort((a, b) => a.line - b.line);
  const callLine = page.findIndex(l => l.includes(L_PAGE_CALL)) + 1;
  const inputFirst = start + 1 < callLine;
  const [input, call] = inputFirst ? [first, second] : [second, first];
  assert.equal(input.line, start + 1);
  assert.equal(call.line, callLine);
  const full = inputFirst ? input : call, short = inputFirst ? call : input;
  assert.match(full.message, /^The beanData of .* has a backslash before each of its quotes \(\d+ on this line\), so it is not JSON .*remove these backslashes\. Only a quote inside a source: value keeps one\.$/);
  assert.match(input.message, /\(4 on this line\)/); // "ionBean": "Input",
  assert.match(call.message, /\(8 on this line\)/);
  assert.match(short.message, /^The beanData of .*: the same fault, a backslash before each of its quotes \(\d+ on this line\): remove them\.$/);
  assert.doesNotMatch(full.message + short.message, /line break/);
  // the whole block JSON-encoded on one line: its line breaks are \n escapes, named too
  assert.equal(page[start - 2].trim(), 'beanData: |');
  const text = page.slice(start - 1, end + 1).join('\n').replace(/^\s*'|'\s*$/g, '');
  const oneLine = withChange(base, PAGE, page.slice(start - 2, end + 1).join('\n'), "    beanData: '" + JSON.stringify(text).slice(1, -1) + "'");
  const nl = checkFiles(C8O, oneLine, env).errors;
  assert.deepEqual(nl.map(e => e.rule), ['SRC-BAD-BEANDATA']);
  assert.match(nl[0].message, /Each \\n on it stands for a line break: remove it too\.$/);
  // a beanData that is broken in another way keeps its own message
  const other = checkFiles(C8O, withChange(base, PAGE, L_PAGE_CALL, L_PAGE_CALL.replace('"ionBean":', '"ionBean":,')), env);
  assert.match(other.errors[0].message, /is not a JSON object/);
});

// a new sequence whose steps write nothing to the answer runs and answers empty (e5-2-A-mcp, 07/12): a warning, for a
// sequence the loaded project does not have yet only (a redirect or a sub-sequence is silent on purpose)
test('a new sequence that answers nothing is a warning, from the output of its steps and their class defaults', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const DEFAULTS = { 'steps.TransactionStep': { output: 'false' }, 'steps.XMLCopyStep': { output: 'true' }, 'steps.JsonToXmlStep': { output: 'true' } };
  // the loaded project has the project bean, and the sequence when loaded is set; projectLoaded false: nothing loaded
  const engine = (loaded, defaults = DEFAULTS, projectLoaded = true) => current => {
    const e = env(current);
    return { ...e, memoryProperty: qname => (qname === 'Bonjour' ? (projectLoaded ? 'Bonjour' : null) : loaded),
      classInfo: cls => (e.classInfo(cls) || defaults[cls] ? { props: {}, ...e.classInfo(cls), defaults: defaults[cls] || {} } : null) };
  };
  const silent = r => r.warnings.filter(w => w.rule === 'SRC-SILENT-SEQUENCE').map(w => [w.file, w.line]);
  const at = ['c8oProject.yaml', base['c8oProject.yaml'].split('\n').findIndex(l => l.includes('↓chercher [')) + 1];
  const quiet = withChange(base, SEQ, "  comment: Expose l'objet", "  output: false\n  comment: Expose l'objet");
  const disabled = withChange(base, SEQ, "  comment: Expose l'objet", "  isEnabled: false\n  comment: Expose l'objet");
  // the XMLCopyStep writes by its class default; with output: false or disabled, nothing does
  assert.deepEqual(silent(checkFiles(C8O, base, engine(null))), []);
  assert.deepEqual(silent(checkFiles(C8O, quiet, engine(null))), [at]);
  const r = checkFiles(C8O, disabled, engine(null));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(silent(r), [at]);
  assert.match(r.warnings.find(w => w.rule === 'SRC-SILENT-SEQUENCE').message, /^The sequence Bonjour\.chercher answers nothing: none of its steps writes to the response/);
  // the call whose answer it returns, set to output: true
  assert.deepEqual(silent(checkFiles(C8O, withChange(quiet, SEQ, '  sourceTransaction:', '  output: true\n  sourceTransaction:'), engine(null))), []);
  // a sequence the loaded project has, a step whose default is unknown, a file-only check: no warning
  assert.deepEqual(silent(checkFiles(C8O, quiet, engine('chercher'))), []);
  assert.deepEqual(silent(checkFiles(C8O, quiet, engine(null, { 'steps.XMLCopyStep': { output: 'true' } }))), []);
  assert.deepEqual(silent(checkFiles(C8O, quiet, env)), []);
  // a project the engine has not loaded (a failed reload unloads it): every sequence would look new, no warning
  assert.deepEqual(silent(checkFiles(C8O, quiet, engine(null, DEFAULTS, false))), []);
  // an output step under a disabled step runs no more than its parent; under an enabled one it writes
  const child = "  ↓Out [steps.JsonToXmlStep-1796331599999]: \n    comment: the answer\n↓numero [variables.RequestableVariable-";
  const under = f => withChange(f, SEQ, '↓numero [variables.RequestableVariable-', child);
  assert.deepEqual(silent(checkFiles(C8O, under(disabled), engine(null))), [at]);
  assert.deepEqual(silent(checkFiles(C8O, under(quiet), engine(null))), []);
});

// a call variable its HTTP transaction does not have: the transaction builds its URL and request from its own
// variables, the value fills none of them (e8-8-A-cli, 07/12: step variable numero, transaction variable id, an
// unresolved subDir, an empty answer). Only what the edit brings: an old mismatch of the loaded project is not reported
test('a step variable its HTTP transaction does not have is a warning when the edit brings it', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const CONN = '_c8oProject/connectors/jsonplaceholder.yaml';
  // the loaded project: a version of the files, its objects by QName (name) and their properties
  const beansOf = files => {
    const out = new Map();
    const walk = (bean, prefix) => { const q = prefix ? prefix + '.' + bean.name : bean.name; out.set(q, bean); bean.children.forEach(c => walk(c, q)); };
    walk(C8O.projectSourceSync.parseProject(rel => (rel in files ? files[rel] : null)).project, '');
    return out;
  };
  const engine = (loaded, envOf = env) => current => ({ ...envOf(current), memoryProperty: (q, prop) => {
    const bean = loaded ? beansOf(loaded).get(q) : null;
    return !bean ? null : prop === 'name' ? bean.name : bean.props[prop] ? String(bean.props[prop].value).trim() : null;
  } });
  const unknown = r => r.warnings.filter(w => w.rule === 'SRC-UNKNOWN-STEP-VARIABLE');
  const lineOf = (files, rel, text) => [rel, files[rel].split('\n').findIndex(l => l.includes(text)) + 1];
  const passes = r => unknown(r).map(w => w.message.match(/^([\w.]+) passes (\w+) to the transaction ([\w.]+), .*own variables \(([\w, ]+)\)/).slice(1));
  assert.deepEqual(unknown(checkFiles(C8O, base, engine(base))), []);
  // the edit names the step variable id, the transaction has numero
  const renamed = withChange(base, SEQ, '↓numero [variables.StepVariable-', '↓id [variables.StepVariable-');
  let r = checkFiles(C8O, renamed, engine(base));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(unknown(r).map(w => [w.file, w.line]), [lineOf(renamed, SEQ, '↓id [variables.StepVariable-')]);
  assert.equal(unknown(r)[0].message, 'Bonjour.chercher.CallGetUser passes id to the transaction Bonjour.jsonplaceholder.getUser, which has no variable of that name: ' +
    'the transaction builds its URL and request from its own variables (numero), and this value fills none of them. Name the step variable after the variable it fills.');
  // the e8-8 shape: sequence and transaction written in the same edit (the project loaded without them)
  const target = withChange(withChange(base, CONN, '↓numero [variables.RequestableHttpVariable-', '↓id [variables.RequestableHttpVariable-'), CONN, 'subDir: /users/{numero}', 'subDir: /users/{id}');
  const empty = { 'c8oProject.yaml': base['c8oProject.yaml'].split('\n').filter(l => !/^  ↓/.test(l) && !/^    /.test(l)).join('\n') };
  assert.deepEqual(passes(checkFiles(C8O, target, engine(empty))), [['Bonjour.chercher.CallGetUser', 'numero', 'Bonjour.jsonplaceholder.getUser', 'id']]);
  // the edit renames the variable of the transaction: the old step variable now fills nothing
  assert.equal(unknown(checkFiles(C8O, target, engine(base))).length, 1);
  // the edit points the old step to another transaction, which has another variable
  const two = withChange(base, CONN, '↓getUser [transactions.JsonHttpTransaction]: ', '↓getById [transactions.JsonHttpTransaction]: \n  subDir: /users/{id}\n  ↓id [variables.RequestableHttpVariable-1796331599995]: \n↓ping [transactions.JsonHttpTransaction]: \n  subDir: /ping\n↓getUser [transactions.JsonHttpTransaction]: ');
  const redirected = withChange(two, SEQ, 'Bonjour.jsonplaceholder.getUser', 'Bonjour.jsonplaceholder.getById');
  assert.deepEqual(passes(checkFiles(C8O, redirected, engine(two, envFrom(C8O, two)))), [['Bonjour.chercher.CallGetUser', 'numero', 'Bonjour.jsonplaceholder.getById', 'id']]);
  // a transaction without variables
  const ping = withChange(two, SEQ, 'Bonjour.jsonplaceholder.getUser', 'Bonjour.jsonplaceholder.ping');
  assert.deepEqual(passes(checkFiles(C8O, ping, engine(two, envFrom(C8O, two)))), [['Bonjour.chercher.CallGetUser', 'numero', 'Bonjour.jsonplaceholder.ping', 'none']]);
  // a call under another step: found, and an old mismatch there is not reported either
  const nest = files => {
    const t = files[SEQ], i = t.indexOf('↓CallGetUser ['), j = t.indexOf('↓ExtractUser [');
    const block = t.slice(i, j).split('\n').map(l => (l ? '  ' + l : l)).join('\n');
    return { ...files, [SEQ]: t.slice(0, i) + '↓Block [steps.BlockStep-1796331599996]: \n' + block + t.slice(j) };
  };
  const nested = nest(renamed);
  assert.deepEqual(passes(checkFiles(C8O, nested, engine(nest(base), envFrom(C8O, nested)))), [['Bonjour.chercher.Block.CallGetUser', 'id', 'Bonjour.jsonplaceholder.getUser', 'numero']]);
  assert.deepEqual(unknown(checkFiles(C8O, nested, engine(nested, envFrom(C8O, nested)))), []);
  // an old mismatch the loaded project already has: not reported
  assert.deepEqual(unknown(checkFiles(C8O, renamed, engine(renamed))), []);
  assert.deepEqual(unknown(checkFiles(C8O, target, engine(target))), []);
  // no loaded project (a failed reload unloads it) or a check on the files only: nothing
  assert.deepEqual(unknown(checkFiles(C8O, renamed, engine(null))), []);
  assert.deepEqual(unknown(checkFiles(C8O, renamed, env)), []);
  // an engine parameter (__header_...) is not a variable of the transaction
  const header = withChange(base, SEQ, '    comment: Reprend la variable publique numero\n', '    comment: Reprend la variable publique numero\n  ↓__header_Accept [variables.StepVariable-1796331599994]: \n');
  assert.deepEqual(unknown(checkFiles(C8O, header, engine(base, envFrom(C8O, header)))), []);
  // a SqlTransaction reads any {x} of its query from the values it receives
  assert.deepEqual(unknown(checkFiles(C8O, withChange(base, SEQ, 'Bonjour.jsonplaceholder.getUser', 'Bonjour.void.void'), engine(base))), []);
  // a sequence call: the called sequence puts every value it receives in its scope, where its steps find it
  const call = withChange(base, SEQ, '↓ExtractUser [', '↓Again [steps.SequenceStep-1796331599991]: \n  sourceSequence: Bonjour.chercher\n  ↓ville [variables.StepVariable-1796331599993]: \n↓ExtractUser [');
  assert.deepEqual(unknown(checkFiles(C8O, call, engine(base, envFrom(C8O, call)))), []);
  // a transaction of another project, or a missing one (already a broken reference): nothing more
  assert.deepEqual(unknown(checkFiles(C8O, withChange(renamed, SEQ, 'Bonjour.jsonplaceholder.getUser', 'Other.jsonplaceholder.getUser'), engine(base))), []);
  r = checkFiles(C8O, withChange(renamed, SEQ, 'Bonjour.jsonplaceholder.getUser', 'Bonjour.jsonplaceholder.getUsers'), engine(base));
  assert.deepEqual(unknown(r), []);
  assert.ok(r.errors.concat(r.warnings).some(i => i.rule === 'SRC-BROKEN-REFERENCE'));
});

// two slips the engine accepts: a text that shows two apostrophes, a password variable with no log mask. Warnings only,
// for what the edit brings
test('a doubled apostrophe in a shown text and a password variable with no log mask are warnings', () => {
  const C8O = load();
  const base = baseFiles();
  const memory = values => current => ({ ...envFrom(C8O, current)(current), memoryProperty: (q, prop) => (values[q + '.' + prop] ?? null) });
  const only = (r, rule) => { assert.deepEqual(r.errors.filter(e => e.rule === rule), [], 'never an error'); return r.warnings.filter(w => w.rule === rule); };

  const password = (name, lines) => withChange(base, SEQ, L_CALL + '\n', `↓${name} [variables.RequestableVariable-1796331400001]: \n${lines}` + L_CALL + '\n');
  const logged = (name, lines, values) => only(checkFiles(C8O, password(name, lines), memory(values || {})), 'SRC-PASSWORD-VISIBILITY');
  const found = logged('motDePasse', '  comment: the password\n');
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].file, found[0].line], [SEQ, 2]);
  assert.match(found[0].message, /^The variable Bonjour\.\w+\.motDePasse carries a password: set its visibility to 15 to mask it/);
  ['mot_de_passe', 'nouveauMotDePasse', 'motpasse', 'mdp', 'userMdp', 'Kennwort', 'passcode', 'contraseña', 'ancienMdp2', 'mots_de_passe'].forEach(name => assert.equal(C8O.authoringHints.unmaskedPassword(name, 0), true, name));
  // bit 1 masks, whatever the others are; 2 masks in the Studio only
  ['15', '-1', '1', '3'].forEach(v => assert.deepEqual(logged('motDePasse', `  visibility: ${v}\n`), [], v));
  assert.equal(logged('motDePasse', '  visibility: 2\n').length, 1);
  // the variables of a transaction too, of one or several values; not those a step gives
  for (const [cls, n] of [['RequestableHttpVariable', 1], ['RequestableMultiValuedVariable', 1], ['RequestableHttpMultiValuedVariable', 1], ['StepVariable', 0]]) {
    const files = password('motDePasse', '  comment: the password\n');
    files[SEQ] = files[SEQ].replace('motDePasse [variables.RequestableVariable-', `motDePasse [variables.${cls}-`);
    assert.equal(only(checkFiles(C8O, files, memory({})), 'SRC-PASSWORD-VISIBILITY').length, n, cls);
  }
  // names the engine masks by itself, a flag or a date about a password, other words
  ['password', 'userPwd', 'api_token', 'clientSecret', 'motDePasseExpire', 'date', 'passage', 'compass', 'motDePasseOublie', 'motDePasseOublié', 'dateMotDePasse', 'expirationMdp', 'longueurMotDePasse',
    'hasMdp', 'nbMotDePasse', 'resetMdp', 'code', 'login'].forEach(name =>
    assert.equal(C8O.authoringHints.unmaskedPassword(name, 0), false, name));
  // the loaded project already has it as it is: nothing at each sync
  const q = found[0].message.split(' ')[2];
  assert.deepEqual(logged('motDePasse', '  comment: the password\n', { [q + '.visibility']: '0' }), []);

  const text = value => withChange(base, SEQ, L_CALL + '\n', `↓Shown [ngx.components.UIText-1796331400002]: \n  textValue: \n    - ↑xmlizable: \n      - ↑classname: com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType\n      - MobileSmartSourceType: ${value}\n` + L_CALL + '\n');
  const shown = value => only(checkFiles(C8O, text(value), memory({})), 'SRC-DOUBLED-APOSTROPHE');
  assert.equal(shown("plain:Supprimer l''annonce").length, 1);
  assert.match(shown("plain:Supprimer l''annonce")[0].message, /shows two apostrophes: l''annonce\./);
  // one apostrophe, the escape of a value between single quotes, an empty text in a script
  ["plain:Supprimer l'annonce", "'plain:Supprimer l''annonce'", "script:x === '' ? 'a' : b", "plain:a '' b", "script:l''annonce"].forEach(v => assert.deepEqual(shown(v), [], v));
});

// the URL of an HTTP transaction joins the root path of its connector and its sub path: // sends an HTTPS request to
// another path (e9-A-cli, 08/12: baseDir left to its default /, subDir /users/{num}, GET /1 answered {} in 404, an empty
// answer with no error). Only what the edit brings: a // the loaded project already has is not reported
test('a root path ending with / and a sub path starting with / are a warning when the edit brings them', () => {
  const C8O = load();
  const base = baseFiles();
  const CONN = '_c8oProject/connectors/jsonplaceholder.yaml';
  const DEFAULTS = { 'connectors.HttpConnector': { baseDir: '/' }, 'connectors.ProxyHttpConnector': { baseDir: '/' }, 'transactions.JsonHttpTransaction': { subDir: '' } };
  const unquote = v => (/^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v);
  // the loaded project: its objects by QName, a property left out of the files being its class default
  const beansOf = files => {
    const out = new Map();
    const walk = (bean, prefix) => { const q = prefix ? prefix + '.' + bean.name : bean.name; out.set(q, bean); bean.children.forEach(c => walk(c, q)); };
    walk(C8O.projectSourceSync.parseProject(rel => (rel in files ? files[rel] : null)).project, '');
    return out;
  };
  const engine = loaded => current => {
    const e = envFrom(C8O, current)(current);
    return { ...e,
      classInfo: cls => (e.classInfo(cls) ? { ...e.classInfo(cls), defaults: DEFAULTS[cls] || {} } : null),
      memoryProperty: (q, prop) => {
        const bean = loaded ? beansOf(loaded).get(q) : null;
        if (!bean) return null;
        if (prop === 'name') return bean.name;
        return bean.props[prop] ? unquote(String(bean.props[prop].value).trim()) : (DEFAULTS[bean.cls] || {})[prop] ?? null;
      } };
  };
  const slash = r => r.warnings.filter(w => w.rule === 'SRC-DOUBLE-SLASH');
  const subDirLine = files => [CONN, files[CONN].split('\n').findIndex(l => l.includes('subDir:')) + 1];
  assert.deepEqual(slash(checkFiles(C8O, base, engine(base))), []);
  // the e9 shape: no baseDir line (its default /), written over the loaded baseDir ''
  const e9 = withChange(base, CONN, "baseDir: ''\n", '');
  let r = checkFiles(C8O, e9, engine(base));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(slash(r).map(w => [w.file, w.line]), [subDirLine(e9)]);
  assert.equal(slash(r)[0].message, "Bonjour.jsonplaceholder.getUser: baseDir '/' of Bonjour.jsonplaceholder (its default value) and subDir '/users/{numero}' " +
    "join as '//users/{numero}': over HTTPS the request goes to another path. Remove one of the two /.");
  // the connector and its transaction written in the same edit (the project loaded without them)
  const empty = { 'c8oProject.yaml': base['c8oProject.yaml'].split('\n').filter(l => !/^  ↓/.test(l) && !/^    /.test(l)).join('\n') };
  assert.equal(slash(checkFiles(C8O, e9, engine(empty))).length, 1);
  // a root path of its own that ends with /: further in than the start, the request path keeps the double / over HTTPS too
  const api = withChange(base, CONN, "baseDir: ''", 'baseDir: /api/');
  assert.equal(slash(checkFiles(C8O, api, engine(base)))[0].message, "Bonjour.jsonplaceholder.getUser: baseDir '/api/' of Bonjour.jsonplaceholder and subDir '/users/{numero}' " +
    "join as '/api//users/{numero}': the request path keeps the double /. Remove one of the two /.");
  // a ProxyHttpConnector builds its URL the same way
  const proxy = withChange(e9, 'c8oProject.yaml', '[connectors.HttpConnector]', '[connectors.ProxyHttpConnector]');
  assert.equal(slash(checkFiles(C8O, proxy, engine(base))).length, 1);
  // a symbol: the engine holds the value resolved, the file does not (an old one would look new at every sync); nothing
  // is said either way
  const symbol = withChange(base, CONN, "baseDir: ''", 'baseDir: ${api.root}/');
  assert.deepEqual(slash(checkFiles(C8O, symbol, engine(base))), []);
  assert.deepEqual(slash(checkFiles(C8O, withChange(symbol, CONN, 'subDir: /users/{numero}', 'subDir: ${api.users}'), engine(base))), []);
  // the sub path written under a loaded connector that already has the default /
  const sub = withChange(e9, CONN, 'subDir: /users/{numero}', 'subDir: /people/{numero}');
  assert.deepEqual(slash(checkFiles(C8O, sub, engine(e9))).map(w => [w.file, w.line]), [subDirLine(sub)]);
  // one of the two / removed, or a whole URL in the sub path: nothing
  assert.deepEqual(slash(checkFiles(C8O, withChange(e9, CONN, 'subDir: /users/{numero}', 'subDir: users/{numero}'), engine(base))), []);
  assert.deepEqual(slash(checkFiles(C8O, withChange(api, CONN, 'baseDir: /api/', 'baseDir: /api'), engine(base))), []);
  assert.deepEqual(slash(checkFiles(C8O, withChange(e9, CONN, 'subDir: /users/{numero}', 'subDir: https://jsonplaceholder.typicode.com/users/{numero}'), engine(base))), []);
  // a // the loaded project already has: not reported
  assert.deepEqual(slash(checkFiles(C8O, e9, engine(e9))), []);
  assert.deepEqual(slash(checkFiles(C8O, api, engine(api))), []);
  // no loaded project (a failed reload unloads it) or a check on the files only: nothing
  assert.deepEqual(slash(checkFiles(C8O, e9, engine(null))), []);
  assert.deepEqual(slash(checkFiles(C8O, e9, envFrom(C8O, e9))), []);
});

// an old broken binding the loaded project already has (a library page shipped with one, 07/12): the reload keeps it
// as today, a warning; the same fault written by the edit is an error
test('a broken source: binding the loaded project already has is a warning, a new one an error', () => {
  const C8O = load();
  const base = baseFiles();
  const page = base[PAGE].split('\n');
  const line = page.find(l => l.includes('MobileSmartSourceType: source:') && l.includes('?.numero'));
  const broken = line.replace(/\}$/, '');
  const value = broken.replace(/^.*MobileSmartSourceType: /, '');
  const files = withChange(base, PAGE, line, broken);
  const env = envFrom(C8O, base);
  const loaded = v => current => ({ ...env(current), memoryProperty: () => v });
  const kept = checkFiles(C8O, files, loaded(value));
  assert.deepEqual(kept.errors, []);
  assert.deepEqual(kept.warnings.map(w => [w.rule, w.line]), [['SRC-BAD-SOURCE', page.indexOf(line) + 1]]);
  assert.match(kept.warnings[0].message, /The loaded project already has it: left as it is\.$/);
  assert.equal(checkFiles(C8O, files, loaded(line.replace(/^.*MobileSmartSourceType: /, ''))).errors[0].rule, 'SRC-BAD-SOURCE');
  // read as the engine reads it: the mode in any case, the ends trimmed
  assert.deepEqual(checkFiles(C8O, withChange(base, PAGE, line, broken.replace('source:', 'Source:') + ' '), loaded(value)).errors, []);
  // in a beanData, the loaded value of the same key decides
  const binding = page.find(l => l.includes('"DoubleBinding": "source:'));
  const bad = withChange(base, PAGE, binding, binding.replace('\\"filter\\":', '\\"filter:'));
  const member = JSON.parse('{' + bad[PAGE].split('\n').find(l => l.includes('"DoubleBinding": "source:')).trim().replace(/,$/, '') + '}').DoubleBinding;
  // the engine unshrinks a beanData on load (BeansDefaultValues): its members are {mode, value}
  const unshrunk = v => JSON.stringify({ name: 'Input', properties: { DoubleBinding: { name: 'DoubleBinding', mode: v.split(':')[0], value: v.substring(v.indexOf(':') + 1) }, Label: { name: 'Label', mode: 'plain', value: false } } });
  const withBean = v => current => ({ ...env(current), memoryProperty: (qname, prop) => (prop === 'beanData' ? unshrunk(v) : null) });
  assert.deepEqual(checkFiles(C8O, bad, withBean(member)).errors, []);
  assert.equal(checkFiles(C8O, bad, withBean('source:{}')).errors[0].rule, 'SRC-BAD-SOURCE');
});

test('a priority used twice outside the steps is a warning: test cases copied with their priority are common', () => {
  const C8O = load();
  const base = baseFiles();
  const env = envFrom(C8O, base);
  const { errors, warnings } = checkFiles(C8O, withChange(base, SEQ, '[variables.RequestableVariable-1796331452796]', '[variables.RequestableVariable-1796331493065]'), env);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings.map(w => [w.rule, w.line]), [['SRC-DUPLICATE-PRIORITY', 17]]);
});

test('compare names the changed, added and removed files', () => {
  const C8O = load();
  const out = C8O.projectSourceSync.compare({ a: '1', b: '2', c: '3' }, { a: '1', b: '9', d: '4' });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { changed: ['b'], added: ['d'], removed: ['c'] });
  assert.deepEqual(JSON.parse(JSON.stringify(C8O.projectSourceSync.compare(null, { a: '1' }))), { changed: [], added: ['a'], removed: [] });
});

test('the sequence runs the check, never on the MCP project itself, and is listed in the project', () => {
  const sequence = read('_c8oProject/sequences/tools_project_source_sync.yaml');
  assert.match(sequence, /include\("js\/yaml_line_check\.js"\);\n\s+include\("js\/project_source_sync\.js"\);/);
  assert.match(sequence, /C8O\.projectSourceSync\.run\(sourceSyncName, \{/);
  assert.match(sequence, /status: "forbidden"/);
  assert.match(sequence, /if \(!sourceSyncDryRun && context && context\.project && sourceSyncName === String\(context\.project\.getName\(\)\)\) \{/);
  assert.match(read('c8oProject.yaml'), /↓tools_project_source_sync \[sequences\.GenericSequence\]: 🗏 sequences\/tools_project_source_sync\.yaml\n/);
});

// A project folder an agent writes from nothing: a server loads it by its name, but the Studio reloads only the projects
// of its explorer (a null tree object for this one, then a null pointer, read in the code of 8.4.x). A new project
// starts from a marketplace template (decision of 04/12): the sync refuses such a folder in a Studio and says how.
function engineStub({ studio, known }) {
  const calls = [];
  const Engine = {
    isStudioMode: () => studio,
    theApp: { databaseObjectsManager: {
      getStudioProjects: () => ({ getProjects: checkOpenable => { calls.push(['getProjects', checkOpenable]); return { containsKey: n => known.includes(String(n)) }; } }),  // a java.util.Map
    } },
  };
  return { calls, Packages: { com: { twinsoft: { convertigo: { engine: { Engine } } } } } };
}

function loadWith(stub) {
  const sandbox = { Packages: stub.Packages };
  vm.runInNewContext(read('js/yaml_line_check.js'), sandbox);
  vm.runInNewContext(read('js/http_path.js'), sandbox);
  vm.runInNewContext(read('js/authoring_hints.js'), sandbox);
  vm.runInNewContext(read('js/project_source_sync.js'), sandbox);
  return sandbox.C8O;
}

test('the loaded value of a property is read by its descriptor when its getter has another name', () => {
  const text = { getMode: () => ({ name: () => 'PLAIN' }), getSmartValue: () => "l''annonce" };
  const dbo = { getClass: () => 'UIText', getName: () => 'Text', getTextSmartType: () => text };
  const stub = engineStub({ studio: false, known: [] });
  stub.Packages.com.twinsoft.convertigo.engine.util = { CachedIntrospector: { getBeanInfo: () => ({ getPropertyDescriptors: () => [
    { getName: () => 'textValue', getReadMethod: () => ({ invoke: o => o.getTextSmartType() }) }] }) } };
  stub.Packages.java = { lang: {}, io: {} };
  const C8O = loadWith(stub);
  C8O.dbo = { getCachedProject: () => ({ getDatabaseObjectChild: name => (name === 'Text' ? dbo : null) }) };
  const env = C8O.projectSourceSync.engineEnv('/p');
  assert.equal(env.memoryProperty('Bonjour.Text', 'textValue'), "plain:l''annonce");
  assert.equal(env.memoryProperty('Bonjour.Text', 'name'), 'Text');
  assert.equal(env.memoryProperty('Bonjour.Text', 'none'), null);
  assert.equal(env.memoryProperty('Bonjour.Other', 'textValue'), null);
});

test('a project the Studio does not know is told apart from a known one; a server is never asked', () => {
  const studio = engineStub({ studio: true, known: ['Bonjour'] });
  const C8O = loadWith(studio);
  assert.equal(C8O.projectSourceSync.unknownToStudio('Bonjour'), false);
  assert.equal(C8O.projectSourceSync.unknownToStudio('Neuf'), true);
  assert.deepEqual(studio.calls[0], ['getProjects', false], 'a closed project of the Studio is known too');
  const server = engineStub({ studio: false, known: [] });
  assert.equal(loadWith(server).projectSourceSync.unknownToStudio('Neuf'), false);
  assert.deepEqual(server.calls, [], 'a server is not asked for its Studio projects');
});

test('a sync of a folder the Studio does not know loads nothing and points to the marketplace template', () => {
  // run() refuses before any reload a project that is not loaded and that the Studio does not know
  const source = read('js/project_source_sync.js');
  assert.match(source, /if \(cached == null && api\.unknownToStudio\(name\)\) \{\n\s+out\.status = "notInStudio";/);
  assert.match(source, /marketplace-import with importedProjectName; an NGX app: template_ngxBuilderIonic/);
  assert.ok(source.indexOf('out.status = "notInStudio"') < source.indexOf('C8O.dbo.reloadProject(name, reloadErrors)'));
  assert.doesNotMatch(source, /importProject\(/, 'the sync never imports a project');
});

test('a sync or a check of a Mobile Builder template folder checks and loads nothing', () => {
  // 04/12, passage e4-A-cli: the agent wrote its app in mobilebuilder_tpl_8_4_0_ngx_legacy, a folder of the workspace the
  // Studio knows; its reload never ended and held the engine
  const C8O = loadWith(engineStub({ studio: true, known: ['mobilebuilder_tpl_8_4_0_ngx_legacy'] }));
  assert.equal(C8O.projectSourceSync.isBuilderTemplate('mobilebuilder_tpl_8_4_0_ngx_legacy'), true);
  assert.equal(C8O.projectSourceSync.isBuilderTemplate('Bonjour'), false);
  const source = read('js/project_source_sync.js');
  assert.match(source, /if \(api\.isBuilderTemplate\(name\)\) \{\n\s+out\.status = "template";/);
  const guard = source.indexOf('out.status = "template"');
  assert.ok(guard > source.indexOf('out.status = "missing"'), 'a missing folder is still missing');
  assert.ok(guard < source.indexOf('out.status = "unsupported"') && guard < source.indexOf('out.status = "checked"'), 'before the check: a check of the template is refused too');
  assert.ok(guard < source.indexOf('C8O.dbo.reloadProject(name, reloadErrors)'));
});
