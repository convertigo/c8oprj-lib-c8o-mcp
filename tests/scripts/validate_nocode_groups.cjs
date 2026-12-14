// Run: node --test tests/scripts/validate_nocode_groups.cjs
// The groups of No Code Studio (usage feedback M52, 09/12: a workflow step named a group nobody had created, and no tool
// listed, created or filled one): nocode-group-list for every user; nocode-group-create and nocode-group-member-add for
// the administrators of No Code Studio, checked by C8Oforms, each always on a confirmation card of the Tigo panel and
// written only with the pass that card leaves (js/nocode_groups.js, js/nocode_write_confirm.js ALWAYS_CONFIRM).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

// context.server: a store of named values
function serverStore() {
  const values = new Map();
  return { get: k => values.has(k) ? values.get(k) : null, set: (k, v) => values.set(k, v) };
}

class FakeMap {
  constructor() { this.m = new Map(); }
  get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  put(k, v) { this.m.set(k, v); }
  remove(k, v) { if (v !== undefined && this.m.get(k) !== v) return false; return this.m.delete(k); }
  putIfAbsent(k, v) { if (!this.m.has(k)) this.m.set(k, v); return null; }
  replace(k, before, after) { if (this.m.get(k) !== before) return false; this.m.set(k, after); return true; }
  keySet() { const keys = [...this.m.keys()]; return { toArray: () => keys }; }
}

function load(files) {
  const sandbox = { C8O: {} };
  vm.createContext(sandbox);
  for (const file of files) vm.runInContext(read(file), sandbox, { filename: file });
  return sandbox.C8O;
}

const C8O = load(['js/nocode_ui_labels.js', 'js/nocode_groups.js', 'js/nocode_write_confirm.js']);
const groups = C8O.nocodeGroups;
const confirm = C8O.nocodeWriteConfirm;

// The labels of the five languages, as js/nocode_ui_labels.js reads them from the translation files of C8Oforms.
const LABELS = {
  en: { menu_admin_dashboard: 'Administration', Groups: 'Groups', admingroup_title: 'Group management', admingroup_button_addgroup: 'Create a group', group_action_addmovetogrouptext: 'Add to a group' },
  fr: { menu_admin_dashboard: 'Administration', Groups: 'Groupes', admingroup_title: 'Gestion des groupes', admingroup_button_addgroup: 'Créer un groupe', group_action_addmovetogrouptext: 'Ajouter à un groupe' },
  es: { menu_admin_dashboard: 'Administración', Groups: 'Grupos' }
};
const labelsHost = { files: () => ({ en: { stamp: '1' }, fr: { stamp: '1' }, es: { stamp: '1' } }), read: lang => LABELS[lang], store: () => null };

const USERS = [
  { login: 'jane@example.com', mail: 'jane@example.com', name: 'Jane' },
  { login: 'google:1234:paul@example.com', mail: 'paul@example.com', name: 'Paul' },
  { login: 'boss@example.com', mail: 'boss@example.com', name: 'Boss' }
];

// A C8Oforms as its sequences answer: the settings of the user, the principals of the workflow dialog, the admin pages.
function world(options = {}) {
  const o = Object.assign({ admin: true, adminReadonly: false, mine: ['Managers'], allowed: true, principals: true,
    groups: ['Managers', 'finance', '_C8O_HIDDEN_boss_example-com', 'C8Oreserved_boss@example.com', 'WorkflowDesigner'], users: USERS, auth: true, user: 'boss@example.com' }, options);
  const calls = [];
  const members = new Set(o.members || []);
  const store = serverStore();
  const clock = { now: 1795000000000 };
  const notAdmin = { document: { error: { message: 'You are not a server admin (js/isAdmin.js#50)' } } };
  const host = {
    authenticate: token => o.auth ? { authenticated: true, user: o.user, token } : { status: 'invalid', authenticated: false, error: { code: 'invalid_token' } },
    call: (sequence, variables) => {
      calls.push([sequence, plain(variables)]);
      const meta = variables.meta ? JSON.parse(variables.meta) : {};
      switch (sequence) {
        case 'getCurrentUserSettings':
          return { document: { res: { admin: String(o.admin), admin_readonly: String(o.adminReadonly), groups: o.mine.length === 1 ? o.mine[0] : o.mine } } };
        case 'APIV2_WorkflowPrincipals':
          if (!o.principals) return { document: { error: { message: 'Requestable "APIV2_WorkflowPrincipals" not found in project C8Oforms' } } };
          return { document: { res: { allowed: String(o.allowed), grpsOrUsers: o.allowed ? o.groups.map(g => ({ type: 'group', value: g, display: g }))
            .concat(o.users.map(u => ({ type: 'user', value: 'C8Oreserved_' + u.login, displayMail: u.mail, displayName: u.name }))) : [] } } };
        case 'admin_groups_get':
          return o.admin || o.adminReadonly ? { document: { data: { values: o.groups.map(g => ({ group: g, user: '2' })) } } } : notAdmin;
        case 'admin_groups_post':
          if (!o.admin || o.refuseWrites) return notAdmin;
          if (members.has(meta.user + ':' + meta.group)) return { document: { success: "The user '" + meta.user + "' already exists in the '" + meta.group + "' group" } };
          members.add(meta.user + ':' + meta.group);
          o.groups.push(meta.group);
          return { document: { success: "The user '" + meta.user + "' is added to the '" + meta.group + "' group" } };
        case 'admin_group_upsert':
          return o.admin ? { document: { success: 'true' } } : notAdmin;
        case 'admin_user_add_to_group':
          if (!o.admin || o.refuseWrites) return notAdmin;
          if (members.has(meta.user + ':' + meta.group)) return { document: { success: "The user '" + meta.user + "' already exists in the '" + meta.group + "' group" } };
          members.add(meta.user + ':' + meta.group);
          return { document: { success: "The user '" + meta.user + "' is added to the '" + meta.group + "' group" } };
        default:
          throw new Error('unexpected sequence ' + sequence);
      }
    },
    server: () => store,
    now: () => clock.now,
    uiLabels: () => labelsHost
  };
  const writes = () => calls.filter(([s]) => /^admin_(groups_post|group_upsert|user_add_to_group)$/.test(s));
  return { host, calls, writes, members, store, clock, options: o };
}

const opts = { token: 't' };

test('every user lists the groups the Studio shows them; hidden, reserved and engine groups are left out', () => {
  const admin = world();
  const listed = plain(groups.list({}, opts, admin.host));
  assert.equal(listed.status, 'ok');
  assert.equal(listed.scope, 'all');
  assert.deepEqual(listed.groups, [{ name: 'finance' }, { name: 'Managers', member: true }]);
  assert.equal(listed.canManage, true);
  assert.match(listed.message, /nocode-group-create makes a group and nocode-group-member-add adds members, each after the user allows it on a card/);
  assert.equal(listed.uiLabels, undefined, 'an administrator is not told where to go');
  assert.deepEqual(admin.calls.map(c => c[0]), ['getCurrentUserSettings', 'APIV2_WorkflowPrincipals'], 'reads only');

  // a workflow designer who is no administrator: every group, and where an administrator makes one
  const designer = plain(groups.list({}, opts, world({ admin: false }).host));
  assert.deepEqual(designer.groups.map(g => g.name), ['finance', 'Managers']);
  assert.equal(designer.canManage, false);
  assert.match(designer.message, /Only an administrator of No Code Studio creates a group or adds members, in the side menu Administration → Groups\./);
  assert.deepEqual(designer.uiLabels, { Administration: { es: 'Administración' }, Groups: { fr: 'Groupes', es: 'Grupos' } });

  // a user who does not design workflows sees only their own groups (APIV2_WorkflowPrincipals: allowed false)
  const member = plain(groups.list({}, opts, world({ admin: false, allowed: false, mine: ['Managers', 'Comptabilité'] }).host));
  assert.equal(member.scope, 'member');
  assert.deepEqual(member.groups, [{ name: 'Comptabilité', member: true }, { name: 'Managers', member: true }]);
  assert.match(member.message, /^Only the groups the user is in/);

  // filtered by a part of the name
  assert.deepEqual(plain(groups.list({ name: 'MAN' }, opts, world().host)).groups, [{ name: 'Managers', member: true }]);
});

test('a C8Oforms before 2.4 lists every group to an administrator, the user\'s own to anyone else', () => {
  const admin = world({ principals: false });
  assert.deepEqual(plain(groups.list({}, opts, admin.host)).groups.map(g => g.name), ['finance', 'Managers']);
  assert.ok(admin.calls.some(c => c[0] === 'admin_groups_get'));
  const user = plain(groups.list({}, opts, world({ principals: false, admin: false, mine: ['Managers'] }).host));
  assert.equal(user.scope, 'member');
  assert.deepEqual(user.groups.map(g => g.name), ['Managers']);
});

test('a refused token answers auth_required and reads nothing else', () => {
  const w = world({ auth: false });
  assert.equal(groups.list({}, opts, w.host).status, 'auth_required');
  assert.equal(groups.plan(groups.CREATE, { name: 'X' }, opts, w.host).answer.status, 'auth_required');
  assert.deepEqual(w.calls, []);
});

test('a user who is no administrator is refused before any card, and told where an administrator does it', () => {
  for (const sequence of [groups.CREATE, groups.MEMBER_ADD]) {
    const w = world({ admin: false });
    const planned = plain(groups.plan(sequence, { name: 'Moderators', group: 'Managers', members: ['jane@example.com'] }, opts, w.host));
    assert.equal(planned.plan, undefined, 'no card');
    assert.equal(planned.answer.status, 'refused');
    assert.equal(planned.answer.saved, false);
    assert.equal(planned.answer.error.code, 'not_an_administrator');
    assert.match(planned.answer.error.message, /Only an administrator of No Code Studio creates a group or adds members to one, and the user is not one: nothing was changed\./);
    assert.match(planned.answer.error.message, /side menu Administration → Groups \(Group management: Create a group, Add to a group\)/);
    assert.deepEqual(planned.answer.uiLabels['Create a group'], { fr: 'Créer un groupe' });
    assert.deepEqual(w.writes(), []);
  }
  // an admin_readonly reads the groups, and creates none
  assert.equal(groups.plan(groups.CREATE, { name: 'X' }, opts, world({ admin: false, adminReadonly: true }).host).answer.error.code, 'not_an_administrator');
});

test('names that cannot be a new group, and arguments missing, are refused before any C8Oforms check', () => {
  const said = (args, sequence = groups.CREATE) => plain(groups.plan(sequence, args, opts, world().host).answer.error);
  assert.match(said({ name: '  ' }).message, /^name is required/);
  assert.match(said({ name: 'x'.repeat(101) }).message, /100 characters at most \(this one has 101\)/);
  assert.match(said({ name: 'The C8O team' }).message, /hides the groups whose name contains C8O/);
  assert.match(said({ name: 'ad:Sales' }).message, /company directory \(LDAP\)/);
  for (const name of ['initiator', '*', 'WorkflowAdmin', 'workflowdesigner', 'C8Oreserved_jane', 'a'.repeat(64)]) {
    assert.equal(said({ name }).code, 'invalid_name', name);
  }
  assert.equal(said({ members: ['jane@example.com'] }, groups.MEMBER_ADD).code, 'missing_group');
  assert.equal(said({ group: 'Managers' }, groups.MEMBER_ADD).code, 'missing_members');
  assert.equal(said({ name: 'Big', members: Array.from({ length: 51 }, (_, i) => 'u' + i + '@example.com') }).code, 'too_many_members');
});

test('a group that exists is not created again; one that differs by capitals is named; an unknown group is not filled', () => {
  const exists = plain(groups.plan(groups.CREATE, { name: 'Managers' }, opts, world().host).answer);
  assert.deepEqual([exists.status, exists.saved, exists.created, exists.exists], ['ok', false, false, true]);
  assert.match(exists.message, /nocode-group-member-add adds members to it/);
  const near = plain(groups.plan(groups.CREATE, { name: 'managers' }, opts, world().host).answer);
  assert.equal(near.error.code, 'name_taken');
  assert.match(near.error.message, /A group Managers exists, its name differing only by capitals/);
  const unknown = plain(groups.plan(groups.MEMBER_ADD, { group: 'Moderators', members: ['jane@example.com'] }, opts, world().host).answer);
  assert.equal(unknown.error.code, 'group_not_found');
  assert.match(unknown.error.message, /No Code Studio has no group Moderators\. The groups: finance, Managers \(nocode-group-list\)\. nocode-group-create makes a group\. Nothing was changed\./);
  assert.match(plain(groups.plan(groups.MEMBER_ADD, { group: 'managers', members: ['jane@example.com'] }, opts, world().host).answer).error.message,
    /The group is named Managers \(capitals count\)/);
});

test('members are users of No Code Studio found by their e-mail address or login; unknown or ambiguous ones change nothing', () => {
  const ok = groups.plan(groups.CREATE, { name: 'Moderators', members: '["Jane@Example.com", "paul@example.com", "boss@example.com"]' }, opts, world().host).plan;
  assert.deepEqual(plain(ok.members.map(m => m.login)), ['jane@example.com', 'google:1234:paul@example.com'], 'the creator is a member already');
  assert.deepEqual(plain(ok.card), { formId: '', formName: 'Moderators', items: [{ action: 'create_group', target: 'Moderators', names: ['boss@example.com', 'jane@example.com', 'paul@example.com'] }] });
  assert.equal(groups.plan(groups.MEMBER_ADD, { group: 'Managers', members: 'jane@example.com; google:1234:paul@example.com' }, opts, world().host).plan.members.length, 2);
  // a variable of the tool's sequence is a java.lang.String of the engine (bench 09/12: its members were lost, and the
  // pass of the card, keyed by them, was not found)
  const javaString = text => ({ getClass: () => 'java.lang.String', toString: () => text });
  const fromEngine = groups.plan(groups.MEMBER_ADD, { group: javaString('Managers'), members: javaString('["jane@example.com"]') }, opts, world().host).plan;
  assert.deepEqual(plain(fromEngine.members.map(m => m.login)), ['jane@example.com']);
  // eslint-disable-next-line no-new-wrappers
  const stringObject = vm.runInNewContext('new String(\'["jane@example.com"]\')');
  assert.deepEqual(plain(groups.plan(groups.MEMBER_ADD, { group: 'Managers', members: stringObject }, opts, world().host).plan.members.map(m => m.login)), ['jane@example.com']);
  assert.equal(fromEngine.passKey, groups.plan(groups.MEMBER_ADD, { group: 'Managers', members: ['jane@example.com'] }, opts, world().host).plan.passKey);
  const unknown = plain(groups.plan(groups.CREATE, { name: 'Moderators', members: ['nobody@example.com', 'jane@example.com'] }, opts, world().host).answer);
  assert.equal(unknown.error.code, 'unknown_members');
  assert.match(unknown.error.message, /No account of No Code Studio has the address nobody@example\.com: ask the user for the address the person signs in with\. Nothing was changed\./);
  const twice = world({ users: USERS.concat([{ login: 'azure:99:jane@example.com', mail: 'jane@example.com', name: 'Jane (Azure)' }]) });
  assert.equal(groups.plan(groups.MEMBER_ADD, { group: 'Managers', members: ['jane@example.com'] }, opts, twice.host).answer, undefined, 'a login equal to the address wins');
  const both = world({ users: [{ login: 'google:1:ann@example.com', mail: 'ann@example.com' }, { login: 'azure:2:ann@example.com', mail: 'ann@example.com' }] });
  const several = plain(groups.plan(groups.MEMBER_ADD, { group: 'Managers', members: ['ann@example.com'] }, opts, both.host).answer);
  assert.equal(several.error.code, 'ambiguous_members');
  assert.match(several.error.message, /google:1:ann@example\.com, azure:2:ann@example\.com/);
});

test('the pass of a change is the same whatever the order or the case of its members, and is used once', () => {
  const a = groups.plan(groups.MEMBER_ADD, { group: 'Managers', members: ['jane@example.com', 'paul@example.com'] }, opts, world().host).plan;
  const b = groups.plan(groups.MEMBER_ADD, { group: 'Managers', members: ['PAUL@example.com', 'Jane@Example.com'] }, opts, world().host).plan;
  assert.equal(a.passKey, b.passKey);
  assert.notEqual(a.passKey, groups.plan(groups.MEMBER_ADD, { group: 'Managers', members: ['jane@example.com'] }, opts, world().host).plan.passKey);
  const store = serverStore();
  assert.equal(groups.consumePass(store, a.passKey, 1), false);
  groups.grantPass(store, a.passKey, 1000, () => new FakeMap());
  assert.equal(groups.consumePass(store, a.passKey, 1001), true);
  assert.equal(groups.consumePass(store, a.passKey, 1002), false, 'used once');
  groups.grantPass(store, a.passKey, 1000, () => new FakeMap());
  assert.equal(groups.consumePass(store, a.passKey, 1000 + 2 * 60000 + 1), false, 'dropped after 2 minutes');
});

test('without the pass of an allowed card, nothing is written: another token, requestable-execute or a Studio change nothing', () => {
  const w = world();
  const answer = plain(groups.write(groups.CREATE, { name: 'Moderators' }, opts, w.host));
  assert.equal(answer.error.code, 'confirmation_required');
  assert.match(answer.error.message, /only after the user allows it on the confirmation card of the Tigo panel, and this call did not come through that card: nothing was changed/);
  assert.deepEqual(w.writes(), []);
});

test('an allowed create makes the group as the button Create a group does, then adds its members', () => {
  const w = world();
  const args = { name: 'Modérateurs Cénotaphe', members: ['jane@example.com', 'paul@example.com'] };
  const planned = groups.plan(groups.CREATE, args, opts, w.host).plan;
  groups.grantPass(w.store, planned.passKey, w.clock.now, () => new FakeMap());
  const done = plain(groups.write(groups.CREATE, args, opts, w.host));
  assert.equal(done.status, 'ok');
  assert.deepEqual([done.saved, done.created, done.group], [true, true, 'Modérateurs Cénotaphe']);
  assert.deepEqual(done.members, { added: ['boss@example.com', 'jane@example.com', 'paul@example.com'], already: [], failed: [] });
  assert.deepEqual(w.writes(), [
    ['admin_groups_post', { meta: JSON.stringify({ group: 'Modérateurs Cénotaphe', user: 'boss@example.com' }) }],
    ['admin_group_upsert', { meta: JSON.stringify({ _id: 'Modérateurs Cénotaphe' }) }],
    ['admin_user_add_to_group', { meta: JSON.stringify({ user: 'jane@example.com', group: 'Modérateurs Cénotaphe' }) }],
    ['admin_user_add_to_group', { meta: JSON.stringify({ user: 'google:1234:paul@example.com', group: 'Modérateurs Cénotaphe' }) }]
  ]);
  assert.match(done.message, /with the user \(boss@example\.com\) as its first member, as Create a group makes it; added jane@example\.com, paul@example\.com\. It gives no permission\./);
  assert.match(done.message, /A workflow step gives it its people by this exact name \(states\.<key>\.roles\)/);
  assert.deepEqual(done.uiLabels['Create a group'], { fr: 'Créer un groupe' });
  // the same call again: no pass left, and the group exists now
  const again = plain(groups.write(groups.CREATE, args, opts, w.host));
  assert.equal(again.exists, true);
  assert.equal(w.writes().length, 4);
});

test('an allowed member add says who was added and who was already in the group', () => {
  const w = world({ members: ['jane@example.com:Managers'] });
  const args = { group: 'Managers', members: ['jane@example.com', 'paul@example.com'] };
  groups.grantPass(w.store, groups.plan(groups.MEMBER_ADD, args, opts, w.host).plan.passKey, w.clock.now, () => new FakeMap());
  const done = plain(groups.write(groups.MEMBER_ADD, args, opts, w.host));
  assert.deepEqual([done.status, done.saved], ['ok', true]);
  assert.deepEqual(done.members, { added: ['paul@example.com'], already: ['jane@example.com'], failed: [] });
  assert.match(done.message, /^Group Managers: added paul@example\.com; already in it: jane@example\.com\./);
});

test('C8Oforms\' own refusal while writing is said as the refusal of a user who is no administrator', () => {
  const w = world({ refuseWrites: true });
  const args = { group: 'Managers', members: ['paul@example.com'] };
  groups.grantPass(w.store, groups.plan(groups.MEMBER_ADD, args, opts, w.host).plan.passKey, w.clock.now, () => new FakeMap());
  assert.equal(groups.write(groups.MEMBER_ADD, args, opts, w.host).error.code, 'not_an_administrator');
  const c = world({ refuseWrites: true });
  groups.grantPass(c.store, groups.plan(groups.CREATE, { name: 'X' }, opts, c.host).plan.passKey, c.clock.now, () => new FakeMap());
  assert.equal(groups.write(groups.CREATE, { name: 'X' }, opts, c.host).error.code, 'not_an_administrator');
});

// ---- The card of the Tigo panel (js/nocode_write_confirm.js) -----------------------------------------------------------

function panel({ choice = 'off', grant = false, play = null, plan } = {}) {
  const server = new Map();
  const clock = { now: 1795000000000 };
  const store = new FakeMap();
  if (choice !== null) store.put('user:boss@example.com', JSON.stringify({ on: choice === 'on', at: clock.now }));
  if (grant) store.put('grant:conv-1', JSON.stringify({ user: 'boss@example.com', at: clock.now }));
  server.set('lib_ConvertigoAssistant.writeConfirm', store);
  const passes = [];
  let planned = 0;
  const host = {
    server: () => ({ get: k => server.has(k) ? server.get(k) : null, set: (k, v) => server.set(k, v) }),
    newMap: () => new FakeMap(), getForm: () => { throw new Error('no form is read for a group'); }, now: () => clock.now,
    sleep: ms => {
      const conversations = server.get('lib_ConvertigoAssistant.hostRequests');
      if (play && conversations) play(conversations.get('conv-1'));
      clock.now += ms;
    },
    uuid: () => 'u' + clock.now,
    groupPlan: (sequence, args) => { planned++; return plan || groups.plan(sequence, args, opts, world().host); },
    grantPass: key => passes.push(key),
    groupCannotAsk: tool => groups.cannotAsk(tool, { uiLabels: () => labelsHost })
  };
  const run = (sequence, args, conversationId = 'conv-1') => plain(confirm.run(sequence, args, { user: 'boss@example.com', conversationId }, host));
  const requests = () => { const c = server.get('lib_ConvertigoAssistant.hostRequests'); return c && c.get('conv-1') ? [...c.get('conv-1').m.values()].map(v => JSON.parse(v)) : []; };
  return { run, passes, requests, planned: () => planned };
}

function answer(decision) {
  return map => {
    if (!map) return;
    for (const [id, json] of map.m) {
      const request = JSON.parse(json);
      if (request.kind === 'write-confirm' && request.status === 'pending') map.replace(id, json, JSON.stringify(Object.assign({}, request, { status: decision, decidedAt: 1 })));
    }
  };
}

const CREATE_ARGS = { name: 'Moderators', members: '["jane@example.com"]' };

test('a group change always waits for a card, the user\'s choice off; its card names the group and its members', () => {
  assert.equal(confirm.ALWAYS_CONFIRM.tools_nocode_group_create, true);
  assert.equal(confirm.ALWAYS_CONFIRM.tools_nocode_group_member_add, true);
  assert.equal(confirm.WRITE_TOOLS.tools_nocode_group_create, 'nocode-group-create');
  for (const choice of ['off', null, 'on']) {
    const p = panel({ choice });
    const waiting = p.run('tools_nocode_group_create', CREATE_ARGS);
    assert.equal(waiting.status, 'awaiting_confirmation', String(choice));
    assert.equal(waiting.tool, 'nocode-group-create');
    const [request] = p.requests();
    assert.equal(request.kind, 'write-confirm');
    assert.equal(request.tool, 'nocode-group-create');
    assert.equal(request.formName, 'Moderators');
    assert.deepEqual(request.items, [{ action: 'create_group', target: 'Moderators', names: ['boss@example.com', 'jane@example.com'] }]);
    assert.deepEqual(p.passes, [], 'no pass while the card waits');
  }
});

test('allowed, the card leaves the pass; refused or replaced, nothing; "allow all for this turn" does not pass a group change', () => {
  const allowed = panel({ play: answer('allowed') });
  assert.equal(allowed.run('tools_nocode_group_create', CREATE_ARGS), null, 'the call goes on');
  const plan = groups.plan('tools_nocode_group_create', CREATE_ARGS, opts, world().host).plan;
  assert.deepEqual(allowed.passes, [plan.passKey]);

  const refused = panel({ play: answer('refused') });
  const no = refused.run('tools_nocode_group_member_add', { group: 'Managers', members: ['paul@example.com'] });
  assert.deepEqual([no.status, no.reason, no.saved], ['refused', 'user', false]);
  assert.deepEqual(refused.passes, []);

  const turn = panel({ grant: true, choice: 'on' });
  assert.equal(turn.run('tools_nocode_group_create', CREATE_ARGS).status, 'awaiting_confirmation', 'its own card');
  // the grant of the turn still passes a form write of the same turn
  assert.equal(turn.run('tools_nocode_form_update', { id: 'f1', patch: { name: 'x' } }), null);
});

test('what the plan refuses or finds done is answered at once, with no card; a session without a card is refused', () => {
  const notAdmin = { answer: { status: 'refused', saved: false, error: { code: 'not_an_administrator', message: 'm' } } };
  const p = panel({ plan: notAdmin });
  assert.deepEqual(p.run('tools_nocode_group_create', CREATE_ARGS), notAdmin.answer);
  assert.deepEqual(p.requests(), []);
  const lost = panel({ plan: null });
  lost.run('tools_nocode_group_create', CREATE_ARGS);
  const failed = plain(confirm.run('tools_nocode_group_create', CREATE_ARGS, { user: 'boss@example.com', conversationId: 'conv-1' },
    Object.assign({}, { server: () => ({ get: () => null, set() {} }), groupPlan: () => null })));
  assert.deepEqual([failed.status, failed.reason], ['refused', 'confirm_unavailable']);
  const external = panel();
  const cannot = external.run('tools_nocode_group_create', CREATE_ARGS, '');
  assert.deepEqual([cannot.status, cannot.reason, cannot.saved], ['refused', 'cannot_ask', false]);
  assert.match(cannot.message, /A group change always waits for the user's answer on a confirmation card of the Tigo panel, and this session cannot show it: nothing was changed\. Tell the user an administrator does it in No Code Studio, side menu Administration → Groups\./);
  assert.deepEqual(cannot.uiLabels.Groups, { fr: 'Groupes', es: 'Grupos' });
  assert.deepEqual(external.passes, []);
});

test('the router holds a group change whatever the choice when the confirmation code fails, and aliases its arguments', () => {
  const router = read('js/mcp_endpoint_router.js');
  assert.match(router, /confirmOn = \(C8O\.nocodeWriteConfirm\.ALWAYS_CONFIRM && C8O\.nocodeWriteConfirm\.ALWAYS_CONFIRM\[targetSequence\] === true\)\n\s+\|\| \(!\(nocodeExternal && !managedConversationId\) && C8O\.nocodeWriteConfirm\.isOn/);
  assert.match(router, /tools_nocode_group_create: \{ group: "name", groupName: "name"/);
  assert.match(router, /tools_nocode_group_member_add: \{ name: "group", groupName: "group"/);
  assert.match(read('js/studio_write_confirm.js'), /tools_nocode_group_create: "nocode-group-create"/);
  assert.match(read('js/studio_write_confirm.js'), /tools_nocode_group_list: true/);
  assert.match(read('js/write_journal.js'), /tools_nocode_group_member_add: nothing/);
});

test('the three tools run the module as the engine runs their step, with the caller\'s token', () => {
  const cases = {
    tools_nocode_group_list: { vars: ['project', 'name', 'token'], call: 'list', expect: ({ args, options }) => [args, options] },
    tools_nocode_group_create: { vars: ['project', 'name', 'members', 'token'], call: 'write' },
    tools_nocode_group_member_add: { vars: ['project', 'group', 'members', 'token'], call: 'write' }
  };
  for (const [sequence, c] of Object.entries(cases)) {
    const yaml = read('_c8oProject/sequences/' + sequence + '.yaml');
    assert.match(yaml, /^accessibility: Private$/m);
    assert.match(read('c8oProject.yaml'), new RegExp('↓' + sequence + ' \\[sequences\\.GenericSequence\\]: 🗏 sequences/' + sequence + '\\.yaml\\n'));
    const block = yaml.match(/\n {2}expression: \|\n((?: {4}.*\n)+)/)[1];
    const expression = block.replace(/^ {4}/gm, '').trim().replace(/^'|'$/g, '').replace(/''/g, "'");
    const seen = [];
    const got = [];
    const sandbox = {
      include: file => seen.push(file),
      C8O: {
        nocodeForms: { callerToken: options => 'caller:' + options.token },
        nocodeGroups: { CREATE: 'tools_nocode_group_create', MEMBER_ADD: 'tools_nocode_group_member_add',
          list: (args, options) => (got.push(['list', args, options]), 'listed'), write: (seq, args, options) => (got.push([seq, args, options]), 'written') }
      },
      project: 'C8Oforms', name: 'Moderators', group: 'Managers', members: '["jane@example.com"]', token: 't'
    };
    vm.createContext(sandbox);
    vm.runInContext(expression, sandbox);
    assert.deepEqual(seen, ['js/nocode_forms.js', 'js/nocode_ui_labels.js', 'js/nocode_groups.js'], sequence);
    const [first, args, options] = plain(got[0]);
    assert.equal(first, c.call === 'list' ? 'list' : sequence);
    assert.deepEqual(options, { project: 'C8Oforms', token: 'caller:t' });
    if (sequence === 'tools_nocode_group_create') assert.deepEqual(args, { name: 'Moderators', members: '["jane@example.com"]' });
    if (sequence === 'tools_nocode_group_member_add') assert.deepEqual(args, { group: 'Managers', members: '["jane@example.com"]' });
    const variables = yaml.match(/^↓(\w+) \[variables\.RequestableVariable-\d+\]/gm).map(line => line.slice(1).split(' ')[0]);
    assert.deepEqual(variables, c.vars, sequence);
  }
});

// ---- a server with many groups (made by scripts, imports or tests): what a cut list says ---------------------------

const MANY = Array.from({ length: 230 }, (_, i) => 'batch_' + String(i + 1).padStart(4, '0'));

test('a list cut at 200 groups says how many more there are and how to find any other one by its name', () => {
  const crowded = world({ groups: MANY.concat(['Managers', 'Moderators', 'finance']) });
  const listed = plain(groups.list({}, opts, crowded.host));
  assert.equal(listed.count, 233);
  assert.equal(listed.groups.length, 200);
  assert.equal(listed.more, 33);
  assert.deepEqual(listed.groups.slice(0, 2).map(g => g.name), ['batch_0001', 'batch_0002'], 'sorted by name, as before');
  assert.ok(!listed.groups.some(g => g.name === 'Moderators'), 'sorted after the cut');
  assert.match(listed.message, /The list stops at 200 groups sorted by name \(33 more\): give name, part of a group name, to find any other one\./);
  assert.deepEqual(plain(groups.list({ name: 'moder' }, opts, crowded.host)).groups, [{ name: 'Moderators' }]);
  // a short list says nothing of a cut
  assert.doesNotMatch(plain(groups.list({}, opts, world().host)).message, /stops at/);
  // no name is hidden for its look: every business group is listed or counted
  assert.equal(listed.groups.length + listed.more, MANY.length + 3);
});

test('an unknown group names the closest groups first on a server with many groups, and how to find the others', () => {
  const crowded = world({ groups: MANY.concat(['Managers', 'Moderators', 'finance']) });
  const unknown = plain(groups.plan(groups.MEMBER_ADD, { group: 'Moderator', members: ['jane@example.com'] }, opts, crowded.host).answer);
  assert.equal(unknown.error.code, 'group_not_found');
  assert.match(unknown.error.message, /^No Code Studio has no group Moderator\. The groups closest to Moderator \(233 in all; nocode-group-list with name finds any other one\): Moderators, batch_0001, /);
  assert.match(unknown.error.message, /, … \(nocode-group-list\)\. nocode-group-create makes a group\. Nothing was changed\.$/);
  assert.equal(crowded.writes().length, 0);
});

test('closestNames ranks the same name, a name holding or held by it, a shared word, then the rest, in their order', () => {
  const names = ['Achats', 'Direction RH', 'finance', 'Managers', 'RH', 'Service achats Lyon'];
  assert.deepEqual([...groups.closestNames(names, 'rh', 3)], ['RH', 'Direction RH', 'Achats']);
  assert.deepEqual([...groups.closestNames(names, 'Service achats Paris', 3)], ['Achats', 'Service achats Lyon', 'Direction RH'], 'a word of 3 letters or more is shared');
  assert.deepEqual([...groups.closestNames(names, ['Manager', 'Finances'], 6)], ['finance', 'Managers', 'Achats', 'Direction RH', 'RH', 'Service achats Lyon']);
  assert.deepEqual([...groups.closestNames(names, '', 2)], ['Achats', 'Direction RH'], 'nothing asked: the order given');
  // KEEP IDENTICAL: the workflow tools name the groups of a role with the same function
  const body = file => /\n  function closestNames\([\s\S]*?\n  }\n/.exec(read(file))[0];
  assert.equal(body('js/nocode_workflow_tools.js'), body('js/nocode_groups.js'));
});

