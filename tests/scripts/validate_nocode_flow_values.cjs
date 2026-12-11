// Run: node --test tests/scripts/validate_nocode_flow_values.cjs
// An agent wrote flows blind for several turns, each told « validé »: <img src="{{ ... }}"> in a description, a formula
// step placed before the submit it read, actions.<step> read as the value in JavaScript, an "already exists" check by
// is_empty on a grid, a save of computed values through hidden fields. Measured in the viewer of C8Oforms 2.4 (contract
// v122, 52fea93c0) on a headless bench, 11/12 (~/dev/test-assistant/recettes-flux-1211/rapport.md):
// - JavaScript: actions.<step> is { name, type, value }; a submit's value is { document } (an HTTP call) or the row a
//   saveTo wrote; each run of a flow empties the values of its steps first; a formula step is computed once.
// - {{ }} texts: actions.<step> is the value itself; a {{ }} inside a tag is not read; a formula returning the tag is.
// - saveTo { value: "{{ }}" } is saved with its braces; a $$START reference to a formula or a step is resolved.
// - is_empty on a grid tests its selected row; a filtered source read right after its key changed gives the old rows,
//   refresh_grid first gives the new ones.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readSkillFile, drawerLines } = require('../helpers/nocode_skill.cjs');

test('the recipes of flow values are a drawer the agent reads before writing a flow that reads a step or a formula', () => {
  const drawer = drawerLines().find(p => p.file === 'flow-values.md');
  assert.ok(drawer, 'SKILL.md names flow-values.md');
  assert.match(drawer.when, /a step, a condition or a text that reads a step or a formula, an image whose address is computed, or a save of a computed value/);
  const text = readSkillFile('flow-values.md');
  // (b) a step read in a formula and in a condition
  assert.match(text, /`actions\.<step>` is the entry of the step, `\{ name, type, value \}`: read `actions\.<step>\.value`/);
  assert.match(text, /In a `\{\{ \}\}` text, `actions\.<step>` is already the value: `\{\{ actions\.lookup\.document\.object\.title \}\}`/);
  assert.match(text, /Each run of a flow first empties the values of its own steps, and a step is computed once, when the flow reaches it/);
  assert.match(text, /or in a formula of the `formulas` flow: that one, and every text showing it, is computed again each time the step answers/);
  assert.match(text, /tests its selected row, not its rows/);
  assert.match(text, /\{ expression: "api\.rows\('<list>'\)\.length == 0" \}/);
  // (a) an image whose address comes from an action
  assert.match(text, /A `\{\{ \}\}` inside an HTML tag \(`src`, `href`, `style`\) is not read/);
  assert.match(text, /api\.escape\(actions\.lookup\.value\.document\.object\.image\)/);
  // a computed value saved without hidden fields
  assert.match(text, /A `\{\{ \}\}` in `\{ value \}` is saved as written, braces included/);
  assert.match(text, /c8opath\\"\:\\"value\.document\.object\.title\\"/);
  // (c) look in a table first, else call the service and keep the row
  assert.match(text, /The flow refreshes it first/);
  assert.match(text, /\[\{ type: "refresh_grid", targetGrid: "known" \}/);
  assert.match(text, /After the save the list is read again in the same flow/);
  // generic: no name of an application, and no tool-call markup pasted by mistake
  assert.doesNotMatch(text, /<\/?(invoke|parameter|function_calls|antml)/);
  assert.ok(text.length < 6000, 'flow-values.md stays short: ' + text.length);
});

test('an "already exists" check is no longer told to use is_empty on a grid, which tests its selected row', () => {
  const quality = readSkillFile('generation-quality.md');
  assert.doesNotMatch(quality, /its emptiness \(`disabledIf`\/`visibleIf` `is_empty` on that grid\)/);
  assert.match(quality, /empty when `api\.rows\('<grid>'\)\.length == 0` \(`is_empty` on a grid tests its selected row: `flow-values\.md`\)/);
});

test('the final answer tells a flow saved and valid from a flow run and seen working, and a trial in the application is announced and removed', () => {
  const summary = readSkillFile('SKILL.md');
  const speaking = summary.slice(summary.indexOf('## Speaking to the user\n'), summary.indexOf('## Next steps'));
  assert.match(speaking, /^No tool runs a flow: a save and a clean validation prove a flow written, not working\. Call it tried only when you ran it and saw it work \(a capture, rows read back\); otherwise tell the user it is saved but untried, and what to do and see to try it\. A trial in their application \(a row, a step, a component\) is announced first and removed after\.$/m);
});
