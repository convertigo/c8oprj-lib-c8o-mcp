// The skill of the c8o command for legacy-format projects edited as files (convertigo-legacy-cli): rendered by
// js/setup_common.js from resources/convertigo_legacy_cli_skill.md and the yaml-editing guide, served as the MCP
// resource convertigo://skills/convertigo-legacy-cli (c8o skill reads it). Offline: the file reads are plain fs reads.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { resources } = require('../helpers/guide_transport.cjs');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const URI = 'convertigo://skills/convertigo-legacy-cli';
const VERSION = '2026-12-04.test.0123456789abcdef';

function render() {
  const sandbox = { C8O: { util: {}, project: {}, MCP_GUIDANCE_VERSION: VERSION }, JSON, include() {},
    c8oReadCatalogFile: (folder, name) => read(folder + '/' + name) };
  vm.createContext(sandbox);
  vm.runInContext(read('js/setup_common.js').replace(/^include\([^\n]+\);\s*$/gm, ''), sandbox);
  return sandbox.C8O.setupCommon.legacyCliSkillMarkdown();
}

// the engine tools: one sequence tools_<name>.yaml each, called <name> with dashes
const TOOLS = new Set(fs.readdirSync(path.join(root, '_c8oProject/sequences')).filter(f => /^tools_.*\.yaml$/.test(f))
  .map(f => f.slice(6, -5).replace(/_/g, '-')));
const GUIDES = ['resources/guides/yaml-editing.md'].concat(fs.readdirSync(path.join(root, 'resources/guides/yaml-editing'))
  .map(f => 'resources/guides/yaml-editing/' + f));
const citedTools = text => [...text.matchAll(/`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)].map(m => m[1]).filter(name => TOOLS.has(name));

test('the skill is the loop of c8o, then the summary of the yaml-editing guide, at the guidance version', () => {
  const skill = render();
  assert.match(skill, /^---\nname: convertigo-legacy-cli\ndescription: [^\n]{40,}\n---\n/);
  assert.doesNotMatch(skill, /\{\{[A-Z_]+\}\}/);
  assert.ok(skill.includes('- Skill guidance version: `' + VERSION + '`.'));
  // the rules of the files are the guide's own words, under the skill's section; what the summary says to an MCP client
  // (project-reload, the MCP tools that prove) is the loop of the skill, and a drawer is read with c8o guide
  const guide = read('resources/guides/yaml-editing.md').replace(/^# [^\n]*\n/, '').split('\n\n').map(p => p.trim());
  const rules = guide.find(p => /^Write only /.test(p));
  assert.ok(skill.includes(rules.replace(/ After the reload, .*$/, '') + '\n'), 'the rules of the files are in the skill');
  const section = skill.split('\n## The rules of the files (guide yaml-editing)\n\n')[1];
  assert.match(section, /^Write only /);
  assert.doesNotMatch(section, /Read this before|project-reload|After the reload|convertigo:\/\//);
  assert.match(section, /\n### Drawers\n- `c8o guide yaml-editing\/files` — /);
  for (const drawer of fs.readdirSync(path.join(root, 'resources/guides/yaml-editing'))) {
    assert.ok(section.includes('`c8o guide yaml-editing/' + drawer.replace(/\.md$/, '') + '`'), drawer);
  }
  assert.equal((skill.match(/^# /gm) || []).length, 1, 'one title');
  assert.ok(Buffer.byteLength(skill) < 8000, 'a short skill: ' + Buffer.byteLength(skill) + ' bytes');
});

test('the skill says what every tool the yaml-editing guides name is with c8o', () => {
  const skill = render();
  const cited = new Set(GUIDES.flatMap(file => citedTools(read(file))));
  assert.ok(cited.has('project-reload') && cited.has('requestable-execute') && cited.size >= 10, [...cited].join(' '));
  // the part of the skill written for c8o, before the guide's text
  const own = skill.split('\n## The rules of the files')[0];
  for (const tool of cited) assert.ok(own.includes('`' + tool + '`'), tool + ' is not mapped to c8o');
  assert.match(own, /\| `project-reload` \(its `status` and `errors\[\]`\), `c8o_yaml_lint\.py` \| `c8o sync`: read its answer as above \|/);
  assert.match(own, /\| `requestable-execute` \| `c8o run` \|/);
  assert.match(own, /No sub-agent in this mode \(`subagent-run`, `browser-verify`\)/);
});

test('every c8o command the skill names is a command of the CLI, and its sync states are the ones c8o prints', () => {
  const skill = render();
  const cli = read('cli/c8o.mjs');
  const commands = new Set([...cli.split('const COMMANDS = {')[1].split('\n};')[0].matchAll(/^ {2}([a-z]+): \{/gm)].map(m => m[1]));
  assert.ok(commands.has('skill') && commands.has('sync') && commands.has('view'));
  const named = new Set([...skill.matchAll(/`c8o ([a-z]+)/g)].map(m => m[1]));
  for (const name of named) assert.ok(commands.has(name), 'c8o ' + name + ' is not a command');
  for (const name of ['check', 'sync', 'run', 'call', 'session', 'view', 'build', 'lint', 'palette', 'describe', 'where', 'guide', 'guides', 'tools', 'help']) {
    assert.ok(named.has(name), 'the skill does not name c8o ' + name);
  }
  // the statuses of project-source-sync that the skill explains, and the line forms of the CLI's renderSync
  const sync = read('js/project_source_sync.js');
  for (const status of ['reloaded', 'failed', 'unsaved', 'unchanged']) {
    assert.ok(sync.includes('out.status = "' + status + '"'), status);
    assert.ok(skill.includes('`' + status) || skill.includes(status + '.`'), status + ' is not explained');
  }
  assert.ok(cli.includes('"REFUSED"') && cli.includes('"loaded"') && cli.includes('"  | "'));
});

// the browser proof the agent does itself (no browser-verify in this mode): general rules, never one exercise's page
test('the skill says how to prove a page in the browser, in rules that hold for any project', () => {
  const skill = render();
  const section = skill.split('## Prove a page in the browser\n')[1].split('\n## ')[0];
  assert.match(section, /references of the last snapshot/);
  assert.match(section, /role and label/);
  assert.match(section, /never a bare `ion-\*` tag/);
  assert.match(section, /a text only the answer brings/);
  assert.doesNotMatch(section, /Bonjour|Numéro|Chercher|jsonplaceholder|numero/i);
  assert.match(skill, /`sed -i ''`/);
});

test('the MCP serves the rendered skill at its URI, listed in the yaml profile only', () => {
  const index = JSON.parse(read('resources/resources_index.json'));
  const entry = index.find(e => e.uri === URI);
  assert.equal(entry.profile, 'yaml');
  assert.equal(entry.legacyCliSkill, true);
  assert.equal(entry.file, 'convertigo_legacy_cli_skill.md');
  const api = resources();
  const served = String(api.c8oReadResourceFile(api.c8oFindResourceByUri(URI)));
  assert.match(served, /^---\nname: convertigo-legacy-cli\n/);
  assert.ok(served.includes('\n## The rules of the files (guide yaml-editing)\n\nWrite only `c8oProject.yaml`'));
  assert.doesNotMatch(served, /\{\{[A-Z_]+\}\}/);
  // an installed copy carries the guidance version: its template is a source of that version
  assert.match(read('js/guidance_version.js'), /\["resources", "convertigo_legacy_cli_skill\.md"\]/);
  // the generic harness copies the guides of no profile as skill files: not this one
  assert.match(read('js/setup_common.js'), /!trim\(entry\.aliasOf\)\.length && !trim\(entry\.profile\)\.length/);
});
