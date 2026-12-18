// The server's gateway key for the MCP's own gateway calls (Flash form generator, sub-agents, image description, the
// No Code preview capture): one resolver, C8O.tigoServerGatewayKey, copied the same in each entry script as the storage
// contract is. Order of lib_ConvertigoAgentBridge: the ciphered global symbol agentbridge.gateway.apikey.secret when set,
// else the first line of <agents>/convertigo/llm-api-key, else CONVERTIGO_LLM_API_KEY. The key is never in an error.
// node --test tests/scripts/validate_gateway_key_contract.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const START = '// Shared gateway key contract';
const END = '// End shared gateway key contract.';
const READERS = ['nocode_form_generate.js', 'nocode_preview_capture.js', 'subagents.js', 'tools_image_describe.js'];
const read = name => fs.readFileSync(path.join(root, 'js', name), 'utf8');
const block = name => { const text = read(name); return text.substring(text.indexOf(START), text.indexOf(END) + END.length); };

const SYMBOL_KEY = 'sk-symbol-' + 's'.repeat(32);
const FILE_KEY = 'sk-file-' + 'f'.repeat(32);
const ENV_KEY = 'sk-env-' + 'e'.repeat(32);

// the contract on a fake engine: its symbols, its files, its environment
function resolver({ symbol, files = {}, env = {} } = {}) {
  const reads = [];
  class File {
    constructor(parent, child) { this.p = child === undefined ? String(parent) : String(parent && parent.p || parent) + '/' + child; }
    isFile() { return Object.prototype.hasOwnProperty.call(files, this.p); }
    toPath() { return this.p; }
  }
  const Packages = {
    com: { twinsoft: { convertigo: { engine: { Engine: { theApp: { databaseObjectsManager: {
      symbolsGetValue(name) { reads.push(name); return name === 'agentbridge.gateway.apikey.secret' ? symbol : null; } } } } } } } },
    java: {
      io: { File },
      lang: { String: function (bytes) { return new String(bytes); }, System: { getenv: name => (Object.prototype.hasOwnProperty.call(env, name) ? env[name] : null) } },
      nio: { file: { Files: { readAllBytes: p => files[p] } } }
    }
  };
  const box = { Packages, C8O: { tigoAgentsDirectory: (workspace, F) => new F(workspace, 'agents') } };
  vm.runInNewContext(block('subagents.js'), box);
  return { resolve: box.C8O.tigoServerGatewayKey, reads };
}
const KEY_FILE = '/ws/agents/convertigo/llm-api-key';

test('every reader of the server key carries the same contract', () => {
  const entries = fs.readdirSync(path.join(root, 'js')).filter(name => name.endsWith('.js') && read(name).includes(START));
  assert.deepEqual(entries.sort(), READERS);
  const blocks = READERS.map(block);
  for (const each of blocks) { assert.equal(each, blocks[0]); }
  // it comes after the storage contract it uses
  for (const name of READERS) { assert.ok(read(name).indexOf('// End shared storage contract.') < read(name).indexOf(START), name); }
});

test('order: the symbol when set, else the key file, else the environment', () => {
  const all = { symbol: SYMBOL_KEY, files: { [KEY_FILE]: FILE_KEY + '\n' }, env: { CONVERTIGO_LLM_API_KEY: ENV_KEY } };
  assert.equal(resolver(all).resolve('/ws'), SYMBOL_KEY);
  assert.equal(resolver(Object.assign({}, all, { symbol: '  ' + SYMBOL_KEY + '\n' })).resolve('/ws'), SYMBOL_KEY, 'trimmed');
  for (const empty of [undefined, null, '', '   ']) {
    assert.equal(resolver(Object.assign({}, all, { symbol: empty })).resolve('/ws'), FILE_KEY, String(empty));
  }
  assert.equal(resolver({ files: { [KEY_FILE]: '# no key yet\n' }, env: { CONVERTIGO_LLM_API_KEY: ENV_KEY } }).resolve('/ws'), ENV_KEY);
  assert.equal(resolver({ env: { CONVERTIGO_LLM_API_KEY: ENV_KEY } }).resolve('/ws'), ENV_KEY);
  assert.equal(resolver({}).resolve('/ws'), '');
});

test('a symbol that cannot be a key gives no key, never the file\'s; symbolOnly gives the symbol\'s key alone', () => {
  const files = { [KEY_FILE]: FILE_KEY };
  for (const bad of ['two words', 'sk-a\nOTHER=1', 'short', 'x'.repeat(513)]) {
    assert.equal(resolver({ symbol: bad, files }).resolve('/ws'), '', JSON.stringify(bad).slice(0, 20));
  }
  assert.equal(resolver({ symbol: SYMBOL_KEY, files }).resolve('/ws', { symbolOnly: true }), SYMBOL_KEY);
  assert.equal(resolver({ files }).resolve('/ws', { symbolOnly: true }), '');
});

test('the readers take the server key from the contract only, and their errors name the symbol, never a key', () => {
  for (const name of READERS) {
    const outside = read(name).replace(block(name), '');
    assert.doesNotMatch(outside, /"llm-api-key"/, name + ' opens the key file outside the contract');
  }
  assert.match(read('nocode_form_generate.js'), /function serverKey\(\) \{\n\s+return str\(C8O\.tigoServerGatewayKey\(String\(Engine\.USER_WORKSPACE_PATH\)\)\);/);
  assert.match(read('subagents.js'), /readKey: function \(\) \{\n\s+return str\(C8O\.tigoServerGatewayKey\(workspace\)\);/);
  // image-describe's host first refuses on a server with per-user Tigo keys (js/user_key_server_policy.js)
  assert.match(read('tools_image_describe.js'), /readKey: function \(\) \{\n\s+if \(C8O\.userKeyServerPolicy\) \{ C8O\.userKeyServerPolicy\.assertServerKey\("This image description"\); \}\n\s+return str\(C8O\.tigoServerGatewayKey\(String\(Engine\.USER_WORKSPACE_PATH\)\)\);/);
  // per-user keys stay first in the generator: a handle, else a refusal on a per-user server, else the server key
  assert.match(read('nocode_form_generate.js'), /if \(perUserKeys\(\)\) \{\n\s+return \{ error: \{ code: "gateway_credential_missing"[\s\S]{0,200}var key = serverKey\(\);/);
  assert.match(read('nocode_form_generate.js'), /code: "no_gateway_key", message: "No Convertigo agent key on this server: set the global symbol agentbridge\.gateway\.apikey\.secret\."/);
  for (const name of ['subagents.js', 'tools_image_describe.js']) {
    assert.match(read(name), /On a server, set the global symbol agentbridge\.gateway\.apikey\.secret\./, name);
  }
  // nothing logs or throws with the resolved key
  for (const name of READERS) {
    assert.doesNotMatch(block(name), /log\.|throw|console\./, name);
  }
});
