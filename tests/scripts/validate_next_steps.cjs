// Run: node --test tests/scripts/validate_next_steps.cjs
// next-steps (js/next_steps.js): the agent's offers at the end of a turn of the Tigo panel, shown as buttons under its
// answer ("Prochaines étapes", 10/12). The tool writes nothing: it answers the steps it kept, cleaned, and the ones it
// dropped with why. Listed only to a Tigo conversation (X-Convertigo-Conversation-Id), shared with the No Code tokens.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { skillText: nocodeSkillText } = require('../helpers/nocode_skill.cjs');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function load() {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(read('js/next_steps.js'), sandbox, { filename: 'js/next_steps.js' });
  return sandbox.C8O.nextSteps;
}
const api = load();

const SAMPLE = { label: 'Supprimer les données d’exemple', prompt: 'Supprime les lignes d’exemple de la table Migrations.', target: 'sample-data' };

test('the steps come as an array, its JSON text (twice encoded too), {steps}, one step or one text', () => {
  const expected = [{ label: SAMPLE.label, prompt: SAMPLE.prompt, kind: 'prompt', target: 'sample-data' }];
  assert.deepEqual(plain(api.normalize([SAMPLE]).steps), expected);
  assert.deepEqual(plain(api.normalize(JSON.stringify([SAMPLE])).steps), expected);
  assert.deepEqual(plain(api.normalize(JSON.stringify(JSON.stringify([SAMPLE]))).steps), expected);
  assert.deepEqual(plain(api.normalize({ steps: [SAMPLE] }).steps), expected);
  assert.deepEqual(plain(api.normalize(SAMPLE).steps), expected);
  // the engine's Rhino hands a sequence variable as a String object
  assert.deepEqual(plain(api.normalize(new String(JSON.stringify([SAMPLE]))).steps), expected);
  assert.deepEqual(plain(api.normalize('Publier pour mon équipe').steps), [{ label: 'Publier pour mon équipe', prompt: 'Publier pour mon équipe', kind: 'prompt' }]);
  for (const nothing of [null, undefined, '', '   ', '[]', []]) {
    assert.deepEqual(plain(api.normalize(nothing)), { steps: [], dropped: [] });
  }
});

test('the names agents give the fields are read: title, message, type, screen', () => {
  const steps = plain(api.normalize([{ title: 'Voir le QR code', message: 'Cliquez sur Voir QR, en haut de l’éditeur.', type: 'ui_action', screen: 'QR' }]).steps);
  assert.deepEqual(steps, [{ label: 'Voir le QR code', prompt: 'Cliquez sur Voir QR, en haut de l’éditeur.', kind: 'ui-action', target: 'qr' }]);
  // a label alone is also the prompt, a prompt alone gives the label
  assert.deepEqual(plain(api.normalize([{ label: 'Publier' }]).steps), [{ label: 'Publier', prompt: 'Publier', kind: 'prompt' }]);
  assert.equal(api.normalize([{ prompt: 'Ajoute une page de détail à la liste des migrations' }]).steps[0].label, 'Ajoute une page de détail à la liste des migrations');
  // an unknown kind is a prompt
  assert.equal(api.normalize([{ label: 'A', prompt: 'B', kind: 'magic' }]).steps[0].kind, 'prompt');
});

test('three steps at most; an empty, duplicate or unknown-screen step is dropped with why', () => {
  const result = plain(api.normalize([
    { label: 'Publier', prompt: 'Publie l’application.', target: 'publish' },
    { label: '', prompt: '' },
    { label: 'publier.', prompt: 'Publie-la.' },
    { label: 'Mettre en ligne', prompt: 'Mets-la en ligne.', target: 'Publish' },
    { label: 'Ouvrir les réglages', prompt: 'Ouvrez Réglages.', kind: 'ui-action', target: 'settings' },
    { label: 'Partager', prompt: 'Cliquez sur Partager.', kind: 'ui-action', target: 'share' },
    SAMPLE,
    { label: 'Ajouter une page de détail', prompt: 'Ajoute une page de détail.' }
  ]));
  assert.deepEqual(result.steps.map(step => step.label), ['Publier', 'Partager', SAMPLE.label]);
  assert.deepEqual(result.dropped.map(entry => [entry.index, entry.reason]), [
    [1, 'empty'], [2, 'duplicate'], [3, 'duplicate'], [4, 'unknown_screen'], [7, 'over_limit']
  ]);
});

test('texts are cleaned and bounded: one line for a label, 60 and 350 characters cut at a word', () => {
  const long = 'Ajouter un champ justificatif obligatoire au formulaire de saisie des migrations';
  const [step] = api.normalize([{ label: '  ' + long + '\n', prompt: 'Ligne 1\u0007\r\n\r\n\r\n\r\nLigne   2 ' + 'x '.repeat(400), target: ' page:Saisie ' }]).steps;
  assert.ok(step.label.length <= 60, step.label);
  assert.match(step.label, /^Ajouter un champ justificatif obligatoire au formulaire de…$/);
  assert.ok(step.prompt.length <= 350);
  assert.match(step.prompt, /^Ligne 1\n\nLigne 2 x x/);
  assert.match(step.prompt, /…$/);
  assert.equal(step.target, 'page:Saisie');
});

test('the answer: the steps kept, shown in a Tigo conversation, an error with nothing to show', () => {
  const panel = plain(api.run({ steps: JSON.stringify([SAMPLE]) }, { conversationId: 'agent-5d99e265-1b92-4eb0-83d2-65fc84cd6e08' }));
  assert.equal(panel.status, 'ok');
  assert.equal(panel.shown, true);
  assert.equal(panel.steps.length, 1);
  assert.match(panel.next, /buttons under your final answer/);
  assert.match(panel.next, /Call no other tool/);
  assert.equal(panel.dropped, undefined);
  const outside = plain(api.run({ steps: [SAMPLE] }, { conversationId: '' }));
  assert.equal(outside.shown, false);
  assert.match(outside.next, /say these offers in your final answer/);
  assert.equal(plain(api.run({ steps: [SAMPLE] }, { conversationId: '../etc/passwd' })).shown, false, 'a conversation id is a plain name');
  // the names of the router's aliases, when they reach the tool unchanged
  assert.equal(api.run({ nextSteps: [SAMPLE] }, {}).steps.length, 1);
  const none = plain(api.run({ steps: '[]' }, { conversationId: 'c1' }));
  assert.equal(none.status, 'error');
  assert.equal(none.error.code, 'no_steps');
  assert.match(none.error.message, /do not call next-steps when your answer offers nothing more/);
  const dropped = plain(api.run({ steps: [{ label: 'X', prompt: 'Y', kind: 'ui-action', target: 'nowhere' }] }, { conversationId: 'c1' }));
  assert.equal(dropped.status, 'error');
  assert.equal(dropped.dropped[0].reason, 'unknown_screen');
  assert.match(dropped.dropped[0].why, /share, qr, templates, preview/);
});

test('listed only to a request that names its Tigo conversation', () => {
  const request = headers => ({ getHeader: name => (headers[name] === undefined ? null : headers[name]) });
  assert.equal(api.listed(request({ 'X-Convertigo-Conversation-Id': 'agent-1' })), true);
  assert.equal(api.listed(request({ 'X-Convertigo-Conversation-Id': new String('agent-1') })), true);
  assert.equal(api.listed(request({ 'X-Convertigo-Conversation-Id': 'a b' })), false);
  assert.equal(api.listed(request({})), false);
  assert.equal(api.listed(null), false);
  assert.equal(api.listed({ getHeader: () => { throw new Error('no request'); } }), false);
});

// ---- the sequence, as the engine runs it -----------------------------------------------------------------------------

function sequenceExpressions(yaml) {
  return [...yaml.matchAll(/expression: '((?:[^']|'')*)'/g)].map(m => m[1].replace(/''/g, "'"));
}

test('the sequence runs the module with its variables as the engine hands them', () => {
  const yaml = read('_c8oProject/sequences/tools_next_steps.yaml');
  assert.match(yaml, /^accessibility: Private$/m);
  assert.match(yaml, /↓Include \[steps\.SimpleStep-\d+\]: \n/, 'trailing space of a key line');
  // a sequence variable named steps never reaches the sequence (8.5 engine, 10/12): the router passes the argument to stepList
  assert.match(yaml, /↓stepList \[variables\.RequestableVariable-\d+\]: \n/);
  assert.doesNotMatch(yaml, /↓steps \[variables\./);
  assert.match(yaml, /↓conversationId \[variables\.RequestableVariable-\d+\]: \n/);
  const [include, run] = sequenceExpressions(yaml);
  assert.equal(include, 'include("js/next_steps.js");');
  const sandbox = {
    stepList: new String(JSON.stringify([SAMPLE])),
    conversationId: new String('agent-1')
  };
  sandbox.include = file => vm.runInContext(read(file), sandbox, { filename: file });
  vm.createContext(sandbox);
  vm.runInContext(include, sandbox);
  vm.runInContext(run, sandbox);
  const result = plain(sandbox.nextStepsResult);
  assert.equal(result.status, 'ok');
  assert.equal(result.shown, true);
  assert.equal(result.steps[0].target, 'sample-data');
});

// ---- registration ---------------------------------------------------------------------------------------------------

test('registered as a read every agent shares, listed to a Tigo conversation only', () => {
  assert.match(read('c8oProject.yaml'), /↓tools_next_steps \[sequences\.GenericSequence\]: 🗏 sequences\/tools_next_steps\.yaml/);
  const list = read('_c8oProject/sequences/mcp_tools_list.yaml');
  assert.match(list, /include\("js\/next_steps\.js"\);/);
  assert.match(list, /if \(seqName == "tools_next_steps" && !C8O\.nextSteps\.listed\(context\.httpServletRequest\)\) \{\n\s+continue;/);
  const policy = {};
  vm.runInNewContext(read('js/nocode_tool_policy.js'), policy);
  assert.equal(policy.C8O.nocodeToolPolicy.shared('tools_next_steps'), true);
  assert.equal(policy.C8O.nocodeToolPolicy.allows('tools_next_steps'), true);
  assert.equal(policy.C8O.nocodeToolPolicy.sharedToolName('next-steps'), true);
  assert.match(read('js/studio_write_confirm.js'), /tools_next_steps: true/);
  assert.match(read('js/setup_vibe.js'), /"Convertigo_next-steps",/);
  const router = read('js/mcp_endpoint_router.js');
  assert.match(router, /tools_next_steps: \{ steps: "stepList", nextSteps: "stepList",[^}]*items: "stepList"/);
  assert.match(router, /if \(targetSequence === "tools_next_steps"\) \{\n\s+callVariables\.conversationId = managedConversationId;/);
  assert.match(read('TOOLS.md'), /\| `next-steps` \| `tools_next_steps` \|/);
});

test('the input schema takes 1 to 3 closed steps; the conversation is never an argument', () => {
  const sandbox = { C8O: {} };
  sandbox.include = file => vm.runInContext(read(file), sandbox, { filename: file });
  vm.createContext(sandbox);
  vm.runInContext(read('js/schema_overrides.js'), sandbox);
  const input = plain(sandbox.C8O.schemaOverrides.applyInput('tools_next_steps', {}, null));
  assert.deepEqual(Object.keys(input.properties), ['steps']);
  assert.deepEqual(input.required, ['steps']);
  assert.equal(input.additionalProperties, false);
  assert.equal(input.properties.steps.minItems, 1);
  assert.equal(input.properties.steps.maxItems, api.MAX_STEPS);
  const item = input.properties.steps.items;
  assert.deepEqual(Object.keys(item.properties), ['label', 'prompt', 'kind', 'target']);
  assert.deepEqual(item.required, ['label', 'prompt']);
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.properties.kind.enum, plain(api.KINDS));
  assert.equal(item.properties.label.maxLength, api.LABEL_MAX);
  assert.equal(item.properties.prompt.maxLength, api.PROMPT_MAX);
  for (const screen of api.UI_TARGETS) assert.match(item.properties.target.description, new RegExp(screen));
  const output = plain(sandbox.C8O.schemaOverrides.applyOutput('tools_next_steps', {}, null));
  assert.equal(output.additionalProperties, true);
  assert.equal(output.properties.shown.type, 'boolean');
  assert.equal(output.properties.steps.type, 'array');
});

// The No Code skill says when to call it. The Studio's common skill does not: its Vibe rendering is at its budget
// (14,975 of 15,000 characters, tests/scripts/validate_skill_layers.cjs), so the tool's description says it there.
test('the No Code skill and the tool description tell when to call it: last, for real offers only', () => {
  const nocode = nocodeSkillText();
  assert.match(nocode, /^- `next-steps`, the last call of a turn that offers more, when it is listed \(see Next steps\)$/m);
  assert.match(nocode, /^## Next steps\n\nWhen your answer offers to do more \(delete the sample rows, add a page, publish\), call `next-steps` with those 1 to 3 offers as your last tool call, before your final answer/m);
  assert.match(nocode, /Only what the allowed tools can do; no call when you offer nothing\./);
  const description = read('_c8oProject/sequences/tools_next_steps.yaml');
  assert.match(description, /Call it last in a turn whose answer offers to do more/);
  assert.match(description, /Only steps the tools can do; no call when the answer offers nothing more\. Writes nothing\./);
});

// A Claude Code session gives the panel no array argument, only the tool's answer as text cut at 1,800 characters
// (lib_ConvertigoAgentBridge claudePreview): three steps at their bounds still fit in it.
test('the answer of three steps at their bounds stays under the 1,800 characters a Claude session hands the panel', () => {
  const word = n => 'mot '.repeat(n).trim();
  const steps = [1, 2, 3].map(i => ({ label: i + ' ' + word(20), prompt: 'é'.repeat(400), target: 'page:' + i + ' ' + word(30) }));
  assert.deepEqual(plain(api.normalize(steps).steps).map(step => [step.label.length <= 60, step.prompt.length, step.target.length <= 40]), [[true, 350, true], [true, 350, true], [true, 350, true]]);
  const answer = api.run({ steps }, { conversationId: 'agent-1' });
  assert.equal(answer.steps.length, 3);
  const text = JSON.stringify(answer).replace(/\s+/g, ' ');
  assert.ok(text.length < 1800, String(text.length));
});

// An engine drops a sequence variable named steps (8.5 engine, 10/12: the call ran without it, every answer no_steps):
// the router passes the argument steps, and the names agents give it, to the variable stepList.
test('the router passes the argument steps, and its other names, to the variable stepList', () => {
  const router = read('js/mcp_endpoint_router.js');
  const start = router.indexOf('var ARGUMENT_ALIASES = {');
  const end = router.indexOf("// Arguments that are neither in the tool's schema");
  assert.ok(start >= 0 && end > start);
  const sandbox = { JSON };
  vm.createContext(sandbox);
  vm.runInContext(router.slice(start, end), sandbox);
  for (const name of ['steps', 'nextSteps', 'items', 'suggestions']) {
    const args = sandbox.applyArgumentAliases('tools_next_steps', { [name]: [SAMPLE] });
    assert.deepEqual(Object.keys(args), ['stepList'], name);
    assert.equal(api.run({ steps: JSON.stringify(args.stepList) }, { conversationId: 'agent-1' }).steps.length, 1, name);
  }
});
