// project-brief and project-notes-write (js/project_brief.js): what an agent needs before it changes an existing project,
// in one call, and the notes the next turns start from. On SalesPipeline (16/11) a one-column change took 15 min with 8 s
// of editing and 6.2 min of exploring; a KPI restyle read for 8.4 min looking for where `.app-kpi` was defined.
// node --test tests/scripts/validate_project_brief.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { guidanceText } = require('../helpers/guide_transport.cjs');
const same = (actual, expected) => assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected);

function load() {
  const context = { C8O: {} };
  vm.createContext(context);
  vm.runInContext(read('js/project_brief.js'), context, { filename: 'project_brief.js' });
  return context.C8O.projectBrief;
}

const LAYOUT = [
  '/* app-locale: en-US */',
  '.app-page { max-width: 1120px; margin: 0 auto; }',
  '.app-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }',
  '.app-kpi { --app-accent: var(--ion-color-primary); border-radius: var(--app-radius-lg, 12px); }',
  '.app-kpi .label::before { content: "it\'s"; }',
  '.app-accent-success { --app-accent: var(--ion-color-success); --app-accent-rgb: var(--ion-color-success-rgb); }',
  '.app-page-form .app-form, .app-page-form .app-title { max-width: 720px; }',
  '.app-page-form .app-form, .app-page-form .app-title { max-width: 720px; }',
  '@media (min-width: 768px) { .app-table-head { display: block; } .app-cols-3 { grid-template-columns: 2fr 1fr 1fr; } .app-cols-4 { grid-template-columns: 2fr 1fr 1fr 1fr; } }',
  'ion-item.ion-color { --x: 1; } .ios .md { color: red; }'
].join('\n');

test('the CSS of an app style: rules, media queries, strings, and a stray quote that hides nothing', () => {
  const brief = load();
  const rules = brief.parseCss(LAYOUT);
  const cols4 = rules.find((r) => r.selector === '.app-cols-4');
  same(cols4, { selector: '.app-cols-4', declarations: 'grid-template-columns: 2fr 1fr 1fr 1fr;', media: '@media (min-width: 768px)' });
  assert.ok(rules.find((r) => r.selector === '.app-kpi .label::before'), 'a quote inside a string');
  // a style written between quotes by mistake: the lone quote does not swallow the sheet
  const quoted = brief.parseCss("'.app-kpi { color: red; }\n.app-row { display: grid; }'");
  assert.ok(quoted.find((r) => /app-row/.test(r.selector)));
  // SCSS nesting: the outer declarations and the nested rule
  const nested = brief.parseCss('.card { padding: 4px; .title { font-weight: 600; } }');
  assert.ok(nested.find((r) => r.selector === '.card' && /padding: 4px/.test(r.declarations)));
  assert.ok(nested.find((r) => r.selector === '.title'));
  same(brief.classesOfSelector('.app-page-form .app-form, ion-item.ion-color[data-x=".no"]'), ['app-page-form', 'app-form', 'ion-color']);
});

test('the style index: where each class is defined, which pages use it, the rules asked, the undefined ones', () => {
  const brief = load();
  const sources = [
    { name: 'Style', qname: 'P.Application.NgxApp.sl:Style', kind: 'app', css: '.ios .md { color: red; }' },
    { name: 'AppTheme', qname: 'P.Application.NgxApp.sl:AppTheme', kind: 'theme', css: ':root { --ion-color-primary: #2563eb; --ion-color-primary-rgb: 37,99,235; --app-radius-lg: 12px; --app-space-4: 16px; }' },
    { name: 'AppLayout', qname: 'P.Application.NgxApp.sl:AppLayout', kind: 'app', css: LAYOUT }
  ];
  const index = brief.styleIndex(sources, { Dashboard: ['app-page', 'app-kpis', 'app-kpi', 'app-accent-violet', 'class1794588611450'], Companies: ['app-page', 'app-cols-3'] }, ['app-kpi', 'app-page-form', 'app-title']);
  const kpi = index.classes.find((c) => c.name === 'app-kpi');
  same(kpi.definedIn, ['AppLayout']);
  same(kpi.usedIn, ['Dashboard']);
  assert.equal(kpi.rules.length, 2);
  assert.equal(index.classes.find((c) => c.name === 'app-title').rules.length, 1, 'a rule written twice is listed once');
  assert.equal(index.classes.find((c) => c.name === 'app-cols-3').rules, undefined, 'rules only for the classes asked');
  same(index.undefinedClasses, ['app-accent-violet']);
  assert.ok(!index.classes.find((c) => /^class\d+$/.test(c.name)), 'the generated classNNN are not app classes');
  same(index.variables.ionColors, ['primary']);
  assert.ok(index.variables.app.includes('--app-radius-lg'));
  same(index.sources.map((s) => s.kind), ['app', 'theme', 'app']);
  assert.equal(brief.mainAppStyle(sources, index.classes), 'P.Application.NgxApp.sl:AppLayout', 'the app style the pages classes come from, not the starter Style');
  const compact = brief.compactClasses(index.classes).map((c) => c.name);
  assert.ok(compact.includes('app-cols-4'), 'an app class not used yet stays: the agent sees what exists');
  assert.ok(!compact.includes('ios') && !compact.includes('md') && !compact.includes('ion-color'), 'Ionic internals go');
});

test('values of NGX objects as the agent reads them', () => {
  const brief = load();
  assert.equal(brief.renderValue('PLAIN', 'Company'), '"Company"');
  assert.equal(brief.renderValue('SCRIPT', "(company?.name ?? '')"), "{{(company?.name ?? '')}}");
  const source = 'source:' + JSON.stringify({ filter: 'Local', model: { data: [{ localObject: 'local' }], path: '?.data?.rows' } });
  assert.equal(brief.renderValue('', source), 'source:{{local?.data?.rows}}');
  assert.equal(brief.renderValue('', 'plain:app-row app-cols-3'), '"app-row app-cols-3"');
  same(brief.classTokens('PLAIN', 'app-row  app-cols-3'), ['app-row', 'app-cols-3']);
  same(brief.classTokens('SCRIPT', "'app-badge ' + (x ? 'app-accent-success' : 'app-accent-danger')"), ['app-badge', 'app-accent-success', 'app-accent-danger']);
  same(brief.bindingsOf("(company?.name ?? '') + ' ' + company?.city + c8oPage.local?.x"), ['name', 'city']);
  same(brief.propsText({ requestable: { mode: 'PLAIN', value: 'P.crm_list' }, cachePolicy: { mode: 'PLAIN', value: 'not set' }, comment: 'x', Value: { mode: 'SCRIPT', value: 'out' } }),
    ['Value={{out}}', 'requestable="P.crm_list"']);
  same(brief.parseClasses('["app-kpi", ".app-cols-4"]'), ['app-kpi', 'app-cols-4']);
  same(brief.parseClasses('app-kpi, app-row;bad class!'), ['app-kpi', 'app-row', 'bad']);
});

test('notes: secrets masked when read, a text holding one refused when written', () => {
  const brief = load();
  const masked = brief.maskSecrets([
    'Demo account demo@salespipeline.io (password given at hand-off, not stored in the docs)',
    'password: Demo2026!',
    'Mot de passe : secret42',
    'api_key = sk-abcdefghijklmnopqrstuvwx',
    'Authorization: Bearer abcdefghijklmnop0123',
    'https://admin:hunter2@db.example.com/x',
    'token "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop"'
  ].join('\n'));
  assert.match(masked.text, /password given at hand-off/);
  for (const secret of ['Demo2026!', 'secret42', 'sk-abcdefghijklmnopqrstuvwx', 'abcdefghijklmnop0123', 'hunter2', 'eyJhbGciOiJIUzI1NiJ9']) {
    assert.ok(!masked.text.includes(secret), secret + ' is masked');
  }
  assert.ok(masked.masked >= 6);
  assert.throws(() => brief.checkNotesText('# Notes\n- demo account demo@x.io, password: Demo2026!'), /never write a secret in the project/);
  assert.throws(() => brief.checkNotesText('   '), /text is required/);
  assert.throws(() => brief.checkNotesText('x'.repeat(20001)), /text has 20001 characters, over the limit of 20000 for one write\. Condense it/);
  // French and English prose about where a secret lives is not a secret; a value is (triage b7bbb328)
  for (const prose of ["- le token est stocké dans la table USERS", "- mot de passe de l'utilisateur : haché avec bcrypt",
    '- mot de passe : ${db.password}', '- Le token est valable 1 h', '- mdp : voir le coffre', '- secret: {{env.SECRET}}',
    '- pwd=%DB_PWD%', '- token : généré par le serveur à la connexion', '- le mot de passe est transmis par mail']) {
    assert.equal(brief.maskSecrets(prose).masked, 0, prose);
    assert.equal(brief.checkNotesText(prose), prose);
  }
  for (const secret of ['- password: azerty', '- mot de passe : Soleil2024!', '- le mot de passe est Ab12cd34', '- token est 4f9a8c7d2e1b6a5f',
    '- password = "letmein"', '- token: abcdefghijklmnopqrstuvwxyzabcd is the prod one', '- password: soleil for the admin account',
    '- mot de passe : SoLeil pour la recette', '- le token est abcdefghijklmnopqrst depuis lundi', '- pwd = ADMIN for prod']) {
    assert.throws(() => brief.checkNotesText(secret), /never write a secret/, secret);
  }
  assert.equal(brief.checkNotesText('# Notes\r\n- Styles live in AppLayout.\n- Demo account demo@x.io (password given to the user).'),
    '# Notes\n- Styles live in AppLayout.\n- Demo account demo@x.io (password given to the user).');
});

test('notes: the three field rules of the trial of 23/12 pass, a password among words does not (Rhino-safe rules)', () => {
  const brief = load();
  for (const prose of ['- mot de passe: champ obligatoire de la page Login', '- Mot de passe : minimum 8 caract\u00e8res, une majuscule',
    "- Mot de passe : saisi par l'utilisateur, jamais \u00e9crit", "- Mot de passe : voir le coffre de l'\u00e9quipe."]) {
    assert.equal(brief.maskSecrets(prose).masked, 0, prose);
    assert.equal(brief.checkNotesText(prose), prose);
  }
  for (const secret of ['- password: soleil for the admin account', '- password: soleil 2024 for admin', '- mdp: azerty',
    '- Mot de passe : \u00c9t\u00e9Chaud']) {
    assert.throws(() => brief.checkNotesText(secret), /never write a secret/, secret);
  }
  // masked by beta.97 and let through by the first rules of this round (second trial of 23/12), and never masked before
  for (const secret of ['- Le mot de passe est azerty', '- password: kiwi for everyone', '- The admin password is sunshine',
    '- {"password":"azerty"}', "- Mot de passe de l'admin : azerty", '| Login | Mot de passe |\n|---|---|\n| admin | azerty |',
    '- password for prod = soleil']) {
    assert.throws(() => brief.checkNotesText(secret), /never write a secret/, secret);
  }
  assert.equal(brief.maskSecrets('| Login | Mot de passe |\n|---|---|\n| admin | azerty |\n| demo | voir le coffre |').text,
    '| Login | Mot de passe |\n|---|---|\n| admin | •••••• |\n| demo | voir le coffre |');
  for (const prose of ['- Mot de passe : bcrypt, co\u00fbt 12', '- Token : JWT sign\u00e9, 15 minutes', '- le secret de la recette est simple',
    '| Login | Mot de passe |\n|---|---|\n| admin | voir le coffre |\n| demo | `${demo.pwd}` |', '| Login | Note |\n|---|---|\n| admin | azerty |']) {
    assert.equal(brief.checkNotesText(prose), prose, prose);
  }
  // the limit, written in project_brief.js: a lowercase word that reads as prose after the label passes
  for (const limit of ['- password: blessed for admin', '- Mot de passe : \u00e9t\u00e9 pour la recette']) {
    assert.equal(brief.maskSecrets(limit).masked, 0, limit);
  }
});

// Ordinary lines about a field were refused as secrets (issue 23); the word alone, or another word after it, still is one.
test('notes: a line that describes a field passes, the same words as a value do not', () => {
  const brief = load();
  for (const prose of ['- password: string, required', '- token = result.token', '- api key: header X-Api-Key',
    '- Mot de passe : bouton « œil » pour afficher', '- password = form.password',
    '* Password: String, required.', '1. const token = result.token;', '- token: string, optional', '- mot de passe : bouton "œil" pour afficher ou masquer la saisie']) {
    assert.equal(brief.maskSecrets(prose).masked, 0, prose);
    assert.equal(brief.checkNotesText(prose), prose);
  }
  for (const secret of ['- password: string', '- password: string, demo account', '- password: "string", required',
    '- token = result.Ab12cd34', '- token = result.token2', '- password: my.secret', '- api key: header', '- api key: header for the demo',
    '- api key: header X1Y2',
    // the shape, then a value (second reading of the fix): the whole line has to be the description
    '- password: string, required, default Azerty123!', '- mot de passe: text, obligatoire, valeur Azerty123!',
    '- api key: header X-Api-Key, value 9f8e7d6c5b4a3210', '- api key: header X-Api-Key 9f8e7d6c5b4a3210',
    '- token: header Authorization: Basic YWRtaW46YWRtaW4=', '- Mot de passe : bouton « Azerty123! »',
    '- password: string, required (azerty)', '- password: string, required: azerty', '- password: string, required soleil',
    '- demo azerty, password: string, required', '- password (azerty): string, required', '- password for azerty: string, required',
    '- Mot de passe : bouton « azerty » pour afficher', '- Mot de passe : bouton « œil » pour afficher azerty', '- Mot de passe : bouton « œil », valeur azerty',
    '- token = result.token, value azerty', '- password = hunter.password', '- secret: my.secret', '- api key: header x-soleil',
    '| Login | Mot de passe |\n|---|---|\n| admin | bouton "azerty" |', '- Mot de passe : bouton', '- Mot de passe : bouton pour la recette', '- password: string2024, required']) {
    assert.throws(() => brief.checkNotesText(secret), /never write a secret/, secret);
  }
});

test('notes that exist but cannot be read are said unreadable, never absent', () => {
  const context = { C8O: {} };
  const files = { '_private/docs/PROGRESS.md': true };
  context.java = {
    io: { File: function (dir, rel) { this.rel = rel; this.isFile = () => !!files[rel]; this.toPath = () => rel; this.listFiles = () => null; this.getName = () => rel; this.getPath = () => String(dir); this.getAbsolutePath = () => String(dir); } },
    lang: { String: function (bytes) { return bytes; } },
    // what Files.readAllBytes throws on a file it cannot open
    nio: { file: { Files: { readAllBytes: () => { throw new Error('java.nio.file.AccessDeniedException: /p/_private/docs/PROGRESS.md'); } } } }
  };
  vm.createContext(context);
  vm.runInContext(read('js/project_brief.js'), context, { filename: 'project_brief.js' });
  // the server's folders are not given, only the path in the project
  const notes = context.C8O.projectBrief.readNotes({ getDirPath: () => '/p' });
  assert.equal(notes.present, true);
  assert.equal(notes.path, '_private/docs/PROGRESS.md');
  assert.match(notes.unreadable, /^The notes _private\/docs\/PROGRESS\.md exist but could not be read \(AccessDeniedException: _private\/docs\/PROGRESS\.md\): never write them with mode replace; write with mode append, or ask the user\.$/);
  // a value the secret rules cannot judge (as when the engine refused one of their expressions) is masked, never shown
  context.C8O.projectBrief.looksLikeSecretValue = () => { throw new Error('invalid range in character class'); };
  const masked = context.C8O.projectBrief.maskSecrets('- mot de passe: champ obligatoire');
  assert.equal(masked.masked, 1);
  assert.doesNotMatch(masked.text, /champ/);
});

test('notes live under _private/docs, never served; the legacy served file is read, then moved by the next write', () => {
  const brief = load();
  assert.equal(brief.NOTES_PATH, '_private/docs/PROGRESS.md');
  assert.equal(brief.LEGACY_NOTES_PATH, 'docs/generated/PROGRESS.md');
  same(brief.notesSource((p) => p === '_private/docs/PROGRESS.md' || p === 'docs/generated/PROGRESS.md'),
    { path: '_private/docs/PROGRESS.md', legacy: false, present: true });
  same(brief.notesSource((p) => p === 'docs/generated/PROGRESS.md'), { path: 'docs/generated/PROGRESS.md', legacy: true, present: true });
  same(brief.notesSource(() => false), { path: '_private/docs/PROGRESS.md', legacy: false, present: false });
  // a first write
  same(brief.planNotesWrite(null, null, '# Notes', 'replace'), { next: '# Notes\n', status: 'created', removeLegacy: false });
  // append onto the legacy file: its text moves, masked (written before the secret check), and the file is removed
  const moved = brief.planNotesWrite(null, '# Old\n- demo password: Demo2026!\n', '## Lot 2', 'append');
  assert.equal(moved.status, 'appended');
  assert.equal(moved.removeLegacy, true);
  assert.equal(moved.movedFrom, 'docs/generated/PROGRESS.md');
  assert.ok(!moved.next.includes('Demo2026!'));
  assert.match(moved.next, /^# Old\n[\s\S]*\n\n## Lot 2\n$/);
  assert.equal(moved.maskedOnMove, 1);
  // the lines masked are named and the text as it was is kept apart (issue 23)
  same(moved.maskedLines, [2]);
  assert.equal(moved.original, '# Old\n- demo password: Demo2026!\n');
  assert.equal(brief.planNotesWrite(null, '# Old\n', '## Lot 2', 'append').original, undefined);
  // replace: the legacy text is not in the notes and its file is removed: it is kept as it was
  const replaced = brief.planNotesWrite(null, '# Old', '# New', 'replace');
  same([replaced.next, replaced.status, replaced.removeLegacy], ['# New\n', 'replaced', true]);
  assert.equal(replaced.maskedOnMove, undefined);
  assert.equal(replaced.original, '# Old');
  assert.equal(brief.planNotesWrite('# Same\n', '# Same', '# New', 'replace').original, '# Same');
  // a new text that holds the old one whole needs no copy; a longer line or an empty file does not count as holding it
  assert.equal(brief.planNotesWrite(null, '# Old\r\n- a\r\n', '# Old\n- a\n- b', 'replace').original, undefined);
  assert.equal(brief.planNotesWrite(null, '- styles', '- styles in AppLayout', 'replace').original, '- styles');
  assert.equal(brief.planNotesWrite(null, ' \n', '# New', 'replace').original, undefined);
  // both files: the private one is the notes, the served copy is removed
  const both = brief.planNotesWrite('# Private\n', '# Stale served copy', '- step 3', 'append');
  same([both.next, both.removeLegacy], ['# Private\n\n- step 3\n', true]);
  // its text is in no notes: it is kept as it was, on an append and on a replace, and not said moved
  assert.equal(both.original, '# Stale served copy');
  assert.equal(both.movedFrom, undefined);
  assert.equal(both.maskedOnMove, undefined);
  assert.equal(brief.planNotesWrite('# Private\n', '# Stale served copy', '# New', 'replace').original, '# Stale served copy');
  assert.equal(brief.planNotesWrite('# Same\n', '# Same', '- step 3', 'append').original, undefined);
  assert.throws(() => brief.planNotesWrite(null, null, '# x', 'merge'), /mode must be replace or append/);
  assert.throws(() => brief.planNotesWrite(null, null, 'token: abcdefghijklmnop0123', 'replace'), /never write a secret/);
  // an append over the notes' limit says the sizes and the way out (triage 2f7f2518)
  assert.throws(() => brief.planNotesWrite('# Notes\n' + 'y'.repeat(39000), null, '## Lot 9\n' + 'z'.repeat(1500), 'append'),
    /Nothing was written: the notes would have \d+ characters \(now 39008, this text 1509\), over the limit of 40000 for the notes\. Condense them: read them, then write them again with mode replace, under 20000/);
  // the tool, the docs and the agents say the new path
  assert.match(read('_c8oProject/sequences/tools_project_notes_write.yaml'), /Writes _private\/docs\/PROGRESS\.md/);
  assert.match(read('AGENT.md'), /<project>\/_private\/docs\/PROGRESS\.md/);
  assert.match(read('node/vibe_subagent_runner.cjs'), /_private\/docs\/PROGRESS\.md/);
});

test('the three tools are registered, classified and described with closed input schemas', () => {
  const project = read('c8oProject.yaml');
  for (const seq of ['tools_project_brief', 'tools_project_notes_write', 'tools_viewer_sign_in', 'viewer_session_claim']) {
    assert.ok(project.includes('  ↓' + seq + ' [sequences.GenericSequence]: \u{1F5CF} sequences/' + seq + '.yaml\n'), seq + ' registered with its header space');
    const yaml = read('_c8oProject/sequences/' + seq + '.yaml');
    for (const line of yaml.split('\n').filter((l) => /^\s*↓\S+ \[/.test(l))) {
      assert.ok(line.endsWith(': '), 'header keeps its trailing space: ' + line);
    }
  }
  assert.match(read('_c8oProject/sequences/viewer_session_claim.yaml'), /^accessibility: Hidden\n/);
  const confirm = read('js/studio_write_confirm.js');
  assert.match(confirm, /tools_project_brief: true/);
  assert.match(confirm, /tools_viewer_sign_in: true/);
  assert.match(confirm, /tools_project_notes_write: "project-notes-write"/);
  const vibe = read('js/setup_vibe.js');
  for (const tool of ['Convertigo_project-brief', 'Convertigo_project-notes-write', 'Convertigo_viewer-sign-in']) {
    assert.ok(vibe.includes('"' + tool + '"'), tool + ' allowed in Vibe');
  }
  assert.match(read('js/mcp_endpoint_router.js'), /targetSequence === "tools_viewer_sign_in"/, 'the viewer debug port reaches viewer-sign-in');

  const context = { C8O: {}, include() {} };
  vm.createContext(context);
  vm.runInContext(read('js/schema_overrides.js'), context, { filename: 'schema_overrides.js' });
  const overrides = context.C8O.schemaOverrides;
  for (const [seq, required] of [['tools_project_brief', ['project']], ['tools_project_notes_write', ['project', 'text']], ['tools_viewer_sign_in', ['user']]]) {
    const input = overrides.applyInput(seq, {});
    assert.equal(input.additionalProperties, false, seq);
    same(input.required, required);
    const output = overrides.applyOutput(seq, {});
    assert.ok(output.properties && Object.keys(output.properties).length >= 4, seq + ' declares its answer');
  }
  const briefOut = overrides.applyOutput('tools_project_brief', {});
  for (const field of ['notes', 'app', 'pages', 'page', 'pageSummary', 'sequences', 'data', 'auth', 'references', 'styles', 'warnings', 'next']) {
    assert.ok(briefOut.properties[field], 'project-brief declares ' + field);
  }
  for (const field of ['mainAppStyle', 'pageStyle', 'pagesWithoutStyle', 'undefinedClasses', 'classes', 'variables']) {
    assert.ok(briefOut.properties.styles.properties[field], 'styles declares ' + field);
  }
  assert.ok(overrides.applyInput('tools_browser_verify', {}).properties.signInAs, 'browser-verify takes signInAs');
  assert.ok(overrides.applyOutput('tools_browser_verify', {}).properties.signedInAs, 'and says it');
});

test('the guides route an existing project through the brief and forbid password guessing', () => {
  // The installed skill keeps the routing rule; the full sections moved to the common drawers.
  assert.match(read('resources/convertigo_common_skill.md'), /`project-brief\(\{project\}\)`, then `project-brief\(\{project, page\}\)`/);
  assert.match(read('resources/convertigo_common_skill.md'), /convertigo:\/\/guides\/common\/existing-project/);
  const skill = guidanceText('resources/convertigo_common_skill.md');
  assert.match(skill, /## Existing project: notes and brief first/);
  assert.match(skill, /## Frequent changes: where they go/);
  assert.match(skill, /Never guess, try, crack or brute-force a password, never read, compute or compare stored password hashes or salts/);
  assert.match(skill, /viewer-sign-in\(\{project, user, page\}\)/);
  assert.match(skill, /project-notes-write\(\{project, text, mode\}\)/);
  assert.match(skill, /\$event\.stopPropagation\(\)/);
  assert.doesNotMatch(skill, /demo accounts and passwords/, 'the verifier no longer gets passwords in its hints');
  assert.match(guidanceText('resources/convertigo_authentication.md'), /Never guess, try, crack or brute-force a password/);
  assert.match(guidanceText('resources/convertigo_frontend_ngx.md'), /as `signInAs`/);
  assert.match(guidanceText('resources/convertigo_start.md'), /"name":"project-brief"/);
});
