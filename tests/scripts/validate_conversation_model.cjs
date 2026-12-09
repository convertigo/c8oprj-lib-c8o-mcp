// The verifier (subagent-run profile verifier, browser-verify) and image-describe (also behind nocode-form-preview-capture)
// follow the conversation's model when it reads images and the gateway gives access to it, else mistral/mistral-large-4
// (measured 08/12, AB-99: DeepSeek V4.1 Flash found the same defects, 4.2 times faster and 2.1 times cheaper). The Agent
// Bridge publishes that model per conversation in the server store (lib_ConvertigoAgentBridge.conversationModels); a
// model the call names and the workspace subagent-profiles.json come first; a model taken from the conversation that the
// gateway refuses (tier_not_allowed, key_model_access_denied...) or fails on gives way to Large 4.
// node --test tests/scripts/validate_conversation_model.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const agent = require(path.join(root, 'node/browser_verify_agent.cjs'));
const KEY = 'sk-test-0123456789abcdef';
const DEEPSEEK = 'mistral/deepseek-v4-1-flash-1017';
const LARGE4 = 'mistral/mistral-large-4';
const NOW = 1797000000000;
const plain = value => JSON.parse(JSON.stringify(value));

// context.server and the Bridge's map: get(key) / get(conversationId).
function store(records) {
  const map = new Map(Object.entries(records || {}).map(([id, record]) => [id, typeof record === 'string' ? record : JSON.stringify(record)]));
  const models = { get: id => (map.has(id) ? map.get(id) : null) };
  return { get: key => (key === 'lib_ConvertigoAgentBridge.conversationModels' ? models : null) };
}

function loadConversationModel() {
  const sandbox = { C8O: {}, java: { lang: { System: { currentTimeMillis: () => NOW } } } };
  vm.runInNewContext(read('js/conversation_model.js'), sandbox);
  return sandbox.C8O.conversationModel;
}

// ---------------------------------------------------------------------------------------------------------------
// The store the Agent Bridge writes

test('the vision model of a conversation is read from the store the Agent Bridge writes', () => {
  const api = loadConversationModel();
  const shared = store({
    'agent-1': { v: 1, at: NOW - 1000, model: DEEPSEEK, visionModel: DEEPSEEK },
    'agent-glm': { v: 1, at: NOW - 1000, model: 'mistral/zai-glm-5-3', visionModel: '' },
    'agent-old': { v: 1, at: NOW - 25 * 3600 * 1000, model: DEEPSEEK, visionModel: DEEPSEEK },
    'agent-v2': { v: 2, at: NOW, visionModel: DEEPSEEK },
    'agent-bad': { v: 1, at: NOW, visionModel: 'x y"' },
    'agent-junk': 'not json'
  });
  assert.equal(api.visionModelOf(shared, 'agent-1', NOW), DEEPSEEK);
  assert.equal(api.visionModelOf(shared, 'agent-glm', NOW), '', 'GLM 5.3 reads no image: Large 4');
  assert.equal(api.visionModelOf(shared, 'agent-old', NOW), '', 'older than a day');
  assert.equal(api.visionModelOf(shared, 'agent-v2', NOW), '', 'another version of the record');
  assert.equal(api.visionModelOf(shared, 'agent-bad', NOW), '');
  assert.equal(api.visionModelOf(shared, 'agent-junk', NOW), '');
  assert.equal(api.visionModelOf(shared, 'agent-none', NOW), '', 'an older Bridge writes nothing');
  assert.equal(api.visionModelOf(shared, 'bad id"', NOW), '');
  assert.equal(api.visionModelOf(null, 'agent-1', NOW), '');
  assert.equal(api.visionModelOf({ get: () => null }, 'agent-1', NOW), '');
});

test('the conversation of a call: the id the router passed, else the request header', () => {
  const api = loadConversationModel();
  const context = header => ({ server: store({ 'agent-1': { v: 1, at: NOW, visionModel: DEEPSEEK } }),
    httpServletRequest: { getHeader: name => (name === 'X-Convertigo-Conversation-Id' ? header : null) } });
  assert.equal(api.conversationIdOf(context('agent-1'), ''), 'agent-1');
  assert.equal(api.conversationIdOf(context('agent-2'), 'agent-1'), 'agent-1');
  assert.equal(api.conversationIdOf(context(null), ''), '');
  assert.equal(api.ofContext(context('agent-1'), ''), DEEPSEEK);
  assert.equal(api.ofContext(context(null), 'agent-1'), DEEPSEEK);
  assert.equal(api.ofContext(context('agent-9'), ''), '');
  assert.equal(api.ofContext(null, 'agent-1'), '');
});

// ---------------------------------------------------------------------------------------------------------------
// The verifier profile (js/subagents.js) and its runner configuration (js/tools_browser_verify.js)

function loadSubagents() {
  const sandbox = { C8O: { mcpAuth: { authenticateRequest: () => ({ authenticated: true, kind: 'token', scope: 'mcp:full' }) } } };
  for (const file of ['js/conversation_model.js', 'js/subagents.js', 'js/tools_browser_verify.js', 'js/tools_subagent_run.js']) {
    vm.runInNewContext(read(file), sandbox);
  }
  return sandbox.C8O;
}

test('the verifier takes the conversation\'s model after the call\'s and the workspace\'s, with Large 4 to fall back on', () => {
  const sa = loadSubagents().subagents;
  let p = sa.resolveProfile('verifier', { conversationModel: DEEPSEEK }, {});
  assert.equal(p.model, DEEPSEEK);
  assert.equal(p.fallbackModel, LARGE4);
  p = sa.resolveProfile('verifier', { conversationModel: DEEPSEEK, model: 'x/y' }, {});
  assert.deepEqual([p.model, p.fallbackModel], ['x/y', ''], 'a model the call names is kept, refused or not');
  p = sa.resolveProfile('verifier', { conversationModel: DEEPSEEK }, { profiles: { verifier: { model: 'other/vision' } } });
  assert.deepEqual([p.model, p.fallbackModel], ['other/vision', ''], 'the workspace file comes before the conversation');
  p = sa.resolveProfile('verifier', { conversationModel: LARGE4 }, {});
  assert.deepEqual([p.model, p.fallbackModel], [LARGE4, ''], 'a conversation on Large 4: nothing to fall back to');
  p = sa.resolveProfile('verifier', {}, {});
  assert.deepEqual([p.model, p.fallbackModel], [LARGE4, '']);
  p = sa.resolveProfile('constructor', { conversationModel: DEEPSEEK }, {});
  assert.deepEqual([p.model, p.fallbackModel], ['glm-5-3', ''], 'the constructor keeps its own model');
});

function verifierHost(output) {
  const seen = { starts: [] };
  let clock = 1000;
  let meta = null;
  const RUN = 'verify-20261209-101500-0a1b2c3d';
  const h = {
    readKey: () => KEY,
    readSettings: () => ({}),
    cdpEndpoint: () => 'http://127.0.0.1:45991',
    probe: () => true,
    nodePath: () => '/node',
    playwrightModule: () => '/playwright-core',
    scriptPath: () => '/browser_verify_agent.cjs',
    workspaceRoot: () => '/ws',
    newRun: () => ({ runId: RUN, outDir: '/ws/subagents/' + RUN }),
    lock: () => '/ws/subagents/.lock-x',
    unlock: () => {},
    start: (command, env, stdinText, outDir, m) => { meta = m; seen.starts.push({ config: JSON.parse(stdinText), meta: m }); },
    readRun: id => (meta === null || id !== RUN ? { exists: false } : {
      exists: true, runId: id, outDir: '/ws/subagents/' + id, profile: meta.profile, runner: meta.runner, model: meta.model, task: meta.task,
      limits: meta.limits, output: JSON.stringify(output) + '\n', alive: false, startedAt: 1000, activity: [], screenshots: []
    }),
    now: () => clock,
    sleep: ms => { clock += ms; }
  };
  return { h, seen };
}

const finished = extra => Object.assign({
  ok: true,
  report: { verdict: 'passed', summary: 'The list shows 3 contacts.', checks: [{ id: 'C1', check: '3 contacts', status: 'passed', evidence: '3 rows' }] },
  screenshots: [], finalUrl: 'http://localhost:4200/contacts', turns: 3, toolCalls: 4, stopReason: 'finished', durationMs: 9000,
  usage: { tool: 'browser-verify', callId: 'verify-20261209-101500-0a1b2c3d', model: LARGE4, requests: 3, inputTokens: 9000, outputTokens: 300, totalTokens: 9300, cost: 0.01 }
}, extra || {});

test('browser-verify sends the conversation\'s model and its fallback to the runner, and says when it fell back', () => {
  const C8O = loadSubagents();
  const { h, seen } = verifierHost(finished({ modelFallback: { from: DEEPSEEK, to: LARGE4, reason: 'The LLM gateway refused the request (HTTP 403): tier_not_allowed' } }));
  const result = C8O.browserVerify.run({ url: 'http://localhost:4200/contacts', paths: ['Open the contacts list'], conversationModel: DEEPSEEK, conversationId: 'agent-1' }, h);
  const config = seen.starts[0].config;
  assert.equal(config.model, DEEPSEEK);
  assert.equal(config.fallbackModel, LARGE4);
  assert.equal(seen.starts[0].meta.model, DEEPSEEK, 'the run is recorded with the model it starts with');
  assert.equal(result.status, 'finished');
  assert.deepEqual(plain(result.modelFallback), { from: DEEPSEEK, to: LARGE4, reason: 'The LLM gateway refused the request (HTTP 403): tier_not_allowed' });
  assert.equal(result.usage.model, LARGE4, 'the usage row keeps the model that answered');

  const plainRun = verifierHost(finished());
  const again = C8O.browserVerify.run({ url: 'http://localhost:4200/contacts', paths: ['Open the contacts list'] }, plainRun.h);
  assert.equal(plainRun.seen.starts[0].config.model, LARGE4);
  assert.equal(plainRun.seen.starts[0].config.fallbackModel, '');
  assert.equal(again.modelFallback, undefined);
});

test('subagent-run with the verifier profile follows the conversation too', () => {
  const C8O = loadSubagents();
  const { h, seen } = verifierHost(finished());
  const result = C8O.subagents.run({ profile: 'verifier', task: 'Open the contacts list', inputs: { url: 'http://localhost:4200/contacts' }, conversationModel: DEEPSEEK },
    h, C8O.subagentRun.runners(), {});
  assert.equal(seen.starts[0].config.model, DEEPSEEK);
  assert.equal(seen.starts[0].config.fallbackModel, LARGE4);
  assert.equal(result.modelFallback, undefined, 'no fallback when the conversation\'s model answered');
});

test('the tools set the conversation\'s model from the store, never from an argument', () => {
  const source = read('js/tools_browser_verify.js') + read('js/tools_subagent_run.js') + read('js/tools_image_describe.js');
  assert.equal((source.match(/params\.conversationModel = C8O\.conversationModel\.ofContext\(contextObject, /g) || []).length, 3);
  for (const seq of ['tools_browser_verify', 'tools_subagent_run', 'tools_image_describe']) {
    assert.doesNotMatch(read('_c8oProject/sequences/' + seq + '.yaml'), /conversationModel/, seq + ': not a variable of the sequence');
  }
});

// ---------------------------------------------------------------------------------------------------------------
// The runner (node/browser_verify_agent.cjs)

function fakeResponse(status, body, cost) {
  return {
    status,
    headers: { get: name => (name === 'x-litellm-response-cost' && cost !== undefined ? String(cost) : null) },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  };
}

function completion(model, toolCalls) {
  return {
    model,
    choices: [{ message: { role: 'assistant', content: '', tool_calls: toolCalls || [] } }],
    usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 }
  };
}

const TIER = { error: { message: '{"object":"error","message":"Model deepseek-v4-1-flash-1017 is not available in your subscription tier","type":"tier_not_allowed","code":"1910"}', code: '403' } };

function runnerConfig(extra) {
  return agent.normalizeConfig(Object.assign({ paths: ['a'], cdpEndpoint: 'http://127.0.0.1:1', outDir: '/tmp/x', reasoning: 'none', model: DEEPSEEK, fallbackModel: LARGE4 }, extra || {}));
}

test('runner: a model the gateway refuses gives way to Large 4 before the first answer, reasoning asked again', async () => {
  // high: a level both models take (Large 4 refuses none, a rule of its own)
  const config = runnerConfig({ reasoning: 'high' });
  const sent = [];
  const fallbacks = [];
  config.onFallback = f => fallbacks.push(f);
  const replies = [
    fakeResponse(403, TIER),
    fakeResponse(200, completion(LARGE4), 0.002),
    fakeResponse(200, completion(LARGE4), 0.001)
  ];
  const gateway = agent.createGateway(config, KEY, async (url, init) => { sent.push(JSON.parse(init.body)); return replies.shift(); });
  await gateway.complete([{ role: 'user', content: 'x' }]);
  await gateway.complete([{ role: 'user', content: 'y' }]);
  assert.deepEqual(sent.map(r => [r.model, r.reasoning_effort]), [[DEEPSEEK, 'high'], [LARGE4, 'high'], [LARGE4, 'high']]);
  const usage = gateway.finalUsage();
  assert.equal(usage.model, LARGE4, 'the usage row names the model that answered');
  assert.equal(usage.requests, 2);
  assert.equal(usage.cost, 0.003);
  const fallback = gateway.modelFallback();
  assert.equal(fallback.from, DEEPSEEK);
  assert.equal(fallback.to, LARGE4);
  assert.match(fallback.reason, /HTTP 403.*tier_not_allowed/);
  assert.equal(fallbacks.length, 1, 'said once');
});

test('runner: LiteLLM key_model_access_denied (401) and a provider failing twice (5xx) fall back too', async () => {
  const denied = { error: { message: 'key not allowed to access model. This key can only access models=[\'mistral/mistral-large-4\']. Tried to access mistral/deepseek-v4-1-flash-1017', type: 'key_model_access_denied', code: '401' } };
  let sent = [];
  let replies = [fakeResponse(401, denied), fakeResponse(200, completion(LARGE4), 0.001)];
  let gateway = agent.createGateway(runnerConfig(), KEY, async (url, init) => { sent.push(JSON.parse(init.body).model); return replies.shift(); });
  await gateway.complete([]);
  assert.deepEqual(sent, [DEEPSEEK, LARGE4]);
  assert.match(gateway.modelFallback().reason, /key_model_access_denied|not allowed to access model/);

  sent = [];
  replies = [fakeResponse(503, 'upstream down'), fakeResponse(500, 'upstream down'), fakeResponse(200, completion(LARGE4), 0.001)];
  gateway = agent.createGateway(runnerConfig(), KEY, async (url, init) => { sent.push(JSON.parse(init.body).model); return replies.shift(); });
  await gateway.complete([]);
  assert.deepEqual(sent, [DEEPSEEK, DEEPSEEK, LARGE4], 'two tries of the conversation\'s model, not six');
});

test('runner: once the conversation\'s model answered a walk, a later refusal ends it as before; a design review falls back per call', async () => {
  let replies = [fakeResponse(200, completion(DEEPSEEK), 0.001), fakeResponse(403, TIER)];
  let sent = [];
  let gateway = agent.createGateway(runnerConfig(), KEY, async (url, init) => { sent.push(JSON.parse(init.body).model); return replies.shift(); });
  await gateway.complete([]);
  await assert.rejects(gateway.complete([]), /HTTP 403/);
  assert.deepEqual(sent, [DEEPSEEK, DEEPSEEK], 'its tool calls are in the history: no switch mid-walk');
  assert.equal(gateway.modelFallback(), null);
  assert.equal(gateway.finalUsage().model, DEEPSEEK);

  replies = [fakeResponse(200, completion(DEEPSEEK), 0.001), fakeResponse(403, TIER), fakeResponse(200, completion(LARGE4), 0.002)];
  sent = [];
  gateway = agent.createGateway(Object.assign(runnerConfig(), { mode: 'design' }), KEY, async (url, init) => { sent.push(JSON.parse(init.body).model); return replies.shift(); });
  await gateway.complete([]);
  await gateway.complete([]);
  assert.deepEqual(sent, [DEEPSEEK, DEEPSEEK, LARGE4]);
});

test('runner: a model the call named, or Large 4 itself, has no fallback: a refusal stays an error', async () => {
  for (const config of [agent.normalizeConfig({ paths: ['a'], cdpEndpoint: 'http://127.0.0.1:1', outDir: '/tmp/x', model: DEEPSEEK }),
    runnerConfig({ model: LARGE4, fallbackModel: LARGE4 })]) {
    assert.equal(config.fallbackModel, '');
    const sent = [];
    const gateway = agent.createGateway(config, KEY, async (url, init) => { sent.push(JSON.parse(init.body).model); return fakeResponse(403, TIER); });
    await assert.rejects(gateway.complete([]), err => /HTTP 403/.test(err.message) && !err.message.includes(KEY));
    assert.equal(sent.length, 1);
  }
});

function fakePlaywright() {
  const page = { url: () => 'http://localhost:4200/contacts', title: async () => 'Contacts', evaluate: async () => ({ issues: [] }) };
  return { chromium: { connectOverCDP: async () => ({ contexts: () => [{ pages: () => [page] }] }) } };
}

test('runner: a walk whose first request is refused reports with Large 4, an activity line and modelFallback', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conversation-model-'));
  try {
    const sent = [];
    const finish = completion(LARGE4, [{ id: 'f1', type: 'function', function: { name: 'finish', arguments: JSON.stringify({
      verdict: 'partial', summary: 'Nothing walked.', checks: [{ id: 'C1', check: 'a', status: 'not_checked', evidence: 'not walked' }] }) } }]);
    const replies = [fakeResponse(403, TIER), fakeResponse(200, finish, 0.002)];
    const result = await agent.run({ cdpEndpoint: 'http://127.0.0.1:45991', outDir, paths: ['a'], reasoning: 'high', model: DEEPSEEK, fallbackModel: LARGE4 },
      { key: KEY, playwright: fakePlaywright(), fetch: async (url, init) => { sent.push(JSON.parse(init.body)); return replies.shift(); } });
    assert.deepEqual(sent.map(r => [r.model, r.reasoning_effort]), [[DEEPSEEK, 'high'], [LARGE4, 'high']]);
    assert.equal(result.usage.model, LARGE4);
    assert.equal(result.usage.requests, 1);
    assert.equal(result.modelFallback.from, DEEPSEEK);
    assert.equal(result.report.verdict, 'partial');
    const activity = fs.readFileSync(path.join(outDir, 'activity.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.match(activity[0].text, /^The model mistral\/deepseek-v4-1-flash-1017 failed \(.*HTTP 403.*\): the verification goes on with mistral\/mistral-large-4\.$/);
    assert.doesNotMatch(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'), new RegExp(KEY));
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// image-describe (js/tools_image_describe.js), also behind nocode-form-preview-capture

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');

function loadImageDescribe() {
  const sandbox = { C8O: { mcpAuth: { authenticateRequest: () => ({ authenticated: true, kind: 'token', scope: 'mcp:full' }) } },
    java: { lang: { System: { currentTimeMillis: () => NOW } } } };
  vm.runInNewContext(read('js/conversation_model.js'), sandbox);
  vm.runInNewContext(read('js/tools_image_describe.js'), sandbox);
  return sandbox.C8O.imageDescribe;
}

function describeBody(model) {
  return JSON.stringify({ model, choices: [{ finish_reason: 'stop', message: { content: 'A contact list.' } }], usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 } });
}

function imageHost(statuses) {
  const sent = [];
  let t = 1000;
  return {
    sent,
    host: {
      readKey: () => KEY,
      readImageFile: p => ({ bytes: PNG, path: '/ws/' + p }),
      decodeBase64: text => Buffer.from(text, 'base64'),
      encodeBase64: bytes => Buffer.from(bytes).toString('base64'),
      post: (url, key, body) => {
        const request = JSON.parse(body);
        sent.push([request.model, request.reasoning_effort]);
        const status = statuses.shift();
        return { status, body: status === 200 ? describeBody(request.model) : (status === 400 ? '{"error":{"message":"reasoning_effort none"}}' : JSON.stringify(TIER)),
          header: name => (name === 'x-litellm-response-cost' ? '0.0002' : '') };
      },
      now: () => (t += 200)
    }
  };
}

test('image-describe uses the conversation\'s model, and Large 4 once when the gateway refuses it', () => {
  const api = loadImageDescribe();
  let run = imageHost([200]);
  let result = api.run({ path: 'shot.png', conversationModel: DEEPSEEK }, run.host);
  assert.deepEqual(run.sent, [[DEEPSEEK, 'none']]);
  assert.equal(result.model, DEEPSEEK);
  assert.equal(result.usage.model, DEEPSEEK);
  assert.equal(result.modelFallback, undefined);

  // high: a level both models take (Large 4 refuses none, a rule of its own)
  run = imageHost([403, 200]);
  result = api.run({ path: 'shot.png', conversationModel: DEEPSEEK, reasoning: 'high' }, run.host);
  assert.deepEqual(run.sent, [[DEEPSEEK, 'high'], [LARGE4, 'high']]);
  assert.equal(result.model, LARGE4);
  assert.equal(result.usage.model, LARGE4, 'the usage row names the model that answered');
  assert.equal(result.modelFallback.from, DEEPSEEK);
  assert.equal(result.modelFallback.to, LARGE4);
  assert.match(result.modelFallback.reason, /^HTTP 403: .*tier_not_allowed/);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(KEY));
});

test('image-describe: a model the call names wins and keeps its refusal; no conversation model is Large 4', () => {
  const api = loadImageDescribe();
  assert.deepEqual(plain(api.chooseModel({ conversationModel: DEEPSEEK })), { model: DEEPSEEK, fallbackModel: LARGE4 });
  assert.deepEqual(plain(api.chooseModel({ model: 'x/y', conversationModel: DEEPSEEK })), { model: 'x/y', fallbackModel: '' });
  assert.deepEqual(plain(api.chooseModel({ conversationModel: LARGE4 })), { model: LARGE4, fallbackModel: '' });
  assert.deepEqual(plain(api.chooseModel({})), { model: LARGE4, fallbackModel: '' });
  let run = imageHost([403]);
  assert.throws(() => api.run({ path: 'shot.png', model: DEEPSEEK, conversationModel: LARGE4 }, run.host), /HTTP 403/);
  assert.deepEqual(run.sent, [[DEEPSEEK, 'none']]);
  run = imageHost([200]);
  assert.equal(api.run({ path: 'shot.png' }, run.host).model, LARGE4);
});

test('image-describe reads the conversation\'s model from the store of the request', () => {
  const api = loadImageDescribe();
  const run = imageHost([200]);
  api.javaHost = () => run.host;
  const context = { server: store({ 'agent-1': { v: 1, at: NOW, model: DEEPSEEK, visionModel: DEEPSEEK } }),
    httpServletRequest: { getHeader: name => (name === 'X-Convertigo-Conversation-Id' ? 'agent-1' : null) } };
  assert.equal(api.execute(context, { path: 'shot.png', conversationModel: 'forged/model' }).model, DEEPSEEK, 'the store, never the arguments');
  assert.deepEqual(run.sent, [[DEEPSEEK, 'none']]);
});

test('the output schemas declare modelFallback, and no static default model the agent could copy', () => {
  const schemas = read('js/schema_overrides.js');
  assert.doesNotMatch(schemas, /model: \{ type: "string", default: "mistral\/mistral-large-4"/);
  assert.equal((schemas.match(/modelFallback: modelFallbackSchema\(\)/g) || []).length, 3, 'browser-verify, subagent-run and image-describe');
});
