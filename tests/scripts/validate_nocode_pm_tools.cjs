// Run: node --test tests/scripts/validate_nocode_pm_tools.cjs
// Tigo No Code as a project manager, stage 1 (js/nocode_pm_tools.js, contract ~/dev/test-assistant/tigo-chef-de-projet/
// contrat-outils.md v2): nocode-requests-update, nocode-decision-ask, nocode-validation-ask and nocode-publish-ask, the
// cards of the Tigo panel. They write nothing; two read the application with the user's rights. Listed like next-steps,
// refused at the call when the panel did not declare the mode (panel_unsupported).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function load() {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(read('js/nocode_pm_tools.js'), sandbox, { filename: 'js/nocode_pm_tools.js' });
  return sandbox.C8O.nocodePmTools;
}
const api = load();

// a fixed draw: ids are reproducible
function draws(...values) {
  let i = 0;
  return () => values[i++ % values.length];
}
const CTX = { declared: true, random: draws(0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9) };
const fresh = () => ({ declared: true, random: draws(0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9) });

// ---- the declaration of the panel ------------------------------------------------------------------------------------

test('the mode counts when the panel declared it for the user or for the conversation, recently', () => {
  const now = 1796900000000;
  const store = entries => name => (entries[name] === undefined ? null : entries[name]);
  const pm = JSON.stringify({ features: ['pm'], at: now - 1000 });
  assert.equal(api.declared(store({ 'user:ines': pm }), 'ines', '', now), true);
  assert.equal(api.declared(store({ 'conversation:agent-1': pm }), '', 'agent-1', now), true);
  // the engine hands a String object, and a map value may already be an object
  assert.equal(api.declared(store({ 'user:ines': new String(pm) }), 'ines', 'agent-1', now), true);
  assert.equal(api.declared(store({ 'user:ines': { features: ['pm'], at: now } }), 'ines', '', now), true);
  assert.equal(api.declared(store({}), 'ines', 'agent-1', now), false, 'never declared');
  assert.equal(api.declared(store({ 'user:ines': JSON.stringify({ features: ['other'], at: now }) }), 'ines', '', now), false);
  assert.equal(api.declared(store({ 'user:ines': JSON.stringify({ features: ['pm'], at: now - 25 * 3600 * 1000 }) }), 'ines', '', now), false, 'older than a day');
  assert.equal(api.declared(store({ 'user:ines': '{not json' }), 'ines', '', now), false);
  assert.equal(api.declared(store({ 'conversation:../x': pm }), '', '../x', now), false, 'a conversation id is a plain name');
  assert.equal(api.declared(() => { throw new Error('no store'); }, 'ines', 'agent-1', now), false);
});

test('without the declaration every tool refuses panel_unsupported and says to ask in the text', () => {
  const host = fakeHost();
  for (const answer of [
    api.requestsUpdate({ requests: [{ title: 'Ajouter le motif' }] }, { declared: false }),
    api.decisionAsk(DECISION, { declared: false }),
    api.validationAsk({ id: 'f1', requestId: 'r00001', page: 'Demande' }, { declared: false }, host),
    api.publishAsk({ id: 'f1' }, { declared: false }, host)
  ]) {
    assert.equal(answer.status, 'error');
    assert.equal(answer.error.code, 'panel_unsupported');
    assert.match(answer.error.message, /Ask your question in the text of your answer instead: one question/);
    assert.match(answer.error.message, /without speaking of a card or a button/);
  }
  assert.equal(host.calls.length, 0, 'the application is not read for a refused call');
});

// ---- nocode-requests-update ------------------------------------------------------------------------------------------

test('requests: new ones get an id, existing ones keep theirs; the forms the agents give are read', () => {
  const answer = plain(api.requestsUpdate({ requests: JSON.stringify([
    { title: 'Ajouter le motif d’absence', page: 'Demande', status: 'not_started' },
    { id: 'r5t1z0', status: 'in_progress' },
    { title: '  Calculer la date de retour\n', after: 'r5t1z0', note: 'Après le solde : même page.', attachment: '/tmp/agents/attachments/ines/capture.png' }
  ]) }, fresh()));
  assert.equal(answer.status, 'ok');
  assert.equal(answer.requests.length, 3);
  assert.match(answer.requests[0].id, /^r[0-9a-z]{5}$/);
  assert.equal(answer.requests[0].status, 'not_started');
  assert.deepEqual(answer.requests[1], { id: 'r5t1z0', status: 'in_progress' });
  assert.equal(answer.requests[2].title, 'Calculer la date de retour');
  assert.equal(answer.requests[2].status, 'not_started', 'a new request starts not started');
  assert.equal(answer.requests[2].attachment, 'capture.png', 'a name, never a path');
  assert.deepEqual(answer.created, [answer.requests[0].id, answer.requests[2].id]);
  assert.notEqual(answer.requests[0].id, answer.requests[2].id);
  // twice encoded, a String object, one object, aliases of the fields
  assert.equal(api.requestsUpdate({ requests: JSON.stringify(JSON.stringify([{ title: 'A' }])) }, fresh()).requests.length, 1);
  assert.equal(api.requestsUpdate({ requests: new String('[{"label":"A","state":"in-progress"}]') }, fresh()).requests[0].status, 'in_progress');
  assert.equal(api.requestsUpdate({ requests: { title: 'Seule' } }, fresh()).requests[0].title, 'Seule');
});

test('requests: what the cards decide, bad ids, more than four and empty ones are dropped with why', () => {
  const answer = plain(api.requestsUpdate({ requests: [
    { id: 'r00001', status: 'to_decide' },
    { id: 'R-1', title: 'x' },
    { title: '' },
    { title: 'Nouvelle', status: 'dropped' },
    { title: 'Attend', after: 'nope' },
    { title: 'Une', status: 'finished' },
    { title: 'A1' }, { title: 'A2' }, { title: 'A3' }, { title: 'A4' }, { title: 'A5' }
  ] }, fresh()));
  assert.deepEqual(answer.dropped.map(d => [d.index, d.reason]), [
    [0, 'derived_status'], [1, 'bad_id'], [2, 'empty'], [3, 'dropped_new'], [4, 'bad_after'], [5, 'bad_status'], [10, 'over_limit']
  ]);
  assert.match(answer.dropped[0].why, /come from the cards/);
  assert.deepEqual(answer.requests.map(r => r.title), ['A1', 'A2', 'A3', 'A4']);
  const none = plain(api.requestsUpdate({ requests: [{ status: 'to_validate', id: 'r00001' }] }, fresh()));
  assert.equal(none.status, 'error');
  assert.equal(none.error.code, 'no_requests');
  assert.equal(none.dropped[0].reason, 'derived_status');
});

// The third agent runtime hands the panel the answer only, as text cut at 1,800 characters.
test('requests: four at their bounds answer under 1,800 characters', () => {
  const long = n => 'é'.repeat(n);
  const requests = [1, 2, 3, 4].map(i => ({ title: i + long(90), page: long(60), note: long(150), after: 'r0000' + i, attachment: long(80) + '.png' }));
  const answer = api.requestsUpdate({ requests }, fresh());
  assert.equal(answer.requests.length, 4);
  assert.ok(JSON.stringify(answer).length < 1800, String(JSON.stringify(answer).length));
});

// ---- nocode-decision-ask ---------------------------------------------------------------------------------------------

const DECISION = {
  question: 'Motif d’absence : une liste fixe ou un texte libre ?',
  why: 'Votre réponse change la page Demande et le tableau de bord.',
  topic: 'Motif d’absence',
  requestId: 'r7k2p0',
  options: [
    { label: 'Texte libre', detail: 'Plus souple, mais impossible à compter.' },
    { label: 'Liste fixe : Congés payés, RTT, Maladie, Sans solde', detail: 'Le tableau de bord pourra compter les absences par motif.', short: 'liste fixe', recommended: true },
    { label: 'Liste fixe et précision libre' }
  ]
};

test('decision: the recommended option first, an id, and the instruction to end the turn', () => {
  const answer = plain(api.decisionAsk(DECISION, fresh()));
  assert.equal(answer.status, 'ok');
  assert.match(answer.id, /^d[0-9a-z]{5}$/);
  assert.deepEqual(answer.options.map(o => o.label), ['Liste fixe : Congés payés, RTT, Maladie, Sans solde', 'Texte libre', 'Liste fixe et précision libre']);
  assert.equal(answer.options[0].recommended, true);
  assert.equal(answer.options[0].short, 'liste fixe');
  assert.equal(answer.requestId, 'r7k2p0');
  assert.match(answer.next, /end your turn: the answer comes as the next message/);
  // the options as JSON text, as the engine hands them
  assert.equal(api.decisionAsk(Object.assign({}, DECISION, { options: new String(JSON.stringify(DECISION.options)) }), fresh()).options.length, 3);
});

test('decision: one or five options, a duplicate, two recommended, no question or a bad request are refused with the fix', () => {
  const ask = changes => plain(api.decisionAsk(Object.assign({}, DECISION, changes), fresh()));
  assert.equal(ask({ options: [{ label: 'Seul' }] }).error.code, 'too_few_options');
  assert.match(ask({ options: [{ label: 'Seul' }] }).error.message, /2 to 4 options/);
  assert.equal(ask({ options: ['A', 'B', 'C', 'D', 'E'] }).error.code, 'too_many_options');
  assert.match(ask({ options: ['A', 'B', 'C', 'D', 'E'] }).error.message, /The panel adds Other answer and Decide later itself/);
  assert.equal(ask({ options: ['Liste fixe', 'liste fixe.'] }).error.code, 'duplicate_option');
  assert.equal(ask({ options: [{ label: 'A', recommended: true }, { label: 'B', recommended: 'true' }] }).error.code, 'two_recommended');
  assert.equal(ask({ question: '  ' }).error.code, 'empty_question');
  assert.equal(ask({ requestId: 'request-1' }).error.code, 'bad_request_id');
});

test('decision: four options at their bounds answer under 1,800 characters', () => {
  const long = n => 'é'.repeat(n);
  const answer = api.decisionAsk({ question: long(200), why: long(200), topic: long(60), requestId: 'r00001',
    options: [1, 2, 3, 4].map(i => ({ label: i + long(120), detail: long(160), short: long(50), recommended: i === 2 })) }, fresh());
  assert.equal(answer.status, 'ok');
  assert.ok(JSON.stringify(answer).length < 1800, String(JSON.stringify(answer).length));
});

// ---- the application: a fake host -----------------------------------------------------------------------------------

const FORM = {
  _id: 'f1', _rev: '7-abc', name: 'Congés',
  pages: [{ name: 'Demande', pageTechName: 'page_demande' }, { name: 'Validation', pageTechName: 'page_validation' }],
  collabs: ['C8Oreserved_ines@example.org'], shared: ['Salariés'], c8oGrp: { 'C8Oreserved_owner@example.org': true, Salariés: true, _C8O_HIDDEN_x: true }
};

function fakeHost({ form = FORM, published = { _id: 'published_f1', version: '2', parentRev: '5-old', sharedAnonymous: false, collabs: ['C8Oreserved_ines@example.org'], shared: ['Salariés'], c8oGrp: { 'C8Oreserved_owner@example.org': true, Salariés: true } },
  validation = { valid: true, issueCount: 0, warningCount: 2 }, preview = null } = {}) {
  const calls = [];
  return {
    calls,
    getForm: id => { calls.push(['getForm', id]); return id === form._id ? form : { status: 'unavailable', fetched: false }; },
    readDocument: id => { calls.push(['readDocument', id]); return id === 'published_' + form._id ? published : (id === form._id ? form : null); },
    validate: () => { calls.push(['validate']); return validation; },
    accessPreview: id => { calls.push(['accessPreview', id]); return preview || { ok: true, sharing: { accounts: [], gaining: [], losing: [], changed: [], firstPublication: false } }; },
    store: () => null,
    user: () => ''
  };
}

// ---- nocode-validation-ask -------------------------------------------------------------------------------------------

test('validation: the frames of the page before (online) and after (the draft), found by name, tech name or number', () => {
  const answer = plain(api.validationAsk({ id: 'f1', requestId: 'r2b8c0', page: 'validation', summary: 'Regardez, puis validez.' }, fresh(), fakeHost()));
  assert.equal(answer.status, 'ok');
  assert.match(answer.id, /^v[0-9a-z]{5}$/);
  assert.deepEqual(answer.page, { name: 'Validation', pageTechName: 'page_validation' });
  assert.equal(answer.after.url, '/convertigo/projects/C8Oforms/DisplayObjects/mobile/viewer/f1/:edit/:i?previewFrame=1&previewPage=page_validation');
  assert.equal(answer.before.url, '/convertigo/projects/C8Oforms/DisplayObjects/mobile/viewer/published_f1/:edit/:i?previewFrame=1&previewPage=page_validation');
  assert.equal(answer.before.version, '2');
  assert.equal(answer.neverPublished, undefined);
  assert.equal(api.validationAsk({ id: 'f1', requestId: 'r2b8c0', page: 'page_demande' }, fresh(), fakeHost()).page.name, 'Demande');
  assert.equal(api.validationAsk({ id: 'f1', requestId: 'r2b8c0', page: '2' }, fresh(), fakeHost()).page.pageTechName, 'page_validation');
  const never = plain(api.validationAsk({ id: 'f1', requestId: 'r2b8c0', page: 'Demande' }, fresh(), fakeHost({ published: null })));
  assert.equal(never.before, null);
  assert.equal(never.neverPublished, true);
});

test('validation: an unknown page lists the pages; a bad request, no id, a published id or an unreadable app are refused', () => {
  const unknown = plain(api.validationAsk({ id: 'f1', requestId: 'r2b8c0', page: 'Tableau' }, fresh(), fakeHost()));
  assert.equal(unknown.error.code, 'unknown_page');
  assert.deepEqual(unknown.pages, ['Demande', 'Validation']);
  assert.equal(api.validationAsk({ id: 'f1', requestId: 'x', page: 'Demande' }, fresh(), fakeHost()).error.code, 'bad_request_id');
  assert.equal(api.validationAsk({ requestId: 'r2b8c0', page: 'Demande' }, fresh(), fakeHost()).error.code, 'missing_id');
  assert.equal(api.validationAsk({ id: 'published_f1', requestId: 'r2b8c0', page: 'Demande' }, fresh(), fakeHost()).error.code, 'published_id');
  assert.equal(api.validationAsk({ id: 'f9', requestId: 'r2b8c0', page: 'Demande' }, fresh(), fakeHost()).error.code, 'form_unavailable');
  const host = fakeHost();
  host.getForm = () => ({ status: 'auth_required', fetched: false });
  assert.equal(api.validationAsk({ id: 'f1', requestId: 'r2b8c0', page: 'Demande' }, fresh(), host).error.code, 'auth_required');
});

// ---- nocode-publish-ask ----------------------------------------------------------------------------------------------

const account = (who, roles = ['shared']) => ({ who, roles });

test('go: the next version, no blocking error, and who it reaches as C8Oforms computes it', () => {
  const losing = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(n => account('C8Oreserved_' + n + '@example.org'));
  const preview = { ok: true, sharing: {
    accounts: [account('C8Oreserved_google:123:ines@example.org', ['edit']), account('Salariés'), account('Managers'), account('*', ['anonymous'])],
    gaining: [account('C8Oreserved_google:123:ines@example.org', ['edit'])], losing, changed: [], firstPublication: false } };
  const answer = plain(api.publishAsk({ id: 'f1', checks: ['3 pages regardées dans l’aperçu'] }, fresh(), fakeHost({ preview })));
  assert.equal(answer.status, 'ok');
  assert.match(answer.id, /^p[0-9a-z]{5}$/);
  assert.equal(answer.rev, '7-abc');
  assert.equal(answer.version, '3');
  assert.deepEqual(answer.current, { version: '2', access: 'authenticated' });
  assert.deepEqual(answer.validation, { errorCount: 0, warningCount: 2 });
  assert.equal(answer.access.status, 'computed');
  assert.match(answer.access.key, /^[0-9a-f]{8}$/);
  assert.equal(answer.access.losing.length, 5, 'five names');
  assert.equal(answer.access.losingCount, 7, 'and the exact number');
  assert.deepEqual(answer.access.gaining, [{ who: 'ines@example.org', kind: 'user', roles: ['edit'] }], 'the login after the last colon');
  assert.equal(answer.access.gainingCount, 1);
  assert.deepEqual(answer.access.reach, { users: 1, groups: 2, anyone: true });
  assert.deepEqual(answer.checks, ['3 pages regardées dans l’aperçu']);
  assert.equal(Object.keys(answer)[2], 'rev');
  assert.equal(Object.keys(answer)[3], 'access', 'the access before the rest: a cut answer never loses a loss');
  assert.match(answer.next, /never publish before the user's go/);
});

test('go: the access key covers the whole lists, whatever their order, and changes with any of them', () => {
  const sharing = { losing: [account('C8Oreserved_a'), account('C8Oreserved_b')], gaining: [account('X', ['edit'])], changed: [], firstPublication: false };
  const same = { losing: [account('C8Oreserved_b'), account('C8Oreserved_a')], gaining: [account('X', ['edit'])], changed: [], firstPublication: false };
  assert.equal(api.accessKey(sharing), api.accessKey(same));
  assert.notEqual(api.accessKey(sharing), api.accessKey(Object.assign({}, sharing, { losing: [account('C8Oreserved_a')] })));
  assert.notEqual(api.accessKey(sharing), api.accessKey(Object.assign({}, sharing, { gaining: [account('X', ['shared'])] })));
  assert.notEqual(api.accessKey(sharing), api.accessKey(Object.assign({}, sharing, { firstPublication: true })));
});

test('go: without the calculation, nothing is said about who loses the access; settings that differ are flagged', () => {
  const unsupported = plain(api.publishAsk({ id: 'f1' }, fresh(), fakeHost({ preview: { unsupported: true } })));
  assert.deepEqual(unsupported.access, { status: 'unavailable', reason: 'unsupported' }, 'the same settings online: nothing more is said');
  for (const side of ['losing', 'losingCount', 'gaining', 'reach', 'key']) assert.equal(unsupported.access[side], undefined, side);
  const differ = plain(api.publishAsk({ id: 'f1' }, fresh(), fakeHost({ preview: { unsupported: true },
    form: Object.assign({}, FORM, { collabs: ['C8Oreserved_ines@example.org', 'C8Oreserved_hugo@example.org'] }) })));
  assert.deepEqual(differ.access, { status: 'unavailable', reason: 'unsupported', settingsChanged: true });
});

test('go: settingsChanged compares the access settings of the draft and of the version online, true only when they differ', () => {
  const online = { _id: 'published_f1', version: '2', parentRev: '5-old', collabs: ['C8Oreserved_ines@example.org'], shared: ['Salariés'], c8oGrp: { 'C8Oreserved_owner@example.org': true, Salariés: true } };
  const draft = Object.assign({}, FORM);
  assert.equal(api.settingsDiffer(Object.assign({}, draft, { c8oGrp: { 'C8Oreserved_owner@example.org': true, Salariés: true, _C8O_HIDDEN_x: true } }), online), false, 'the hidden groups of the server are left out');
  assert.equal(api.settingsDiffer(Object.assign({}, draft, { collabs: ['C8Oreserved_ines@example.org', 'C8Oreserved_hugo@example.org'] }), online), true);
  assert.equal(api.settingsDiffer(Object.assign({}, draft, { sharedAnonymous: true }), online), true);
  assert.equal(api.settingsDiffer(draft, null), false);
  const equal = plain(api.publishAsk({ id: 'f1' }, fresh(), fakeHost({ preview: { error: 'unauthorized' }, published: Object.assign({}, online), form: Object.assign({}, FORM, { c8oGrp: online.c8oGrp }) })));
  assert.deepEqual(equal.access, { status: 'unavailable', reason: 'unauthorized' }, 'false is never shown; an author without the right to edit gets no list');
  assert.equal(plain(api.publishAsk({ id: 'f1' }, fresh(), fakeHost({ preview: { error: 'preview_failed' } }))).access.reason, 'preview_failed');
});

test('go: nothing new, blocking issues or a first publication', () => {
  const same = plain(api.publishAsk({ id: 'f1' }, fresh(), fakeHost({ published: { _id: 'published_f1', version: '2', parentRev: '7-abc' } })));
  assert.equal(same.error.code, 'nothing_to_publish');
  const invalid = plain(api.publishAsk({ id: 'f1' }, fresh(), fakeHost({ validation: { valid: false, issueCount: 3, issues: [1, 2, 3] } })));
  assert.equal(invalid.error.code, 'invalid');
  assert.equal(invalid.errorCount, 3);
  const first = plain(api.publishAsk({ id: 'f1' }, fresh(), fakeHost({ published: null, preview: { ok: true, sharing: { accounts: [], gaining: [], losing: [], changed: [], firstPublication: true } } })));
  assert.equal(first.version, '1');
  assert.equal(first.current, null);
  assert.equal(first.access.firstPublication, true);
  assert.equal(first.access.losingCount, 0, 'computed: no one loses the access');
  // as No Code Studio before publishing: a first publication shows whom it reaches, never a list of who gains the access
  const firstReach = plain(api.publishAsk({ id: 'f1' }, fresh(), fakeHost({ published: null, preview: { ok: true, sharing: {
    accounts: [account('C8Oreserved_ines@example.org', ['edit']), account('Salariés')], gaining: [account('C8Oreserved_ines@example.org', ['edit']), account('Salariés')],
    losing: [], changed: [], firstPublication: true } } })));
  assert.equal(firstReach.access.gaining, undefined);
  assert.equal(firstReach.access.gainingCount, undefined);
  assert.deepEqual(firstReach.access.reach, { users: 1, groups: 1, anyone: false });
});

test('go: five names at their bounds in each list answer under 1,800 characters', () => {
  const many = n => Array.from({ length: 9 }, (_, i) => account('C8Oreserved_' + 'x'.repeat(70) + n + i + '@example.org', ['edit', 'responses', 'shared']));
  const answer = api.publishAsk({ id: 'f1', checks: ['é'.repeat(120), 'é'.repeat(120), 'é'.repeat(120)], note: 'é'.repeat(200) }, fresh(),
    fakeHost({ preview: { ok: true, sharing: { accounts: many('a'), gaining: many('g'), losing: many('l'), changed: [], firstPublication: false } } }));
  assert.equal(answer.access.losing.length, 5);
  assert.ok(JSON.stringify(answer).length < 1800, String(JSON.stringify(answer).length));
});

test('nocode-form-publish with the accessKey of the go: publishes only when the access is the one the card showed', () => {
  const sharing = { accounts: [], gaining: [], losing: [account('C8Oreserved_a')], changed: [], firstPublication: false };
  const key = api.accessKey(sharing);
  assert.equal(api.checkAccessKey('', { ok: true, sharing }), null, 'no key: unchanged behavior');
  assert.equal(api.checkAccessKey(key, { ok: true, sharing }), null);
  const moved = plain(api.checkAccessKey(key, { ok: true, sharing: Object.assign({}, sharing, { losing: [account('C8Oreserved_a'), account('C8Oreserved_b')] }) }));
  assert.equal(moved.error.code, 'access_moved');
  assert.match(moved.error.message, /nothing was published/);
  assert.equal(moved.access.losingCount, 2);
  assert.equal(api.checkAccessKey(key, { error: 'preview_failed' }).error.code, 'access_moved', 'not read again: nothing is published');
  const publish = read('js/nocode_publish.js');
  assert.match(publish, /if \(trimmed\(opts\.accessKey\)\.length && typeof C8O\.nocodePmTools !== "undefined"\) \{\n\s+var accessRefusal = C8O\.nocodePmTools\.checkAccessKey\(opts\.accessKey, C8O\.nocodePublish\.accessPreview\(project, formId\)\);/);
  assert.ok(publish.indexOf('checkAccessKey(opts.accessKey') < publish.indexOf('var outcome = callPublish(project, formId, rev, { publishing: true }, null);'), 'before the publication');
  assert.match(publish, /C8O\.nocodePublish\.accessPreview = function \(project, id\) \{[\s\S]*?"APIV2_PublishAccessPreview", \{ id: id \}/);
  const sequence = read('_c8oProject/sequences/tools_nocode_form_publish.yaml');
  assert.match(sequence, /include\("js\/nocode_pm_tools\.js"\);/);
  assert.match(sequence, /accessKey: typeof accessKey === "undefined" \|\| accessKey == null \? "" : String\(accessKey\)/);
  assert.match(sequence, /↓accessKey \[variables\.RequestableVariable-\d+\]: \n/);
});

// ---- the sequences, as the engine runs them --------------------------------------------------------------------------

const SEQUENCES = ['tools_nocode_requests_update', 'tools_nocode_decision_ask', 'tools_nocode_validation_ask', 'tools_nocode_publish_ask'];

function runExpression(yaml) {
  return /expression: \|\n {4}'([\s\S]*?)'\n↓/.exec(yaml)[1].replace(/\n {4}/g, '\n');
}

// Each name of these variables was proven on a headless 8.5 engine (10/12): only a variable named steps is dropped.
test('each sequence runs the module with its variables, never one named steps, and the conversation the router set', () => {
  const variables = {
    tools_nocode_requests_update: { requests: new String(JSON.stringify([{ title: 'Ajouter le motif' }])) },
    tools_nocode_decision_ask: { question: new String(DECISION.question), why: new String(''), topic: new String(''), requestId: new String(''), options: new String(JSON.stringify(DECISION.options)) },
    tools_nocode_validation_ask: { id: new String('f1'), requestId: new String('r2b8c0'), page: new String('Demande'), title: new String(''), summary: new String('') },
    tools_nocode_publish_ask: { id: new String('f1'), checks: new String(''), note: new String('') }
  };
  for (const sequence of SEQUENCES) {
    const yaml = read(`_c8oProject/sequences/${sequence}.yaml`);
    assert.match(yaml, /^accessibility: Private$/m, sequence);
    assert.match(yaml, /↓Run \[steps\.SimpleStep-\d{13}\]: \n/, sequence + ': trailing space of a key line');
    assert.doesNotMatch(yaml, /↓steps \[variables\./, sequence + ': an engine drops a variable named steps');
    assert.match(yaml, /↓conversationId \[variables\.RequestableVariable-\d+\]: \n/, sequence);
    const expression = runExpression(yaml);
    assert.equal(expression.includes("'"), false, sequence + ': no apostrophe inside the quoted expression');
    const host = fakeHost();
    host.store = name => (name === 'conversation:agent-1' ? JSON.stringify({ features: ['pm'], at: Date.now() }) : null);
    const sandbox = Object.assign({ project: new String('C8Oforms'), token: new String(''), conversationId: new String('agent-1') }, variables[sequence]);
    sandbox.include = file => {
      if (file === 'js/nocode_pm_tools.js') {
        vm.runInContext(read(file), sandbox, { filename: file });
        sandbox.C8O.nocodePmTools.javaHost = () => host;
      }
    };
    vm.createContext(sandbox);
    vm.runInContext('var C8O = { nocodeForms: { callerToken: function (o) { return o.token; } } };', sandbox);
    vm.runInContext(expression, sandbox);
    assert.equal(plain(sandbox.result).status, 'ok', sequence + ': ' + JSON.stringify(sandbox.result));
  }
});

// ---- registration ----------------------------------------------------------------------------------------------------

test('registered as reads of the No Code tools, listed to a Tigo conversation of a No Code token', () => {
  const project = read('c8oProject.yaml');
  for (const sequence of SEQUENCES) {
    assert.match(project, new RegExp(`↓${sequence} \\[sequences\\.GenericSequence\\]: 🗏 sequences/${sequence}\\.yaml`));
  }
  const list = read('_c8oProject/sequences/mcp_tools_list.yaml');
  assert.match(list, /include\("js\/nocode_pm_tools\.js"\);/);
  assert.match(list, /if \(C8O\.nocodePmTools\.TOOLS\[seqName\] && \(mcpAuthKind !== "nocode" \|\| !C8O\.nextSteps\.listed\(context\.httpServletRequest\)\)\) \{\n\s+continue;/);
  const policy = {};
  vm.runInNewContext(read('js/nocode_tool_policy.js'), policy);
  const confirm = read('js/studio_write_confirm.js');
  const router = read('js/mcp_endpoint_router.js');
  for (const sequence of SEQUENCES) {
    assert.equal(policy.C8O.nocodeToolPolicy.allows(sequence), true, sequence);
    assert.match(confirm, new RegExp(`${sequence}: true`));
    assert.ok(router.includes(`targetSequence === "${sequence}"`), sequence + ': the router sets its conversation');
  }
  assert.match(router, /tools_nocode_requests_update: \{ items: "requests"/);
  assert.match(router, /tools_nocode_decision_ask: \{ choices: "options"/);
  assert.match(router, /tools_nocode_publish_ask: \{ formId: "id"/);
  const tools = read('TOOLS.md');
  for (const name of ['nocode-requests-update', 'nocode-decision-ask', 'nocode-validation-ask', 'nocode-publish-ask']) {
    assert.match(tools, new RegExp('\\| `' + name + '` \\| `tools_' + name.replace(/-/g, '_') + '` \\|'));
  }
});

test('the input schemas are closed with the public names, the outputs open', () => {
  const sandbox = { C8O: {} };
  sandbox.include = file => vm.runInContext(read(file), sandbox, { filename: file });
  vm.createContext(sandbox);
  vm.runInContext(read('js/schema_overrides.js'), sandbox);
  const input = seq => plain(sandbox.C8O.schemaOverrides.applyInput(seq, {}, null));
  const requests = input('tools_nocode_requests_update');
  assert.deepEqual(Object.keys(requests.properties), ['requests', 'project', 'token']);
  assert.equal(requests.properties.requests.maxItems, api.MAX_REQUESTS);
  assert.deepEqual(requests.properties.requests.items.properties.status.enum, plain(api.STATUSES));
  const decision = input('tools_nocode_decision_ask');
  assert.deepEqual(decision.required, ['question', 'options']);
  assert.equal(decision.properties.options.minItems, 2);
  assert.equal(decision.properties.options.maxItems, 4);
  assert.deepEqual(input('tools_nocode_validation_ask').required, ['id', 'requestId', 'page']);
  assert.deepEqual(input('tools_nocode_publish_ask').required, ['id']);
  for (const seq of SEQUENCES) {
    assert.equal(input(seq).additionalProperties, false, seq);
    assert.equal(plain(sandbox.C8O.schemaOverrides.applyOutput(seq, {}, null)).additionalProperties, true, seq);
  }
  assert.ok(input('tools_nocode_form_publish').properties.accessKey, 'nocode-form-publish takes the accessKey of the go');
});

test('run dispatches each tool with the declaration read from the store of the server', () => {
  const host = fakeHost();
  host.user = () => 'ines';
  host.store = name => (name === 'user:ines' ? JSON.stringify({ features: ['pm'], at: Date.now() }) : null);
  assert.equal(api.run('tools_nocode_decision_ask', DECISION, { conversationId: 'agent-9', random: draws(0.5) }, host).status, 'ok');
  host.store = () => null;
  assert.equal(api.run('tools_nocode_decision_ask', DECISION, { conversationId: 'agent-9' }, host).error.code, 'panel_unsupported');
  assert.equal(api.run('tools_unknown', {}, {}, host).error.code, 'unknown_tool');
});

// ---- the No Code skill -----------------------------------------------------------------------------------------------

test('the No Code skill says when to use the cards, and what to do without them; its drawer the details', () => {
  const { skillText, readSkillFile } = require('../helpers/nocode_skill.cjs');
  const summary = readSkillFile('SKILL.md');
  assert.match(summary, /^- the project tools `nocode-requests-update`, `nocode-decision-ask`, `nocode-validation-ask`, `nocode-publish-ask`, when listed \(see Project mode\)$/m);
  assert.match(summary, /^## Project mode\n\nWhen the project tools are listed, you are the project manager of the open application/m);
  assert.match(summary, /ask a decision only when the answer changes what you build \(one at a time\)/);
  assert.match(summary, /publish only on the user's go\. A decision, a validation or a go ends your turn\./);
  assert.match(summary, /Not listed, or `panel_unsupported`: ask in your text, one question, no card\./);
  assert.match(summary, /^> Drawer `project-mode\.md` — Project mode: read it once when the project tools are listed or the turn context lists requests\.$/m);
  const drawer = readSkillFile('project-mode.md');
  for (const rule of [/never name a tool, a session, a brief or a contract to them/, /To decide and to validate are never set by you/,
    /One decision at a time, never two in a turn/, /Never add Other or Later: the panel adds them/, /A change nobody sees .* needs no validation/,
    /call `nocode-form-publish` with `id`, that `rev`, `confirm: true` and that `accessKey`/, /`access_moved`: who the publication reaches changed since the go/,
    /Never tell the user who gains or loses the access unless a card or a publication computed it/,
    /Never speak of a card or a button, never say you noted a request or a decision/, /Never tell one author what another asked/]) {
    assert.match(drawer, rule);
  }
  assert.match(skillText(), /In project mode you are the project manager of the open application/, 'the drawer is put back in place');
});
