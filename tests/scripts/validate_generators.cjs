const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

// In-memory checks of sql-transaction-create, facade-create and ngx-page-create
// (js/tools_generators.js, js/tools_generators_ngx.js). The Convertigo beans and the
// batch engine are faked: what is checked is the spec validation, the trees handed to
// C8O.dbo.batchApply, the generated JavaScript and the all-or-nothing rollback. A live
// run on a Studio is still the proof that the engine accepts the trees and the pages build.

const root = path.resolve(__dirname, '../..');
const sources = {
  'js/sql_dialect.js': fs.readFileSync(path.join(root, 'js/sql_dialect.js'), 'utf8'),
  'js/tools_generators.js': fs.readFileSync(path.join(root, 'js/tools_generators.js'), 'utf8'),
  'js/tools_generators_ngx_theme.js': fs.readFileSync(path.join(root, 'js/tools_generators_ngx_theme.js'), 'utf8'),
  'js/tools_generators_ngx.js': fs.readFileSync(path.join(root, 'js/tools_generators_ngx.js'), 'utf8'),
  'js/sequence_response.js': fs.readFileSync(path.join(root, 'js/sequence_response.js'), 'utf8')
};

// --- fake beans ---------------------------------------------------------------------------------

function list(items) {
  return { size: () => items.length, get: i => items[i] };
}

let priority = 1000;

function bean(name, javaClass, parent, props) {
  const node = {
    name, javaClass, parent, props: props || {}, children: [], priority: ++priority,
    getName: () => name,
    getQName: () => (parent ? parent.getQName() + '.' : '') + name,
    getClass: () => ({ getName: () => javaClass }),
    getAllChildren: () => list(node.children),
    getVariablesList: () => list(node.children.filter(c => /Variable$/.test(c.javaClass))),
    getConnectorsList: () => list(node.children.filter(c => /Connector$/.test(c.javaClass))),
    getStyleContent: () => ({ getString: () => node.props.styleContent || '' }),
    getSequencesList: () => list(node.children.filter(c => /Sequence$/.test(c.javaClass))),
    getReferenceList: () => list((node.references || []).map(n => ({ getParser: () => ({ getProjectName: () => n }) }))),
    getHttpInfo: () => node.props.httpInfo === true,
    getHttpInfoTagName: () => node.props.httpInfoTagName || 'HttpInfo',
    getSegment: () => node.props.segment || '',
    getComment: () => node.props.comment || ''
  };
  if (parent) {
    parent.children.push(node);
  }
  return node;
}

const JAVA = {
  'transactions.SqlTransaction': 'com.twinsoft.convertigo.beans.transactions.SqlTransaction',
  'variables.RequestableVariable': 'com.twinsoft.convertigo.beans.variables.RequestableVariable',
  'sequences.GenericSequence': 'com.twinsoft.convertigo.beans.sequences.GenericSequence'
};

// The output steps of a sequence's answer: a step with a key SmartType (PLAIN unless mode is given).
function outputStep(parent, name, cls, key, mode) {
  const node = bean(name, 'com.twinsoft.convertigo.beans.steps.' + cls, parent);
  node.getKey = () => ({ getMode: () => mode || 'PLAIN', getExpression: () => key });
  node.isOutput = () => true;
  node.isEnabled = () => true;
  return node;
}
// A business sequence's answer: {success, data, errors, meta} (business-sequence-create).
function envelopeSteps(seq) {
  ['success', 'data', 'errors', 'meta'].forEach(k => outputStep(seq, 'out' + k, 'JsonToXmlStep', k));
}
// An upsert-crud facade's answer: {rows}, {row} or {message} with the write check's error step.
function crudFacade(project, name, verb, vars) {
  const seq = bean(name, JAVA['sequences.GenericSequence'], project);
  (vars || []).forEach(v => bean(v, JAVA['variables.RequestableVariable'], seq));
  bean('Call' + name, 'com.twinsoft.convertigo.beans.steps.TransactionStep', seq).isOutput = () => false;
  if (verb === 'list') {
    const rows = outputStep(seq, 'Rows', 'JsonArrayStep', 'rows');
    const item = outputStep(bean('RowsIterator', 'com.twinsoft.convertigo.beans.steps.IteratorStep', rows), 'Item', 'JsonObjectStep', '');
    outputStep(item, 'Name', 'JsonFieldStep', 'name');
  } else if (verb === 'read') {
    outputStep(outputStep(seq, 'Row', 'JsonObjectStep', 'row'), 'Name', 'JsonFieldStep', 'name');
  } else {
    const check = bean('IfWriteFailed', 'com.twinsoft.convertigo.beans.steps.IfStep', seq);
    check.isOutput = () => false;
    bean('WriteError', 'com.twinsoft.convertigo.beans.steps.XMLErrorStep', check);
    outputStep(seq, 'Message', 'JsonFieldStep', 'message');
  }
  return seq;
}

function makeWorld(options) {
  const opts = options || {};
  const project = bean('App', 'com.twinsoft.convertigo.beans.core.Project');
  project.getDirPath = () => '/ws/App';
  const db = bean('db', 'com.twinsoft.convertigo.beans.connectors.SqlConnector', project);
  const tx = (name, vars) => {
    const t = bean(name, JAVA['transactions.SqlTransaction'], db);
    vars.forEach(v => bean(v, JAVA['variables.RequestableVariable'], t));
    return t;
  };
  tx('q_user_by_email', ['email']);
  tx('q_postes', ['recherche', 'rpcaId', 'actif']);
  tx('w_journal_insert', ['utilisateurId', 'resume']);
  const appComp = bean('NgxApp', 'com.twinsoft.convertigo.beans.ngx.components.ApplicationComponent', bean('Application', 'x.MobileApplication', project));
  project.getMobileApplication = () => ({ getApplicationComponent: () => appComp });
  bean('Login', 'x.PageComponent', appComp);
  if (opts.starter !== false) {
    const appEvent = bean('AppEvent', 'com.twinsoft.convertigo.beans.ngx.components.UIAppEvent', appComp);
    const getTheme = bean('GetTheme', 'com.twinsoft.convertigo.beans.ngx.components.UIDynamicAction', appEvent, { useSystem: { mode: 'PLAIN', value: 'true' } });
    getTheme.getIonBean = () => ({ getName: () => 'GetThemeAction' });
    const menu = bean('Menu', 'x.UIDynamicMenu', appComp);
    bean('Text', 'x.UIText', bean('BarTitle', 'x.UIDynamicElement', bean('ToolBar', 'x.UIDynamicElement', bean('Header', 'x.UIDynamicElement', menu))),
      { textValue: { mode: 'PLAIN', value: 'Navigation' }, i18n: true });
  }
  if (opts.theme) {
    bean('AppTheme', 'x.UIStyle', appComp, { styleContent: opts.theme });
  }
  if (opts.style) {
    bean('AppLayout', 'x.UIStyle', appComp, { styleContent: opts.style });
  }
  const seq = bean('poste_list', JAVA['sequences.GenericSequence'], project);
  ['recherche', 'statut', 'rpcaId'].forEach(v => bean(v, JAVA['variables.RequestableVariable'], seq));
  envelopeSteps(seq);
  const submit = bean('declaration_declare', JAVA['sequences.GenericSequence'], project);
  ['posteIds', 'dateEffective', 'commentaire', 'source'].forEach(v => bean(v, JAVA['variables.RequestableVariable'], submit));
  envelopeSteps(submit);
  envelopeSteps(bean('auth_logout', JAVA['sequences.GenericSequence'], project));
  const demo = bean('auth_loginDemo', JAVA['sequences.GenericSequence'], project);
  bean('profile', JAVA['variables.RequestableVariable'], demo);
  // Other sources: an HTTP connector, a local sequence, a referenced library and a loaded but unreferenced one.
  const api = bean('api', 'com.twinsoft.convertigo.beans.connectors.HttpConnector', project);
  const http = (name, vars, props) => {
    const t = bean(name, 'com.twinsoft.convertigo.beans.transactions.JsonHttpTransaction', api, props);
    vars.forEach(v => bean(v, 'com.twinsoft.convertigo.beans.variables.RequestableHttpVariable', t));
    return t;
  };
  http('getTodos', ['userId'], { httpInfo: true });
  http('postTodo', ['title', 'ownerId'], { httpInfo: true });
  http('getRaw', ['id'], {});
  http('q_postes', [], { httpInfo: true });
  const boom = bean('boom', JAVA['sequences.GenericSequence'], project);
  bean('fail', JAVA['variables.RequestableVariable'], boom);
  project.references = ['lib_csv'];
  const libs = {};
  ['lib_csv', 'lib_other'].forEach(n => {
    libs[n] = bean(n, 'com.twinsoft.convertigo.beans.core.Project');
    const lseq = bean('api_data_pure', JAVA['sequences.GenericSequence'], libs[n]);
    bean('nb_lines', JAVA['variables.RequestableVariable'], lseq);
  });
  const files = Object.assign({ '/ws/App/js/app.js': 'var App = { posteList: function (ctx) {}, declare: function (ctx) {} };' }, opts.files || {});
  return { project, db, appComp, files, libs, ops: [], deleted: [], failOn: opts.failOn || null };
}

function find(rootBean, qname) {
  if (rootBean.getQName() === qname) {
    return rootBean;
  }
  for (const child of rootBean.children) {
    const hit = find(child, qname);
    if (hit) {
      return hit;
    }
  }
  return null;
}

function buildTree(parent, node) {
  const created = bean(node.name, JAVA[node.className] || node.className, parent, Object.assign({}, node.properties));
  // The engine gives an action's properties as beanData: {"ionBean":"CallSequenceAction","requestable":"plain:App.x"}.
  const action = /UIDynamicAction#(\w+)$/.exec(String(node.className));
  if (action) {
    created.getBeanData = () => JSON.stringify(Object.keys(node.properties || {}).reduce((data, k) => {
      const v = node.properties[k];
      data[k] = v && typeof v === 'object' ? String(v.mode).toLowerCase() + ':' + v.value : v;
      return data;
    }, { ionBean: action[1] }));
  }
  if (/SqlTransaction/.test(created.javaClass)) {
    const sql = String((node.properties || {}).sqlQuery || '');
    const names = [];
    sql.replace(/\{\{?([A-Za-z_]\w*)\}?\}/g, (_m, n) => { if (!names.includes(n)) names.push(n); });
    names.forEach(n => bean(n, JAVA['variables.RequestableVariable'], created));
  }
  (node.children || []).forEach(child => {
    if (!created.children.some(c => c.name === child.name)) {
      buildTree(created, child);
    }
  });
  return created;
}

function load(world) {
  const sandbox = {
    Packages: { com: { twinsoft: { convertigo: { engine: { Engine: { theApp: { databaseObjectsManager: {
      getOriginalProjectByName: name => (name === 'App' ? world.project : world.libs[name] || null)
    } } } } } } } },
    java: {
      io: { File: function (dir, p) { const full = dir + '/' + p; this.isFile = () => full in world.files; this.toPath = () => full; } },
      nio: { file: { Files: { readAllBytes: full => world.files[full] } } },
      lang: { String: function (content) { return new String(content); } }
    },
    C8O: {
      dbo: {
        resolve: (qname, o) => {
          const hit = find(world.project, String(qname));
          if (!hit && !(o && o.optional)) {
            throw new Error('not found ' + qname);
          }
          return hit;
        },
        batchApply: args => {
          for (const op of args.operations) {
            world.ops.push(JSON.parse(JSON.stringify(op)));
            if (op.type === 'delete') {
              const hit = find(world.project, op.qname);
              if (hit) {
                hit.parent.children.splice(hit.parent.children.indexOf(hit), 1);
                world.deleted.push(op.qname);
              }
              continue;
            }
            if (op.type === 'create') {
              if (world.failOn === op.name) {
                return { status: 'failed', summary: { failedOps: 1 }, errors: [], operations: [{ errors: [{ message: 'boom on ' + op.name }] }], warnings: [] };
              }
              if (op.mode === 'before') {
                const sibling = find(world.project, op.related);
                const made = buildTree(sibling.parent, op);
                sibling.parent.children.splice(sibling.parent.children.indexOf(made), 1);
                sibling.parent.children.splice(sibling.parent.children.indexOf(sibling), 0, made);
              } else {
                buildTree(find(world.project, op.related), op);
              }
            }
            if (op.type === 'setProperties') {
              Object.assign(find(world.project, op.qname).props, op.properties);
            }
            if (op.type === 'move') {
              const moved = find(world.project, op.qname);
              const siblings = moved.parent.children;
              siblings.splice(siblings.indexOf(moved), 1);
              siblings.splice(siblings.indexOf(find(world.project, op.target)) + (op.position === 'after' ? 1 : 0), 0, moved);
            }
          }
          return { status: 'ok', summary: {}, errors: [], operations: [], warnings: world.applyWarnings ? world.applyWarnings(args.operations) : [] };
        },
        saveProject: () => ({ saved: true }),
        reloadForLibraryComponents: (projectName, payload) => {
          world.reloads = (world.reloads || []).concat([projectName + ' ' + JSON.stringify(payload)]);
          return world.reloadAnswer || '';
        },
        refreshStudioTreeByQName: () => ({}),
        triggerMobileBuilderRefresh: () => ({ triggered: true })
      }
    }
  };
  sandbox.include = file => {
    if (sources[file]) {
      vm.runInContext(sources[file], sandbox);
    }
  };
  if (world.marketplace) {
    sandbox.C8O.marketplace = world.marketplace;
  }
  vm.createContext(sandbox);
  sandbox.include('js/tools_generators_ngx.js');
  return sandbox.C8O.generators;
}

function walk(node, visit, parents) {
  visit(node, parents || []);
  (node.children || []).forEach(c => walk(c, visit, (parents || []).concat([node])));
}

// Values built in the vm context have other prototypes: compare their JSON.
const plain = value => JSON.parse(JSON.stringify(value));

function creates(world, className) {
  return world.ops.filter(op => op.type === 'create' && (!className || op.className === className));
}

// --- SQL ---------------------------------------------------------------------------------------

test('lintSql refuses the SQL guide mistakes and explains the fix', () => {
  const G = load(makeWorld());
  const bad = G.lintSql("SELECT id, numero_poste AS num, x AS \"Bad_Alias\" FROM t WHERE ({a} IS NULL OR id IN ({ids})) AND d > CURRENT_DATE - 30 AND l LIKE '{q}%'");
  const text = bad.errors.join('\n');
  assert.match(text, /'\{q\}%' puts a \{variable\} inside a string literal/);
  assert.match(text, /CURRENT_DATE - 30 DAY/);
  assert.match(text, /\{a\} IS NULL is never true/);
  assert.match(text, /IN \(\{ids\}\) binds one value.*POSITION/);
  assert.match(text, /id -> id AS "id"/);
  assert.match(text, /numero_poste AS num -> numero_poste AS "numeroPoste"/);
  assert.match(text, /"Bad_Alias" is not camelCase/);
  assert.equal(G.lintSql('SELECT * FROM t').errors.length, 1);
  const good = G.lintSql("SELECT p.id AS \"id\", COUNT(*) AS \"total\", COALESCE(p.l, '') AS \"libelle\" FROM poste p WHERE ({x} = '' OR p.id = {x}) AND p.d > CURRENT_DATE - 2 MONTH GROUP BY p.id");
  assert.deepEqual(plain(good.errors), []);
  assert.equal(G.lintSql('UPDATE t SET a = {a} WHERE id = {id}; INSERT INTO j (r) VALUES ({r})').statements, 2);
  assert.match(G.lintSql('SELECT a AS "a" FROM {{table}}').warnings[0], /raw text substitution/);
});

test('the SQL rules and the written SQL follow the database of the connector', () => {
  const G = load(makeWorld());
  const date = "SELECT p.id AS \"id\" FROM p WHERE p.d > CURRENT_DATE - 30";
  assert.match(G.lintSql(date, 'mysql').errors.join('\n'), /silently wrong.*CURRENT_DATE - INTERVAL 30 DAY/);
  assert.deepEqual(plain(G.lintSql(date, 'postgresql').errors), [], 'a PostgreSQL date minus a number is days');
  assert.match(G.lintSql("SELECT a AS \"a\" FROM t WHERE l LIKE '{q}%'", 'mysql').errors[0], /CONCAT\(\{x\}, '%'\)/);
  const errors = [];
  const sql = G.buildSql({ select: { from: 'orders o', columns: ['o.id'], where: [{ variable: 'q', column: 'o.label', op: 'contains' },
    { variable: 'ids', column: 'o.id', op: 'in' }], limit: 5 } }, errors, 't', 'mysql');
  assert.deepEqual(plain(errors), []);
  assert.match(sql, /LOWER\(COALESCE\(CAST\(o\.label AS CHAR\), ''\)\) LIKE CONCAT\('%', LOWER\(\{q\}\), '%'\)/);
  assert.match(sql, /FIND_IN_SET\(CAST\(o\.id AS CHAR\), \{ids\}\) > 0/);
  assert.doesNotMatch(sql, /\|\|/, 'no || on MariaDB, where it is OR');
  assert.deepEqual(plain(G.lintSql(sql, 'mysql').errors), []);
  G.buildSql({ select: { from: 'orders o', columns: ['o.id'], limit: 5 } }, errors, 't', 'sqlserver');
  assert.match(errors[0], /limit needs orderBy on SQL Server/);
});

test('the starter void SqlConnector does not make the connector argument required', () => {
  const world = makeWorld();
  bean('void', 'com.twinsoft.convertigo.beans.connectors.SqlConnector', world.project);
  const G = load(world);
  const out = G.sqlTransactionCreate({ project: 'App', name: 'q_probe', sql: 'SELECT a AS "a" FROM t' });
  assert.equal(out.transactions[0].qname, 'App.db.q_probe');
});

test('a structured select writes aliases and the optional, contains, list and boolean filters', () => {
  const G = load(makeWorld());
  const errors = [];
  const sql = G.buildSql({ select: { from: 'poste_pca p', columns: ['p.id', 'p.numero_poste'],
    where: [{ variable: 'rpcaId', column: 'p.rpca_id' }, { variable: 'q', columns: ['p.numero_poste', 'p.libelle'], op: 'contains' },
      { variable: 'ids', column: 'p.id', op: 'in' }, { variable: 'actif', column: 'p.actif', op: 'bool' },
      { variable: 'id', column: 'p.id', required: true }, { sql: 'p.x = 1' }], orderBy: 'p.id', limit: 10 } }, errors, 't');
  assert.deepEqual(plain(errors), []);
  assert.match(sql, /^SELECT p\.id AS "id", p\.numero_poste AS "numeroPoste"\nFROM poste_pca p\nWHERE/);
  // HSQLDB refuses the empty text of an absent variable typed as the column: the value is text emptied to NULL.
  assert.match(sql, /\(\{rpcaId\} = '' OR p\.rpca_id = NULLIF\(CAST\(\{rpcaId\} AS VARCHAR\(4000\)\), ''\)\)/);
  assert.match(sql, /\(\{q\} = '' OR \(LOWER\(COALESCE\(CAST\(p\.numero_poste AS VARCHAR\(4000\)\), ''\)\) LIKE '%' \|\| LOWER\(\{q\}\) \|\| '%' OR /);
  assert.match(sql, /\(\{ids\} = '' OR POSITION\(',' \|\| CAST\(p\.id AS VARCHAR\(40\)\) \|\| ',' IN ',' \|\| \{ids\} \|\| ','\) > 0\)/);
  assert.match(sql, /\(\{actif\} = '' OR p\.actif = \(\{actif\} = 'true'\)\)/);
  assert.match(sql, /\n  AND \(p\.id = \{id\}\)\n/);
  assert.match(sql, /ORDER BY p\.id\nLIMIT 10$/);
  assert.deepEqual(plain(G.lintSql(sql).errors), []);
  assert.equal(G.buildSql({ insert: { table: 'j', values: { a: 'a', d: { sql: 'CURRENT_TIMESTAMP' } } } }, errors, 't'), 'INSERT INTO j (a, d)\nVALUES ({a}, CURRENT_TIMESTAMP)');
  assert.equal(G.buildSql({ update: { table: 'p', set: { v: 'v' }, where: { id: 'id' } } }, errors, 't'), 'UPDATE p SET v = {v}\nWHERE id = {id}');
  assert.equal(G.buildSql({ delete: { table: 'p', where: { id: 'id' } } }, errors, 't'), 'DELETE FROM p\nWHERE id = {id}');
  const bad = [];
  G.buildSql({ select: { from: 't', columns: { Bad: 'x' } } }, bad, 't');
  assert.match(bad[0], /must be camelCase/);
});

test('an optional comparison gives HSQLDB a text value emptied to NULL, a required one and other databases the bare variable', () => {
  const G = load(makeWorld());
  const select = (where, dialect) => {
    const errors = [];
    const sql = G.buildSql({ select: { from: 'orders o', columns: ['o.id'], where } }, errors, 't', dialect);
    assert.deepEqual(plain(errors), []);
    return sql;
  };
  const range = select([{ variable: 'from', column: 'o.created', op: '>=' }, { variable: 'id', column: 'o.id', required: true }]);
  assert.match(range, /\(\{from\} = '' OR o\.created >= NULLIF\(CAST\(\{from\} AS VARCHAR\(4000\)\), ''\)\)/);
  assert.match(range, /AND \(o\.id = \{id\}\)/, 'a required filter has a value: it stays bare');
  assert.deepEqual(plain(G.lintSql(range, 'hsqldb').errors), []);
  assert.deepEqual(plain(G.lintSql(range, 'hsqldb').warnings), []);
  assert.match(select([{ variable: 'ownerId', column: 'o.owner_id' }], 'hsqldb'), /o\.owner_id = NULLIF\(CAST\(\{ownerId\} AS VARCHAR\(4000\)\), ''\)/);
  ['postgresql', 'mysql', 'oracle', 'sqlserver'].forEach(d =>
    assert.match(select([{ variable: 'ownerId', column: 'o.owner_id' }], d), /\(\{ownerId\} = '' OR o\.owner_id = \{ownerId\}\)/, d));
  assert.match(G.lintSql('SELECT o.id AS "id" FROM orders o WHERE {ownerId} IS NULL OR o.owner_id = {ownerId}').errors.join('\n'),
    /\(\{ownerId\} = '' OR col = NULLIF\(CAST\(\{ownerId\} AS VARCHAR\(4000\)\), ''\)\)/);
  assert.match(G.lintSql('SELECT o.id AS "id" FROM orders o WHERE {ownerId} IS NULL', 'postgresql').errors.join('\n'), /\(\{ownerId\} = '' OR col = \{ownerId\}\)/);
});

test('sql-transaction-create validates everything first, then creates the transactions with their variables', () => {
  const world = makeWorld();
  const G = load(world);
  assert.throws(() => G.sqlTransactionCreate({ project: 'App', transactions: JSON.stringify([
    { name: 'q_ok', sql: 'SELECT a AS "a" FROM t' }, { name: 'q_postes', sql: 'SELECT b FROM t' }, { name: 'w_x', sql: 'UPDATE t SET a = {a}', variables: { zz: 1 } }]) }),
    err => /nothing was created/.test(err.message) && /q_postes already exists/.test(err.message) && /b -> b AS "b"/.test(err.message) && /variables\.zz is not used/.test(err.message));
  assert.equal(creates(world).length, 0);
  const out = G.sqlTransactionCreate({ project: 'App', transactions: [
    { name: 'q_last', select: { from: 'd', columns: { id: 'd.id' }, orderBy: 'd.id DESC', limit: 5 } },
    { name: 'w_two', sql: 'UPDATE t SET a = {a} WHERE id = {id}; INSERT INTO j (a) VALUES ({a})', variables: { id: { value: 0, description: 'Id' } } }] });
  assert.equal(out.status, 'ok');
  assert.deepEqual(plain(out.created), ['App.db.q_last', 'App.db.w_two']);
  assert.deepEqual(plain(out.transactions[1].variables), ['a', 'id']);
  const two = creates(world).find(op => op.name === 'w_two');
  assert.equal(two.properties.autoCommit, '2');
  assert.deepEqual(plain(two.children), [{ className: 'variables.RequestableVariable', name: 'id', properties: { description: 'Id', value: '0' } }]);
  const replaced = G.sqlTransactionCreate({ project: 'App', name: 'q_postes', sql: 'SELECT p.id AS "id" FROM p WHERE ({recherche} = \'\' OR p.n = {recherche})', ifExists: 'replace' });
  assert.equal(replaced.transactions[0].status, 'replaced');
  const lastOps = world.ops.slice(-3);
  assert.equal(lastOps[0].type, 'upsertTree');
  // The variables the new SQL no longer uses are removed: a stale one still filtered the callers silently (run 8b F-01).
  assert.deepEqual(plain(lastOps.slice(1).map(op => [op.type, op.qname])), [['delete', 'App.db.q_postes.rpcaId'], ['delete', 'App.db.q_postes.actif']]);
  assert.ok(replaced.warnings.some(w => /no longer uses \(rpcaId, actif\)/.test(w)), JSON.stringify(replaced.warnings));
  assert.equal(replaced.transactions[0].requestable, 'App.db.q_postes', 'requestable is the path requestable-execute takes');
});

test('lintSql warns on a {variable} in a DDL statement, not on {{variable}} (run 10 F-02)', () => {
  const G = load(makeWorld());
  assert.ok(G.lintSql('ALTER TABLE t ALTER COLUMN id RESTART WITH {nextId}', 'hsqldb').warnings.some(w => /takes no bound parameter/.test(w)));
  assert.ok(!G.lintSql('ALTER TABLE t ALTER COLUMN id RESTART WITH {{nextId}}', 'hsqldb').warnings.some(w => /takes no bound parameter/.test(w)));
  assert.ok(!G.lintSql('UPDATE t SET a = {a} WHERE id = {id}', 'hsqldb').warnings.some(w => /takes no bound parameter/.test(w)));
});

test('lintSql warns that an HSQLDB identity without START WITH starts at 0 (preflight checks)', () => {
  const G = load(makeWorld());
  const ddl = 'CREATE TABLE IF NOT EXISTS p (id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, n VARCHAR(20))';
  assert.ok(G.lintSql(ddl, 'hsqldb').warnings.some(w => /starts at 0 on HSQLDB/.test(w)));
  assert.ok(!G.lintSql(ddl.replace('IDENTITY', 'IDENTITY (START WITH 1)'), 'hsqldb').warnings.some(w => /starts at 0/.test(w)));
  assert.ok(!G.lintSql(ddl, 'postgresql').warnings.some(w => /starts at 0/.test(w)));
});

test('sql-transaction-create warns on SQL of another database with the form of the connector database (feedback 28/10)', () => {
  const world = makeWorld();
  const db = world.project.children.find(c => c.name === 'db');
  db.getJdbcDriverClassName = () => 'org.hsqldb.jdbc.JDBCDriver';
  db.getJdbcURL = () => 'jdbc:hsqldb:file:./database/app';
  // tree-apply warns on the same SQL (databaseobject_batch.js), as it does on a Studio.
  const D = (() => { const c = { C8O: {} }; vm.createContext(c); vm.runInContext(sources['js/sql_dialect.js'], c); return c.C8O.sqlDialect; })();
  world.applyWarnings = ops => ops.filter(op => op.properties && op.properties.sqlQuery).flatMap(op => D.foreignSyntax('hsqldb', op.properties.sqlQuery)
    .map(f => 'gen_1: App.cn:db.tr:' + op.name + ': sqlQuery has ' + D.foreignSyntaxText(f)));
  const G = load(world);
  const out = G.sqlTransactionCreate({ project: 'App', transactions: [
    { name: 'q_rencontres', sql: "SELECT FORMATDATETIME(r.date_rencontre, 'dd/MM/yyyy') AS \"date\" FROM rencontre r WHERE r.debut > CURRENT_TIMESTAMP - INTERVAL '30 minutes'" },
    { name: 'w_rencontre', sql: 'INSERT INTO rencontre (debut) VALUES ({debut}) RETURNING id', variables: { debut: '2026-10-28T20:30' } },
    { name: 'w_rencontre_ok', sql: "INSERT INTO rencontre (debut) VALUES (TO_TIMESTAMP({debut}, 'YYYY-MM-DD\"T\"HH24:MI'))", variables: { debut: '2026-10-28T20:30' } }] });
  assert.equal(out.status, 'ok', 'warnings never block the creation');
  const text = out.warnings.join('\n');
  assert.match(text, /transactions\[0\]: FORMATDATETIME\(r\.date_rencontre, 'dd\/MM\/yyyy'\): HSQLDB has no FORMATDATETIME\(\).*Write TO_CHAR\(r\.date_rencontre, 'DD\/MM\/YYYY'\)\./);
  assert.match(text, /transactions\[0\]: INTERVAL '30 minutes': .*Write INTERVAL '30' MINUTE/);
  assert.match(text, /transactions\[1\]: RETURNING id: .*SELECT IDENTITY\(\)/);
  assert.match(text, /transactions\[1\]\.variables\.debut is '2026-10-28T20:30', with a T .*binds NULL instead, without error.*TO_TIMESTAMP\(\{debut\}, 'YYYY-MM-DD"T"HH24:MI'\)/);
  assert.doesNotMatch(text, /transactions\[2\]/, 'a value the SQL converts is fine');
  assert.equal(out.warnings.filter(w => /FORMATDATETIME/.test(w)).length, 1, 'tree-apply does not repeat the warning of the lint');
  // The same SQL on PostgreSQL: RETURNING and the interval are PostgreSQL's own.
  db.getJdbcDriverClassName = () => 'org.postgresql.Driver';
  db.getJdbcURL = () => 'jdbc:postgresql://localhost/app';
  world.applyWarnings = null;
  const pg = G.sqlTransactionCreate({ project: 'App', name: 'w_pg', sql: 'INSERT INTO rencontre (debut) VALUES ({debut}) RETURNING id', variables: { debut: '2026-10-28T20:30' } });
  assert.deepEqual(plain(pg.warnings.filter(w => /RETURNING|debut/.test(w))), []);
});

test('sql-transaction-create reads ifExists on an element of transactions too (run 9a)', () => {
  const world = makeWorld();
  const G = load(world);
  assert.throws(() => G.sqlTransactionCreate({ project: 'App', transactions: [{ name: 'q_postes', sql: 'SELECT b AS "b" FROM t' }] }),
    err => /at the top level for every transaction, or on this element of transactions/.test(err.message));
  assert.throws(() => G.sqlTransactionCreate({ project: 'App', transactions: [{ name: 'q_x', sql: 'SELECT b AS "b" FROM t', ifExists: 'maybe' }] }),
    err => /transaction\.ifExists must be fail, replace or keep/.test(err.message));
  const out = G.sqlTransactionCreate({ project: 'App', transactions: [
    { name: 'q_postes', sql: 'SELECT b AS "b" FROM t', ifExists: 'replace' }, { name: 'q_new', sql: 'SELECT c AS "c" FROM t' }] });
  assert.deepEqual(plain(out.transactions.map(t => t.status)), ['replaced', 'created']);
});

// --- facade ------------------------------------------------------------------------------------

function sequenceSpec(extra) {
  return Object.assign({ project: 'App', name: 'poste_get', logic: 'App.posteList', inputs: ['id', { name: 'statut', value: 'A' }], roles: ['ADMIN', 'RPCA'],
    reads: [{ name: 'postes', transaction: 'q_postes', vars: { rpcaId: "me.role === 'ADMIN' ? '' : me.id" }, perimeter: { field: 'rpcaId', bypassRoles: ['ADMIN'], mode: 'deny' }, required: true },
      { name: 'last', select: { from: 'd', columns: { id: 'd.id' } } }],
    writes: [{ name: 'journal', transaction: 'w_journal_insert' }, { name: 'stamp', update: { table: 'p', set: { v: 'v' }, where: { id: 'id' } } }] }, extra || {});
}

test('ngx-page-create does not prefix a field path that already names the item', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Plist', title: 'P', kind: 'list', sequence: 'poste_list',
    list: { item: 'p', title: 'p.numeroPoste', subtitle: 'libelle', empty: 'Aucun' } });
  const texts = JSON.stringify(world.ops.filter(op => op.type === 'create'));
  assert.match(texts, /p\?\.numeroPoste/);
  assert.doesNotMatch(texts, /p\?\.p\?\./);
  assert.match(texts, /p\?\.libelle/);
});

test('business-sequence-create checks the active column the spec names', () => {
  const world = makeWorld();
  const G = load(world);
  G.businessSequenceCreate(sequenceSpec({ auth: { activeField: 'enabled' } }));
  const seq = creates(world, 'sequences.GenericSequence')[0];
  const auth = seq.children.find(c => c.name === 'auth');
  assert.match(auth.properties.expression, /me\.enabled === true \|\| String\(me\.enabled\) === "true"/);
});

test('business-sequence-create warns about a read variable that nothing sets, and suggests the input', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.businessSequenceCreate(sequenceSpec({ inputs: ['texteRecherche'] }));
  assert.ok(out.warnings.some(w => /variable recherche of App\.db\.q_postes gets an empty string/.test(w) && /vars:\{recherche: "texteRecherche"\}/.test(w)),
    JSON.stringify(out.warnings));
  const mapped = load(makeWorld()).businessSequenceCreate(sequenceSpec({ inputs: ['recherche'] }));
  assert.ok(!mapped.warnings.some(w => /variable recherche of .* gets an empty string/.test(w)), 'an input of the same name sets it');
});

test('business-sequence-create gives an input named like the session email variable its value back', () => {
  const world = makeWorld();
  const G = load(world);
  G.businessSequenceCreate(sequenceSpec({ name: 'rpca_list', inputs: ['email'] }));
  const seq = creates(world, 'sequences.GenericSequence')[0];
  const byName = {};
  walk({ children: seq.children }, n => { if (n.name) byName[n.name] = n; });
  assert.match(byName.init.properties.expression, /var email = sessionEmail;/);
  assert.match(byName.auth.properties.expression, /email = facadeInput\.email;/);
  const scope = { context: { getAuthenticatedUser: () => 'admin@x.test' }, include: () => {}, email: 'alice' };
  vm.createContext(scope);
  vm.runInContext(byName.init.properties.expression, scope);
  assert.equal(scope.email, 'admin@x.test', 'the user reload reads the session email');
  scope.meRows = [{ id: 1, role: 'ADMIN' }];
  vm.runInContext(byName.auth.properties.expression, scope);
  assert.equal(scope.email, 'alice', 'later reads get the input');
});

test('business-sequence-create empties the session email variable after the reload when no input has its name (run 9b)', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.businessSequenceCreate(sequenceSpec({ name: 'rpca_search', reads: [{ name: 'rpca', transaction: 'q_user_by_email' }] }));
  const seq = creates(world, 'sequences.GenericSequence')[0];
  const byName = {};
  walk({ children: seq.children }, n => { if (n.name) byName[n.name] = n; });
  const scope = { context: { getAuthenticatedUser: () => 'admin@x.test' }, include: () => {} };
  vm.createContext(scope);
  vm.runInContext(byName.init.properties.expression, scope);
  scope.meRows = [{ id: 1, role: 'ADMIN' }];
  vm.runInContext(byName.auth.properties.expression, scope);
  assert.equal(scope.email, '', 'a later read with an email variable no longer filters on the session email');
  assert.ok(out.warnings.some(w => /variable email of App\.db\.q_user_by_email gets an empty string/.test(w) && /vars:\{email: "sessionEmail"\}/.test(w)),
    JSON.stringify(out.warnings));
});

test('business-sequence-create does not warn about an optional filter of the SQL (run 9b)', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.businessSequenceCreate(sequenceSpec({ name: 'search', reads: [{ name: 'found',
    sql: 'SELECT p.id AS "id" FROM p WHERE ({texte} = \'\' OR p.n = {texte}) AND p.k = {cle}' }] }));
  assert.ok(!out.warnings.some(w => /variable texte of .* gets an empty string/.test(w)), JSON.stringify(out.warnings));
  assert.ok(out.warnings.some(w => /variable cle of .* gets an empty string/.test(w)), 'a required filter still warns');
});

test('business-sequence-create builds the recipe shape and valid JavaScript', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.businessSequenceCreate(sequenceSpec());
  assert.equal(out.sequence, 'App.poste_get');
  assert.deepEqual(plain(out.created), ['App.db.q_last', 'App.db.w_stamp', 'App.poste_get']);
  const seq = creates(world, 'sequences.GenericSequence')[0];
  assert.equal(seq.properties.accessibility, 'Hidden');
  assert.equal(seq.properties.authenticatedContextRequired, true);
  assert.equal(seq.properties.comment, 'Business sequence poste_get: roles ADMIN, RPCA; reads postes, last; writes journal, stamp; logic App.posteList. Generated by business-sequence-create.');
  const lastTx = creates(world, 'transactions.SqlTransaction').find(op => op.name === 'q_last');
  assert.equal(lastTx.properties.comment, 'Reads d. Generated by sql-transaction-create.');
  assert.deepEqual(plain(seq.children.map(c => c.name)), ['init', 'callMe', 'srcMe', 'auth', 'ifAllowed', 'guard', 'logic', 'ifWrite_journal', 'ifWrite_stamp',
    'outSuccess', 'outData', 'outErrors', 'outMeta', 'id', 'statut']);
  const byName = {};
  walk({ children: seq.children }, n => { if (n.name) byName[n.name] = n; });
  assert.equal(byName.callMe.properties.sourceTransaction, 'App.db.q_user_by_email');
  assert.equal(byName.callMe.importVariables, true);
  assert.deepEqual(plain(byName.srcMe.properties.sourceDefinition), { step: 'callMe', xpath: './document/sql_output' });
  assert.deepEqual(plain(byName.src_postes.properties.sourceDefinition), { step: 'call_postes', xpath: './document' });
  assert.equal(byName.call_last.properties.sourceTransaction, 'App.db.q_last');
  assert.equal(byName.ifAllowed.properties.condition, 'resp === null');
  assert.match(byName.auth.properties.expression, /\["ADMIN","RPCA"\]\.indexOf\(String\(me\.role\)\) < 0\) \{ resp = \{ success: false, data: null, errors: \[\{ code: 'FORBIDDEN'/);
  assert.doesNotMatch(byName.auth.properties.expression, /actif/, 'no active column unless the spec names one');
  assert.match(byName.prep_postes.properties.expression, /rpcaId = String\(me\.role === 'ADMIN' \? '' : me\.id\);/);
  assert.match(byName.guard.properties.expression, /\["ADMIN"\]\.indexOf\(String\(me\.role\)\) < 0/);
  assert.match(byName.guard.properties.expression, /'NOT_FOUND'/);
  assert.match(byName.guard.properties.expression, /'READ_FAILED'/);
  assert.match(byName.logic.properties.expression, /resp = App\.posteList\(\{ me: me, input: facadeInput, reads: reads, today: new Date\(\) \}\);/);
  assert.equal(byName.ifWrite_journal.properties.condition, 'resp && resp.success === true && rows_journal.length > 0');
  assert.equal(byName.set_journal.properties.expression.split('\n').length, 2);
  assert.match(byName.set_stamp.properties.expression, /^v = .*\nid = /);
  assert.equal(byName.ifOk_journal.properties.condition, 'resp.success === true');
  assert.match(byName.check_journal.properties.expression, /d_w\.error\) \{ resp = .*'WRITE_FAILED'/);
  assert.deepEqual(plain(byName.outData.properties.key), { mode: 'PLAIN', expression: 'data' });
  assert.deepEqual(plain(byName.statut.properties), { description: 'statut', value: 'A' });
  for (const name of ['init', 'auth', 'prep_postes', 'guard', 'logic', 'set_journal', 'check_journal']) {
    assert.doesNotThrow(() => new Function(byName[name].properties.expression), name + ' must be valid JavaScript');
  }
  for (const name of ['outSuccess', 'outData', 'outErrors', 'outMeta']) {
    assert.doesNotThrow(() => new Function('return ' + byName[name].properties.jsonObject.expression), name);
  }
});

test('the generated facade runs: role, perimeter, logic and writes', () => {
  const world = makeWorld();
  const G = load(world);
  G.businessSequenceCreate(sequenceSpec());
  const seq = creates(world, 'sequences.GenericSequence')[0];
  const byName = {};
  walk({ children: seq.children }, n => { if (n.name) byName[n.name] = n; });
  // Run the step code in order with the transaction results faked, as Rhino would share one scope.
  function run(me, rows, logic) {
    const scope = { context: { getAuthenticatedUser: () => 'a@b' }, include: () => {}, App: { posteList: logic }, id: '7', statut: 'A', calls: [] };
    vm.createContext(scope);
    const exec = name => vm.runInContext(byName[name].properties.expression, scope);
    exec('init');
    scope.meRows = me ? [me] : [];
    exec('auth');
    if (scope.resp === null) {
      exec('prep_postes');
      scope.doc_postes = { document: { sql_output: rows } };
      scope.doc_last = { document: { sql_output: [] } };
    }
    exec('guard');
    exec('logic');
    if (scope.resp && scope.resp.success === true) {
      for (const item of scope.rows_journal) {
        scope.item = item;
        exec('set_journal');
        scope.calls.push({ utilisateurId: scope.utilisateurId, resume: scope.resume });
        scope.docW_journal = { document: item.fail ? { error: { details: 'no table' } } : { sql_output: '1 row(s) updated' } };
        exec('check_journal');
        if (scope.resp.success !== true) break;
      }
    }
    return scope;
  }
  const ok = (data, writes) => ctx => ({ success: true, data: data(ctx), errors: [], meta: {}, writes });
  let s = run(null, [], ok(() => 1));
  assert.equal(s.resp.errors[0].code, 'UNAUTHENTICATED');
  s = run({ id: 2, role: 'GUEST', actif: true }, [], ok(() => 1));
  assert.equal(s.resp.errors[0].code, 'FORBIDDEN');
  s = run({ id: 2, role: 'RPCA', actif: 'true' }, [{ id: 7, rpcaId: 3 }], ok(() => 1));
  assert.equal(s.resp.errors[0].code, 'FORBIDDEN', 'deny perimeter');
  assert.deepEqual(plain(s.reads.postes), [], 'no out-of-perimeter row kept');
  s = run({ id: 2, role: 'RPCA', actif: true }, [], ok(() => 1));
  assert.equal(s.resp.errors[0].code, 'NOT_FOUND');
  assert.equal(s.rpcaId, '2', 'read variable from vars');
  s = run({ id: 1, role: 'ADMIN', actif: true }, [{ id: 7, rpcaId: 3 }], ok(ctx => ctx.reads.postes.length + ':' + ctx.input.statut,
    { journal: [{ utilisateurId: 1, resume: 'r1' }, { utilisateurId: 1, resume: null }] }));
  assert.equal(s.resp.data, '1:A');
  assert.equal(s.resp.writes, undefined, 'writes never reach the response');
  assert.deepEqual(plain(s.calls), [{ utilisateurId: '1', resume: 'r1' }, { utilisateurId: '1', resume: '' }]);
  assert.equal(s.written.journal, 2);
  s = run({ id: 1, role: 'ADMIN', actif: true }, [{ id: 7 }], ok(() => 1, { journal: [{ fail: true }, { resume: 'never' }] }));
  assert.equal(s.resp.errors[0].code, 'WRITE_FAILED');
  assert.match(s.resp.errors[0].message, /journal: no table/);
  assert.equal(s.calls.length, 1, 'later rows skipped after a failed write');
  s = run({ id: 1, role: 'ADMIN', actif: true }, [{ id: 7 }], () => null);
  assert.equal(s.resp.errors[0].code, 'LOGIC_FAILED');
});

test('business-sequence-create refuses a bad spec and removes what it created when a step fails', () => {
  const world = makeWorld();
  const G = load(world);
  assert.throws(() => G.businessSequenceCreate({ project: 'App', name: 'poste_list', logic: 'App.missing', reads: [{ name: 'x', transaction: 'q_nope' }, { name: 'x', transaction: 'q_postes', vars: { nope: '1' } }] }),
    err => ['poste_list already exists', 'App.missing is not found in js/app.js', 'no transaction q_nope', 'name x is used twice', 'vars.nope is not a variable of q_postes']
      .every(text => err.message.includes(text)));
  assert.throws(() => G.businessSequenceCreate({ project: 'App', name: 'f', logic: 'App.posteList', script: 'js/none.js' }), /js\/none\.js does not exist/);
  assert.equal(creates(world).length, 0);
  world.failOn = 'poste_get';
  assert.throws(() => G.businessSequenceCreate(sequenceSpec()), /Nothing was kept/);
  assert.deepEqual(plain(world.deleted), ['App.db.w_stamp', 'App.db.q_last']);
  assert.equal(find(world.project, 'App.db.q_last'), null);
  const anonymous = makeWorld();
  const G2 = load(anonymous);
  G2.businessSequenceCreate({ project: 'App', name: 'pub', logic: 'App.posteList', auth: false });
  const seq = creates(anonymous, 'sequences.GenericSequence')[0];
  assert.equal(seq.properties.authenticatedContextRequired, false);
  assert.deepEqual(plain(seq.children.map(c => c.name)), ['init', 'logic', 'outSuccess', 'outData', 'outErrors', 'outMeta']);
});

// --- facade over other sources -------------------------------------------------------------------

function anySourceSpec(extra) {
  return Object.assign({ project: 'App', name: 'todo_board', logic: 'App.posteList', inputs: ['userId', 'nb'], roles: ['USER', 'ADMIN'],
    auth: { userSequence: 'boom', roles: ['USER', 'ADMIN'] },
    reads: [{ name: 'todos', transaction: 'api.getTodos', perimeter: { field: 'userId', bypassRoles: ['ADMIN'] } },
      { name: 'people', sequence: 'lib_csv.api_data_pure', vars: { nb_lines: 'nb' }, path: 'people', required: true }],
    writes: [{ name: 'post', transaction: 'postTodo' }, { name: 'boom', sequence: 'boom' }] }, extra || {});
}

function stepsByName(seq) {
  const byName = {};
  walk({ children: seq.children }, n => { if (n.name) byName[n.name] = n; });
  return byName;
}

test('business-sequence-create calls transactions of any connector and library sequences', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.businessSequenceCreate(anySourceSpec());
  assert.deepEqual(plain(out.created), ['App.todo_board'], 'nothing but the facade is created');
  assert.match(out.contract.logic, /todos: JSON body of App\.api\.getTodos, people: JSON of lib_csv\.api_data_pure at people/);
  const byName = stepsByName(creates(world, 'sequences.GenericSequence')[0]);
  assert.equal(byName.callMe.className, 'steps.SequenceStep');
  assert.equal(byName.callMe.properties.sourceSequence, 'App.boom');
  assert.deepEqual(plain(byName.srcMe.properties.sourceDefinition), { step: 'callMe', xpath: './document' });
  assert.equal(byName.call_todos.className, 'steps.TransactionStep');
  assert.equal(byName.call_todos.properties.sourceTransaction, 'App.api.getTodos');
  assert.equal(byName.call_people.className, 'steps.SequenceStep');
  assert.equal(byName.call_people.properties.sourceSequence, 'lib_csv.api_data_pure');
  assert.equal(byName.call_people.importVariables, true);
  assert.equal(byName.prep_people.properties.expression, 'nb_lines = String(nb);');
  assert.equal(byName.callW_post.properties.sourceTransaction, 'App.api.postTodo');
  assert.equal(byName.callW_boom.className, 'steps.SequenceStep');
  assert.match(byName.set_post.properties.expression, /^title = .*\nownerId = /);
  assert.match(byName.init.properties.expression, /function facadeFailure\(d, source, infoTag, allowRefusal\)/);
  assert.match(byName.guard.properties.expression, /facadeFailure\(d_todos, 'http', 'HttpInfo'\)/);
  assert.match(byName.guard.properties.expression, /facadePath\(facadeBody\(d_people, 'sequence', ''\), \["people"\]\)/);
  assert.match(byName.check_boom.properties.expression, /facadeFailure\(d_w, 'sequence', ''\)/);
  for (const name of ['init', 'auth', 'prep_people', 'guard', 'logic', 'set_post', 'check_post', 'check_boom']) {
    assert.doesNotThrow(() => new Function(byName[name].properties.expression), name + ' must be valid JavaScript');
  }
  // A name alone still finds the SQL transaction first, then any connector; SQL facades keep their exact code.
  const sqlOnly = makeWorld();
  const G2 = load(sqlOnly);
  G2.businessSequenceCreate(sequenceSpec());
  const sqlSteps = stepsByName(creates(sqlOnly, 'sequences.GenericSequence')[0]);
  assert.equal(sqlSteps.call_postes.properties.sourceTransaction, 'App.db.q_postes');
  assert.doesNotMatch(sqlSteps.init.properties.expression, /facadeFailure/);
  assert.equal(sqlSteps.srcMe.properties.sourceDefinition.xpath, './document/sql_output');
  const raw = makeWorld();
  find(raw.project, 'App.api.getRaw').props.httpInfo = true;
  load(raw).facadeCreate({ project: 'App', name: 'raw', logic: 'App.posteList', auth: false, reads: [{ name: 'raw', transaction: 'getRaw' }] });
  assert.equal(stepsByName(creates(raw, 'sequences.GenericSequence')[0]).call_raw.properties.sourceTransaction, 'App.api.getRaw');
});

test('the generated calls detect HTTP and sequence failures and expose the JSON', () => {
  const world = makeWorld();
  const G = load(world);
  G.businessSequenceCreate(anySourceSpec());
  const byName = stepsByName(creates(world, 'sequences.GenericSequence')[0]);
  const meta = { connector: 'api', project: 'App' };
  const info = code => ({ url: 'https://x/todos', status: { text: '', attr: { code: String(code), text: code === 200 ? 'OK' : 'Not Found' } } });
  // docs: documents the faked calls return, by step; writes: documents per write call, in order.
  function run(docs, logic, writes) {
    const scope = { context: { getAuthenticatedUser: () => 'a@b' }, include: () => {}, App: { posteList: logic }, userId: '2', nb: '3', calls: [] };
    vm.createContext(scope);
    const exec = name => vm.runInContext(byName[name].properties.expression, scope);
    exec('init');
    scope.meDoc = { document: docs.me };
    exec('auth');
    if (scope.resp === null) {
      exec('prep_people');
      scope.doc_todos = { document: docs.todos };
      scope.doc_people = { document: docs.people };
    }
    exec('guard');
    exec('logic');
    const queue = (writes || []).slice();
    for (const w of ['post', 'boom']) {
      if (!(scope.resp && scope.resp.success === true)) break;
      for (const item of scope['rows_' + w]) {
        scope.item = item;
        exec('set_' + w);
        scope.calls.push(w);
        scope['docW_' + w] = { document: queue.shift() || { object: { id: 1 }, attr: meta } };
        exec('check_' + w);
        if (scope.resp.success !== true) break;
      }
    }
    return scope;
  }
  const user = { id: 2, role: 'USER', email: 'a@b', attr: meta };
  const todos = { HttpInfo: info(200), array: [{ id: 1, userId: 2 }, { id: 2, userId: 3 }], attr: meta };
  const people = { people: [{ firstname: 'Ann' }], attr: meta };
  const ok = (data, writes) => ctx => ({ success: true, data: data(ctx), errors: [], meta: {}, writes });
  let s = run({ me: { text: '', attr: meta }, todos, people }, ok(() => 1));
  assert.equal(s.resp.errors[0].code, 'UNAUTHENTICATED', 'an empty user document is no user');
  s = run({ me: { id: 9, role: 'GUEST', attr: meta }, todos, people }, ok(() => 1));
  assert.equal(s.resp.errors[0].code, 'FORBIDDEN');
  s = run({ me: user, todos, people }, ok(ctx => ctx));
  assert.deepEqual(plain(s.resp.data.reads.todos), [{ id: 1, userId: 2 }], 'JSON array unwrapped, HttpInfo dropped, perimeter applied');
  assert.deepEqual(plain(s.resp.data.reads.people), [{ firstname: 'Ann' }], 'path picks the rows of the sequence');
  assert.equal(s.resp.data.me.id, 2);
  s = run({ me: Object.assign({}, user, { role: 'ADMIN' }), todos, people }, ok(ctx => ctx.reads.todos.length));
  assert.equal(s.resp.data, 2, 'bypass role keeps every row');
  s = run({ me: user, todos: { HttpInfo: info(404), object: {}, attr: meta }, people }, ok(() => 1));
  assert.equal(s.resp.errors[0].code, 'READ_FAILED');
  assert.match(s.resp.errors[0].message, /todos: HTTP 404 Not Found/);
  s = run({ me: user, todos, people: { error: { message: 'm', details: 'lib down' }, attr: meta } }, ok(() => 1));
  assert.match(s.resp.errors[0].message, /people: lib down/);
  s = run({ me: user, todos, people: { people: [], attr: meta } }, ok(() => 1));
  assert.equal(s.resp.errors[0].code, 'NOT_FOUND', 'required on an empty JSON list');
  s = run({ me: user, todos, people: { success: false, errors: [{ code: 'X', message: 'refused' }], attr: meta } }, ok(() => 1));
  assert.match(s.resp.errors[0].message, /people: success false: refused/, 'a sequence answering success false failed');
  s = run({ me: user, todos, people }, ok(() => 1, { post: [{ title: 't', ownerId: 2 }, { title: 'u' }], boom: { fail: '1' } }));
  assert.equal(s.resp.success, true);
  assert.deepEqual(plain(s.calls), ['post', 'post', 'boom']);
  assert.equal(s.written.post, 2);
  assert.equal(s.title, 'u');
  assert.equal(s.ownerId, '', 'a missing field is an empty variable');
  s = run({ me: user, todos, people }, ok(() => 1, { post: [{ title: 'a' }, { title: 'b' }], boom: { fail: '1' } }),
    [{ HttpInfo: info(500), object: {}, attr: meta }]);
  assert.equal(s.resp.errors[0].code, 'WRITE_FAILED');
  assert.match(s.resp.errors[0].message, /post: HTTP 500/);
  assert.deepEqual(plain(s.calls), ['post'], 'later rows and writes skipped after a failed HTTP write');
  s = run({ me: user, todos, people }, ok(() => 1, { post: [], boom: [{ fail: '0' }, { fail: '1' }, { fail: '0' }] }),
    [{ ok: true, attr: meta }, { error: { message: 'An exception occured', details: 'boom asked' }, attr: meta }]);
  assert.equal(s.resp.errors[0].code, 'WRITE_FAILED');
  assert.match(s.resp.errors[0].message, /boom: boom asked/);
  assert.deepEqual(plain(s.calls), ['boom', 'boom'], 'the third sequence call is skipped');
});

test('a sequence read with allowFailure passes a business refusal to logic (run 13b F-04)', () => {
  const world = makeWorld();
  const G = load(world);
  G.businessSequenceCreate({ project: 'App', name: 'check_refusal', logic: 'App.posteList', auth: false,
    reads: [{ name: 'attempt', sequence: 'boom', allowFailure: true }] });
  const byName = stepsByName(creates(world, 'sequences.GenericSequence')[0]);
  const meta = { project: 'App' };
  const run = doc => {
    const scope = { context: {}, include: () => {}, App: { posteList: ctx => ({ success: true, data: ctx.reads.attempt, errors: [], meta: {} }) } };
    vm.createContext(scope);
    ['init', 'guard', 'logic'].forEach(n => { if (n === 'guard') { scope.doc_attempt = { document: doc }; } vm.runInContext(byName[n].properties.expression, scope); });
    return scope.resp;
  };
  let resp = run({ success: false, errors: [{ code: 'DATE_FUTURE', message: 'future' }], data: null, attr: meta });
  assert.equal(resp.success, true, 'not READ_FAILED');
  assert.deepEqual(plain(resp.data), { success: false, errors: [{ code: 'DATE_FUTURE', message: 'future' }], data: null });
  resp = run({ error: { message: 'm', details: 'engine down' }, attr: meta });
  assert.equal(resp.errors[0].code, 'READ_FAILED', 'an engine error still fails');
  assert.throws(() => G.businessSequenceCreate({ project: 'App', name: 'bad_allow', logic: 'App.posteList', auth: false,
    reads: [{ name: 'rows', transaction: 'q_postes', allowFailure: true }], writes: [{ name: 'w', sequence: 'boom', allowFailure: true }] }),
    /reads\[0\]\.allowFailure applies to a read of a sequence[^]*writes\[0\]\.allowFailure applies to a read of a sequence/);
});

test('reads[].vars apply to their call only: an input they change gets its value back (run 13a F-07)', () => {
  const world = makeWorld();
  const out = load(world).businessSequenceCreate({ project: 'App', name: 'poste_create', logic: 'App.posteList', auth: false, inputs: ['rpcaId'],
    reads: [{ name: 'dup', transaction: 'q_postes', vars: { rpcaId: "''", recherche: "'PCA-1'" } }, { name: 'rpca', transaction: 'q_postes', vars: { actif: 'rpcaId' } }] });
  const byName = stepsByName(creates(world, 'sequences.GenericSequence')[0]);
  assert.equal(byName.restore_dup.properties.expression, 'rpcaId = facadeInput.rpcaId;');
  assert.equal(byName.restore_rpca, undefined, 'actif is not an input');
  const order = byName.ifAllowed.children.map(c => c.name);
  assert.deepEqual(order.slice(0, 5), ['prep_dup', 'call_dup', 'src_dup', 'restore_dup', 'prep_rpca']);
  const scope = { include: () => {}, rpcaId: '7' };
  vm.createContext(scope);
  ['init', 'prep_dup'].forEach(n => vm.runInContext(byName[n].properties.expression, scope));
  assert.equal(scope.rpcaId, '', 'the dup call sees its vars');
  ['restore_dup', 'prep_rpca'].forEach(n => vm.runInContext(byName[n].properties.expression, scope));
  assert.equal(scope.actif, '7', 'the next read sees the input again');
  assert.ok(out.warnings.some(w => /reads\[1\]: variable recherche of App\.db\.q_postes gets the value reads\[0\]\.vars\.recherche set/.test(w)));
  assert.ok(!out.warnings.some(w => /variable rpcaId of .* gets the value/.test(w)), 'an input is given back: no warning');
});

test('business-sequence-create refuses calls it cannot reach or check', () => {
  const world = makeWorld();
  const G = load(world);
  bean('getTodos', 'com.twinsoft.convertigo.beans.transactions.JsonHttpTransaction', bean('api2', 'com.twinsoft.convertigo.beans.connectors.HttpConnector', world.project), { httpInfo: true });
  const expected = [
    'reads[0]: App.api.getRaw has httpInfo off', 'databaseobject-tree-apply({target:"App.api.getRaw", tree:{properties:{httpInfo:true}}})',
    'reads[1]: App does not reference lib_other', 'marketplace-import({project:"lib_other", targetProject:"App"})',
    'reads[2]: project lib_gone is not loaded', 'marketplace-import({project:"lib_gone", targetProject:"App"})',
    'reads[3]: no sequence nope in lib_csv', 'reads[4] gives sequence and transaction',
    'reads[5]: getTodos exists in several connectors (App.api.getTodos, App.api2.getTodos)',
    'reads[6].path must be a dotted key path', 'reads[7].path picks a part of the JSON', 'reads[8]: no connector nope in App',
    'reads[9].vars.zz is not a variable of lib_csv.api_data_pure (nb_lines)', 'writes[0]: no transaction nothing in App.api'
  ];
  assert.throws(() => G.businessSequenceCreate({ project: 'App', name: 'bad', logic: 'App.posteList', auth: false, reads: [
    { name: 'raw', transaction: 'getRaw' },
    { name: 'other', sequence: 'lib_other.api_data_pure' },
    { name: 'gone', sequence: 'lib_gone.x' },
    { name: 'nope', sequence: 'lib_csv.nope' },
    { name: 'both', sequence: 'boom', transaction: 'q_postes' },
    { name: 'twice', transaction: 'getTodos' },
    { name: 'badPath', sequence: 'boom', path: 'a..b' },
    { name: 'sqlPath', transaction: 'q_postes', path: 'rows' },
    { name: 'noConn', transaction: 'nope.getTodos' },
    { name: 'badVar', sequence: 'lib_csv.api_data_pure', vars: { zz: '1' } }
  ], writes: [{ name: 'w', transaction: 'api.nothing' }] }), err => {
    const missing = expected.filter(text => !err.message.includes(text));
    assert.deepEqual(missing, [], err.message);
    return true;
  });
  assert.equal(creates(world).length, 0, 'nothing created');
});

test('business-sequence-create opens and ends the session for login and logout facades', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.businessSequenceCreate({ project: 'App', name: 'auth_login', logic: 'App.posteList', auth: false, inputs: ['email', 'password'],
    reads: [{ name: 'user', transaction: 'q_user_by_email' }], writes: [{ name: 'journal', transaction: 'w_journal_insert' }],
    session: { login: 'resp.data.email' } });
  assert.match(out.contract.session, /opens the session with resp\.data\.email/);
  const seq = creates(world, 'sequences.GenericSequence')[0];
  assert.deepEqual(plain(seq.children.map(c => c.name)), ['init', 'ifAllowed', 'guard', 'logic', 'ifWrite_journal', 'ifLogin',
    'outSuccess', 'outData', 'outErrors', 'outMeta', 'email', 'password'], 'login after the writes, before the outputs');
  const byName = stepsByName(seq);
  assert.equal(byName.ifLogin.properties.condition, 'resp && resp.success === true');
  assert.doesNotThrow(() => new Function(byName.login.properties.expression));
  const login = (resp) => {
    const scope = { resp, facadeInput: { email: 'a@b' }, authenticated: [], context: { setAuthenticatedUser(u) { scope.authenticated.push(u); } } };
    vm.createContext(scope);
    vm.runInContext(byName.login.properties.expression, scope);
    return scope;
  };
  let s = login({ success: true, data: { email: 'a@b', home: 'Home' } });
  assert.deepEqual(plain(s.authenticated), ['a@b']);
  s = login({ success: true, data: {} });
  assert.deepEqual(plain(s.authenticated), [], 'no user id, no session');
  assert.equal(s.resp.errors[0].code, 'LOGIC_FAILED');
  assert.match(s.resp.errors[0].message, /session\.login gave no user id/);

  const off = makeWorld();
  load(off).facadeCreate({ project: 'App', name: 'auth_signOut', logic: 'App.posteList', auth: false, session: { logout: true } });
  const logoutSeq = creates(off, 'sequences.GenericSequence')[0];
  assert.deepEqual(plain(logoutSeq.children.map(c => c.name)), ['init', 'logic', 'outSuccess', 'outData', 'outErrors', 'outMeta', 'ifLogout'],
    'nothing runs after RemoveSessionStep: it comes last');
  const ifLogout = logoutSeq.children.find(c => c.name === 'ifLogout');
  assert.deepEqual(plain(ifLogout.children.map(c => [c.className, c.name])), [['steps.SimpleStep', 'logout'], ['steps.RemoveSessionStep', 'endSession']]);
  assert.equal(ifLogout.children[0].properties.expression, 'context.removeAuthenticatedUser();');

  const plainFacade = makeWorld();
  load(plainFacade).facadeCreate(sequenceSpec());
  assert.ok(!creates(plainFacade, 'sequences.GenericSequence')[0].children.some(c => /^if(Login|Logout)$/.test(c.name)), 'no session step by default');

  const bad = makeWorld();
  const G3 = load(bad);
  assert.throws(() => G3.businessSequenceCreate({ project: 'App', name: 'l1', logic: 'App.posteList', session: { login: 'resp.data.email' } }),
    /session\.login opens the session, so the business sequence must be callable without one: add auth:false/);
  assert.throws(() => G3.businessSequenceCreate({ project: 'App', name: 'l2', logic: 'App.posteList', auth: false, session: { login: 'resp.data.', logout: false } }),
    /session\.login must be a JavaScript expression/);
  assert.throws(() => G3.businessSequenceCreate({ project: 'App', name: 'l3', logic: 'App.posteList', auth: false, session: { login: 'x', logout: true } }),
    /session must be \{login/);
  assert.throws(() => G3.businessSequenceCreate({ project: 'App', name: 'l4', logic: 'App.posteList', auth: false, session: {} }), /session must be \{login/);
  assert.equal(creates(bad).length, 0);
});

// --- page --------------------------------------------------------------------------------------

function templateValues(node, out, inAction) {
  const action = inAction || /UIDynamicAction|UIControlVariable|UICustomAction/.test(node.className || '');
  for (const [key, value] of Object.entries(node.properties || {})) {
    const text = value && typeof value === 'object' ? (value.value || value.local || '') : value;
    out.push({ node: node.name, key, text: String(text), action });
  }
  (node.children || []).forEach(c => templateValues(c, out, action));
  return out;
}

test('ngx-page-create builds a list page with filters, badges and the session redirect', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Postes', title: 'Postes', kind: 'list', sequence: 'poste_list', authRedirect: 'Login',
    filters: JSON.stringify([{ name: 'recherche', label: 'Recherche' }, { name: 'statut', type: 'select', options: [{ value: '', label: 'Tous' }, 'A'] }]),
    list: { item: 'poste', title: 'numeroPoste', note: { field: 'dateEcheance', prefix: 'Due ' }, badge: { field: 'statut', labels: { A: 'OK' }, colors: { A: 'success' } },
      onItem: { page: 'Detail', data: { id: 'id' } } },
    actions: [{ label: 'Logout', sequence: 'auth_logout', page: 'Login' }] });
  assert.equal(out.page, 'App.Application.NgxApp.Postes');
  assert.equal(out.style, 'AppLayout created');
  // The default route is the page name, not the Studio's path-to-<name> (usage tests 29/10).
  assert.equal(creates(world, 'ngx.components.PageComponent#PageComponent')[0].properties.segment, 'postes');
  // A new app gets the default theme with its first page (31/10: every generated app had the starter's blue).
  assert.deepEqual(plain(out.created), ['App.Application.NgxApp.AppLayout', 'App.Application.NgxApp.Postes', 'App.Application.NgxApp.AppTheme',
    'App.Application.NgxApp.AppEvent.GetTheme.ApplyTheme', 'App.Application.NgxApp.NotFound']);
  assert.match(out.theme, /^AppTheme created \(preset clean, primary #4f46e5, mode light\)$/);
  assert.match(out.warnings.join(' '), /onItem\.page Detail is not a page of App yet/);
  assert.match(out.warnings[0], /^English default texts were used for .*list\.empty "No record\."/);
  assert.match(out.warnings[0], /filterLabel "Filter"/);
  const page = creates(world, 'ngx.components.PageComponent#PageComponent')[0];
  const values = templateValues(page, []);
  assert.deepEqual(plain(values.filter(v => !v.action && /c8oPage/.test(v.text))), [], 'templates never use c8oPage');
  const nodes = {};
  walk(page, n => { nodes[n.name] = n; });
  assert.deepEqual(plain(nodes.RecForEach.properties.directiveSource), { mode: 'SOURCE', local: 'data.items' });
  assert.equal(nodes.RecForEach.properties.directiveItemName, 'poste');
  assert.equal(nodes.Main.children[0].properties.textValue.value, '(poste?.numeroPoste ?? \'\')');
  // A date field shows in the app's language through the page's formatter (CRM comparison 16/11).
  assert.equal(nodes.Nt.children[0].properties.textValue.value, "'Due ' + (local?.fmtDate ? local.fmtDate(poste?.dateEcheance, 'date') : (poste?.dateEcheance ?? '')) + ''");
  assert.match(nodes.Status.children[2].properties.attrValue.value, /poste\?\.statut === 'A' \? 'success' : 'medium'/);
  assert.equal(nodes.InRecherche.properties.DoubleBinding.local, 'filterRecherche');
  const load1 = nodes.Load;
  assert.deepEqual(plain(load1.children.filter(c => /UIControlVariable/.test(c.className)).map(c => [c.name, c.properties.varValue])),
    [['recherche', { mode: 'SOURCE', local: 'filterRecherche' }], ['statut', { mode: 'SOURCE', local: 'filterStatut' }], ['rpcaId', { mode: 'SCRIPT', value: "''" }]]);
  assert.equal(nodes.Reload.properties.cacheTtl.value, '0');
  assert.match(nodes.IfSessionLost.properties.condition.value, /\['UNAUTHENTICATED'\]\.indexOf\(out\?\.errors\?\.\[0\]\?\.code\)/);
  assert.equal(nodes.GoEntry.properties.page.value, 'Login');
  assert.equal(nodes.PageEvent.properties.viewEvent, 'pageWillEnter', 'pageDidEnter does not fire on a deep link');
  assert.equal(nodes.Open.properties.data.value, '{id: scope.poste?.id}');
  assert.equal(nodes.Call.properties.requestable.value, 'App.auth_logout');
  const style = creates(world, 'ngx.components.UIStyle#UIStyle')[0];
  assert.match(style.properties.styleContent, /\.app-page \{/);
});

test('an existing AppLayout is completed with the missing rules only', () => {
  const world = makeWorld({ style: '.app-page { padding: 4px; }\n' });
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list',
    dashboard: { kpis: [{ label: 'Actifs', field: 'compteurs.actifs' }], sections: [{ heading: 'Job', record: 'job', fields: [{ label: 'Date', field: 'date' }] }] } });
  assert.match(out.style, /^AppLayout completed with .*\.app-kpis/);
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.equal(css.split(/(?:^|\n)\.app-page \{/).length, 2, 'existing rule kept, not duplicated');
  assert.equal(css.split('ion-content.app-page {').length, 2, 'the centering rule added once');
  const nodes = {};
  walk(creates(world, 'ngx.components.PageComponent#PageComponent')[0], n => { nodes[n.name] = n; });
  // A KPI is shown with the grouping of the user's language (1458500 -> 1 458 500), a text as it is.
  assert.match(nodes.Value.children[1].properties.textValue.value, /^\(\(\(local\?\.data\?\.compteurs\?\.actifs \?\? 0\)\) == null .*\.toLocaleString\('en', \{maximumFractionDigits: 2\}\)\)$/);
  assert.equal(nodes.S1IfRecord.properties.directiveExpression, 'local?.data?.job');
});

test('the menu translation key follows the Mobile Builder rule', () => {
  const G = load(makeWorld());
  assert.equal(G.menuTitleKey('Sélection'), 'S_lection');
  assert.equal(G.menuTitleKey("Gestion des postes d'été (2) – à jour"), 'Gestion_des_postes_d__t___2______jour');
  assert.equal(G.menuTitleKey('Liste'), 'Liste');
});

test('a page header has the menu and back buttons, a home button, and the page a comment and a menu entry', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Plist', title: 'Postes', kind: 'list', sequence: 'poste_list', home: 'Plist2',
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  const page = world.ops.filter(op => op.type === 'create' && op.name === 'Plist')[0];
  const nodes = {};
  walk(page, n => { if (n.name) nodes[n.name] = n; });
  assert.equal(page.properties.inAutoMenu, true, 'a list page is in the menu by default');
  assert.match(page.properties.comment, /^List page "Postes", data from App\.poste_list/);
  assert.equal(nodes.Menu.className, 'ngx.components.UIDynamicElement#MenuButton');
  assert.equal(nodes.Back.className, 'ngx.components.UIDynamicElement#BackButton');
  assert.equal(nodes.Start.properties.SetPosition.value, 'start');
  assert.equal(nodes.GoHome.className, 'ngx.components.UIDynamicAction#RootPageAction');
  const form = G.ngxPageCreate({ project: 'App', name: 'DeclarationForm', kind: 'form', sequence: 'poste_list', comment: 'Déclaration',
    form: { submit: 'declaration_declare', submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK', page: 'Plist', kind: 'root' }, fields: [{ name: 'commentaire' }] } });
  const fpage = world.ops.filter(op => op.type === 'create' && op.name === 'DeclarationForm')[0];
  assert.equal(fpage.properties.inAutoMenu, false, 'a form is not in the menu by default');
  assert.equal(fpage.properties.comment, 'Déclaration');
});

test('a list page offers multiple selection with a checkbox per row and selection actions', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Plist', title: 'P', kind: 'list', sequence: 'poste_list',
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun', select: { field: 'id', actions: [
      { label: 'Déclarer la sélection', page: 'DeclarationForm', data: { ids: 'selection' } },
      { label: 'Désactiver', sequence: 'declaration_declare', vars: { posteIds: 'selection' }, page: 'Plist', kind: 'root' }] } } });
  const nodes = {};
  world.ops.filter(op => op.type === 'create').forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  assert.equal(nodes.Pick.className, 'ngx.components.UIDynamicElement#CheckBox');
  assert.match(nodes.Pick.properties.Checked.value, /\(local\?\.selected \|\| \[\]\)\.indexOf\('' \+ p\?\.id\) >= 0/);
  assert.equal(nodes.EventonChange.properties.eventName, 'ionChange');
  // A check does not reach the row and its onItem (run 13b F-09).
  assert.deepEqual(plain(nodes.Attr_stopClick.properties), { attrName: '(click)', attrValue: { mode: 'PLAIN', value: '$event.stopPropagation()' } });
  assert.equal(nodes.Pick.children[0].name, 'Attr_stopClick');
  assert.match(nodes.Toggle.properties.Value.value, /scope\.p\?\.id/);
  assert.equal(nodes.InitSelected.properties.Value.value, '[]');
  const bar = JSON.stringify(nodes.PSelectionActions || nodes.ListSelectionActions || Object.values(nodes).find(n => /SelectionActions$/.test(n.name)));
  assert.match(bar, /ids: \(c8oPage\.local\.selected \|\| \[\]\)\.join\(','\)/);
  assert.match(bar, /"Disabled":\{"mode":"SCRIPT","value":"!\(local\?\.selected\?\.length\)"\}/);
  assert.match(bar, /"name":"posteIds","properties":\{"varValue":\{"mode":"SCRIPT","value":"\(c8oPage\.local\.selected/);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Plist2', title: 'P', kind: 'list', sequence: 'poste_list',
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun', select: { field: 'id' } } }), /select\.actions is required/);
});

test('a list filter takes its options from the page data with optionsFrom', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Plist', title: 'P', kind: 'list', sequence: 'poste_list', filterLabel: 'Filtrer',
    filters: [{ name: 'rpcaId', label: 'RPCA', type: 'select', options: [{ value: '', label: 'Tous' }],
      optionsFrom: { items: 'rpcas', item: 'r', value: 'id', label: 'nom' } }],
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  const nodes = {};
  world.ops.filter(op => op.type === 'create').forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  assert.equal(nodes.EachRpcaId.properties.directiveItemName, 'r');
  assert.deepEqual(plain(nodes.EachRpcaId.properties.directiveSource), { mode: 'SOURCE', local: 'data.rpcas' });
  assert.equal(nodes.Opt0.properties.Value.value, '');
  assert.match(JSON.stringify(nodes.EachRpcaId), /'' \+ r\?\.id/);
});

test('a form field initial value is computed at page enter, not written in the template', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'DeclarationForm', kind: 'form', sequence: 'poste_list',
    form: { submit: 'declaration_declare', submitLabel: 'Enregistrer', cancelLabel: 'Annuler', success: { message: 'OK', page: 'Postes', kind: 'root' },
      fields: [{ name: 'dateEffective', type: 'date', value: 'new Date().toISOString().substring(0, 10)' }] } });
  const nodes = {};
  world.ops.filter(op => op.type === 'create').forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  assert.deepEqual(plain(nodes.InDateEffective.properties.Value), { mode: 'SOURCE', local: 'initDateEffective' });
  assert.equal(nodes.InitInitDateEffective.properties.Value.value, 'new Date().toISOString().substring(0, 10)');
  assert.equal(nodes.InitInitDateEffective.properties.Property.value, 'initDateEffective');
});

test('a read-only form field computes its condition at page enter: the template has no c8oPage (run 13b F-10)', () => {
  const world = makeWorld();
  load(world).ngxPageCreate({ project: 'App', name: 'DeclarationForm', kind: 'form', sequence: 'poste_list',
    form: { submit: 'declaration_declare', submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK' },
      fields: [{ name: 'posteIds', type: 'select', multiple: true, options: [{ value: '1', label: 'P1' }], value: "(c8oPage.navParams?.data?.ids ?? '').split(',')",
        disabled: '!!c8oPage.navParams?.data?.ids' }, { name: 'commentaire', disabled: true }, { name: 'source', disabled: false }] } });
  const nodes = {};
  world.ops.filter(op => op.type === 'create').forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  assert.deepEqual(plain(nodes.SelPosteIds.properties.Disabled), { mode: 'SCRIPT', value: 'local?.disabledPosteIds === true' });
  assert.equal(nodes.InitDisabledPosteIds.properties.Value.value, '!!(!!c8oPage.navParams?.data?.ids)');
  assert.equal(nodes.InitDisabledCommentaire.properties.Value.value, 'true');
  assert.equal(nodes.InSource.properties.Disabled, undefined);
  assert.equal(nodes.InitDisabledSource, undefined);
  // No template-side property of the page carries c8oPage.
  world.ops.filter(op => op.type === 'create').forEach(op => walk(op, n => {
    if (/UIDynamicElement|UIText|UIAttribute|UIControlDirective/.test(n.className || '')) {
      assert.doesNotMatch(JSON.stringify(n.properties || {}), /c8oPage/, n.name + ' has c8oPage in the template');
    }
  }));
});

test('generated chains render the error and loading locals at once (runs 9b and 10)', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Plist', title: 'P', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'p.numeroPoste' } });
  const json = JSON.stringify(world.ops);
  assert.match(json, /"name":"StopLoading"[^\]]*"children":\[\{"className":"ngx\.components\.UICustomAction#UICustomAction","name":"RefreshView","properties":\{"actionValue":"page\.ref\.detectChanges\(\); resolve\(true\);"/);
  const nodes = {};
  const world2 = makeWorld();
  load(world2).ngxPageCreate({ project: 'App', name: 'DeclarationForm', kind: 'form', sequence: 'poste_list',
    form: { submit: 'declaration_declare', submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK' }, fields: [{ name: 'commentaire' }] } });
  world2.ops.forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  assert.equal(nodes.StoreSubmitError.children[0].name, 'RefreshView');
});

test('every page renders the locals it sets at page enter, so the dev-mode check never sees them change (NG0100, 08/12)', () => {
  // The app runs without zone.js: ionViewWillEnter changed local.appUser without marking the page, and the dashboard opened
  // by the sign-in form raised NG0100 in the dev viewer (Previous value 'false'), which stopped the verifier.
  const specs = [
    { name: 'Dash', kind: 'dashboard', sequence: 'poste_list', authRedirect: 'Login', dashboard: { kpis: [{ label: 'A', field: 'a' }] } },
    { name: 'Postes', kind: 'list', sequence: 'poste_list', authRedirect: 'Login', filters: [{ name: 'recherche', label: 'Recherche' }],
      list: { item: 'poste', title: 'numeroPoste' } },
    { name: 'PosteDetail', kind: 'detail', sequence: 'poste_list', params: ['rpcaId'], authRedirect: 'Login', detail: { fields: [{ label: 'N', field: 'numero' }] } },
    { name: 'Saisie', kind: 'form', authRedirect: 'Login', form: { submit: 'declaration_declare', submitLabel: 'OK', success: { message: 'OK' }, fields: [{ name: 'commentaire' }] } },
    { name: 'Sortie', kind: 'logout', sequence: 'auth_logout', authRedirect: 'Login' }
  ];
  specs.forEach(spec => {
    const world = makeWorld();
    load(world).ngxPageCreate(Object.assign({ project: 'App', title: spec.name }, spec));
    const page = world.ops.find(op => op.type === 'create' && op.name === spec.name);
    const children = page.children.find(c => c.name === 'PageEvent').children;
    const names = children.map(c => c.name);
    const refresh = names.indexOf('RefreshLocals');
    const lastInit = names.reduce((at, n, i) => /^Init/.test(n) ? i : at, -1);
    assert.ok(lastInit >= 0, spec.kind + ': sets locals at page enter');
    assert.equal(refresh, lastInit + 1, spec.kind + ': rendered right after the last local is set: ' + names.join(', '));
    assert.equal(children[refresh].className, 'ngx.components.UICustomAction#UICustomAction');
    assert.equal(children[refresh].properties.actionValue, 'page.ref.detectChanges(); resolve(true);');
    assert.ok(refresh < names.length - 1, spec.kind + ': before the data call or the end of loading, which stays last');
    if (spec.authRedirect && spec.kind !== 'logout') {
      assert.ok(names.indexOf('InitAppUser') >= 0 && names.indexOf('InitAppUser') < refresh, spec.kind + ': the signed-in user is rendered');
    }
  });
});

test('the page event sets every local before the data call reads them (run 13a F-06)', () => {
  const world = makeWorld();
  load(world).ngxPageCreate({ project: 'App', name: 'PosteDetail', kind: 'detail', sequence: 'poste_list', params: ['rpcaId'],
    locals: { today: "'2026-10-19'" }, vars: { statut: 'c8oPage.local?.today' }, detail: { fields: [{ label: 'N', field: 'numero' }] } });
  const page = world.ops.find(op => op.type === 'create' && op.name === 'PosteDetail');
  const event = page.children.find(c => c.name === 'PageEvent');
  const names = event.children.map(c => c.name);
  assert.equal(names[names.length - 1], 'Load', 'the call is the last sibling: siblings start in tree order');
  assert.ok(names.indexOf('InitRpcaId') >= 0 && names.indexOf('InitToday') >= 0);
  const call = event.children[names.length - 1];
  assert.deepEqual(plain(call.children.find(c => c.name === 'rpcaId').properties.varValue), { mode: 'SOURCE', local: 'rpcaId' });
});

test('ngx-page-create sets the entry page: root:true, or the first page of an app without one (run 13a F-09)', () => {
  const spec = name => ({ project: 'App', name, kind: 'detail', heading: 'Hello' });
  const rootOps = world => world.ops.filter(op => op.type === 'setProperties' && op.properties.isRoot === true).map(op => op.qname);
  // The starter page is the root: the new page is not, and the answer says how to change it.
  let world = makeWorld();
  world.appComp.children.find(c => c.name === 'Login').isRoot = true;
  world.appComp.children.find(c => c.name === 'Login').getComment = () => '';
  let out = load(world).ngxPageCreate(spec('Home'));
  assert.equal(out.rootPage, 'Login');
  assert.deepEqual(rootOps(world), []);
  // The starter's Page ("Default home page") is the root: warn before it is deleted.
  world = makeWorld();
  const starter = bean('Page', 'x.PageComponent', world.appComp);
  starter.isRoot = true;
  starter.getComment = () => 'Default home page';
  out = load(world).ngxPageCreate(spec('Home'));
  assert.equal(out.rootPage, 'Page');
  assert.match(out.warnings.join(' '), /still opens on the starter page Page: give root:true/);
  // root:true makes it the entry page.
  out = load(world).ngxPageCreate(Object.assign(spec('Login2'), { root: true }));
  assert.equal(out.rootPage, 'Login2');
  assert.equal(rootOps(world).length, 1);
  assert.match(rootOps(world)[0], /Login2$/);
  assert.doesNotMatch(out.warnings.join(' '), /root/);
  // No root page at all: the new page becomes it, and the answer says so.
  world = makeWorld();
  out = load(world).ngxPageCreate(spec('Home'));
  assert.equal(out.rootPage, 'Home');
  assert.equal(rootOps(world).length, 1);
  assert.match(out.warnings.join(' '), /had no root page: Home is now its entry page/);
});

test('a toggle field carries its label as a text child, not a Label property it does not have (run 9a)', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'DeclarationForm', kind: 'form', sequence: 'poste_list',
    form: { submit: 'declaration_declare', submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK' },
      fields: [{ name: 'commentaire', label: 'Compte actif', type: 'toggle' }] } });
  const nodes = {};
  world.ops.filter(op => op.type === 'create').forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  assert.equal(nodes.TgCommentaire.properties.Label, undefined);
  assert.equal(nodes.TgCommentaire.properties.LabelPlacement, undefined);
  assert.match(JSON.stringify(nodes.TgCommentaire.children), /Compte actif/);
});

test('a toggle\'s initial value sets its Checked state, not the Value it submits (run 10)', () => {
  const world = makeWorld();
  load(world).ngxPageCreate({ project: 'App', name: 'DeclarationForm', kind: 'form', sequence: 'poste_list',
    form: { submit: 'declaration_declare', submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK' },
      fields: [{ name: 'commentaire', label: 'Compte actif', type: 'toggle', value: 'true' }] } });
  const nodes = {};
  world.ops.filter(op => op.type === 'create').forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  assert.deepEqual(plain(nodes.TgCommentaire.properties.Checked), { mode: 'SOURCE', local: 'initCommentaire' });
  assert.equal(nodes.TgCommentaire.properties.Value, undefined);
  assert.equal(nodes.InitInitCommentaire.properties.Value.value, 'true');
});

test('a page entered again keeps its data, error, loading and filters until the data call replaces them (run 10)', () => {
  const world = makeWorld();
  load(world).ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list',
    filters: [{ name: 'recherche', label: 'Search', type: 'search' }], list: { items: 'items', item: 'p', title: 'numeroPoste' } });
  const nodes = {};
  world.ops.filter(op => op.type === 'create').forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  assert.equal(nodes.InitData.properties.Value.value, 'c8oPage.local?.data ?? null');
  assert.equal(nodes.InitError.properties.Value.value, 'c8oPage.local?.error ?? null');
  assert.equal(nodes.InitLoading.properties.Value.value, 'c8oPage.local?.loading ?? true');
  assert.equal(nodes.InitFilterRecherche.properties.Value.value, "c8oPage.local?.filterRecherche ?? ''");
});

test('a form page wires its submit chain with Form SmartSources on the created UIForm', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'DeclarationForm', kind: 'form', sequence: 'poste_list', params: ['posteIds'], locals: { today: "'2026-10-17'" },
    form: { submit: 'declaration_declare', fields: [
      { name: 'posteIds', type: 'select', multiple: true, required: true, optionsFrom: { items: 'items', item: 'p', value: 'id', label: 'numeroPoste' } },
      { name: 'dateEffective', type: 'date', required: true, value: 'local?.today' }, { name: 'commentaire', type: 'textarea', maxLength: 1000 }],
      vars: { source: "'RPCA'" }, success: { message: 'Saved', page: 'Postes', kind: 'root' } } });
  assert.deepEqual(plain(out.calls), ['App.poste_list at page enter', 'App.declaration_declare on submit (declarationForm)']);
  assert.match(out.warnings[0], /form\.submitLabel "Save", form\.cancelLabel "Cancel"|form\.cancelLabel "Cancel", form\.submitLabel "Save"/);
  assert.doesNotMatch(out.warnings[0], /success\.message/, 'a given text is not reported');
  const form = find(world.project, 'App.Application.NgxApp.DeclarationForm.Content.Form');
  assert.equal(form.props.identifier, 'declarationForm');
  const submit = world.ops.filter(op => op.type === 'create' && op.name === 'EventonSubmit')[0];
  assert.equal(submit.related, 'App.Application.NgxApp.DeclarationForm.Content.Form');
  const call = submit.children[0];
  assert.equal(call.properties.requestable.value, 'App.declaration_declare');
  const vars = {};
  call.children.filter(c => /UIControlVariable/.test(c.className)).forEach(c => { vars[c.name] = c.properties.varValue; });
  assert.deepEqual(plain(Object.keys(vars)), ['posteIds', 'dateEffective', 'commentaire', 'source']);
  const date = JSON.parse(vars.dateEffective.value);
  assert.equal(date.filter, 'Form');
  assert.deepEqual(plain(date.model.data), [{ priority: form.priority, identifier: 'declarationForm' }]);
  assert.equal(date.model.path, "?.controls?.['dateEffective']?.value");
  assert.equal(vars.posteIds.value, "(c8oPage.declarationForm?.controls?.['posteIds']?.value || []).join(',')");
  assert.deepEqual(plain(vars.source), { mode: 'SCRIPT', value: "'RPCA'" });
  const pageNodes = {};
  walk(creates(world, 'ngx.components.PageComponent#PageComponent')[0], n => { pageNodes[n.name] = n; });
  assert.equal(pageNodes.SelPosteIds.properties.Required, undefined, 'a Select has no Required property');
  assert.equal(pageNodes.InDateEffective.properties.Required.value, 'true');
  assert.equal(pageNodes.InitToday.properties.Value.value, "'2026-10-17'");
  assert.match(pageNodes.InitPosteIds.properties.Value.value, /^c8oPage\.navParams\?\.data\?\.posteIds/);
  assert.equal(call.children.find(c => c.name === 'IfOk').children[1].properties.page.value, 'Postes');
  // Under an IfAction, out is the If's result: the error message comes from the call through stack.
  const ko = call.children.find(c => c.name === 'IfKo');
  assert.equal(ko.children.find(c => c.name === 'ToastKo').properties.message.value, "stack['Submit'].out?.errors?.[0]?.message || 'Error'");
  const page = creates(world, 'ngx.components.PageComponent#PageComponent')[0];
  [page, submit].forEach(tree => walk(tree, (n, parents) => {
    if (parents.some(p => /IfAction/.test(p.className || '')) && /UIDynamicAction/.test(n.className || '')) {
      assert.doesNotMatch(JSON.stringify(n.properties), /(^|[^.\]'])out\?/, n.name + ' reads out under an IfAction');
    }
  }));
});

test('ngx-page-create refuses a bad spec and creates nothing', () => {
  const world = makeWorld();
  const G = load(world);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'bad name', kind: 'grid', facade: 'nope' /* former parameter name */, filters: [{ name: 'zz' }] }),
    err => ['PascalCase page name', 'kind must be list', 'sequence nope is not a sequence'].every(t => err.message.includes(t)));
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Login', kind: 'list', sequence: 'poste_list', filters: [{ name: 'zz' }], list: {} }),
    err => ['page Login already exists', 'filters[0].name zz is not a variable of poste_list', 'list.title is required'].every(t => err.message.includes(t)));
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'F', kind: 'form', form: { submit: 'declaration_declare', fields: [{ name: 'other' }] } }),
    /form\.fields\[0\]\.name other is not a variable of declaration_declare/);
  assert.equal(creates(world).length, 0);
  world.failOn = 'Broken';
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Broken', kind: 'detail', sequence: 'poste_list', detail: { fields: [{ label: 'Id', field: 'id' }] } }), /Nothing was kept/);
  assert.deepEqual(plain(world.deleted), ['App.Application.NgxApp.AppLayout']);
});

test('sql-transaction-create warns that a {{variable}} statement carries one statement only', () => {
  const out = load(makeWorld()).sqlTransactionCreate({ project: 'App', name: 'w_seed', sql: '{{seedSql}}' });
  assert.ok(out.warnings.some(w => /\{\{seedSql\}\} is a whole statement/.test(w)), JSON.stringify(out.warnings));
  const clause = load(makeWorld()).sqlTransactionCreate({ project: 'App', name: 'q_sorted', sql: 'SELECT a AS "a" FROM t ORDER BY {{orderBy}}' });
  assert.ok(!clause.warnings.some(w => /whole statement/.test(w)), 'a {{clause}} inside a statement is not a whole statement');
});

test('a login page without data: heading and buttons, the call variables in vars, navigation only on success', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Welcome', title: 'Suivi', kind: 'detail', root: true,
    actions: [{ label: 'Admin', sequence: 'auth_loginDemo', vars: { profile: "'ADMIN'" }, page: 'Login', kind: 'root' }] });
  assert.equal(out.status, 'ok');
  const tree = JSON.stringify(creates(world));
  assert.match(tree, /"name":"profile"/, 'the variable goes to the call');
  assert.match(tree, /"name":"IfOk".*RootPageAction/, 'the navigation waits for success');
  assert.match(tree, /"name":"IfKo"/, 'a failure shows its error');
  assert.throws(() => load(makeWorld()).ngxPageCreate({ project: 'App', name: 'Welcome', title: 'S', kind: 'detail',
    actions: [{ label: 'Admin', sequence: 'auth_loginDemo', data: { profile: "'ADMIN'" }, page: 'Login' }] }),
    /data\.profile is a variable of auth_loginDemo: pass it in vars/);
  assert.throws(() => load(makeWorld()).ngxPageCreate({ project: 'App', name: 'Plist9', title: 'P', kind: 'list', list: { item: 'p', title: 'p.x' } }),
    /sequence is required for a list page/);
});

test('business-sequence-create lets the business rules namespace translate the error messages', () => {
  const world = makeWorld();
  load(world).businessSequenceCreate(sequenceSpec());
  const seq = creates(world, 'sequences.GenericSequence')[0];
  const auth = seq.children.find(c => c.name === 'auth').properties.expression;
  assert.match(auth, /\(\(typeof App !== 'undefined' && App\.messages && App\.messages\.forbidden\) \|\| 'Access denied\.'\)/);
  const given = makeWorld();
  load(given).businessSequenceCreate(sequenceSpec({ errors: { forbidden: 'Accès refusé.' } }));
  const auth2 = creates(given, 'sequences.GenericSequence')[0].children.find(c => c.name === 'auth').properties.expression;
  assert.match(auth2, /message: 'Accès refusé\.'/, 'a message given in errors stays a literal');
});

test('the former names still work: facade-create and the facade parameter of ngx-page-create', () => {
  const G = load(makeWorld());
  assert.equal(G.facadeCreate, G.businessSequenceCreate);
  const world = makeWorld();
  load(world).ngxPageCreate({ project: 'App', name: 'Plist', title: 'P', kind: 'list', facade: 'poste_list', list: { item: 'p', title: 'p.numeroPoste' } });
  assert.ok(JSON.stringify(world.ops).includes('App.poste_list'), 'the page calls the sequence given as facade');
});

test('business-sequence-create says when the logic never returns the writes it declares (run 11a)', () => {
  const quiet = makeWorld();
  const out = load(quiet).businessSequenceCreate(sequenceSpec());
  assert.ok(out.warnings.some(w => /App\.posteList in js\/app\.js never returns writes \(.*\): the declared writes \(journal, stamp\)/.test(w)));
  const seq = creates(quiet, 'sequences.GenericSequence')[0];
  const logic = seq.children.find(c => c.name === 'logic');
  assert.match(logic.properties.expression, /if \(resp && resp\.success === true && !resp\.writes\) \{ resp\.meta = resp\.meta \|\| \{\}; resp\.meta\.noWrites = "App\.posteList returned no writes: nothing was written\."; \}\npending = /);
  const writing = makeWorld({ files: { '/ws/App/js/app.js': 'var App = { posteList: function (ctx) { return { success: true, writes: { journal: {} } }; } };' } });
  const out2 = load(writing).businessSequenceCreate(sequenceSpec());
  assert.ok(!out2.warnings.some(w => /never returns writes/.test(w)));
  // Whole body (a return after 6000 characters, run 13b F-02), a helper of the script (run 13a F-01), braces in strings.
  const said = file => load(makeWorld({ files: { '/ws/App/js/app.js': file } })).businessSequenceCreate(sequenceSpec()).warnings
    .some(w => /never returns writes/.test(w));
  const long = '// ' + 'x'.repeat(7000);
  assert.equal(said('var App = { posteList: function (ctx) { var s = "}"; var w = {};\n' + long + '\n w.journal = {}; return { success: true, writes: w }; } };'), false);
  assert.equal(said('var App = (function () { function put(r, w) { r.writes = w; return r; }\n return { posteList: function (ctx) { return put({ success: true }, { journal: {} }); } }; })();'), false);
  assert.equal(said('var App = { posteList: (ctx) => { return withWrites(ok(ctx), {}); } };'), false);
  assert.equal(said('var App = { posteList: function (ctx) { var s = "{"; return { success: true }; }, declare: function () { return { writes: {} }; } };'), true,
    'a writes of another function does not count');
  assert.equal(said('var App = { posteList: function (ctx) { return { success: true };'), false, 'unbalanced: unsure, so nothing is said');
});

test('business-sequence-create takes auth:true as the default, a session required (run 11a)', () => {
  const world = makeWorld();
  const out = load(world).businessSequenceCreate(sequenceSpec({ auth: true }));
  assert.equal(out.status || 'ok', 'ok');
  assert.ok(creates(world, 'sequences.GenericSequence')[0].children.some(c => c.name === 'auth'));
});

test('the default route of a page is its name in lower case, words joined by a dash', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'LivreModification', title: 'Modifier', kind: 'list', sequence: 'poste_list', list: { item: 'l', title: 'titre' } });
  assert.equal(creates(world, 'ngx.components.PageComponent#PageComponent')[0].properties.segment, 'livre-modification');
});

// An edit page built with the tool never filled its form: its fields had value: "c8oPage.data?.livre?.titre", an
// expression computed at page enter, before the page data arrived, on a path the page never sets (usage tests 29/10).
test('a form field shows the record the page loaded with from, and a value that reads the page data is reported', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'LivreModification', kind: 'form', sequence: 'poste_list',
    form: { submit: 'declaration_declare', submitLabel: 'Enregistrer', cancelLabel: 'Annuler', success: { message: 'OK' }, fields: [
      { name: 'commentaire', label: 'Titre', from: 'livre.titre' },
      { name: 'source', label: 'Année', value: 'c8oPage.data?.livre?.annee || ""' }] } });
  const page = creates(world, 'ngx.components.PageComponent#PageComponent')[0];
  const nodes = {};
  walk(page, n => { nodes[n.name] = nodes[n.name] || n; });
  const titre = Object.values(nodes).find(n => n.properties && n.properties.ControlName && n.properties.ControlName.value === 'commentaire');
  assert.deepEqual(plain(titre.properties.Value), { mode: 'SOURCE', local: 'data.livre.titre' });
  assert.match(out.warnings.join(' '), /form\.fields source: value is computed at page enter, before the page data arrives/);
  assert.doesNotMatch(out.warnings.join(' '), /form\.fields commentaire/);
});

// --- visual design (31/10: every agent-built app had the same plain look) --------------------------------

function nodesOf(world, name) {
  const nodes = {};
  walk(world.ops.filter(op => op.type === 'create' && op.name === name)[0], n => { if (n.name && !nodes[n.name]) nodes[n.name] = n; });
  return nodes;
}

function classOf(node) {
  const attr = (node.children || []).filter(c => c.name === 'Attr_class')[0];
  return attr ? attr.properties.attrValue.value : '';
}

test('ngx-theme-apply writes AppTheme from a preset and a brand color, and sets the light mode on GetThemeAction', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxThemeApply({ project: 'App', preset: 'modern', primary: '#E30613', appName: 'Suivi des postes' });
  assert.equal(out.status, 'ok');
  assert.equal(out.style, 'AppTheme created');
  assert.equal(out.mode, 'light');
  const css = find(world.project, 'App.Application.NgxApp.AppTheme').props.styleContent;
  // Every color with its companions, the brand as primary, light by default and a readable dark scheme.
  assert.match(css, /html:root, :root\.force-light \{\n  --ion-color-primary: #e30613;\n  --ion-color-primary-rgb: 227,6,19;\n  --ion-color-primary-contrast: #ffffff;/);
  assert.match(css, /--ion-color-primary-shade: #c80511;/);
  assert.match(css, /--ion-color-primary-tint: #e61f2b;/);
  assert.match(css, /:root\.force-dark \{[^}]*--ion-color-primary: #[0-9a-f]{6};[^}]*color-scheme: dark;/);
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\n  :root:not\(\.force-dark\) \{/, 'light mode stays light in a dark browser');
  assert.match(css, /--ion-background-color-step-500: /);
  assert.match(css, /--app-radius: 14px;/);
  assert.match(css, /--app-space-4: 16px;/);
  assert.match(css, /ion-header ion-toolbar \{ --background: var\(--app-toolbar-background\)/);
  // The starter's themes set the page colors on the elements too: the scheme repeats them there (31/10, mixed dark capture).
  assert.match(css, /:root\.force-dark body,\n:root\.force-dark ion-app,\n:root\.force-dark ion-content,\n:root\.force-dark ion-menu \{\n  --ion-background-color: #[0-9a-f]{6};/);
  assert.match(css, /ion-header ion-toolbar ion-button\.in-toolbar, /);
  assert.match(css, /ion-header ion-toolbar ion-icon \{ color: var\(--app-toolbar-color\); \}/);
  assert.ok(out.contrast.light.textOnBackground >= 7 && out.contrast.dark.textOnBackground >= 7, JSON.stringify(out.contrast));
  assert.ok(out.contrast.dark.primaryOnSurface >= 4.5 && out.contrast.light.primaryButtonText >= 4.5, JSON.stringify(out.contrast));
  const getTheme = find(world.project, 'App.Application.NgxApp.AppEvent.GetTheme');
  assert.deepEqual(plain(getTheme.props.useSystem), { mode: 'PLAIN', value: 'false' });
  assert.deepEqual(plain(getTheme.props.fallbackDark), { mode: 'PLAIN', value: 'false' });
  // GetThemeAction sets the root class only through the code of a SetThemeAction the app holds: the starter's one left
  // with the starter page, so the generated apps never had force-light or force-dark (31/10 captures).
  const apply = find(world.project, 'App.Application.NgxApp.AppEvent.GetTheme.ApplyTheme');
  assert.equal(apply.javaClass, 'ngx.components.UIDynamicAction#SetThemeAction');
  assert.deepEqual(plain(apply.props.dark), { mode: 'SCRIPT', value: '!!out?.dark' });
  assert.deepEqual(plain(apply.props.persist), { mode: 'PLAIN', value: 'false' });
  assert.match(out.modeAction, /ApplyTheme sets the root class$/);
  const title = find(world.project, 'App.Application.NgxApp.Menu.Header.ToolBar.BarTitle.Text');
  assert.equal(title.props.textValue.value, 'Suivi des postes');
  assert.equal(title.props.i18n, false);
  // A second call rewrites it: auto follows the browser.
  const again = G.ngxThemeApply({ project: 'App', preset: 'dense', mode: 'auto' });
  assert.equal(again.style, 'AppTheme updated');
  const css2 = find(world.project, 'App.Application.NgxApp.AppTheme').props.styleContent;
  assert.match(css2, /--ion-color-primary: #0b7285;/);
  assert.match(css2, /@media \(prefers-color-scheme: dark\) \{\n  :root:not\(\.force-light\) \{/);
  assert.match(css2, /--app-space-4: 12px;/, 'dense is compact');
  assert.deepEqual(plain(getTheme.props.useSystem), { mode: 'PLAIN', value: 'true' });
  assert.equal(getTheme.children.filter(c => c.name.indexOf('ApplyTheme') === 0).length, 1, 'ApplyTheme is created once');
});

test('ngx-theme-apply keeps texts readable with a light brand color and refuses bad tokens', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxThemeApply({ project: 'App', preset: 'institutional', primary: '#ffd400', mode: 'dark' });
  assert.match(out.warnings.join(' '), /primary #ffd400 reads at 1\.\d+:1 on the surface: #[0-9a-f]{6} is used for texts/);
  assert.ok(out.contrast.light.primaryOnSurface >= 4.5, JSON.stringify(out.contrast.light));
  assert.equal(out.tokens.light.toolbar, '#ffd400', 'the toolbar keeps the brand');
  assert.equal(out.tokens.light.toolbarText, '#17212e', 'dark text on a yellow toolbar');
  const css = find(world.project, 'App.Application.NgxApp.AppTheme').props.styleContent;
  assert.match(css, /html:root, :root\.force-dark \{/);
  assert.deepEqual(plain(find(world.project, 'App.Application.NgxApp.AppEvent.GetTheme').props.fallbackDark), { mode: 'PLAIN', value: 'true' });
  assert.throws(() => G.ngxThemeApply({ project: 'App', preset: 'fancy', primary: 'red', radius: '40', toolbar: 'gradient', font: 'x; color: red' }),
    e => /preset must be clean, fresh, warm, institutional, modern, dense/.test(e.message) && /primary must be a hex color/.test(e.message) &&
      /radius must be a whole number/.test(e.message) && /toolbar must be primary, surface, dark/.test(e.message) && /font must be a CSS font-family/.test(e.message));
});

test('ngx-page-create applies a given theme, the default one while the app has the starter colors, and keeps an app\'s own colors', () => {
  // An AppLayout written by hand before the first generated page does not keep the starter's blue (31/10 re-run rule).
  const handLayout = makeWorld({ style: '.app-page { padding: 4px; }\n' });
  const out0 = load(handLayout).ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  assert.match(out0.theme, /^AppTheme created \(preset clean/);
  assert.match(out0.warnings.join(' '), /The app still had the starter's colors: the default preset clean/);
  const world = makeWorld({ style: '.app-page { padding: 4px; }\n:root { --ion-color-primary: #2563eb; }\n.brand { --ion-color-primary: #7A1F5C; }\n' });
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  assert.equal(out.theme, 'none', 'an app with a primary of its own keeps its look');
  assert.doesNotMatch(out.warnings.join(' '), /AppTheme|starter's colors/);
  assert.equal(find(world.project, 'App.Application.NgxApp.AppTheme'), null);
  const themed = G.ngxPageCreate({ project: 'App', name: 'Plist2', kind: 'list', sequence: 'poste_list', theme: { preset: 'dense', primary: '#7a1f5c' },
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  assert.match(themed.theme, /^AppTheme created \(preset dense, primary #7a1f5c, mode light\)$/);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Plist3', kind: 'list', sequence: 'poste_list', theme: { preset: 'nope' },
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } }), /theme: preset must be/);
  assert.equal(find(world.project, 'App.Application.NgxApp.Plist3'), null);
});

test('generated pages carry the design classes: title, list and field panels, form panel, empty state with an icon', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', filters: [{ name: 'recherche', label: 'Recherche' }], filterLabel: 'Filtrer',
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun poste.' } });
  let nodes = nodesOf(world, 'Plist');
  assert.equal(classOf(nodes.Title), 'app-title');
  assert.equal(classOf(nodes.RecList), 'app-list');
  assert.equal(classOf(nodes.EmptyState), 'app-empty-state');
  assert.equal(nodes.EmptyIcon.properties.IconName.value, 'search-outline', 'a filtered list shows a search icon');
  assert.equal(nodes.EmptyText.children[1].properties.textValue.value, 'Aucun poste.');
  G.ngxPageCreate({ project: 'App', name: 'Det', kind: 'detail', sequence: 'poste_list', detail: { fields: [{ label: 'N°', field: 'numeroPoste' }] } });
  assert.equal(classOf(nodesOf(world, 'Det').Fields), 'app-list app-fields');
  assert.equal(classOf(nodesOf(world, 'Det').Lb), 'app-field-label');
  G.ngxPageCreate({ project: 'App', name: 'DeclForm', kind: 'form', form: { submit: 'declaration_declare', fields: [{ name: 'commentaire', label: 'Commentaire' }],
    submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK' } } });
  assert.equal(classOf(nodesOf(world, 'DeclForm').Form), 'app-form app-form-grid');
  assert.equal(classOf(nodesOf(world, 'DeclForm').Buttons), 'app-form-actions', 'the buttons in a bar at the end of the form');
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-title \{[^}]*var\(--app-font-size-2xl, 28px\)/);
  assert.match(css, /\.app-list \{[^}]*var\(--app-surface, var\(--ion-item-background, #fff\)\)/);
  assert.match(css, /\.app-empty-state \{/);
  // The value rule comes after the generic list note rule, which it must outrank (31/10 capture: 14px values).
  assert.ok(css.indexOf('.app-list ion-note {') < css.indexOf('.app-fields ion-note {'));
});

test('dashboard KPIs: an icon only when given, an accent color from the spec or the words of the label', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', dashboard: { kpis: [
    { label: 'Postes', field: 'compteurs.postes', icon: 'briefcase-outline', color: 'tertiary' }, { label: 'X', field: 'compteurs.retard', color: 'danger' },
    { label: 'Total', field: 'compteurs.total' }, { label: 'À jour', field: 'compteurs.aJour' }, { label: 'En retard', field: 'compteurs.late' },
    { label: 'À relancer', field: 'compteurs.relance', icon: 'none' }] } });
  const nodes = nodesOf(world, 'Dash');
  assert.equal(classOf(nodes.KpiPostes), 'app-kpi app-kpi-iconed app-accent-tertiary');
  assert.equal(nodes.KpiPostes.children[1].properties.IconName.value, 'briefcase-outline');
  assert.equal(classOf(nodes.KpiPostes.children[1]), 'app-kpi-icon');
  // A hand-made card is its label, its figure and a line of context: no icon unless the spec gives one (16/11).
  assert.equal(classOf(nodes.KpiRetard), 'app-kpi app-accent-danger');
  assert.equal(nodes.KpiRetard.children.filter(c => /#Icon$/.test(c.className)).length, 0);
  assert.equal(classOf(nodes.KpiTotal), 'app-kpi app-accent-primary');
  assert.equal(classOf(nodes.KpiAJour), 'app-kpi app-accent-success');
  assert.equal(classOf(nodes.KpiLate), 'app-kpi app-accent-danger');
  assert.equal(classOf(nodes.KpiRelance), 'app-kpi app-accent-warning', 'icon none: no icon');
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-kpis \.app-kpi-value \{ min-width: 0; font-size: min\(var\(--app-font-size-2xl, 28px\), 13cqi\); white-space: nowrap; \}/, 'a figure never breaks inside');
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Dash2', kind: 'dashboard', sequence: 'poste_list',
    dashboard: { kpis: [{ label: 'X', field: 'x', color: 'pink' }] } }), /kpis\[0\]\.color must be primary, secondary, tertiary, success, warning, danger, medium/);
});

test('a badge with labels and no colors gets the colors its status words say, colors still win', () => {
  const G = load(makeWorld());
  assert.deepEqual(plain(G.statusColors({ A_JOUR: 'À jour', RETARD: 'En retard', A_RELANCER: 'À relancer', INACTIF: 'Inactif', X: 'Zone 1', Y: 'Zone 2' })),
    { A_JOUR: 'success', RETARD: 'danger', A_RELANCER: 'warning', INACTIF: 'medium', X: 'primary', Y: 'tertiary' });
  assert.equal(G.statusColor('NC', 'Non conforme'), 'danger');
  assert.equal(G.statusColor('OVERDUE', 'Overdue'), 'danger');
  assert.equal(G.statusColor('AVAILABLE', 'Available'), 'success');
  assert.equal(G.statusColor('2', 'Pas à jour'), 'danger');
  assert.equal(G.statusColor('P', 'Pendiente'), '');
  assert.equal(G.statusColor('ON_LOAN', 'On loan'), 'primary', 'in use is information, not a warning');
  const world = makeWorld();
  const G2 = load(world);
  const out = G2.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list',
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun', badge: { field: 'statut', labels: { OK: 'Validé', KO: 'Refusé' } } } });
  assert.deepEqual(plain(out.badgeColors), { 'list.badge': { OK: 'success', KO: 'danger' } });
  assert.match(nodesOf(world, 'Plist').Attr_color.properties.attrValue.value, /p\?\.statut === 'OK' \? 'success' : p\?\.statut === 'KO' \? 'danger' : 'medium'/);
  const given = G2.ngxPageCreate({ project: 'App', name: 'Plist2', kind: 'list', sequence: 'poste_list',
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun', badge: { field: 'statut', labels: { OK: 'Validé' }, colors: { OK: 'tertiary' } } } });
  assert.equal(given.badgeColors, undefined);
});

test('a list with columns renders as a table: a header row, aligned cells with their label for the phone', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', subtitle: 'libelle',
    titleLabel: 'Poste', columns: [{ label: 'Service', field: 'service' }, { label: 'Échéance', field: 'dateEcheance', prefix: 'le ' }], badgeLabel: 'Statut',
    badge: { field: 'statut', labels: { A: 'À jour' } }, empty: 'Aucun', select: { field: 'id', actions: [{ label: 'Déclarer', page: 'Login' }] } } });
  const nodes = nodesOf(world, 'Plist');
  assert.equal(classOf(nodes.RecList), 'app-list app-table app-has-select');
  assert.equal(classOf(nodes.Head), 'app-table-head');
  assert.deepEqual(plain(nodes.HeadRow.children.slice(2).map(c => (c.children[1] ? c.children[1].properties.textValue.value : ''))), ['Poste', 'Service', 'Échéance', 'Statut']);
  assert.equal(classOf(nodes.Cells), 'app-row app-cols-4');
  assert.equal(nodes.Main.children[2].properties.textValue.value, "(p?.numeroPoste ?? '')");
  assert.equal(nodes.Second.children[1].properties.textValue.value, "(p?.libelle ?? '')");
  assert.equal(nodes.CDateEcheance.children[1].properties.attrValue.value, 'Échéance');
  assert.equal(nodes.StatusCell.children[2].name, 'Status');
  // The checkbox is the first cell of the grid and the header keeps its place: the columns align (31/10 capture).
  assert.deepEqual(plain(nodes.Cells.children.slice(1, 3).map(c => c.name)), ['Pick', 'Main']);
  assert.equal(nodes.HeadRow.children[1].name, 'HPick');
  assert.equal(nodes.Head.properties.Detail, undefined, 'no row click, no chevron to mirror');
  assert.equal(out.warnings.join(' ').indexOf('titleLabel'), -1);
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-cols-4 \{ grid-template-columns: minmax\(0, 2fr\) repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /\.app-has-select \.app-cols-4 \{ grid-template-columns: 24px minmax\(0, 2fr\)/);
  assert.match(css, /\.app-has-select ion-checkbox\.in-item \{ flex: 0 0 auto; width: auto;/, 'the checkbox no longer stretches over the row');
  // With a row click, the header mirrors the hidden chevron.
  G.ngxPageCreate({ project: 'App', name: 'Plist3', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', titleLabel: 'Poste',
    columns: [{ label: 'S', field: 'service' }], empty: 'Aucun', onItem: { page: 'Login', data: { id: 'id' } } } });
  assert.deepEqual(plain(nodesOf(world, 'Plist3').Head.properties.Detail), { mode: 'PLAIN', value: 'true' });
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Plist2', kind: 'list', sequence: 'poste_list',
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun', columns: [{ field: 'service' }] } }), /list\.columns\[0\] must be \{label, field/);
});

test('a menu page gets an icon for its kind, and a given icon loses the suffix the menu adds', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  assert.equal(world.ops.filter(op => op.name === 'Plist')[0].properties.icon, 'list');
  const out = G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', icon: 'stats-chart-outline',
    dashboard: { kpis: [{ label: 'A', field: 'a' }] } });
  assert.equal(world.ops.filter(op => op.name === 'Dash')[0].properties.icon, 'stats-chart');
  assert.match(out.warnings.join(' '), /icon stats-chart-outline: the menu adds -outline or -sharp itself, so the page icon is stats-chart\./);
  G.ngxPageCreate({ project: 'App', name: 'DeclForm', kind: 'form', form: { submit: 'declaration_declare', fields: [{ name: 'commentaire', label: 'C' }],
    submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK' } } });
  assert.equal(world.ops.filter(op => op.name === 'DeclForm')[0].properties.icon, undefined, 'a page out of the menu gets no icon');
});

test('a second page completes AppLayout with the rules of the classes it uses, once', () => {
  const world = makeWorld({ style: '.app-page { padding: 4px; }\n.app-error { color: red; }\n' });
  const G = load(world);
  const spec = { kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun', titleLabel: 'Poste', columns: [{ label: 'S', field: 'service' }] } };
  const out = G.ngxPageCreate(Object.assign({ project: 'App', name: 'Plist' }, spec));
  assert.match(out.style, /^AppLayout completed with .*\.app-list.*@media \(min-width: 768px\) \{ \.app-table-head/);
  assert.doesNotMatch(out.style, /\.app-kpi/);
  const again = G.ngxPageCreate(Object.assign({ project: 'App', name: 'Plist2' }, spec));
  assert.equal(again.style, 'AppLayout kept');
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.equal(css.split('@media (min-width: 768px)').length, 2);
});

// --- PCA run 3 frictions (F-P-16 to F-P-19) ------------------------------------------------------------

test('a table whose columns repeat the title, subtitle, note and status keeps one cell each, all with a header (F-P-16)', () => {
  const world = makeWorld();
  const G = load(world);
  const labels = { A: 'À jour', R: 'En retard' };
  const out = G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', subtitle: 'libelle',
    note: 'dateEcheance', empty: 'Aucun', badge: { field: 'statut', labels },
    columns: [{ label: 'Numéro', field: 'numeroPoste' }, { label: 'Libellé', field: 'libelle' }, { label: 'Service', field: 'service' },
      { label: 'Échéance', field: 'dateEcheance' }, { label: 'Statut', field: 'statutLibelle' }] } });
  const nodes = nodesOf(world, 'Plist');
  const heads = nodes.HeadRow.children.slice(1).map(c => c.children[1].properties.textValue.value);
  assert.deepEqual(plain(heads), ['Numéro', 'Service', 'Échéance', 'Statut'], 'the title column takes the label of its repeated column, no English "Name"');
  assert.equal(classOf(nodes.Cells), 'app-row app-cols-4');
  assert.deepEqual(plain(nodes.Cells.children.slice(1).map(c => c.name)), ['Main', 'CService', 'CDateEcheance', 'StatusCell']);
  assert.equal(nodes.StatusCell.children[2].name, 'Status', 'the status column shows the badge');
  assert.equal(nodes.NoteCell, undefined, 'the note is the Échéance column');
  assert.match(out.warnings.join(' '), /columns\[0\] numeroPoste is the title, shown in the title column; columns\[1\] libelle is the subtitle.*columns\[4\] statutLibelle shows the badge statut/);
  assert.doesNotMatch(out.warnings.join(' '), /titleLabel "Name"/);
  // A note and a badge without column nor label go in the title cell: no column without header.
  G.ngxPageCreate({ project: 'App', name: 'Plist2', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', titleLabel: 'Poste',
    note: 'dateEcheance', badge: { field: 'statut', labels }, empty: 'Aucun', columns: [{ label: 'Service', field: 'service' }] } });
  const n2 = nodesOf(world, 'Plist2');
  assert.deepEqual(plain(n2.Main.children.slice(2).map(c => c.name)), ['Text', 'Status', 'NoteSub']);
  assert.deepEqual(plain(n2.HeadRow.children.slice(1).map(c => c.children[1].properties.textValue.value)), ['Poste', 'Service']);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Plist3', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun',
    columns: [{ label: 'Service', field: 'service' }] } }), /list\.titleLabel is required with columns: the header of the title column, in the app's language/);
  const many = Array.from({ length: 8 }, (_, i) => ({ label: 'C' + i, field: 'f' + i }));
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Plist4', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', titleLabel: 'Poste',
    empty: 'Aucun', columns: many, grid: false } }), /list\.columns: 9 cells in a row \(the title column and 8 others\): a table shows 8 at most.*or give grid true for the AG Grid/);
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-cell \{ min-width: 0; overflow-wrap: break-word; \}/, 'no letter-by-letter wrap');
});

test('a select whose options the page sequence must return says so, and the page shows when they are missing (F-P-17)', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'PosteForm', kind: 'form', sequence: 'poste_list', form: { submit: 'declaration_declare',
    submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK' },
    fields: [{ name: 'source', label: 'RPCA', type: 'select', optionsFrom: { items: 'rpcas', value: 'id', label: 'nom', empty: 'Aucun RPCA à choisir.' } },
      { name: 'commentaire', label: 'Commentaire' }] } });
  assert.match(out.warnings.join(' '), /form\.fields\[0\]\.optionsFrom: the options are local\?\.data\?\.rpcas, so the answer of poste_list must hold data\.rpcas \(check it with requestable-execute\); without it the select stays empty and the page shows "Aucun RPCA à choisir\."/);
  const form = nodesOf(world, 'PosteForm').Form;
  assert.deepEqual(plain(form.children.slice(1, 4).map(c => c.name)), ['FiSource', 'IfSourceNoOption', 'FiCommentaire']);
  const notice = form.children[2];
  assert.equal(notice.properties.directiveExpression, 'local?.loading === false && !(local?.data?.rpcas?.length)');
  assert.equal(notice.children[0].children[1].properties.textValue.value, 'Aucun RPCA à choisir.');
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'NoSeqForm', kind: 'form', form: { submit: 'declaration_declare', submitLabel: 'OK', cancelLabel: 'Annuler',
    success: { message: 'OK' }, fields: [{ name: 'source', label: 'RPCA', type: 'select', optionsFrom: { items: 'rpcas' } }] } }),
  /form\.fields\[0\]\.optionsFrom reads the page data, but the page has no sequence: give sequence, the business sequence whose answer holds data\.rpcas/);
});

test('a badge on a row without its field is hidden, not an empty pill (F-P-18)', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', dashboard: { kpis: [{ label: 'A', field: 'a' }],
    sections: [{ heading: 'À relancer', items: 'aRelancer', item: 'p', title: 'numeroPoste', badge: { field: 'statut', labels: { A: 'À jour' } }, empty: 'Aucun' }] } });
  const hidden = nodesOf(world, 'Dash').Status.children.filter(c => c.name === 'Attr_hidden')[0];
  assert.deepEqual(plain(hidden.properties), { attrName: '[hidden]', attrValue: { mode: 'SCRIPT', value: "(p?.statut ?? '') === ''" } });
});

test('list, KPI and option paths are read in the data of the answer, whatever base they are written from (F-P-19)', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', dashboard: {
    kpis: [{ label: 'Postes', field: 'data.compteurs.postes' }, { label: 'Actifs', field: 'compteurs.actifs' }],
    sections: [{ heading: 'Liste', items: 'out.data.items', item: 'p', title: 'numeroPoste', empty: 'Aucun' }, { heading: 'Job', record: 'local?.data?.job', fields: [{ label: 'Date', field: 'date' }] }] } });
  const nodes = nodesOf(world, 'Dash');
  // A KPI is shown with the grouping of the user's language (1458500 -> 1 458 500), a text as it is.
  assert.match(nodes.Value.children[1].properties.textValue.value, /^\(\(\(local\?\.data\?\.compteurs\?\.postes \?\? 0\)\) == null .*\.toLocaleString\('en', \{maximumFractionDigits: 2\}\)\)$/);
  assert.deepEqual(plain(nodes.S1ForEach.properties.directiveSource), { mode: 'SOURCE', local: 'data.items' });
  assert.equal(nodes.S2IfRecord.properties.directiveExpression, 'local?.data?.job');
  assert.deepEqual(plain(out.bindings), { 'dashboard.kpis[0].field': 'local?.data?.compteurs?.postes', 'dashboard.kpis[1].field': 'local?.data?.compteurs?.actifs',
    'dashboard.sections[0].items': 'local?.data?.items', 'dashboard.sections[1].record': 'local?.data?.job' });
  assert.match(out.warnings.join(' '), /dashboard\.kpis\[0\]\.field "data\.compteurs\.postes": the paths are read in the data of the answer of poste_list, so "compteurs\.postes" \(local\?\.data\?\.compteurs\?\.postes\)/);
  const list = G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { items: 'data.items', item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  assert.deepEqual(plain(nodesOf(world, 'Plist').RecForEach.properties.directiveSource), { mode: 'SOURCE', local: 'data.items' });
  assert.equal(list.bindings['list.items'], 'local?.data?.items');
});

// --- grid lists: the AG Grid of lib_ExtendedComponents_ui_ngx ------------------------------------

// A marketplace where the grid library can be imported (or fails to), and the library project it loads.
function withGridLibrary(world, opts) {
  const o = opts || {};
  const calls = { imported: [], referenced: [] };
  const lib = bean('lib_ExtendedComponents_ui_ngx', 'com.twinsoft.convertigo.beans.core.Project');
  const libApp = bean('Application', 'x.ApplicationComponent', bean('MobileApplication', 'x.MobileApplication', lib));
  lib.getMobileApplication = () => ({ getApplicationComponent: () => libApp });
  bean('agGrid', 'com.twinsoft.convertigo.beans.ngx.components.UISharedRegularComponent', libApp);
  let loaded = !!o.loaded;
  world.marketplace = {
    importLibrary: args => {
      calls.imported.push(args.project);
      if (o.importFails) {
        return { status: 'failed', importMessage: 'network unreachable' };
      }
      loaded = true;
      return { status: 'ready', projectUrl: args.project + '=https://example/archive.zip' };
    },
    resolveProject: name => (name === 'lib_ExtendedComponents_ui_ngx' && loaded ? lib : null),
    getProjectReferenceMap: () => ({ lower: o.referenced ? { lib_extendedcomponents_ui_ngx: { referenceName: 'lib_ExtendedComponents_ui_ngx' } } : {} }),
    addReference: (target, library) => { calls.referenced.push(target + '->' + library); return { referenceAdded: true, referenceName: library, warnings: [] }; },
    removeReference: (target, name) => { world.removedRefs = (world.removedRefs || []).concat([target + '->' + name]); return { removed: true }; }
  };
  if (o.referenced) {
    loaded = true;
  }
  return calls;
}

const gridList = extra => Object.assign({ item: 'p', title: 'numeroPoste', titleLabel: 'Poste', subtitle: 'libelle', subtitleLabel: 'Libellé',
  columns: [{ label: 'Service', field: 'service' }, { label: 'Échéance', field: 'p.dateEcheance', prefix: 'le ' }, { label: 'RPCA', field: 'rpca.nom' }],
  badgeLabel: 'Statut', badge: { field: 'statut', labels: { A_JOUR: 'À jour', EN_RETARD: 'En retard' } }, empty: 'Aucun poste' }, extra || {});

test('a sign-in form calls its sequence with noAutoLogin, another form does not (convertigo-authentication)', () => {
  const world = makeWorld();
  const signIn = bean('auth_signin', JAVA['sequences.GenericSequence'], world.project);
  ['email', 'password'].forEach(v => bean(v, JAVA['variables.RequestableVariable'], signIn));
  bean('SetUser', 'com.twinsoft.convertigo.beans.steps.SetAuthenticatedUserStep', signIn);
  const G = load(world);
  const submitOf = name => {
    let call = null;
    walk(world.ops.filter(op => op.type === 'create' && op.name === 'EventonSubmit').pop(), n => { if (n.name === 'Submit') call = n; });
    return call;
  };
  G.ngxPageCreate({ project: 'App', name: 'SignIn', kind: 'form', root: true, form: { submit: 'auth_signin', submitLabel: 'Sign in', cancel: false,
    success: { message: 'Welcome', page: 'Login', kind: 'root' }, fields: [{ name: 'email', label: 'Email', type: 'email' }, { name: 'password', label: 'Password', type: 'password' }] } });
  assert.deepEqual(plain(submitOf().properties.noAutoLogin), { mode: 'PLAIN', value: 'true' });
  G.ngxPageCreate({ project: 'App', name: 'Declare', kind: 'form', form: { submit: 'declaration_declare', submitLabel: 'OK', cancel: false,
    success: { message: 'OK' }, fields: [{ name: 'commentaire', label: 'Note' }] } });
  assert.equal(submitOf().properties.noAutoLogin, undefined);
});

test('a grid page that fails after its library was referenced removes the reference again (PipelineCrm 12/11)', () => {
  let world = makeWorld();
  withGridLibrary(world);
  world.failOn = 'Postes';
  assert.throws(() => load(world).ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list', list: gridList({ grid: true }) }),
    /creating Postes under App\.Application\.NgxApp failed/);
  assert.deepEqual(plain(world.removedRefs), ['App->lib_ExtendedComponents_ui_ngx']);
  // A library the app referenced before stays referenced; a page created keeps its reference.
  world = makeWorld();
  withGridLibrary(world, { referenced: true });
  world.failOn = 'Postes';
  assert.throws(() => load(world).ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list', list: gridList({ grid: true }) }));
  assert.equal(world.removedRefs, undefined);
  world = makeWorld();
  withGridLibrary(world);
  load(world).ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list', list: gridList({ grid: true }) });
  assert.equal(world.removedRefs, undefined);
});

test('a list asked as a grid uses the AG Grid of lib_ExtendedComponents_ui_ngx, imported and referenced when missing', () => {
  const world = makeWorld();
  const calls = withGridLibrary(world);
  world.reloadAnswer = 'App was reloaded so that the Mobile Builder writes the library components its pages now use (lib_ExtendedComponents_ui_ngx.agGrid).';
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list', authRedirect: 'Login',
    list: gridList({ grid: { csv: true, pageSize: 50 }, onItem: { page: 'Login', data: { id: 'id' } } }) });
  // After the page is saved, the app is reloaded when its build lacks the grid: the Mobile Builder writes a library's
  // shared component only when the app loads.
  assert.deepEqual(plain(calls), { imported: ['lib_ExtendedComponents_ui_ngx'], referenced: ['App->lib_ExtendedComponents_ui_ngx'] });
  assert.deepEqual(plain(world.reloads), ['App {"sharedcomponent":"lib_ExtendedComponents_ui_ngx.MobileApplication.Application.agGrid"}']);
  assert.match(out.warnings.join(' '), /App was reloaded so that the Mobile Builder writes the library components its pages now use/);
  assert.deepEqual(plain(out.library), { name: 'lib_ExtendedComponents_ui_ngx', status: 'imported and referenced',
    sharedComponent: 'lib_ExtendedComponents_ui_ngx.MobileApplication.Application.agGrid' });
  assert.match(out.listRendering[0], /^list: AG Grid of lib_ExtendedComponents_ui_ngx \(grid asked\)/);
  assert.match(out.listRendering[0], /in the dev viewer only, the library's CSV button logs an NG0100 .* absent from a production build/,
    'the agent does not chase a library defect in its page');
  const nodes = nodesOf(world, 'Postes');
  assert.equal(nodes.RecList, undefined, 'no native list');
  assert.equal(classOf(nodes.RecGridBox), 'app-grid app-grid-clickable');
  assert.equal(nodes.RecIfRows.properties.directiveExpression, '!!(local?.data?.items?.length)');
  const use = nodes.RecGrid;
  assert.equal(use.className, 'ngx.components.UIUseShared#UIUseShared');
  assert.equal(use.properties.sharedcomponent, 'lib_ExtendedComponents_ui_ngx.MobileApplication.Application.agGrid');
  const v = {};
  use.children.forEach(c => { v[c.name] = c.properties.varValue || c; });
  assert.deepEqual(plain(v.columnDefs), { mode: 'SOURCE', local: 'gridRecColumns' });
  assert.deepEqual(plain(v.rowData), { mode: 'SOURCE', local: 'data.items' });
  assert.equal(v.defaultColDef.value, '{sortable: true, filter: true, resizable: true, editable: false, flex: 1, minWidth: 120}', 'read only: the library default edits cells');
  assert.equal(v.paginationPageSize.value, '50');
  assert.equal(v.showCsvDownload.value, 'true');
  assert.equal(v.showXlsxDownload, undefined);
  assert.equal(v.localeText.value, "this.translate?.currentLang || 'en'", "the grid's texts follow the app language");
  assert.equal(v.class.value, "'ag-theme-quartz'");
  // The row click opens the row with its field, read on the grid event.
  assert.deepEqual(plain(v.EventRowClicked.properties), { eventName: 'RowClicked', attrName: '(RowClicked)' });
  assert.equal(v.EventRowClicked.children[0].properties.data.value, '{id: event?.data?.id}');
  // The columns, set at page enter: labels shown and filtered by, the prefix, the nested field, the badge pill.
  const init = world.ops.filter(op => op.name === 'Postes')[0].children.filter(c => c.name === 'PageEvent')[0].children
    .filter(c => c.name === 'InitGridRecColumns')[0];
  const cols = init.properties.Value.value;
  assert.match(cols, /^\(\(\) => \{ const cmp = \(a: any, b: any\) => String\(a \?\? ''\)\.localeCompare\(String\(b \?\? ''\), undefined, \{numeric: true, sensitivity: 'base'\}\); return \[/,
    'numbers sent as text and codes sort by value');
  assert.match(cols, /return \[\{headerName: 'Poste', field: 'numeroPoste', comparator: cmp, minWidth: 140\}, \{headerName: 'Libellé', field: 'libelle', comparator: cmp, flex: 2, minWidth: 200\}/);
  // A date column shows the date in the app's language, its prefix kept.
  assert.match(cols, /\{headerName: 'Échéance', field: 'dateEcheance', valueFormatter: \(p: any\) => 'le ' \+ \(\(v: any, k\?: string\) => \{[^}]*\}[^]*?\)\(p\.value, 'date'\) \+ '', comparator: cmp\}/);
  assert.match(cols, /field: 'rpca\.nom'/);
  assert.match(cols, /headerName: 'Statut', field: 'statut', valueFormatter: \(p: any\) => \(\{'A_JOUR': 'À jour', 'EN_RETARD': 'En retard'\} as any\)\[p\.value\]/);
  assert.match(cols, /filterValueGetter: \(p: any\) => \(\{'A_JOUR': 'À jour'.*\[p\.data\?\.statut\] \?\? p\.data\?\.statut/);
  assert.match(cols, /cellRenderer: \(p: any\) => \{ const c = \(\{'A_JOUR': 'success', 'EN_RETARD': 'danger'\} as any\)\[p\.value\] \|\| 'medium';/);
  assert.equal(nodes.RecIfEmpty.children[0].name, 'EmptyState', 'the empty state stays');
  // The grid reads the AppTheme tokens: light and dark follow the app.
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-grid \.ag-theme-quartz \{ --ag-font-family: var\(--ion-font-family, inherit\);/);
  assert.match(css, /--ag-background-color: var\(--app-surface, var\(--ion-item-background, #fff\)\)/);
  assert.match(css, /--ag-active-color: var\(--ion-color-primary, #2563eb\)/);
  assert.match(css, /--ag-wrapper-border-radius: var\(--app-radius-lg, 12px\)/);
  assert.match(css, /\.app-grid-clickable \.ag-row \{ cursor: pointer; \}/);
});

test('a list of five cells or more gets the grid without asking; a referenced library is not imported again', () => {
  const world = makeWorld();
  const calls = withGridLibrary(world, { referenced: true });
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list', list: gridList() });
  assert.deepEqual(plain(calls), { imported: [], referenced: [] });
  assert.equal(world.reloads.length, 1, 'a referenced library may still lack the component in the build: the helper checks');
  assert.equal(out.library.status, 'referenced');
  assert.match(out.listRendering[0], /\(5 cells\): sorting, filtering and paging in the grid/);
  assert.ok(nodesOf(world, 'Postes').RecGrid);
});

test('an automatic grid falls back to the native table when the library cannot be had; an asked one refuses the page', () => {
  const world = makeWorld();
  withGridLibrary(world, { importFails: true });
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list', list: gridList() });
  const nodes = nodesOf(world, 'Postes');
  assert.ok(nodes.RecList && !nodes.RecGrid && !nodes.RecGridBox, 'the native table');
  assert.equal(classOf(nodes.RecList), 'app-list app-table');
  assert.match(out.warnings.join(' '), /built as a native table: lib_ExtendedComponents_ui_ngx could not be imported from the marketplace \(network unreachable\)/);
  const events = world.ops.filter(op => op.name === 'Postes')[0].children.filter(c => c.name === 'PageEvent')[0].children.map(c => c.name);
  assert.ok(!events.includes('InitGridRecColumns'), 'no grid columns local');
  assert.equal(out.library, undefined);
  const before = world.ops.length;
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Postes2', kind: 'list', sequence: 'poste_list', list: gridList({ grid: true }) }),
    /list\.grid: lib_ExtendedComponents_ui_ngx could not be imported.*Give grid:false for a native table/);
  assert.equal(world.ops.length, before, 'nothing created');
});

test('a native table where a grid fits names the library; grid false keeps the native table without a word', () => {
  const world = makeWorld();
  const calls = withGridLibrary(world);
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Small', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', titleLabel: 'Poste',
    columns: [{ label: 'Service', field: 'service' }], empty: 'Aucun' } });
  assert.match(out.listRendering[0], /^list: native table\. The AG Grid of lib_ExtendedComponents_ui_ngx \(marketplace library, a standard Convertigo component\)/);
  assert.match(out.listRendering[0], /list\.grid true/);
  const off = G.ngxPageCreate({ project: 'App', name: 'Wide', kind: 'list', sequence: 'poste_list', list: gridList({ grid: false }) });
  assert.equal(off.listRendering, undefined);
  assert.ok(nodesOf(world, 'Wide').RecList);
  const plainList = G.ngxPageCreate({ project: 'App', name: 'Cards', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  assert.equal(plainList.listRendering, undefined, 'a list without columns is not a table');
  assert.deepEqual(plain(calls.imported), []);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Bad', kind: 'list', sequence: 'poste_list', list: gridList({ grid: 'yes' }) }),
    /list\.grid must be true, false or \{pageSize, csv, xlsx, locale\}/);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Bad2', kind: 'list', sequence: 'poste_list', list: gridList({ grid: { pageSize: 0, locale: 'french' } }) }),
    /grid\.pageSize must be an integer from 1 to 500[\s\S]*grid\.locale must be a language code/);
});

test('a grid list keeps the multiple selection: checkboxes on the first column and the selection actions', () => {
  const world = makeWorld();
  withGridLibrary(world, { referenced: true });
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list',
    list: gridList({ grid: { locale: 'fr' }, select: { field: 'id', actions: [{ label: 'Déclarer', page: 'Login', data: { ids: 'selection' } }] } }) });
  const nodes = nodesOf(world, 'Postes');
  const v = {};
  nodes.RecGrid.children.forEach(c => { v[c.name] = c.properties.varValue || c; });
  assert.equal(v.rowSelection.value, "'multiple'");
  assert.equal(v.suppressRowClickSelection.value, 'true');
  assert.equal(v.localeText.value, "'fr'");
  assert.equal(v.EventSelectionChanged.children[0].properties.Value.value, "(event?.api?.getSelectedRows?.() || []).map((r: any) => '' + r?.id)");
  assert.ok(nodes.RecSelectionActions, 'the selection actions below the grid');
  const init = world.ops.filter(op => op.name === 'Postes')[0].children.filter(c => c.name === 'PageEvent')[0].children;
  assert.match(init.filter(c => c.name === 'InitGridRecColumns')[0].properties.Value.value, /minWidth: 140, checkboxSelection: true, headerCheckboxSelection: true\}/);
  assert.ok(init.some(c => c.name === 'InitSelected'));
});

test('a grid shows the columns of the table analysis: no repeated title, subtitle or status, headers from the repeated columns', () => {
  const world = makeWorld();
  withGridLibrary(world, { referenced: true });
  const G = load(world);
  const labels = { A: 'À jour', R: 'En retard' };
  const out = G.ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list', locale: 'fr', list: { item: 'p', title: 'numeroPoste', subtitle: 'libelle',
    note: 'dateEcheance', empty: 'Aucun', badge: { field: 'statut', labels }, grid: true,
    columns: [{ label: 'Numéro', field: 'numeroPoste' }, { label: 'Libellé', field: 'libelle' }, { label: 'Service', field: 'service' },
      { label: 'Échéance', field: 'dateEcheance' }, { label: 'Statut', field: 'statutLibelle' }] } });
  const init = world.ops.filter(op => op.name === 'Postes')[0].children.filter(c => c.name === 'PageEvent')[0].children
    .filter(c => c.name === 'InitGridRecColumns')[0];
  const headers = [...init.properties.Value.value.matchAll(/headerName: '([^']*)', field: '([^']*)'/g)].map(m => m[1] + '=' + m[2]);
  assert.deepEqual(headers, ['Numéro=numeroPoste', 'Libellé=libelle', 'Service=service', 'Échéance=dateEcheance', 'Statut=statut'],
    'one column each, the status column shows the badge field, no English header');
  assert.match(init.properties.Value.value, /headerName: 'Statut', field: 'statut'.*cellRenderer/);
  assert.doesNotMatch(out.warnings.join(' '), /English default texts/);
  assert.match(out.listRendering[0], /\(grid asked\)/);
  // A grid without columns needs the header of its title column too.
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Cards', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun', grid: true } }),
    /list\.titleLabel is required with a grid: the header of the title column, in the app's language/);
});

test('a list wider than a native table gets the grid; without the library it is refused rather than misaligned', () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ label: 'C' + i, field: 'f' + i }));
  const spec = { item: 'p', title: 'numeroPoste', titleLabel: 'Poste', empty: 'Aucun', columns: many };
  const world = makeWorld();
  withGridLibrary(world, { referenced: true });
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Wide', kind: 'list', sequence: 'poste_list', list: spec });
  assert.match(out.listRendering[0], /\(9 cells\)/);
  assert.doesNotMatch(out.warnings.join(' '), /cells in a row/);
  const off = makeWorld();
  withGridLibrary(off, { importFails: true });
  const G2 = load(off);
  const before = off.ops.length;
  assert.throws(() => G2.ngxPageCreate({ project: 'App', name: 'Wide', kind: 'list', sequence: 'poste_list', list: spec }),
    /list\.columns: 9 cells in a row: a native table shows 8 at most on a wide screen and the AG Grid cannot be had: lib_ExtendedComponents_ui_ngx could not be imported/);
  assert.equal(off.ops.length, before, 'nothing created');
});

// --- logout page --------------------------------------------------------------------------------

test('a logout page sits in the menu, ends the session with noAutoLogin, then opens the login page as root', () => {
  const world = makeWorld();
  const logout = find(world.project, 'App.auth_logout');
  bean('logout', 'com.twinsoft.convertigo.beans.steps.SimpleStep', logout).getExpression = () => 'context.removeAuthenticatedUser();';
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Deconnexion', kind: 'logout', title: 'Se déconnecter', sequence: 'auth_logout',
    logout: { page: 'Login', message: 'Déconnexion en cours…' } });
  const op = world.ops.filter(o => o.type === 'create' && o.name === 'Deconnexion')[0];
  assert.equal(op.properties.inAutoMenu, true, 'in the menu: a way out from every page');
  assert.equal(op.properties.icon, 'log-out');
  assert.match(op.properties.comment, /^Logout page "Se déconnecter": ends the session with App\.auth_logout \(noAutoLogin\), then opens Login\./);
  const nodes = nodesOf(world, 'Deconnexion');
  assert.equal(nodes.SigningOut.children[1].properties.textValue.value, 'Déconnexion en cours…');
  const events = op.children.filter(c => c.name === 'PageEvent')[0].children;
  const call = events[events.length - 1];
  assert.equal(call.name, 'Logout');
  assert.deepEqual(plain(call.properties), { requestable: { mode: 'PLAIN', value: 'App.auth_logout' }, noAutoLogin: { mode: 'PLAIN', value: 'true' },
    cacheTtl: { mode: 'PLAIN', value: '0' } }, 'without noAutoLogin the SDK replays the last login at once');
  assert.deepEqual(plain(call.children.map(c => c.name)), ['ForgetUser', 'IfKo', 'ToLogin'], 'the signed-in user is forgotten first');
  assert.equal(call.children[1].children[0].properties.message.value, "stack['Logout'].out?.errors?.[0]?.message || 'Error'");
  assert.deepEqual(plain(call.children[2].properties.page), { mode: 'PLAIN', value: 'Login' });
  assert.match(call.children[2].className, /RootPageAction$/);
  assert.match(call.children[0].properties.Value.value, /localStorage\.removeItem\('app-user'\)/);
  assert.ok(!events.some(c => c.name === 'Load' || c.name === 'Loaded'), 'no data call');
  assert.deepEqual(plain(out.calls), ['App.auth_logout at page enter (noAutoLogin), then Login as root']);
  assert.doesNotMatch(out.warnings.join(' '), /does not end the session|English default/);
});

test('a logout page needs the logout sequence and the login page; a sequence that does not end the session is named', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Sortie', kind: 'logout', title: 'Quitter', sequence: 'auth_logout', authRedirect: 'Login' });
  assert.match(out.warnings.join(' '), /sequence auth_logout does not end the session: no RemoveAuthenticatedUserStep, RemoveSessionStep or context\.removeAuthenticatedUser\(\)/);
  assert.match(out.warnings.join(' '), /English default texts were used for logout\.message "Signing out\.\.\."/);
  const events = world.ops.filter(o => o.type === 'create' && o.name === 'Sortie')[0].children.filter(c => c.name === 'PageEvent')[0].children;
  assert.deepEqual(plain(events[events.length - 1].children.find(c => c.name === 'ToLogin').properties.page), { mode: 'PLAIN', value: 'Login' }, 'authRedirect gives the login page');
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Sortie2', kind: 'logout', title: 'Quitter' }),
    /sequence is required for a logout page: the business sequence that ends the session \(business-sequence-create with session:\{logout:true\}\)[\s\S]*logout\.page is required/);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Sortie3', kind: 'logout', sequence: 'auth_logout', logout: { page: 'Sortie3' } }),
    /logout\.page must be the login page, not the logout page itself/);
});

test('a logout sequence that calls the one ending the session is recognized', () => {
  const world = makeWorld();
  const core = bean('session_end', JAVA['sequences.GenericSequence'], world.project);
  bean('RemoveUser', 'com.twinsoft.convertigo.beans.steps.RemoveAuthenticatedUserStep', core);
  const wrapper = find(world.project, 'App.auth_logout');
  bean('callEnd', 'com.twinsoft.convertigo.beans.steps.SequenceStep', wrapper).getSourceSequence = () => 'App.session_end';
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Sortie', kind: 'logout', title: 'Quitter', sequence: 'auth_logout', logout: { page: 'Login', message: 'Au revoir' } });
  assert.doesNotMatch(out.warnings.join(' '), /does not end the session/);
});

test('a menu page created after the logout page goes before it: the way out stays the last menu entry', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Sortie', kind: 'logout', title: 'Se déconnecter', sequence: 'auth_logout', logout: { page: 'Login', message: 'Au revoir' } });
  G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', title: 'Postes', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  G.ngxPageCreate({ project: 'App', name: 'PosteForm', kind: 'form', sequence: 'poste_list', form: { submit: 'declaration_declare', submitLabel: 'OK', cancelLabel: 'Annuler',
    success: { message: 'OK' }, fields: [{ name: 'commentaire', label: 'Commentaire' }] } });
  const pages = find(world.project, 'App.Application.NgxApp').children.filter(c => /PageComponent/.test(c.javaClass)).map(c => c.name);
  assert.deepEqual(pages.slice(-4), ['Plist', 'Sortie', 'PosteForm', 'NotFound'], 'the menu page before the logout page; a page out of the menu goes before the fallback route');
  const op = world.ops.filter(o => o.type === 'create' && o.name === 'Plist')[0];
  assert.deepEqual([op.mode, op.related], ['before', 'App.Application.NgxApp.Sortie']);
  // In the engine's memory the action's beanData is {name, properties: {noAutoLogin: {mode, value}}}.
  const logoutCall = find(world.project, 'App.Application.NgxApp.Sortie.PageEvent.Logout');
  logoutCall.getBeanData = () => JSON.stringify({ name: 'CallSequenceAction', properties: { requestable: { mode: 'plain', value: 'App.auth_logout' },
    noAutoLogin: { mode: 'plain', value: true } } });
  G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', title: 'Bord', sequence: 'poste_list', dashboard: { kpis: [{ label: 'A', field: 'a' }] } });
  const after = find(world.project, 'App.Application.NgxApp').children.filter(c => /PageComponent/.test(c.javaClass)).map(c => c.name);
  assert.deepEqual(after.slice(-5), ['Plist', 'Dash', 'Sortie', 'PosteForm', 'NotFound']);
});

test('an unknown URL opens the home page: a ** page kept last, following the home page given (PipelineCrm3 13/11)', () => {
  const world = makeWorld();
  world.appComp.children.find(c => c.name === 'Login').isRoot = true;
  const G = load(world);
  const pagesOf = () => find(world.project, 'App.Application.NgxApp').children.filter(c => /PageComponent/.test(c.javaClass)).map(c => c.name);
  const goHome = () => JSON.parse(find(world.project, 'App.Application.NgxApp.NotFound.PageEvent.GoHome').getBeanData());
  // First page, no home given: the fallback opens the entry page.
  let out = G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', title: 'Postes', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste' } });
  assert.equal(out.fallbackRoute, 'NotFound (route **): an unknown URL opens Login as root. Keep it the last page.');
  const fallback = creates(world, 'ngx.components.PageComponent#PageComponent').filter(op => op.name === 'NotFound')[0];
  assert.equal(fallback.properties.segment, '**');
  assert.equal(fallback.properties.inAutoMenu, false);
  assert.match(fallback.properties.comment, /^Fallback route: an unknown URL opens Login as root/);
  assert.equal(goHome().ionBean, 'RootPageAction');
  assert.equal(goHome().page, 'plain:Login');
  assert.equal(JSON.stringify(fallback).match(/"viewEvent":"pageWillEnter"/g).length, 1, 'redirects on deep links too');
  // The next pages go before it, and a home page given becomes its target.
  out = G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', title: 'Bord', sequence: 'poste_list', home: 'Dash', dashboard: { kpis: [{ label: 'A', field: 'a' }] } });
  assert.deepEqual(pagesOf().slice(-3), ['Plist', 'Dash', 'NotFound']);
  assert.equal(out.fallbackRoute, 'NotFound (route **): an unknown URL now opens Dash as root (it opened Login).');
  assert.equal(goHome().page, 'plain:Dash');
  assert.match(find(world.project, 'App.Application.NgxApp.NotFound').props.comment, /opens Dash as root/);
  // No home given: the target is kept. A page added after it by another tool: it is moved back last.
  bean('Extra', 'x.PageComponent', world.appComp, { segment: 'extra' });
  out = G.ngxPageCreate({ project: 'App', name: 'Info', kind: 'detail', heading: 'Info' });
  assert.deepEqual(pagesOf().slice(-4), ['Dash', 'Info', 'Extra', 'NotFound']);
  assert.match(out.fallbackRoute, /^NotFound \(route \*\*\): an unknown URL opens Dash as root\. It was moved back to the last page/);
  assert.equal(creates(world, 'ngx.components.PageComponent#PageComponent').filter(op => op.name === 'NotFound').length, 1, 'one fallback page');
  // Another ** page is refused.
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Lost', kind: 'detail', heading: 'Lost', segment: '**' }), /segment \*\*: NotFound is already the route of an unknown URL/);
  // An app's own ** page is kept as it is.
  const own = makeWorld();
  own.appComp.children.find(c => c.name === 'Login').isRoot = true;
  bean('Oops', 'x.PageComponent', own.appComp, { segment: '**', comment: 'Our page' });
  out = load(own).ngxPageCreate({ project: 'App', name: 'Info', kind: 'detail', heading: 'Info', home: 'Login' });
  assert.equal(out.fallbackRoute, "Oops (route **, the app's own page) answers an unknown URL.");
  assert.equal(creates(own, 'ngx.components.PageComponent#PageComponent').filter(op => op.name === 'NotFound').length, 0);
  assert.deepEqual(own.appComp.children.filter(c => /PageComponent/.test(c.javaClass)).map(c => c.name).slice(-2), ['Info', 'Oops']);
});

test('a bare name in the data or vars of a page action reads the page param or local, else is refused (TS2304, CRM 12/11)', () => {
  const world = makeWorld();
  const out = load(world).ngxPageCreate({ project: 'App', name: 'CompanyDetail', title: 'Company', kind: 'detail', params: ['id'],
    actions: [{ label: 'Edit', page: 'CompanyForm', kind: 'push', data: { id: 'id' } },
      { label: 'Deals', page: 'Deals', kind: 'push', data: { companyId: 'id', archived: 'false', name: "'x'" } }] });
  assert.equal(out.status, 'ok');
  const tree = JSON.stringify(creates(world));
  assert.match(tree, /\{id: c8oPage\.local\.id\}/, 'the param, not a bare id');
  assert.match(tree, /\{companyId: c8oPage\.local\.id, archived: false, name: 'x'\}/, 'literals and expressions unchanged');
  assert.doesNotMatch(tree, /\{id: id\}/);
  assert.throws(() => load(makeWorld()).ngxPageCreate({ project: 'App', name: 'CompanyDetail2', title: 'C', kind: 'detail', params: ['id'],
    actions: [{ label: 'Edit', page: 'CompanyForm', data: { id: 'companyId' } }] }),
    /actions\[0\]\.data\.id: companyId is not a param or a local of this page\. Give a TypeScript expression: c8oPage\.local\.<name> \([^)]*\bid\b[^)]*\)/);
  // the vars of a called sequence too
  const world2 = makeWorld();
  load(world2).ngxPageCreate({ project: 'App', name: 'Welcome2', title: 'S', kind: 'detail', params: ['profile'],
    actions: [{ label: 'Admin', sequence: 'auth_loginDemo', vars: { profile: 'profile' }, page: 'Login', kind: 'root' }] });
  assert.match(JSON.stringify(creates(world2)), /"name":"profile".{0,200}c8oPage\.local\.profile/);
});

// --- what the called sequence answers (PipelineCrm 12/11: a list page on an upsert-crud facade showed "Error") -------------

function crmWorld() {
  const world = makeWorld();
  crudFacade(world.project, 'crm_list_deals', 'list', ['search']);
  crudFacade(world.project, 'crm_read_deal', 'read', ['id']);
  crudFacade(world.project, 'crm_create_deal', 'create', ['name']);
  crudFacade(world.project, 'crm_delete_deal', 'delete', ['id']);
  return world;
}
const pageNodes = (world, pageName) => {
  const nodes = {};
  walk(world.ops.filter(op => op.type === 'create' && op.name === pageName)[0], n => { if (n.name) nodes[n.name] = n; });
  world.ops.filter(op => op.type === 'create' && op.related && op.related.indexOf('.' + pageName + '.') > 0).forEach(op => walk(op, n => { if (n.name) nodes[n.name] = n; }));
  return nodes;
};

test('a list page on an upsert-crud facade reads its {rows} answer itself, not a {success, data} envelope', () => {
  const world = crmWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Deals', title: 'Deals', kind: 'list', sequence: 'crm_list_deals', authRedirect: 'Login',
    list: { item: 'deal', title: 'name', empty: 'Aucun' }, filterLabel: 'Filtrer' });
  const nodes = pageNodes(world, 'Deals');
  assert.equal(nodes.StoreData.properties.Value.value, 'out != null && out?.error == null ? out : null');
  assert.equal(nodes.StoreError.properties.Value.value, "out != null && out?.error == null ? null : (out?.error?.message || 'Error')");
  assert.doesNotMatch(JSON.stringify(nodes.Load), /out\?\.success/);
  assert.match(nodes.IfSessionLost.properties.condition.value, /^!\(out != null && out\?\.error == null\) && \(\['UNAUTHENTICATED'\]\.indexOf\(out\?\.error\?\.code\)/);
  assert.deepEqual(plain(nodes.RecForEach.properties.directiveSource), { mode: 'SOURCE', local: 'data.rows' }, 'the facade\'s one list is the default items');
  assert.match(out.answers.crm_list_deals, /^crm_list_deals answers \{rows\}, its data itself \(no \{success, data\} envelope\)/);
  // A path that is not a key of the answer is refused before anything is created.
  const before = world.ops.length;
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Deals2', kind: 'list', sequence: 'crm_list_deals',
    list: { items: 'items', item: 'deal', title: 'name', empty: 'Aucun' } }), /list\.items "items": crm_list_deals answers \{rows\}, its data itself .*the path starts with "rows"/);
  assert.equal(world.ops.length, before);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Deals3', kind: 'list', sequence: 'crm_read_deal',
    list: { item: 'deal', title: 'name', empty: 'Aucun' } }), /list\.items is required: crm_read_deal answers \{row\}, which holds no list/);
});

test('a detail page on a read facade reads {row}, a form and an action on write facades test {message} and {error}', () => {
  const world = crmWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'DealDetail', kind: 'detail', sequence: 'crm_read_deal', params: ['id'],
    detail: { fields: [{ label: 'Nom', field: 'name' }] },
    actions: [{ label: 'Supprimer', sequence: 'crm_delete_deal', vars: { id: 'id' }, page: 'Deals', kind: 'root' }] });
  const detail = pageNodes(world, 'DealDetail');
  assert.equal(detail.IfRecord.properties.directiveExpression, 'local?.data?.row', 'the facade\'s one record is the default record');
  assert.equal(detail.IfOk.properties.condition.value, '(out != null && out?.error == null)');
  assert.equal(detail.IfKo.properties.condition.value, '!(out != null && out?.error == null)');
  assert.equal(detail.StoreCallError.properties.Value.value, "stack['Call'].out?.error?.message || 'Error'");
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'DealDetail2', kind: 'detail', sequence: 'crm_read_deal',
    detail: { record: 'data.deal', fields: [{ label: 'Nom', field: 'name' }] } }), /detail\.record "data\.deal": crm_read_deal answers \{row\}/);
  const out = G.ngxPageCreate({ project: 'App', name: 'DealForm', kind: 'form',
    form: { submit: 'crm_create_deal', submitLabel: 'Créer', cancelLabel: 'Annuler', success: { message: 'Créé', page: 'Deals', kind: 'root' },
      fields: [{ name: 'name', label: 'Nom' }] } });
  const form = pageNodes(world, 'DealForm');
  assert.equal(form.IfOk.properties.condition.value, '(out != null && out?.error == null)');
  assert.equal(form.ToastKo.properties.message.value, "stack['Submit'].out?.error?.message || 'Error'");
  assert.match(out.answers.crm_create_deal, /^crm_create_deal answers \{error, message\}/);
});

test('a business sequence keeps the envelope tests; an answer its steps do not say is read either way', () => {
  const world = makeWorld();
  const odd = bean('odd_answer', JAVA['sequences.GenericSequence'], world.project);
  outputStep(odd, 'Out', 'JsonToXmlStep', 'computedKey', 'JS');
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Postes', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  const env = pageNodes(world, 'Postes');
  assert.equal(env.StoreData.properties.Value.value, 'out?.success ? (out?.data ?? null) : null');
  assert.match(out.answers.poste_list, /answers \{success, data, errors, meta\}: the page keeps out\.data in local\.data/);
  G.ngxPageCreate({ project: 'App', name: 'Odd', kind: 'list', sequence: 'odd_answer', list: { items: 'things', item: 'p', title: 'x', empty: 'Aucun' } });
  const odd2 = pageNodes(world, 'Odd');
  assert.match(odd2.StoreData.properties.Value.value, /out\?\.success === true \? \(out\?\.data \?\? null\) : out/);
  assert.match(odd2.StoreError.properties.Value.value, /out\?\.errors\?\.\[0\]\?\.message \|\| out\?\.error\?\.message \|\| 'Error'/);
});

test('amounts are shown with the grouping of the user\'s language: format, or a field named as an amount', () => {
  const world = makeWorld();
  const G = load(world);
  assert.equal(G.numberFormatOf({ field: 'amount' }), 'number');
  assert.equal(G.numberFormatOf({ field: 'counters.openPipelineValue' }), 'number');
  assert.equal(G.numberFormatOf({ field: 'MONTANT_HT' }), 'number');
  assert.equal(G.numberFormatOf({ field: 'zipCode' }), '');
  assert.equal(G.numberFormatOf({ field: 'year' }), '');
  assert.equal(G.numberFormatOf({ field: 'price', format: 'none' }), '', 'an unknown format leaves the value as it is');
  assert.equal(G.numberFormatOf({ field: 'qty', format: 'currency:eur' }), 'currency:eur');
  G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list',
    list: { item: 'p', title: 'numeroPoste', titleLabel: 'Poste', empty: 'Aucun', note: { field: 'budget', suffix: ' €' },
      columns: [{ label: 'Prix', field: 'price', format: 'currency:EUR' }, { label: 'Code postal', field: 'zip' }] } });
  const text = JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Plist')[0]);
  assert.match(text, /\(\(p\?\.budget\) \* 1\)\.toLocaleString\('en', \{maximumFractionDigits: 2\}\)\) \+ ' €'/);
  assert.match(text, /\(\(p\?\.price\) \* 1\)\.toLocaleString\('en', \(\(p\?\.price\) \* 1\) % 1 === 0 \? \{style: 'currency', currency: 'EUR', maximumFractionDigits: 0\} : \{style: 'currency', currency: 'EUR'\}\)/);
  assert.match(text, /\(p\?\.zip \?\? ''\)/);
  assert.doesNotMatch(text, /p\?\.zip\) \* 1/);
});

test('the home page and the root page show no back arrow to themselves (PipelineCrm 12/11)', () => {
  const world = makeWorld();
  world.appComp.children.find(c => c.name === 'Login').isRoot = true;
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', home: 'Dash', dashboard: { kpis: [{ label: 'N', field: 'n' }] } });
  find(world.project, 'App.Application.NgxApp.Dash').getSegment = () => 'dash';
  G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', home: 'Dash', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  const back = page => { let b = null; walk(world.ops.filter(op => op.type === 'create' && op.name === page)[0], n => { if (n.name === 'Back') b = n; }); return b; };
  assert.deepEqual(plain(back('Dash').properties), {}, 'no defaultHref on its own home');
  assert.deepEqual(plain(back('Plist').properties), { DefaultHref: { mode: 'PLAIN', value: '/dash' } });
});

test('the page content is centered on a wide screen, and an AppLayout written before gets the rule (PipelineCrm 12/11)', () => {
  const world = makeWorld({ style: '.app-page { max-width: 1120px; margin: 0 auto; }\n' });
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  assert.match(out.style, /^AppLayout completed with .*ion-content\.app-page/);
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /ion-content\.app-page \{ max-width: none; margin: 0; --app-page-gutter: max\(var\(--app-space-4, 16px\), calc\(\(100% - 1120px\) \/ 2\)\); --padding-start: var\(--app-page-gutter\); --padding-end: var\(--app-page-gutter\);/);
});

test('numbers follow the language of the app, kept in AppLayout; a form page is centered; a KPI value fits its card (PipelineCrm2 13/11)', () => {
  const world = makeWorld();
  const G = load(world);
  let out = G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', locale: 'en-US',
    dashboard: { kpis: [{ label: 'Open pipeline', field: 'counters.open', format: 'currency:USD' }] } });
  let css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /^\/\* app-locale: en-US \*\/\n/);
  assert.match(css, /\.app-kpis \.app-kpi \{ min-width: 0; container-type: inline-size; \}/);
  const dash = JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Dash')[0]);
  assert.match(dash, /toLocaleString\('en-US', \(\(\(local\?\.data\?\.counters\?\.open \?\? 0\)\) \* 1\) % 1 === 0 \? \{style: 'currency', currency: 'USD', maximumFractionDigits: 0\}/);
  assert.doesNotMatch(out.warnings.join(' '), /locale/);
  // The next page without locale keeps the app's language.
  out = G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', note: 'quantity', empty: 'None' } });
  assert.doesNotMatch(JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Plist')[0]), /toLocaleString/, 'a quantity is not an amount');
  out = G.ngxPageCreate({ project: 'App', name: 'Plist2', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', note: 'total', empty: 'None' } });
  assert.match(JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Plist2')[0]), /toLocaleString\('en-US', \{maximumFractionDigits: 2\}\)/);
  assert.doesNotMatch(out.warnings.join(' '), /locale/);
  // A form page centers its title and form.
  G.ngxPageCreate({ project: 'App', name: 'LoginForm', kind: 'form', form: { submit: 'declaration_declare', submitLabel: 'OK', cancel: false, success: { message: 'OK' }, fields: [{ name: 'commentaire', label: 'Note' }] } });
  const login = world.ops.filter(op => op.type === 'create' && op.name === 'LoginForm')[0];
  assert.match(JSON.stringify(login), /"attrValue":\{"mode":"PLAIN","value":"app-page app-page-form"\}/);
  css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-page-form \.app-form, \.app-page-form \.app-title, \.app-page-form \.app-page-header, \.app-page-form \.app-error \{ max-width: 760px; margin-inline: auto; \}/);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Bad', kind: 'list', sequence: 'poste_list', locale: 'english',
    list: { item: 'p', title: 'numeroPoste', empty: 'None' } }), /locale must be a language code such as en, fr or en-US/);
});

test('an amount shows in the app\'s currency: given, kept in AppLayout, or the one the spec\'s formats use (PipelineCrm3 13/11)', () => {
  // The KPIs in currency:USD, a dashboard list of deals with note "amount": the list showed 37,500.
  let world = makeWorld();
  withGridLibrary(world, { referenced: true });
  let G = load(world);
  let out = G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', locale: 'en-US',
    dashboard: { kpis: [{ label: 'Open pipeline', field: 'counters.open', format: 'currency:USD' }, { label: 'Deals', field: 'counters.deals' }],
      sections: [{ heading: 'All deals', items: 'deals', item: 'd', title: 'title', note: 'amount', empty: 'None' }] } });
  const dash = JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Dash')[0]);
  assert.match(dash, /\(\(d\?\.amount\) \* 1\)\.toLocaleString\('en-US', \(\(d\?\.amount\) \* 1\) % 1 === 0 \? \{style: 'currency', currency: 'USD', maximumFractionDigits: 0\}/);
  assert.match(dash, /counters\?\.deals \?\? 0\)\) \* 1\)\.toLocaleString\('en-US', \{maximumFractionDigits: 2\}\)/, 'a count stays a number');
  assert.equal(out.currency, 'USD');
  assert.match(out.warnings.join(' '), /The app's currency is now USD, the one the formats of this spec use \(kept in AppLayout\)/);
  assert.match(find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent, /^\/\* app-locale: en-US \*\/\n\/\* app-currency: USD \*\/\n/);
  // The next page keeps it: a price column of a grid shows in dollars too.
  out = G.ngxPageCreate({ project: 'App', name: 'Deals', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', titleLabel: 'Deal', grid: true,
    columns: [{ label: 'Price', field: 'unitPrice' }, { label: 'Fee', field: 'fee', suffix: ' $' }, { label: 'Zip', field: 'zip' }] } });
  const deals = JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Deals')[0]);
  assert.match(deals, /headerName: 'Price', field: 'unitPrice', valueFormatter: \(p: any\) => p\.value == null \|\| p\.value === '' \? '' : '' \+ \(\(p\.value\) == null[^"]*currency: 'USD'/);
  assert.match(deals, /headerName: 'Fee', field: 'fee', valueFormatter: [^"]*\{maximumFractionDigits: 2\}\)\) \+ ' \$'/, 'a suffix says the unit: the number only');
  assert.doesNotMatch(deals, /headerName: 'Zip', field: 'zip', valueFormatter/);
  assert.equal(out.currency, 'USD');
  assert.doesNotMatch(out.warnings.join(' '), /currency/);
  // currency given: kept, replacing the former one; a bad code is refused.
  out = G.ngxPageCreate({ project: 'App', name: 'Quotes', kind: 'list', sequence: 'poste_list', currency: 'eur', list: { item: 'q', title: 'numeroPoste', note: 'amount', empty: 'None' } });
  assert.match(find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent, /\/\* app-currency: EUR \*\//);
  assert.doesNotMatch(find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent, /app-currency: USD/);
  assert.match(out.style, /currency EUR/);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Bad', kind: 'list', sequence: 'poste_list', currency: 'dollars',
    list: { item: 'p', title: 'numeroPoste', empty: 'None' } }), /currency must be an ISO 4217 code such as USD, EUR or GBP/);
  // No currency known: the amount is a number, and the answer says how to give the currency.
  world = makeWorld();
  out = load(world).ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', note: 'dealAmount', empty: 'None' } });
  assert.equal(out.currency, undefined);
  assert.match(out.warnings.join(' '), /dealAmount is named as money but shown as a plain number \(37,500\): the app has no currency\. Give currency \(USD, EUR\.\.\.\) once/);
  // Two currencies in the spec: none is the app's.
  world = makeWorld();
  out = load(world).ngxPageCreate({ project: 'App', name: 'Fx', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', titleLabel: 'Item', empty: 'None',
    columns: [{ label: 'EUR', field: 'a', format: 'currency:EUR' }, { label: 'USD', field: 'b', format: 'currency:USD' }] } });
  assert.equal(out.currency, undefined);
});

test('without a locale given or kept, the numbers are English and the answer says so', () => {
  const world = makeWorld();
  const G = load(world);
  const out = G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', dashboard: { kpis: [{ label: 'N', field: 'n' }] } });
  assert.match(out.warnings[0], /locale "en" \(the numbers and dates\)/);
  assert.doesNotMatch(find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent, /app-locale/, 'a default is not kept: the next page says it again');
});

test('a page header holds the title, a subtitle and the page actions on the right; a form keeps its buttons at the bottom (CRM comparison 16/11)', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', subtitle: { count: true, suffix: ' postes' },
    actions: [{ label: 'Nouveau', page: 'Plist', fill: true }, { label: 'Exporter', page: 'Plist', fill: 'clear' }, { label: 'Aide', page: 'Plist' }],
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  const nodes = nodesOf(world, 'Plist');
  assert.equal(classOf(nodes.PageHeader), 'app-page-header');
  assert.equal(classOf(nodes.Heading), 'app-page-heading');
  assert.equal(classOf(nodes.Title), 'app-title');
  assert.equal(nodes.IfSubtitle.properties.directiveExpression, 'local?.loading === false && !local?.error', 'no "0 postes" while the page loads');
  assert.match(JSON.stringify(nodes.Subtitle), /'' \+ \(local\?\.data\?\.[A-Za-z.?]+\?\.length \?\? 0\) \+ ' postes'/);
  assert.equal(classOf(nodes.HeaderActions), 'app-header-actions');
  const buttons = nodes.HeaderActions.children.slice(1);
  assert.equal(buttons[0].properties.IonFill.value, 'solid', 'fill true is a filled button');
  assert.equal(buttons[1].properties.IonFill.value, 'clear', 'a given fill is kept');
  assert.equal(buttons[2].properties.IonFill.value, 'outline');
  assert.equal(classOf(nodes.Loading), 'app-loading', 'a spinner while the data loads');
  assert.equal(nodes.IfLoading.properties.directiveExpression, 'local?.loading !== false && !local?.error');
  // bottom keeps the former place; a heading-less page without actions has no header.
  G.ngxPageCreate({ project: 'App', name: 'Plist2', kind: 'list', sequence: 'poste_list', actionsAt: 'bottom', actions: [{ label: 'Nouveau', page: 'Plist' }],
    list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  const n2 = nodesOf(world, 'Plist2');
  assert.equal(n2.HeaderActions, undefined);
  assert.equal(classOf(n2.Actions), 'app-actions');
  G.ngxPageCreate({ project: 'App', name: 'Plist4', kind: 'list', sequence: 'poste_list', spec: JSON.stringify({ heading: '' }), list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  assert.equal(nodesOf(world, 'Plist4').PageHeader, undefined);
  G.ngxPageCreate({ project: 'App', name: 'Det', kind: 'detail', sequence: 'poste_list', subtitle: { field: 'agent.dateNaissance', prefix: 'Né le ' },
    detail: { fields: [{ label: 'N°', field: 'numeroPoste' }] } });
  const det = JSON.stringify(nodesOf(world, 'Det').Subtitle);
  assert.match(det, /'Né le ' \+ \(local\?\.fmtDate \? local\.fmtDate\(local\?\.data\?\.agent\?\.dateNaissance, 'date'\)/);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Bad', kind: 'list', sequence: 'poste_list', actionsAt: 'top', subtitle: { nope: 1 },
    actions: [{ label: 'X', page: 'Plist', fill: 'filled' }], list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } }), e => /actionsAt must be header/.test(e.message) && /subtitle must be a text/.test(e.message) && /actions\[0\]\.fill must be solid, outline, clear or default/.test(e.message));
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-page-header \{ display: flex;/);
  assert.match(css, /\n\.ion-page:has\(\.app-page-header\) > ion-header ion-toolbar ion-title \{ visibility: hidden; \}/, 'at every width');
});

test('table columns: numbers right-aligned with their header, dates in the app language through the page formatter', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Deals', kind: 'list', sequence: 'poste_list', locale: 'en-GB', currency: 'GBP', list: { item: 'd', title: 'name', titleLabel: 'Deal', grid: false,
    columns: [{ label: 'Amount', field: 'amount' }, { label: 'Close', field: 'expected_close' }, { label: 'Owner', field: 'owner' }, { label: 'Next', field: 'expectedClose' }] } });
  const nodes = nodesOf(world, 'Deals');
  assert.equal(classOf(nodes.CAmount), 'app-cell app-cell-num');
  assert.equal(classOf(nodes.HAmount), 'app-cell app-cell-num');
  assert.equal(classOf(nodes.COwner), 'app-cell');
  assert.match(JSON.stringify(nodes.CExpectedClose), /local\?\.fmtDate \? local\.fmtDate\(d\?\.expected_close, 'date'\) : \(d\?\.expected_close \?\? ''\)/);
  assert.match(JSON.stringify(nodes.CExpectedClose2), /local\.fmtDate\(d\?\.expectedClose, 'date'\)/, 'a camelCase date name too');
  const page = JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Deals')[0]);
  assert.match(page, /"Property":\{"mode":"PLAIN","value":"fmtDate"\}/);
  assert.match(page, /toLocaleDateString\('en-GB', \{year: 'numeric', month: 'short', day: 'numeric'/);
  // A page without date shows no formatter; a status named like a date with labels keeps its labels.
  G.ngxPageCreate({ project: 'App', name: 'Plain', kind: 'list', sequence: 'poste_list', list: { item: 'p', title: 'numeroPoste', note: 'status', empty: 'None' } });
  assert.doesNotMatch(JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Plain')[0]), /fmtDate/);
});

test('dashboard sections are cards two by two, a table across; a bars chart computes its largest value with the data; a KPI has a hint', () => {
  const world = makeWorld();
  withGridLibrary(world, { referenced: true });
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'Dash', kind: 'dashboard', sequence: 'poste_list', locale: 'en-US', currency: 'USD',
    dashboard: { kpis: [{ label: 'Open pipeline', field: 'counters.open', hint: { field: 'counters.openCount', suffix: ' open deals' } }, { label: 'Won', field: 'counters.won', hint: 'This year' }],
      sections: [
        { heading: 'By stage', chart: 'bars', items: 'stages', item: 's', badge: { field: 'stage', labels: { LEAD: 'Lead', WON: 'Won', LOST: 'Lost' } }, value: 'amount', note: { field: 'count', suffix: ' deals' } },
        { heading: 'Recent', items: 'recent', item: 'd', title: 'title', note: 'amount', empty: 'None' },
        { heading: 'All', items: 'all', item: 'd', title: 'title', titleLabel: 'Deal', grid: false, columns: [{ label: 'Amount', field: 'amount' }] }] } });
  const nodes = nodesOf(world, 'Dash');
  assert.equal(classOf(nodes.Sections), 'app-sections');
  assert.equal(classOf(nodes.S1Card), 'app-card');
  assert.equal(classOf(nodes.S2Card), 'app-card');
  assert.equal(classOf(nodes.S3Card), 'app-card app-card-wide', 'a table takes the whole width');
  assert.equal(classOf(nodes.S1Bars), 'app-bars');
  const page = JSON.stringify(world.ops.filter(op => op.type === 'create' && op.name === 'Dash')[0]);
  assert.match(page, /"Property":\{"mode":"PLAIN","value":"barMaxS1"\},"Value":\{"mode":"SCRIPT","value":"Math\.max\(0, \.\.\.\(\(c8oPage\.local\?\.data\?\.stages \?\? \[\]\) as any\[\]\)\.map\(\(r: any\) => Number\(r\?\.amount\) \|\| 0\)\)"\}/);
  assert.match(page, /"attrName":"\[style\.width\.%\]","attrValue":\{"mode":"SCRIPT","value":"local\?\.barMaxS1 \? \(\(s\?\.amount\) \* 1 \|\| 0\) \/ local\.barMaxS1 \* 100 : 0"\}/);
  assert.match(page, /"attrName":"\[attr\.data-color\]","attrValue":\{"mode":"SCRIPT","value":"s\?\.stage === 'LEAD' \? '[a-z]+' : s\?\.stage === 'WON' \? 'success' : s\?\.stage === 'LOST' \? 'danger'/, 'won is a success, lost a danger');
  assert.match(page, / \+ ' · ' \+ '' \+ \(s\?\.count \?\? ''\) \+ ' deals'/);
  assert.match(JSON.stringify(nodes.Hint), /app-kpi-hint/);
  assert.match(page, /\(local\?\.data\?\.counters\?\.openCount \?\? ''\) \+ ' open deals'/);
  assert.throws(() => G.ngxPageCreate({ project: 'App', name: 'Dash2', kind: 'dashboard', sequence: 'poste_list',
    dashboard: { kpis: [{ label: 'N', field: 'n' }], sections: [{ heading: 'X', chart: 'pie', items: 'stages', label: 'stage', value: 'amount' }, { heading: 'Y', chart: 'bars', items: 'stages' }] } }),
    e => /chart must be bars/.test(e.message) && /\.value is required with chart bars/.test(e.message));
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-bar-fill\[data-color=success\] \{ background: var\(--ion-color-success\); \}/);
  assert.match(css, /@media \(min-width: 992px\) \{ \.app-sections \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
});

test('a form of many short fields gets two columns, a long text the whole row', () => {
  const world = makeWorld();
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'BigForm', kind: 'form', form: { submit: 'declaration_declare', submitLabel: 'OK', cancelLabel: 'Annuler', success: { message: 'OK' },
    fields: [{ name: 'posteIds', label: 'A' }, { name: 'dateEffective', label: 'B', type: 'date' }, { name: 'source', label: 'C' }, { name: 'commentaire', label: 'Note', type: 'textarea' }] } });
  const nodes = nodesOf(world, 'BigForm');
  assert.equal(classOf(nodes.Form), 'app-form app-form-grid app-form-cols');
  assert.match(JSON.stringify(nodes.FiCommentaire), /app-form-wide/);
  assert.equal(nodes.Buttons.children[2].name, 'BtnSubmit', 'the submit last, on the right');
});

test('the top bar shows who is signed in: remembered at sign-in, read on protected pages, forgotten at logout, with a sign-out button', () => {
  const world = makeWorld();
  const signIn = bean('auth_signin', JAVA['sequences.GenericSequence'], world.project);
  ['email', 'password'].forEach(v => bean(v, JAVA['variables.RequestableVariable'], signIn));
  bean('SetUser', 'com.twinsoft.convertigo.beans.steps.SetAuthenticatedUserStep', signIn);
  const logout = find(world.project, 'App.auth_logout');
  bean('logout', 'com.twinsoft.convertigo.beans.steps.SimpleStep', logout).getExpression = () => 'context.removeAuthenticatedUser();';
  const G = load(world);
  G.ngxPageCreate({ project: 'App', name: 'SignIn', kind: 'form', root: true, form: { submit: 'auth_signin', submitLabel: 'Sign in', cancel: false,
    success: { message: 'Welcome', page: 'Plist', kind: 'root' }, fields: [{ name: 'email', label: 'Email', type: 'email' }, { name: 'password', label: 'Password', type: 'password' }] } });
  let remember = null;
  walk(world.ops.filter(op => op.type === 'create' && op.name === 'EventonSubmit').pop(), n => { if (n.name === 'RememberUser') remember = n; });
  assert.ok(remember, 'the sign-in success remembers the user');
  assert.match(remember.properties.Value.value, /localStorage\.setItem\('app-user'/);
  assert.match(remember.properties.Value.value, /\(stack\['Submit'\]\.out, c8oPage\.signInForm\?\.controls\?\.\['email'\]\?\.value\)$/);
  const login = world.ops.filter(o => o.type === 'create' && o.name === 'SignIn')[0];
  assert.match(JSON.stringify(login), /"value":"app-page app-page-form app-page-bare"/, 'no menu beside a sign-in page');
  assert.doesNotMatch(JSON.stringify(login), /app-user-chip/, 'no user chip before the sign-in');
  // A protected page made before the logout page: the chip, no sign-out button yet.
  G.ngxPageCreate({ project: 'App', name: 'Plist', kind: 'list', sequence: 'poste_list', authRedirect: 'SignIn', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  let nodes = nodesOf(world, 'Plist');
  assert.equal(nodes.IfUser.properties.directiveExpression, '!!local?.appUser?.name');
  assert.equal(classOf(nodes.User), 'app-user-chip');
  assert.equal(nodes.SignOut, undefined);
  const plist = JSON.stringify(world.ops.filter(o => o.type === 'create' && o.name === 'Plist')[0]);
  assert.match(plist, /"Property":\{"mode":"PLAIN","value":"appUser"\},"Value":\{"mode":"SCRIPT","value":"\(\(\) => \{ try \{ return JSON\.parse\(localStorage\.getItem\('app-user'\)/);
  // The logout page adds the sign-out button to the pages made before it; the pages after it get it at once.
  const out = G.ngxPageCreate({ project: 'App', name: 'Logout', kind: 'logout', sequence: 'auth_logout', logout: { page: 'SignIn', message: 'Bye' } });
  const added = world.ops.filter(o => o.type === 'create' && o.name === 'SignOut');
  assert.equal(added.length, 1);
  assert.match(added[0].related, /Plist\.Header\.ToolBar\.End/);
  assert.match(JSON.stringify(added[0]), /"page":\{"mode":"PLAIN","value":"Logout"\}/);
  assert.ok(out);
  G.ngxPageCreate({ project: 'App', name: 'Plist2', kind: 'list', sequence: 'poste_list', authRedirect: 'SignIn', list: { item: 'p', title: 'numeroPoste', empty: 'Aucun' } });
  nodes = nodesOf(world, 'Plist2');
  assert.match(JSON.stringify(nodes.SignOut), /log-out-outline/);
  const css = find(world.project, 'App.Application.NgxApp.AppLayout').props.styleContent;
  assert.match(css, /\.app-user-chip \{/);
});


// The SQL the caller wrote is not sent back (measured run, 18/11: a 62-statement seed came back 15 times, 23,000 characters
// in two pages each): its length and first line say which one was stored. A short SQL and a generated one are shown.
test('sql-transaction-create answers the length and first line of a long SQL it was given, never the SQL itself', () => {
  const world = makeWorld();
  bean('void', 'com.twinsoft.convertigo.beans.connectors.SqlConnector', world.project);
  const G = load(world);
  const long = '-- Demo rows, idempotent\n' + Array.from({ length: 40 }, (_, i) =>
    "INSERT INTO companies (name) SELECT 'Company " + i + "' FROM (VALUES(0)) v WHERE NOT EXISTS (SELECT 1 FROM companies t WHERE t.name = 'Company " + i + "');").join('\n');
  const out = G.sqlTransactionCreate({ project: 'App', name: 'w_seed', sql: long });
  const entry = out.transactions[0];
  assert.equal(entry.sql, undefined);
  assert.equal(entry.sqlChars, long.length);
  assert.equal(entry.sqlStart, '-- Demo rows, idempotent');
  assert.ok(JSON.stringify(out).length < 3000, 'the answer stays short');
  const short = G.sqlTransactionCreate({ project: 'App', name: 'q_one', sql: 'SELECT a AS "a" FROM t' });
  assert.equal(short.transactions[0].sql, 'SELECT a AS "a" FROM t');
  const built = G.sqlTransactionCreate({ project: 'App', name: 'q_built', select: { from: 't', columns: ['t.a'] } });
  assert.match(built.transactions[0].sql, /^SELECT t\.a AS "a"/, 'a generated SQL is shown');
});
