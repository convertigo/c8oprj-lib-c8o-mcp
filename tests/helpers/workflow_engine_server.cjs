// The server of the workflow tool tests: the real lib_WorkflowEngine (its engine, store and expression language on its
// MemoryStore), its sequences read from its project, reached through a fake InternalRequester that only lets in the
// variables a sequence declares, and js/workflow_tools.js (with options.files, the modules built on it) over it.
// options.bridge(name, variables, {user, asUser, ctx, WorkflowEngine}) answers the sequences of
// lib_WorkflowEngine_c8oforms (the response of its envelope), options.c8oforms(name, variables, {user}) those of C8Oforms
// (their document), options.c8o adds modules to C8O (C8O.nocodeBaserow).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const engineRoot = process.env.WORKFLOW_ENGINE_ROOT || path.resolve(root, '../c8oprj-lib-workflow-engine');
const sampleRoot = process.env.WORKFLOW_SAMPLE_ROOT || path.resolve(root, '../c8oprj-workflow-sample-supplier');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const clone = x => JSON.parse(JSON.stringify(x));
const haveEngine = fs.existsSync(path.join(engineRoot, 'js/workflow_engine.js'));
const skip = haveEngine ? false : 'lib_WorkflowEngine not found: set WORKFLOW_ENGINE_ROOT';

const TOKEN_USER = 'c8o:admin';
const TOOL_SEQUENCES = ['list', 'get', 'draft_create', 'draft_put', 'validate', 'simulate', 'publish', 'requests', 'catalog'];

// ------------------------------------------------------------------ the engine, as Rhino runs it

class JObject {}
class JCharSequence extends JObject {}
class JString extends JCharSequence {
  constructor(value) { super(); this.value = Buffer.isBuffer(value) ? value.toString('utf8') : String(value); }
  getBytes() { return Buffer.from(this.value, 'utf8'); }
  toString() { return this.value; }
}
class JFile {
  constructor(file) { this.file = String(file); }
  exists() { return fs.existsSync(this.file); }
  isFile() { return this.exists() && fs.statSync(this.file).isFile(); }
  isDirectory() { return this.exists() && fs.statSync(this.file).isDirectory(); }
  listFiles() { return fs.readdirSync(this.file).sort().map(name => new JFile(path.join(this.file, name))); }
  getName() { return path.basename(this.file); }
  getAbsolutePath() { return this.file; }
  toPath() { return this.file; }
}
const javaShim = {
  lang: {
    Object: JObject, CharSequence: JCharSequence, String: JString,
    System: { getProperty: (_k, d) => d === undefined ? null : d, setProperty() {}, clearProperty() {} }
  },
  io: { File: JFile },
  nio: { file: { Files: { readAllBytes: file => fs.readFileSync(String(file)) } } },
  security: { MessageDigest: { getInstance: () => ({ digest: bytes => crypto.createHash('sha256').update(bytes).digest() }) } },
  util: { UUID: { randomUUID: () => ({ toString: () => crypto.randomUUID() }) } },
  text: { Normalizer: { normalize: (text, form) => String(text).normalize(form), Form: { NFD: 'NFD' } } },
  net: { URLEncoder: { encode: text => encodeURIComponent(String(text)) } },
  time: {
    Instant: { parse(text) { const date = new Date(String(text)); if (isNaN(date)) throw new Error('bad date'); return { atZone: () => ({ getYear: () => date.getUTCFullYear(), getMonthValue: () => date.getUTCMonth() + 1, getDayOfMonth: () => date.getUTCDate(), getHour: () => date.getUTCHours(), getMinute: () => date.getUTCMinutes() }) }; } },
    ZoneId: { systemDefault: () => 'UTC' }
  }
};

function loadEngine() {
  const engine = { java: javaShim, console };
  vm.createContext(engine);
  // js/workflow_syntax.js: the C8Oforms templates and conditions of lib_WorkflowEngine 2.2 and later (the engine includes it)
  for (const file of ['js/workflow_expr.js', 'js/workflow_syntax.js', 'js/workflow_store.js', 'js/workflow_engine.js']) {
    if (!fs.existsSync(path.join(engineRoot, file))) continue;
    vm.runInContext(fs.readFileSync(path.join(engineRoot, file), 'utf8'), engine, { filename: file });
  }
  return engine;
}

// Each sequence of lib_WorkflowEngine: the engine function it calls, the option each variable fills, its variables
// and whether it needs a signed-in user.
function engineSequences() {
  const dir = path.join(engineRoot, '_c8oProject/sequences');
  const out = {};
  for (const file of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const call = /WorkflowEngine\.(\w+)\(\{([\s\S]*?)\}\)/.exec(text);
    if (!call) continue;
    const options = {};
    for (const match of call[2].matchAll(/(\w+):\s*(\w+)/g)) options[match[2]] = match[1];
    out[file.replace(/\.yaml$/, '')] = {
      fn: call[1],
      options,
      variables: [...text.matchAll(/^↓(\w+) \[variables\.RequestableVariable/gm)].map(m => m[1]),
      authenticated: /^authenticatedContextRequired: true$/m.test(text),
      accessibility: (/^accessibility: (\w+)$/m.exec(text) || [])[1] || 'Public'
    };
  }
  return out;
}

// ------------------------------------------------------------------ a server: the engine, its store, the MCP side

function server(options = {}) {
  const engine = loadEngine();
  const WorkflowEngine = engine.WorkflowEngine;
  const sequences = engineSequences();
  const ctx = {
    store: new engine.WorkflowStore.MemoryStore(), actor: null, roles: [], studio: true, projectDir: engineRoot,
    symbols: Object.assign({}, options.symbols || {}),
    templateProjects: fs.existsSync(path.join(sampleRoot, 'workflows/definitions')) ? [{ name: 'WorkflowSampleSupplier', dir: path.join(sampleRoot, 'workflows/definitions') }] : [],
    catalog: () => clone(options.catalog || { projects: [] }),
    c8oforms: () => null
  };
  WorkflowEngine.__setTestContext(ctx);
  const state = { calls: [], sessions: [], contextsRemoved: 0, loaded: options.loaded || ['lib_ConvertigoMCP', 'lib_WorkflowEngine'] };

  // Runs an engine function as a user: what a sequence called by a signed-in session runs.
  function asUser(user, roles, fn, opts) {
    ctx.actor = user;
    ctx.roles = roles || [];
    return WorkflowEngine.sequence(() => WorkflowEngine[fn](opts || {}));
  }

  class Session {
    constructor() { this.attributes = {}; this.invalidated = false; state.sessions.push(this); }
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    invalidate() { this.invalidated = true; }
  }
  class InternalHttpServletRequest {
    constructor(session) { this.session = session || null; }
    getSession(create) { if (!this.session && create) this.session = new Session(); return this.session; }
  }
  class HashMap {
    constructor() { this.values = {}; }
    put(key, value) { this.values[key] = value; }
    get(key) { return this.values[key]; }
  }
  class InternalRequester {
    constructor(params, request) { this.params = params.values; this.request = request; }
    processRequest() {
      const params = this.params;
      const name = params.__sequence;
      const session = this.request.getSession(false);
      const user = session ? session.getAttribute('authenticatedUser') : null;
      assert.equal(params.__removeContext, 'true');
      if (params.__project === 'C8Oforms') {
        // No Code Studio (options.c8oforms): its own document, as the session user
        assert.ok(options.c8oforms, 'no C8Oforms on this server');
        const variables = {};
        for (const key of Object.keys(params)) if (!key.startsWith('__')) variables[key] = params[key];
        state.calls.push({ project: params.__project, sequence: name, user, params: clone(params) });
        return { getDocumentElement: () => JSON.stringify(clone(options.c8oforms(name, variables, { user }))) };
      }
      if (params.__project !== 'lib_WorkflowEngine') {
        // the C8Oforms bridge of the nocode-workflow-* tools (options.bridge), answering as the session user
        assert.equal(params.__project, 'lib_WorkflowEngine_c8oforms', 'the tools call lib_WorkflowEngine and its C8Oforms bridge only');
        assert.ok(options.bridge, 'no bridge on this server');
        const variables = {};
        for (const key of Object.keys(params)) if (!key.startsWith('__')) variables[key] = params[key];
        state.calls.push({ project: params.__project, sequence: name, user, params: clone(params) });
        return { getDocumentElement: () => JSON.stringify(clone({ response: options.bridge(name, variables, { user, asUser, ctx, WorkflowEngine }) })) };
      }
      state.calls.push({ project: params.__project, sequence: name, user, params: clone(params) });
      const sequence = sequences[name];
      assert.ok(sequence, 'no sequence ' + name + ' in lib_WorkflowEngine');
      assert.notEqual(sequence.accessibility, 'Private', name + ' is Private: the tools call only what a signed-in user may call');
      const opts = {};
      for (const key of Object.keys(params)) {
        if (key.startsWith('__')) continue;
        assert.ok(sequence.variables.includes(key), name + ' has no variable ' + key + ' (it has ' + sequence.variables.join(', ') + ')');
        assert.equal(typeof params[key], 'string', name + '.' + key + ' is sent as a text');
        opts[sequence.options[key] || key] = params[key];
      }
      let envelope;
      if (sequence.authenticated && !user) {
        envelope = { error: { message: 'Authentication required' } };
      } else {
        // the session carries no role: the engine resolves them (roles sequence, symbols)
        ctx.actor = user;
        ctx.roles = session && session.getAttribute('lib_WorkflowEngine.roles') ? JSON.parse(session.getAttribute('lib_WorkflowEngine.roles')) : [];
        envelope = { response: WorkflowEngine.sequence(() => WorkflowEngine[sequence.fn](opts)) };
      }
      // the typed XML of the engine comes back as the same JSON (checked live)
      return { getDocumentElement: () => JSON.stringify(clone(envelope)) };
    }
    getContext() { return {}; }
  }
  const SessionAttribute = { authenticatedUser: {
    set: (session, value) => session.setAttribute('authenticatedUser', value),
    remove: session => session.removeAttribute('authenticatedUser')
  } };
  const names = () => ({ size: () => state.loaded.length, get: i => state.loaded[i] });
  const engineApi = {
    Engine: { theApp: { databaseObjectsManager: { getAllProjectNamesList: names }, contextManager: { remove() { state.contextsRemoved++; } } } },
    requesters: { InternalHttpServletRequest, InternalRequester },
    util: { XMLUtils: { XmlToJson: element => element } },
    enums: { JsonOutput: { JsonRoot: { docChildNodes: 'docChildNodes' } }, SessionAttribute }
  };
  const mcp = {
    Packages: { com: { twinsoft: { convertigo: { engine: engineApi } } }, java: { util: { HashMap, UUID: javaShim.util.UUID } } },
    java: javaShim,
    context: { httpServletRequest: {} },
    C8O: Object.assign({ mcpAuth: { authenticateRequest: () => clone(options.auth || { authenticated: true, kind: 'durable', user: TOKEN_USER }) } }, options.c8o || {})
  };
  vm.createContext(mcp);
  vm.runInContext(read('js/workflow_tools.js'), mcp, { filename: 'workflow_tools.js' });
  for (const file of options.files || []) vm.runInContext(read(file), mcp, { filename: path.basename(file) });
  const tools = mcp.C8O[options.api || 'workflowTools'];
  // Arguments reach a tool sequence as texts (objects as JSON), as internal_call passes them.
  const call = (tool, args = {}) => {
    const texts = {};
    for (const [key, value] of Object.entries(args)) texts[key] = value === null || value === undefined ? null : (typeof value === 'object' ? JSON.stringify(value) : String(value));
    return JSON.parse(JSON.stringify(tools[tool](texts)));
  };
  return { call, state, ctx, asUser, WorkflowEngine, tools };
}

const DESIGNER = { 'lib_WorkflowEngine.designers': TOKEN_USER };
const ADMIN = { 'lib_WorkflowEngine.admins': TOKEN_USER };
const template = key => JSON.parse(fs.readFileSync(path.join(engineRoot, 'workflows/definitions', key + '.json'), 'utf8'));

module.exports = { root, engineRoot, read, clone, haveEngine, skip, TOKEN_USER, TOOL_SEQUENCES, server, DESIGNER, ADMIN, template };
