// Run: node --test tests/scripts/validate_gateway_models.cjs
// js/gateway_models.js and the side functions that use it (contract "Per-model gateway settings" with
// lib_ConvertigoAgentBridge): a customer points Tigo at its own OpenAI-compatible endpoint (agentbridge.gateway.url) whose
// models our code does not know (client-llm-27b). Flash, the verifier and image descriptions take a model the gateway
// lists, or are off with a clear message before any model call; our model names are never sent to a gateway that does
// not list them; a model nobody knows gets no reasoning_effort; any 400 or 422 to a request that carried one is asked again
// without it; our gateway with none of the new symbols behaves as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const agent = require(path.join(root, 'node/browser_verify_agent.cjs'));
const plain = value => JSON.parse(JSON.stringify(value));

const KEY = 'sk-test-0123456789abcdef';
const DEEPSEEK = 'mistral/deepseek-v4-1-flash-1017';
const LARGE4 = 'mistral/mistral-large-4';
const CLIENT = 'hosted_vllm/client-llm-27b';
const VLLM = 'https://llm.client.example/v1';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');

function loadModule() {
  const sandbox = { C8O: {} };
  vm.runInNewContext(read('js/gateway_models.js'), sandbox);
  return sandbox.C8O.gatewayModels;
}
const gm = loadModule();

// A context as the engine builds it: symbols by name, the gateway's list (null: unknown), warnings collected.
function context(role, symbols = {}, list = null, api = gm) {
  const seen = { lists: 0, warnings: [] };
  const ctx = api.makeContext(role, {
    symbol: name => symbols[name] || '',
    listModels: url => { seen.lists++; seen.url = url; return typeof list === 'function' ? list(url) : list; },
    warn: line => seen.warnings.push(line)
  });
  return { ctx, seen };
}
const ON_VLLM = { 'agentbridge.gateway.url': VLLM };
const ONLY_CLIENT = { models: [CLIENT], efforts: {} };

// ---------------------------------------------------------------------------------------------------------------
// The address

test('the gateway address follows the Bridge\'s rule: https anywhere, http on this machine only', () => {
  assert.equal(gm.urlOf(''), 'https://llm.convertigo.com/v1');
  assert.equal(gm.urlOf('https://llm.client.example/v1/'), VLLM, 'trailing slashes removed');
  assert.equal(gm.urlOf('https://llm.client.example'), 'https://llm.client.example');
  assert.equal(gm.urlOf('http://localhost:8000/v1'), 'http://localhost:8000/v1');
  assert.equal(gm.urlOf('http://127.0.0.1:4000'), 'http://127.0.0.1:4000');
  assert.equal(gm.urlOf('http://[::1]:4000/v1'), 'http://[::1]:4000/v1');
  assert.equal(gm.urlOf('http://host.docker.internal:8000/v1'), 'http://host.docker.internal:8000/v1');
  for (const bad of ['http://llm.client.example/v1', 'https://user@llm.client.example/v1', 'https://llm.client.example/v1?x=1', 'ftp://x', 'llm.client.example', 'https://a b']) {
    assert.equal(gm.urlOf(bad), 'https://llm.convertigo.com/v1', bad + ' is ignored');
  }
  assert.equal(gm.isOurs('https://llm.convertigo.com/v1/'), true);
  assert.equal(gm.isOurs(''), true);
  assert.equal(gm.isOurs(VLLM), false);
  assert.equal(gm.hostOf(VLLM), 'llm.client.example');
  assert.equal(gm.hostOf('http://[::1]:4000/v1'), '[::1]');
  const { ctx } = context('flash', { 'agentbridge.gateway.url': 'http://llm.client.example/v1' });
  assert.equal(ctx.url, 'https://llm.convertigo.com/v1');
  assert.equal(ctx.ours, true, 'an invalid address is our gateway');
});

// ---------------------------------------------------------------------------------------------------------------
// The settings

test('agentbridge.gateway.models: the valid settings are kept, each refused part named in one warning line', () => {
  const lines = [];
  const settings = plain(gm.parseSettings(JSON.stringify({
    'client-llm-27b': { contextWindow: 131072, maxOutputTokens: 16384, images: false, reasoning: false, inputPrice: 0, cachedInputPrice: 0, outputPrice: 0 },
    'other/model': { contextWindow: 4096, images: 'yes', reasoning: 1, compactAt: 1.5, maxOutputTokens: 100, inputPrice: -1, colour: 'red' },
    'small': { contextWindow: 32768, compactAt: 40000, maxOutputTokens: 32768 },
    'bad id"': {},
    'array': [1]
  }), line => lines.push(line)));
  assert.deepEqual(settings['client-llm-27b'], { contextWindow: 131072, maxOutputTokens: 16384, images: false, reasoning: false, inputPrice: 0, cachedInputPrice: 0, outputPrice: 0 });
  assert.deepEqual(settings['other/model'], {});
  assert.deepEqual(settings.small, { contextWindow: 32768 }, 'compactAt and maxOutputTokens must be below the window');
  assert.equal('bad id"' in settings, false);
  assert.equal('array' in settings, false);
  for (const line of lines) assert.match(line, /^Global symbol agentbridge\.gateway\.models: /);
  const has = re => assert.ok(lines.some(line => re.test(line)), String(re));
  has(/model other\/model: contextWindow ignored, it must be a whole number of tokens from 8192 to 10000000\./);
  has(/model other\/model: images ignored, it must be true or false\./);
  has(/model other\/model: reasoning ignored/);
  has(/model other\/model: compactAt ignored/);
  has(/model other\/model: maxOutputTokens ignored/);
  has(/model other\/model: inputPrice ignored/);
  has(/model other\/model: unknown field colour ignored/);
  has(/model small: compactAt ignored, it must be below contextWindow \(32768\)\./);
  has(/model small: maxOutputTokens ignored/);
  has(/model "bad id"" ignored: not a model id\./);
  has(/model array ignored: its settings must be a JSON object\./);
  assert.equal(lines.length, 11);

  const whole = [];
  assert.deepEqual(plain(gm.parseSettings('{not json', line => whole.push(line))), {});
  assert.match(whole[0], /^Global symbol agentbridge\.gateway\.models: ignored, not JSON/);
  assert.deepEqual(plain(gm.parseSettings('[1,2]', line => whole.push(line))), {});
  assert.match(whole[1], /ignored, it must be a JSON object: model id -> settings\./);
  assert.deepEqual(plain(gm.parseSettings('', line => whole.push(line))), {});
  assert.equal(whole.length, 2, 'an empty symbol says nothing');
});

test('a model is looked up by its id or its alias', () => {
  const settings = gm.parseSettings(JSON.stringify({ 'client-llm-27b': { images: true }, 'mistral/zai-glm-5-3': { reasoning: false } }));
  assert.equal(gm.settingOf(settings, CLIENT).images, true, 'the id with its provider path');
  assert.equal(gm.settingOf(settings, 'client-llm-27b').images, true);
  assert.equal(gm.settingOf(settings, 'glm-5-3').reasoning, false, 'zai- dropped');
  assert.equal(gm.settingOf(settings, 'client-llm-28b'), null);
  assert.equal(gm.aliasOf('Hosted_VLLM/Zai-GLM-5-3'), 'glm-5-3');
  assert.equal(gm.readsImages(CLIENT, settings), true);
  assert.equal(gm.readsImages(CLIENT, {}), false);
  assert.equal(gm.readsImages(DEEPSEEK, {}), true);
  assert.equal(gm.readsImages('mistral-large-4', {}), true);
  for (const name of ['mistral/mistral-5-0-flash', 'mistral/mistral-5-0-nano', 'mistral-5-flash', 'mistral/mistral-5-nano']) {
    assert.equal(gm.readsImages(name, {}), true, name);
  }
  assert.equal(gm.readsImages('mistral/mistral-5-1-flash', {}), false, 'another Mistral 5 model needs its own decision');
  assert.equal(gm.readsImages('mistral/zai-glm-5-3', {}), false);
  assert.equal(gm.readsImages(LARGE4, gm.parseSettings('{"mistral-large-4": {"images": false}}')), false, 'a setting wins');
});

test('the list: the Bridge\'s cache for the same URL only, without the refused models; a /models answer', () => {
  const record = { url: VLLM + '/', models: [CLIENT, 'hosted_vllm/other'], efforts: { [CLIENT]: ['low', 'high'] }, refused: { 'hosted_vllm/other': 1 } };
  assert.deepEqual(plain(gm.fromCache(record, VLLM)), { models: [CLIENT], efforts: { [CLIENT]: ['low', 'high'] } });
  assert.equal(gm.fromCache(record, 'https://llm.convertigo.com/v1'), null, 'another gateway\'s list');
  assert.deepEqual(plain(gm.fromCache({ url: VLLM, models: ['a'], refused: { a: 1 } }, VLLM)).models, ['a'], 'all refused: all kept');
  assert.equal(gm.fromCache({ url: VLLM, models: [] }, VLLM), null);
  assert.deepEqual(plain(gm.parseModelList(JSON.stringify({ object: 'list', data: [{ id: CLIENT, object: 'model' }, { id: 'bad id' }] }))), [CLIENT]);
  assert.equal(gm.parseModelList('<html>'), null);
  assert.equal(gm.parseModelList('{"data": []}'), null);
});

// ---------------------------------------------------------------------------------------------------------------
// The resolution

const FLASH_CHAIN = panel => ({ explicit: [], chain: [panel === 'deepseek-v4-1-flash-1017' ? DEEPSEEK : '', DEEPSEEK, LARGE4].filter(Boolean), panel });
const VISION = (explicit, conversation) => ({ explicit: [explicit || ''], chain: [conversation || '', LARGE4] });

test('our gateway with none of the new symbols: the choices of before, and the list is not read', () => {
  for (const role of ['flash', 'verifier', 'vision']) {
    const { ctx, seen } = context(role, {}, () => { throw new Error('no list on our gateway'); });
    const candidates = role === 'flash' ? FLASH_CHAIN('gpt-5.5') : VISION('', DEEPSEEK);
    const chosen = gm.resolveSideModel(role, candidates, ctx);
    assert.deepEqual(plain(chosen), { model: DEEPSEEK, source: 'builtin', index: 0 });
    assert.equal(gm.refusalFallback(role, chosen.model, LARGE4, candidates, ctx), LARGE4);
    assert.equal(seen.lists, 0, role);
    assert.deepEqual(seen.warnings, []);
  }
  const { ctx } = context('vision');
  assert.equal(gm.resolveSideModel('vision', VISION('other/vision', DEEPSEEK), ctx).model, 'other/vision', 'the call\'s model, as before');
  assert.equal(gm.refusalFallback('flash', LARGE4, LARGE4, FLASH_CHAIN(''), ctx), '', 'Large 4 has no fallback');
});

test('a gateway that lists only client-llm-27b: Flash takes the panel\'s model or the default model, else it is off', () => {
  let { ctx, seen } = context('flash', ON_VLLM, ONLY_CLIENT);
  assert.deepEqual(plain(gm.resolveSideModel('flash', FLASH_CHAIN('client-llm-27b'), ctx)), { model: CLIENT, source: 'panel' });
  assert.equal(seen.url, VLLM);
  assert.equal(seen.lists, 1);
  assert.equal(gm.refusalFallback('flash', CLIENT, LARGE4, FLASH_CHAIN('client-llm-27b'), ctx), '', 'Large 4 is not listed: no fallback');

  const off = plain(gm.resolveSideModel('flash', FLASH_CHAIN('deepseek-v4-1-flash-1017'), ctx));
  assert.equal(off.off, true);
  assert.equal(off.code, 'side_model_unavailable');
  assert.equal(off.message, 'Flash has no model on this gateway: it lists none of the models Flash uses (' + DEEPSEEK + ', ' + LARGE4 + '). ' +
    'Set the global symbol agentbridge.gateway.flash_model to a model the gateway lists, or to off.');

  ({ ctx } = context('flash', Object.assign({ 'agentbridge.gateway.default_model': 'client-llm-27b' }, ON_VLLM), ONLY_CLIENT));
  assert.deepEqual(plain(gm.resolveSideModel('flash', FLASH_CHAIN('mistral-large-4'), ctx)), { model: CLIENT, source: 'default' });
  assert.equal(gm.refusalFallback('flash', DEEPSEEK, LARGE4, FLASH_CHAIN(''), ctx), CLIENT, 'the default model when Large 4 is not listed');

  ({ ctx } = context('flash', Object.assign({ 'agentbridge.gateway.flash_model': 'client-llm-27b' }, ON_VLLM), ONLY_CLIENT));
  assert.deepEqual(plain(gm.resolveSideModel('flash', FLASH_CHAIN(''), ctx)), { model: CLIENT, source: 'symbol' });
});

test('the same gateway: the verifier and image descriptions take the vision symbol, or the default model when it reads images', () => {
  for (const role of ['verifier', 'vision']) {
    const name = role === 'verifier' ? 'The verifier' : 'Image description';
    const lower = role === 'verifier' ? 'the verifier' : 'image description';
    const symbol = 'agentbridge.gateway.' + role + '_model';
    let { ctx } = context(role, ON_VLLM, ONLY_CLIENT);
    let off = plain(gm.resolveSideModel(role, VISION('', DEEPSEEK), ctx));
    assert.equal(off.code, 'side_model_unavailable');
    assert.equal(off.message, name + ' has no model on this gateway: it lists none of the models ' + lower + ' uses (' + DEEPSEEK + ', ' + LARGE4 + '). ' +
      'Set the global symbol ' + symbol + ' to a model the gateway lists, one that reads images, or to off.');

    ({ ctx } = context(role, Object.assign({ 'agentbridge.gateway.default_model': 'client-llm-27b' }, ON_VLLM), ONLY_CLIENT));
    off = plain(gm.resolveSideModel(role, VISION('', ''), ctx));
    assert.equal(off.message, name + ' has no model on this gateway: it lists none of the models ' + lower + ' uses (' + LARGE4 + '), ' +
      'and the default model does not read images. Set the global symbol ' + symbol + ' to a model the gateway lists, one that reads images, or to off.');

    ({ ctx } = context(role, Object.assign({ 'agentbridge.gateway.default_model': 'client-llm-27b',
      'agentbridge.gateway.models': '{"client-llm-27b": {"images": true}}' }, ON_VLLM), ONLY_CLIENT));
    assert.deepEqual(plain(gm.resolveSideModel(role, VISION('', DEEPSEEK), ctx)), { model: CLIENT, source: 'default' });

    ({ ctx } = context(role, Object.assign({ [symbol]: 'client-llm-27b' }, ON_VLLM), ONLY_CLIENT));
    assert.deepEqual(plain(gm.resolveSideModel(role, VISION('', DEEPSEEK), ctx)), { model: CLIENT, source: 'symbol' });
    assert.equal(gm.refusalFallback(role, CLIENT, LARGE4, VISION('', DEEPSEEK), ctx), '');

    ({ ctx } = context(role, Object.assign({ [symbol]: 'OFF' }, ON_VLLM), ONLY_CLIENT));
    assert.deepEqual(plain(gm.resolveSideModel(role, VISION(CLIENT, ''), ctx)), { off: true, code: 'side_model_off', role,
      message: name + ' is turned off on this server (global symbol ' + symbol + ' = off).' });
  }
});

test('off, none or disabled turn a function off, even on our gateway; a symbol the gateway does not list is warned and passed', () => {
  for (const value of ['off', 'None', 'disabled']) {
    const { ctx, seen } = context('flash', { 'agentbridge.gateway.flash_model': value }, () => { throw new Error('no list needed'); });
    const off = gm.resolveSideModel('flash', FLASH_CHAIN(''), ctx);
    assert.equal(off.code, 'side_model_off');
    assert.equal(off.message, 'Flash is turned off on this server (global symbol agentbridge.gateway.flash_model = off).');
    assert.equal(seen.lists, 0);
  }
  const { ctx, seen } = context('vision', Object.assign({ 'agentbridge.gateway.vision_model': 'client-vision-9b' }, ON_VLLM),
    { models: [CLIENT, 'hosted_vllm/mistral-large-4'], efforts: {} });
  assert.deepEqual(plain(gm.resolveSideModel('vision', VISION('', DEEPSEEK), ctx)), { model: 'hosted_vllm/mistral-large-4', source: 'builtin', index: 1 },
    'Large 4 under its alias');
  assert.deepEqual(seen.warnings, ['Global symbol agentbridge.gateway.vision_model: the gateway llm.client.example does not list client-vision-9b; ignored.']);
});

test('a gateway whose list is unknown: only the names an operator wrote in a symbol are sent', () => {
  let { ctx } = context('vision', ON_VLLM, null);
  assert.equal(gm.resolveSideModel('vision', VISION(LARGE4, DEEPSEEK), ctx).code, 'side_model_unavailable', 'never one of our names');
  ({ ctx } = context('vision', Object.assign({ 'agentbridge.gateway.vision_model': 'client-vision-9b' }, ON_VLLM), null));
  assert.deepEqual(plain(gm.resolveSideModel('vision', VISION('', DEEPSEEK), ctx)), { model: 'client-vision-9b', source: 'symbol' });
  ({ ctx } = context('flash', Object.assign({ 'agentbridge.gateway.default_model': 'client-llm-27b' }, ON_VLLM), null));
  assert.deepEqual(plain(gm.resolveSideModel('flash', FLASH_CHAIN('client-llm-27b'), ctx)), { model: 'client-llm-27b', source: 'default' });
  assert.equal(gm.refusalFallback('flash', 'client-llm-27b', LARGE4, FLASH_CHAIN(''), ctx), '');
  // our gateway with a role symbol: the list decides, and an unlisted symbol is passed
  ({ ctx } = context('flash', { 'agentbridge.gateway.flash_model': 'mistral-large-4' }, { models: [LARGE4, DEEPSEEK], efforts: {} }));
  assert.deepEqual(plain(gm.resolveSideModel('flash', FLASH_CHAIN(''), ctx)), { model: LARGE4, source: 'symbol' });
});

test('reasoning: none with reasoning false; a model nobody knows only a level known to work', () => {
  const symbols = Object.assign({ 'agentbridge.gateway.models': '{"client-llm-27b": {"reasoning": false}, "client-think": {"reasoning": true}}' }, ON_VLLM);
  const { ctx } = context('flash', symbols, { models: [CLIENT, 'hosted/client-think', 'hosted/probed'], efforts: { 'hosted/probed': ['low', 'high'] } });
  assert.equal(gm.reasoningFor(CLIENT, 'high', ctx, true), '', 'reasoning: false wins even over a known model');
  assert.equal(gm.reasoningFor('hosted/client-think', 'medium', ctx, false), 'medium');
  assert.equal(gm.reasoningFor('hosted/probed', 'medium', ctx, false), 'high', 'the closest stronger level');
  assert.equal(gm.reasoningFor('hosted/probed', 'low', ctx, false), 'low');
  assert.equal(gm.reasoningFor('hosted/probed', 'max', ctx, false), '');
  assert.equal(gm.reasoningFor('hosted/probed', 'none', ctx, false), '');
  assert.equal(gm.reasoningFor('hosted/unknown', 'high', ctx, false), '');
  assert.equal(gm.reasoningFor(LARGE4, 'high', ctx, true), 'high');
  assert.equal(gm.reasoningFor(LARGE4, 'high', null, false), 'high', 'no context: as before');
});

// ---------------------------------------------------------------------------------------------------------------
// Flash (js/nocode_form_generate.js)

const FORM = { name: 'Satisfaction', language: 'fr', navigationMode: 'buttons', pages: [{ name: 'Avis', fields: [{ type: 'slider', name: 'note' }] }] };
const BANK = [{ id: 'fr1', lang: 'fr', u: 'Questionnaire de satisfaction', a: JSON.stringify(FORM) }];
const PARAMS = { request: 'Fais un questionnaire de satisfaction pour mon restaurant', token: 'tok-A', userId: 'alice' };

function loadFlash(symbols, list) {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(read('js/gateway_models.js'), sandbox);
  vm.runInContext(read('js/nocode_form_generate.js'), sandbox);
  sandbox.C8O.nocodeForms = {
    contract: options => (options.sections ? { sections: {}, remaining: [] } : { contractVersion: 't', quickReference: {}, types: [] }),
    compile: reduced => ({ status: 'ok', form: { compiled: reduced }, validation: { valid: true, issues: [], warnings: [] } }),
    validate: () => ({ validation: { valid: true, issues: [], warnings: [] } }),
    create: () => ({ status: 'ok', saved: true, id: 'form-1', validation: { valid: true, issues: [], warnings: [] } })
  };
  const state = { t: 1000, chats: [], answers: [], jobs: new Map(), store: new Map(), lists: 0, n: 0 };
  state.host = {
    now: () => state.t,
    uuid: () => 'uuid-' + (++state.n),
    pause: ms => { state.t += ms; },
    sha1: text => crypto.createHash('sha1').update(String(text)).digest('hex').slice(0, 12),
    fold: text => String(text).normalize('NFKD').replace(/[̀-ͯ]/g, ''),
    cached: (name, compute) => { if (!state.store.has(name)) state.store.set(name, compute()); return state.store.get(name); },
    bankDocs: () => BANK,
    readPrompt: () => '',
    writePrompt: () => {},
    jobs: () => ({ get: id => state.jobs.get(id), put: (id, job) => state.jobs.set(id, job), remove: id => state.jobs.delete(id), keys: () => [...state.jobs.keys()] }),
    gatewayKey: () => ({ key: KEY, source: 'server' }),
    gateway: (role, keyFn) => sandbox.C8O.gatewayModels.makeContext(role, {
      symbol: name => (symbols || {})[name] || '',
      listModels: url => { state.lists++; state.listKey = keyFn(); state.listUrl = url; return list; }
    }),
    startChat: (key, body, url) => {
      const answer = state.answers.shift();
      if (!answer) throw new Error('no answer scripted');
      state.chats.push({ key, url, body: JSON.parse(JSON.stringify(body)), answer });
      return answer;
    },
    awaitChat: answer => (answer.status ? { status: answer.status, body: answer.body || '', cost: '', callId: '' }
      : { status: 200, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(FORM) }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), cost: '0.001', callId: 'c' }),
    cancelChat: () => {},
    redact: text => String(text)
  };
  return { api: sandbox.C8O.nocodeFormGenerate, state };
}

test('Flash on our gateway with no new symbol: the same model, the same address, the same effort, no list read', () => {
  const { api, state } = loadFlash({}, null);
  state.answers.push({});
  const out = plain(api.run(Object.assign({ model: 'deepseek-v4-1-flash-1017', reasoning: 'medium' }, PARAMS), state.host));
  assert.equal(out.status, 'created');
  assert.equal(state.chats[0].body.model, DEEPSEEK);
  assert.equal(state.chats[0].body.reasoning_effort, 'high');
  assert.equal(state.chats[0].url, undefined, 'the default address (GATEWAY_URL of startChat)');
  assert.equal(state.lists, 0);
});

test('Flash on a gateway that lists only client-llm-27b: the panel\'s model at the gateway\'s address, no effort, no Large 4', () => {
  const { api, state } = loadFlash(ON_VLLM, ONLY_CLIENT);
  state.answers.push({ status: 503, body: '{"error":{"message":"busy"}}' });
  const out = plain(api.run(Object.assign({ model: 'client-llm-27b', reasoning: 'high' }, PARAMS), state.host));
  assert.equal(state.chats.length, 1, 'no fallback to a model the gateway does not list');
  assert.equal(state.chats[0].url, VLLM + '/chat/completions');
  assert.equal(state.chats[0].body.model, CLIENT);
  assert.equal('reasoning_effort' in state.chats[0].body, false, 'a model Flash does not know gets no effort');
  assert.equal(state.listKey, KEY, 'the list is read with the key of the call');
  assert.equal(out.status, 'error');
  assert.doesNotMatch(JSON.stringify(state.chats), /mistral\//, 'none of our names sent to that gateway');
});

test('Flash off or without a model answers its error before any model call', () => {
  let { api, state } = loadFlash(Object.assign({ 'agentbridge.gateway.flash_model': 'off' }, ON_VLLM), ONLY_CLIENT);
  let out = plain(api.run(PARAMS, state.host));
  assert.deepEqual(out, { status: 'error', error: { code: 'side_model_off',
    message: 'Flash is turned off on this server (global symbol agentbridge.gateway.flash_model = off).' } });
  assert.equal(state.chats.length, 0);
  ({ api, state } = loadFlash(ON_VLLM, ONLY_CLIENT));
  out = plain(api.run(Object.assign({ model: 'deepseek-v4-1-flash-1017' }, PARAMS), state.host));
  assert.equal(out.error.code, 'side_model_unavailable');
  assert.match(out.error.message, /^Flash has no model on this gateway/);
  assert.equal(state.chats.length, 0);
});

test('Flash falls back on the default model when the gateway refuses the chosen one and Large 4 is not listed', () => {
  const { api, state } = loadFlash(Object.assign({ 'agentbridge.gateway.flash_model': 'hosted_vllm/client-llm-70b',
    'agentbridge.gateway.default_model': 'client-llm-27b' }, ON_VLLM), { models: [CLIENT, 'hosted_vllm/client-llm-70b'], efforts: {} });
  state.answers.push({ status: 404, body: '{"error":{"message":"model not found"}}' }, {});
  const out = plain(api.run(PARAMS, state.host));
  assert.equal(out.status, 'created');
  assert.deepEqual(state.chats.map(c => c.body.model), ['hosted_vllm/client-llm-70b', CLIENT]);
  assert.deepEqual([out.modelFallback.from, out.modelFallback.to], ['hosted_vllm/client-llm-70b', CLIENT]);
  assert.equal(out.modelLabel, CLIENT);
});

test('Flash asks again without the effort after a 400 or 422 that does not name it; reasoning false sends none', () => {
  for (const status of [400, 422]) {
    const { api, state } = loadFlash({}, null);
    state.answers.push({ status, body: '{"detail":"Unprocessable request"}' }, {});
    const out = plain(api.run(Object.assign({ model: LARGE4, reasoning: 'medium' }, PARAMS), state.host));
    assert.equal(out.status, 'created', String(status));
    assert.equal(state.chats[0].body.reasoning_effort, 'medium');
    assert.equal('reasoning_effort' in state.chats[1].body, false);
    assert.equal(state.chats[1].body.model, LARGE4, 'the same model');
    assert.deepEqual(out.reasoningDropped, { model: LARGE4, level: 'medium', status });
    assert.equal(out.reasoning, 'default');
  }
  const { api, state } = loadFlash({}, null);
  state.answers.push({ status: 400, body: '{"error":{"message":"Prompt contains too many tokens"}}' });
  const out = plain(api.run(Object.assign({ model: LARGE4 }, PARAMS), state.host));
  assert.equal(out.status, 'error');
  assert.equal(state.chats.length, 1, 'no effort sent: nothing to drop');

  const off = loadFlash({ 'agentbridge.gateway.models': '{"mistral-large-4": {"reasoning": false}}' }, null);
  off.state.answers.push({});
  off.api.run(Object.assign({ model: LARGE4, reasoning: 'high' }, PARAMS), off.state.host);
  assert.equal('reasoning_effort' in off.state.chats[0].body, false);
});

// ---------------------------------------------------------------------------------------------------------------
// image-describe (js/tools_image_describe.js) and the preview capture

function loadDescribe(withModule) {
  const sandbox = { C8O: {} };
  if (withModule) vm.runInNewContext(read('js/gateway_models.js'), sandbox);
  vm.runInNewContext(read('js/tools_image_describe.js'), sandbox);
  return sandbox.C8O;
}

function describeHost(C8O, symbols, list, replies) {
  const seen = { posts: [], lists: 0 };
  const h = {
    readKey: () => KEY,
    readImageFile: p => ({ bytes: PNG, path: '/ws/' + p }),
    decodeBase64: text => Buffer.from(text, 'base64'),
    encodeBase64: bytes => Buffer.from(bytes).toString('base64'),
    post: (url, key, body) => {
      seen.posts.push({ url, body: JSON.parse(body) });
      const reply = (replies || []).shift() || { status: 200 };
      return { status: reply.status, body: reply.body || JSON.stringify({ model: JSON.parse(body).model, choices: [{ message: { content: 'A form.' }, finish_reason: 'stop' }], usage: {} }), header: () => '' };
    },
    now: (() => { let t = 1000; return () => (t += 100); })()
  };
  if (symbols) {
    h.gateway = (role, keyFn) => C8O.gatewayModels.makeContext(role, {
      symbol: name => symbols[name] || '', listModels: () => { seen.lists++; seen.key = keyFn(); return list; }
    });
  }
  return { h, seen };
}

test('image-describe on our gateway with no new symbol: the same request as before', () => {
  const C8O = loadDescribe(true);
  const { h, seen } = describeHost(C8O, {}, null);
  const result = C8O.imageDescribe.run({ path: 'a.png', conversationModel: DEEPSEEK }, h);
  assert.equal(seen.posts[0].url, 'https://llm.convertigo.com/v1/chat/completions');
  assert.equal(seen.posts[0].body.model, DEEPSEEK);
  assert.equal(seen.posts[0].body.reasoning_effort, 'none');
  assert.equal(result.description, 'A form.');
  assert.equal(seen.lists, 0);
});

test('image-describe on another gateway: the vision symbol at its address, no effort for a model nobody knows, never Large 4', () => {
  const C8O = loadDescribe(true);
  const symbols = Object.assign({ 'agentbridge.gateway.vision_model': 'client-vision-9b' }, ON_VLLM);
  const { h, seen } = describeHost(C8O, symbols, { models: [CLIENT, 'hosted_vllm/client-vision-9b'], efforts: {} },
    [{ status: 503, body: '{"error":{"message":"busy"}}' }]);
  assert.throws(() => C8O.imageDescribe.run({ path: 'a.png', conversationModel: DEEPSEEK }, h), /HTTP 503/);
  assert.equal(seen.posts.length, 1, 'no fallback to Large 4, which the gateway does not list');
  assert.equal(seen.posts[0].url, VLLM + '/chat/completions');
  assert.equal(seen.posts[0].body.model, 'hosted_vllm/client-vision-9b');
  assert.equal('reasoning_effort' in seen.posts[0].body, false);
  assert.equal(seen.key, KEY);

  const blocked = describeHost(C8O, symbols, { models: ['hosted_vllm/client-vision-9b'], efforts: {} }, [{ status: 407, body: '' }]);
  assert.throws(() => C8O.imageDescribe.run({ path: 'a.png' }, blocked.h), e => /^The LLM gateway llm\.client\.example could not be reached/.test(e.message)
    && e.gatewayBlocked.host === 'llm.client.example');
});

test('image-describe off or without a model: an error with its code before any model call', () => {
  const C8O = loadDescribe(true);
  let run = describeHost(C8O, Object.assign({ 'agentbridge.gateway.vision_model': 'off' }, ON_VLLM), ONLY_CLIENT);
  assert.throws(() => C8O.imageDescribe.run({ path: 'a.png', model: CLIENT }, run.h), e => e.code === 'side_model_off' &&
    e.message === 'side_model_off: Image description is turned off on this server (global symbol agentbridge.gateway.vision_model = off).');
  assert.equal(run.seen.posts.length, 0);
  run = describeHost(C8O, ON_VLLM, ONLY_CLIENT);
  assert.throws(() => C8O.imageDescribe.run({ path: 'a.png', conversationModel: DEEPSEEK }, run.h), e => e.code === 'side_model_unavailable' &&
    /^side_model_unavailable: Image description has no model on this gateway: it lists none of the models image description uses \(/.test(e.message));
  assert.equal(run.seen.posts.length, 0);
});

test('image-describe asks again without reasoning_effort after any 400 or 422, even when the body does not name it', () => {
  for (const status of [400, 422]) {
    const C8O = loadDescribe(true);
    const { h, seen } = describeHost(C8O, {}, null, [{ status, body: '{"detail":"Bad Request"}' }]);
    const result = C8O.imageDescribe.run({ path: 'a.png', model: DEEPSEEK }, h);
    assert.equal(seen.posts.length, 2);
    assert.equal(seen.posts[0].body.reasoning_effort, 'none');
    assert.equal('reasoning_effort' in seen.posts[1].body, false);
    assert.equal(result.reasoning, 'model default');
  }
});

test('the Agent Bridge loads image-describe on its own: the default address for its rewrite, its model, its hooks', () => {
  const api = new Function('C8O', read('js/tools_image_describe.js') + '\nreturn C8O.imageDescribe;')({});
  assert.equal(api.GATEWAY_URL, 'https://llm.convertigo.com/v1');
  assert.equal(api.gatewayUrl(), 'https://llm.convertigo.com/v1');
  const { h, seen } = describeHost(null, null, null);
  api.run({ path: 'a.png', model: 'client-llm-27b' }, h);
  assert.equal(seen.posts[0].url, api.GATEWAY_URL + '/chat/completions', 'the prefix the Bridge rewrites');
  assert.equal(seen.posts[0].body.model, 'client-llm-27b');
  assert.equal(seen.posts[0].body.reasoning_effort, 'none');
  const hooked = describeHost(null, null, null);
  hooked.h.reasoningAllowed = model => model !== 'client-llm-27b';
  api.run({ path: 'a.png', model: 'client-llm-27b' }, hooked.h);
  assert.equal('reasoning_effort' in hooked.seen.posts[0].body, false);
  const named = describeHost(null, null, null, [{ status: 403, body: '<html>blocked</html>' }]);
  named.h.gatewayUrl = () => VLLM + '/';
  assert.throws(() => api.run({ path: 'a.png', model: 'client-llm-27b' }, named.h), e => e.gatewayBlocked.host === 'llm.client.example');
  assert.equal(named.seen.posts[0].url, VLLM + '/chat/completions');
});

test('the preview capture keeps the capture and says why it was not described', () => {
  const sandbox = { C8O: {} };
  vm.runInNewContext(read('js/nocode_preview_capture.js'), sandbox);
  const store = new Map();
  let now = 1793000000000;
  class FakeMap {
    constructor() { this.m = new Map(); }
    get(k) { return this.m.has(k) ? this.m.get(k) : null; }
    put(k, v) { this.m.set(k, v); }
    remove(k) { this.m.delete(k); }
    putIfAbsent(k, v) { if (!this.m.has(k)) this.m.set(k, v); return null; }
    replace(k, before, after) { if (this.m.get(k) !== before) return false; this.m.set(k, after); return true; }
    keySet() { const keys = [...this.m.keys()]; return { toArray: () => keys }; }
  }
  const off = new Error('side_model_off: Image description is turned off on this server (global symbol agentbridge.gateway.vision_model = off).');
  off.code = 'side_model_off';
  const host = {
    header: name => (name === 'X-Convertigo-Conversation-Id' ? 'agent-1' : ''),
    server: () => ({ get: k => (store.has(k) ? store.get(k) : null), set: (k, v) => store.set(k, v) }),
    newMap: () => new FakeMap(),
    getForm: id => ({ status: 'ok', form: { _id: id, name: 'Congés' }, authentication: { authenticated: true, user: 'g@example.com' } }),
    describe: () => { throw off; },
    now: () => now,
    sleep: ms => {
      const map = store.get('lib_ConvertigoAssistant.hostRequests').get('agent-1');
      const r = JSON.parse(map.get('cap-u1'));
      map.put(r.id, JSON.stringify(Object.assign(r, { status: 'done', result: { path: 'att/preview.png', absolutePath: '/ws/att/preview.png', width: 780, height: 1688 } })));
      now += ms;
    },
    uuid: () => 'u1'
  };
  const answer = sandbox.C8O.nocodePreviewCapture.run({ formId: 'f1', device: 'mobile' }, host);
  assert.equal(answer.status, 'captured');
  assert.equal(answer.path, 'att/preview.png');
  assert.equal(answer.description, undefined);
  assert.equal(answer.descriptionError, 'The capture is saved but could not be described: ' + off.message);
});

// ---------------------------------------------------------------------------------------------------------------
// The verifier (js/subagents.js, js/tools_browser_verify.js, node/browser_verify_agent.cjs)

function loadVerifier() {
  const sandbox = { C8O: { mcpAuth: { authenticateRequest: () => ({ authenticated: true, kind: 'token', scope: 'mcp:full' }) } } };
  for (const file of ['js/gateway_models.js', 'js/conversation_model.js', 'js/subagents.js', 'js/tools_browser_verify.js', 'js/tools_subagent_run.js']) {
    vm.runInNewContext(read(file), sandbox);
  }
  return sandbox.C8O;
}

function verifierHost(C8O, symbols, list) {
  const seen = { starts: [], runs: 0 };
  let clock = 1000;
  let meta = null;
  const RUN = 'verify-20261214-101500-0a1b2c3d';
  const h = {
    readKey: () => KEY,
    readSettings: () => ({}),
    gateway: (role, keyFn) => C8O.gatewayModels.makeContext(role, { symbol: name => symbols[name] || '', listModels: () => { seen.key = keyFn(); return list; } }),
    cdpEndpoint: () => 'http://127.0.0.1:45991',
    probe: () => true,
    nodePath: () => '/node',
    playwrightModule: () => '/playwright-core',
    scriptPath: () => '/browser_verify_agent.cjs',
    workspaceRoot: () => '/ws',
    newRun: () => { seen.runs++; return { runId: RUN, outDir: '/ws/subagents/' + RUN }; },
    lock: () => '/ws/subagents/.lock-x',
    unlock: () => {},
    start: (command, env, stdinText, outDir, m) => { meta = m; seen.starts.push({ config: JSON.parse(stdinText), meta: m }); },
    readRun: id => (meta === null || id !== RUN ? { exists: false } : {
      exists: true, runId: id, outDir: '/ws/subagents/' + id, profile: meta.profile, runner: meta.runner, model: meta.model, task: meta.task,
      limits: meta.limits, output: JSON.stringify({ ok: true, report: { verdict: 'passed', summary: 's', checks: [] }, screenshots: [], turns: 1, usage: {} }) + '\n',
      alive: false, startedAt: 1000, activity: [], screenshots: []
    }),
    now: () => clock,
    sleep: ms => { clock += ms; }
  };
  return { h, seen };
}
const VERIFY = { url: 'http://localhost:4200/contacts', paths: ['Open the contacts list'], conversationModel: DEEPSEEK };

test('the verifier on our gateway with no new symbol: the runner gets the same address, model and fallback as before', () => {
  const C8O = loadVerifier();
  const { h, seen } = verifierHost(C8O, {}, null);
  C8O.browserVerify.run(Object.assign({}, VERIFY), h);
  const config = seen.starts[0].config;
  assert.deepEqual([config.gatewayUrl, config.model, config.fallbackModel], ['https://llm.convertigo.com/v1', DEEPSEEK, LARGE4]);
  assert.deepEqual(config.noReasoningModels, []);
});

test('the verifier on another gateway: its address, the vision symbol, no effort for a model nobody knows', () => {
  const C8O = loadVerifier();
  const { h, seen } = verifierHost(C8O, Object.assign({ 'agentbridge.gateway.verifier_model': 'client-vision-9b' }, ON_VLLM),
    { models: [CLIENT, 'hosted_vllm/client-vision-9b'], efforts: {} });
  C8O.browserVerify.run(Object.assign({}, VERIFY), h);
  const config = seen.starts[0].config;
  assert.deepEqual([config.gatewayUrl, config.model, config.fallbackModel], [VLLM, 'hosted_vllm/client-vision-9b', '']);
  assert.deepEqual(config.noReasoningModels, ['hosted_vllm/client-vision-9b']);
  assert.equal(seen.key, KEY);
  const sub = verifierHost(C8O, Object.assign({ 'agentbridge.gateway.default_model': 'client-llm-27b',
    'agentbridge.gateway.models': '{"client-llm-27b": {"images": true}}' }, ON_VLLM), ONLY_CLIENT);
  C8O.subagents.run({ profile: 'verifier', task: 'Open the contacts list', inputs: { url: 'http://localhost:4200/contacts' }, conversationModel: DEEPSEEK },
    sub.h, C8O.subagentRun.runners(), {});
  assert.deepEqual([sub.seen.starts[0].config.gatewayUrl, sub.seen.starts[0].config.model], [VLLM, CLIENT]);
});

test('the verifier off or without a model: a clear failure, and no run', () => {
  const C8O = loadVerifier();
  let run = verifierHost(C8O, Object.assign({ 'agentbridge.gateway.verifier_model': 'disabled' }, ON_VLLM), ONLY_CLIENT);
  assert.throws(() => C8O.browserVerify.run(Object.assign({}, VERIFY), run.h), e => e.code === 'side_model_off' &&
    e.message === 'side_model_off: The verifier is turned off on this server (global symbol agentbridge.gateway.verifier_model = off).');
  assert.equal(run.seen.runs, 0);
  run = verifierHost(C8O, ON_VLLM, ONLY_CLIENT);
  assert.throws(() => C8O.browserVerify.run(Object.assign({}, VERIFY), run.h), e => e.code === 'side_model_unavailable' &&
    /^side_model_unavailable: The verifier has no model on this gateway: it lists none of the models the verifier uses \(mistral\/deepseek-v4-1-flash-1017, mistral\/mistral-large-4\)\. /.test(e.message));
  assert.equal(run.seen.runs, 0);
  assert.equal(run.seen.starts.length, 0);
});

function fakeResponse(status, body) {
  return { status, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}
const completion = { model: CLIENT, choices: [{ message: { role: 'assistant', content: '', tool_calls: [] } }], usage: { prompt_tokens: 10, completion_tokens: 5 } };

test('the runner: no effort for the models of noReasoningModels; any 400 or 422 drops the effort once', async () => {
  const sent = [];
  let replies = [fakeResponse(200, completion), fakeResponse(200, completion)];
  let config = agent.normalizeConfig({ cdpEndpoint: 'http://127.0.0.1:1', outDir: '/tmp/x', paths: ['x'], gatewayUrl: VLLM, model: CLIENT,
    noReasoningModels: [CLIENT] });
  assert.deepEqual(config.noReasoningModels, [CLIENT]);
  let gateway = agent.createGateway(config, KEY, async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return replies.shift(); });
  await gateway.complete([{ role: 'user', content: 'x' }]);
  await gateway.complete([{ role: 'user', content: 'y' }], { reasoning: 'low' });
  assert.equal(sent[0].url, VLLM + '/chat/completions');
  assert.equal('reasoning_effort' in sent[0].body, false);
  assert.equal('reasoning_effort' in sent[1].body, false, 'not even a level the call asks');

  for (const status of [400, 422]) {
    sent.length = 0;
    replies = [fakeResponse(status, { detail: 'Bad Request' }), fakeResponse(200, completion), fakeResponse(200, completion)];
    config = agent.normalizeConfig({ cdpEndpoint: 'http://127.0.0.1:1', outDir: '/tmp/x', paths: ['x'], model: DEEPSEEK });
    gateway = agent.createGateway(config, KEY, async (url, init) => { sent.push({ body: JSON.parse(init.body) }); return replies.shift(); });
    await gateway.complete([{ role: 'user', content: 'x' }]);
    await gateway.complete([{ role: 'user', content: 'y' }]);
    assert.equal(sent[0].body.reasoning_effort, 'none');
    assert.equal('reasoning_effort' in sent[1].body, false, status + ': asked again without it');
    assert.equal('reasoning_effort' in sent[2].body, false, 'and not sent again in the walk once that passed');
  }
});
