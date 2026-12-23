// Run: node --test tests/scripts/validate_where_you_run.cjs
// Where the caller runs (18/12): an external agent (any MCP client other than Tigo: a coding agent, a command line, an
// editor, a script) took the No Code skill for Tigo's and never used its own browser or tools. The server now says which
// case a request is (js/server_instructions.js): "tigo" only for a request carrying a mark the Agent Bridge of Tigo sets,
// else "external"; the initialize instructions, convertigo://capabilities and skill-install say it, and the one installed
// skill has a drawer for the external agent (external-agent.md) while Tigo keeps its rules as written.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { readSkillFile, drawerLines } = require('../helpers/nocode_skill.cjs');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const VERSION = '2026-09-18.skill-layers.0123456789abcdef';
const TIGO_ALWAYS = 'Always: use only the nocode-* tools, never low-code, project, shell or file tools on Convertigo; read a form with nocode-form-get before changing it; never ask for, print or store the bearer token.';

function instructions() {
  const ctx = { C8O: {} };
  vm.createContext(ctx);
  vm.runInContext(read('js/server_instructions.js'), ctx, { filename: 'server_instructions.js' });
  return ctx.C8O.serverInstructions;
}

// an HttpServletRequest as the engine gives it: getQueryString() and getHeader(name), null when absent
function request(query, headers = {}) {
  const lower = {};
  for (const [name, value] of Object.entries(headers)) lower[name.toLowerCase()] = value;
  return {
    getQueryString: () => (query == null ? null : query),
    getHeader: name => (Object.prototype.hasOwnProperty.call(lower, String(name).toLowerCase()) ? lower[String(name).toLowerCase()] : null)
  };
}

test('a request is Tigo only with a mark of the Agent Bridge, else an external agent', () => {
  const S = instructions();
  assert.equal(S.whereYouRun(request('jsonOnly=false&from_bridge=true&descriptorVersion=x&toolsRevision=y')), 'tigo', 'the url the Bridge owns');
  assert.equal(S.whereYouRun(request('from_bridge=TRUE')), 'tigo');
  assert.equal(S.whereYouRun(request(null, { 'X-Convertigo-Conversation-Id': 'conv-1.a_b' })), 'tigo', 'a Tigo conversation');
  assert.equal(S.whereYouRun(request('', { 'X-Convertigo-Agent-Profile': 'NoCode' })), 'tigo', 'a No Code home of the Bridge');
  // anything else is an external agent, the safe side: it keeps its own tools and is held by no panel rule
  assert.equal(S.whereYouRun(request('jsonOnly=true')), 'external');
  assert.equal(S.whereYouRun(request('from_bridge=false')), 'external');
  assert.equal(S.whereYouRun(request('not_from_bridge=true')), 'external');
  assert.equal(S.whereYouRun(request(null, { 'X-Convertigo-Conversation-Id': 'a b/c' })), 'external', 'an id the router refuses');
  assert.equal(S.whereYouRun(request(null, { 'X-Convertigo-Agent-Profile': 'studio', 'X-Convertigo-Agent-Provider': 'claude' })), 'external',
    'the provider header is set by the setups of external agents too');
  assert.equal(S.whereYouRun(null), 'external');
  assert.equal(S.whereYouRun({ getQueryString() { throw new Error('gone'); }, getHeader() { throw new Error('gone'); } }), 'external', 'never throws');
});

test('the No Code instructions say where the caller runs: Tigo keeps its rules, the external agent uses its own tools', () => {
  const S = instructions();
  const tigo = S.text('nocode', VERSION, 'tigo');
  const external = S.text('nocode', VERSION, 'external');
  assert.equal(S.text('nocode', VERSION), external, 'no mark: an external agent');
  assert.equal(S.text('nocode', VERSION, 'something else'), external);
  for (const text of [tigo, external]) {
    assert.ok(text.includes('`' + VERSION + '`'));
    assert.match(text, /call `skill-install`/);
    assert.match(text, /use only the nocode-\* tools/);
    assert.match(text, /read a form with nocode-form-get before changing it/);
    assert.match(text, /never ask for, print or store the bearer token/);
  }
  // Tigo: one more line, the rule it had word for word
  assert.match(tigo, /^Where you run: Tigo, the assistant of the No Code Studio panel: the skill applies as written\.$/m);
  assert.ok(tigo.split('\n').includes(TIGO_ALWAYS));
  assert.doesNotMatch(tigo, /external agent|your browser/);
  // external: the boundary is Convertigo's, its own tools are named, the panel rules are off
  assert.match(external, /^Where you run: external agent, not Tigo/m);
  assert.match(external, /Use your own tools too: your browser \(open previewUrl signed in as the user, at desktop and phone widths\), web search, files, sub-agents\./);
  assert.match(external, /Tigo panel rules \(cards, next-steps, confirm switch\) do not apply: ask in plain text\./);
  assert.match(external, /^Always, on Convertigo: use only the nocode-\* tools, never low-code or project tools nor shell or file access to its server;/m);
  assert.doesNotMatch(external, /never low-code, project, shell or file tools on Convertigo;/, 'not the wording that read as the whole toolset');
  assert.ok(tigo.length < 1000, 'Tigo instructions: ' + tigo.length);
  assert.ok(external.length < 1200, 'external instructions: ' + external.length);
  // the Studio sentence does not change with the caller
  assert.equal(S.text('managed', VERSION, 'tigo'), S.text('managed', VERSION, 'external'));
  console.log('No Code instructions: Tigo ' + tigo.length + ' characters, external agent ' + external.length);
});

test('no rule of one harness: the instructions and the drawer name no agent product', () => {
  const S = instructions();
  const texts = [S.text('nocode', VERSION, 'external'), S.whereLine('external'), S.whereLine('tigo'), readSkillFile('external-agent.md')];
  for (const text of texts) {
    assert.doesNotMatch(text.replace(/harness codex, claude, vibe or generic/, ''), /\b(claude|codex|vibe|mistral|cursor|copilot|gemini|openai|anthropic|playwright)\b/i, text.slice(0, 80));
  }
});

test('convertigo://capabilities says where the caller runs, after its guidance version line', () => {
  const ctx = {
    C8O: { MCP_GUIDANCE_VERSION: VERSION, util: { toTrimmedString: v => (v == null ? '' : String(v).trim()) } },
    include: () => {},
    c8oReadCatalogFile: (folder, name) => read(folder + '/' + name),
    c8oLoadCatalogIndex: () => [],
    c8oFindCatalogEntry: (entries, key, value) => entries.find(e => String(e[key]).toLowerCase() === String(value).toLowerCase()) || null
  };
  vm.createContext(ctx);
  vm.runInContext(read('js/server_instructions.js'), ctx);
  vm.runInContext(read('js/resources.js').replace(/^include\([^\n]+\);$/gm, '').replace(/^if \(typeof C8O === "undefined"[\s\S]*?\n}\n/, ''), ctx, { filename: 'resources.js' });
  const entry = ctx.C8O_RESOURCES_BUILTIN.find(e => e.uri === 'convertigo://capabilities');
  const plain = ctx.c8oReadResourceFile(entry);
  const external = ctx.c8oReadResourceForCaller(entry, request('jsonOnly=true')).split('\n');
  const tigo = ctx.c8oReadResourceForCaller(entry, request('from_bridge=true')).split('\n');
  const at = plain.split('\n').findIndex(line => line.startsWith('- MCP guidance version:'));
  assert.ok(at > 0);
  assert.equal(external[at + 1], '- Where you run: external agent, not Tigo. The No Code boundary covers Convertigo only; use your own browser, web search, files and sub-agents besides (section Where you run of `convertigo-nocode`).');
  assert.equal(tigo[at + 1], '- Where you run: Tigo, the assistant of the Convertigo panel: your skill applies as written.');
  assert.deepEqual(external.filter((_, i) => i !== at + 1), plain.split('\n'), 'one line added, the rest as it was');
  assert.equal(ctx.c8oReadResourceForCaller(entry, null), plain, 'an internal read without a request: the text alone');
  const other = { uri: 'convertigo://recipes/quickstart', text: 'quickstart' };
  assert.equal(ctx.c8oReadResourceForCaller(other, request('jsonOnly=true')), 'quickstart', 'only the capabilities');
});

test('skill-install answers where the caller runs, and the same files for both', () => {
  const ctx = { C8O: { MCP_GUIDANCE_VERSION: VERSION, util: { toBoolean: v => v === true || String(v) === 'true' } }, c8oReadCatalogFile: (folder, name) => read(folder + '/' + name) };
  ctx.include = () => { throw new Error('no include in the tests'); };
  vm.createContext(ctx);
  const strip = source => source.replace(/^[ \t]*include\([^\n]+\);[ \t]*$/gm, '');
  vm.runInContext(strip(read('js/setup_common.js')), ctx);
  vm.runInContext(strip(read('js/skill_package.js')), ctx);
  vm.runInContext(read('js/server_instructions.js'), ctx);
  const pkg = ctx.C8O.skillPackage;
  pkg.host.mcpUrl = () => 'https://nocode.example.test/convertigo/api/mcp';
  const external = JSON.parse(JSON.stringify(pkg.install({ harness: 'claude', all: true }, { authKind: 'nocode', whereYouRun: 'external' })));
  const tigo = JSON.parse(JSON.stringify(pkg.install({ harness: 'claude', all: true }, { authKind: 'nocode', whereYouRun: 'tigo' })));
  const none = JSON.parse(JSON.stringify(pkg.install({ harness: 'claude', all: true }, { authKind: 'nocode' })));
  assert.match(external.whereYouRun, /^Where you run: external agent, not Tigo\./);
  assert.match(tigo.whereYouRun, /^Where you run: Tigo/);
  assert.equal(none.whereYouRun, undefined);
  assert.deepEqual(external.files, tigo.files, 'one installed skill');
  assert.ok(external.files.some(f => f.path === 'external-agent.md'), 'the drawer is installed');
});

test('the requests are wired: initialize, skill-install and resources/read take the caller from the request', () => {
  assert.match(read('_c8oProject/sequences/mcp_initialize.yaml'),
    /C8O\.serverInstructions\.text\(typeof authKind === "undefined" \|\| authKind === null \? "" : String\(authKind\), C8O\.MCP_GUIDANCE_VERSION, C8O\.serverInstructions\.whereYouRun\(context\.httpServletRequest\)\)/);
  const install = read('_c8oProject/sequences/tools_skill_install.yaml');
  assert.match(install, /include\("js\/server_instructions\.js"\);/);
  assert.match(install, /whereYouRun: C8O\.serverInstructions\.whereYouRun\(context\.httpServletRequest\)/);
  assert.match(read('_c8oProject/sequences/mcp_resources_read.yaml'), /c8oReadResourceForCaller\(entry, typeof context !== "undefined" && context \? context\.httpServletRequest : null\)/);
});

test('the skill: one drawer for the external agent, Tigo applies the rest as written', () => {
  const skill = readSkillFile('SKILL.md');
  const pointer = drawerLines(skill).find(p => p.file === 'external-agent.md');
  assert.ok(pointer, 'SKILL.md names external-agent.md');
  assert.equal(pointer.title, 'Where you run');
  assert.match(pointer.when, /read it first unless the MCP \(`Where you run: Tigo`\) or your own instructions make you Tigo, the No Code Studio panel's assistant, who applies this skill as written/);
  // the description and the boundary read as Convertigo's, not as the agent's whole toolset
  assert.doesNotMatch(skill, /Strictly forbids|only the no-code tools may be used/);
  assert.match(skill, /^description: .*On Convertigo it forbids low-code, project, CRUD, database-object, log-view and source-file tools and shell or file access\.$/m);
  assert.match(skill, /You needed a capability that none of your tools gives: anything you told the user you could not do/);
  assert.match(skill, /Tigo's host application, or an external agent's MCP client, authenticates the user\. Do not ask the user to copy or paste a token\./);
  // the rules of the Tigo panel are kept in SKILL.md as they were
  for (const rule of [/call `next-steps` with those 1 to 3 offers as your last tool call/, /The Tigo panel shows them as buttons under your answer/,
    /A decision, validation or go card ends your turn/, /An MCP client outside Tigo is never held by the switch\./,
    /Never open an attachment by its path: the attachments folder is outside your sandbox\./]) {
    assert.match(skill, rule);
  }
  const drawer = readSkillFile('external-agent.md');
  for (const rule of [
    /^## The boundary covers Convertigo only$/m,
    /never the low-code or project tools, never shell or file access to the Convertigo server or its projects, never the bearer token/,
    /Everything else you have is yours to use, without being asked: your browser, web search, your own files and shell, your sub-agents\./,
    /every change goes through the no-code tools/,
    /^## Check what you built in your own browser$/m,
    /they answer `unavailable` with `previewUrl`, `pageUrl` for the page you named, and `viewport`/,
    /signed in to No Code Studio as the user/, /use the test account the user gave you for it, else ask the user to sign in in that browser; never ask for their password nor keep one/,
    /at the desktop `viewport` and at a phone width \(390 x 844/, /take your own screenshots and read them/,
    /read the rows back with `nocode-baserow-rows-list`, then remove the test record/,
    /Without a browser, give `previewUrl` to the user, say that the visual check is theirs/,
    /^## Tigo panel rules do not apply$/m, /No cards and no `next-steps`: ask one question at a time in plain text/,
    /describe each change and wait for their explicit yes before a write tool/,
    /`nocode-attachment-read` reads the attachments of the Tigo panel/,
    /One writer per form at a time/, /never for Convertigo internals in place of the contract/]) {
    assert.match(drawer, rule);
  }
  // the drawers Tigo reads point the external agent to it, without changing what Tigo does
  assert.match(readSkillFile('checks.md'), /^- An external agent gets no image and no inspection from these tools: it checks in its own browser \(`external-agent\.md`\)\.$/m);
  assert.match(readSkillFile('native-design.md'), /When you have a browser \(an external agent: `external-agent\.md`\), an inspection or a capture, verify desktop and narrow-phone layout/);
  assert.match(readSkillFile('generation-quality.md'), /check in your own browser if you have one \(`external-agent\.md`\), else report that the visual check is pending\. Never use Convertigo tools outside the no-code boundary/);
});

test('the preview capture outside Tigo already answers the viewer to open in the agent\'s own browser', () => {
  const capture = read('js/nocode_preview_capture.js');
  assert.match(capture, /If you have a browser, open previewUrl in it/);
  assert.match(capture, /viewport.width x " \+\s*"viewport.height px, and take your own screenshot there/);
});
