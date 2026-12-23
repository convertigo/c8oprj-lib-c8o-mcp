// Run: node --test tests/scripts/validate_nocode_baserow_rows.cjs
// nocode-baserow-rows-list against a fake lib_BaseRow: the fields are read with the user's Bearer (the table check), the
// rows through TableGetDataNative called natively (its outputs as a map, the Baserow page as the raw text), as the
// viewer's grids read them. The fake applies the filter expression, the order and the page it receives.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { skillText: nocodeSkillText } = require('../helpers/nocode_skill.cjs');
const root = path.resolve(__dirname, '../..');
// Objects built inside the vm come from another realm: compare their JSON.
const plain = value => JSON.parse(JSON.stringify(value));

const FIELDS = [
  { id: 301, name: 'Name', type: 'text', primary: true },
  { id: 302, name: 'Stage', type: 'single_select', select_options: [{ id: 1, value: 'Open', color: 'blue' }, { id: 2, value: 'Won', color: 'green' }] },
  { id: 303, name: 'Company', type: 'link_row', link_row_table_id: 31 },
  { id: 304, name: 'Amount', type: 'number' },
  { id: 305, name: 'Total, VAT', type: 'formula', formula_type: 'number' },
  { id: 306, name: 'Notes', type: 'long_text' },
  { id: 307, name: 'Files', type: 'file' },
  { id: 308, name: 'Tags', type: 'multiple_select' },
  { id: 309, name: 'Prices', type: 'lookup', formula_type: 'array' },
  { id: 310, name: 'Created by', type: 'created_by' }
];

function deal(i) {
  return {
    id: i,
    order: i + '.00000000000000000000',
    Name: 'Deal ' + i,
    Stage: { id: i % 2 ? 1 : 2, value: i % 2 ? 'Open' : 'Won', color: i % 2 ? 'blue' : 'green' },
    Company: [{ id: 100 + i, value: 'Company ' + i, order: '1.0' }],
    Amount: String(i * 100) + '.00',
    'Total, VAT': String(i * 120) + '.00',
    Notes: i === 3 ? 'x'.repeat(2500) : 'note ' + i,
    Files: i === 1 ? [{ url: 'https://media.example.invalid/signed', thumbnails: { tiny: { url: 'https://t' } }, visible_name: 'quote.pdf', name: 'abc_quote.pdf', size: 1200, mime_type: 'application/pdf', is_image: false }] : [],
    Tags: [{ id: 7, value: 'vip', color: 'red' }],
    Prices: [{ id: 200 + i, value: '9.50' }, { id: 300 + i, value: '1.25' }],
    'Created by': { id: 3, name: 'Person' }
  };
}

function fakeBaserow(options = {}) {
  const state = { calls: [], rows: Array.from({ length: options.rowCount ?? 55 }, (_, i) => deal(i + 1)) };
  const cell = value => value && typeof value === 'object' && !Array.isArray(value) && 'value' in value ? String(value.value) : Array.isArray(value) ? value.map(cell).join(',') : String(value);
  function matches(row, node) {
    const results = node.filters.map(item => item.filters ? matches(row, item) : leaf(row, item));
    return node.mode === 'OR' ? results.some(Boolean) : results.every(Boolean);
  }
  function leaf(row, { field, op, value }) {
    const text = cell(row[field]);
    switch (op) {
      case 'equal': case 'single_select_equal': return text === value;
      case 'contains': return text.toLowerCase().includes(String(value).toLowerCase());
      case 'higher_than': return Number(text) > Number(value);
      case 'single_select_is_any_of': return value.split(',').includes(text);
      default: throw new Error('fake filter ' + op);
    }
  }
  // Baserow filters and sorts only on the fields its include keeps (ERROR_FILTER_FIELD_NOT_FOUND names the field id,
  // ERROR_ORDER_BY_FIELD_NOT_FOUND the name with its sign), as test-nocode answered on 23/11.
  function outsideInclude(params) {
    if (!params.include_fields) return null;
    const names = params.include_fields.match(/"(?:[^"\\]|\\.)*"|[^,]+/g).map(n => n.startsWith('"') ? JSON.parse(n) : n);
    const walk = node => node.filters.flatMap(item => item.filters ? walk(item) : [item.field]);
    const filtered = params.filterExpression ? walk(JSON.parse(params.filterExpression)) : [];
    const missingFilter = filtered.find(name => !names.includes(name));
    if (missingFilter) return { error: 'ERROR_FILTER_FIELD_NOT_FOUND', detail: 'The field ' + FIELDS.find(f => f.name === missingFilter).id + ' was not found in the table.' };
    const missingSort = params.order_by ? JSON.parse(params.order_by).sorts.find(sort => !names.includes(sort.name)) : null;
    if (missingSort) return { error: 'ERROR_ORDER_BY_FIELD_NOT_FOUND', detail: 'The field ' + (missingSort.order === 'desc' ? '-' : '') + missingSort.name + ' was not found in the table.' };
    return null;
  }
  function tableGetDataNative(params) {
    if (options.nativeAnswer) return options.nativeAnswer;
    // the field list lib_BaseRow keeps 60 s still holds the old id of a field created again in Baserow
    if (options.staleFields && (params.filterExpression || params.order_by) && (options.staleFields === 'always' || !state.renewed)) {
      return { raw: JSON.stringify({ error: 'ERROR_FILTER_FIELD_NOT_FOUND', detail: 'The field 47995 was not found in the table.' }) };
    }
    const refused = outsideInclude(params);
    if (refused) return { raw: JSON.stringify(refused) };
    let rows = state.rows.slice();
    if (params.filterExpression) rows = rows.filter(row => matches(row, JSON.parse(params.filterExpression)));
    if (params.order_by) {
      const sorts = JSON.parse(params.order_by).sorts;
      rows.sort((a, b) => {
        for (const { name, order } of sorts) {
          const x = cell(a[name]); const y = cell(b[name]);
          const delta = isNaN(x) || isNaN(y) ? x.localeCompare(y) : Number(x) - Number(y);
          if (delta) return order === 'desc' ? -delta : delta;
        }
        return a.id - b.id;
      });
    }
    if (params.include_fields) {
      const names = params.include_fields.match(/"(?:[^"\\]|\\.)*"|[^,]+/g).map(n => n.startsWith('"') ? JSON.parse(n) : n);
      rows = rows.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key === 'id' || key === 'order' || names.includes(key))));
    }
    const page = Number(params.page); const size = Number(params.size);
    if ((page - 1) * size >= rows.length && page > 1) return { raw: JSON.stringify({ error: 'ERROR_INVALID_PAGE', detail: 'Invalid page.' }) };
    const results = rows.slice((page - 1) * size, page * size);
    const next = page * size < rows.length ? 'http://baserow/api/database/rows/table/30/?page=' + (page + 1) : null;
    return { raw: JSON.stringify(options.rawPage || { count: rows.length, next, previous: null, results }) };
  }
  function transport(name, params) {
    state.calls.push({ name, params });
    switch (name) {
      case 'nocode_validate_token':
        return options.unauthenticated
          ? { document: { error: { code: 'invalid_token', message: 'expired' } } }
          : { document: { result: { status: 'ok', authenticated: true, user: 'person@example.invalid' } } };
      case 'formscommon_ApplicationsList': return { document: { array: [{ id: 20, name: 'Sales', type: 'database', workspace: { id: 10, name: 'Team' }, tables: [{ id: 30, name: 'Deals', database_id: 20 }, { id: 32, name: 'Deals copy', database_id: 20 }] }] } };
      case 'BaserowAccountGet': return options.noAccount ? { document: { error: { code: 1, message: 'no account' } } } : { document: { email: 'person@example.invalid', password: 'secret' } };
      case 'TokenGetOrRefresh': return { document: { Bearer: params.email ? 'JWT user-token' : 'JWT admin-token' } };
      case '_api_database_fields_table__table_id___GET':
        assert.equal(params.__nocache, 'true', 'the fields are read past the response cache');
        if (options.foreign || params.table_id !== '30') return { document: { object: { error: 'ERROR_USER_NOT_IN_GROUP', detail: 'The user does not belong to the workspace.' } } };
        return { document: { array: FIELDS.concat(options.extraFields || []) } };
      case 'TableGetDataNative':
        assert.equal(params.__nativeCall, 'true', 'TableGetDataNative is called natively, its outputs as a map');
        return { native: tableGetDataNative(params) };
      case '_api_database_rows_table__table_id__batch_delete__POST': {
        assert.equal(params.__header_Authorization, 'JWT user-token', 'rows are deleted with the user\'s account');
        const items = JSON.parse(params.__body).items;
        assert.ok(items.length <= 200, 'Baserow deletes 200 rows per batch at most');
        const missing = items.filter(id => !state.rows.some(row => row.id === id));
        if (missing.length || options.refuseDelete) return { document: { object: { error: 'ERROR_ROW_DOES_NOT_EXIST', detail: 'The rows ' + missing.join(', ') + ' do not exist.' } } };
        state.rows = state.rows.filter(row => !items.includes(row.id));
        state.deleted = (state.deleted || []).concat(items);
        return { document: {} };
      }
      default: throw new Error('unexpected call ' + name);
    }
  }
  return { state, transport };
}

function javaMap(object) {
  const entries = Object.entries(object);
  return { entrySet: () => ({ iterator: () => { let i = 0; return { hasNext: () => i < entries.length, next: () => { const [key, value] = entries[i++]; return { getKey: () => key, getValue: () => value }; } }; } }) };
}

function sandboxFor(transport, libProject) {
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  class HashMap { constructor() { this.values = {}; } put(key, value) { this.values[key] = value; } }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() {
      const response = transport(this.params.__sequence || this.params.__transaction, this.params);
      if (response && response.native !== undefined) {
        return typeof response.native === 'string' ? response.native : javaMap(response.native);
      }
      return { getDocumentElement: () => response };
    }
    getContext() { return {}; }
  }
  const engine = { theApp: { contextManager: { remove() {} }, databaseObjectsManager: libProject ? { getOriginalProjectByName: name => name === 'lib_BaseRow' ? libProject : null } : undefined } };
  const mdc = {};
  const packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { util: { HashMap } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: { Engine: engine, requesters: { InternalRequester, InternalHttpServletRequest: class {} }, util: { XMLUtils: { XmlToJson: response => JSON.stringify(response) } }, enums: empty } } } };
    return empty;
  } });
  const sandbox = {
    Packages: packages,
    java: { util: { UUID: { randomUUID: () => require('node:crypto').randomUUID() } }, lang: { System: { currentTimeMillis: () => 1800000000000 }, String, reflect: { Array: { newInstance: () => [] } } } },
    org: { apache: { log4j: { MDC: { get: k => mdc[k], put: (k, v) => { mdc[k] = v; }, remove: k => { delete mdc[k]; } } } } }
  };
  sandbox.include = file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
  vm.createContext(sandbox);
  sandbox.include('js/nocode_baserow.js');
  return sandbox;
}

function load(transport) {
  return sandboxFor(transport).C8O.nocodeBaserow;
}

// The step of a sequence as the engine runs it: Sequence.insertObjectsInScope puts each declared variable in the scope
// as Context.toObject(value), a String object of that scope (typeof "object", no getClass), or null when not given;
// internal_call gives every argument as text (JSON for a number, a list or an object). The No Code token comes with the
// request, as the integrated assistant sends it.
function runSequenceStep(sequenceFile, variables, transport) {
  const sandbox = sandboxFor(transport);
  sandbox.context = { httpServletRequest: { getHeader: name => name === 'Authorization' ? 'Bearer t' : null } };
  const yaml = fs.readFileSync(path.join(root, '_c8oProject/sequences', sequenceFile), 'utf8');
  const block = yaml.match(/\n {2}expression: \|\n((?: {4}.*\n)+)/)[1];
  const expression = block.replace(/^ {4}/gm, '').trim().replace(/^'|'$/g, '').replace(/''/g, "'");
  const toObject = vm.runInContext('(function (value) { return new String(value); })', sandbox);
  for (const name of yaml.match(/^↓(\w+) \[variables\.RequestableVariable-\d+\]/gm).map(line => line.slice(1).split(' ')[0])) {
    sandbox[name] = variables[name] == null ? null : toObject(variables[name]);
  }
  vm.runInContext(expression, sandbox, { filename: sequenceFile });
  return plain(sandbox.result);
}

function rowsList(options, fakeOptions) {
  const fake = fakeBaserow(fakeOptions);
  const result = plain(load(fake.transport).rowsList(Object.assign({ token: 't' }, options)));
  return { result, calls: fake.state.calls, native: fake.state.calls.find(c => c.name === 'TableGetDataNative') };
}

const WRITES = /POST|PATCH|DELETE|Create|Update|Delete|forms_AddRow/;

test('a page of rows is read with the user\'s Baserow account through TableGetDataNative, nothing written', () => {
  const { result, calls, native } = rowsList({ table: 30 });
  assert.equal(result.status, 'ok', JSON.stringify(result.error));
  assert.equal(native.params.authorization, 'JWT user-token', 'the Bearer of the user, never the admin account');
  assert.equal(native.params.raw_json, 'true');
  assert.equal(native.params.table_id, '30');
  assert.deepEqual([native.params.page, native.params.size], ['1', '20']);
  assert.equal(native.params.include_fields, undefined, 'every field by default');
  assert.equal(calls.find(c => c.name === '_api_database_fields_table__table_id___GET').params.__header_Authorization, 'JWT user-token');
  assert.ok(!calls.some(c => c.name === 'TokenGetOrRefresh' && !c.params.email), 'the admin account is never asked');
  assert.ok(!calls.some(c => WRITES.test(c.name)), 'nothing is written');
  assert.deepEqual([result.count, result.total, result.page, result.size, result.nextPage], [20, 55, 1, 20, 2]);
  assert.deepEqual(result.table, { id: 30 });
  assert.deepEqual(result.fields.map(f => f.name), FIELDS.map(f => f.name));
  assert.deepEqual(result.fields[0], { name: 'Name', type: 'text', primary: true });
  assert.deepEqual(result.fields[4], { name: 'Total, VAT', type: 'formula', formulaType: 'number' });
});

test('cells read as an agent compares them: labels, links, values of a lookup, names of files and users, long texts cut', () => {
  const { result } = rowsList({ table: 30, size: 3 });
  const [first, , third] = result.rows;
  assert.deepEqual(first, {
    id: 1, Name: 'Deal 1', Stage: 'Open', Company: [{ id: 101, value: 'Company 1' }], Amount: '100.00', 'Total, VAT': '120.00',
    Notes: 'note 1', Files: [{ name: 'quote.pdf', mimeType: 'application/pdf', size: 1200 }], Tags: ['vip'], Prices: ['9.50', '1.25'], 'Created by': 'Person'
  });
  assert.equal(first.order, undefined);
  assert.doesNotMatch(JSON.stringify(result), /signed|thumbnails|color/);
  assert.equal(third.Notes.length, 2001);
  assert.ok(third.Notes.endsWith('…'));
  assert.deepEqual(result.notes, ['1 text cell longer than 2000 characters is cut (…).']);
});

test('fields, sort and pages: names matched to the table, quoted for Baserow, the last page has no next', () => {
  const { result, native } = rowsList({ table: '30', fields: '["amount", "Total, VAT", "Name"]', sort: '-Amount,name', page: '3', size: '25' });
  assert.equal(result.status, 'ok', JSON.stringify(result.error));
  assert.equal(native.params.include_fields, 'Amount,"Total, VAT",Name');
  assert.deepEqual(JSON.parse(native.params.order_by), { sorts: [{ name: 'Amount', order: 'desc' }, { name: 'Name', order: 'asc' }] });
  assert.deepEqual(result.fields.map(f => f.name), ['Amount', 'Total, VAT', 'Name']);
  assert.deepEqual(Object.keys(result.rows[0]), ['id', 'Amount', 'Total, VAT', 'Name']);
  assert.deepEqual([result.count, result.total, result.nextPage, result.rows[0].Name], [5, 55, null, 'Deal 5']);
  const listed = rowsList({ table: 30, fields: ['Name'], sort: '[{"column":"amount","order":"desc"}]', size: 1 });
  assert.deepEqual(JSON.parse(listed.native.params.order_by), { sorts: [{ name: 'Amount', order: 'desc' }] });
  assert.deepEqual(listed.result.rows, [{ id: 55, Name: 'Deal 55' }]);
});

test('a page is 50 rows at most and starts from 1', () => {
  const capped = rowsList({ table: 30, size: 200 });
  assert.equal(capped.native.params.size, '50');
  assert.deepEqual([capped.result.size, capped.result.count, capped.result.nextPage], [50, 50, 2]);
  assert.match(capped.result.notes[0], /size 200 is above 50/);
  for (const page of ['0', '-1', 'two']) {
    const refused = rowsList({ table: 30, page });
    assert.deepEqual([refused.result.status, refused.result.error.code], ['invalid_request', 'invalid_page'], page);
    assert.equal(refused.native, undefined);
  }
  const past = rowsList({ table: 30, page: 9 });
  assert.deepEqual([past.result.status, past.result.error.code], ['invalid_request', 'invalid_page']);
  assert.match(past.result.error.message, /past the last page/);
});

test('the reduced filter of the contract becomes the filter expression of TableGetDataNative', () => {
  const filter = { all: [
    { column: 'stage', operator: 'single_select_is_any_of', value: ['Open', 'Won'] },
    { any: [{ column: 'Name', operator: 'contains', value: 'Deal 1' }, { column: 'Amount', operator: 'higher_than', value: 5000 }] },
    { column: 'Name', operator: 'contains', value: { value: 'Deal' } }
  ] };
  const { result, native } = rowsList({ table: 30, filter: JSON.stringify(filter), fields: ['Name'], size: 50 });
  assert.equal(result.status, 'ok', JSON.stringify(result.error));
  assert.deepEqual(JSON.parse(native.params.filterExpression), { mode: 'AND', filters: [
    { field: 'Stage', op: 'single_select_is_any_of', value: 'Open,Won' },
    { mode: 'OR', filters: [{ field: 'Name', op: 'contains', value: 'Deal 1' }, { field: 'Amount', op: 'higher_than', value: '5000' }] },
    { field: 'Name', op: 'contains', value: 'Deal' }
  ] });
  // Deal 1, 10..19 contain "Deal 1"; 51..55 are above 5000.
  assert.deepEqual(result.rows.map(r => r.id), [1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 51, 52, 53, 54, 55]);
  assert.equal(result.total, 16);
  const single = rowsList({ table: 30, filter: { column: 'Stage', operator: 'single_select_equal', value: 'Won' } });
  assert.deepEqual(JSON.parse(single.native.params.filterExpression), { mode: 'AND', filters: [{ field: 'Stage', op: 'single_select_equal', value: 'Won' }] });
  assert.equal(single.result.total, 27);
  assert.equal(rowsList({ table: 30, filter: { all: [] } }).native.params.filterExpression, undefined, 'an empty group filters nothing');
  for (const none of [{}, '{}', 'null', '']) {
    const absent = rowsList({ table: 30, filter: none, sort: 'null', page: 'null', size: '' });
    assert.equal(absent.result.status, 'ok', JSON.stringify(none));
    assert.deepEqual([absent.native.params.filterExpression, absent.native.params.order_by, absent.native.params.page, absent.native.params.size], [undefined, undefined, '1', '20']);
  }
  // A Java string (a value of the engine) is text too: its JSON is read, not taken for an object. A sequence variable is
  // a String object of the scope: see the sequence test below.
  const javaString = text => ({ getClass: () => ({}), toString: () => text });
  const fromJava = rowsList({ table: javaString('30'), fields: javaString('["Name"]'), filter: javaString('{"column":"Stage","operator":"single_select_equal","value":"Won"}'), size: javaString('2') });
  assert.equal(fromJava.result.status, 'ok', JSON.stringify(fromJava.result.error));
  assert.deepEqual(fromJava.result.rows, [{ id: 2, Name: 'Deal 2' }, { id: 4, Name: 'Deal 4' }]);
});

test('a filter or a sort on a field outside fields reads that field too, and answers only the fields asked', () => {
  // test-nocode 23/11, Courbes_KPI_Test of the Pilotage KPI import: a filter on KPI_ID with fields that did not name it
  // was refused (ERROR_FILTER_FIELD_NOT_FOUND: The field 49420 was not found in the table), so was a sort.
  const filtered = rowsList({ table: 30, fields: ['Amount'], filter: { column: 'Stage', operator: 'single_select_equal', value: 'Won' }, sort: '-Name', size: 2 });
  assert.equal(filtered.result.status, 'ok', JSON.stringify(filtered.result.error));
  assert.equal(filtered.native.params.include_fields, 'Amount,Stage,Name');
  assert.deepEqual(filtered.result.fields.map(f => f.name), ['Amount']);
  assert.deepEqual(filtered.result.rows, [{ id: 8, Amount: '800.00' }, { id: 6, Amount: '600.00' }]);
  assert.equal(filtered.result.total, 27);
  const grouped = rowsList({ table: 30, fields: ['Name'], filter: { any: [{ column: 'Amount', operator: 'higher_than', value: 5400 }, { all: [{ column: 'Notes', operator: 'contains', value: 'note 2' }] }] } });
  assert.equal(grouped.result.status, 'ok', JSON.stringify(grouped.result.error));
  assert.equal(grouped.native.params.include_fields, 'Name,Amount,Notes', 'each field of a group, once');
  assert.deepEqual(grouped.result.rows.map(r => Object.keys(r)), grouped.result.rows.map(() => ['id', 'Name']));
  const everything = rowsList({ table: 30, filter: { column: 'Stage', operator: 'single_select_equal', value: 'Won' }, size: 1 });
  assert.equal(everything.native.params.include_fields, undefined, 'without fields every field is read already');
});

test('a filter, a field or a sort the table cannot take is refused before any row is read', () => {
  const cases = [
    [{ filter: { column: 'Stage', operator: 'equal', value: { field: 'stage_input' } } }, 'invalid_filter', /literal values/],
    [{ filter: { column: 'Stge', operator: 'equal', value: 'Open' } }, 'unknown_field', /filter: the table has no field "Stge"\. Did you mean "Stage"\? Its fields: Name, Stage/],
    [{ filter: { column: 'Stage', operator: 'is equal', value: 'Open' } }, 'invalid_filter', /not a Baserow filter type/],
    [{ filter: { column: 'Stage' } }, 'invalid_filter', /\{ column, operator, value \}/],
    [{ filter: { any: [{ column: 'Name', operator: 'contains', value: 'a' }, 'Stage'] } }, 'invalid_filter', /filter\.any\[1\]/],
    [{ filter: '[1, 2]' }, 'invalid_filter', /a condition/],
    [{ fields: ['Name', 'Amout'] }, 'unknown_field', /fields: the table has no field "Amout"\. Did you mean "Amount"\?/],
    [{ sort: 'Stage,-Dte' }, 'unknown_field', /sort: the table has no field "Dte"/]
  ];
  for (const [options, code, message] of cases) {
    const { result, native } = rowsList(Object.assign({ table: 30 }, options));
    assert.deepEqual([result.status, result.error.code], ['invalid_request', code], JSON.stringify(options));
    assert.match(result.error.message, message);
    assert.equal(native, undefined, 'no row is read');
  }
  let deep = { column: 'Name', operator: 'contains', value: 'a' };
  for (let i = 0; i < 10; i++) deep = { all: [deep] };
  assert.equal(rowsList({ table: 30, filter: deep }).result.error.code, 'invalid_filter');
});

test('a table the user cannot read is refused, and no row is read', () => {
  const foreign = rowsList({ table: 30 }, { foreign: true });
  assert.deepEqual([foreign.result.status, foreign.result.error.code], ['unauthorized', 'table_not_readable']);
  assert.match(foreign.result.error.message, /ERROR_USER_NOT_IN_GROUP/);
  assert.equal(foreign.native, undefined);
  const noAccount = rowsList({ table: 30 }, { noAccount: true });
  assert.deepEqual([noAccount.result.status, noAccount.result.error.code], ['unauthorized', 'baserow_account_unavailable']);
  assert.ok(!noAccount.calls.some(c => c.name === 'TokenGetOrRefresh' || c.name === '_api_database_fields_table__table_id___GET' || c.name === 'TableGetDataNative'), 'without the user\'s account nothing is read, the admin account is never asked');
  const anonymous = rowsList({ table: 30 }, { unauthenticated: true });
  assert.equal(anonymous.result.status, 'auth_required');
  assert.deepEqual(anonymous.calls.map(c => c.name), ['nocode_validate_token']);
  const missing = rowsList({});
  assert.deepEqual([missing.result.status, missing.result.error.code], ['invalid_request', 'table_required']);
});

test('a table named by its path is found in the user\'s catalog', () => {
  const byPath = rowsList({ table: 'team~>sales~>deals', fields: ['Name'], size: 1 });
  assert.equal(byPath.result.status, 'ok', JSON.stringify(byPath.result.error));
  assert.deepEqual(byPath.result.table, { id: 30, path: 'Team~>Sales~>Deals' });
  assert.equal(byPath.native.params.table_id, '30');
  assert.equal(rowsList({ table: 'Deals', size: 1 }).result.table.id, 30, 'a name alone when one table has it');
  const unknown = rowsList({ table: 'Team~>Sales~>Leads' });
  assert.deepEqual([unknown.result.status, unknown.result.error.code], ['invalid_request', 'table_not_in_catalog']);
  const elsewhere = rowsList({ table: 32 });
  assert.equal(elsewhere.result.error.code, 'table_not_readable', 'an id the user cannot read, whatever the catalog');
});

test('the sequence reads its variables as the engine gives them: String objects, not objects to read an id from', () => {
  // TigoAccess 0e8a7f91 and 77727897 (27/10): every call answered table_required, the id of the catalog as its path.
  const step = variables => {
    const fake = fakeBaserow();
    return { result: runSequenceStep('tools_nocode_baserow_rows_list.yaml', variables, fake.transport), calls: fake.state.calls };
  };
  const byId = step({ table: '30', size: '2' });
  assert.equal(byId.result.status, 'ok', JSON.stringify(byId.result.error));
  assert.deepEqual([byId.result.table, byId.result.rows.map(r => r.id), byId.result.nextPage], [{ id: 30 }, [1, 2], 2]);
  const byPath = step({ table: 'Team~>Sales~>Deals', fields: '["Name"]', size: '1' });
  assert.equal(byPath.result.status, 'ok', JSON.stringify(byPath.result.error));
  assert.deepEqual([byPath.result.table, byPath.result.rows], [{ id: 30, path: 'Team~>Sales~>Deals' }, [{ id: 1, Name: 'Deal 1' }]]);
  const everything = step({ table: '30', fields: '["Name","Amount"]', filter: '{"column":"Stage","operator":"single_select_equal","value":"Won"}', sort: '-Amount', page: '2', size: '3' });
  assert.equal(everything.result.status, 'ok', JSON.stringify(everything.result.error));
  const native = everything.calls.find(c => c.name === 'TableGetDataNative').params;
  assert.deepEqual(JSON.parse(native.filterExpression), { mode: 'AND', filters: [{ field: 'Stage', op: 'single_select_equal', value: 'Won' }] });
  assert.deepEqual(JSON.parse(native.order_by), { sorts: [{ name: 'Amount', order: 'desc' }] });
  assert.deepEqual([native.include_fields, native.page, native.size], ['Name,Amount,Stage', '2', '3'], 'the filtered field is read too');
  assert.deepEqual(everything.result.fields.map(f => f.name), ['Name', 'Amount'], 'and not answered');
  assert.deepEqual(everything.result.rows.map(r => r.id), [48, 46, 44]);
  assert.equal(step({ table: '{"id":30}', size: '1' }).result.table.id, 30, 'a reference written as JSON is still read');
  const missing = step({});
  assert.deepEqual([missing.result.status, missing.result.error.code], ['invalid_request', 'table_required']);
});

// feedback groups 2674424b and a3af8a04 (12/12): equal on a date column was refused, and the refusal named no date filter
test('a refused filter on a date column names the date filters of Baserow and the form of their value', () => {
  const dates = [{ id: 311, name: 'Due', type: 'date' }, { id: 312, name: 'Created', type: 'created_on' }, { id: 313, name: 'Ends', type: 'formula', formula_type: 'date' }];
  const refusal = { nativeAnswer: { raw: JSON.stringify({ error: 'ERROR_VIEW_FILTER_TYPE_UNSUPPORTED_FIELD', detail: 'The filter type equal is not compatible with the type date.' }) }, extraFields: dates };
  const onDate = rowsList({ table: 30, filter: { column: 'Due', operator: 'equal', value: '2026-12-12' } }, refusal);
  assert.equal(onDate.result.error.code, 'baserow_refused_query');
  assert.match(onDate.result.error.message, /\(baserowShorthand\.operators\)\. "Due" is a date column\. A date column takes the date filters of Baserow: date_is, date_is_not, date_is_before, date_is_on_or_before, date_is_after, date_is_on_or_after, date_is_within, with the value "<time zone>\?<YYYY-MM-DD>\?exact_date" \("Europe\/Paris\?2026-12-23\?exact_date"\) or "<time zone>\?\?today" for today/);
  const several = rowsList({ table: 30, filter: { any: [{ column: 'created', operator: 'higher_than', value: 1 }, { column: 'Ends', operator: 'equal', value: 'x' }, { column: 'Name', operator: 'equal', value: 'x' }] } }, refusal);
  assert.match(several.result.error.message, /"Created", "Ends" are date columns\./);
  const notDate = rowsList({ table: 30, filter: { column: 'Files', operator: 'higher_than', value: 1 } }, refusal);
  assert.doesNotMatch(notDate.result.error.message, /date column/, 'only a filter on a date column gets the date filters');
  const deleted = rowsDelete({ table: 30, filter: { column: 'Due', operator: 'equal', value: '2026-12-12' } }, refusal);
  assert.match(deleted.result.error.message, /"Due" is a date column\. A date column takes the date filters of Baserow: date_is/);
  assert.match(deleted.result.error.message, /Nothing was deleted\.$/);
  assert.equal(deleted.deletes.length, 0);
  const schema = fs.readFileSync(path.join(root, 'js/schema_overrides.js'), 'utf8');
  assert.match(schema, /A date column: date_is, date_is_not, date_is_before, date_is_on_or_before, date_is_after, date_is_on_or_after, date_is_within, with the value \\"Europe\/Paris\?2026-12-23\?exact_date\\"/);
});

test('the answers of TableGetDataNative that are not a page say what Baserow refused', () => {
  const refusedFilter = rowsList({ table: 30, filter: { column: 'Files', operator: 'higher_than', value: 1 } },
    { nativeAnswer: { raw: JSON.stringify({ error: 'ERROR_VIEW_FILTER_TYPE_UNSUPPORTED_FIELD', detail: 'The filter type higher_than is not compatible with the type file.' }) } });
  assert.deepEqual([refusedFilter.result.status, refusedFilter.result.error.code], ['invalid_request', 'baserow_refused_query']);
  assert.match(refusedFilter.result.error.message, /ERROR_VIEW_FILTER_TYPE_UNSUPPORTED_FIELD: The filter type higher_than/);
  // An error step of the sequence builds a document: the native call answers its JSON text.
  const errorStep = rowsList({ table: 30 }, { nativeAnswer: JSON.stringify({ error: { code: '100', message: 'A filter field was not found in the list of table columns' } }) });
  assert.equal(errorStep.result.error.code, 'baserow_refused_query');
  const token = rowsList({ table: 30 }, { nativeAnswer: { error: JSON.stringify({ code: 'ERROR_USER_NOT_IN_GROUP', message: 'no access' }) } });
  assert.deepEqual([token.result.status, token.result.error.code], ['unauthorized', 'table_not_readable']);
  const empty = rowsList({ table: 30 }, { nativeAnswer: {} });
  assert.deepEqual([empty.result.status, empty.result.error.code], ['error', 'baserow_rows_failed']);
  const noRows = rowsList({ table: 30 }, { rowCount: 0 });
  assert.deepEqual([noRows.result.status, noRows.result.count, noRows.result.total, noRows.result.nextPage], ['ok', 0, 0, null]);
});

test('the tool is declared, allowed in No Code with its schema and aliases, and documented in the skill', () => {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  assert.match(read('c8oProject.yaml'), /↓tools_nocode_baserow_rows_list \[sequences\.GenericSequence\]: 🗏 sequences\/tools_nocode_baserow_rows_list\.yaml\n/);
  const sequence = read('_c8oProject/sequences/tools_nocode_baserow_rows_list.yaml');
  assert.match(sequence, /^accessibility: Private\n/);
  assert.match(sequence, /include\("js\/nocode_baserow\.js"\);\n\s+result = C8O\.nocodeBaserow\.rowsList\(\{/);
  for (const name of ['token', 'table', 'fields', 'filter', 'sort', 'page', 'size']) {
    assert.match(sequence, new RegExp('↓' + name + ' \\[variables\\.RequestableVariable-\\d+\\]: \\n'), name);
    if (name !== 'token') assert.match(sequence, new RegExp(name + ': typeof ' + name + ' === "undefined" \\? null : ' + name), name);
  }
  assert.match(sequence, /↓table \[variables\.RequestableVariable-\d+\]: \n(?:  .*\n)*  required: true\n/);
  assert.doesNotMatch(sequence, /^  (comment|description): [^'|].*: /m, 'a value holding ": " is quoted');
  const policy = {};
  vm.runInNewContext(read('js/nocode_tool_policy.js'), policy);
  assert.equal(policy.C8O.nocodeToolPolicy.allows('tools_nocode_baserow_rows_list'), true);

  const overrides = { C8O: {}, include() {} };
  vm.runInNewContext(read('js/schema_overrides.js'), overrides);
  const schema = plain(overrides.C8O.schemaOverrides.applyInput('tools_nocode_baserow_rows_list', null, null));
  assert.deepEqual(schema.required, ['table']);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties).sort(), ['fields', 'filter', 'page', 'size', 'sort', 'table', 'token']);
  assert.deepEqual([schema.properties.size.maximum, schema.properties.size.default], [50, 20]);

  const router = read('js/mcp_endpoint_router.js');
  const aliases = /var ARGUMENT_ALIASES = (\{[\s\S]*?\n\});/.exec(router)[1];
  const table = vm.runInNewContext('(' + aliases + ')').tools_nocode_baserow_rows_list;
  assert.deepEqual([table.tableId, table.table_id_int, table.columns, table.order_by, table.limit], ['table', 'table', 'fields', 'sort', 'size']);

  const skill = nocodeSkillText();
  assert.match(skill, /^- `nocode-baserow-rows-list`$/m);
  const section = skill.slice(skill.indexOf('## Reading Baserow rows'), skill.indexOf('## Preview capture'));
  assert.ok(section.length > 200, 'the skill says when to read rows');
  for (const when of [/After a save/, /computed value/, /list, gallery or chart/, /never writes/, /table_not_readable/]) {
    assert.match(section, when);
  }
  assert.match(read('TOOLS.md'), /\| `nocode-baserow-rows-list` \| `tools_nocode_baserow_rows_list` \|/);
});

// Usage feedback (23/11): after a base was imported again, a filter on a field of the table answered
// ERROR_FILTER_FIELD_NOT_FOUND with the id the field had before, then worked a minute later.
test('a filter refused for a field id the lib kept 60 s is read again once with the current fields, then said as such', () => {
  const fake = fakeBaserow({ staleFields: 'once' });
  const generation = { value: 1, incrementAndGet() { fake.state.renewed = true; return ++this.value; } };
  const libProject = { get: key => key === 'fields_cache_generation' ? generation : null };
  const result = plain(sandboxFor(fake.transport, libProject).C8O.nocodeBaserow.rowsList({ token: 't', table: 30, filter: { column: 'Stage', operator: 'single_select_equal', value: 'Won' } }));
  assert.equal(result.status, 'ok', JSON.stringify(result.error));
  assert.equal(generation.value, 2, 'the field list of the lib renewed once');
  assert.equal(fake.state.calls.filter(c => c.name === 'TableGetDataNative').length, 2);
  assert.ok(result.rows.length > 0);
  assert.match(result.notes.join(' '), /read again with the current fields/);

  const still = fakeBaserow({ staleFields: 'always' });
  const lib = { get: () => ({ incrementAndGet() { return 3; } }) };
  const refused = plain(sandboxFor(still.transport, lib).C8O.nocodeBaserow.rowsList({ token: 't', table: 30, filter: { column: 'Stage', operator: 'single_select_equal', value: 'Won' } }));
  assert.equal(refused.error.code, 'field_list_stale');
  assert.match(refused.error.message, /lib_BaseRow keeps the fields of a table 60 seconds.*the read made again after renewing them was refused too.*The filter is right/);
  // without the lib's field list at hand, no second read: the same explanation
  const alone = rowsList({ table: 30, filter: { column: 'Stage', operator: 'single_select_equal', value: 'Won' } }, { staleFields: 'always' });
  assert.equal(alone.result.error.code, 'field_list_stale');
  assert.equal(alone.calls.filter(c => c.name === 'TableGetDataNative').length, 1);
});

// ---- nocode-baserow-rows-delete (usage feedback 25/11: 178 rows of 5 tables emptied by hand in Baserow) -------------

function rowsDelete(options, fakeOptions, fake = fakeBaserow(fakeOptions)) {
  const result = plain(load(fake.transport).rowsDelete(Object.assign({ token: 't' }, options)));
  return { result, fake, deletes: fake.state.calls.filter(c => c.name === '_api_database_rows_table__table_id__batch_delete__POST') };
}

test('rows-delete plan counts the rows of a filter and deletes nothing; apply needs that count', () => {
  const filter = { column: 'Stage', operator: 'single_select_equal', value: 'Won' };
  const plan = rowsDelete({ table: 30, filter });
  assert.equal(plan.result.status, 'ok', JSON.stringify(plan.result.error));
  assert.equal(plan.result.mode, 'plan');
  assert.equal(plan.result.count, 27);
  assert.equal(plan.result.sample.length, 10);
  assert.deepEqual(Object.keys(plan.result.sample[0]), ['id', 'Name'], 'the id and the primary field');
  assert.match(plan.result.next, /nocode-baserow-rows-delete\(\{ table: 30, filter: .*mode: "apply", expectedCount: 27 \}\)/);
  assert.equal(plan.deletes.length, 0);
  assert.ok(!plan.fake.state.calls.some(c => /batch_delete|Delete/.test(c.name)), 'a plan writes nothing');
  // an apply without the count, or with another count, deletes nothing
  const blind = rowsDelete({ table: 30, filter, mode: 'apply' });
  assert.equal(blind.result.error.code, 'expected_count_required');
  assert.equal(blind.deletes.length, 0);
  const changed = rowsDelete({ table: 30, filter, mode: 'apply', expectedCount: 25 });
  assert.equal(changed.result.error.code, 'count_changed');
  assert.match(changed.result.error.message, /27 rows match now, not 25/);
  assert.equal(changed.deletes.length, 0);
  // the count of the plan deletes those rows, and only them
  const done = rowsDelete({ table: 30, filter, mode: 'apply', expectedCount: 27 });
  assert.equal(done.result.status, 'ok', JSON.stringify(done.result.error));
  assert.equal(done.result.deleted, 27);
  assert.equal(done.result.remaining, 0);
  assert.ok(done.fake.state.rows.every(row => row.Stage.value === 'Open'));
  assert.equal(done.fake.state.rows.length, 28);
  assert.match(done.result.next, /Baserow trash/);
});

test('rows-delete by ids checks that each row exists; all:true empties a table in calls of 1000 rows', () => {
  const missing = rowsDelete({ table: 30, ids: [3, 4, 999], mode: 'apply' });
  assert.equal(missing.result.error.code, 'rows_missing');
  assert.deepEqual(missing.result.missing, [999]);
  assert.equal(missing.deletes.length, 0, 'nothing deleted when an id is not a row of the table');
  const plan = rowsDelete({ table: 30, ids: '[3, 4, 999]' });
  assert.equal(plan.result.count, 2);
  assert.deepEqual(plan.result.missing, [999]);
  const ids = rowsDelete({ table: 30, ids: [3, 4], mode: 'apply' });
  assert.equal(ids.result.deleted, 2);
  assert.deepEqual(ids.result.deletedIds, [3, 4]);
  // a table of 1,450 rows: 1000 in the first call, in batches of 200, then the call for the rest
  const fake = fakeBaserow({ rowCount: 1450 });
  const first = rowsDelete({ table: 30, all: true, mode: 'apply', expectedCount: 1450 }, null, fake);
  assert.equal(first.result.deleted, 1000);
  assert.equal(first.result.remaining, 450);
  assert.equal(first.deletes.length, 5);
  assert.match(first.result.next, /450 rows still match: .*all: true, mode: "apply", expectedCount: 450/);
  const rest = rowsDelete({ table: 30, all: true, mode: 'apply', expectedCount: 450 }, null, fake);
  assert.equal(rest.result.deleted, 450);
  assert.equal(fake.state.rows.length, 0);
  // exactly one way to name the rows
  assert.equal(rowsDelete({ table: 30 }).result.error.code, 'rows_required');
  assert.equal(rowsDelete({ table: 30, all: true, ids: [1] }).result.error.code, 'rows_required');
  assert.equal(rowsDelete({ table: 30, ids: [1.5] }).result.error.code, 'invalid_ids');
  // a table the user cannot read is refused before any row is read
  assert.equal(rowsDelete({ table: 31, all: true, mode: 'apply', expectedCount: 1 }).result.error.code, 'table_not_readable');
});

test('rows-delete answers the rows deleted when Baserow refuses a batch, and its sequence takes its arguments as text', () => {
  const fake = fakeBaserow({ rowCount: 300 });
  let batches = 0;
  const transport = (name, params) => {
    if (name === '_api_database_rows_table__table_id__batch_delete__POST' && ++batches === 2) return { document: { object: { error: 'ERROR_USER_NOT_IN_GROUP', detail: 'The user does not belong to the workspace.' } } };
    return fake.transport(name, params);
  };
  const partial = plain(load(transport).rowsDelete({ token: 't', table: 30, all: true, mode: 'apply', expectedCount: 300 }));
  assert.equal(partial.status, 'partial');
  assert.equal(partial.deleted, 200);
  assert.match(partial.error.message, /200 rows were deleted, then Baserow refused to delete rows 201 to 300/);
  const step = runSequenceStep('tools_nocode_baserow_rows_delete.yaml', { table: '30', filter: '{"column":"Stage","operator":"single_select_equal","value":"Open"}', mode: 'plan' }, fakeBaserow().transport);
  assert.equal(step.status, 'ok', JSON.stringify(step.error));
  assert.equal(step.count, 28);
});

test('rows-delete is a No Code write: listed to No Code agents, held in apply mode only by the confirmation of changes', () => {
  const sandbox = sandboxFor(() => { throw new Error('no call'); });
  sandbox.include('js/nocode_tool_policy.js');
  sandbox.include('js/nocode_write_confirm.js');
  assert.equal(sandbox.C8O.nocodeToolPolicy.allows('tools_nocode_baserow_rows_delete'), true);
  const confirm = sandbox.C8O.nocodeWriteConfirm;
  assert.equal(confirm.holds('tools_nocode_baserow_rows_delete', { table: '30', all: 'true', mode: 'plan' }), false);
  assert.equal(confirm.holds('tools_nocode_baserow_rows_delete', { table: '30', all: 'true', mode: 'apply', expectedCount: '178' }), true);
  assert.deepEqual(plain(confirm.summary('tools_nocode_baserow_rows_delete', { table: '30', all: 'true', mode: 'apply', expectedCount: '178' }, null)).items, [{ action: 'delete_rows', target: '30', detail: '178' }]);
  assert.deepEqual(plain(confirm.summary('tools_nocode_baserow_rows_delete', { table: '30', ids: '[4,5]', mode: 'apply' }, null)).items, [{ action: 'delete_rows', target: '30', detail: '2' }]);
  assert.deepEqual(plain(confirm.summary('tools_nocode_baserow_rows_delete', { table: 'Team~>Sales~>Deals', all: true, mode: 'apply' }, null)).items, [{ action: 'delete_rows', target: 'Team~>Sales~>Deals', detail: 'all' }]);
});

// ---- nocode-baserow-rows-create and -update (tester feedback 2026-12-10-2 M7: a row of a flow left « En attente » could
// not be put right) ------------------------------------------------------------------------------------------------------

function rowsWrite(kind, options, fakeOptions = {}, fake = fakeBaserow(fakeOptions)) {
  const writes = [];
  const transport = (name, params) => {
    if (name === '_api_database_rows_table__table_id__batch__POST' || name === '_api_database_rows_table__table_id__batch__PATCH') {
      writes.push({ name, params, items: JSON.parse(params.__body).items });
      assert.equal(params.__header_Authorization, 'JWT user-token', 'rows are written with the user\'s account');
      assert.equal(params.user_field_names, 'true');
      assert.equal(params.table_id, '30');
      if (fakeOptions.refuseWrite) return { document: { object: { error: fakeOptions.refuseWrite, detail: 'refused' } } };
      const items = JSON.parse(params.__body).items;
      if (name.endsWith('PATCH')) {
        const missing = items.filter(item => !fake.state.rows.some(row => row.id === item.id)).map(item => item.id);
        if (missing.length) return { document: { object: { error: 'ERROR_ROW_DOES_NOT_EXIST', detail: 'The rows [' + missing.join(', ') + '] do not exist.' } } };
        return { document: { object: { items: items.map(item => Object.assign({}, fake.state.rows.find(row => row.id === item.id), item)) } } };
      }
      return { document: { object: { items: items.map((item, i) => Object.assign({ id: 1000 + i, order: '1000.0' }, item)) } } };
    }
    return fake.transport(name, params);
  };
  const tool = load(transport);
  const result = plain((kind === 'create' ? tool.rowsCreate : tool.rowsUpdate)(Object.assign({ token: 't' }, options)));
  return { result, writes };
}

test('rows-create writes the rows with the user\'s account, a select by its label, a link by row ids, in one call', () => {
  const rows = [
    { Name: 'Deal X', Stage: 'Won', Company: [101, { id: 102 }], Amount: 250, Tags: [], Notes: '' },
    { name: 'Deal Y', stage: { value: 'open' } }
  ];
  const done = rowsWrite('create', { table: 30, rows });
  assert.equal(done.result.status, 'ok', JSON.stringify(done.result.error));
  assert.equal(done.result.mode, 'apply', 'apply is the default');
  assert.equal(done.result.created, 2);
  assert.deepEqual(done.result.rows, [{ id: 1000, Name: 'Deal X' }, { id: 1001, Name: 'Deal Y' }]);
  assert.equal(done.writes.length, 1);
  assert.equal(done.writes[0].name, '_api_database_rows_table__table_id__batch__POST');
  assert.deepEqual(done.writes[0].items, [
    { Name: 'Deal X', Stage: 2, Company: [101, 102], Amount: 250, Tags: [], Notes: null },
    { Name: 'Deal Y', Stage: 1 }
  ], 'the names of the table, a select by its option id, an empty text as null');
  // plan checks the same rows and writes nothing
  const plan = rowsWrite('create', { table: 30, rows: JSON.stringify(rows), mode: 'plan' });
  assert.equal(plan.result.status, 'ok', JSON.stringify(plan.result.error));
  assert.equal(plan.result.created, 0);
  assert.equal(plan.writes.length, 0);
  assert.match(plan.result.next, /Nothing was written\..*nocode-baserow-rows-create with the same rows and mode: "apply"/);
});

test('rows-create and rows-update refuse, before writing anything, what Baserow computes, files, unknown values and ids', () => {
  const cases = [
    ['create', { 'Total, VAT': 3 }, 'read_only_field', /Total, VAT \(formula\) is computed by Baserow and never written\. The fields written: Name, Stage, Company, Amount, Notes, Tags\./],
    ['create', { Prices: [] }, 'read_only_field', /Prices \(lookup\)/],
    ['create', { Files: [] }, 'unsupported_field', /holds files/],
    ['create', { Stage: 'Lost' }, 'unknown_option', /Stage has no option "Lost"\. Its options: Open, Won\./],
    ['create', { Company: ['Acme'] }, 'invalid_link', /links rows by their ids/],
    ['create', { id: 4, Name: 'x' }, 'invalid_row', /nocode-baserow-rows-update/],
    ['create', { Nope: 1 }, 'unknown_field', /no field "Nope"/],
    ['update', { Name: 'x' }, 'row_id_required', /gives its id/],
    ['update', { id: 4 }, 'nothing_to_update', /row 4 gives no field to change/]
  ];
  for (const [kind, row, code, message] of cases) {
    const refused = rowsWrite(kind, { table: 30, rows: [row] });
    assert.equal(refused.result.status, 'invalid_request', JSON.stringify(row));
    assert.equal(refused.result.error.code, code, JSON.stringify(refused.result.error));
    assert.match(refused.result.error.message, message);
    assert.match(refused.result.error.message, /Nothing was written\.$/);
    assert.equal(refused.writes.length, 0, JSON.stringify(row));
  }
  assert.equal(rowsWrite('create', { table: 30, rows: [] }).result.error.code, 'rows_required');
  assert.equal(rowsWrite('create', { table: 30, rows: Array.from({ length: 201 }, (_, i) => ({ Name: 'r' + i })) }).result.error.code, 'too_many_rows');
  assert.equal(rowsWrite('create', { table: 30, rows: [{ Name: 'x' }], mode: 'later' }).result.error.code, 'invalid_mode');
  // a table the account cannot read, or not authenticated
  assert.equal(rowsWrite('create', { table: 31, rows: [{ Name: 'x' }] }).result.error.code, 'table_not_readable');
  assert.equal(rowsWrite('create', { table: 30, rows: [{ Name: 'x' }] }, { unauthenticated: true }).result.status, 'auth_required');
});

test('rows-update changes the fields given of the rows named by their ids; a table the account may not change is refused', () => {
  const done = rowsWrite('update', { table: 30, rows: [{ id: 3, Amount: 999, Stage: 'Won' }, { id: 4, Notes: 'checked' }] });
  assert.equal(done.result.status, 'ok', JSON.stringify(done.result.error));
  assert.equal(done.result.updated, 2);
  assert.deepEqual(done.result.rows, [{ id: 3, Name: 'Deal 3' }, { id: 4, Name: 'Deal 4' }]);
  assert.equal(done.writes[0].name, '_api_database_rows_table__table_id__batch__PATCH');
  assert.deepEqual(done.writes[0].items, [{ id: 3, Amount: 999, Stage: 2 }, { id: 4, Notes: 'checked' }], 'only the fields given');
  const missing = rowsWrite('update', { table: 30, rows: [{ id: 3, Amount: 1 }, { id: 999, Amount: 2 }] });
  assert.equal(missing.result.error.code, 'rows_missing');
  assert.match(missing.result.error.message, /Nothing was written/);
  const foreign = rowsWrite('update', { table: 30, rows: [{ id: 3, Amount: 1 }] }, { refuseWrite: 'ERROR_USER_NOT_IN_GROUP' });
  assert.equal(foreign.result.status, 'unauthorized');
  assert.equal(foreign.result.error.code, 'table_not_writable');
  const other = rowsWrite('create', { table: 30, rows: [{ Name: 'x' }] }, { refuseWrite: 'ERROR_REQUEST_BODY_VALIDATION' });
  assert.equal(other.result.status, 'error');
  assert.equal(other.result.error.code, 'rows_create_failed');
  assert.match(other.result.error.message, /one call writes all its rows or none/);
});

test('rows-create and rows-update are No Code writes held in apply mode, and their sequences take their arguments as text', () => {
  const sandbox = sandboxFor(() => { throw new Error('no call'); });
  sandbox.include('js/nocode_tool_policy.js');
  sandbox.include('js/nocode_write_confirm.js');
  const confirm = sandbox.C8O.nocodeWriteConfirm;
  for (const [sequence, action] of [['tools_nocode_baserow_rows_create', 'create_rows'], ['tools_nocode_baserow_rows_update', 'update_rows']]) {
    assert.equal(sandbox.C8O.nocodeToolPolicy.allows(sequence), true, sequence);
    assert.equal(confirm.holds(sequence, { table: '30', rows: '[{"Name":"x"}]' }), true, 'apply is the default');
    assert.equal(confirm.holds(sequence, { table: '30', rows: '[{"Name":"x"}]', mode: 'plan' }), false);
    assert.deepEqual(plain(confirm.summary(sequence, { table: '30', rows: '[{"Name":"x"},{"Name":"y"}]' }, null)).items, [{ action, target: '30', detail: '2' }]);
  }
  const fake = fakeBaserow();
  const created = runSequenceStep('tools_nocode_baserow_rows_create.yaml', { table: '30', rows: '[{"Name":"A","Stage":"Open"}]', mode: 'plan' }, fake.transport);
  assert.equal(created.status, 'ok', JSON.stringify(created.error));
  assert.deepEqual(created.rows, [{ Name: 'A', Stage: 1 }]);
  const updated = runSequenceStep('tools_nocode_baserow_rows_update.yaml', { table: '30', rows: '[{"id":3,"Amount":5}]', mode: 'plan' }, fake.transport);
  assert.equal(updated.status, 'ok', JSON.stringify(updated.error));
  assert.deepEqual(updated.rows, [{ id: 3, Amount: 5 }]);
});
