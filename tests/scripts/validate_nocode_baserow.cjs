// Run: node --test tests/scripts/validate_nocode_baserow.cjs
// nocode_baserow.js against a fake lib_BaseRow: the field list sequence answers from a stale cache (as the 60-second
// response cache of Baserow_API_spec does), the direct transaction with __nocache reads the current fields.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { formsEngine } = require('../helpers/c8oforms_contract.cjs');
const root = path.resolve(__dirname, '../..');
const formsRoot = process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms');
// Objects built inside the vm come from another realm: compare their JSON.
const plain = value => JSON.parse(JSON.stringify(value));

function fakeBaserow(options = {}) {
  const state = {
    workspaces: [{ id: 10, name: 'Team' }],
    bases: [{ id: 20, name: 'Sales', workspaceId: 10 }],
    tables: [{ id: 30, name: 'Deals', baseId: 20 }],
    fields: {
      30: [
        { id: 301, name: 'Name', type: 'text', primary: true, table_id: 30, available_collaborators: [{ id: 3, name: 'someone@example.invalid' }] },
        { id: 302, name: 'Stage', type: 'single_select', table_id: 30, select_options: [{ id: 1, value: 'Open', color: 'blue' }, { id: 2, value: 'Won', color: 'green' }] },
        { id: 303, name: 'Company', type: 'link_row', table_id: 30, link_row_table_id: 31 }
      ]
    },
    staleFields: {},
    calls: [],
    nextId: 1000
  };
  state.staleFields[30] = state.fields[30].slice();
  function applications() {
    return state.bases.map(base => ({
      id: base.id, name: base.name, order: 1, type: 'database',
      workspace: state.workspaces.find(w => w.id === base.workspaceId),
      tables: state.tables.filter(t => t.baseId === base.id).map(t => ({ id: t.id, name: t.name, order: 1, database_id: base.id }))
    }));
  }
  function transport(name, params) {
    state.calls.push({ name, params });
    switch (name) {
      case 'nocode_validate_token': return { document: { result: { status: 'ok', authenticated: true, user: 'person@example.invalid' } } };
      case 'formscommon_ApplicationsList': return { document: { array: applications() } };
      case 'BaserowAccountGet': return options.noAccount ? { document: { error: { code: 1, message: 'no account' } } } : { document: { email: 'person@example.invalid', password: 'secret' } };
      case 'TokenGetOrRefresh': return { document: { Bearer: params.email ? 'JWT user-token' : 'JWT admin-token' } };
      case 'formscommon_FieldsList': {
        const table = JSON.parse(params.forms_config).table_id;
        return { document: { array: (state.staleFields[table] || []).slice() } };
      }
      case '_api_database_fields_table__table_id___GET': {
        assert.equal(params.__nocache, 'true', 'the direct field read bypasses the response cache');
        return { document: { array: (state.fields[params.table_id] || []).slice() } };
      }
      case 'TableCreateColumn': {
        const body = JSON.parse(params.data);
        if (!options.refuseFields) {
          const created = { id: state.nextId++, table_id: Number(params.table_id), ...body };
          state.fields[params.table_id] = (state.fields[params.table_id] || []).concat([created]);
          // Baserow creates the related field in the linked table, named after the table of the link
          if (body.type === 'link_row' && body.link_row_table_id && body.has_related_field !== false) {
            const related = { id: state.nextId++, name: state.tables.find(t => t.id === Number(params.table_id)).name, type: 'link_row', table_id: body.link_row_table_id, link_row_table_id: Number(params.table_id) };
            created.link_row_related_field_id = related.id;
            state.fields[body.link_row_table_id] = (state.fields[body.link_row_table_id] || []).concat([related]);
          }
        }
        return { document: {} };
      }
      case '_api_database_fields__field_id___PATCH': {
        const field = Object.values(state.fields).flat().find(f => f.id === Number(params.field_id));
        const patch = JSON.parse(params.__body);
        // the options of a select are changed with the account they always were (lib_BaseRow's), any other change with the user's
        assert.equal(params.__header_Authorization, patch.select_options ? 'JWT admin-token' : 'JWT user-token', 'the account of a field change');
        state.patches = (state.patches || []).concat([{ id: field.id, body: patch }]);
        if (patch.select_options) {
          if (state.refuseSelectOptions) {
            return { document: { object: { error: 'ERROR_REQUEST_BODY_VALIDATION', detail: { select_options: [{ error: 'Invalid color.', code: 'invalid' }] } } } };
          }
          // as Baserow: an option with an id changes that option, one without is created, one left out is deleted
          let next = 9000;
          const before = field.select_options || [];
          field.select_options = patch.select_options.map(o => {
            const known = o.id != null && before.find(b => b.id === o.id);
            if (o.id != null && !known) return null;
            const color = state.keepSelectColors && known ? known.color : o.color;
            return { id: known ? known.id : next++, value: o.value, color };
          }).filter(Boolean);
          return { document: { object: { ...field, ...patch, select_options: field.select_options } } };
        }
        // as Baserow: a change naming the formula type asks for the formula, even unchanged
        if (patch.type === 'formula' && !patch.formula) {
          return { document: { object: { error: 'ERROR_REQUEST_BODY_VALIDATION', detail: { formula: [{ error: 'This field is required.', code: 'required' }] } } } };
        }
        // as Baserow: a formula naming a field it does not find is refused, the field is left as it was
        const missing = state.missingReference ? state.missingReference({ ...field, ...patch }) : null;
        if (missing) {
          return { document: { object: { error: 'ERROR_WITH_FORMULA', detail: 'Error with formula: references the deleted or unknown field ' + missing + '.' } } };
        }
        Object.assign(field, patch);
        if (state.computeErrors) state.computeErrors(field);
        return { document: { object: field } };
      }
      case '_api_database_fields__field_id___DELETE': {
        assert.equal(params.__header_Authorization, 'JWT user-token', 'a field is deleted with the user\'s account');
        for (const table of Object.keys(state.fields)) state.fields[table] = state.fields[table].filter(f => f.id !== Number(params.field_id));
        state.deletedFields = (state.deletedFields || []).concat([Number(params.field_id)]);
        return { document: {} };
      }
      // the workspaces of the user's account, those without a base included
      case '_api_workspaces__GET': {
        assert.equal(params.__header_Authorization, 'JWT user-token', 'the workspaces are read with the user\'s account');
        return { document: { array: state.workspaces.map(w => ({ id: w.id, name: w.name, users: [{ email: 'someone@example.invalid' }] })) } };
      }
      case '_api_workspaces__POST': {
        const workspace = { id: state.nextId++, name: params.name };
        state.workspaces.push(workspace);
        return { document: { object: workspace } };
      }
      case '_api_applications_workspace__workspace_id___POST': {
        const base = { id: state.nextId++, name: JSON.parse(params.__body).name, workspaceId: Number(params.workspace_id) };
        state.bases.push(base);
        return { document: { object: { id: base.id, name: base.name } } };
      }
      case '_api_database_tables_database__database_id___POST': {
        const body = JSON.parse(params.__body);
        const table = { id: state.nextId++, name: body.name, baseId: Number(params.database_id) };
        state.tables.push(table);
        state.fields[table.id] = body.data
          ? [{ id: state.nextId++, name: body.data[0][0], type: 'text', primary: true, table_id: table.id }]
          : ['Name', 'Notes', 'Active'].map((n, i) => ({ id: state.nextId++, name: n, type: i ? 'text' : 'text', primary: !i, table_id: table.id }));
        state.lastTableBody = body;
        return { document: { object: { id: table.id, name: table.name } } };
      }
      case 'TableCreateRow': {
        const values = JSON.parse(params.data);
        const row = { id: state.nextId++, order: '1.00000000000000000000', attr: { connector: '', context: 'syncContext_x', transaction: 'TableCreateRow' }, ...values };
        if (values.Stage) row.Stage = { id: 1, value: values.Stage, color: 'blue' };
        state.rows = (state.rows || []).concat([{ table: Number(params.table_id), row }]);
        return { document: row };
      }
      case '_api_database_rows_table__table_id___GET': {
        const results = (state.rows || []).filter(r => r.table === Number(params.table_id)).map(r => r.row);
        return { document: { object: { count: results.length, next: null, results } } };
      }
      // a page of rows read natively (nocode-app-create counts the rows of a table of the same name with it)
      case 'TableGetDataNative': {
        const results = (state.rows || []).filter(r => r.table === Number(params.table_id)).map(r => r.row);
        return { document: { raw: JSON.stringify({ count: results.length, results: results.slice(0, Number(params.size) || 20) }) } };
      }
      case 'TableUpdateRow': {
        const kept = (state.rows || []).find(r => r.table === Number(params.table_id) && r.row.id === Number(params.row_id));
        Object.assign(kept.row, JSON.parse(params.data));
        return { document: kept.row };
      }
      case 'TableCreateView': {
        if (options.refuseViews) return { document: {} };
        const body = JSON.parse(params.data);
        return { document: { object: { id: state.nextId++, name: body.name } } };
      }
      // as Baserow 1.34: any field but a link may become the primary field of its table
      case '_api_database_fields_table__table_id__change_primary_field__POST': {
        assert.equal(params.__header_Authorization, 'JWT user-token', 'the primary field is changed with the user\'s account');
        const fields = state.fields[params.table_id];
        const target = fields.find(f => f.id === Number(params.new_primary_field_id));
        if (target.type === 'link_row') return { document: { object: { error: 'ERROR_INCOMPATIBLE_PRIMARY_FIELD_TYPE', detail: 'The field type link_row cannot be primary.' } } };
        fields.forEach(f => { f.primary = f === target; });
        state.primaryChanges = (state.primaryChanges || []).concat([target.id]);
        return { document: { object: target } };
      }
      default: throw new Error('unexpected call ' + name);
    }
  }
  return { state, transport };
}

function load(transport, extraFiles = []) {
  // NoCode_Contract and NoCode_Form: the No Code form contract of the C8Oforms checkout (formsRoot)
  const forms = formsEngine(formsRoot);
  const answer = transport;
  transport = (sequence, params) => forms.handles(sequence) ? forms.sequence(sequence, params) : answer ? answer(sequence, params) : undefined;
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  class HashMap { constructor() { this.values = {}; } put(key, value) { this.values[key] = value; } }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() {
      const name = this.params.__sequence || this.params.__transaction;
      const response = transport(name, this.params);
      return { getDocumentElement: () => response };
    }
    getContext() { return {}; }
  }
  class File {
    constructor(parent, child) { this.path = child ? path.join(String(parent), child) : String(parent); }
    isFile() { return fs.statSync(this.path).isFile(); }
    getAbsolutePath() { return this.path; }
  }
  const engine = { theApp: { databaseObjectsManager: { getOriginalProjectByName: () => forms.project() }, contextManager: { remove() {} } } };
  const mdc = {};
  const packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { io: { File }, util: { HashMap, Base64: empty } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: { Engine: engine, requesters: { InternalRequester, InternalHttpServletRequest: class {} }, util: { XMLUtils: { XmlToJson: response => JSON.stringify(response) } }, enums: empty } } } };
    if (key === 'org') return { apache: { commons: { io: { FileUtils: { readFileToString: file => fs.readFileSync(file.path, 'utf8') } } } } };
    return empty;
  } });
  const sandbox = {
    Packages: packages,
    java: { util: { UUID: { randomUUID: () => require('node:crypto').randomUUID() } }, lang: { System: { currentTimeMillis: () => 1800000000000 }, String, reflect: { Array: { newInstance: () => [] } } } },
    org: { apache: { log4j: { MDC: { get: k => mdc[k], put: (k, v) => { mdc[k] = v; }, remove: k => { delete mdc[k]; } } } } },
    mdc
  };
  sandbox.include = file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
  vm.createContext(sandbox);
  sandbox.include('js/nocode_baserow.js');
  extraFiles.forEach(file => sandbox.include(file));
  return sandbox;
}

test('the agent view lists each table once, with the column facts a source needs and no member names', () => {
  const fake = fakeBaserow();
  const C8O = load(fake.transport).C8O;
  const full = C8O.nocodeBaserow.catalogList({ token: 't', includeColumns: true, tableId: 30 });
  assert.equal(full.tables.length, 1);
  assert.ok(full.bases[0].tables.length && full.workspaces[0].bases[0].tables.length, 'the full view keeps the Assistant shape');
  const compact = C8O.nocodeBaserow.catalogList({ token: 't', includeColumns: true, tableId: 30, view: 'compact' });
  assert.equal(compact.view, 'compact');
  assert.equal(compact.bases, undefined);
  assert.equal(compact.tables, undefined);
  assert.deepEqual(plain(compact.workspaces), [{ id: 10, name: 'Team', bases: [{ id: 20, name: 'Sales', tables: [{ id: 30, name: 'Deals', columns: [
    { name: 'Name', type: 'text', id: 301, primary: true },
    { name: 'Stage', type: 'single_select', id: 302, options: ['Open', 'Won'] },
    { name: 'Company', type: 'link_row', id: 303, linksTo: 31 }
  ] }] }] }]);
  assert.doesNotMatch(JSON.stringify(compact), /someone@example|payload/);
  assert.ok(JSON.stringify(compact).length * 3 < JSON.stringify(full).length);
});

// The step of a sequence as the engine runs it: each declared variable is a String object of the scope
// (Sequence.insertObjectsInScope, Context.toObject) or null; the No Code token comes with the request.
function runSequenceStep(sequenceFile, variables, transport) {
  const sandbox = load(transport);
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

test('includeColumns without a workspace, base or table keeps the tree and says which id to give', () => {
  // TigoAccess 0e8a7f91 (27/10): the refusal answered empty lists, read as "no workspace" while the compact view listed them.
  const fake = fakeBaserow();
  const answer = runSequenceStep('tools_nocode_baserow_catalog_list.yaml', { includeColumns: 'true', view: 'compact' }, fake.transport);
  assert.equal(answer.status, 'ok');
  assert.deepEqual(answer.workspaces, [{ id: 10, name: 'Team', bases: [{ id: 20, name: 'Sales', tables: [{ id: 30, name: 'Deals' }] }] }]);
  assert.equal(answer.counts.columns, 0);
  assert.match(answer.notes[0], /^Columns are not listed \(columns_filter_required\): .*workspaceId, databaseId, tableId, databaseName or tableName.*1 tables/);
  assert.ok(!fake.state.calls.some(c => c.name === 'formscommon_FieldsList' || c.name === '_api_database_fields_table__table_id___GET'), 'no column is read');
  const full = runSequenceStep('tools_nocode_baserow_catalog_list.yaml', { includeColumns: 'true', view: 'full' }, fakeBaserow().transport);
  assert.deepEqual([full.status, full.tables.map(t => t.id), full.columns, full.notes.length], ['ok', [30], [], 1]);
  const columns = runSequenceStep('tools_nocode_baserow_catalog_list.yaml', { includeColumns: 'true', tableId: '30', view: 'compact' }, fakeBaserow().transport);
  assert.equal(columns.notes, undefined);
  assert.deepEqual(columns.workspaces[0].bases[0].tables[0].columns.map(c => c.name), ['Name', 'Stage', 'Company'], 'a tableId given as the engine gives it');
});

test('a field created by schema-apply is read back at once, past the stale cache', () => {
  const fake = fakeBaserow();
  const C8O = load(fake.transport).C8O;
  const r = C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', view: 'compact', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals', fields: [{ name: 'Amount', type: 'number' }] }] } });
  assert.equal(r.status, 'ok', JSON.stringify(r.error));
  assert.deepEqual(plain(r.created.fields.map(f => f.name)), ['Amount']);
  assert.ok(r.created.fields[0].id, 'the created field id is reported');
  const columns = r.readBack.workspaces[0].bases[0].tables[0].columns.map(c => c.name);
  assert.deepEqual(plain(columns), ['Name', 'Stage', 'Company', 'Amount']);
  const catalog = C8O.nocodeBaserow.catalogList({ token: 't', includeColumns: true, tableId: 30, view: 'compact' });
  assert.ok(catalog.workspaces[0].bases[0].tables[0].columns.some(c => c.name === 'Amount'));
});

test('a field Baserow did not create is an error, not a success', () => {
  const fake = fakeBaserow({ refuseFields: true });
  const C8O = load(fake.transport).C8O;
  const r = C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals', fields: [{ name: 'Amount', type: 'number' }] }] } });
  assert.equal(r.status, 'error');
  assert.match(r.error.message, /did not create it/);
});
test('a failed schema-apply answers its error before its actions', () => {
  // The Assistant's feedback kept the first "message" of the answer: "Table already exists.", a planned action
  // listed before the error (friction 3615a606fb3f, four times).
  const failed = load(fakeBaserow({ refuseFields: true }).transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals', fields: [{ name: 'Amount', type: 'number' }] }] } });
  assert.deepEqual(Object.keys(failed).slice(0, 2), ['status', 'error']);
  assert.ok(failed.actions.some(a => a.message === 'Table already exists.'));
  assert.match(/"message"\s*:\s*"([^"]*)"/.exec(JSON.stringify(failed))[1], /did not create it/);
  const outside = load(fakeBaserow().transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 99, tables: [{ name: 'T' }] } });
  assert.deepEqual([Object.keys(outside)[1], outside.error.code], ['error', 'base_not_in_catalog']);
  const noAccount = load(fakeBaserow({ noAccount: true }).transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals' }] } });
  assert.deepEqual([Object.keys(noAccount)[1], noAccount.error.code], ['error', 'baserow_account_unavailable']);
});

test('writes use the user\'s Baserow account and stay inside the user\'s catalog', () => {
  const noAccount = fakeBaserow({ noAccount: true });
  const refused = load(noAccount.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseName: 'New', workspaceName: 'Team', tables: [{ name: 'T', fields: [{ name: 'A', type: 'text' }] }] } });
  assert.equal(refused.error.code, 'baserow_account_unavailable');
  assert.ok(!noAccount.state.calls.some(c => /_POST$/.test(c.name)), 'nothing is written');
  assert.ok(!noAccount.state.calls.some(c => c.name === 'TokenGetOrRefresh' && !c.params.email), 'the admin account is never asked');

  const foreign = fakeBaserow();
  const outside = load(foreign.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 999, tables: [{ name: 'T', fields: [{ name: 'A', type: 'text' }] }] } });
  assert.equal(outside.error.code, 'base_not_in_catalog');
  assert.ok(!foreign.state.calls.some(c => /_POST$|TableCreateColumn/.test(c.name)));

  const own = fakeBaserow();
  load(own.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ name: 'Leads', fields: [{ name: 'Lead', type: 'text' }] }] } });
  const tableCreate = own.state.calls.find(c => c.name === '_api_database_tables_database__database_id___POST');
  assert.equal(tableCreate.params.__header_Authorization, 'JWT user-token');
});

test('a base name is looked up in the workspace the schema names, and is ambiguous without one', () => {
  // test-nocode, Mistral run: workspaceId of My APPS with baseName "Gestion des congés" found the base of that name
  // in Vacations, created the table there, then nocode-app-create did not find it in My APPS.
  const fake = fakeBaserow();
  fake.state.workspaces.push({ id: 11, name: 'Other' });
  fake.state.bases.push({ id: 21, name: 'Leave', workspaceId: 11 });
  const r = load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { workspaceId: 10, baseName: 'Leave', tables: [{ name: 'Requests' }] } });
  assert.equal(r.status, 'ok', JSON.stringify(r.error));
  assert.ok(!r.actions.some(a => a.type === 'base_exists'), JSON.stringify(r.actions));
  const created = fake.state.bases.filter(b => b.name === 'Leave' && b.workspaceId === 10);
  assert.equal(created.length, 1, 'a new base in the named workspace');
  assert.deepEqual(fake.state.tables.filter(t => t.name === 'Requests').map(t => t.baseId), [created[0].id]);
  assert.deepEqual(fake.state.tables.filter(t => t.baseId === 21), [], 'nothing written in the other workspace');
  // Called again, the base of the named workspace is reused.
  const again = load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { workspaceId: 10, baseName: 'Leave', tables: [{ name: 'Requests' }] } });
  assert.deepEqual(plain(again.actions.find(a => a.type === 'base_exists')), { type: 'base_exists', message: 'Base already exists.', baseId: created[0].id, baseName: 'Leave', workspaceId: 10 });

  const ambiguous = fakeBaserow();
  ambiguous.state.workspaces.push({ id: 11, name: 'Other' });
  ambiguous.state.bases.push({ id: 21, name: 'Sales', workspaceId: 11 });
  const refused = load(ambiguous.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseName: 'Sales', tables: [{ name: 'T' }] } });
  assert.equal(refused.error.code, 'base_name_ambiguous');
  assert.deepEqual(plain(refused.error.bases.map(b => [b.id, b.workspaceId])), [[20, 10], [21, 11]]);
  assert.ok(!ambiguous.state.calls.some(c => /_POST$|TableCreateColumn/.test(c.name)), 'nothing is written');
});

test('the plan of a new base shows its tables to create, even when another base has a table of that name', () => {
  // test-nocode: the plan of a new base in tests-charles showed "Demandes de congé" of a base of Vacations as existing,
  // and the agent renamed its table to get around it.
  const fake = fakeBaserow();
  fake.state.workspaces.push({ id: 11, name: 'Other' });
  fake.state.bases.push({ id: 21, name: 'Leave', workspaceId: 11 });
  fake.state.tables.push({ id: 31, name: 'Requests', baseId: 21 });
  fake.state.fields[31] = [{ id: 311, name: 'Name', type: 'text', primary: true, table_id: 31 }];
  const schema = { workspaceId: 10, baseName: 'Leave 2', tables: [{ name: 'Requests', fields: [{ name: 'Name', type: 'text' }, { name: 'Days', type: 'number' }] }] };
  const plan = load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema });
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  assert.deepEqual(plain(plan.actions.map(a => a.type).filter(t => /base|table/.test(t))), ['create_base', 'create_table'], JSON.stringify(plan.actions));
  assert.ok(!plan.actions.some(a => a.tableId === 31 || a.fieldId === 311), 'nothing of the other base');
  assert.ok(!fake.state.calls.some(c => /_POST$|TableCreateColumn/.test(c.name)), 'a plan writes nothing');
  const applied = load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema });
  assert.equal(applied.status, 'ok', JSON.stringify(applied.error));
  const base = fake.state.bases.find(b => b.name === 'Leave 2');
  assert.deepEqual(fake.state.tables.filter(t => t.name === 'Requests').map(t => t.baseId).sort(), [21, base.id].sort(), 'the apply creates it too');
  assert.deepEqual(fake.state.fields[31].map(f => f.name), ['Name'], 'the other table is left alone');
});

test('a new table holds its primary field only, named as the schema asks', () => {
  const fake = fakeBaserow();
  const C8O = load(fake.transport).C8O;
  const r = C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseName: 'Purchases', workspaceName: 'Team', tables: [
    { name: 'Requests', primaryField: 'Item', fields: [{ name: 'Requester', type: 'text' }, { name: 'Item', type: 'text' }, { name: 'Quantity', type: 'number' }] }
  ] }, create: { base: true } });
  assert.equal(r.status, 'ok', JSON.stringify(r.error));
  assert.deepEqual(plain(fake.state.lastTableBody), { name: 'Requests', data: [['Item']], first_row_header: true });
  assert.deepEqual(plain(r.created.bases.map(b => b.name)), ['Purchases']);
  assert.deepEqual(plain(r.created.tables.map(t => [t.name, t.primaryField])), [['Requests', 'Item']]);
  assert.deepEqual(plain(r.created.fields.map(f => f.name)), ['Requester', 'Quantity']);
  const table = r.readBack.tables[0];
  assert.deepEqual(plain(table.columns.map(c => c.name)), ['Item', 'Requester', 'Quantity']);
  const plan = load(fakeBaserow().transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema: { baseId: 20, tables: [{ name: 'Leads', fields: [{ name: 'Score', type: 'number' }, { name: 'Lead', type: 'text' }] }] } });
  assert.equal(plan.actions.find(a => a.type === 'create_table').primaryField, 'Lead', 'the first text field by default');
});

test('the form tools check new columns past the stale cache', () => {
  const fake = fakeBaserow();
  fake.state.fields[30] = fake.state.fields[30].concat([{ id: 304, name: 'Amount', type: 'number', table_id: 30 }]);
  const forms = {};
  const transport = (name, params) => {
    if (name === 'APIV2_updateFormulaireDocument') {
      const form = JSON.parse(params.meta);
      form._id = form._id || 'form-1';
      form._rev = String(Number(String(forms[form._id] ? forms[form._id]._rev : '0').split('-')[0]) + 1) + '-x';
      form.creator = form.creator || 'person@example.invalid';
      forms[form._id] = JSON.parse(JSON.stringify(form));
      return { document: { res: { ok: true, id: form._id, rev: form._rev } } };
    }
    if (name === 'APIV2_getDocument') return { document: { res: JSON.parse(JSON.stringify(forms[params.id] || {})) } };
    return fake.transport(name, params);
  };
  const sandbox = load(transport, ['js/nocode_forms.js']);
  const r = sandbox.C8O.nocodeForms.create({ name: 'Deals', navigationMode: 'custom', pages: [{ name: 'Deals', fields: [
    { type: 'grid', name: 'deals', label: 'Deals', sourceEnabled: true, sources: { 'lib_BaseRow.formssource_GetTableData': { enabled: true, fullsync: false, vars: { forms_config: { str: JSON.stringify({ table_id: 'Team~>Sales~>Deals', table_id_int: 30, columns: ['Name', 'Amount'], hidden: [], link_row_table_id: [] }), html: false } } } } }
  ] }] }, { token: 't' });
  assert.ok(!r.validation.issues.some(i => i.code === 'unknown_baserow_column'), JSON.stringify(r.validation.issues));
  assert.equal(r.saved, true);
  assert.ok(fake.state.calls.some(c => c.name === '_api_database_fields_table__table_id___GET' && c.params.__header_Authorization === 'JWT user-token'));
});

test('a view Baserow did not create is reported, not counted as created', () => {
  const refused = fakeBaserow({ refuseViews: true });
  const r = load(refused.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals', views: [{ name: 'Open deals' }] }] } });
  assert.equal(r.status, 'ok');
  assert.deepEqual(plain(r.created.views), []);
  assert.equal(r.warnings[0].code, 'view_not_created');
  const created = load(fakeBaserow().transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals', views: [{ name: 'Open deals' }] }] } });
  assert.deepEqual(plain(created.created.views.map(v => v.name)), ['Open deals']);
  assert.deepEqual(plain(created.warnings), []);
});

// nocode-app-create end to end: the fake lib_BaseRow above and an in-memory C8Oforms store.
function appHarness(options = {}) {
  const fake = fakeBaserow(options);
  const forms = {};
  const writes = [];
  const transport = (name, params) => {
    if (name === 'APIV2_updateFormulaireDocument') {
      writes.push(name);
      const form = JSON.parse(params.meta);
      form._id = form._id || 'form-' + (Object.keys(forms).length + 1);
      form._rev = String(Number(String(forms[form._id] ? forms[form._id]._rev : '0').split('-')[0]) + 1) + '-x';
      form.creator = form.creator || 'person@example.invalid';
      forms[form._id] = JSON.parse(JSON.stringify(form));
      return { document: { res: { ok: true, id: form._id, rev: form._rev } } };
    }
    if (name === 'APIV2_getDocument') return { document: { res: JSON.parse(JSON.stringify(forms[params.id] || {})) } };
    if (/POST$|TableCreateColumn|TableCreateView/.test(name)) writes.push(name);
    return fake.transport(name, params);
  };
  const sandbox = load(transport, ['js/nocode_forms.js', 'js/nocode_app_design.js', 'js/nocode_app.js']);
  return { fake, forms, writes, sandbox, create: spec => plain(sandbox.C8O.nocodeApp.create(spec, { token: 't' })) };
}
const purchases = { name: "Demandes d'achat", baserow: { workspaceId: 10, baseName: 'Achats' }, entities: [{ name: 'demande', plural: 'demandes', feminine: true, table: 'Demandes',
  fields: [{ name: 'Demandeur', required: true, default: 'user' }, { name: 'Article', required: true }, { name: 'Quantité', type: 'number' }, { name: 'Prix', type: 'number', decimals: 2 },
    { name: 'Statut', type: 'single_select', options: ['Nouvelle', 'Validée', 'Refusée'] }],
  screens: { list: { columns: ['Article', 'Quantité', 'Prix', 'Statut'] }, form: true } }] };

test('nocode-app-create creates the base, the table and its fields, then the bound form, in one call (S5)', () => {
  const h = appHarness();
  const r = h.create(purchases);
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.equal(r.saved, true);
  assert.equal(r.bindings.status, 'ready');
  assert.equal(r.validation.issueCount, 0, JSON.stringify(r.validation));
  // A short, directive answer: what was made and the next step, no list of Baserow actions, no reason to read it again.
  assert.deepEqual(r.bindings, { status: 'ready' });
  assert.equal(r.baserow.actions, undefined, 'the actions of Baserow are for a plan');
  assert.match(r.next, /^Done: saved, read back and validated by this call\. Do not read it again or capture its preview in this turn/);
  assert.ok(JSON.stringify(r).length < 2600, JSON.stringify(r).length + ' characters');
  assert.equal(r.baserow.base.created, true);
  const table = h.fake.state.tables.find(t => t.name === 'Demandes');
  assert.ok(table, 'the table exists in Baserow');
  assert.deepEqual(h.fake.state.fields[table.id].map(f => [f.name, f.type]), [['Demandeur', 'text'], ['Article', 'text'], ['Quantité', 'number'], ['Prix', 'number'], ['Statut', 'single_select']]);
  assert.equal(h.fake.state.fields[table.id].find(f => f.name === 'Prix').number_decimal_places, 2);
  assert.deepEqual(r.baserow.tables.map(t => [t.id, t.name, t.created]), [[table.id, 'Demandes', true]]);
  // The saved form reads and writes that table: inputs named after its columns, forms_AddRow, list refreshed.
  const form = h.forms[r.id];
  assert.deepEqual(r.form, { _id: r.id, _rev: form._rev, name: "Demandes d'achat" }, 'what the Assistant opens');
  const grid = form.formulaire.find(i => i.name === 'demande_list');
  const gridConfig = JSON.parse(grid.sources['lib_BaseRow.formssource_GetTableData'].vars.forms_config.str);
  assert.deepEqual([gridConfig.table_id_int, gridConfig.table_id, gridConfig.form_id, gridConfig.source_id], [table.id, 'Team~>Achats~>Demandes', r.id, grid.id]);
  const save = form.flows.find(f => f.id === 'save_demande');
  assert.deepEqual(save.elements.map(e => e.type), ['submit', 'toast', 'refresh_grid', 'reset_fields', 'push_page']);
  assert.equal(JSON.parse(save.elements[0].actions['lib_BaseRow.forms_AddRow'].vars.forms_config.str).table_id_int, table.id);
  const inputs = form.formulaire.filter(i => ['text', 'select'].includes(i.type) && i.config.page === form.pages.find(p => p.name === 'Nouvelle demande').pageTechName);
  assert.deepEqual(inputs.map(i => i.name), ['Demandeur', 'Article', 'Quantité', 'Prix', 'Statut']);
  // Without columns given, the list shows the first five short columns: S5 on test-nocode left Statut out with four.
  const defaults = h.create({ ...purchases, entities: [{ ...purchases.entities[0], screens: { list: true, form: true } }] });
  assert.deepEqual(JSON.parse(h.forms[defaults.id].formulaire.find(i => i.name === 'demande_list').sources['lib_BaseRow.formssource_GetTableData'].vars.forms_config.str).columns, ['Demandeur', 'Article', 'Quantité', 'Prix', 'Statut']);
  assert.ok(JSON.stringify(r).length < 3000, 'a short outline: ' + JSON.stringify(r).length);
  // Called again (a retry after a lost answer), the tables and fields are reused; only a second form is saved.
  const again = h.create(purchases);
  assert.equal(again.status, 'ok');
  assert.equal(h.fake.state.tables.filter(t => t.name === 'Demandes').length, 1);
  assert.equal(again.baserow.tables[0].created, false);
});

test('nocode-app-create creates its new base in the workspace it names, even when another workspace has that name', () => {
  // test-nocode, Mistral run: the first call failed with "table ... was not found after the schema was applied" and
  // the retry wrote the application into the existing base of the other workspace.
  const h = appHarness();
  h.fake.state.workspaces.push({ id: 11, name: 'Other' });
  h.fake.state.bases.push({ id: 21, name: 'Achats', workspaceId: 11 });
  const r = h.create(purchases);
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.equal(r.baserow.base.created, true);
  const base = h.fake.state.bases.find(b => b.id === r.baserow.base.id);
  assert.deepEqual([base.name, base.workspaceId], ['Achats', 10]);
  assert.deepEqual(h.fake.state.tables.filter(t => t.baseId === 21), [], 'nothing written in the other workspace');
});

test('nocode-app-create on an existing table reads its columns and writes nothing to Baserow (S4)', () => {
  const h = appHarness();
  const r = h.create({ name: 'Deals', entities: [{ name: 'deal', table: 30, screens: { list: true, form: true } }] });
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.deepEqual(h.writes, ['APIV2_updateFormulaireDocument', 'APIV2_updateFormulaireDocument'], 'only the form is saved (then its identities)');
  const form = h.forms[r.id];
  assert.deepEqual(form.pages.map(p => p.name), ['Deals', 'Nouveau deal']);
  assert.ok(form.formulaire.find(i => i.name === 'Stage' && i.type === 'select' && i.sources['lib_BaseRow.formssource_GetFieldValues']));
  assert.equal(form.formulaire.find(i => i.name === 'Company'), undefined, 'a link to a table outside the catalog is not entered');
  assert.deepEqual(r.baserow.tables[0].notEntered, ['Company (link_row): shown, not entered']);
});

test('nocode-app-create refuses a destination it cannot use, and a plan writes nothing', () => {
  const h = appHarness();
  h.fake.state.workspaces.push({ id: 11, name: 'Other' });
  h.fake.state.bases.push({ id: 21, name: 'Elsewhere', workspaceId: 11 });
  const spec = { ...purchases, baserow: undefined };
  const r = h.create(spec);
  assert.equal(r.error.code, 'workspace_required');
  assert.deepEqual(r.error.workspaces.map(w => [w.name, w.baseCount]), [['Team', 1], ['Other', 1]], 'each workspace with its number of bases, not all of them');
  // The workspace No Code Studio gives the user, named after their e-mail, is the default one.
  h.fake.state.workspaces.push({ id: 12, name: 'Convertigo NoCode Databases - person@example.invalid' });
  h.fake.state.bases.push({ id: 22, name: 'Mine', workspaceId: 12 });
  const own = h.create({ ...spec, mode: 'plan' });
  assert.equal(own.status, 'ok', JSON.stringify(own));
  assert.deepEqual(own.baserow.base, { id: null, name: "Demandes d'achat", created: true });
  assert.ok(own.baserow.actions.includes('create_base'));
  h.fake.state.workspaces.pop();
  h.fake.state.bases.pop();
  const plan = h.create({ ...purchases, mode: 'plan' });
  assert.equal(plan.status, 'ok', JSON.stringify(plan));
  assert.equal(plan.saved, false);
  assert.deepEqual(h.writes, [], 'neither Baserow nor C8Oforms was written');
  assert.ok(plan.baserow.actions.includes('create_table Demandes'));
  const outside = h.create({ name: 'X', entities: [{ name: 'deal', table: 99, screens: { list: true } }] });
  assert.equal(outside.status, 'invalid_spec');
  assert.equal(outside.error.path, 'entities[0].table');
});

test('nocode-app-create reuses a bare table of the same name: its primary field takes the name of the first text field', () => {
  // test-nocode, S3: base Suivi des visites held a table Visites with only its primary Name from an earlier run. The
  // primary field is renamed, never doubled by a second name column (10/12).
  const h = appHarness();
  h.fake.state.tables.push({ id: 40, name: 'Visites', baseId: 20 });
  h.fake.state.fields[40] = [{ id: 401, name: 'Name', type: 'text', primary: true, table_id: 40 }];
  const r = h.create({ name: 'Suivi des visites', baserow: { baseId: 20 }, entities: [{ name: 'visite', feminine: true, table: 'Visites',
    fields: [{ name: 'Date', type: 'date', default: 'today' }, { name: 'Personne visitée', required: true }], screens: { list: true, form: true } }] });
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.deepEqual(r.baserow.tables.map(t => [t.id, t.created, t.columns]), [[40, false, ['Date', 'Personne visitée']]]);
  const form = h.forms[r.id];
  assert.equal(form.formulaire.find(i => i.name === 'Name'), undefined, 'no input for the unnamed primary column');
  assert.deepEqual(JSON.parse(form.formulaire.find(i => i.name === 'visite_list').sources['lib_BaseRow.formssource_GetTableData'].vars.forms_config.str).columns, ['Date', 'Personne visitée']);
  assert.equal(r.baserow.tables[0].renamed, 'Name -> Personne visitée');
  assert.deepEqual(h.fake.state.fields[40].map(f => [f.name, f.primary === true]), [['Personne visitée', true], ['Date', false]], 'one name column: the primary field');
});

// test-nocode 10/12: Flash's « Suivi de projets » met the base and the table of the « Suivi de projets » of the day
// before (primary field Projet, 6 rows), added its own name column « Nom du projet » beside it, and its list showed the
// 6 rows with empty names.
function earlierProjects(h, columns = ['Projet', 'Statut', 'Responsable'], rows = 6) {
  h.fake.state.bases.push({ id: 25, name: 'Suivi de projets', workspaceId: 10 });
  h.fake.state.tables.push({ id: 50, name: 'Projets', baseId: 25 });
  h.fake.state.fields[50] = columns.map((name, i) => ({ id: 500 + i, name, type: name === 'Statut' ? 'single_select' : 'text', primary: !i, table_id: 50,
    select_options: name === 'Statut' ? [{ id: 1, value: 'En cours' }, { id: 2, value: 'Terminé' }] : undefined }));
  for (let i = 1; i <= rows; i++) h.fake.state.rows = (h.fake.state.rows || []).concat([{ table: 50, row: { id: i, [columns[0]]: 'Projet ' + i } }]);
}
const projectsSpec = (extra = {}) => ({ name: 'Suivi de projets', ...extra, entities: [{ name: 'projet', plural: 'projets', fields: [{ name: 'Nom du projet', required: true }, { name: 'Client' },
  { name: 'Statut', type: 'single_select', options: ['En cours', 'Terminé'] }, { name: 'Budget', type: 'number' }], screens: { list: true, form: true, detail: true } }] });

test('nocode-app-create never adds a second name column to a table of another application: the application gets its own base', () => {
  const h = appHarness();
  earlierProjects(h);
  const before = JSON.stringify(h.fake.state.fields[50]);
  const r = h.create(projectsSpec());
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.equal(JSON.stringify(h.fake.state.fields[50]), before, 'the table of the earlier application is unchanged');
  assert.deepEqual([r.baserow.base.name, r.baserow.base.created, r.baserow.base.insteadOf], ['Suivi de projets 2', true, 'Suivi de projets']);
  assert.match(r.baserow.note, /Suivi de projets 2: base Suivi de projets already has a table Projets \(50\) whose primary field is Projet/);
  const table = h.fake.state.tables.find(t => t.baseId === r.baserow.base.id && t.name === 'Projets');
  assert.deepEqual(h.fake.state.fields[table.id].filter(f => f.type === 'text').map(f => [f.name, f.primary === true]), [['Nom du projet', true], ['Client', false]]);
  assert.deepEqual(r.baserow.tables.map(t => [t.id, t.created, t.rows]), [[table.id, true, 0]], 'a new table, no row');
  // the list and the detail read the primary field the save writes
  const form = h.forms[r.id];
  const list = JSON.parse(form.formulaire.find(i => i.name === 'projet_list').sources['lib_BaseRow.formssource_GetTableData'].vars.forms_config.str);
  assert.equal(list.table_id_int, table.id);
  assert.equal(list.columns[0], 'Nom du projet');
  // a retry after a lost answer reuses the base of the application, it does not make a third one
  const again = h.create(projectsSpec());
  assert.equal(again.status, 'ok', JSON.stringify(again));
  assert.equal(again.baserow.base.name, 'Suivi de projets 2');
  assert.equal(h.fake.state.bases.filter(b => /^Suivi de projets/.test(b.name)).length, 2);
  assert.deepEqual(again.baserow.tables.map(t => [t.id, t.created]), [[table.id, false]]);
});

test('a table of the same name is reused when it is the same: its primary field first, every field there or no row yet', () => {
  // an identical earlier table with rows: reused as it is, its rows said
  const same = appHarness();
  earlierProjects(same, ['Nom du projet', 'Client', 'Statut', 'Budget'], 3);
  const r = same.create(projectsSpec());
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.deepEqual([r.baserow.base.name, r.baserow.base.insteadOf], ['Suivi de projets', undefined]);
  assert.deepEqual(r.baserow.tables.map(t => [t.id, t.created, t.rows]), [[50, false, 3]]);
  assert.ok(!same.writes.includes('TableCreateColumn'), 'no column added');
  // the same primary field but fields missing in a table holding rows: those rows would show them empty
  const partial = appHarness();
  earlierProjects(partial, ['Nom du projet', 'Statut'], 2);
  const p = partial.create(projectsSpec());
  assert.equal(p.status, 'ok', JSON.stringify(p));
  assert.equal(p.baserow.base.name, 'Suivi de projets 2');
  assert.match(p.baserow.note, /holding 2 rows without Client, Budget/);
  // the same, empty (a call that stopped half way): the missing fields are added
  const empty = appHarness();
  earlierProjects(empty, ['Nom du projet', 'Statut'], 0);
  const e = empty.create(projectsSpec());
  assert.equal(e.status, 'ok', JSON.stringify(e));
  assert.equal(e.baserow.base.name, 'Suivi de projets');
  assert.deepEqual(empty.fake.state.fields[50].map(f => f.name), ['Nom du projet', 'Statut', 'Client', 'Budget']);
});

test('in a base the spec names, a table of another application is refused with what to write instead', () => {
  const h = appHarness();
  earlierProjects(h);
  const named = h.create(projectsSpec({ baserow: { baseId: 25 } }));
  assert.equal(named.status, 'invalid_spec');
  assert.equal(named.error.path, 'entities[0].table');
  assert.match(named.error.message, /table Projets \(50\) whose primary field is Projet.*another table name, or that table by its id \("table": 50\) with Projet as its first text field/);
  // an existing table given by its id: its primary field is the first text field, never a new name column beside it
  const byId = h.create({ name: 'Suivi', entities: [{ ...projectsSpec().entities[0], table: 50 }] });
  assert.equal(byId.status, 'invalid_spec');
  assert.equal(byId.error.path, 'entities[0].fields[0].name');
  assert.match(byId.error.message, /primary field of table Projets is Projet.*Nom du projet would be a second name column/);
  assert.deepEqual(h.writes, [], 'nothing written to Baserow nor C8Oforms');
});

test('nocode-baserow-schema-apply refuses a primaryField that would be a second name column of an existing table', () => {
  const fake = fakeBaserow();
  const C8O = load(fake.transport).C8O;
  const refused = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', view: 'compact', schema: { baseId: 20, tables: [{ name: 'Deals', primaryField: 'Deal name',
    fields: [{ name: 'Deal name', type: 'text' }, { name: 'Amount', type: 'number' }] }] } }));
  assert.equal(refused.status, 'error');
  assert.equal(refused.error.code, 'primary_field_conflict');
  assert.match(refused.error.message, /^Nothing was changed: table Deals already has the primary field Name, so primaryField Deal name would be a second name column/);
  assert.deepEqual(fake.state.fields[30].map(f => f.name), ['Name', 'Stage', 'Company']);
  // renamed in the same schema, or named as the table has it: applied
  const renamed = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', view: 'compact', schema: { baseId: 20, tables: [{ name: 'Deals', primaryField: 'Deal name',
    fields: [{ name: 'Name', rename: 'Deal name' }] }] } }));
  assert.equal(renamed.status, 'ok', JSON.stringify(renamed.error));
  assert.equal(fake.state.fields[30][0].name, 'Deal name');
});

// A store shared between requests, as context.server and its ConcurrentHashMap answer it.
function fakeStore() {
  const map = () => {
    const m = new Map();
    return { get: k => m.has(String(k)) ? m.get(String(k)) : null, put: (k, v) => m.set(String(k), v), putIfAbsent: (k, v) => { if (!m.has(String(k))) m.set(String(k), v); },
      remove: k => m.delete(String(k)), size: () => m.size, keySet: () => ({ toArray: () => [...m.keys()] }), values: () => ({ toArray: () => [...m.values()] }) };
  };
  const server = map();
  return { server: { get: server.get, set: server.put }, newMap: map };
}

test('nocode-form-get outline app: the tables, the data of each page and what each button does, in a few thousand characters', () => {
  const h = appHarness();
  earlierProjects(h, ['Nom du projet', 'Client', 'Statut', 'Budget'], 4);
  const r = h.create({ ...projectsSpec(), entities: [{ ...projectsSpec().entities[0], screens: { list: { search: true, filters: ['Statut'] }, form: true, detail: true } }] });
  assert.equal(r.status, 'ok', JSON.stringify(r));
  h.sandbox.include('js/nocode_app_outline.js');
  const read = plain(h.sandbox.C8O.nocodeForms.read(r.id, { outline: 'app' }, { token: 't' }));
  assert.equal(read.status, 'ok', JSON.stringify(read));
  const text = read.appOutline.join('\n');
  assert.ok(text.length < 3000, text.length + ' characters:\n' + text);
  assert.match(text, /^Application « Suivi de projets » \(id form-1, rev 2-x, fr\): 3 pages, \d+ flows, \d+ components/);
  assert.match(text, /- Projets \(table 50, database « Suivi de projets », 4 rows\): Nom du projet\* text, Client text, Statut select \[En cours\|Terminé\], Budget/);
  assert.match(text, /grid projet_list ← Projets \[Nom du projet, Client, Statut, Budget\] where Statut single_select_equal projet_filter_statut AND \(Nom du projet contains projet_search OR Client contains projet_search/);
  assert.match(text, /projet_filter_statut select \(choices of Projets\.Statut\)/);
  assert.match(text, /projet_detail_nom_du_projet ← projet_list\.Nom du projet/);
  assert.match(text, /projet_save « Enregistrer »: add a row to Projets \{Nom du projet, Client, Statut, Budget\}, toast, refresh projet_list, reset page, → Projets/);
  assert.match(text, /projet_list_detail « Voir le détail »: → Projet \(disabled while projet_list is empty\)/);
});

test('nocode-form-get: the same revision read whole again in a conversation answers its outline and how to read a part', () => {
  const h = appHarness();
  const r = h.create(projectsSpec());
  h.sandbox.include('js/nocode_app_outline.js');
  const outlines = h.sandbox.C8O.nocodeAppOutline;
  const store = fakeStore();
  outlines.store = () => store.server;
  outlines.newMap = store.newMap;
  const read = options => plain(h.sandbox.C8O.nocodeForms.read(r.id, {}, { token: 't', ...options }));
  // an application larger than one answer: its first read answers its outline, whole:true the form
  const first = read({ conversationId: 'c0' });
  assert.equal(first.form, undefined);
  assert.match(first.formNotAnswered.reason, /^The form is \d+ characters, about \d+ answer pages: its outline is answered instead\.$/);
  assert.match(first.formNotAnswered.read, /component, page or flow \(names from the outline\).*whole:true answers the form whole/);
  assert.match(first.appOutline[0], /^Application « Suivi de projets »/);
  assert.equal(first.alreadyRead, undefined);
  const whole = options => plain(h.sandbox.C8O.nocodeForms.read(r.id, { whole: true }, { token: 't', ...options }));
  assert.ok(whole({ conversationId: 'c1' }).form, 'whole:true answers the form');
  const again = read({ conversationId: 'c1' });
  assert.equal(again.form, undefined);
  assert.match(again.alreadyRead.message, /already read this form whole at this revision \(2-x, about 1 min ago\).*component, page or flow.*whole:true reads it whole again/);
  assert.match(again.appOutline[0], /^Application « Suivi de projets »/);
  assert.ok(JSON.stringify(again).length < 4000, JSON.stringify(again).length + ' characters');
  assert.equal(read({ conversationId: 'c2' }).alreadyRead, undefined, 'another conversation has not read it');
  assert.ok(whole({}).form, 'a call outside a conversation reads it whole when asked');
  assert.ok(whole({ conversationId: 'c1' }).form, 'whole:true reads it whole again');
  // a new revision has not been read: its outline, without the reminder
  h.forms[r.id]._rev = '3-y';
  assert.equal(read({ conversationId: 'c1' }).alreadyRead, undefined);
  assert.ok(read({ conversationId: 'c1' }).appOutline);
});

test('nocode-app-create saves no form when Baserow refuses the schema, and says the retry is safe', () => {
  const h = appHarness({ refuseFields: true });
  const r = h.create(purchases);
  assert.notEqual(r.status, 'ok');
  assert.equal(r.saved, false);
  assert.ok(!h.writes.includes('APIV2_updateFormulaireDocument'), 'no form');
  assert.match(r.next || r.error.message, /same spec|reused|not found/);
});

test('the catalog is filtered by the name of a base or a table, case and spaces ignored', () => {
  const fake = fakeBaserow();
  fake.state.bases.push({ id: 21, name: 'Support', workspaceId: 10 });
  fake.state.tables.push({ id: 32, name: 'Tickets', baseId: 21 });
  const C8O = load(fake.transport).C8O;
  const byBase = C8O.nocodeBaserow.catalogList({ token: 't', databaseName: ' sales ', view: 'compact' });
  assert.deepEqual(plain(byBase.workspaces[0].bases.map(b => b.name)), ['Sales']);
  const byTable = C8O.nocodeBaserow.catalogList({ token: 't', tableName: 'TICKETS', includeColumns: true, view: 'compact' });
  assert.deepEqual(plain(byTable.workspaces[0].bases[0].tables.map(t => t.name)), ['Tickets']);
  assert.equal(byTable.notes, undefined, 'a name filter is enough to list the columns');
  const none = C8O.nocodeBaserow.catalogList({ token: 't', databaseName: 'Nothing', view: 'compact' });
  assert.equal(none.counts.tables, 0);
});

test('rows written into an existing table: one catalog read, the rows answered as the proof, no read back', () => {
  const fake = fakeBaserow();
  const C8O = load(fake.transport).C8O;
  const r = C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', view: 'compact', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals',
    sampleRows: [{ Name: 'Acme renewal', Stage: 'Open' }, { Name: 'Globex deal', Stage: 'Won' }] }] } });
  assert.equal(r.status, 'ok', JSON.stringify(r.error));
  assert.equal(r.created.rows, 2);
  assert.equal(fake.state.calls.filter(c => c.name === 'formscommon_ApplicationsList').length, 1, 'the catalog is read once: nothing was created');
  assert.equal(fake.state.calls.filter(c => c.name === 'formscommon_FieldsList').length, 0, 'no read back of the columns');
  assert.equal(r.readBack, null);
  assert.match(r.readBackSkipped, /Only rows were written/);
  const written = plain(r.rows);
  assert.equal(written.length, 1);
  assert.equal(written[0].tableId, 30);
  assert.equal(written[0].created, 2);
  assert.deepEqual(written[0].rows.map(row => row.values), [{ Name: 'Acme renewal', Stage: 'Open' }, { Name: 'Globex deal', Stage: 'Won' }]);
  assert.ok(written[0].rows.every(row => Number.isInteger(row.id)), 'each row with its id');
  const action = plain(r.actions).find(a => a.type === 'create_rows' || a.action === 'create_rows' || /rows/.test(JSON.stringify(a)));
  assert.ok(action, 'the create_rows action is still reported');
});

test('a schema change keeps its read back, with the rows written beside it', () => {
  const fake = fakeBaserow();
  const C8O = load(fake.transport).C8O;
  const r = C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', view: 'compact', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals',
    fields: [{ name: 'Amount', type: 'number' }], sampleRows: [{ Name: 'Initech', Amount: 12 }] }] } });
  assert.equal(r.status, 'ok', JSON.stringify(r.error));
  assert.ok(r.readBack, 'a field was created: the columns are read back');
  assert.equal(r.readBackSkipped, undefined);
  assert.deepEqual(plain(r.rows[0].rows[0].values), { Name: 'Initech', Amount: 12 });
});

test('sample rows go to the columns they name: a column Nom keeps its value, the primary field Email keeps its own', () => {
  // test-nocode 23/11, Habilitations_KPI_Test of the Pilotage KPI import: primary field Email, a column Nom; rows given
  // alone with upsertKey Email wrote the Nom into Email (Email = "Grimont", Nom empty).
  const fake = fakeBaserow();
  fake.state.tables.push({ id: 40, name: 'Habilitations', baseId: 20 });
  fake.state.fields[40] = [
    { id: 401, name: 'Email', type: 'text', primary: true, table_id: 40 },
    { id: 402, name: 'Nom', type: 'text', table_id: 40 },
    { id: 403, name: 'Prénom', type: 'text', table_id: 40 }
  ];
  const C8O = load(fake.transport).C8O;
  const apply = rows => C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', view: 'compact', schema: { baseId: 20, tables: [{ id: 40, name: 'Habilitations', upsertKey: 'Email', sampleRows: rows }] } });
  const first = apply([{ Email: 'admin@example.invalid', Nom: 'Grimont', 'Prénom': 'Charles' }]);
  assert.equal(first.status, 'ok', JSON.stringify(first.error));
  const created = fake.state.calls.filter(c => c.name === 'TableCreateRow').map(c => JSON.parse(c.params.data));
  assert.deepEqual(created, [{ Email: 'admin@example.invalid', Nom: 'Grimont', 'Prénom': 'Charles' }]);
  // the upsert finds the row by its Email and updates it in place, Nom included
  const second = apply([{ Email: 'admin@example.invalid', Nom: 'Martin' }]);
  assert.equal(second.status, 'ok', JSON.stringify(second.error));
  assert.equal(fake.state.calls.filter(c => c.name === 'TableCreateRow').length, 1, 'no second row');
  const rows = fake.state.rows.filter(r => r.table === 40).map(r => ({ Email: r.row.Email, Nom: r.row.Nom }));
  assert.deepEqual(rows, [{ Email: 'admin@example.invalid', Nom: 'Martin' }]);
  // without a column of that name, "nom" still stands for the primary field
  const deals = C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', view: 'compact', schema: { baseId: 20, tables: [{ id: 30, name: 'Deals', sampleRows: [{ nom: 'Umbrella' }] }] } });
  assert.equal(deals.status, 'ok', JSON.stringify(deals.error));
  assert.deepEqual(JSON.parse(fake.state.calls.filter(c => c.name === 'TableCreateRow').pop().params.data), { Name: 'Umbrella' });
});

// Usage feedback (23/11): a link field to a table of the base that the schema did not list failed with "links to
// unknown or unsaved table", and the table had to be added to the schema without fields.
test('a link field reaches a table of the base the schema does not list; another base or no such table is said', () => {
  const fake = fakeBaserow();
  fake.state.tables.push({ id: 31, name: 'Companies', baseId: 20 });
  fake.state.fields[31] = [{ id: 311, name: 'Name', type: 'text', primary: true, table_id: 31 }, { id: 312, name: 'City', type: 'text', table_id: 31 }];
  fake.state.bases.push({ id: 21, name: 'Archive', workspaceId: 10 });
  fake.state.tables.push({ id: 41, name: 'Suppliers', baseId: 21 });
  const C8O = load(fake.transport).C8O;
  const linked = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ name: 'Deals', fields: [
    { name: 'Client', type: 'link_row', targetTable: 'companies' },
    { name: 'Client city', type: 'lookup', through: 'Client', targetField: 'City' }
  ] }] } }));
  assert.equal(linked.status, 'ok', JSON.stringify(linked.error));
  const created = fake.state.calls.filter(c => c.name === 'TableCreateColumn').map(c => JSON.parse(c.params.data));
  assert.equal(created.find(f => f.name === 'Client').link_row_table_id, 31);
  assert.equal(created.find(f => f.name === 'Client city').target_field_id, 312, 'the lookup reads the fields of the linked table');
  // by id and by path too
  const byPath = plain(load(fakeBaserowWith(fake)).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema: { baseId: 20, tables: [{ name: 'Deals', fields: [{ name: 'Fournisseur', type: 'link_row', targetTable: 'Team~>Sales~>Companies' }] }] } }));
  assert.equal(byPath.actions.find(a => a.type === 'create_field').body.link_row_table_id, 31);
  // a table of another base: Baserow links only tables of one base
  const other = plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ name: 'Deals', fields: [{ name: 'Supplier', type: 'link_row', targetTable: 'Suppliers' }] }] } }));
  assert.equal(other.status, 'error');
  assert.match(other.error.message, /Supplier links to table Suppliers, which is in another base \(Archive\): Baserow links only tables of the same base, Sales\. Its tables: Deals \(30\), Companies \(31\)/);
  // no such table: the tables of the base are named, and the way to create it
  const none = plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ name: 'Deals', fields: [{ name: 'Owner', type: 'link_row', targetTable: 'People' }] }] } }));
  assert.match(none.error.message, /Owner links to table People, which is neither in schema\.tables nor among the tables of base Sales \(Deals \(30\), Companies \(31\)\): give the name or the id of one of them as targetTable, or add the table to schema\.tables to create it/);
  // a plan says it as a warning
  const plan = plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema: { baseId: 20, tables: [{ name: 'Deals', fields: [{ name: 'Owner', type: 'link_row', targetTable: 'People' }] }] } }));
  assert.equal(plan.status, 'ok');
  assert.equal(plan.warnings.find(w => w.code === 'link_target_unknown').field, 'Owner');
});
function fakeBaserowWith(fake) { return fake.transport; }

// Usage feedback (18/11): no field could be changed or deleted, a formula reading a link created in the same call
// failed, and relatedFieldName was not applied.
test('schema-apply renames a field, changes a formula, and deletes a field only once the user agreed', () => {
  const fake = fakeBaserow();
  fake.state.fields[30].push({ id: 304, name: 'Old notes', type: 'long_text', table_id: 30 });
  fake.state.fields[30].push({ id: 305, name: 'Total', type: 'formula', formula: "field('Name')", table_id: 30 });
  const schema = fields => ({ baseId: 20, tables: [{ name: 'Deals', fields }] });
  const run = (mode, fields) => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode, schema: schema(fields) }));
  const plan = run('plan', [{ name: 'Stage', rename: 'Phase' }, { name: 'Total', type: 'formula', formula: "concat(field('Name'), '!')" }, { name: 'Old notes', delete: true }]);
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  assert.deepEqual(plan.actions.filter(a => /update_field|delete_field/.test(a.type)).map(a => a.type + ' ' + a.field).sort(), ['delete_field Old notes', 'update_field Stage', 'update_field Total']);
  assert.match(plan.actions.find(a => a.type === 'delete_field').message, /the user must agree, then apply with confirmDelete: true/);
  assert.ok(!plan.warnings.some(w => w.code === 'field_type_mismatch'), 'no type given: no type compared');
  // an apply of a deletion without the agreement changes nothing at all
  const refused = run('apply', [{ name: 'Stage', rename: 'Phase' }, { name: 'Old notes', delete: true }]);
  assert.equal(refused.error.code, 'field_delete_not_confirmed');
  assert.ok(!fake.state.calls.some(c => /PATCH|DELETE/.test(c.name)), 'nothing changed');
  const done = run('apply', [{ name: 'Stage', rename: 'Phase' }, { name: 'Total', type: 'formula', formula: "concat(field('Name'), '!')" }, { name: 'Old notes', delete: true, confirmDelete: true }]);
  assert.equal(done.status, 'ok', JSON.stringify(done.error));
  const names = fake.state.fields[30].map(f => f.name);
  assert.ok(names.includes('Phase') && !names.includes('Stage') && !names.includes('Old notes'), names.join(', '));
  assert.equal(fake.state.fields[30].find(f => f.name === 'Total').formula, "concat(field('Name'), '!')");
  assert.deepEqual(fake.state.deletedFields, [304]);
  assert.deepEqual(done.deleted.fields.map(f => f.name), ['Old notes']);
  // the primary field is never deleted; a rename to a name the table has is refused
  assert.match(run('apply', [{ name: 'Name', delete: true, confirmDelete: true }]).error.message, /primary field of its table: Baserow never deletes it/);
  assert.match(run('apply', [{ name: 'Phase', rename: 'Total' }]).error.message, /already has a field Total/);
});

// convertigo/C8Oforms#2225: the values of an existing select gave its choices new colors and labels by their ids, and the
// apply answered field_exists only, the choices left as they were.
test('schema-apply changes the color and the label of the existing choices of a single select, given by their ids', () => {
  const fake = fakeBaserow();
  const run = (mode, fields) => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode, schema: { baseId: 20, tables: [{ name: 'Deals', fields }] } }));
  const values = [{ id: 1, value: 'Opened', color: 'darker-blue' }, { id: 2, value: 'Won', color: 'darker-green' }, { value: 'Lost', color: 'red' }];
  const plan = run('plan', [{ name: 'Stage', type: 'single_select', values }]);
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  const planned = plan.actions.find(a => a.type === 'update_select_options');
  assert.ok(planned, JSON.stringify(plan.actions));
  assert.deepEqual(planned.changedOptions, [
    { id: 1, value: 'Opened', color: 'darker-blue', was: { value: 'Open', color: 'blue' } },
    { id: 2, value: 'Won', color: 'darker-green', was: { value: 'Won', color: 'green' } }
  ]);
  assert.deepEqual(planned.missingOptions, [{ value: 'Lost', color: 'red' }]);
  assert.ok(!(fake.state.patches || []).length, 'a plan changes nothing');
  const done = run('apply', [{ name: 'Stage', type: 'single_select', values }]);
  assert.equal(done.status, 'ok', JSON.stringify(done.error));
  assert.deepEqual(done.warnings, []);
  assert.deepEqual(fake.state.patches.map(p => p.body.select_options), [[
    { id: 1, value: 'Opened', color: 'darker-blue' }, { id: 2, value: 'Won', color: 'darker-green' }, { value: 'Lost', color: 'red' }
  ]]);
  assert.deepEqual(fake.state.fields[30].find(f => f.name === 'Stage').select_options.map(o => [o.id, o.value, o.color]),
    [[1, 'Opened', 'darker-blue'], [2, 'Won', 'darker-green'], [9000, 'Lost', 'red']]);
  // the same values again: nothing to change, no call
  const again = run('apply', [{ name: 'Stage', type: 'single_select', values: [{ id: 1, value: 'Opened', color: 'darker-blue' }] }]);
  assert.equal(again.status, 'ok');
  assert.ok(!again.actions.some(a => a.type === 'update_select_options'));
  assert.equal(fake.state.patches.length, 1);
});

test('schema-apply keeps the choices it is not given, and changes those of a multiple select given by their value', () => {
  const fake = fakeBaserow();
  fake.state.fields[30].push({ id: 304, name: 'Tags', type: 'multiple_select', table_id: 30,
    select_options: [{ id: 5, value: 'Hot', color: 'light-red' }, { id: 6, value: 'Cold', color: 'light-blue' }, { id: 7, value: 'Later', color: 'light-gray' }] });
  const run = fields => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ name: 'Deals', fields }] } }));
  // a choice by its value with a color, a choice by its id with a new label, a plain value already there (its color
  // kept: a string gives no color), a new plain value; the type left out on an existing select
  const done = run([{ name: 'Tags', values: [{ value: 'Hot', color: 'dark-red' }, { id: 6, value: 'Frozen' }, 'Later', 'Maybe'] }]);
  assert.equal(done.status, 'ok', JSON.stringify(done.error));
  assert.deepEqual(done.warnings, []);
  assert.deepEqual(fake.state.fields[30].find(f => f.name === 'Tags').select_options.map(o => [o.id, o.value, o.color]),
    [[5, 'Hot', 'dark-red'], [6, 'Frozen', 'light-blue'], [7, 'Later', 'light-gray'], [9000, 'Maybe', 'light-red']]);
  // the choices left out stay, none is deleted
  const kept = run([{ name: 'Tags', type: 'multiple_select', values: [{ id: 5, color: 'darker-red' }] }]);
  assert.equal(kept.status, 'ok', JSON.stringify(kept.error));
  assert.deepEqual(fake.state.fields[30].find(f => f.name === 'Tags').select_options.map(o => [o.id, o.value, o.color]),
    [[5, 'Hot', 'darker-red'], [6, 'Frozen', 'light-blue'], [7, 'Later', 'light-gray'], [9000, 'Maybe', 'light-red']]);
});

test('schema-apply warns when a choice cannot be changed: an unknown id, a change Baserow did not keep, a change Baserow refused', () => {
  const fake = fakeBaserow();
  const run = (mode, fields) => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode, schema: { baseId: 20, tables: [{ name: 'Deals', fields }] } }));
  const unknown = run('plan', [{ name: 'Stage', type: 'single_select', values: [{ id: 99, value: 'Open', color: 'darker-blue' }] }]);
  assert.equal(unknown.status, 'ok', JSON.stringify(unknown.error));
  const warning = unknown.warnings.find(w => w.code === 'select_option_unknown');
  assert.ok(warning, JSON.stringify(unknown.warnings));
  assert.match(warning.message, /Stage has no choice of id 99.*Open \(1\), Won \(2\)/);
  assert.ok(!unknown.actions.some(a => a.type === 'update_select_options'), 'nothing to change');
  // Baserow answers the field with the old color
  fake.state.keepSelectColors = true;
  const ignored = run('apply', [{ name: 'Stage', type: 'single_select', values: [{ id: 1, color: 'darker-blue' }] }]);
  assert.equal(ignored.status, 'ok', JSON.stringify(ignored.error));
  const notKept = ignored.warnings.find(w => w.code === 'select_options_not_changed');
  assert.ok(notKept, JSON.stringify(ignored.warnings));
  assert.match(notKept.message, /Open \(1\): color darker-blue asked, blue kept/);
  // Baserow refuses the change: the apply says so and nothing of the field changed
  fake.state.keepSelectColors = false;
  fake.state.refuseSelectOptions = true;
  const refused = run('apply', [{ name: 'Stage', type: 'single_select', values: [{ id: 1, color: 'not-a-color' }] }]);
  assert.equal(refused.status, 'error');
  assert.match(refused.error.message, /Change the choices of Deals\.Stage.*Invalid color/);
  assert.deepEqual(fake.state.fields[30].find(f => f.name === 'Stage').select_options.map(o => o.color), ['blue', 'green']);
});

// Usage feedback (07/12): a formula field renamed alone was refused ("formula: This field is required"), the apply sending
// {name, type} while its plan said {name}; giving the current formula changed nothing, the tool dropping it as unchanged.
test('schema-apply renames a formula or a lookup field with what defines it, and its plan shows the change as sent', () => {
  const fake = fakeBaserow();
  fake.state.fields[30].push({ id: 305, name: 'Total', type: 'formula', formula: "concat(field('Name'), '!')", formula_type: 'text', table_id: 30 });
  fake.state.fields[30].push({ id: 306, name: 'Company city', type: 'lookup', through_field_id: 303, target_field_id: 311, table_id: 30 });
  const schema = fields => ({ baseId: 20, tables: [{ name: 'Deals', fields }] });
  const run = (mode, fields) => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode, schema: schema(fields) }));
  const plan = run('plan', [{ name: 'Total', rename: 'Grand total' }, { name: 'Company city', rename: 'City' }]);
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  const planned = plan.actions.filter(a => a.type === 'update_field');
  assert.deepEqual(planned.map(a => a.patch), [
    { name: 'Grand total', type: 'formula', formula: "concat(field('Name'), '!')" },
    { name: 'City', type: 'lookup', through_field_id: 303, target_field_id: 311 }
  ]);
  // the current formula given with the rename is the same change
  const done = run('apply', [{ name: 'Total', rename: 'Grand total', type: 'formula', formula: "concat(field('Name'), '!')" }, { name: 'Company city', rename: 'City' }]);
  assert.equal(done.status, 'ok', JSON.stringify(done.error));
  const byName = (a, b) => a.name.localeCompare(b.name);
  assert.deepEqual(fake.state.patches.map(p => p.body).sort(byName), planned.map(a => a.patch).sort(byName), 'the apply sends what the plan showed');
  assert.deepEqual(fake.state.fields[30].filter(f => f.id >= 305).map(f => f.name), ['Grand total', 'City']);
  assert.equal(fake.state.fields[30].find(f => f.id === 305).formula, "concat(field('Name'), '!')");
});

test('schema-apply creates a formula after the link it reads, and names the related field as asked', () => {
  const fake = fakeBaserow();
  fake.state.tables.push({ id: 31, name: 'Companies', baseId: 20 });
  fake.state.fields[31] = [{ id: 311, name: 'Name', type: 'text', primary: true, table_id: 31 }];
  const result = plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema: { baseId: 20, tables: [{ name: 'Deals', fields: [
    { name: 'Client label', type: 'formula', formula: "join(lookup('Account', 'Name'), ', ')" },
    { name: 'Account', type: 'link_row', targetTable: 'Companies', relatedFieldName: 'Deals of the company' }
  ] }] } }));
  assert.equal(result.status, 'ok', JSON.stringify(result.error));
  const order = fake.state.calls.filter(c => c.name === 'TableCreateColumn').map(c => JSON.parse(c.params.data).name);
  assert.deepEqual(order, ['Account', 'Client label'], 'the link first, then the formula that reads it');
  assert.ok(fake.state.fields[31].some(f => f.name === 'Deals of the company'), fake.state.fields[31].map(f => f.name).join(', '));
});

// TigoAccess 1ca4964b (test-nocode, 17/11): a schema naming a new base and no workspace failed with "Cannot create base
// without an existing or newly created workspace id". It follows the rule of nocode-app-create now: the only workspace,
// else the one No Code Studio made for the user, else the user chooses; none: no_workspace. A workspace is never made.
test('schema-apply puts a new base without a workspace where nocode-app-create would, and never makes a workspace', () => {
  const schema = { baseName: 'Leave', tables: [{ name: 'Requests', fields: [{ name: 'Name', type: 'text' }] }] };
  const only = fakeBaserow();
  const plan = load(only.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema });
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  assert.deepEqual(plain(plan.actions.find(a => a.type === 'workspace_chosen')),
    { type: 'workspace_chosen', message: 'The schema names no workspace: the new base goes to the only workspace of the user.', workspaceId: 10, workspaceName: 'Team' });
  assert.equal(plan.actions.find(a => a.type === 'create_base').workspaceId, 10);
  const applied = load(only.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema });
  assert.equal(applied.status, 'ok', JSON.stringify(applied.error));
  assert.deepEqual(only.state.bases.filter(b => b.name === 'Leave').map(b => b.workspaceId), [10]);
  assert.ok(!only.state.calls.some(c => c.name === '_api_workspaces__POST'), 'no workspace made');

  // several: the one named after the user's e-mail
  const own = fakeBaserow();
  own.state.workspaces.push({ id: 11, name: 'Convertigo NoCode Databases - person@example.invalid' });
  own.state.bases.push({ id: 21, name: 'Notes', workspaceId: 11 });
  const mine = load(own.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema });
  assert.equal(mine.status, 'ok', JSON.stringify(mine.error));
  assert.match(mine.actions.find(a => a.type === 'workspace_chosen').message, /the workspace No Code Studio made for the user/);
  assert.deepEqual(own.state.bases.filter(b => b.name === 'Leave').map(b => b.workspaceId), [11]);

  // several and none of them the user's: the user chooses, nothing is written
  const several = fakeBaserow();
  several.state.workspaces.push({ id: 11, name: 'Other' });
  several.state.bases.push({ id: 21, name: 'Notes', workspaceId: 11 });
  const choose = load(several.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema });
  assert.equal(choose.status, 'error');
  assert.equal(choose.error.code, 'workspace_required');
  assert.match(choose.error.message, /^Nothing was changed: the schema names no workspace for the new base Leave and the user has several Baserow workspaces\. Ask the user which one \(workspaces lists them\), then give workspaceId with baseName\.$/);
  assert.deepEqual(plain(choose.error.workspaces.map(w => [w.id, w.name, w.baseCount])), [[10, 'Team', 1], [11, 'Other', 1]]);
  assert.ok(!several.state.calls.some(c => /_POST$|TableCreateColumn/.test(c.name)), 'nothing is written');

  // none: no_workspace, and no workspace made even with create.workspace
  const none = fakeBaserow();
  none.state.bases = [];
  none.state.tables = [];
  const empty = load(none.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', schema, create: { workspace: true } });
  assert.equal(empty.error.code, 'no_workspace');
  assert.match(empty.error.message, /Ask them to open Home \(Database\) in the side menu of No Code Studio once, then retry; this tool does not create a workspace on its own\./);
  assert.ok(!none.state.calls.some(c => /_POST$/.test(c.name)), 'no workspace and no base made');

  // a base of that name in the user's catalog is still found, in any workspace
  const existing = load(several.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema: { baseName: 'Notes', tables: [{ name: 'Requests' }] } });
  assert.equal(existing.status, 'ok', JSON.stringify(existing.error));
  assert.equal(existing.actions.find(a => a.type === 'base_exists').baseId, 21);
});

test('nocode-app-create and schema-apply choose the workspace with the same rule', () => {
  const C8O = load(fakeBaserow().transport).C8O;
  const W = C8O.nocodeBaserow.defaultWorkspace;
  const catalog = workspaces => ({ workspaces, bases: [] });
  assert.deepEqual(plain(W(catalog([{ id: 1, name: 'A' }]), 'nocode:someone@example.invalid')), { workspace: { id: 1, name: 'A' }, reason: 'the only workspace of the user' });
  assert.equal(W(catalog([{ id: 1, name: 'A' }, { id: 2, name: 'Databases - someone@example.invalid' }]), 'nocode:someone@example.invalid').workspace.id, 2);
  assert.equal(W(catalog([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]), 'someone@example.invalid').error.code, 'workspace_required');
  assert.equal(W(catalog([]), 'someone@example.invalid').error.code, 'no_workspace');
  assert.match(fs.readFileSync(path.join(root, 'js/nocode_app.js'), 'utf8'), /var choice = C8O\.nocodeBaserow\.defaultWorkspace\(catalog, user\);/);
});

// Usage feedback (07/12): a field renamed with nocode-baserow-schema-apply was followed by the field('…') of its table,
// not by the lookup('<link>', '<field>') of the formulas of other tables, which went in error with every field reading
// them; and a field could stay in error once its source was right again, until saved again by hand.
function fakeBaseWithLookups() {
  const fake = fakeBaserow();
  const s = fake.state;
  s.tables.push({ id: 40, name: 'Shops', baseId: 20 }, { id: 41, name: 'Floors', baseId: 20 }, { id: 42, name: 'Cats', baseId: 20 });
  const gone = 'references the deleted or unknown field Category (text) in table Shops';
  s.fields[40] = [
    { id: 401, name: 'Name', type: 'text', primary: true, table_id: 40 },
    { id: 402, name: 'Category (text)', type: 'text', table_id: 40 },
    { id: 403, name: 'Upper', type: 'formula', formula: "upper(field('Category (text)'))", table_id: 40 }
  ];
  s.fields[41] = [
    { id: 411, name: 'Name', type: 'text', primary: true, table_id: 41 },
    { id: 412, name: 'Shop', type: 'link_row', link_row_table_id: 40, table_id: 41 },
    { id: 413, name: 'Category', type: 'formula', formula: "join(lookup('Shop', 'Category (text)'), '')", table_id: 41 },
    { id: 414, name: 'Shop names', type: 'formula', formula: "join(lookup('Shop', 'Name'), ', ')", table_id: 41 },
    { id: 415, name: 'Count', type: 'formula', formula: 'count(lookup("Shop", "Category (text)"))', table_id: 41 }
  ];
  s.fields[42] = [
    { id: 421, name: 'Name', type: 'text', primary: true, table_id: 42 },
    { id: 422, name: 'Post', type: 'link_row', link_row_table_id: 41, table_id: 42 },
    { id: 423, name: 'Post category', type: 'formula', formula: "join(lookup('Post', 'Category'), '')", table_id: 42, error: gone, formula_type: 'invalid' },
    { id: 424, name: 'Post category (lookup)', type: 'lookup', through_field_id: 422, target_field_id: 413, table_id: 42, error: gone },
    { id: 425, name: 'Talent', type: 'formula', formula: "join(field('Post category (lookup)'), '+')", table_id: 42, error: gone, formula_type: 'invalid' },
    { id: 426, name: 'Broken', type: 'formula', formula: "concat(field('Post category'), field('Nowhere'))", table_id: 42, error: 'references the deleted or unknown field Nowhere', formula_type: 'invalid' }
  ];
  // as Baserow, a field saved is computed again: in error when it names a field its table (or the linked one) has not
  const byName = (table, name) => (s.fields[table] || []).find(f => f.name === name);
  s.missingReference = field => {
    let missing = null;
    if (field.type === 'formula') {
      for (const m of String(field.formula).matchAll(/field\('([^']*)'\)|lookup\((['"])([^'"]*)\2, *(['"])([^'"]*)\4\)/g)) {
        if (m[1] != null && !byName(field.table_id, m[1])) missing = m[1];
        if (m[3] != null) {
          const link = byName(field.table_id, m[3]);
          if (!link || !byName(link.link_row_table_id, m[5])) missing = m[5];
        }
      }
    }
    return missing;
  };
  s.computeErrors = field => { field.error = null; };
  fake.gone = gone;
  return fake;
}

test('schema-apply plans the rewrite of the lookups of other tables reading a renamed field, and the fields in error to compute again', () => {
  const fake = fakeBaseWithLookups();
  const plan = plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema: { baseId: 20, tables: [{ name: 'Shops', fields: [{ name: 'Category (text)', rename: 'Category name' }] }] } }));
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  const rewrites = plan.actions.filter(a => a.type === 'rewrite_lookup');
  assert.deepEqual(rewrites.map(a => [a.table, a.field, a.formula]), [
    ['Floors', 'Category', "join(lookup('Shop', 'Category name'), '')"],
    ['Floors', 'Count', 'count(lookup("Shop", "Category name"))']
  ]);
  assert.deepEqual(rewrites[0].patch, { name: 'Category', type: 'formula', formula: "join(lookup('Shop', 'Category name'), '')" });
  assert.equal(rewrites[0].previousFormula, "join(lookup('Shop', 'Category (text)'), '')");
  // the field('…') of its own table are Baserow's: not rewritten
  assert.ok(!rewrites.some(a => a.table === 'Shops'));
  assert.deepEqual(plan.actions.filter(a => a.type === 'recalculate_field').map(a => a.field), ['Post category', 'Post category (lookup)', 'Broken', 'Talent']);
  assert.ok(!fake.state.patches, 'a plan writes nothing');
});

test('schema-apply rewrites the lookups of other tables reading a renamed field, then computes again the fields left in error', () => {
  const fake = fakeBaseWithLookups();
  const done = plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', readBack: false, schema: { baseId: 20, tables: [{ name: 'Shops', fields: [{ name: 'Category (text)', rename: 'Category name' }] }] } }));
  assert.equal(done.status, 'ok', JSON.stringify(done.error));
  const f = id => Object.values(fake.state.fields).flat().find(x => x.id === id);
  assert.equal(f(402).name, 'Category name');
  assert.equal(f(413).formula, "join(lookup('Shop', 'Category name'), '')");
  assert.equal(f(415).formula, 'count(lookup("Shop", "Category name"))');
  assert.equal(f(414).formula, "join(lookup('Shop', 'Name'), ', ')", 'a lookup of another field is left as it is');
  // the rename, the two rewrites, then the fields in error nearest first, saved as they are
  assert.deepEqual(fake.state.patches.map(p => p.id), [402, 413, 415, 423, 424, 426, 425], 'a field Baserow refuses to save is tried once');
  assert.deepEqual(fake.state.patches[4].body, { name: 'Post category (lookup)', type: 'lookup', through_field_id: 422, target_field_id: 413 });
  assert.deepEqual(fake.state.patches[6].body, { name: 'Talent', type: 'formula', formula: "join(field('Post category (lookup)'), '+')" });
  assert.deepEqual([423, 424, 425].map(id => f(id).error), [null, null, null]);
  assert.deepEqual(done.recalculated.map(r => [r.field, r.inError]), [['Post category', false], ['Post category (lookup)', false], ['Talent', false]]);
  // a formula naming a field that does not exist stays in error: said once, with Baserow's reason
  const left = done.warnings.filter(w => w.code === 'field_in_error');
  assert.deepEqual(left.map(w => w.field), ['Broken']);
  assert.match(left[0].message, /keeps it in error \(saved again: ERROR_WITH_FORMULA Error with formula: references the deleted or unknown field Nowhere/);
});

test('schema-apply saves again a formula given as it is while Baserow shows it in error', () => {
  const fake = fakeBaseWithLookups();
  fake.state.fields[41].find(x => x.id === 413).error = fake.gone;
  const run = mode => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode, readBack: false, schema: { baseId: 20, tables: [{ name: 'Floors', fields: [{ name: 'Category', type: 'formula', formula: "join(lookup('Shop', 'Category (text)'), '')" }] }] } }));
  const plan = run('plan');
  const update = plan.actions.find(a => a.type === 'update_field');
  assert.match(update.message, /saved again to compute it again \(in error: references the deleted or unknown field Category \(text\)/);
  assert.deepEqual(update.patch, { name: 'Category', type: 'formula', formula: "join(lookup('Shop', 'Category (text)'), '')" });
  const done = run('apply');
  assert.equal(done.status, 'ok', JSON.stringify(done.error));
  assert.equal(fake.state.fields[41].find(x => x.id === 413).error, null);
  // then what reads it: Post category, its lookup and Talent
  assert.deepEqual(done.recalculated.filter(r => !r.inError).map(r => r.field), ['Post category', 'Post category (lookup)', 'Talent']);
  // without an error, the same formula changes nothing
  assert.ok(!plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema: { baseId: 20, tables: [{ name: 'Floors', fields: [{ name: 'Category', type: 'formula', formula: "join(lookup('Shop', 'Category (text)'), '')" }] }] } })).actions.some(a => a.type === 'update_field'));
});

// Usage feedback 11/12: the workspace a user named was not found in 39 workspaces answered in 4 pages (82,000
// characters), the catalog filtered by base or table only; the agent created a workspace and a base of that name, maybe
// a second one beside an empty workspace, which the catalog does not list (it reads workspaces through their bases).
test('the catalog lists the empty workspaces of the user, and a workspace found by its name, case and accents ignored', () => {
  const fake = fakeBaserow();
  fake.state.workspaces.push({ id: 11, name: 'Équipe Été' });
  const C8O = load(fake.transport).C8O;
  const all = C8O.nocodeBaserow.catalogList({ token: 't', view: 'compact' });
  assert.deepEqual(plain(all.workspaces).map(w => [w.id, w.name, w.bases.length]), [[10, 'Team', 1], [11, 'Équipe Été', 0]]);
  assert.doesNotMatch(JSON.stringify(all), /someone@example/);
  const named = C8O.nocodeBaserow.catalogList({ token: 't', workspaceName: ' equipe ete ', view: 'compact' });
  assert.deepEqual(plain(named.workspaces), [{ id: 11, name: 'Équipe Été', bases: [] }]);
  assert.equal(named.closestWorkspaces, undefined);
  const team = C8O.nocodeBaserow.catalogList({ token: 't', workspaceName: 'TEAM', view: 'compact' });
  assert.deepEqual(plain(team.workspaces), [{ id: 10, name: 'Team', bases: [{ id: 20, name: 'Sales', tables: [{ id: 30, name: 'Deals' }] }] }]);
  // the full view, the Assistant's table picker, is unchanged
  const full = C8O.nocodeBaserow.catalogList({ token: 't' });
  assert.deepEqual(plain(full.workspaces).map(w => w.id), [10]);
});

test('a workspace name that matches none answers the closest names and asks to ask the user', () => {
  const fake = fakeBaserow();
  fake.state.workspaces.push({ id: 11, name: 'Atelier Robotique' }, { id: 12, name: 'Comptabilité 2026' }, { id: 13, name: 'Robotics lab' });
  const C8O = load(fake.transport).C8O;
  const answer = plain(C8O.nocodeBaserow.catalogList({ token: 't', workspaceName: 'atelier robotiques', view: 'names' }));
  assert.equal(answer.status, 'ok');
  assert.deepEqual(answer.workspaces, []);
  assert.deepEqual(answer.closestWorkspaces, [{ id: 11, name: 'Atelier Robotique' }]);
  assert.match(answer.notes.join(' '), /No workspace of the user is named atelier robotiques \(case and accents ignored\); the closest: Atelier Robotique\. Ask the user which workspace they mean before anything else: never create a workspace of that name without their answer\./);
  const none = plain(C8O.nocodeBaserow.catalogList({ token: 't', workspaceName: 'Zzz', view: 'compact' }));
  assert.deepEqual(none.closestWorkspaces, []);
  assert.match(none.notes.join(' '), /none is close/);
});

test('the names view answers 39 workspaces in one page, with their bases and their number of tables', () => {
  const fake = fakeBaserow();
  for (let w = 0; w < 39; w++) {
    fake.state.workspaces.push({ id: 100 + w, name: 'Espace de travail partagé numéro ' + w });
    for (let b = 0; b < 2; b++) {
      const base = { id: 1000 + w * 10 + b, name: 'Base de données de suivi ' + w + '.' + b, workspaceId: 100 + w };
      fake.state.bases.push(base);
      for (let t = 0; t < 8; t++) fake.state.tables.push({ id: 10000 + w * 100 + b * 10 + t, name: 'Table des enregistrements ' + t, baseId: base.id });
    }
  }
  fake.state.workspaces.push({ id: 999, name: 'Vide' });
  const C8O = load(fake.transport).C8O;
  const compact = C8O.nocodeBaserow.catalogList({ token: 't', view: 'compact' });
  const names = plain(C8O.nocodeBaserow.catalogList({ token: 't', view: 'names' }));
  assert.ok(JSON.stringify(compact, null, 2).length > 50000, 'the compact view of such an account takes several pages');
  assert.ok(JSON.stringify(names, null, 2).length < 14000, 'one page: ' + JSON.stringify(names, null, 2).length);
  assert.equal(names.view, 'names');
  assert.equal(names.workspaces.length, 41);
  assert.deepEqual(names.workspaces[1], { id: 100, name: 'Espace de travail partagé numéro 0', bases: ['Base de données de suivi 0.0 (1000, 8 tables)', 'Base de données de suivi 0.1 (1001, 8 tables)'] });
  assert.deepEqual(names.workspaces[40], { id: 999, name: 'Vide', bases: [] });
  // more bases than one page holds: counted, not named
  for (let b = 0; b < 400; b++) fake.state.bases.push({ id: 50000 + b, name: 'Une base de plus au nom assez long ' + b, workspaceId: 100 });
  const counted = plain(C8O.nocodeBaserow.catalogList({ token: 't', view: 'names' }));
  assert.ok(JSON.stringify(counted, null, 2).length < 14000, 'one page: ' + JSON.stringify(counted, null, 2).length);
  assert.equal(counted.workspaces[1].baseCount, 402);
  assert.match(counted.notes.join(' '), /call again with workspaceId or workspaceName/);
});

test('the catalog tool passes workspaceName to the catalog, and nocode-app-create keeps its default workspace among those holding bases', () => {
  const fake = fakeBaserow();
  fake.state.workspaces.push({ id: 11, name: 'Équipe' });
  const answer = runSequenceStep('tools_nocode_baserow_catalog_list.yaml', { workspaceName: 'equipe', view: 'compact' }, fake.transport);
  assert.deepEqual(answer.workspaces, [{ id: 11, name: 'Équipe', bases: [] }]);
  const app = fs.readFileSync(path.join(root, 'js/nocode_app.js'), 'utf8');
  assert.equal(app.match(/catalogList\(\{ token: opts\.token, view: "compact", emptyWorkspaces: false \}\)/g).length, 2);
});

// Usage feedback 11/12: mode plan refused « Cannot create base without an existing or newly created workspace id » what
// mode apply accepted (a new workspace, its base and a table); a workspace named by the user was created again.
test('schema-apply plans what apply makes: a new workspace, its base and a table', () => {
  const schema = { workspaceName: 'Nouvel espace', baseName: 'Ventes', tables: [{ name: 'Clients', fields: [{ name: 'Nom', type: 'text' }] }] };
  const fake = fakeBaserow();
  const C8O = load(fake.transport).C8O;
  const plan = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', create: { workspace: true }, schema, view: 'compact' }));
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  assert.deepEqual(plan.actions.map(a => a.type).slice(0, 3), ['create_workspace', 'create_base', 'create_table']);
  assert.equal(plan.actions[1].workspaceId, null);
  assert.equal(fake.state.workspaces.length, 1, 'a plan writes nothing');
  const applied = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', create: { workspace: true }, schema, view: 'compact' }));
  assert.equal(applied.status, 'ok', JSON.stringify(applied.error));
  assert.deepEqual(applied.actions.map(a => a.type).slice(0, 3), ['create_workspace', 'create_base', 'create_table']);
  assert.deepEqual(fake.state.workspaces.map(w => w.name), ['Team', 'Nouvel espace']);
  // a base named like one of another workspace is still a new base of the new workspace
  const other = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', create: { workspace: true }, view: 'compact',
    schema: { workspaceName: 'Troisième', baseName: 'Sales', tables: [{ name: 'Deals', fields: [] }] } }));
  assert.equal(other.status, 'ok', JSON.stringify(other.error));
  assert.deepEqual(other.actions.map(a => a.type).slice(0, 3), ['create_workspace', 'create_base', 'create_table']);
});

test('schema-apply finds an empty workspace by its name, case and accents ignored, instead of creating a second one', () => {
  const fake = fakeBaserow();
  fake.state.workspaces.push({ id: 11, name: 'Équipe Été' });
  const C8O = load(fake.transport).C8O;
  const applied = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', create: { workspace: true }, view: 'compact',
    schema: { workspaceName: 'equipe ete', baseName: 'Suivi', tables: [{ name: 'Lignes', fields: [] }] } }));
  assert.equal(applied.status, 'ok', JSON.stringify(applied.error));
  assert.deepEqual(applied.actions[0], { type: 'workspace_exists', message: 'Workspace already exists.', workspaceId: 11, workspaceName: 'Équipe Été' });
  assert.equal(fake.state.workspaces.length, 2, 'no second workspace');
  assert.equal(fake.state.bases.find(b => b.name === 'Suivi').workspaceId, 11);
});

test('a workspace name that matches none is answered with the closest names: asked of the user, never created twice', () => {
  const fake = fakeBaserow();
  fake.state.workspaces.push({ id: 11, name: 'Atelier Robotique' });
  const C8O = load(fake.transport).C8O;
  const schema = { workspaceName: 'Atelier robotiques', baseName: 'Pièces', tables: [{ name: 'Stock', fields: [] }] };
  const missing = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', schema, view: 'compact' }));
  assert.equal(missing.status, 'error');
  assert.equal(missing.error.code, 'workspace_not_found');
  assert.deepEqual(missing.error.closestWorkspaces, [{ id: 11, name: 'Atelier Robotique' }]);
  assert.match(missing.error.message, /^Nothing was changed: no workspace of the user is named Atelier robotiques \(case and accents ignored\); the closest: Atelier Robotique \(11\)\. Ask the user which workspace they mean, then give its workspaceId/);
  const planned = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'plan', create: { workspace: true }, schema, view: 'compact' }));
  assert.equal(planned.status, 'ok');
  assert.deepEqual(planned.warnings.map(w => w.code), ['workspace_name_close']);
  const refused = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', create: { workspace: true }, schema, view: 'compact' }));
  assert.equal(refused.error.code, 'workspace_name_close');
  assert.match(refused.error.message, /call again with create\.newWorkspaceConfirmed: true/);
  assert.equal(fake.state.workspaces.length, 2, 'nothing created');
  const confirmed = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', create: { workspace: true, newWorkspaceConfirmed: true }, schema, view: 'compact' }));
  assert.equal(confirmed.status, 'ok', JSON.stringify(confirmed.error));
  assert.deepEqual(fake.state.workspaces.map(w => w.name), ['Team', 'Atelier Robotique', 'Atelier robotiques']);
  // no close name: created as before
  const fresh = plain(C8O.nocodeBaserow.schemaApply({ token: 't', mode: 'apply', create: { workspace: true }, view: 'compact',
    schema: { workspaceName: 'Zoologie', baseName: 'Animaux', tables: [{ name: 'Espèces', fields: [] }] } }));
  assert.equal(fresh.status, 'ok', JSON.stringify(fresh.error));
});

// test-nocode 15/12: the agent told the user the No Code tools could not total the linked rows of a day, nor set the
// decimals of a formula or the row label of a table, though Baserow and the schema read (nocode-baserow-schema-get) have
// them. Rollup and count fields are created like a lookup (through, targetField, rollupFunction).
test('schema-apply creates rollup and count fields over a link, after the link, with the function and the decimals asked', () => {
  const fake = fakeBaserow();
  fake.state.tables.push({ id: 31, name: 'Companies', baseId: 20 });
  fake.state.fields[31] = [{ id: 311, name: 'Name', type: 'text', primary: true, table_id: 31 }, { id: 312, name: 'Revenue', type: 'number', table_id: 31 }];
  const run = (mode, fields) => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode, schema: { baseId: 20, tables: [{ name: 'Deals', fields }] } }));
  const fields = [
    { name: 'Average revenue', type: 'rollup', through: 'Accounts', targetField: 'Revenue', rollupFunction: 'average', decimals: 1 },
    { name: 'Accounts count', type: 'count', through: 'Accounts' },
    { name: 'Total revenue', type: 'rollup', through: 'Accounts', targetField: 'Revenue' },
    { name: 'Accounts', type: 'link_row', targetTable: 'Companies' }
  ];
  const plan = run('plan', fields);
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  assert.deepEqual(plan.actions.filter(a => a.type === 'create_field').map(a => a.field), ['Accounts', 'Average revenue', 'Accounts count', 'Total revenue']);
  const done = run('apply', fields);
  assert.equal(done.status, 'ok', JSON.stringify(done.error));
  const bodies = fake.state.calls.filter(c => c.name === 'TableCreateColumn').map(c => JSON.parse(c.params.data));
  const link = fake.state.fields[30].find(f => f.name === 'Accounts');
  assert.deepEqual(bodies.slice(1), [
    { name: 'Average revenue', type: 'rollup', rollup_function: 'avg', number_decimal_places: 1, through_field_id: link.id, target_field_id: 312 },
    { name: 'Accounts count', type: 'count', through_field_id: link.id },
    { name: 'Total revenue', type: 'rollup', rollup_function: 'sum', through_field_id: link.id, target_field_id: 312 }
  ]);
  // what is missing is said before anything is written
  for (const [field, pattern] of [
    [{ name: 'X', type: 'rollup', through: 'Company', targetField: 'Revenue', rollupFunction: 'total of' }, /unknown rollupFunction total of \(one of sum, min, max, avg/],
    [{ name: 'X', type: 'count', rollupFunction: 'sum', through: 'Company' }, /rollupFunction is for a rollup field, not a count field/],
    [{ name: 'X', type: 'rollup', decimals: 11, through: 'Company', targetField: 'Revenue' }, /decimals must be a whole number from 0 to 10/]
  ]) {
    assert.match(run('apply', [field]).error.message, pattern);
  }
  assert.match(run('apply', [{ name: 'X', type: 'rollup', targetField: 'Revenue' }]).error.message, /Rollup field X needs through, the link_row field of its table/);
  assert.match(run('apply', [{ name: 'X', type: 'rollup', through: 'Company' }]).error.message, /Rollup field X needs targetField, the field of the linked table/);
  assert.match(run('apply', [{ name: 'X', type: 'count', through: 'Stage' }]).error.message, /through Stage is a single_select field, not a link_row field/);
});

test('schema-apply gives a formula its decimals, and changes those of an existing formula or rollup and the function of a rollup', () => {
  const fake = fakeBaserow();
  fake.state.fields[30].push({ id: 305, name: 'Margin', type: 'formula', formula: "field('Amount') / 3", formula_type: 'number', number_decimal_places: 0, table_id: 30 });
  fake.state.fields[30].push({ id: 306, name: 'Total', type: 'rollup', through_field_id: 303, target_field_id: 312, rollup_function: 'sum', number_decimal_places: 0, table_id: 30 });
  const run = (mode, fields) => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode, schema: { baseId: 20, tables: [{ name: 'Deals', fields }] } }));
  const fields = [
    { name: 'Ratio', type: 'formula', formula: "field('Margin') / 7", decimals: 2 },
    { name: 'Margin', type: 'formula', decimals: 1 },
    { name: 'Total', type: 'rollup', decimals: 2, rollupFunction: 'max' }
  ];
  const plan = run('plan', fields);
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  assert.deepEqual(plan.actions.filter(a => a.type === 'update_field').map(a => [a.field, a.message]), [
    ['Margin', 'Change field: decimals 1.'], ['Total', 'Change field: decimals 2, rollupFunction max.']]);
  const done = run('apply', fields);
  assert.equal(done.status, 'ok', JSON.stringify(done.error));
  assert.deepEqual(JSON.parse(fake.state.calls.find(c => c.name === 'TableCreateColumn').params.data), { name: 'Ratio', type: 'formula', number_decimal_places: 2, formula: "field('Margin') / 7" });
  assert.deepEqual(fake.state.patches.map(p => p.body), [
    { number_decimal_places: 1, type: 'formula', name: 'Margin', formula: "field('Amount') / 3" },
    { number_decimal_places: 2, rollup_function: 'max', type: 'rollup', name: 'Total', through_field_id: 303, target_field_id: 312 }
  ], 'a change of a computed field carries what defines it');
  // the same decimals again change nothing; a rollup given without its function keeps it
  fake.state.patches = [];
  assert.equal(run('apply', [{ name: 'Margin', type: 'formula', decimals: 1 }, { name: 'Total', type: 'rollup', through: 'Company', targetField: 'Revenue' }]).status, 'ok');
  assert.deepEqual(fake.state.patches, []);
  // decimals without the type of the field: said, not silently dropped
  assert.match(run('plan', [{ name: 'Margin', decimals: 3 }]).warnings.find(w => w.code === 'decimals_need_type').message, /give its type \(formula\) with it/);
});

test('schema-apply makes another existing field the row label of a table, never a link, and gives a new table a non-text primary field', () => {
  const fake = fakeBaserow();
  fake.state.fields[30].push({ id: 305, name: 'Label', type: 'formula', formula: "concat(field('Name'), ' - ', field('Stage'))", table_id: 30 });
  const run = (mode, tables, extra = {}) => plain(load(fake.transport).C8O.nocodeBaserow.schemaApply({ token: 't', mode, schema: { baseId: 20, tables }, ...extra }));
  const plan = run('plan', [{ name: 'Deals', primaryField: 'Label' }]);
  assert.equal(plan.status, 'ok', JSON.stringify(plan.error));
  assert.deepEqual(plan.actions.filter(a => a.type === 'change_primary_field').map(a => [a.field, a.previous]), [['Label', 'Name']]);
  assert.equal(fake.state.primaryChanges, undefined, 'a plan changes nothing');
  assert.equal(run('apply', [{ name: 'Deals', primaryField: 'Label' }]).status, 'ok');
  assert.deepEqual(fake.state.primaryChanges, [305]);
  assert.deepEqual(fake.state.fields[30].filter(f => f.primary).map(f => f.name), ['Label']);
  // the field that is already the primary one: nothing to do
  assert.equal(run('apply', [{ name: 'Deals', primaryField: 'Label' }]).status, 'ok');
  assert.deepEqual(fake.state.primaryChanges, [305]);
  // a link is never the primary field: said, nothing changed
  const link = run('apply', [{ name: 'Deals', primaryField: 'Company' }]);
  assert.equal(link.status, 'ok', JSON.stringify(link.error));
  assert.match(link.warnings.find(w => w.code === 'primary_field_type').message, /does not hold a link field as the primary field/);
  assert.deepEqual(fake.state.primaryChanges, [305]);
  // a name that is no field of the table is still refused before anything is written
  assert.equal(run('apply', [{ name: 'Deals', primaryField: 'Nickname' }]).error.code, 'primary_field_conflict');
  // a new table: its primary field takes the type the schema gives it
  const created = run('apply', [{ name: 'Days', primaryField: 'Day', fields: [{ name: 'Day', type: 'date' }, { name: 'Notes', type: 'long_text' }] }]);
  assert.equal(created.status, 'ok', JSON.stringify(created.error));
  const days = fake.state.tables.find(t => t.name === 'Days');
  const primary = fake.state.fields[days.id].find(f => f.primary);
  assert.deepEqual([primary.name, primary.type], ['Day', 'date']);
  assert.ok(!created.warnings.some(w => w.code === 'field_type_mismatch'), JSON.stringify(created.warnings));
  // an existing table keeps the type of its primary field
  const kept = run('apply', [{ name: 'Deals', fields: [{ name: 'Label', type: 'date' }] }]);
  assert.ok(kept.warnings.some(w => w.code === 'field_type_mismatch'));
});
