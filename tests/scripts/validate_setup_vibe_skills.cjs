// Run: node --test tests/scripts/validate_setup_vibe_skills.cjs
// _setupVibe and the enabled_skills of a Vibe config.toml (user report, 09/12): Vibe enables every skill when the list
// is missing or empty, and only the skills a non-empty list names or matches. Inserting the list in a user's config
// turned all their other skills off; a list without the Convertigo skill was left without it. Now: no new list in a
// home of the user, the skill added to the list they keep (one line or several, either quote), nothing else of the file
// rewritten; a home of the Agent Bridge keeps its explicit list, written when missing and never changed here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');

function load() {
  const source = fs.readFileSync(path.join(root, 'js/setup_vibe.js'), 'utf8');
  const sandbox = { include: () => {}, C8O: { MCP_GUIDANCE_VERSION: '2026-09-18.skill-layers.test', util: {}, setupCommon: {}, setupVibe: { autoRun: false } } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'js/setup_vibe.js' });
  return sandbox.C8O.setupVibe;
}

// Loads the file as the engine does, over a home made for the test, and gives the files it wrote there.
function filesWrittenByLoading(setupVibe) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-vibe-'));
  class File {
    constructor(parent, child) { this.p = child === undefined ? String(parent) : path.join(parent.p, String(child)); }
    getCanonicalFile() { return this; }
    getAbsolutePath() { return this.p; }
    getParentFile() { return new File(path.dirname(this.p)); }
    exists() { return fs.existsSync(this.p); }
    isFile() { return fs.existsSync(this.p) && fs.statSync(this.p).isFile(); }
    toPath() {
      assert.ok(this.p.startsWith(home + path.sep), 'only the home of the test: ' + this.p);
      return this.p;
    }
  }
  function JavaString(value) { return Object.assign(new String(value), { getBytes: () => Buffer.from(String(value)) }); }
  const java = { io: { File }, lang: { String: JavaString, System: { getProperty: () => home, getenv: () => null } },
    nio: { charset: { StandardCharsets: {} }, file: { StandardOpenOption: {}, Files: {
      readAllBytes: p => fs.readFileSync(p), write: (p, bytes) => fs.writeFileSync(p, bytes), createDirectories: p => fs.mkdirSync(p, { recursive: true }) } } } };
  const C8O = { MCP_GUIDANCE_VERSION: 'test', util: { toBoolean: (_value, fallback) => fallback, mcpNoLogEnabled: () => false },
    setupCommon: { buildSkillMarkdown: () => '# skill\n' } };
  if (setupVibe) C8O.setupVibe = setupVibe;
  try {
    vm.runInNewContext(fs.readFileSync(path.join(root, 'js/setup_vibe.js'), 'utf8'), { include: () => {}, C8O, java, Packages: { java }, mcpUrl: URL });
    assert.equal(typeof C8O.setupVibe.run, 'function');
    return fs.readdirSync(home, { recursive: true }).filter(f => fs.statSync(path.join(home, f)).isFile()).sort();
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const setup = load();
const URL = 'http://localhost:18080/convertigo/api/mcp';
const patch = (text, replace = false) => {
  const warnings = [];
  const out = setup.patchConfigToml(text, URL, '', replace, warnings, false);
  return { text: out.text, status: out.status, warnings };
};
// the part of the file before the first table: what enabled_skills belongs to
const head = text => text.slice(0, text.search(/^\[/m));

// As setup_codex.js and setup_claude.js: a script that loads the file for its functions sets autoRun to false first.
test('loading the file installs only when autoRun is not false', () => {
  assert.deepEqual(filesWrittenByLoading({ autoRun: false }), []);
  const installed = filesWrittenByLoading(null);
  for (const file of ['AGENTS.md', 'config.toml', 'SKILL.md']) {
    assert.ok(installed.some(f => path.basename(f) === file), file + ' in ' + installed);
  }
});

const USER = [
  '# my Vibe',
  'active_model = "devstral"',
  'disabled_tools = [',
  '  "web_fetch",',
  ']',
  '',
  '[[mcp_servers]]',
  'name = "github"',
  'url = "https://example.com/mcp"',
  ''
].join('\n');

test('a config without enabled_skills stays without it: every skill of the user stays enabled', () => {
  const out = patch(USER);
  assert.doesNotMatch(out.text, /enabled_skills/);
  assert.ok(out.text.startsWith('# my Vibe\nactive_model = "devstral"\ndisabled_tools = [\n  "web_fetch",\n]\n\n[[mcp_servers]]\nname = "github"'), 'the user\'s lines as they were');
  assert.match(out.text, /\[\[mcp_servers\]\]\nname = "Convertigo"/, 'the Convertigo server is added as before');
  assert.deepEqual(out.warnings, []);
  // a key enabled_skills under a table is not the top-level list
  const nested = patch(USER + '\n[profile]\nenabled_skills = ["x"]\n');
  assert.doesNotMatch(head(nested.text), /enabled_skills/);
  assert.match(nested.text, /\[profile\]\nenabled_skills = \["x"\]\n/);
  // disabled_skills that turns the skill off is the user's choice: said, left
  const off = patch('disabled_skills = ["convertigo-*"]\n' + USER);
  assert.match(off.text, /^disabled_skills = \["convertigo-\*"\]\n# my Vibe/);
  assert.match(off.warnings.join(' '), /disabled_skills of config\.toml turns convertigo-vibe-generalist off: left as it is/);
});

test('a list on one line gets the skill after the others, in the quotes it uses, and nothing else changes', () => {
  const double = patch('enabled_skills = ["search-web", "notes"]  # mine\n' + USER);
  assert.ok(double.text.startsWith('enabled_skills = ["search-web", "notes", "convertigo-vibe-generalist"]  # mine\n# my Vibe\nactive_model = "devstral"\n'));
  const single = patch("enabled_skills = ['notes',]\n" + USER);
  assert.ok(single.text.startsWith("enabled_skills = ['notes', 'convertigo-vibe-generalist',]\n# my Vibe\n"));
  assert.equal(double.status, 'updated');
  // the same setup again: the list as it is (the Convertigo server it added is another part of the file)
  assert.equal(head(patch(double.text).text), head(double.text));
});

test('a list on several lines gets the skill on a line of its own, indented and with commas as the list writes them', () => {
  const trailing = patch('enabled_skills = [\n    "notes",\n    "search-web",  # web\n]\n' + USER);
  assert.ok(trailing.text.startsWith('enabled_skills = [\n    "notes",\n    "search-web",  # web\n    "convertigo-vibe-generalist",\n]\n# my Vibe\n'));
  const bare = patch("enabled_skills = [\n  'notes',\n  'search-web'\n]\n" + USER);
  assert.ok(bare.text.startsWith("enabled_skills = [\n  'notes',\n  'search-web',\n  'convertigo-vibe-generalist'\n]\n# my Vibe\n"));
  const mixed = patch('enabled_skills = ["notes",\n  "search-web"]\n' + USER);
  assert.ok(mixed.text.startsWith('enabled_skills = ["notes",\n  "search-web", "convertigo-vibe-generalist"]\n'));
  for (const out of [trailing, bare, mixed]) {
    assert.equal(head(patch(out.text).text), head(out.text), 'once');
    assert.match(out.text, /\n# my Vibe\nactive_model = "devstral"\ndisabled_tools = \[\n  "web_fetch",\n\]\n/);
  }
});

test('a list that already enables the skill, by its name or a pattern, and an empty list are left as they are', () => {
  for (const list of ['["convertigo-vibe-generalist"]', '["notes", \'Convertigo-Vibe-Generalist\']', '["convertigo-*"]', '["re:convertigo-.*"]', '["*"]', '[]', '[\n]', '[ # none yet\n]']) {
    const text = 'enabled_skills = ' + list + '\n' + USER;
    const out = patch(text);
    assert.ok(out.text.startsWith(text.slice(0, text.indexOf('\n[['))), list);
    assert.deepEqual(out.warnings, [], list);
  }
  const odd = patch('enabled_skills = [notes]\n' + USER);
  assert.match(odd.text, /^enabled_skills = \[notes\]\n/);
  assert.match(odd.warnings.join(' '), /is not a list of names: left as it is/);
});

test('a home of the Agent Bridge keeps its explicit list: written when missing, never changed here', () => {
  const bridge = '# Generated by lib_ConvertigoAgentBridge.\nactive_model = "mistral-medium-3.5"\n\n[[providers]]\nname = "mistral"\n';
  const written = patch(bridge);
  assert.ok(written.text.startsWith('# Generated by lib_ConvertigoAgentBridge.\nenabled_skills = ["convertigo-vibe-generalist"]\nactive_model = "mistral-medium-3.5"\n'));
  // the Bridge narrowed it for a conversation (the Legacy c8o command): left to the Bridge
  const narrowed = bridge.replace('\nactive_model', '\nenabled_skills = ["convertigo-c8o-legacy"]\nactive_model');
  assert.ok(patch(narrowed).text.startsWith('# Generated by lib_ConvertigoAgentBridge.\nenabled_skills = ["convertigo-c8o-legacy"]\nactive_model'));
  // a home whose Convertigo server is the Bridge's
  const owned = 'active_model = "x"\n\n[[mcp_servers]]\nname = "Convertigo"\nurl = "http://localhost:18080/convertigo/api/mcp?from_bridge=true"\n';
  assert.match(head(patch(owned).text), /^enabled_skills = \["convertigo-vibe-generalist"\]\n/);
});

test('a new home: no list for the user\'s home, the Convertigo skill alone for an isolated one (replaceConfig)', () => {
  for (const empty of ['', '\n  \n']) {
    const created = patch(empty);
    assert.equal(created.status, 'created');
    assert.doesNotMatch(created.text, /enabled_skills/);
    assert.match(created.text, /^active_model = "mistral-medium-3\.5"\ninclude_prompt_detail = true\n\n\[\[mcp_servers\]\]\nname = "Convertigo"/);
  }
  const isolated = patch(USER, true);
  assert.match(isolated.text, /^active_model = "mistral-medium-3\.5"\ninclude_prompt_detail = true\nenabled_skills = \["convertigo-vibe-generalist"\]\n\n\[\[mcp_servers\]\]/);
  assert.doesNotMatch(isolated.text, /github/, 'replaceConfig writes the whole file');
});

test('the vibe harness of skill-install says when to add the skill to the list, and never to add one', () => {
  const pkg = fs.readFileSync(path.join(root, 'js/skill_package.js'), 'utf8');
  assert.match(pkg, /Without an enabled_skills line in ~\/\.vibe\/config\.toml every skill is already enabled: do not add one\. With an enabled_skills list, add the skill's name to it and keep the other names\./);
  assert.match(fs.readFileSync(path.join(root, 'resources/guides/vibe/setup.md'), 'utf8'), /never adds an `enabled_skills` line/);
});
