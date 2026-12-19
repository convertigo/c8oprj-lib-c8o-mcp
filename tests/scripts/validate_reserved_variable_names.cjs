// Run: node --test tests/scripts/validate_reserved_variable_names.cjs
// The engine puts its own objects in the JavaScript scope of a sequence (RequestableObject.prepareForRequestable):
// context, log, steps, dom, use, include and synchronized. A sequence variable with one of these names is hidden by the
// engine's object: its value never reaches the steps. next-steps (10/12) and nocode-form-preview-inspect (19/12) lost
// their steps that way; their argument now reaches a variable stepList through the router's aliases.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const RESERVED = ['context', 'log', 'steps', 'dom', 'use', 'include', 'synchronized'];

test('no sequence variable takes a name the engine puts in the scope of a sequence', () => {
  const dir = path.join(root, '_c8oProject/sequences');
  const found = [];
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.yaml'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const match of text.matchAll(/^↓([A-Za-z_$][\w$]*) \[variables\./gm)) {
      if (RESERVED.includes(match[1])) {
        found.push(file + ': ' + match[1]);
      }
    }
  }
  assert.deepEqual(found, [], 'name the variable otherwise and map the argument to it in ARGUMENT_ALIASES (js/mcp_endpoint_router.js)');
});
