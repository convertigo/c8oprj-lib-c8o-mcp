const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// What databaseobject-tree-apply writes is what the object keeps, or the answer says it is not (js/databaseobject.js,
// js/databaseobject_batch.js). The live half, on a disposable engine with a project reload: tests/preflight/roundtrip_live.py
// and tests/preflight/kept_values_live.py.

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

class JavaList {
  constructor() { this.items = []; }
  add(value) { this.items.push(value); return true; }
  get(i) { return this.items[i]; }
  size() { return this.items.length; }
  toJSON() { return this.items; }
}
class XMLVector extends JavaList {}
class JSONObject {
  constructor(text) { this.value = text ? JSON.parse(text) : {}; }
  optJSONObject(key) { return this.value[key] ? new JSONObject(JSON.stringify(this.value[key])) : null; }
  put(key, value) { this.value[key] = value.value; }
  remove(key) { delete this.value[key]; }
  toString() { return JSON.stringify(this.value); }
}
class QName { constructor(namespace, local) { Object.assign(this, { namespace, local }); } }
class XmlQName { constructor(qname) { this.qname = qname; } }
class FontSource { setString(text) { this.text = text; } }
class SmartType {
  setMode(mode) { this.mode = mode; }
  setExpression(expression) { this.expression = expression; }
  setSourceDefinition(sources) { this.sources = sources; }
  pack() {}
}
SmartType.Mode = { PLAIN: 'PLAIN', JS: 'JS', SOURCE: 'SOURCE', valueOf: mode => {
  if (!['PLAIN', 'JS', 'SOURCE'].includes(mode)) throw new Error('no such mode');
  return mode;
} };

// Any other Java class: answers every member, so that the whole file loads.
function anyClass() {
  return new Proxy(function () {}, { get: (target, key) => (key === Symbol.hasInstance ? () => false : key === Symbol.toPrimitive ? () => 'class' :
    key in target ? target[key] : (target[key] = anyClass())) });
}

function load(files = ['js/util.js', 'js/databaseobject.js']) {
  const Packages = anyClass();
  const beans = Packages.com.twinsoft.convertigo.beans;
  beans.common.XMLVector = XMLVector;
  beans.common.XmlQName = XmlQName;
  beans.common.FontSource = FontSource;
  beans.steps.SmartType = SmartType;
  beans.core.MySimpleBeanInfo.NILLABLE = 'nillable';
  Packages.org.codehaus.jettison.json.JSONObject = JSONObject;
  Packages.javax.xml.namespace.QName = QName;
  Packages.java.util.List = JavaList;
  const ctx = { Packages, include() {}, java: { lang: { Boolean: { TRUE: { equals: v => v === true }, FALSE: false }, System: { currentTimeMillis: () => 0 } } } };
  vm.createContext(ctx);
  files.forEach(file => vm.runInContext(read(file), ctx, { filename: file }));
  const D = ctx.C8O.dbo;
  D._isClass = (name, value) => value instanceof XmlQName || value instanceof FontSource;
  ctx.C8O.rhinoLoopBindings = { prepareProperty: () => null };
  return ctx;
}

const STRING = { getName: () => 'java.lang.String', isEnum: () => false };
const OBJECT = { getName: () => 'java.lang.Object', isEnum: () => false };
const VECTOR = { getName: () => 'com.twinsoft.convertigo.beans.common.XMLVector', isEnum: () => false };

function property(name, type = STRING, more = {}) {
  return {
    getName: () => name,
    getDisplayName: () => more.label || name,
    getPropertyType: () => type,
    getValue: key => (key === 'nillable' ? more.nillable === true : null),
    getReadMethod: () => ({
      invoke: dbo => (more.read ? more.read(dbo) : dbo.held[name]),
      getGenericReturnType: () => ({ toString: () => more.generic || type.getName() })
    }),
    getWriteMethod: () => (more.readOnly ? null : { invoke: (dbo, args) => (more.write ? more.write(dbo, args[0]) : (dbo.held[name] = args[0])) })
  };
}

// An object of the engine: held is what its fields hold.
function object(className, held, more = {}) {
  // The source of a value written with a symbol, kept beside the resolved value: it is what the engine saves.
  const sources = {};
  return Object.assign({
    held,
    sources,
    getCompilablePropertySourceValue: name => sources[name] ?? null,
    setCompilablePropertySourceValue: (name, value) => { sources[name] = value; },
    removeCompilablePropertySourceValue: name => { delete sources[name]; },
    getClass: () => ({ getName: () => 'com.twinsoft.convertigo.beans.' + className, getSimpleName: () => className.split('.').pop() }),
    getName: () => 'it',
    compileProperty: (type, name, value) => {
      delete sources[name];
      if (!/\$\{/.test(value)) return value;
      sources[name] = value;
      return 'resolved';
    }
  }, more);
}

function write(ctx, dbo, properties, updates, dynamic) {
  const D = ctx.C8O.dbo;
  D._getDescriptorMap = () => Object.fromEntries(properties.map(p => [p.getName(), p]));
  if (dynamic !== undefined) D._getDynamicPropertyContext = () => dynamic;
  D._isXMLVectorClass = type => type === VECTOR;
  D._isSmartTypeClass = type => type && type.smart === true;
  // The updates come from JSON parsed by the engine: objects of the same world as the code.
  return plain(D.applyPropertyUpdates(dbo, vm.runInContext('(' + JSON.stringify(updates) + ')', ctx)));
}

const messages = out => out.errors.map(e => e.message).join('\n');

// A variable of the engine: a value marked null is neither saved nor used, whatever its field holds.
function variable(multiValued = false) {
  const it = object('variables.RequestableVariable', { value: '', visibility: 0 }, {
    marked: true,
    isMultiValued: () => multiValued,
    isNullProperty: () => it.marked,
    setNullProperty: (name, isNull) => { it.marked = isNull; },
    getValueOrNull: () => (it.marked ? null : it.held.value),
    setValueOrNull: value => { it.marked = value === null; if (value !== null) it.held.value = value; },
    getVisibility: () => it.held.visibility,
    setVisibility: value => { it.held.visibility = value; }
  });
  return it;
}
const VARIABLE = [property('value', OBJECT, { nillable: true }), property('visibility')];

test('the default value of a variable is no longer marked null: it is saved and used', () => {
  const ctx = load();
  const it = variable();
  const out = write(ctx, it, VARIABLE, { value: 'EUR' });
  assert.deepEqual([out.applied.length, out.skipped.length, out.errors.length], [1, 0, 0], JSON.stringify(out));
  assert.equal(it.getValueOrNull(), 'EUR');
  write(ctx, it, VARIABLE, { value: '' });
  assert.equal(it.getValueOrNull(), '', 'an empty text is a value');
  write(ctx, it, VARIABLE, { value: null });
  assert.equal(it.getValueOrNull(), null, 'null leaves the variable without a value');
});

test('the value of a variable has the shape its class reads', () => {
  const ctx = load();
  const single = variable();
  assert.match(messages(write(ctx, single, VARIABLE, { value: ['a', 'b'] })), /takes one text here, not a list.*multi-valued/);
  assert.equal(single.getValueOrNull(), null);
  write(ctx, single, VARIABLE, { value: { a: 1 } });
  assert.equal(single.getValueOrNull(), '{"a":1}', 'an object is its JSON text, never [object Object]');
  const multi = variable(true);
  write(ctx, multi, VARIABLE, { value: ['a', { b: 1 }] });
  assert.deepEqual(plain(multi.getValueOrNull()), ['a', '{"b":1}']);
  write(ctx, multi, VARIABLE, { value: ['a', null] });
  assert.deepEqual(plain(multi.getValueOrNull()), ['a', '']);
  write(ctx, single, VARIABLE, { value: { value: null } });
  assert.equal(single.getValueOrNull(), null);
  write(ctx, multi, VARIABLE, { value: 'x' });
  assert.deepEqual(plain(multi.getValueOrNull()), ['x']);
});

test('a value the engine saves in a file it cannot load is refused, and nothing changes', () => {
  const ctx = load();
  for (const [updates, taken] of [[{ value: 'a\nb', visibility: '1' }, false], [{ value: 'a\nb', visibility: '9' }, true], [{ value: 'a b', visibility: '1' }, true],
    [{ value: 'a\nb', visibility: '0' }, true]]) {
    const it = variable();
    const out = write(ctx, it, VARIABLE, updates);
    assert.equal(out.errors.length, taken ? 0 : 1, JSON.stringify([updates, out]));
    if (!taken) {
      assert.match(messages(out), /project would no longer load.*Neither was written/);
      assert.deepEqual([out.applied.length, it.getValueOrNull(), it.getVisibility()], [0, null, 0]);
    }
  }
});

test('a value the object does not keep is reported, never a plain success', () => {
  const ctx = load();
  const it = object('steps.X', { kept: 'a', fixed: 'own', cut: 'a' });
  const out = write(ctx, it, [property('kept'), property('fixed', STRING, { write() {} }), property('cut', STRING, { write: (dbo, v) => { dbo.held.cut = v.slice(0, 2); } })],
    { kept: 'b', fixed: 'b', cut: 'bcd' });
  assert.deepEqual(out.applied.map(a => a.name), ['kept', 'cut']);
  assert.match(out.skipped[0].reason, /^not written: the engine keeps own: .*Correct the value, else leave it out$/);
  assert.equal(out.applied[1].warnings[0].code, 'VALUE-CHANGED');
});

test('a property that does not apply under this parent is reported', () => {
  const ctx = load();
  const it = object('transactions.couchdb.GetViewTransaction', { p_db: '' }, {
    checkBlackListParentClass: () => true,
    getParent: () => ({ getClass: () => ({ getSimpleName: () => 'FullSyncConnector' }) })
  });
  const out = write(ctx, it, [property('p_db')], { p_db: 'orders' });
  assert.match(out.skipped[0].reason, /does not apply under a FullSyncConnector, whose own databaseName is used/);
  assert.equal(it.held.p_db, '');
});

test('null gives the default value of the class back at once, not after the next load', () => {
  const ctx = load();
  ctx.C8O.dbo.instantiateClass = () => ({ held: { encoding: 'UTF-8' } });
  const it = object('steps.X', { encoding: 'latin1' });
  assert.equal(write(ctx, it, [property('encoding')], { encoding: null }).applied[0].newValue, 'UTF-8');
  assert.equal(it.held.encoding, 'UTF-8');
});

test('a symbol goes with null, and comes back with the value a refused write leaves', () => {
  const ctx = load();
  ctx.C8O.dbo.instantiateClass = () => ({ held: { server: '' } });
  const server = property('server', STRING, { write: (dbo, v) => { dbo.held.server = v; if (v === 'bad') throw new Error('bad'); } });
  const it = object('connectors.HttpConnector', { server: '' });
  write(ctx, it, [server], { server: '${HOST}' });
  write(ctx, it, [server], { server: 'bad' });
  assert.deepEqual([it.held.server, it.sources.server], ['resolved', '${HOST}']);
  write(ctx, it, [server], { server: null });
  assert.deepEqual([it.held.server, it.sources.server], ['', undefined]);
  const masked = variable();
  write(ctx, masked, VARIABLE, { value: '${TOKEN}', visibility: '1' });
  assert.equal(write(ctx, masked, VARIABLE, { value: 'a\nb' }).errors.length, 1);
  assert.deepEqual([masked.getValueOrNull(), masked.sources.value], ['resolved', '${TOKEN}'], 'the symbol, never its resolved text');
  write(ctx, masked, VARIABLE, { value: null });
  assert.deepEqual([masked.getValueOrNull(), masked.sources.value], [null, undefined]);
});

test('multiValued of a REST parameter is written before its value, in any order', () => {
  const ctx = load();
  const it = variable();
  it.isMultiValued = () => it.held.multiValued === true;
  it.setMultiValued = v => { it.held.multiValued = v; };
  const props = [...VARIABLE, property('multiValued', { getName: () => 'java.lang.Boolean', isEnum: () => false })];
  assert.match(messages(write(ctx, it, props, { value: ['a'] })), /set multiValued true/);
  assert.equal(write(ctx, it, props, { value: ['a'], multiValued: true }).errors.length, 0);
  assert.deepEqual(plain(it.getValueOrNull()), ['a']);
});

test('a setter that throws leaves the previous value', () => {
  const ctx = load();
  const it = object('transactions.SqlTransaction', { mode: '1' });
  const out = write(ctx, it, [property('mode', STRING, { write: (dbo, v) => { dbo.held.mode = v; if (v === '7') throw new Error('bad'); } })], { mode: '7' });
  assert.equal(out.errors.length, 1);
  assert.equal(it.held.mode, '1');
});

test('lists: an object is taken as a row or refused, never stored as [object Object]', () => {
  const ctx = load();
  const table = 'XMLVector<com.twinsoft.convertigo.beans.common.XMLVector<java.lang.String>>';
  const props = [property('httpParameters', VECTOR, { generic: table }), property('replacements', VECTOR, { generic: table }),
    property('texts', VECTOR, { generic: 'XMLVector<java.lang.String>' })];
  const held = updates => { const it = object('X', {}); const out = write(ctx, it, props, updates); return messages(out) || plain(Object.values(it.held)[0]); };
  assert.deepEqual(held({ httpParameters: [['Accept', 'text/plain']] }), [['Accept', 'text/plain']]);
  assert.deepEqual(held({ httpParameters: { Accept: 'text/plain' } }), [['Accept', 'text/plain']]);
  assert.deepEqual(held({ httpParameters: [{ value: 'text/plain', name: 'Accept' }] }), [['Accept', 'text/plain']]);
  assert.deepEqual(held({ httpParameters: [] }), []);
  assert.match(held({ httpParameters: ['Accept', 'text/plain'] }), /is a table: a list of rows/);
  assert.match(held({ replacements: [{ from: 'a', to: 'b' }] }), /replacements is a table/);
  assert.match(held({ texts: [{ a: 1 }] }), /takes a list of texts/);
  assert.deepEqual(held({ texts: ['a', 'b'] }), ['a', 'b']);
});

test('sourcesDefinition takes the objects its description shows, and names what is wrong in one', () => {
  const ctx = load();
  const D = ctx.C8O.dbo;
  D._stepSourceProblem = source => (source[0] === '999' ? '999 is no step' : '');
  const rows = text => plain(D._sourcesRows(text, {}));
  assert.deepEqual(rows('[{"description":"d","source":["12","./text()"],"defaultValue":"x"},["",[],"y"]]'), [['d', ['12', './text()'], 'x'], ['', [], 'y']]);
  assert.throws(() => rows('[["d",["999","."],""]]'), /999 is no step/);
  assert.throws(() => rows('[{"label":"d"}]'), /sourcesDefinition\[0\] has label/);
});

test('a step value of another shape is refused instead of being stored empty', () => {
  const D = load().C8O.dbo;
  assert.equal(D._buildSmartType('text').expression, 'text');
  assert.equal(D._buildSmartType({ mode: 'PLAIN' }).expression, '');
  assert.throws(() => D._buildSmartType({ mode: 'SOURCE', sources: 'src' }), /"step":"<step name>"/);
  assert.throws(() => D._buildSmartType({ foo: 'bar' }), /A step value is/);
  assert.throws(() => D._buildSmartType({ mode: 'JS', script: 'a + 1' }), /A step value is/);
  assert.throws(() => D._buildMobileSmartSourceType({ mode: 'SCRIPT', script: 'a + 1' }), /An NGX value is/);
});

test('the views of a design document are written, merged by name, read and described', () => {
  const ctx = load();
  let json = new JSONObject('{"_id":"_design/orders"}');
  const it = object('couchdb.DesignDocument', {}, { getJSONObject: () => json, setJSONObject: value => { json = value; } });
  const map = 'function (doc) {\n  emit(doc.a.split("\\t")[0], "C:\\\\temp");\n}';
  assert.equal(write(ctx, it, [], { views: { byA: { map, reduce: '_count' }, all: 'function (doc) { emit(doc._id, null); }' } }).applied.length, 1);
  write(ctx, it, [], { views: { byB: { map: 'function (doc) { emit(doc.b, null); }' }, all: null }, filters: { mine: 'function (doc) { return true; }' } });
  const views = plain(ctx.C8O.dbo._readDesignField(it, 'views'));
  assert.deepEqual(Object.keys(views), ['byA', 'byB']);
  assert.equal(views.byA.reduce, '_count');
  assert.equal(json.value._id, '_design/orders');
  // What the engine does to the document when it saves it and loads it back.
  const reloaded = JSON.parse(JSON.stringify(json.value, null, 2).replaceAll('\\n', '\\n\n').replaceAll('\\t', '    ').replace(/\r?\n/g, ''));
  assert.deepEqual(reloaded, plain(json.value));
  const emitted = [];
  vm.runInNewContext('(' + reloaded.views.byA.map + ')({ a: "x\\ty" })', { emit: (key, value) => emitted.push(key, value) });
  assert.deepEqual(emitted, ['x', 'C:\\temp'], 'the escapes kept mean the same');
  for (const bad of [{ v: { map: '' } }, { v: { fn: 'x' } }, { v: 3 }]) {
    assert.match(messages(write(ctx, it, [], { views: bad })), /the view v takes/);
  }
  assert.match(write(ctx, it, [], { jsonObject: '{}' }).skipped[0].reason, /written as views, filters and updates/);
  assert.deepEqual(plain(ctx.C8O.dbo._designFieldHints(it)).map(h => h.name), ['views', 'filters', 'updates']);
});

test('XmlQName and FontSource take the text tree-get shows', () => {
  const D = load().C8O.dbo;
  assert.deepEqual(plain(D._buildXmlQName('type', 'string{http://x}').qname), { namespace: 'http://x', local: 'string' });
  const type = property('type', { getName: () => 'com.twinsoft.convertigo.beans.common.XmlQName', isEnum: () => false });
  assert.deepEqual(plain(D._preparePropertyValue(type, '{}').qname), { namespace: '', local: '' }, 'none, as the message says');
  assert.throws(() => D._buildXmlQName('type', 'string'), /<local name>\{<namespace>\}/);
  assert.equal(D._buildFontSource('fontSource', 'inherits').text, '{}');
  assert.throws(() => D._buildFontSource('fontSource', 'Roboto'), /takes "inherits" or a font/);
});

test('NGX: a property is found by its name before the label of another one', () => {
  const ctx = load();
  const ion = (name, label) => ({ getName: () => name, getLabel: () => label, isHidden: () => false });
  const bean = list => ({ getIonBean: () => ({ getProperties: () => ({ values: () => ({ iterator: () => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; } }) }) }) });
  ctx.C8O.dbo._hasNotSetSentinel = () => false;
  const lookup = plain(ctx.C8O.dbo._getDynamicPropertyContext(bean([ion('Placement', 'Position'), ion('Position', 'CSS position'), ion('A', 'Same'), ion('B', 'Same'), ion('C', 'Only')])).byLookup);
  assert.equal(lookup.position, 'Position');
  assert.equal(lookup.only, 'C');
  assert.equal(lookup.same, undefined, 'a label two properties share names neither');
});

test('NGX: Name of an element is its property, not the name of the object', () => {
  const ctx = load();
  const values = {};
  const it = object('ngx.components.UIDynamicElement', { name: 'Spinner' });
  const out = write(ctx, it, [property('name')], { Name: 'dots' }, {
    byName: { Name: { name: 'Name', label: 'Name', hasNotSetSentinel: true } }, byLookup: { name: 'Name' },
    ionBean: { getPropertyValue: name => values[name] ?? null, setPropertyValue: (name, value) => { values[name] = value; } }
  });
  assert.equal(out.applied.length, 1, JSON.stringify(out));
  assert.equal(it.held.name, 'Spinner');
  assert.ok('Name' in values);
});

test('an ignored property makes the operation partial, never a success, and the message says what to do', () => {
  const bean = { getClass: () => ({ getName: () => 'com.twinsoft.convertigo.beans.core.Project' }), getName: () => 'P', getParent: () => null, getFullQName: () => 'P',
    getQName: () => 'P', getProject: () => bean, getDatabaseObjectChildren: () => ({ size: () => 0 }) };
  const text = v => (v == null ? '' : String(v).trim());
  const ctx = { include() {}, java: { lang: { System: { currentTimeMillis: () => 0 } } }, C8O: {
    util: { toFqcn: String, fromFqcn: String, toTrimmedString: text, toBoolean: (v, d) => (v == null ? d : v === true), parseAutoSaveFlag: (v, d) => (v == null ? d : v === true), tryParseJson: () => null },
    dbo: {
      resolve: () => bean, withStudioLock: fn => fn(), suggestBeanClasses: () => [], _normalizePropertyLookupKey: key => String(key).toLowerCase(),
      parsePropertyUpdates: updates => JSON.parse(updates), saveProject: () => ({ saved: true, message: '' }), triggerMobileBuilderRefresh: () => ({ requested: false, triggered: false, message: '' }),
      computeBatchRefreshQName: () => '', reloadForLibraryComponents: () => '',
      applyPropertyUpdates: (dbo, updates) => ({ applied: Object.keys(updates).filter(n => n === 'good').map(name => ({ name })),
        skipped: Object.keys(updates).filter(n => n === 'bad').map(name => ({ name, reason: 'Unknown property' })),
        errors: Object.keys(updates).filter(n => n === 'wrong').map(name => ({ name, message: 'takes a number' })) })
    } } };
  vm.createContext(ctx);
  vm.runInContext(read('js/http_path.js'), ctx);
  vm.runInContext(read('js/databaseobject_batch.js'), ctx);
  const apply = properties => plain(ctx.C8O.dbo.batchApply(vm.runInContext('(' + JSON.stringify({ target: 'P', autoSave: false, triggerMobileBuilder: false,
    operations: [{ type: 'setProperties', qname: 'P', properties }] }) + ')', ctx)));
  const counts = r => [r.status, r.summary.successfulOps, r.summary.partialOps, r.summary.failedOps];
  assert.deepEqual(counts(apply({ good: 1 })), ['ok', 1, 0, 0]);
  assert.deepEqual(counts(apply({ good: 1, name: 'P' })), ['ok', 1, 0, 0], 'its own name is no change');
  const mixed = apply({ good: 1, bad: 2 });
  assert.deepEqual(counts(mixed), ['partial', 0, 1, 0]);
  assert.match(mixed.message, /Not written: P\.bad\. The rest is applied: correct these as their warnings say/);
  assert.match(mixed.warnings.join(), /bad \(Unknown property\)/);
  const both = apply({ good: 1, bad: 2, wrong: 'x' });
  assert.match(both.message, /Not written: P\.bad: correct these as their warnings say, and what errors lists\./);
  assert.match(JSON.stringify(both.errors), /takes a number/);
  assert.deepEqual(counts(apply({ name: 'Other' })), ['partial', 0, 1, 0]);
});

test('palette-describe lists every property, and the value of an enum rather than its label', () => {
  const ctx = load(['js/util.js', 'js/databaseobject.js', 'js/palette.js']);
  const hints = Array.from({ length: 60 }, (_, i) => ({ name: 'p' + i, kind: 'string', exampleValue: 'x' }));
  assert.equal(ctx.C8O.palette._buildTemplateFromPropertyHints({ className: 'ngx.components.UIDynamicElement#Input' }, hints).propertyHints.length, 60);
  const constants = [{ name: () => 'onWillEnter', toString: () => 'pageWillEnter' }];
  const allowed = plain(ctx.C8O.dbo._describeAllowedValues({ getName: () => 'viewEvent', getPropertyType: () => ({ isEnum: () => true, getEnumConstants: () => constants }) }, null, 'string'));
  assert.deepEqual(allowed, [{ value: 'onWillEnter', label: 'pageWillEnter' }]);
});
