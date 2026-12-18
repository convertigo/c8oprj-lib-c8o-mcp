const { guidanceText } = require('../helpers/guide_transport.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'js/tools_image_describe.js'), 'utf8');
const KEY = 'sk-test-0123456789abcdef';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const WEBP = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1');

function load(auth) {
  const sandbox = { C8O: { mcpAuth: { authenticateRequest: () => auth } } };
  vm.runInNewContext(source, sandbox);
  return sandbox.C8O.imageDescribe;
}

function gatewayBody(extra) {
  return JSON.stringify(Object.assign({
    model: 'mistral/mistral-large-4',
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'A login form with a blue Save button.' } }],
    usage: { prompt_tokens: 1200, completion_tokens: 150, total_tokens: 1350, completion_tokens_details: { reasoning_tokens: 90 }, prompt_tokens_details: { cached_tokens: 0 } }
  }, extra || {}));
}

function host(overrides) {
  const seen = { posts: [] };
  const h = Object.assign({
    readKey: () => KEY,
    readImageFile: p => ({ bytes: PNG, path: '/ws/' + p }),
    decodeBase64: text => Buffer.from(text, 'base64'),
    encodeBase64: bytes => Buffer.from(bytes).toString('base64'),
    post: (url, key, body, timeoutMs) => {
      seen.posts.push({ url, key, body: JSON.parse(body), timeoutMs });
      return { status: 200, body: gatewayBody(), header: name => ({ 'x-litellm-response-cost': '0.0042', 'x-litellm-call-id': 'call-1' })[name] || '' };
    },
    now: (() => { let t = 1000; return () => (t += 250); })()
  }, overrides || {});
  return { h, seen };
}

test('the image type comes from its content: PNG, JPEG and WebP only', () => {
  const api = load();
  assert.equal(api.detectMimeType(PNG), 'image/png');
  assert.equal(api.detectMimeType(JPEG), 'image/jpeg');
  assert.equal(api.detectMimeType(WEBP), 'image/webp');
  assert.equal(api.detectMimeType(Buffer.from('GIF89a......')), '');
  assert.equal(api.detectMimeType(Buffer.from('sk-not-an-image')), '');
  // Java byte[] values are signed.
  assert.equal(api.detectMimeType([-1, -40, -1, 0]), 'image/jpeg');
});

test('a file is sent as a data URL to the default vision model, and its usage and cost come back', () => {
  const api = load();
  const { h, seen } = host();
  const result = api.run({ path: '.playwright-mcp/page.png', question: 'Is the Save button visible?' }, h);
  assert.equal(seen.posts.length, 1);
  const post = seen.posts[0];
  assert.equal(post.url, 'https://llm.convertigo.com/v1/chat/completions');
  assert.equal(post.key, KEY);
  assert.equal(post.body.model, 'mistral/mistral-large-4');
  assert.equal(post.body.max_tokens, 2000);
  // Large 4 refuses reasoning_effort none (HTTP 400, 08/12): left out at once, one request instead of two.
  assert.equal('reasoning_effort' in post.body, false, 'Large 4 reasons at its default, without a refused first request');
  assert.equal(result.reasoning, 'model default');
  const user = post.body.messages[1].content;
  assert.equal(user[0].text, 'Is the Save button visible?');
  assert.equal(user[1].image_url.url, 'data:image/png;base64,' + PNG.toString('base64'));
  assert.doesNotMatch(JSON.stringify(post.body), new RegExp(KEY));
  assert.equal(result.description, 'A login form with a blue Save button.');
  assert.deepEqual(JSON.parse(JSON.stringify(result.usage)), {
    tool: 'image-describe', callId: 'call-1', model: 'mistral/mistral-large-4', inputTokens: 1200, cachedTokens: 0, outputTokens: 150,
    reasoningTokens: 90, totalTokens: 1350, cost: 0.0042, currency: 'USD', durationMs: 250
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result.image)), { source: 'file', path: '/ws/.playwright-mcp/page.png', mimeType: 'image/png', bytes: PNG.length });
  assert.doesNotMatch(JSON.stringify(result), new RegExp(KEY));
});

test('base64 and data URLs are accepted; the model and the budget can be chosen', () => {
  const api = load();
  const { h, seen } = host();
  const result = api.run({ base64: 'data:image/png;base64,' + PNG.toString('base64'), model: 'other/vision', maxTokens: '99999' }, h);
  assert.equal(seen.posts[0].body.model, 'other/vision');
  assert.equal(seen.posts[0].body.max_tokens, 8000);
  assert.match(seen.posts[0].body.messages[1].content[0].text, /^Describe this screenshot/);
  assert.equal(result.image.source, 'base64');
  assert.throws(() => api.run({ base64: 'not base64 at all!' }, host().h), /base64 must be/);
});

test('reasoning high is passed on, and a model without that level is asked again with its default', () => {
  const api = load();
  const high = host();
  api.run({ path: 'a.png', reasoning: 'HIGH' }, high.h);
  assert.equal(high.seen.posts[0].body.reasoning_effort, 'high');
  assert.throws(() => api.run({ path: 'a.png', reasoning: 'low' }, host().h), /reasoning must be none or high/);
  const bodies = [];
  const retry = host({ post: (url, key, body) => {
    bodies.push(JSON.parse(body));
    return bodies.length === 1
      ? { status: 400, body: JSON.stringify({ error: { message: 'reasoning_effort none is not supported for this model' } }), header: () => '' }
      : { status: 200, body: gatewayBody(), header: () => '' };
  } });
  const result = api.run({ path: 'a.png', model: 'other/vision' }, retry.h);
  assert.equal(bodies.length, 2);
  assert.equal('reasoning_effort' in bodies[1], false);
  assert.equal(result.reasoning, 'model default');
  assert.equal(result.description, 'A login form with a blue Save button.');
});

test('a reasoning level the model refuses is left out at once; a model that takes none keeps it (08/12)', () => {
  const api = load();
  assert.equal(api.refusesReasoning('mistral/mistral-large-4', 'none'), true);
  assert.equal(api.refusesReasoning('mistral-large-4', 'NONE'), true);
  assert.equal(api.refusesReasoning('mistral/mistral-large-4', 'high'), false, 'Large 4 takes high');
  assert.equal(api.refusesReasoning('mistral/deepseek-v4-1-flash-1017', 'none'), false);
  assert.equal(api.refusesReasoning('mistral/mistral-large-40', 'none'), false, 'another model');
  assert.equal(api.refusesReasoning('mistral/mistral-large-4', ''), false);
  for (const name of ['mistral/mistral-5-0-flash', 'mistral-5-nano', 'mistral/mistral-5-0-nano-2512']) {
    assert.equal(api.refusesReasoning(name, 'none'), true, name);
    assert.equal(api.refusesReasoning(name, 'medium'), true, name);
    assert.equal(api.refusesReasoning(name, 'high'), false, name + ' takes high');
  }
  assert.equal(api.refusesReasoning('mistral/mistral-5-0-flash-lite', 'none'), false, 'another model');
  const deepseek = host();
  const result = api.run({ path: 'a.png', model: 'mistral/deepseek-v4-1-flash-1017' }, deepseek.h);
  assert.equal(deepseek.seen.posts.length, 1);
  assert.equal(deepseek.seen.posts[0].body.reasoning_effort, 'none', 'DeepSeek V4.1 Flash keeps none');
  assert.equal(result.reasoning, 'none');
  const large = host();
  api.run({ path: 'a.png', reasoning: 'high' }, large.h);
  assert.equal(large.seen.posts.length, 1);
  assert.equal(large.seen.posts[0].body.reasoning_effort, 'high');
  // The verifier keeps the same list.
  const fs = require('node:fs');
  const path = require('node:path');
  const listOf = file => /var REFUSED_REASONING = (\[[\s\S]*?\]);/.exec(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'))[1].replace(/\s+/g, ' ');
  assert.equal(listOf('node/browser_verify_agent.cjs'), listOf('js/tools_image_describe.js'));
});

test('the whole call is bounded to 45 s: the second request only gets what is left of that budget', () => {
  const api = load();
  assert.equal(api.CALL_DEADLINE_MS, 45000);
  const { h, seen } = host();
  api.run({ path: 'a.png' }, h);
  assert.equal(seen.posts[0].timeoutMs, 45000, 'the first request never gets more than the call budget');
  let clock = 0;
  const timeouts = [];
  const retry = host({
    now: () => clock,
    post: (url, key, body, timeoutMs) => {
      timeouts.push(timeoutMs);
      if (timeouts.length === 1) {
        clock += 12000;
        return { status: 400, body: JSON.stringify({ error: { message: 'reasoning_effort none is not supported' } }), header: () => '' };
      }
      clock += 3000;
      return { status: 200, body: gatewayBody(), header: () => '' };
    }
  });
  const result = api.run({ path: 'a.png', model: 'other/vision' }, retry.h);
  assert.deepEqual(timeouts, [45000, 33000], 'the second request shares the deadline of the first');
  assert.equal(result.usage.durationMs, 15000);
});

test('no second request when too little of the budget is left after a reasoning refusal', () => {
  const api = load();
  let clock = 0;
  let posts = 0;
  const late = host({
    now: () => clock,
    post: () => {
      posts++;
      clock += 42000;
      return { status: 400, body: JSON.stringify({ error: { message: 'reasoning_effort none is not supported' } }), header: () => '' };
    }
  });
  assert.throws(() => api.run({ path: 'a.png', model: 'other/vision' }, late.h), e =>
    /stopped after 42 s/.test(e.message) && /bounded to 45 s/.test(e.message) && /too little time was left/.test(e.message) &&
    /smaller image/.test(e.message) && /or go on without the description/.test(e.message));
  assert.equal(posts, 1);
});

test('a request cut by the deadline gives a clear answer, never a bare timeout, and never the key', () => {
  const api = load();
  let clock = 0;
  const slow = host({
    now: () => clock,
    post: (url, key, body, timeoutMs) => {
      clock += timeoutMs;
      const e = new Error('request timed out for ' + KEY);
      e.timeout = true;
      throw e;
    }
  });
  assert.throws(() => api.run({ path: 'a.png' }, slow.h), e =>
    /^image-describe stopped after 45 s: the vision model did not answer the request in time\./.test(e.message) &&
    /Retry at most once with a smaller image/.test(e.message) && /mistral\/mistral-large-4/.test(e.message) && !e.message.includes(KEY));
  // A failure that is not flagged as a timeout but ends past the deadline is reported the same way.
  let clock2 = 0;
  const stalled = host({
    now: () => clock2,
    post: () => { clock2 += 46000; throw new Error('stream closed'); }
  });
  assert.throws(() => api.run({ path: 'a.png' }, stalled.h), /stopped after 46 s.*did not answer the request in time/);
});

test('exactly one image is required and only images are sent', () => {
  const api = load();
  assert.throws(() => api.run({}, host().h), /exactly one image/);
  assert.throws(() => api.run({ path: 'a.png', base64: PNG.toString('base64') }, host().h), /exactly one image/);
  const { h, seen } = host({ readImageFile: () => ({ bytes: Buffer.from(KEY), path: '/ws/agents/convertigo/llm-api-key' }) });
  assert.throws(() => api.run({ path: 'agents/convertigo/llm-api-key' }, h), /Only PNG, JPEG and WebP/);
  assert.equal(seen.posts.length, 0);
  assert.throws(() => api.run({ path: 'big.png' }, host({ readImageFile: () => ({ bytes: { length: 11 * 1024 * 1024 }, path: 'x' }) }).h), /larger than 10 MB/);
});

test('without a key nothing is sent', () => {
  const api = load();
  const { h, seen } = host({ readKey: () => '' });
  assert.throws(() => api.run({ path: 'a.png' }, h), /No Convertigo agent key/);
  assert.equal(seen.posts.length, 0);
});

test('gateway errors never echo the key and point to a vision model', () => {
  const api = load();
  const refused = host({ post: () => ({ status: 400, body: JSON.stringify({ error: { message: 'Image input is not enabled for this model' } }), header: () => '' }) });
  assert.throws(() => api.run({ path: 'a.png', model: 'mistral/zai-glm-5-3' }, refused.h), /HTTP 400.*Image input is not enabled.*mistral\/mistral-large-4/);
  const auth = host({ post: () => ({ status: 401, body: JSON.stringify({ error: { message: 'Invalid proxy server token passed. Received API Key = ' + KEY + ', sk-other-key-1234' } }), header: () => '' }) });
  try {
    api.run({ path: 'a.png' }, auth.h);
    assert.fail('expected an error');
  } catch (e) {
    assert.match(e.message, /HTTP 401/);
    assert.match(e.message, /agent key/);
    assert.doesNotMatch(e.message, /sk-test-0123|sk-other-key/);
  }
  const down = host({ post: () => { throw new Error('connect timed out with ' + KEY); } });
  assert.throws(() => api.run({ path: 'a.png' }, down.h), e => /could not be reached/.test(e.message) && !e.message.includes(KEY));
});

test('a 401, or a 403 with a LiteLLM error, is a refused key; another 403, a 407 or a refused tunnel is the network', () => {
  const api = load();
  const liteLlm403 = JSON.stringify({ error: { message: 'team not allowed to access model', type: 'team_model_access_denied', param: 'model', code: '403' } });
  assert.equal(api.gatewayAccessVerdict(401, '<html>proxy</html>'), 'rejected');
  assert.equal(api.gatewayAccessVerdict(403, liteLlm403), 'rejected');
  assert.equal(api.gatewayAccessVerdict(403, JSON.stringify({ error: { type: 'auth_error' } })), 'rejected');
  assert.equal(api.gatewayAccessVerdict(403, '<!DOCTYPE html><title>McAfee Web Gateway</title>'), 'blocked');
  assert.equal(api.gatewayAccessVerdict(403, ''), 'blocked');
  assert.equal(api.gatewayAccessVerdict(403, JSON.stringify({ message: 'Forbidden' })), 'blocked', 'another JSON is not LiteLLM');
  assert.equal(api.gatewayAccessVerdict(403, JSON.stringify({ error: 'Forbidden' })), 'blocked', 'error must be an object');
  assert.equal(api.gatewayAccessVerdict(407, ''), 'blocked');
  assert.equal(api.gatewayAccessVerdict(500, ''), '');
  assert.equal(api.tunnelRefusalStatus('Tunnel failed, got: 403'), 403);
  assert.equal(api.tunnelRefusalStatus('Unable to tunnel through proxy. Proxy returns "HTTP/1.1 407 Proxy Authentication Required"'), 407);
  assert.equal(api.tunnelRefusalStatus('CONNECT refused by proxy: HTTP/1.1 403 Forbidden'), 403);
  assert.equal(api.tunnelRefusalStatus('connect timed out'), 0);
});

test('a proxy page in 403 says the network blocked the gateway, names only its host and status, and is not retried', () => {
  const api = load();
  const page = '<!DOCTYPE html><html><head><title>McAfee Web Gateway - Notification</title></head><body>URL blocked: ' +
    'https://llm.convertigo.com/v1/chat/completions category Uncategorized. Contact it-support@example.com ' + KEY + '</body></html>';
  const posts = [];
  const blocked = host({ post: (url, key, body) => { posts.push(JSON.parse(body).model); return { status: 403, body: page, header: () => '' }; } });
  try {
    api.run({ path: 'a.png', conversationModel: 'mistral/zai-glm-5-3' }, blocked.h);
    assert.fail('expected an error');
  } catch (e) {
    assert.match(e.message, /llm\.convertigo\.com could not be reached through the network \(HTTP 403 from a proxy or firewall/);
    assert.match(e.message, /agent key was not checked/);
    assert.doesNotMatch(e.message, /Check the Convertigo agent key/);
    assert.doesNotMatch(e.message, /McAfee|URL blocked|it-support|<html|chat\/completions|sk-test/, 'nothing of the proxy page');
    assert.deepEqual({ ...e.gatewayBlocked }, { status: 403, host: 'llm.convertigo.com' });
  }
  assert.equal(posts.length, 1, 'the default model goes through the same proxy: no fallback');

  const auth407 = host({ post: () => ({ status: 407, body: '<html>Proxy Authentication Required</html>', header: () => '' }) });
  assert.throws(() => api.run({ path: 'a.png' }, auth407.h), e => /HTTP 407: the proxy asks for authentication/.test(e.message) &&
    /proxy settings of the Convertigo engine/.test(e.message) && !/Proxy Authentication Required|agent key of this Studio/.test(e.message));

  const tunnel = host({ post: () => { throw new Error('Tunnel failed, got: 403'); } });
  assert.throws(() => api.run({ path: 'a.png' }, tunnel.h), e => /through the network \(HTTP 403 from a proxy or firewall/.test(e.message) &&
    !/could not be reached: /.test(e.message));
});

test('a LiteLLM 403 still points to the key and still tries the default model', () => {
  const api = load();
  const posts = [];
  const denied = JSON.stringify({ error: { message: 'team not allowed to access model mistral/zai-glm-5-3', type: 'team_model_access_denied', param: 'model', code: '403' } });
  const refused = host({ post: (url, key, body) => { posts.push(JSON.parse(body).model); return { status: 403, body: denied, header: () => '' }; } });
  assert.throws(() => api.run({ path: 'a.png', conversationModel: 'mistral/zai-glm-5-3' }, refused.h),
    e => /HTTP 403\): team not allowed/.test(e.message) && /Check the Convertigo agent key/.test(e.message) && !/through the network/.test(e.message));
  assert.deepEqual(posts, ['mistral/zai-glm-5-3', 'mistral/mistral-large-4']);
});

test('a cut answer is flagged, and a missing cost stays null', () => {
  const api = load();
  const { h } = host({ post: () => ({ status: 200, body: gatewayBody({ choices: [{ finish_reason: 'length', message: { content: '' } }] }), header: () => '' }) });
  const result = api.run({ path: 'a.png' }, h);
  assert.equal(result.truncated, true);
  assert.match(result.warning, /maxTokens/);
  assert.equal(result.usage.cost, null);
  assert.equal(result.usage.currency, '');
  assert.equal(result.usage.callId, '', 'no gateway id and no body id');
});

test('only a full MCP bearer can spend gateway credits', () => {
  for (const auth of [{ authenticated: false }, { authenticated: true, kind: 'nocode', scope: 'mcp:full' }, { authenticated: true, kind: 'token', scope: 'nocode' }]) {
    assert.throws(() => load(auth).execute({}, { path: 'a.png' }), /full Convertigo MCP bearer/);
  }
});

test('the tool is declared, documented and kept out of the NoCode profile', () => {
  const project = fs.readFileSync(path.join(root, 'c8oProject.yaml'), 'utf8');
  assert.match(project, /↓tools_image_describe \[sequences\.GenericSequence\]: 🗏 sequences\/tools_image_describe\.yaml/);
  const sequence = fs.readFileSync(path.join(root, '_c8oProject/sequences/tools_image_describe.yaml'), 'utf8');
  assert.match(sequence, /include\("js\/mcp_auth\.js"\)/);
  assert.match(sequence, /C8O\.imageDescribe\.execute\(context,/);
  assert.match(fs.readFileSync(path.join(root, 'TOOLS.md'), 'utf8'), /\| `image-describe` \| `tools_image_describe` \|/);
  assert.match(fs.readFileSync(path.join(root, 'js/setup_vibe.js'), 'utf8'), /"Convertigo_image-describe"/);
  assert.match(guidanceText('resources/convertigo_common_skill.md'), /`image-describe\(\{path:/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'js/nocode_tool_policy.js'), 'utf8'), /tools_image_describe/);
});

test('a caller inside a longer tool call can give a shorter budget (budgetMs), never a longer one', () => {
  const api = load();
  const short = host();
  api.run({ path: 'a.png', budgetMs: 21000 }, short.h);
  assert.equal(short.seen.posts[0].timeoutMs, 21000);
  const long = host();
  api.run({ path: 'a.png', budgetMs: 90000 }, long.h);
  assert.equal(long.seen.posts[0].timeoutMs, 45000, 'never more than CALL_DEADLINE_MS');
  const tiny = host();
  api.run({ path: 'a.png', budgetMs: 100 }, tiny.h);
  assert.equal(tiny.seen.posts[0].timeoutMs, api.RETRY_MIN_MS, 'at least RETRY_MIN_MS');
});
