// Run: node --test tests/scripts/validate_rhino_round_2312.cjs
// The engine runs this library in Rhino 1.9.3, not Node: the tests of the trial of 23/12 passed in Node while the engine
// refused a regular expression of the notes secret rules ("invalid range in character class"). Here, with the Rhino of
// the engine (RHINO_TEST_JAR, else the Gradle cache; JDK 17+), tests/scripts/RhinoRound.java:
// - compiles every regular expression literal of the files of the library changed since v0.3.0-beta.97, as the engine
//   evaluates it (each character class tried on a text it scans);
// - runs the Rhino test scripts of tests/rhino: the notes secret rules and unreadable notes, the refusal of a script that
//   does not compile, batch-call with a failed run, the run crud-proof reads, on real answers of an 8.5 engine.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const cache = path.join(os.homedir(), '.gradle/caches/modules-2/files-2.1/org.mozilla/rhino/1.9.3');
const findJar = dir => {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir)) {
    const file = path.join(dir, entry, 'rhino-1.9.3.jar');
    if (fs.existsSync(file)) return file;
  }
  return null;
};
const jar = process.env.RHINO_TEST_JAR || findJar(cache);
const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java';
const skip = !jar && 'Set RHINO_TEST_JAR to a Rhino 1.9.3 jar (JDK 17+ required)';
const round = args => spawnSync(java, ['-cp', jar, path.join(__dirname, 'RhinoRound.java'), ...args], { encoding: 'utf8', timeout: 120000 });

// the files of the library (js/) changed since the tag, null when git or the tag is not there (js/custom.js, a browser
// script, is not engine code: Rhino does not parse it)
function changedFiles() {
  const diff = spawnSync('git', ['diff', '--name-only', 'v0.3.0-beta.97', '--', 'js/*.js'], { cwd: root, encoding: 'utf8' });
  return diff.status === 0 ? diff.stdout.split('\n').filter(f => f && f !== 'js/custom.js' && fs.existsSync(path.join(root, f))) : null;
}

test('every regular expression of the changed files compiles and matches in Rhino 1.9.3', { skip }, t => {
  const files = changedFiles();
  if (files === null) {
    t.skip('no tag v0.3.0-beta.97 to compare with');
    return;
  }
  if (!files.length) {
    return;
  }
  const out = round(['regex', root, ...files]);
  assert.equal(out.status, 0, out.stderr + out.stdout);
  assert.match(out.stdout, /regex literals compiled: \d+/);
});

test('the Rhino test scripts of tests/rhino pass', { skip }, () => {
  const scripts = fs.readdirSync(path.join(root, 'tests/rhino')).filter(f => f.endsWith('.js') && f !== 'harness.js').sort().map(f => 'tests/rhino/' + f);
  assert.ok(scripts.length > 0);
  const out = round(['run', root, ...scripts]);
  assert.equal(out.status, 0, out.stderr + out.stdout);
  scripts.forEach(script => assert.match(out.stdout, new RegExp('PASS ' + script.replace(/[./]/g, '\\$&') + ' \\d+ tests')));
});

test('the check finds the expression the engine refused (the class alone, on a text it scans)', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c8o-mcp-rhino-'));
  try {
    fs.writeFileSync(path.join(dir, 'old.js'), 'var PROSE = /^[A-Za-z\\u00C0-\\u024F]+$/i;\nvar FINE = /^[a-z\\u00DF-\\u00FF]+$/;\n');
    const out = round(['regex', dir, 'old.js']);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /old\.js:1 .*invalid range in character class/);
    assert.doesNotMatch(out.stderr, /old\.js:2/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
