// Run: node --test tests/scripts/validate_nocode_form_revision.cjs
// 2026-12-10 B1: nocode-form-get ignored its rev: an older revision, whole (45-3fc5…) or by its number (46), answered the
// latest (47) without a word. C8Oforms APIV2_getDocument reads the revision asked now, with the rights of the user on the
// form now and at that revision, and says which one it read (its answer revision). The tool answers that revision with
// revision {asked, read, latest, current, note}, refuses one C8Oforms did not read (revision_unavailable,
// revision_not_allowed, with the revisions still kept), and never takes the latest for an older one, even on a C8Oforms that
// does not read revisions (revision_not_supported). revisions true lists the revisions kept. An edit or an update given a rev
// the form is no longer at is refused before anything is saved (revision_changed).
// Every case is built here, on forms of its own; no real form or token is involved.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'js/nocode_forms.js'), 'utf8');
const clone = x => JSON.parse(JSON.stringify(x));

// js/nocode_forms.js in a sandbox, its C8Oforms calls answered by transport(sequence, params)
function api(transport) {
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  class HashMap { constructor() { this.values = {}; } put(key, value) { this.values[key] = value; } }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() { const response = transport(this.params.__sequence, this.params); return { getDocumentElement: () => response }; }
    getContext() { return {}; }
  }
  const project = { getDirFile: () => root, getSequenceByName(name) { throw new Error('no sequence ' + name); } };
  const engine = { theApp: { databaseObjectsManager: { getOriginalProjectByName: () => project }, contextManager: { remove() {} } } };
  const packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { io: { File: empty }, util: { HashMap, Base64: empty } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: { Engine: engine, requesters: { InternalRequester, InternalHttpServletRequest: class {} }, util: { XMLUtils: { XmlToJson: response => JSON.stringify(response) } }, enums: empty } } } };
    if (key === 'org') return { apache: { commons: { io: { FileUtils: empty } } } };
    return empty;
  } });
  const sandbox = { Packages: packages, java: { util: { UUID: { randomUUID: () => require('node:crypto').randomUUID() } }, lang: { System: { currentTimeMillis: () => 1800000000000 }, String, reflect: { Array: { newInstance: () => [] } } } } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'nocode_forms.js' });
  return sandbox.C8O.nocodeForms;
}

const form = (rev, label) => ({ _id: 'app', _rev: rev, name: 'Requests', creator: 'creator@example.invalid', '~c8oAcl': 'creator@example.invalid',
  c8oGrp: label === 'v46' ? { team: true, outsiders: true } : { team: true }, config: {}, pages: [{ name: 'Home', pageTechName: 'Page_1' }], formulaire: [], flows: [], marker: label });
const REVISIONS = [form('45-3fc5a1', 'v45'), form('46-9b21c4', 'v46'), form('47-77aa0e', 'v47')];

// A C8Oforms answering APIV2_getDocument as 2026-12-10 B1 makes it (reads: true), or as before (reads: false: rev lost,
// no revision in the answer). kept: the revisions CouchDB still keeps; refused: those the user may not read.
function harness({ reads = true, kept = ['45-3fc5a1', '46-9b21c4', '47-77aa0e'], refused = [] } = {}) {
  const calls = [];
  const latest = REVISIONS[REVISIONS.length - 1];
  const available = kept.slice().reverse();
  const client = api((sequence, params) => {
    calls.push({ sequence, rev: params.rev == null ? null : String(params.rev), revisions: params.revisions == null ? null : String(params.revisions) });
    if (sequence === 'nocode_validate_token') return { document: { result: { authenticated: true, user: 'creator@example.invalid' } } };
    if (sequence === 'APIV2_getDocument') {
      const asked = String(params.rev || '');
      if (!reads) return { document: { res: clone(latest) } };
      const listed = String(params.revisions) === 'true';
      if (!asked && !listed) return { document: { res: clone(latest) } };
      const revision = { latest: latest._rev };
      let res = latest;
      if (asked) {
        revision.asked = asked;
        const whole = /^[0-9]+$/.test(asked) ? (available.find(r => r.indexOf(asked + '-') === 0) || null) : asked;
        if (whole === latest._rev) { revision.read = whole; }
        else if (!whole || !kept.includes(whole)) { res = null; revision.error = 'revision_unavailable'; }
        else if (refused.includes(whole)) { res = null; revision.error = 'revision_not_allowed'; }
        else { res = REVISIONS.find(r => r._rev === whole); revision.read = whole; }
        revision.current = revision.read === latest._rev;
        if (revision.error) revision.available = available;
      }
      if (listed) revision.available = available;
      return { document: { res: res == null ? null : clone(res), revision } };
    }
    if (sequence === 'APIV2_updateFormulaireDocument') throw new Error('nothing is saved in these cases');
    return { document: { res: { json: JSON.stringify({ error: { code: 'unknown_operation', message: 'not in this test' } }) } } };
  });
  return { client, calls, auth: { token: 'unit-test-token-not-a-credential' } };
}

test('nocode-form-get reads the revision asked, whole or by its number, and says it is not the latest', () => {
  const { client, calls, auth } = harness();
  for (const [rev, marker, read] of [['45-3fc5a1', 'v45', '45-3fc5a1'], ['46', 'v46', '46-9b21c4']]) {
    const answer = clone(client.read('app', { outline: true }, { ...auth, rev: new String(rev) }));
    assert.equal(answer.status, 'ok', JSON.stringify(answer));
    assert.equal(answer.rev, read);
    assert.equal(answer.revision.read, read);
    assert.equal(answer.revision.asked, rev);
    assert.equal(answer.revision.latest, '47-77aa0e');
    assert.equal(answer.revision.current, false);
    assert.match(answer.revision.note, /not the latest \(47-77aa0e\).*read only.*revision_changed/);
    // the whole form, the revision asked
    const whole = clone(client.read('app', {}, { ...auth, rev }));
    assert.equal(whole.form.marker, marker);
    assert.equal(whole.form.__c8oRevision, undefined, 'the revision is said beside the form, never in it');
    assert.equal(whole.revision.read, read);
  }
  assert.ok(calls.filter(c => c.sequence === 'APIV2_getDocument').every(c => c.rev === '45-3fc5a1' || c.rev === '46'), 'the rev reaches C8Oforms as a string');
  // the latest asked: current, no note; nothing asked: no revision in the answer
  const latest = clone(client.read('app', { outline: true }, { ...auth, rev: '47' }));
  assert.deepEqual(latest.revision, { latest: '47-77aa0e', asked: '47', read: '47-77aa0e', current: true });
  assert.equal(clone(client.read('app', { outline: true }, auth)).revision, undefined);
});

test('a revision C8Oforms does not read is refused, never answered by another one, with the revisions still kept', () => {
  const { client, auth } = harness({ kept: ['46-9b21c4', '47-77aa0e'], refused: ['46-9b21c4'] });
  const gone = clone(client.read('app', {}, { ...auth, rev: '45' }));
  assert.equal(gone.status, 'unavailable');
  assert.equal(gone.fetched, false);
  assert.equal(gone.form, undefined);
  assert.equal(gone.error.code, 'revision_unavailable');
  assert.match(gone.error.message, /Revision 45 of this form is no longer kept.*no other revision is answered instead.*47-77aa0e, 46-9b21c4.*The latest is 47-77aa0e/);
  assert.deepEqual(gone.revision, { asked: '45', latest: '47-77aa0e', available: ['47-77aa0e', '46-9b21c4'] });
  const notShared = clone(client.read('app', { find: 'Home' }, { ...auth, rev: '46-9b21c4' }));
  assert.equal(notShared.error.code, 'revision_not_allowed');
  assert.match(notShared.error.message, /was not shared with the authenticated No Code user/);
});

test('a C8Oforms that does not read revisions: an older one asked is refused, never answered by the latest', () => {
  const { client, auth } = harness({ reads: false });
  const older = clone(client.read('app', {}, { ...auth, rev: '45-3fc5a1' }));
  assert.equal(older.status, 'unavailable');
  assert.equal(older.error.code, 'revision_not_supported');
  assert.match(older.error.message, /reads the latest revision of a form only \(47-77aa0e\): revision 45-3fc5a1 was not read/);
  // the latest asked, whole or by its number, is the one answered
  for (const rev of ['47-77aa0e', '47']) {
    const answer = clone(client.read('app', { outline: true }, { ...auth, rev }));
    assert.equal(answer.status, 'ok', rev);
    assert.equal(answer.revision.current, true, rev);
  }
});

test('revisions true lists the revisions kept, newest first', () => {
  const { client, calls, auth } = harness({ kept: ['46-9b21c4', '47-77aa0e'] });
  const answer = clone(client.read('app', { outline: true }, { ...auth, revisions: new String('true') }));
  assert.equal(answer.status, 'ok');
  assert.deepEqual(answer.revision, { latest: '47-77aa0e', available: ['47-77aa0e', '46-9b21c4'] });
  assert.equal(calls.filter(c => c.sequence === 'APIV2_getDocument').pop().revisions, 'true');
});

test('an edit or an update given a rev the form is no longer at is refused before anything is saved', () => {
  const { client, calls, auth } = harness();
  for (const [name, run] of [['edit', rev => client.edit('app', [{ action: 'update_field', fieldName: 'x', patch: { label: 'X' } }], { ...auth, rev })],
    ['update', rev => client.update('app', { name: 'Renamed' }, { ...auth, rev })]]) {
    for (const rev of ['45-3fc5a1', '46']) {
      const answer = clone(run(rev));
      assert.equal(answer.status, 'conflict', name + ' ' + rev);
      assert.equal(answer.saved, false);
      assert.equal(answer.error.code, 'revision_changed');
      assert.equal(answer.rev, '47-77aa0e');
      assert.match(answer.error.message, new RegExp('Nothing was saved: the form is at revision 47-77aa0e now, not ' + rev));
      // the answer says how to go on: read again, apply the change to what is read, call the same tool with the new rev
      assert.match(answer.next, new RegExp('^Read the form again with nocode-form-get \\{id: "app"\\} \\(no rev\\), apply your change to what it answers.*then call nocode-form-' + name + ' again with rev "47-77aa0e"\\. Do not stop on this conflict'));
    }
    // the latest given, whole or by its number: no revision_changed, the write goes on (to the contract of C8Oforms, which
    // this test does not carry)
    for (const rev of ['47-77aa0e', '47', '']) {
      let answer;
      try { answer = clone(run(rev)); } catch (wentOn) { answer = { wentOn: wentOn.code || String(wentOn.message) }; }
      assert.notEqual(answer.error && answer.error.code, 'revision_changed', name + ' ' + rev);
    }
  }
  // a write reads the form as it is now: no rev sent to C8Oforms
  const reads = calls.filter(c => c.sequence === 'APIV2_getDocument');
  assert.ok(reads.length && reads.every(c => c.rev === ''), JSON.stringify(reads));
  assert.ok(!calls.some(c => c.sequence === 'APIV2_updateFormulaireDocument'));
});
