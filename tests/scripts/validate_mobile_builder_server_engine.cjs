// c8o view on a server engine (8.4.7, 04/12) answered "no viewer" after 46 s: mobile-builder-open waited its whole
// wait (45 s, the cap of the router) for a viewer that an engine with no Studio never starts. It answers at once now,
// says why, and proposes no next call (the old one, mobile-builder-open again, would wait again for nothing).
// The live proof is on a disposable server engine; this test keeps the order of the code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.resolve(__dirname, '../../js/tools_mobile_builder_open.js'), 'utf8');

test('an engine with no Studio and no web Studio waits for nothing, before the deadline is set', () => {
  const branch = source.indexOf('var serverEngine = !studioMode && !webStudio;');
  assert.ok(branch > 0);
  assert.match(source.slice(branch), /^var serverEngine = !studioMode && !webStudio;\n    if \(serverEngine\) \{\n      waitValue = false;\n      timeoutSecValue = 0;\n    \}/);
  const deadline = source.indexOf('var deadline = startedAt + (timeoutSecValue * 1000);');
  assert.ok(deadline > branch, 'the wait is cleared before its deadline is computed');
  assert.ok(source.indexOf('var webStudio = isDesktopWebStudio(Engine, studioMode);') < branch, 'the web Studio keeps its own wait');
});

test('its answer says why there is no viewer, with no next call and no browser hint', () => {
  assert.match(source, /\} else if \(serverEngine\) \{\n      message = "This engine runs no Studio \(a server\): it has no development viewer to open or wait for\. The viewer of " \+\n        "an application runs in a Studio\.";\n      nextAction = null;\n    \}/);
  assert.match(source, /: serverEngine\n        \? ""\n        : status === "stopped"/);
  assert.doesNotMatch(source, /Studio mode is disabled; this tool is intended for Studio usage/);
});
