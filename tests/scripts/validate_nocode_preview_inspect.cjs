// Run: node --test tests/scripts/validate_nocode_preview_inspect.cjs
// nocode-form-preview-inspect: the request left in the server store under the conversation (with its steps), the Tigo
// panel taking it and answering its report, the waits (25 s, then pending; 60 s, then unavailable), the tab in the
// background, the refusals, the agent's answer made of the report, and the wiring of the tool. A fake clock moves on
// each sleep and plays the panel.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const sandbox = {};
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/nocode_preview_capture.js'), 'utf8'), sandbox);
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/nocode_preview_inspect.js'), 'utf8'), sandbox);
const inner = sandbox.C8O.nocodePreviewInspect;
// the answers of the sandbox as plain values of this realm
const plain = value => value === undefined ? value : JSON.parse(JSON.stringify(value));
const api = { run: (params, host) => plain(inner.run(params, host)), steps: value => plain(inner.steps(value)), detail: (value, parents) => plain(inner.detail(value, parents)) };

class FakeMap {
  constructor() { this.m = new Map(); }
  get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  put(k, v) { this.m.set(k, v); }
  remove(k) { this.m.delete(k); }
  putIfAbsent(k, v) { if (!this.m.has(k)) this.m.set(k, v); return null; }
  replace(k, before, after) { if (this.m.get(k) !== before) return false; this.m.set(k, after); return true; }
  keySet() { const keys = [...this.m.keys()]; return { toArray: () => keys }; }
}

const FORM = { _id: '1797616184534', name: 'Business trip request', pages: [{ pageTechName: 'Trip', name: 'Trip' }, { pageTechName: 'Done', name: 'Thanks' }] };
function world(options = {}) {
  const store = new Map();
  const clock = { now: 1793000000000 };
  const host = {
    header: name => name === 'X-Convertigo-Conversation-Id' ? (options.conversation === undefined ? 'agent-1' : options.conversation) : '',
    server: () => ({ get: k => store.has(k) ? store.get(k) : null, set: (k, v) => store.set(k, v) }),
    newMap: () => new FakeMap(),
    getForm: (id) => options.form || { status: 'ok', form: Object.assign({}, FORM, { _id: id }), authentication: { authenticated: true, user: 'google:123:testuser@example.com' } },
    now: () => clock.now,
    sleep: ms => { if (options.play) { options.play(clock.now, store.get('lib_ConvertigoAssistant.hostRequests').get('agent-1')); } clock.now += ms; },
    uuid: () => 'u1',
    publicRoot: () => 'https://nocode.example.com/convertigo'
  };
  return { host, store, clock };
}
const ID = 'insp-u1';
function requestIn(map) { const json = map.get(ID); return json ? JSON.parse(json) : null; }
function set(map, changes) { const r = requestIn(map); map.put(r.id, JSON.stringify(Object.assign(r, changes))); }

const REPORT = {
  v: 1, ready: true, viewport: { width: 390, height: 844 }, timings: { ready: 600, settled: 1300, total: 3100 },
  page: { number: 1, count: 2, name: 'Trip', pageTechName: 'Trip' },
  text: 'Business trip request Full name E-mail send',
  tree: [
    { ref: 'e0', role: 'heading', level: 1, name: 'Business trip request', box: [50, 105, 275, 97] },
    { ref: 'e1', role: 'textbox', name: 'Full name', value: 'Test User', required: true, box: [58, 427, 269, 23] },
    { ref: 'e2', role: 'button', name: 'send', box: [163, 788, 64, 56] }
  ],
  issues: [
    { kind: 'beyond_right_edge', ref: 'e2', text: 'Total of the trip', overflowPx: 48, box: [300, 900, 138, 20] },
    { kind: 'small_tap_targets', count: 2, refs: ['e5', 'e6'] },
    { kind: 'low_contrast', text: 'Add a file', ratio: 1.6 }
  ],
  scrollHeight: 1889,
  console: [{ level: 'error', text: 'TypeError: x is undefined' }, { level: 'error', text: 'TypeError: x is undefined' }, { level: 'warn', text: 'deprecated' }],
  errors: [{ message: 'ReferenceError: monaco is not defined', source: 'main.js', line: 12 }],
  failedCalls: [
    { url: '/convertigo/projects/C8Oforms/DisplayObjects/mobile/viewer/1797616184534/:edit/assets/images/svg/lucide/menu.svg', method: 'GET', status: 404 },
    { url: '/convertigo/projects/C8Oforms/DisplayObjects/mobile/viewer/1797616184534/:edit/assets/images/svg/lucide/chevron-down.svg', method: 'GET', status: 404 },
    { url: '/convertigo/projects/lib_BaseRow/.json', method: 'POST', status: 500 }
  ],
  held: [{ call: 'POST /convertigo/projects/C8Oforms/.json#APIV2_postResponse' }],
  steps: [
    { action: 'fill', target: 'Full name', ok: true, appeared: [], disappeared: [], tree: [], issues: [] },
    { action: 'click', target: 'send', ok: true, appeared: ['This field must be filled.'], disappeared: [], held: ['POST /convertigo/projects/C8Oforms/.json#APIV2_postResponse'],
      tree: [{ ref: 'e0', role: 'textbox', name: 'Purpose of the trip', required: true, box: [58, 880, 269, 23] }], issues: [] }
  ]
};

test('the panel inspects the preview: the agent reads the controls, the issues, the errors and the steps; the request goes away', () => {
  let seen = null;
  const w = world({ play: (now, map) => {
    const r = requestIn(map);
    if (r.status === 'pending' && now >= 1793000000500) { seen = r; set(map, { status: 'taken', takenAt: now }); }
    if (r.status === 'taken' && now >= 1793000003000) set(map, { status: 'done', result: { report: REPORT } });
  } });
  const answer = api.run({ formId: '1797616184534', device: 'mobile', page: 'Trip', steps: [{ action: 'fill', target: 'Full name', value: 'Ada' }, { action: 'click', target: 'send' }] }, w.host);
  assert.equal(seen.kind, 'preview-inspect');
  assert.equal(seen.user, 'testuser@example.com', 'the owner of the conversations, as the panel names them');
  assert.equal(seen.page, 'Trip');
  assert.deepEqual(seen.steps, [{ action: 'fill', target: 'Full name', value: 'Ada' }, { action: 'click', target: 'send' }]);
  assert.equal(answer.status, 'inspected');
  assert.equal(answer.ready, true);
  assert.deepEqual(answer.viewport, { width: 390, height: 844 });
  assert.deepEqual(answer.controls, ['e0 heading 1 "Business trip request" [50,105 275x97]', 'e1 textbox "Full name" = "Test User" (required) [58,427 269x23]', 'e2 button "send" [163,788 64x56]']);
  assert.match(answer.issues[0].message, /"Total of the trip" \(e2\) goes 48 px past the right edge of the 390 px screen/);
  assert.equal(answer.issues[1].info, true, 'small tap targets are said, not a defect by themselves');
  assert.match(answer.issues[2].message, /contrast of 1.6:1/);
  assert.equal(answer.pageHeight, 1889);
  assert.deepEqual(answer.errors.map(e => [e.message, e.count]), [['ReferenceError: monaco is not defined', 1], ['TypeError: x is undefined', 2]]);
  assert.equal(answer.consoleWarnings, 1);
  assert.equal(answer.errorsNote, undefined, 'hooked in time');
  const studio = answer.failedCalls.find(c => c.studio);
  assert.equal(studio.count, 2, 'the files of No Code Studio in one line per folder');
  assert.deepEqual(studio.files, ['menu.svg', 'chevron-down.svg']);
  assert.ok(answer.failedCalls.some(c => !c.studio && c.status === 500 && /lib_BaseRow/.test(c.call)));
  assert.deepEqual(answer.held, ['POST /convertigo/projects/C8Oforms/.json#APIV2_postResponse']);
  assert.equal(answer.steps.length, 2);
  assert.equal(answer.steps[0].controls, undefined, 'only the last step carries its controls');
  assert.deepEqual(answer.steps[1].appeared, ['This field must be filled.']);
  assert.deepEqual(answer.steps[1].controls, ['e0 textbox "Purpose of the trip" (required) [58,880 269x23]']);
  assert.match(answer.next, /Fix in the form what issues, errors and failedCalls show \(not the files of No Code Studio/);
  assert.match(answer.next, /held: calls a step would have sent and that may write data, never sent/);
  assert.equal(w.store.get('lib_ConvertigoAssistant.hostRequests').get('agent-1').get(ID), null);
  assert.ok(JSON.stringify(answer).length < 6000, 'a short answer');
});

test('a clean page says that nothing wrong was measured', () => {
  const clean = Object.assign({}, REPORT, { issues: [], console: [], errors: [], failedCalls: [], held: [], steps: [] });
  const w = world({ play: (now, map) => {
    const r = requestIn(map);
    if (r.status === 'pending') set(map, { status: 'done', takenAt: now, result: { report: clean } });
  } });
  const answer = api.run({ formId: '1797616184534' }, w.host);
  assert.match(answer.next, /^Nothing wrong was measured at this width/);
  const late = world({ play: (now, map) => {
    const r = requestIn(map);
    if (r.status === 'pending') set(map, { status: 'done', takenAt: now, result: { report: Object.assign({}, clean, { hookedLate: true }) } });
  } });
  assert.match(api.run({ formId: '1797616184534' }, late.host).errorsNote, /errors of its first instant may be missing/);
  assert.equal(answer.steps, undefined);
});

test('an application that never opens says so', () => {
  const w = world({ play: (now, map) => {
    const r = requestIn(map);
    if (r.status === 'pending') set(map, { status: 'done', takenAt: now, result: { report: { v: 1, ready: false, viewport: { width: 1280, height: 800 }, errors: [{ message: 'SyntaxError' }] } } });
  } });
  const answer = api.run({ formId: '1797616184534' }, w.host);
  assert.equal(answer.ready, false);
  assert.match(answer.message, /did not finish opening in the user's browser within 20 s/);
  assert.equal(answer.errors[0].message, 'SyntaxError');
});

test('25 s without an answer: pending with the inspectId, and the next call with it gets the report', () => {
  const w = world({ play: (now, map) => {
    const r = requestIn(map);
    if (r.status === 'pending') set(map, { status: 'taken', takenAt: now });
  } });
  const first = api.run({ formId: '1797616184534' }, w.host);
  assert.equal(first.status, 'pending');
  assert.equal(first.inspectId, ID);
  assert.match(first.message, /still inspecting: the report, or unavailable with its reason, comes within about 35 s\./);
  assert.equal(first.secondsLeft, 35, 'how long is left before the final answer');
  const map = w.store.get('lib_ConvertigoAssistant.hostRequests').get('agent-1');
  set(map, { status: 'done', result: { report: REPORT } });
  const second = api.run({ formId: '1797616184534', inspectId: ID }, w.host);
  assert.equal(second.status, 'inspected');
  assert.equal(api.run({ formId: '1797616184534', inspectId: 'insp-other' }, w.host).error.code, 'unknown_inspection');
});

test('a tab in the background: pending says why, then unavailable hidden_tab', () => {
  const w = world({ play: (now, map) => {
    const r = requestIn(map);
    if (r.status === 'pending') set(map, { status: 'taken', takenAt: now, note: 'hidden_tab' });
  } });
  const first = api.run({ formId: '1797616184534' }, w.host);
  assert.equal(first.status, 'pending');
  assert.match(first.message, /tab is in the background, where nothing is drawn: the inspection starts when they come back to it \(else the answer is unavailable in about 35 s\)/);
  assert.equal(first.secondsLeft, 35);
  const second = api.run({ formId: '1797616184534', inspectId: ID }, w.host);
  const third = second.status === 'pending' ? api.run({ formId: '1797616184534', inspectId: ID }, w.host) : second;
  assert.equal(third.status, 'unavailable');
  assert.equal(third.reason, 'hidden_tab');
  assert.match(third.message, /stayed in the background/);
});

test('nobody takes the request: no_page after 60 s; the panel fails: its reason', () => {
  const w = world();
  let answer = api.run({ formId: '1797616184534' }, w.host);
  answer = api.run({ formId: '1797616184534', inspectId: answer.inspectId }, w.host);
  answer = answer.status === 'pending' ? api.run({ formId: '1797616184534', inspectId: answer.inspectId }, w.host) : answer;
  assert.equal(answer.status, 'unavailable');
  assert.equal(answer.reason, 'no_page');
  const failing = world({ play: (now, map) => {
    const r = requestIn(map);
    if (r.status === 'pending') set(map, { status: 'failed', error: { reason: 'unsupported' } });
  } });
  const refused = api.run({ formId: '1797616184534' }, failing.host);
  assert.equal(refused.reason, 'unsupported');
  assert.match(refused.message, /older than this tool/);
});

test('an outside client gets the viewer address to inspect in its own browser', () => {
  const w = world({ conversation: '' });
  const answer = api.run({ formId: '1797616184534', device: 'mobile', page: 'Thanks' }, w.host);
  assert.equal(answer.status, 'unavailable');
  assert.equal(answer.reason, 'no_conversation');
  assert.equal(answer.previewUrl, 'https://nocode.example.com/convertigo/projects/C8Oforms/DisplayObjects/mobile/viewer/1797616184534/:edit/:i');
  assert.equal(answer.pageUrl, answer.previewUrl + '?previewPage=Done');
  assert.deepEqual(answer.viewport, { width: 390, height: 844 });
  assert.match(answer.message, /inspect it yourself: its texts, its accessibility tree, its console errors and failed requests/);
  assert.equal(w.store.size, 0, 'nothing queued');
});

test('the refusals: no form, device, steps, page, rights', () => {
  const w = world();
  assert.equal(api.run({}, w.host).error.code, 'missing_form');
  assert.equal(api.run({ formId: '1', device: 'tablet' }, w.host).error.code, 'invalid_device');
  assert.equal(api.run({ formId: '1', steps: [{ action: 'submit', target: 'x' }] }, w.host).error.code, 'invalid_steps');
  assert.equal(api.run({ formId: '1', steps: [{ action: 'click' }] }, w.host).error.code, 'invalid_steps');
  assert.equal(api.run({ formId: '1', steps: new Array(11).fill({ action: 'wait' }) }, w.host).error.code, 'invalid_steps');
  assert.equal(api.run({ formId: '1', steps: '[not json' }, w.host).error.code, 'invalid_steps');
  assert.equal(api.run({ formId: '1', page: 'Nope' }, w.host).reason, 'unknown_page');
  assert.equal(w.store.size, 0, 'nothing queued for a refused call');
  const forbidden = world({ form: { status: 'forbidden' } });
  assert.equal(api.run({ formId: '1' }, forbidden.host).error.code, 'forbidden');
  const anonymous = world({ form: { status: 'auth_required' } });
  assert.equal(api.run({ formId: '1' }, anonymous.host).error.code, 'auth_required');
});

test('a dry run and elements in detail: the request carries them, the answer says what the flow computed and would have sent', () => {
  let seen = null;
  const report = Object.assign({}, REPORT, {
    trace: 'flows',
    held: [],
    steps: [
      { action: 'fill', target: 'Quantity', ok: true, appeared: [], disappeared: [], values: { qty: '3', total: '37.5' }, tree: [], issues: [] },
      { action: 'run', target: 'Order', ok: true, appeared: ['Order sent'], disappeared: [],
        flows: [{ flow: 'Send order', steps: 2, notSent: [{ step: 'sendOrder', actions: { 'lib_BaseRow.forms_create': { enabled: true, vars: { amount: '37.5', password: '•••' } } } }] }],
        flowSteps: [{ name: 'computeTotal', type: 'business_logic', flow: 'Send order', value: '37.5', vars: { selfVar: '37.5' } }, { name: 'sendOrder', type: 'submit', flow: 'Send order' }],
        calls: [{ requestable: 'lib_BaseRow.forms_list', params: { table: 12 } }],
        tree: [{ ref: 'e3', role: 'button', name: 'Order', box: [10, 400, 120, 40] }], issues: [] },
      { action: 'run', target: 'Next page', ok: true, appeared: [], disappeared: [],
        flowSteps: [{ name: 'goNext', type: 'push_page', flow: 'Next page', skipped: 'dry run', opens: { page: 2, name: 'Thanks', pageTechName: 'Done' } }],
        wouldOpen: [{ page: 2, name: 'Thanks', pageTechName: 'Done' }], tree: [{ ref: 'e3', role: 'button', name: 'Order', box: [10, 400, 120, 40] }], issues: [] }
    ],
    details: [
      { target: 'e3', ref: 'e3', tag: 'ion-button', html: '<ion-button>Order</ion-button>' + 'x'.repeat(9000), shadowHtml: '<button class="button-native"></button>',
        styles: { box: [10, 400, 120, 40], display: 'inline-block', padding: '0px 16px' }, parents: [{ tag: 'div', class: 'actions', styles: { display: 'flex', gap: '8px' } }] },
      { target: 'Nope', error: 'No element "Nope" on the page.' }
    ]
  });
  const w = world({ play: (now, map) => {
    const r = requestIn(map);
    if (r.status === 'pending') { seen = r; set(map, { status: 'taken', takenAt: now }); }
    else if (r.status === 'taken') set(map, { status: 'done', result: { report } });
  } });
  const answer = api.run({ formId: '1797616184534', device: 'mobile', steps: '[{"action":"fill","target":"Quantity","value":"3"},{"action":"run","target":"Order"}]', detail: 'e3, Nope', parents: '2' }, w.host);
  assert.deepEqual(seen.steps, [{ action: 'fill', target: 'Quantity', value: '3' }, { action: 'run', target: 'Order' }]);
  assert.deepEqual(seen.detail, { targets: ['e3', 'Nope'], parents: 2 });
  assert.deepEqual(answer.steps[0].values, { qty: '3', total: '37.5' });
  assert.equal(answer.steps[1].flows[0].notSent[0].actions['lib_BaseRow.forms_create'].vars.amount, '37.5');
  assert.deepEqual(answer.steps[1].flowSteps.map(x => x.name), ['computeTotal', 'sendOrder']);
  assert.equal(answer.steps[1].calls[0].requestable, 'lib_BaseRow.forms_list');
  assert.equal(answer.details[0].tag, 'ion-button');
  assert.ok(answer.details[0].html.length <= 8193, 'the HTML is capped at 8 KB');
  assert.equal(answer.details[0].parents[0].styles.display, 'flex');
  assert.match(answer.details[1].error, /No element "Nope"/);
  assert.match(answer.next, /a flow runs as a dry run: notSent is what it would have sent/);
  assert.deepEqual(answer.steps[2].wouldOpen, [{ page: 2, name: 'Thanks', pageTechName: 'Done' }]);
  assert.equal(answer.steps[2].flowSteps[0].skipped, 'dry run');
  assert.match(answer.next, /A step the dry run skipped would have opened page 2 \(Thanks\): to inspect it, add a page step with that number\./);
  assert.equal(answer.traceNote, undefined);
  assert.equal(inner.answer({ id: 'x', device: 'mobile' }, Object.assign({}, REPORT, { trace: 'values' })).traceNote.length > 0, true, 'an older viewer: values and held calls only');
});

test('detail is checked and bounded; run is a step', () => {
  assert.deepEqual(api.detail('', null), { detail: null });
  assert.deepEqual(api.detail('["e1","e1"," Order "]', 9), { detail: { targets: ['e1', 'Order'], parents: 5 } });
  assert.deepEqual(api.detail(['e1'], undefined), { detail: { targets: ['e1'], parents: 0 } });
  assert.match(api.detail('e1,e2,e3,e4').error, /At most 3 elements/);
  assert.match(api.detail('e1', -1).error, /parents is a number from 0 to 5/);
  assert.match(api.detail('[oops').error, /detail is a list of refs/);
  assert.deepEqual(api.steps([{ action: 'run', target: 'Send order' }]), { steps: [{ action: 'run', target: 'Send order' }] });
  assert.match(api.steps([{ action: 'run' }]).error, /for run a button or a flow name/);
  const w = world();
  assert.equal(api.run({ formId: '1', detail: 'e1,e2,e3,e4' }, w.host).error.code, 'invalid_detail');
});

test('steps arrive as JSON text on the engine and are checked and bounded', () => {
  const parsed = api.steps('[{"action":"FILL","target":"e3","value":"' + 'x'.repeat(600) + '"},{"action":"wait","ms":99999},{"action":"page","target":"2"}]');
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.steps[0].action, 'fill');
  assert.equal(parsed.steps[0].value.length, 500);
  assert.equal(parsed.steps[1].ms, 5000);
  assert.deepEqual(api.steps('').steps, []);
  assert.deepEqual(api.steps(undefined).steps, []);
  // a Java string on the engine is no JS string
  const javaString = { toString: () => '[{"action":"click","target":"send"}]' };
  assert.deepEqual(api.steps(javaString).steps, [{ action: 'click', target: 'send' }]);
});

test('the tool is wired: sequence, project, router, No Code profile, schemas, read-only for the confirmation of writes', () => {
  const project = fs.readFileSync(path.join(root, 'c8oProject.yaml'), 'utf8');
  assert.match(project, /↓tools_nocode_form_preview_inspect \[sequences\.GenericSequence\]: 🗏 sequences\/tools_nocode_form_preview_inspect\.yaml/);
  const sequence = fs.readFileSync(path.join(root, '_c8oProject/sequences/tools_nocode_form_preview_inspect.yaml'), 'utf8');
  assert.match(sequence, /include\("js\/nocode_preview_capture\.js"\);\n\s+include\("js\/nocode_preview_inspect\.js"\);/);
  assert.match(sequence, /C8O\.nocodePreviewInspect\.run\(\{ project: project, formId: formId, page: page, device: device, steps: stepList, detail: detail, parents: parents, inspectId: inspectId, conversationId: conversationId, token: token \}/);
  // an engine drops a sequence variable named steps: the argument steps reaches stepList through the router's aliases
  assert.doesNotMatch(sequence, /↓steps \[variables/);
  for (const name of ['project', 'formId', 'page', 'device', 'stepList', 'detail', 'parents', 'inspectId', 'token', 'conversationId']) {
    assert.match(sequence, new RegExp('↓' + name + ' \\[variables\\.RequestableVariable-\\d+\\]: \\n'), name + ' with the trailing space of the export');
  }
  const router = fs.readFileSync(path.join(root, 'js/mcp_endpoint_router.js'), 'utf8');
  assert.match(router, /tools_nocode_form_preview_inspect: \{ steps: "stepList" \}/);
  assert.match(router, /if \(targetSequence === "tools_nocode_form_preview_capture" \|\| targetSequence === "tools_nocode_form_preview_inspect"\) \{\n\s+callVariables\.conversationId = managedConversationId/);
  const policy = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js/nocode_tool_policy.js'), 'utf8'), policy);
  assert.equal(policy.C8O.nocodeToolPolicy.allows('tools_nocode_form_preview_inspect'), true);
  const overrides = fs.readFileSync(path.join(root, 'js/schema_overrides.js'), 'utf8');
  assert.match(overrides, /if \(seq === "tools_nocode_form_preview_inspect"\) \{\n\s+return nocodeFormPreviewInspectInputSchema\(\);/);
  assert.match(overrides, /if \(seq === "tools_nocode_form_preview_inspect"\) \{\n\s+return nocodeFormPreviewInspectOutputSchema\(\);/);
  assert.match(fs.readFileSync(path.join(root, 'js/studio_write_confirm.js'), 'utf8'), /tools_nocode_form_preview_inspect: true,/);
});
