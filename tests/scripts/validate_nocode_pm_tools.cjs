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

// ---- the lock of the go (contract 3.7) -------------------------------------------------------------------------------
// The user decided (11/12) that a publication waits for their click on the go card. lib_ConvertigoAssistant writes the
// pass at the click; nocode-form-publish only reads it and takes it off.

const NOW = 1797000000000;
const passOf = (extra = {}) => JSON.stringify(Object.assign({ user: 'ines', formId: 'f1', rev: '7-abc', goId: 'pab12c', at: NOW - 60000, accessKey: 'k1' }, extra));

// a store of passes that records every operation; any other method than get, remove and drop is a write and recorded
function passStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  const ops = [];
  const forbidden = [];
  const target = {
    map, ops, forbidden,
    get: key => { ops.push(['get', key]); return map.has(key) ? map.get(key) : null; },
    remove: (key, value) => { ops.push(['remove', key]); if (map.get(key) === value) { map.delete(key); return true; } return false; },
    drop: key => { ops.push(['drop', key]); map.delete(key); }
  };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj || typeof prop === 'symbol') return obj[prop];
      forbidden.push(String(prop));
      return () => { throw new Error('a write on the passes: ' + String(prop)); };
    }
  });
}

function gateHost({ passes = passStore(), declaredFor = ['user:ines', 'conversation:agent-1'], user = 'ines', rev = '7-abc' } = {}) {
  return Object.assign(fakeHost(), {
    user: () => user,
    store: name => (declaredFor.includes(name) ? JSON.stringify({ features: ['pm'], at: NOW }) : null),
    getForm: id => (id === 'f1' ? Object.assign({}, FORM, { _rev: rev }) : { status: 'unavailable', fetched: false }),
    passes
  });
}
const gate = (host, args = {}, options = {}) =>
  plain(api.publishGate(Object.assign({ id: 'f1', rev: '7-abc', confirm: 'true' }, args), Object.assign({ conversationId: 'agent-1', now: NOW }, options), host));

test('go lock: in the project mode, a publication without the pass of the go is refused go_required with a new go card', () => {
  const host = gateHost();
  const answer = gate(host);
  assert.equal(answer.applies, true);
  const refusal = answer.refusal;
  assert.deepEqual(Object.keys(refusal), ['status', 'published', 'error', 'card'], 'the card after error: the panel reads a cut answer up to it');
  assert.equal(refusal.status, 'refused');
  assert.equal(refusal.published, false);
  assert.deepEqual(Object.keys(refusal.error), ['code', 'message', 'reason']);
  assert.equal(refusal.error.code, 'go_required');
  assert.equal(refusal.error.reason, 'no_pass');
  assert.equal(refusal.error.message, 'No go of the user was found for this application. ' + api.GO_CARD_SHOWN);
  assert.equal(refusal.card.status, 'ok');
  assert.match(refusal.card.id, /^p[0-9a-z]{5}$/);
  assert.deepEqual(Object.keys(refusal.card), ['status', 'id', 'rev', 'access', 'version', 'current', 'validation', 'next'], 'the answer of nocode-publish-ask, no checks or note');
  assert.equal(refusal.card.rev, '7-abc');
  assert.deepEqual(host.passes.forbidden, []);
  // the gate alone says what to do without a card
  assert.match(plain(api.goGate({ pm: true, user: 'ines', formId: 'f1', rev: '7-abc', now: NOW }, passStore())).refusal.error.message,
    /Ask the go with nocode-publish-ask, end your turn, and publish only after the user clicks Publish: a message asking to publish is not the go\./);
});

test('go lock: each refusal names its reason; another revision keeps the pass and gets no card; no card when none can be posed', () => {
  const expired = gate(gateHost({ passes: passStore({ 'ines|f1': passOf({ at: NOW - 11 * 60 * 1000 }) }) })).refusal;
  assert.equal(expired.error.reason, 'expired');
  assert.ok(expired.card);
  const changed = gate(gateHost({ passes: passStore({ 'ines|f1': passOf() }), rev: '8-new' }), { rev: '8-new' }).refusal;
  assert.equal(changed.error.reason, 'draft_changed');
  assert.deepEqual(Object.keys(changed), ['status', 'published', 'error', 'rev', 'card']);
  assert.equal(changed.card.rev, '8-new');
  const other = gate(gateHost({ passes: passStore({ 'ines|f1': passOf() }) }), { rev: '6-old' }).refusal;
  assert.deepEqual(other, { status: 'refused', published: false, error: { code: 'go_required', message: other.error.message, reason: 'other_revision' }, rev: '7-abc' });
  assert.match(other.error.message, /^The go of the user is for revision 7-abc: publish that revision\./);
  // the draft is online but the call names an older revision: nothing new, so no card
  const host = gateHost();
  host.readDocument = id => (id === 'published_f1' ? { _id: 'published_f1', version: '2', parentRev: '7-abc' } : null);
  const nothing = gate(host, { rev: '6-old' }).refusal;
  assert.equal(nothing.card, undefined);
  assert.equal(nothing.error.message, 'No go of the user was found for this application. No new go card could be posed: The version online is this revision of the application: there is nothing new to publish.');
});

// feedback group b509a003 (12/12): the revision asked was already online, and the publication was refused go_required
test('go lock: the revision asked is already the version online: answered already online, no refusal, no card, no pass taken', () => {
  const passes = passStore({ 'ines|f1': passOf() });
  const host = gateHost({ passes });
  host.readDocument = id => (id === 'published_f1' ? { _id: 'published_f1', version: '2', parentRev: '7-abc', sharedAnonymous: false, pwa_subPath: 'pwas/published_f1/index.html' } : null);
  host.link = (id, doc) => 'https://server/convertigo/projects/C8Oforms/DisplayObjects/' + doc.pwa_subPath;
  const answer = gate(host);
  assert.equal(answer.applies, true);
  assert.equal(answer.refusal, undefined);
  assert.deepEqual(answer.answer, {
    status: 'ok', published: false, alreadyOnline: true, id: 'f1', rev: '7-abc', publishedId: 'published_f1', version: '2',
    access: 'authenticated', link: 'https://server/convertigo/projects/C8Oforms/DisplayObjects/pwas/published_f1/index.html', next: api.ALREADY_ONLINE_NEXT
  });
  assert.match(answer.answer.next, /^Nothing was published: this revision is already the version online\. Tell the user it is already online/);
  assert.equal(passes.map.size, 1, 'the pass is neither taken nor dropped');
  assert.deepEqual(passes.ops, [], 'the passes are not even read');
  // no link known: the answer stands without it; a draft saved since is no longer online
  const bare = gateHost();
  bare.readDocument = host.readDocument;
  assert.equal(gate(bare).answer.link, undefined);
  const newer = gateHost({ rev: '8-new' });
  newer.readDocument = host.readDocument;
  assert.equal(gate(newer, { rev: '8-new' }).answer, undefined);
  assert.equal(gate(newer, { rev: '8-new' }).refusal.error.code, 'go_required');
  // outside the project mode the gate does not apply: nocode-publish answers as before
  assert.deepEqual(gate(host, {}, { conversationId: '' }), { applies: false });
});

test('go lock: access_moved in the project mode carries the new go card instead of its own access', () => {
  const moved = { status: 'refused', published: false, error: { code: 'access_moved', message: 'Who this publication reaches changed since the user\'s go: nothing was published. Ask the go again (nocode-publish-ask) with the new access.' }, id: 'f1', rev: '7-abc', access: { status: 'computed', key: 'k2' } };
  const host = gateHost();
  const options = { conversationId: 'agent-1', now: NOW };
  const withCard = plain(api.publishRefusalCard(JSON.parse(JSON.stringify(moved)), { id: 'f1' }, options, host));
  assert.deepEqual(Object.keys(withCard), ['status', 'published', 'error', 'id', 'rev', 'card']);
  assert.deepEqual(Object.keys(withCard.error), ['code', 'message']);
  assert.match(withCard.error.message, /nothing was published\. .* The new go card is shown: say it waits for the user's click/);
  assert.equal(withCard.card.status, 'ok');
  assert.deepEqual(plain(api.publishRefusalCard(JSON.parse(JSON.stringify(moved)), { id: 'f1' }, { conversationId: '', now: NOW }, host)), moved, 'outside the project mode: as before');
  assert.deepEqual(plain(api.publishRefusalCard(JSON.parse(JSON.stringify(moved)), { id: 'f1' }, options, gateHost({ declaredFor: [] }))), moved, 'an older panel: as before');
  const ok = { status: 'ok', published: true };
  assert.deepEqual(plain(api.publishRefusalCard(ok, { id: 'f1' }, options, host)), ok);
});

test('go lock: a refusal with its card stays under 1,800 characters, the access lists at their bounds', () => {
  const account = (who, roles) => ({ who, kind: 'user', roles });
  const many = n => Array.from({ length: 9 }, (_, i) => account('C8Oreserved_' + 'x'.repeat(70) + n + i + '@example.org', ['edit', 'responses', 'shared']));
  const host = gateHost({ passes: passStore({ 'ines|f1': passOf() }), rev: '8-' + 'f'.repeat(32) });
  host.accessPreview = () => ({ ok: true, sharing: { accounts: many('a'), gaining: many('g'), losing: many('l'), changed: [], firstPublication: false } });
  const refusal = gate(host, { rev: '8-' + 'f'.repeat(32) }).refusal;
  assert.equal(refusal.error.reason, 'draft_changed');
  assert.equal(refusal.card.access.losing.length, 5);
  assert.ok(JSON.stringify(refusal).length < 1800, String(JSON.stringify(refusal).length));
  const moved = plain(api.publishRefusalCard({ status: 'refused', published: false, error: { code: 'access_moved', message: 'Who this publication reaches changed since the user\'s go: nothing was published. Ask the go again (nocode-publish-ask) with the new access.' }, id: 'f1', rev: '7-abc', access: { status: 'computed', losing: many('l') } }, { id: 'f1' }, { conversationId: 'agent-1', now: NOW }, host));
  assert.ok(JSON.stringify(moved).length < 1800, String(JSON.stringify(moved).length));
});

test('go lock: the pass of the click publishes once, with the access key the card showed', () => {
  const passes = passStore({ 'ines|f1': passOf() });
  const host = gateHost({ passes });
  const taken = gate(host, { accessKey: 'other' });
  assert.deepEqual(taken, { applies: true, accessKey: 'k1', goId: 'pab12c' });
  assert.equal(passes.map.size, 0, 'taken off: used once');
  const again = gate(host);
  assert.equal(again.refusal.error.code, 'go_required', 'a second call is refused');
  // a pass written while the card showed no computed access carries no key: the publication checks none
  const noKey = passStore({ 'ines|f1': passOf({ accessKey: undefined }) });
  assert.deepEqual(gate(gateHost({ passes: noKey })), { applies: true, accessKey: '', goId: 'pab12c' });
  // two calls at once: only the one that removes that very text gets it
  const race = passStore({ 'ines|f1': passOf() });
  const raceHost = gateHost({ passes: race });
  const originalRemove = race.remove;
  let first = true;
  raceHost.passes = new Proxy(race, { get(obj, prop) { if (prop === 'remove') return (key, value) => { if (first) { first = false; race.map.set(key, passOf({ at: NOW - 1000 })); } return originalRemove(key, value); }; return obj[prop]; } });
  assert.equal(gate(raceHost).refusal.error.code, 'go_required', 'the text changed under it: not taken');
});

test('go lock: a draft changed since the go loses the pass; the agent publishing another revision keeps it', () => {
  const passes = passStore({ 'ines|f1': passOf() });
  const changed = gate(gateHost({ passes, rev: '8-new' }), { rev: '8-new' });
  assert.equal(changed.refusal.error.code, 'go_required');
  assert.match(changed.refusal.error.message, /The application changed since the go of the user: that go is lost\./);
  assert.equal(changed.refusal.rev, '8-new');
  assert.equal(passes.map.size, 0, 'lost');
  const kept = passStore({ 'ines|f1': passOf() });
  const other = gate(gateHost({ passes: kept }), { rev: '6-old' });
  assert.match(other.refusal.error.message, /The go of the user is for revision 7-abc: publish that revision\./);
  assert.equal(kept.map.size, 1, 'the pass stays for the revision the user saw');
  assert.equal(gate(gateHost({ passes: kept })).accessKey, 'k1');
});

test('go lock: a pass older than 10 minutes, or dated ahead, is lost', () => {
  for (const at of [NOW - 10 * 60 * 1000 - 1, NOW + 5 * 60 * 1000, 0]) {
    const passes = passStore({ 'ines|f1': passOf({ at }) });
    const answer = gate(gateHost({ passes }));
    assert.equal(answer.refusal.error.code, 'go_required', String(at));
    assert.equal(passes.map.size, 0, 'dropped: ' + at);
  }
  assert.equal(gate(gateHost({ passes: passStore({ 'ines|f1': passOf({ at: NOW - 10 * 60 * 1000 }) }) })).accessKey, 'k1', 'exactly 10 minutes still counts');
});

test('go lock: a new go card for the application drops the pass of an earlier click', () => {
  const passes = passStore({ 'ines|f1': passOf(), 'ines|f2': passOf({ formId: 'f2' }) });
  const host = gateHost({ passes });
  const asked = api.publishAsk({ id: 'f1' }, Object.assign(fresh(), { pm: true, user: 'ines' }), host);
  assert.equal(asked.status, 'ok');
  assert.equal(passes.map.has('ines|f1'), false);
  assert.equal(passes.map.has('ines|f2'), true, 'another application keeps its pass');
  assert.equal(gate(host).refusal.error.code, 'go_required');
  // outside the project mode a go card drops nothing
  const kept = passStore({ 'ines|f1': passOf() });
  api.publishAsk({ id: 'f1' }, Object.assign(fresh(), { pm: false, user: 'ines' }), gateHost({ passes: kept }));
  assert.equal(kept.map.size, 1);
  // run sets the project mode from a conversation whose panel declared it; run reads the clock, so the declaration is
  // a fresh one (a fixed NOW made this test fail from a day after NOW on)
  const viaRun = passStore({ 'ines|f1': passOf() });
  const runHost = Object.assign(gateHost({ passes: viaRun }), {
    store: name => (name === 'conversation:agent-1' ? JSON.stringify({ features: ['pm'], at: Date.now() }) : null)
  });
  assert.equal(api.run('tools_nocode_publish_ask', { id: 'f1' }, { conversationId: 'agent-1', random: draws(0.5) }, runHost).status, 'ok');
  assert.equal(viaRun.map.size, 0);
});

test('go lock: the pass of another user, or a pass that names someone else, publishes nothing', () => {
  const passes = passStore({ 'ines|f1': passOf() });
  const bob = gateHost({ passes, user: 'bob', declaredFor: ['user:bob', 'conversation:agent-1'] });
  assert.equal(gate(bob).refusal.error.code, 'go_required');
  assert.equal(passes.map.size, 1, 'the pass of ines stays hers');
  const forged = passStore({ 'bob|f1': passOf() });
  assert.equal(gate(gateHost({ passes: forged, user: 'bob', declaredFor: ['user:bob'] })).refusal.error.code, 'go_required');
  assert.equal(forged.map.size, 0, 'a pass under the key of bob that names ines is dropped');
  for (const bad of ['{not json', JSON.stringify({ user: 'ines', formId: 'f9', rev: '7-abc', at: NOW })]) {
    const store = passStore({ 'ines|f1': bad });
    assert.equal(gate(gateHost({ passes: store })).refusal.error.code, 'go_required', bad);
  }
});

test('go lock: outside the project mode nothing changes', () => {
  const passes = passStore({ 'ines|f1': passOf() });
  const cases = [
    [gateHost({ passes }), {}, { conversationId: '' }, 'no conversation: No Code Studio, a client of its own'],
    [gateHost({ passes, declaredFor: [] }), {}, {}, 'an older panel that never declared the mode'],
    [gateHost({ passes }), { confirm: 'false' }, {}, 'no confirm: the publication refuses by itself'],
    [gateHost({ passes }), { publishId: 'job1' }, {}, 'waiting for a running publication'],
    [gateHost({ passes }), { rev: '' }, {}, 'no revision: the publication refuses by itself'],
    [gateHost({ passes }), { id: 'published_f1' }, {}, 'a published id: the publication refuses by itself']
  ];
  for (const [host, args, options, why] of cases) {
    assert.deepEqual(gate(host, args, options), { applies: false }, why);
  }
  assert.equal(passes.map.size, 1, 'no pass used');
  assert.deepEqual(plain(api.goGate({ pm: false }, passes)), { applies: false });
});

test('go lock: no tool call can create or extend a pass', () => {
  const before = passOf({ at: NOW - 5 * 60 * 1000 });
  const passes = passStore({ 'ines|f1': before });
  const host = gateHost({ passes });
  const declared = { conversationId: 'agent-1', random: draws(0.1, 0.2, 0.3) };
  const smuggled = { pass: passOf({ at: NOW }), at: NOW, user: 'ines', goId: 'pzzzzz', accessKey: 'k1' };
  api.run('tools_nocode_requests_update', Object.assign({ requests: [{ title: 'Publier' }] }, smuggled), declared, host);
  api.run('tools_nocode_decision_ask', Object.assign({}, DECISION, smuggled), declared, host);
  api.run('tools_nocode_validation_ask', Object.assign({ id: 'f1', requestId: 'r2b8c0', page: 'Demande' }, smuggled), declared, host);
  // the gate with calls that publish nothing, or another revision: the pass stays as it was written, never dated again
  for (const args of [Object.assign({ confirm: 'false' }, smuggled), Object.assign({ rev: '6-old' }, smuggled), { publishId: 'job1' }]) {
    gate(host, args);
  }
  assert.equal(passes.map.get('ines|f1'), before, 'not extended');
  assert.deepEqual(passes.forbidden, [], 'no write method was ever called');
  // with no pass, nothing makes one
  const empty = passStore();
  const emptyHost = gateHost({ passes: empty });
  api.run('tools_nocode_publish_ask', Object.assign({ id: 'f1' }, smuggled), declared, emptyHost);
  gate(emptyHost, smuggled);
  assert.equal(empty.map.size, 0);
  assert.deepEqual(empty.forbidden, []);
  assert.ok(empty.ops.every(([op]) => ['get', 'remove', 'drop'].includes(op)));
  // the engine host and the code: the store is only read and taken off, and only this module names it
  const source = read('js/nocode_pm_tools.js');
  const block = /\/\/ the passes of the go: read and taken off, never written[\s\S]*?\n {6}\}\n {4}\};/.exec(source)[0];
  assert.doesNotMatch(block, /\.put|putIfAbsent|\.replace\(|\.compute|\.merge\(/);
  for (const file of fs.readdirSync(path.join(root, 'js')).filter(f => f.endsWith('.js') && f !== 'nocode_pm_tools.js')) {
    assert.doesNotMatch(read('js/' + file), /publishPasses|PUBLISH_PASSES_KEY/, file);
  }
});

test('go lock: nocode-form-publish runs the gate before any publication, in the conversation the router sets', () => {
  const yaml = read('_c8oProject/sequences/tools_nocode_form_publish.yaml');
  assert.match(yaml, /↓conversationId \[variables\.RequestableVariable-\d+\]: \n/);
  assert.ok(read('js/mcp_endpoint_router.js').includes('targetSequence === "tools_nocode_form_publish") {\n        callVariables.conversationId = managedConversationId;'));
  const expression = runExpression(yaml);
  assert.equal(expression.includes("'"), false, 'no apostrophe inside the quoted expression');
  const runWith = (host, variables) => {
    const jobs = [];
    const direct = [];
    const sandbox = Object.assign({ project: new String('C8Oforms'), id: new String('f1'), rev: new String('7-abc'), confirm: new String('true'), access: null, token: new String('t'), publishId: null, accessKey: new String('agent-key'), conversationId: new String('agent-1') }, variables);
    sandbox.include = file => {
      if (file === 'js/nocode_pm_tools.js') {
        vm.runInContext(read(file), sandbox, { filename: file });
        sandbox.C8O.nocodePmTools.javaHost = () => host;
        const gateOf = sandbox.C8O.nocodePmTools.publishGate;
        sandbox.C8O.nocodePmTools.publishGate = (args, options, h) => gateOf(args, Object.assign({ now: NOW }, options), h);
      }
    };
    sandbox.context = {};
    vm.createContext(sandbox);
    vm.runInContext('var C8O = { nocodeForms: { callerToken: function (o) { return String(o.token); } }, nocodePublish: { linkRoot: function () { return ""; }, publish: function (id, o) { direct.push(o); return { status: "ok", published: true }; } }, nocodeFormWriteJob: { jobIdOf: function (v) { return v == null ? "" : String(v); }, owner: function (t) { return t ? "owner" : ""; }, javaHost: function () { return {}; }, run: function (job) { jobs.push(job); return { status: "ok", published: true }; } } };', sandbox);
    sandbox.direct = direct;
    sandbox.jobs = jobs;
    vm.runInContext(expression, sandbox);
    return { result: plain(sandbox.result), jobs: plain(jobs) };
  };
  const refused = runWith(gateHost());
  assert.equal(refused.result.error.code, 'go_required');
  assert.equal(refused.result.card.status, 'ok', 'with its new go card');
  assert.equal(refused.jobs.length, 0, 'nothing started');
  const passes = passStore({ 'ines|f1': passOf() });
  const published = runWith(gateHost({ passes }));
  assert.equal(published.result.status, 'ok');
  assert.equal(published.jobs[0].input.accessKey, 'k1', 'the key of the pass, not the one of the agent');
  assert.equal(passes.map.size, 0);
  assert.match(yaml, /if \(result && result\.status === "refused"\) \{\n\s+result = C8O\.nocodePmTools\.publishRefusalCard\(result, /, 'a refusal of the publication gets its card');
  const onlineHost = gateHost();
  onlineHost.readDocument = id => (id === 'published_f1' ? { _id: 'published_f1', version: '2', parentRev: '7-abc' } : null);
  const already = runWith(onlineHost);
  assert.deepEqual([already.result.status, already.result.published, already.result.alreadyOnline, already.result.version], ['ok', false, true, '2']);
  assert.equal(already.result.error, undefined, 'no refusal');
  assert.equal(already.jobs.length, 0, 'nothing published');
  const elsewhere = runWith(gateHost(), { conversationId: new String('') });
  assert.equal(elsewhere.jobs[0].input.accessKey, 'agent-key', 'outside the project mode the call is as before');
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

// Second real trial (11/12): the models wrote card texts over their bounds four times (summary, checks, detail), refused by
// the schema though no description said the bound. The schema takes each bound and count from js/nocode_pm_tools.js, which
// cuts to the same bounds at run time, and each bounded text says its bound in its description.
test('card inputs: every bound comes from the module and is written in its description', () => {
  const sandbox = { C8O: {} };
  sandbox.include = file => vm.runInContext(read(file), sandbox, { filename: file });
  vm.createContext(sandbox);
  vm.runInContext(read('js/schema_overrides.js'), sandbox);
  const input = seq => plain(sandbox.C8O.schemaOverrides.applyInput(seq, {}, null));
  const bounds = plain(api.BOUNDS);
  const expected = {
    tools_nocode_requests_update: { 'requests[].title': 'title', 'requests[].page': 'page', 'requests[].note': 'note', 'requests[].attachment': 'attachment' },
    tools_nocode_decision_ask: { question: 'question', why: 'why', topic: 'topic', 'options[].label': 'label', 'options[].detail': 'detail', 'options[].short': 'short' },
    tools_nocode_validation_ask: { page: 'pageRef', title: 'title', summary: 'summary' },
    tools_nocode_publish_ask: { 'checks[]': 'check', note: 'publishNote' }
  };
  for (const [seq, fields] of Object.entries(expected)) {
    const found = {};
    const walk = (schema, path) => {
      if (schema.type === 'string' && schema.maxLength !== undefined) found[path] = schema;
      for (const [name, child] of Object.entries(schema.properties || {})) walk(child, path ? path + '.' + name : name);
      if (schema.items) walk(schema.items, path + '[]');
    };
    walk(input(seq), '');
    assert.deepEqual(Object.keys(found).sort(), Object.keys(fields).sort(), seq + ': every bounded text is checked');
    for (const [path, key] of Object.entries(fields)) {
      assert.equal(found[path].maxLength, bounds[key], seq + ' ' + path);
      const said = path === 'checks[]' ? input(seq).properties.checks.description : found[path].description;
      assert.match(said, new RegExp(bounds[key] + ' characters at most'), seq + ' ' + path + ': the bound is said');
      if (path !== 'checks[]') assert.match(said, new RegExp(bounds[key] + ' characters at most, about ' + Math.floor(bounds[key] / 7) + ' words\\.$'), seq + ' ' + path + ': and in words');
    }
  }
  const requests = input('tools_nocode_requests_update').properties.requests;
  assert.equal(requests.maxItems, api.MAX_REQUESTS);
  assert.match(requests.description, new RegExp('^1 to ' + api.MAX_REQUESTS + ' requests'));
  const options = input('tools_nocode_decision_ask').properties.options;
  assert.deepEqual([options.minItems, options.maxItems], [api.MIN_OPTIONS, api.MAX_OPTIONS]);
  assert.match(options.description, new RegExp('^' + api.MIN_OPTIONS + ' to ' + api.MAX_OPTIONS + ' choices'));
  const checks = input('tools_nocode_publish_ask').properties.checks;
  assert.equal(checks.maxItems, api.MAX_CHECKS);
  assert.match(checks.description, new RegExp('up to ' + api.MAX_CHECKS + ' lines'));
});

// Third real trial (11/12): a request in French got its request, its decision card and its answer in English, the turn
// context naming the language of the interface. Every text the user reads on the panel says the user's language.
test('card inputs: every text the user reads is asked in the user\'s language', () => {
  const sandbox = { C8O: {} };
  sandbox.include = file => vm.runInContext(read(file), sandbox, { filename: file });
  vm.createContext(sandbox);
  vm.runInContext(read('js/schema_overrides.js'), sandbox);
  const input = seq => plain(sandbox.C8O.schemaOverrides.applyInput(seq, {}, null));
  const requests = input('tools_nocode_requests_update').properties.requests.items.properties;
  for (const text of [requests.title, requests.note]) assert.match(text.description, /in (the user's|their) language/);
  const decision = input('tools_nocode_decision_ask').properties;
  for (const text of [decision.question, decision.why, decision.options]) assert.match(text.description, /in the user's language/);
  const validation = input('tools_nocode_validation_ask').properties;
  for (const text of [validation.title, validation.summary]) assert.match(text.description, /in the user's language/);
});

// The user's decision of 11/12: the publication waits for the click. In the second real trial both models took a typed
// "publie" for the go while the go card was open. The drawer and both texts of the refusal say a message is not the go.
test('go lock: a message asking to publish is not the go, in the drawer and in both texts of the refusal', () => {
  assert.match(api.GO_REQUIRED, /a message asking to publish is not the go/i);
  assert.match(api.GO_CARD_SHOWN, /A message asking to publish is not the go\./);
  assert.match(api.GO_CARD_SHOWN, /say it waits for the user's click and end your turn/);
  const { readSkillFile } = require('../helpers/nocode_skill.cjs');
  assert.match(readSkillFile('project-mode.md'), /A message asking to publish while the go card is open is not the go: never call `nocode-form-publish` then; say in one line that the card waits for their click\./);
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
  assert.match(summary, /^- `nocode-requests-update`, `nocode-\*-ask`, when listed \(see Project mode\)$/m);
  assert.match(summary, /^## Project mode\n\nA decision, validation or go card ends your turn; without cards, or on `panel_unsupported`, ask in your text: one question, no card\. Publish only after the user clicks the go; without it you get `go_required`\.$/m);
  // Real-model trial 11/12: tools always listed told nothing, and no model read the drawer. The panel writes the line
  // `Project mode: on` at each turn of the mode; the drawer is read on it, before the first tool call.
  assert.match(summary, /^> Drawer `project-mode\.md` — Project mode: read it before your first tool call when the turn context has the line `Project mode: on`, to note the requests before you build\.$/m);
  const drawer = readSkillFile('project-mode.md');
  for (const rule of [/note each thing they ask as a request, ask a decision only when the answer changes what you build, one at a time, have each visible change validated, and publish only on their go/,
    /never name a tool, a session, a brief or a contract to them/, /To decide and to validate are never set by you/,
    /One decision at a time, never two in a turn/, /Never add Other or Later: the panel adds them/, /A change nobody sees .* needs no validation/,
    /call `nocode-form-publish` with `id`, that `rev`, `confirm: true` and that `accessKey`/, /`access_moved`: who the publication reaches changed since the go/,
    /`go_required`: the user has not clicked the go for this revision, or that go was used, is older than 10 minutes or came before a newer card\. Nothing was published\./,
    /an answer with `card` means the panel already shows that new go: write one sentence and end your turn\. Without `card`, ask the go with a new card\. Never call `nocode-form-publish` again before the click; with reason `other_revision`, publish the `rev` it gives\./,
    /Never tell the user who gains or loses the access unless a card or a publication computed it/,
    /Never speak of a card or a button, never say you noted a request or a decision/, /Never tell one author what another asked/,
    /Each turn of the mode opens with the line `Project mode: on`, even when no request is listed yet: note the user's requests first, then build\./,
    /A question to the user is always this card, never a question tool of your harness\./]) {
    assert.match(drawer, rule);
  }
  assert.match(skillText(), /In project mode you are the project manager of the open application/, 'the drawer is put back in place');
});
