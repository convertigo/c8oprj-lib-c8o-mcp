// Passage A-legacy (04/12): the agent wrote the requestable of a CallSequenceAction as the Studio QName of the sequence,
// "Bonjour.sq:Bonjour". The page built; on a click the app asked for a sequence named "sq:Bonjour", which does not exist,
// and the agent looked for the cause in the event. tree-apply now refuses that value before any change, and project-lint
// reports it on a page that already holds it (NGX-CALL-QNAME), both with the name to write: Bonjour.Bonjour.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const javaProxy = new Proxy(function () {}, { get: () => javaProxy, apply: () => javaProxy, construct: () => javaProxy });

function lint() {
  const sandbox = { C8O: { dbo: {}, util: {} }, Packages: javaProxy, JSON, include() {} };
  vm.createContext(sandbox);
  vm.runInContext(read('js/tools_project_lint.js'), sandbox, { filename: 'tools_project_lint.js' });
  return sandbox.C8O.lint;
}

// Only the input checks of tree-apply run: they throw before the editing profile or the batch engine is reached.
function treeApplyError(tree) {
  const context = {
    tree,
    target: 'Bonjour.Application.NgxApp.pg:Home.Content',
    include() {},
    C8O: {
      dbo: {
        batchAsTrimmed: value => (value == null ? '' : String(value).trim()),
        batchAsBoolean: (value, fallback) => (value == null ? fallback : value === true || String(value).toLowerCase() === 'true'),
        batchParseObjectInput: value => value
      }
    }
  };
  try {
    vm.runInNewContext(read('js/tools_databaseobject_tree_apply.js'), context, { filename: 'tools_databaseobject_tree_apply.js' });
  } catch (e) {
    return String(e && e.message);
  }
  return '';
}

const CALL = 'ngx.components.UIDynamicAction#CallSequenceAction';

// The button of the passage, as the agent sent it.
const button = requestable => ({
  className: 'ngx.components.UIDynamicElement#Button', name: 'ChercherButton',
  children: [{
    className: 'ngx.components.UIControlEvent', name: 'onClick', properties: { eventName: 'onClick' },
    children: [{ className: CALL, name: 'CallBonjour', properties: { requestable } }]
  }]
});

test('tree-apply refuses a Studio QName as the requestable of a CallSequenceAction, before any change, and gives the name to write', () => {
  const message = treeApplyError(button({ mode: 'PLAIN', value: 'Bonjour.sq:Bonjour' }));
  assert.equal(message, 'tree.children[0].children[0].properties.requestable must name the sequence as the app calls it, ' +
    '<project>.<sequence>: write Bonjour.Bonjour, not its Studio QName Bonjour.sq:Bonjour (the app would ask for a sequence ' +
    'named sq:Bonjour, which does not exist).');
  for (const written of ['Bonjour.sq:Bonjour', 'plain:Bonjour.sq:Bonjour', { value: 'Bonjour.sq:Bonjour' }]) {
    assert.match(treeApplyError(button(written)), /write Bonjour\.Bonjour, not its Studio QName Bonjour\.sq:Bonjour/, JSON.stringify(written));
  }
  const listed = treeApplyError({ className: 'CallSequenceAction', properties: [{ name: 'requestable', value: 'Shop.sq:orders_list' }] });
  assert.match(listed, /^tree\.properties\.requestable .*write Shop\.orders_list, not its Studio QName Shop\.sq:orders_list/);
});

test('tree-apply lets a runtime name, a script or source binding, and other objects through', () => {
  for (const requestable of ['Bonjour.Bonjour', { mode: 'PLAIN', value: 'Bonjour.Bonjour' }, { mode: 'SCRIPT', value: '"Bonjour.sq:" + x' },
    'script:this.target', { mode: 'SOURCE', value: 'Bonjour.sq:Bonjour' }]) {
    assert.doesNotMatch(treeApplyError(button(requestable)), /requestable/, JSON.stringify(requestable));
  }
  // a sequence step or a plain property named requestable elsewhere is not a page call
  assert.doesNotMatch(treeApplyError({ className: 'steps.SequenceStep', properties: { requestable: 'Bonjour.sq:Bonjour' } }), /requestable/);
});

test('project-lint reads the QName of a call from the YAML and from the in-memory bean', () => {
  const L = lint();
  const yaml = L.callQNameOf({ ionBean: 'CallSequenceAction', requestable: 'plain:Bonjour.sq:Bonjour' });
  assert.deepEqual({ ...yaml }, { written: 'Bonjour.sq:Bonjour', runtime: 'Bonjour.Bonjour', name: 'sq:Bonjour' });
  const memory = L.callQNameOf({ name: 'CallSequenceAction', properties: { requestable: { mode: 'PLAIN', value: 'Bonjour.sq:Bonjour' } } });
  assert.equal(memory.runtime, 'Bonjour.Bonjour');
  assert.equal(L.callQNameOf({ ionBean: 'CallSequenceAction', requestable: 'plain:Bonjour.cn:http.tr:GetUser' }).runtime, 'Bonjour.http.GetUser');
  assert.equal(L.callQNameOf({ ionBean: 'CallSequenceAction', requestable: 'plain:Bonjour.Bonjour' }), null, 'a runtime name is right');
  assert.equal(L.callQNameOf({ ionBean: 'CallSequenceAction', requestable: 'script:"Bonjour.sq:Bonjour"' }), null, 'a script is not resolved');
  assert.equal(L.callQNameOf({ ionBean: 'SetLocalAction', requestable: 'plain:Bonjour.sq:Bonjour' }), null, 'not a call');
  assert.equal(L.callQNameOf(null), null);
  // the QName is no call target for the other rules: callTargetOf ignored it, which let it through unseen
  assert.equal(L.callTargetOf({ ionBean: 'CallSequenceAction', requestable: 'plain:Bonjour.sq:Bonjour' }), '');
});

test('project-lint reports it as an error on the page action, with the name to write', () => {
  const source = read('js/tools_project_lint.js');
  assert.match(source, /var callQName = className === "UIDynamicAction" \? C8O\.lint\.callQNameOf\(bean\) : null;\n\s+if \(callQName\) \{\n\s+add\("NGX-CALL-QNAME", "error", dbo, "The page calls " \+ callQName\.written \+ ", the Studio QName of the sequence/);
  assert.match(source, /"Write " \+ callQName\.runtime \+ " \(<project>\.<sequence>\) in requestable\."/);
});
