// Tigo's feedback for a No Code Studio user (lib_ConvertigoAssistant docs/tigo-feedback.md): nocode-report-create is
// the only report tool a no-code token reaches, it is listed with the user's own consent once the server's feedback key
// is installed, and its reports land in that user's folder, under the key of their Tigo conversations.
// node --test tests/scripts/validate_report_create_nocode.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const routerSource = read('js/mcp_endpoint_router.js');
const start = routerSource.indexOf('  var toolNameRaw = paramsObject');
const end = routerSource.indexOf('  if (mappingError) {', start);
const decision = routerSource.slice(start, end);
function route(name, kind, profile) {
  const headers = { 'X-Convertigo-Agent-Profile': profile || '' };
  const context = {
    context: { httpServletRequest: { getHeader: h => headers[h] || null } },
    C8O: { guidance: { warningForToolCall: () => '', stripToolArguments: a => a } },
    paramsObject: { name, arguments: {} },
    mcpAuthentication: { kind }
  };
  vm.runInNewContext(read('js/nocode_tool_policy.js'), context);
  vm.runInNewContext(read('js/gateway_tool_policy.js'), context);
  vm.runInNewContext(decision, context);
  return context;
}

// reporting.js on a server: a workspace of files, the TIGO_FEEDBACK_KEY environment variable and the MCP token's user.
function reporting({ studio = false, env = {}, files = {}, policy = '', user = null, compiled = 'off' } = {}) {
  const sandbox = {
    C8O: { util: { toTrimmedString: v => v == null ? '' : String(v).trim() } },
    include: () => {},
    Packages: { com: { twinsoft: { convertigo: { engine: { Engine: {
      isStudioMode: () => studio,
      USER_WORKSPACE_PATH: '/ws',
      theApp: { databaseObjectsManager: { symbolsGetValue: name => name === 'assistant.feedback.policy' ? policy : null, getCompiledValue: () => compiled } }
    } } } } } },
    java: {
      lang: {
        System: { getenv: name => env[name] || null },
        String: class { constructor(v, enc) { this.v = Buffer.isBuffer(v) ? v.toString(enc ? 'utf8' : 'utf8') : String(v); } getBytes() { return Buffer.from(this.v, 'utf8'); } toString() { return this.v; } }
      },
      io: { File: class { toString() { return this.p; } constructor(base, rel) { this.p = base + '/' + rel; } isFile() { return Object.prototype.hasOwnProperty.call(files, this.p); } length() { return Buffer.byteLength(files[this.p] || ''); } toPath() { return this.p; } } },
      nio: { file: { Files: { isSymbolicLink: () => false, readAllBytes: p => Buffer.from(files[p], 'utf8') } } },
      security: { MessageDigest: { getInstance: () => ({ digest: bytes => Array.from(crypto.createHash('sha256').update(bytes).digest(), b => b > 127 ? b - 256 : b) }) } }
    },
    context: { httpServletRequest: {} }
  };
  sandbox.C8O.mcpAuth = { authenticateRequest: () => user ? { authenticated: true, kind: 'nocode', user } : { authenticated: true, kind: 'managed', payload: { sub: 'admin' } } };
  vm.runInNewContext(read('js/reporting.js'), sandbox);
  return sandbox.C8O.reporting;
}

const KEY = 'sk-' + 'k'.repeat(43);

test('a no-code token reaches nocode-report-create, never report-create', () => {
  assert.equal(route('nocode-report-create', 'nocode', 'nocode').mappingError, null);
  assert.equal(route('nocode-report-create', 'nocode', 'nocode').targetSequence, 'tools_nocode_report_create');
  const refused = route('report-create', 'nocode', 'nocode').mappingError;
  assert.equal(refused && refused.status, '403');
  const sandbox = { context: { httpServletRequest: { getHeader: () => 'nocode' } } };
  vm.runInNewContext(read('js/nocode_tool_policy.js'), sandbox);
  assert.equal(sandbox.C8O.nocodeToolPolicy.allows('tools_nocode_report_create'), true);
  assert.equal(sandbox.C8O.nocodeToolPolicy.allows('tools_report_create'), false);
});

test('the tool list shows the no-code report tool only to a no-code token with the user\'s consent', () => {
  const list = read('_c8oProject/sequences/mcp_tools_list.yaml');
  assert.match(list, /if \(feedbackMode == "off" && \(seqName == "tools_report_create" \|\| seqName == "tools_nocode_report_create"\)\) \{\n\s+continue;/);
  assert.match(list, /if \(seqName == "tools_nocode_report_create" && mcpAuthKind !== "nocode"\) \{\n\s+continue;/);
  const tool = read('_c8oProject/sequences/tools_nocode_report_create.yaml');
  assert.match(tool, /^accessibility: Private$/m);
  assert.match(tool, /never name the user's forms, pages, fields, Baserow workspaces, databases, tables or their data/);
  assert.match(tool, /C8O\.reporting\.writeTigoReport\(\{/);
  assert.doesNotMatch(tool, /relativePath|reportResult\.path/, 'the tool never shows the server folder of the user');
  assert.match(read('c8oProject.yaml'), /↓tools_nocode_report_create \[sequences\.GenericSequence\]: 🗏 sequences\/tools_nocode_report_create\.yaml/);
  assert.match(read('resources/convertigo-nocode/SKILL.md'), /- `nocode-report-create`, only when it is listed/);
  assert.match(read('_c8oProject/sequences/mcp_initialize.yaml'), /→→: C8O\.reporting\.reportToolName\(\)/);
});

test('the user key is the key of their Tigo conversations (pinned with lib_ConvertigoAssistant userPathSlug)', () => {
  const R = reporting();
  assert.equal(R.feedbackUserKey('google:108792390496318778325:alice@example.com'), 'alice_example.com--ff8d9819fc0e12bf');
  assert.equal(R.feedbackUserKey('alice@example.com'), 'alice_example.com--ff8d9819fc0e12bf');
  assert.equal(R.feedbackUserKey('c8o:admin'), 'c8o_admin--39200cbc6e42f785');
  assert.equal(R.feedbackUserKey('charlesg@convertigo.com'), 'charlesg_convertigo.com--6f44028bedca0f0f');
  assert.equal(R.feedbackUserKey('a:b:not-an-email'), 'a_b_not-an-email--07939279849dddec');
  assert.equal(R.feedbackUserKey(''), '');
  assert.equal(R.feedbackUserKey('studio'), '');
});

test('on a server: off without the feedback key; with it, the no-code user\'s own consent and folder', () => {
  const alice = 'alice_example.com--ff8d9819fc0e12bf';
  const settings = { ['/ws/agents/feedback/users/' + alice + '/settings.json']: '{"mode":"ask"}', '/ws/agents/feedback/settings.json': '{"mode":"auto"}' };
  assert.equal(reporting({ files: settings, user: 'google:1:alice@example.com' }).tigoMode(), 'off', 'no server key');
  const server = reporting({ env: { TIGO_FEEDBACK_KEY: KEY }, files: settings, user: 'google:1:alice@example.com' });
  assert.equal(server._feedbackDirectory(), 'agents/feedback/users/' + alice);
  assert.equal(server.tigoMode(), 'ask', 'her choice, not the engine-wide file');
  assert.equal(server.resolveMode(), 'tigo');
  assert.equal(server.reportToolName(), 'nocode-report-create');
  assert.equal(reporting({ env: { TIGO_FEEDBACK_KEY: KEY }, files: settings, user: 'google:2:bob@example.com' }).tigoMode(), 'off', 'another user did not agree');
  assert.equal(reporting({ env: { TIGO_FEEDBACK_KEY: KEY }, files: settings }).tigoMode(), 'off', 'a token that is not a no-code user\'s');
  assert.equal(reporting({ env: { TIGO_FEEDBACK_KEY: KEY }, files: settings, user: 'google:1:alice@example.com', policy: 'auto' }).tigoMode(), 'auto');
  assert.equal(reporting({ env: { TIGO_FEEDBACK_KEY: KEY }, files: settings, user: 'google:1:alice@example.com', policy: 'off' }).tigoMode(), 'off');
  // The key file works as well as the environment variable; a malformed key does not.
  assert.equal(reporting({ files: { ...settings, '/ws/agents/feedback/server-key': KEY + '\n' }, user: 'google:1:alice@example.com' }).tigoMode(), 'ask');
  assert.equal(reporting({ env: { TIGO_FEEDBACK_KEY: 'sk-short' }, files: settings, user: 'google:1:alice@example.com' }).tigoMode(), 'off');
  // A forged key never leaves the users folder.
  assert.equal(server._feedbackDirectory('../settings'), '');
  // The Studio keeps its engine-wide consent.
  assert.equal(reporting({ studio: true, files: settings }).tigoMode(), 'auto');
});

// GLM 5.3 told a No Code user twice that it could not see the form in a browser nor read the rows of a table, worked
// around it with a diagnostic field, and filed nothing: it read "a friction of a tool you had to work around" as a
// failing tool only (gregoryv, test-nocode, 26/10). The skill and the tool name a missing capability and a workaround.
test('the skill and the tool ask for a missing capability or a workaround, even without a failing tool', () => {
  const skill = read('resources/convertigo-nocode/SKILL.md');
  const section = skill.slice(skill.indexOf('## Feedback to Convertigo'), skill.indexOf('NoCode bearer tokens cannot access'));
  assert.match(section, /before your final answer/);
  assert.match(section, /You needed a capability that none of your tools gives: seeing how the saved form renders or behaves in a browser, reading the rows of a Baserow table/);
  assert.match(section, /This counts even when no tool failed\./);
  assert.match(section, /added a diagnostic field to the user's form, or asked the user to look, test or copy values for you/);
  assert.match(section, /Telling the user about the limitation does not replace the report: do both\./);
  assert.match(section, /never name the user's forms, pages, fields, Baserow workspaces, databases or tables/);
  assert.match(skill, /say exactly which no-code limitation blocks it\. Offer the closest no-code-safe alternative if one exists\. When `nocode-report-create` is listed, also file that limitation/);
  const tool = read('_c8oProject/sequences/tools_nocode_report_create.yaml');
  assert.match(tool, /a capability you needed that no no-code tool gives \(seeing the saved form in a browser, reading the rows of a Baserow table, running a calculation\)/);
  assert.match(tool, /File it before your final answer, even when no tool failed\./);
});

// gregoryv, test-nocode 28/10: filing one friction took four calls. nocode-report-create listed every argument as an
// optional text and refused area, then severity, then subjectId, each time as an engine exception with a Rhino trace.
test('report-create declares the finding it needs and refuses a call once, with every missing or invalid field', () => {
  const overrides = { C8O: {}, include() {} };
  vm.runInNewContext(read('js/schema_overrides.js'), overrides);
  const R = reporting({ env: { TIGO_FEEDBACK_KEY: KEY }, files: { ['/ws/agents/feedback/users/alice_example.com--ff8d9819fc0e12bf/settings.json']: '{"mode":"ask"}' }, user: 'google:1:alice@example.com' });
  const variables = file => [...read(file).matchAll(/^\u2193(\w+) \[variables\.RequestableVariable-/gm)].map(m => m[1]).sort();
  for (const [sequence, file] of [['tools_nocode_report_create', '_c8oProject/sequences/tools_nocode_report_create.yaml'], ['tools_report_create', '_c8oProject/sequences/tools_report_create.yaml']]) {
    const schema = JSON.parse(JSON.stringify(overrides.C8O.schemaOverrides.applyInput(sequence, null, null)));
    assert.deepEqual(schema.required, ['area', 'subjectId', 'severity', 'summary'], sequence);
    assert.deepEqual(schema.properties.area.enum, [...R.AREAS], sequence);
    assert.deepEqual(schema.properties.severity.enum, [...R.SEVERITIES], sequence);
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(Object.keys(schema.properties).sort(), variables(file), sequence + ': one property per variable');
    assert.ok(!schema.properties.area.description, 'the variable description is added by decorateInput');
    const output = overrides.C8O.schemaOverrides.applyOutput(sequence, null, null);
    assert.ok(output.properties.error.properties.fields, sequence + ' answers the list of fields');
    // The answer is the script's object as it is, so the error keeps its list of fields.
    const tool = read(file);
    assert.match(tool, /result = reportResult\.error \? reportResult : \{ status: reportResult\.status, message: reportResult\.message, reportId: reportResult\.reportId, /);
    assert.match(tool, /\u2193result \[steps\.JsonToXmlStep-\d+\]: \n  jsonObject: \n/);
    assert.doesNotMatch(tool, /JsonFieldStep/);
  }

  // gregory's first call: a summary alone. One answer names the three missing fields, and nothing is written (the
  // sandbox has no Files.write: a write would throw).
  const first = R.writeTigoReport({ summary: 'Hovering a component scrolls the editor page.' });
  assert.equal(first.status, 'error');
  assert.equal(first.error.code, 'invalid_arguments');
  assert.deepEqual(JSON.parse(JSON.stringify(first.error.fields)), [
    { field: 'area', problem: 'missing', allowed: ['tool', 'guide', 'prompt', 'scenario', 'fixture', 'product-knowledge-gap'] },
    { field: 'subjectId', problem: 'missing' },
    { field: 'severity', problem: 'missing', allowed: ['low', 'medium', 'high'] }
  ]);
  assert.equal(first.error.message, 'Nothing filed: area is missing (one of tool, guide, prompt, scenario, fixture, product-knowledge-gap); subjectId is missing; severity is missing (one of low, medium, high). Send the call again with area, subjectId, severity and summary.');
  const wrong = R.writeTigoReport({ area: 'editor', subjectId: ' ', severity: 'urgent', summary: '' });
  assert.deepEqual([...wrong.error.fields].map(f => [f.field, f.problem, f.received || ''].join(' ')), ['area invalid editor', 'subjectId missing ', 'severity invalid urgent', 'summary missing ']);
  assert.deepEqual(JSON.parse(JSON.stringify(R._checkFinding({ area: ' Tool ', subjectId: 'nocode-form-edit', severity: 'HIGH', summary: ' x ' }))), { finding: { area: 'tool', subjectId: 'nocode-form-edit', severity: 'high', summary: 'x' } });
  // report-create (benchmark mode) answers the same before reading the project.
  const lowCode = reporting({ compiled: 'benchmark' }).writeReport({ area: 'tool', summary: 'x' });
  assert.deepEqual(JSON.parse(JSON.stringify(lowCode.error.fields.map(f => f.field))), ['subjectId', 'severity']);
  // Without consent nothing changes: the call is still refused as disabled.
  assert.throws(() => reporting().writeTigoReport({ summary: 'x' }), /Reporting is disabled/);
});

test('the same friction sent again within 30 minutes answers the first one, and is queued once', () => {
  // A call retried after its answer was lost (agent hosts stop a tool call after about a minute) queued the friction
  // twice; the No Code writes join a write already made (js/nocode_form_write_job.js), the friction report does the same.
  const written = [];
  let now = 1800000000000;
  const javaMap = () => {
    const m = new Map();
    return {
      get: k => (m.has(k) ? m.get(k) : null),
      put: (k, v) => m.set(k, v),
      size: () => m.size,
      entrySet: () => ({ iterator: () => {
        const entries = Array.from(m.entries());
        let i = 0;
        return { hasNext: () => i < entries.length, next: () => { const e = entries[i++]; return { getValue: () => e[1], key: e[0] }; }, remove: () => m.delete(entries[i - 1][0]) };
      } })
    };
  };
  const shared = new Map();
  const pathOf = p => ({ p, toAbsolutePath() { return this; }, normalize() { return this; }, resolve: r => pathOf(p + '/' + r), equals: o => !!o && o.p === p, getParent: () => (p.lastIndexOf('/') > 0 ? pathOf(p.substring(0, p.lastIndexOf('/'))) : null), toString: () => p });
  class FixedDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(now); }
    static now() { return now; }
  }
  const sandbox = {
    C8O: { util: { toTrimmedString: v => v == null ? '' : String(v).trim() } },
    Date: FixedDate,
    include: () => {},
    Packages: {
      com: { twinsoft: { convertigo: { engine: { Engine: { isStudioMode: () => false, USER_WORKSPACE_PATH: '/ws', theApp: { databaseObjectsManager: { symbolsGetValue: () => null, getCompiledValue: () => 'off' } } } } } } },
      java: { util: { UUID: { randomUUID: () => ({ toString: () => 'r' + (written.length + 1) }) } } }
    },
    java: {
      lang: { String: class { constructor(v) { this.v = String(v); } getBytes() { return Buffer.from(this.v, 'utf8'); } } },
      io: { File: class { constructor(base, rel) { this.p = base + '/' + rel; } toPath() { return pathOf(this.p); } } },
      nio: {
        file: { Files: { isSymbolicLink: () => false, createDirectories: () => {}, write: (target, bytes) => { written.push({ path: target.p, text: Buffer.from(bytes).toString('utf8') }); } }, StandardOpenOption: { CREATE_NEW: 'n', WRITE: 'w' } },
        charset: { StandardCharsets: { UTF_8: 'utf8' } }
      },
      security: { MessageDigest: { getInstance: () => ({ digest: bytes => Array.from(crypto.createHash('sha256').update(Buffer.from(bytes)).digest(), b => b > 127 ? b - 256 : b) }) } },
      util: { concurrent: { ConcurrentHashMap: function () { return javaMap(); } } }
    },
    context: { httpServletRequest: {}, server: { get: k => (shared.has(k) ? shared.get(k) : null), set: (k, v) => shared.set(k, v) } }
  };
  vm.runInNewContext(read('js/reporting.js'), sandbox);
  const R = sandbox.C8O.reporting;
  R.localStudio = () => false;
  R.requestFeedbackUserKey = () => 'person--0123';
  R._feedbackDirectory = key => 'agents/feedback/users/' + key;
  R.tigoMode = () => 'review';
  const friction = { area: 'tool', subjectId: 'nocode-form-edit', severity: 'medium', summary: 'The edit of a large form timed out.', suggestion: 'Answer running.' };
  const first = JSON.parse(JSON.stringify(R.writeTigoReport(friction)));
  assert.equal(first.status, 'written');
  assert.equal(written.length, 1);
  assert.equal(first.joined, undefined);
  // the agent's host lost the answer and the agent sends the same friction again
  now += 60000;
  const again = JSON.parse(JSON.stringify(R.writeTigoReport({ ...friction, summary: ' The edit of a large form timed out. ' })));
  assert.deepEqual([again.status, again.reportId, again.createdAt, again.relativePath], ['written', first.reportId, first.createdAt, first.relativePath]);
  assert.match(again.message, /already queued/);
  assert.match(again.joined, /not queued again/);
  assert.equal(written.length, 1, 'queued once');
  // another friction, or the same one later, is queued
  R.writeTigoReport({ ...friction, summary: 'Another friction.' });
  assert.equal(written.length, 2);
  now += R.RECENT_REPORT_MS + 1;
  R.writeTigoReport(friction);
  assert.equal(written.length, 3, 'past 30 minutes the same friction is queued again');
  // only a digest of the friction is kept in the shared store, never its text
  const recent = shared.get('lib_ConvertigoMCP.recentTigoReports.v1');
  const entries = [];
  for (const it = recent.entrySet().iterator(); it.hasNext();) { const e = it.next(); entries.push([e.key, e.getValue()]); }
  assert.ok(entries.length >= 1);
  assert.ok(entries.every(([key]) => /^[0-9a-f]{64}$/.test(key)), 'keys are digests');
  assert.doesNotMatch(JSON.stringify(entries), /large form|Another friction/);
  // the tool answers joined
  assert.match(read('_c8oProject/sequences/tools_nocode_report_create.yaml'), /if \(reportResult\.joined\) \{\n\s+result\.joined = reportResult\.joined;/);
});
