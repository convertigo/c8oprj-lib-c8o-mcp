// The No Code skill in a summary and drawers. Vibe 3.1 saves any tool answer over about 16,000 characters to a file and
// shows the model its first and last 4,000 or so: a No Code agent read 8 KB of the 68 KB single-file skill. A No Code
// agent has no MCP resource read (nocode-* tools only), so the drawers are files next to SKILL.md, which names them.
// node --test tests/scripts/validate_nocode_skill_drawers.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { folder, drawerLines, drawerBody, readSkillFile, skillText } = require('../helpers/nocode_skill.cjs');

const root = path.resolve(__dirname, '../..');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const summary = readSkillFile('SKILL.md');
const pointers = drawerLines(summary);
// What an installed file may hold: SKILL.md comes whole through Vibe's skill tool, a drawer through a file read (the
// guide drawers' budget, room left for the envelope of the read).
const SKILL_BUDGET = 15000;
const DRAWER_BUDGET = 12000;

// The single-file skill of 0.3.0-beta.31 (2386606), 68,347 characters. The split moved its text unchanged.
// A later change of the skill text changes this fingerprint on purpose: update it in the same commit, after checking
// that the drawers still put back in place give the whole text, each part once.
// Then one line on the attachments, read with nocode-attachment-read.
// Then the Long answers section (partialAnswer, answer-page, remaining).
// Then the Maps section of sources.md and its line on hand-written references (17/11).
// Then the line of errors.md on answers with repairs (19/11).
// Then fewer agent steps (19/11): the tool order (a questionnaire is no data application, no read after a create or an
// edit), the long answers joined in the script (whole() in workflow-new.md), the contract in one call, the exact tool
// arguments, the preview of applications only, and the No Code database that cannot be reached.
// Then the turn after a new data application (20/11): the tables the turn context names are used by id with no catalog
// search, the catalog filtered by name, and the rows an apply answers as the proof of the write (sources.md).
// Then the line of errors.md on a No Code write that answers running with its id (23/11).
// Then nocode-baserow-schema-get (23/11): allowed in SKILL.md, the schema of existing tables read before an apply changes
// them (workflow-existing.md step 6, sources.md), its running read and its refusals (errors.md).
// Then skill-install (26/11): the freshness line calls skill-install (or the setup) on a different version, the tool is in
// the allowed list, and the bootstrap and reveal lines say the same in fewer words (SKILL.md within its budget).
// Then the steps the C8Oforms of the server does not write (26/11): named by its contract (unwrittenSteps), asked of the
// user with their flow and place, never replaced by a navigation; no modal claimed unwritable (workflow-existing.md,
// generation-quality.md).
// Then the components and settings the C8Oforms of the server does not write (C8Oforms 2.3, table unwritten): kept as
// No Code Studio wrote them, asked of the user with their page, component and setting, never approximated
// (workflow-existing.md).
// Then a paged answer (27/11): two pages or more, its short fields (status, id) beside partialAnswer; never call a write
// again because a field is missing (SKILL.md Long answers, workflow-new.md).
// Then the workflows of No Code Studio (2.4): the nocode-workflow-* tools in the allowed list and their drawer
// (approval-workflows.md), the authentication line naming no tool (SKILL.md within its budget).
// Then the screens of a published workflow named in the user's language, each role a group someone fills, the requester
// never called initiator (approval-workflows.md, live Tigo run 02/12).
// Then those screen names written alone, never followed by their English name (second live Tigo run 02/12).
// The requester never named by its key initiator (live Tigo run on test-nocode, 2.4.0-beta2, 03/12).
// Then workflows written as No Code Studio writes a form (2.4, 03/12): {{ }} templates and C8Oforms conditions, never
// =expressions; the people of a step from roleChoices (groups, users by e-mail, the requester, anyone, the roles of a
// role directory in a table of the no-code database, with its accepted risk told to the user) (approval-workflows.md).
// Then the groups of roleChoices as No Code Studio lists them to choose who acts: every group for its administrators and
// the holders of its workflow right (APIV2_WorkflowPrincipals, decision of 03/12) (approval-workflows.md).
// Then the workflow, its forms, steps and actions named by their titles, never by a key or an id, and the next step that
// depends on the request written as one action with cases, never two actions with opposite guards (live Tigo run on
// test-nocode, MCP 0.3.0-beta.67, 04/12) (approval-workflows.md).
// Then a write told with what the user sees (live Tigo run on test-nocode, MCP 0.3.0-beta.69, 04/12, a form creation
// ended with its id, rev, btn_verifier, flow_verifier and if_else): never an id, a rev, a technical name or a type unless
// the user asks (SKILL.md Speaking to the user, form-rules.md, workflow-new.md step 0); two redundant SKILL.md lines
// removed to stay within its budget. The scripts return next with the fields they read (bench run 04/12: an edit
// told « page_test » and « reset_fields »).
// Then a renamed field followed by the lookups of other tables and the fields in error saved again (usage feedback 07/12,
// workflow-existing.md step 6).
// Then a named version of an application (usage feedback 07/12): nocode-form-version-create allowed in SKILL.md, used only
// when the user asks (workflow-existing.md step 4), never waiting for a confirmation. The line saying to call the tools
// normally, said by the lines around it, removed to stay within the budget of SKILL.md.
// Then the Studio's names in the user's language (usage feedback M44, 09/12): an answer's uiLabels (SKILL.md Speaking to
// the user), Share the application for the access of a published form; three lines said by the lines around them
// removed to stay within the budget of SKILL.md.
// Then the groups of No Code Studio (usage feedback M52, 09/12): the nocode-group-* tools allowed in SKILL.md, a group
// change always waiting for a card, and how a workflow gets the group of a role (approval-workflows.md).
// Then the look of a new application (09/12): the user's brand color and a preset in the theme of nocode-app-create,
// and the dashboard it composes from the columns (workflow-new.md step 0).
// Then the measure of 09/12 on MCP 0.3.0-beta.77: drawers read by their path even when the sampled file list of the
// harness omits them, the folder never listed (SKILL.md Drawers); no read-back or capture after nocode-app-create, a
// declined capture not asked again in the conversation (workflow-new.md step 0, generation-quality.md, checks.md).
// Then the theme, the text styles and the styles of the product of C8Oforms 2.4 (10/12, contract v99): the page header
// drawn by the page, colors from the theme, text styles as classes, one style for repeated frames, the Baserow shapes in
// baserowShorthand (readable-interface.md, native-design.md, workflow-new.md step 1, checks.md).
// Then the agent's offers at the end of a turn (10/12): next-steps in the allowed list and its Next steps section; the
// list of forbidden tools said in one sentence (the allowed list says the rest) and the switch "Confirmer avant de
// modifier" placed in the Tigo panel, not next to the input bar (it moved to the + menu), to stay within the budget.
// Then the first agent turn on an application (10/12): an existing form is read by its outline (the turn context, or
// nocode-form-get outline "app"), then by parts; the same revision read whole again in a conversation answers its
// outline (SKILL.md tool order, workflow-existing.md step 4, the two bullets on reading merged to stay within budget).
// Then the rows written by the agent and the installed application of a published form (10/12): nocode-baserow-rows-create
// and -update, nocode-form-pwa-update, the drawer publishing.md and "Writing rows" in checks.md.
// Then what an edit answers (11/12): `changed`, what it added, moved, updated and removed, instead of the saved form
// (SKILL.md tool order and Long answers, workflow-new.md step 1, workflow-existing.md step 4, whose two bullets on the
// answer of an edit are merged to stay within budget).
// Then the row that puts an input and its button on one line (native-design.md) and what a capture lets an agent
// report (checks.md) (11/12).
// Then how a flow calls a server (generation-quality.md) (11/12).
// Then the first read of a form larger than one answer: its outline (workflow-existing.md) (11/12).
// Then the optional filter of a list (11/12): a condition on a field of a search bar takes ifEmpty "ignore" where the
// contract knows it, an equality written without it reads no row while the field is empty (readable-interface.md).
// Then the project mode of No Code (10/12, stage 1): the four project tools in the allowed list, the Project mode section
// (requests, one decision at a time, validation of what is seen, publication on the go; asked in the text without the
// tools) and its drawer project-mode.md.
// Its Project mode section then left the rules of the mode to the drawer, keeping in SKILL.md only that a card ends the
// turn and what to do without the cards (the installed SKILL.md back to 14,299 characters).
// Then the lock of the go (11/12, the user's decision): one sentence of Project mode says to publish only after the
// user's go click, and project-mode.md what go_required means and that a refusal with card already shows the new go
// (installed SKILL.md 14,376 characters).
// Then the real-model trial of 11/12, where no model entered the mode: project-mode.md is read before the first tool
// call when the turn context has the line `Project mode: on` (written by the Tigo panel at each turn of the mode), to
// note the requests before building; a question to the user is a decision card, never a question tool of the harness.
// Then the second real-model trial of 11/12, where both models took a typed "publie" for the go: a message asking to
// publish while the go card is open is not the go; the agent says the card waits for the click (project-mode.md).
// Then update_flow, which completes a flow the form has (readable-interface.md) (11/12).
// Then removed, what a write took out of the application, in what a script returns (SKILL.md) (11/12).
// Then how a click in a description is wired, and its warnings (readable-interface.md) (11/12).
// Then the user's request and work: answer a question, complete what the user made, ask before a removal, keep a path that
// works until its replacement is checked (SKILL.md) (11/12).
// Then the values of flows and texts measured in the viewer (flow-values.md), and an "already exists" check that no longer
// relies on is_empty on a grid, which tests its selected row (generation-quality.md) (11/12).
// Then a flow told saved and valid, never tried, unless it ran and was seen working, and a trial in the user's application
// announced and removed (SKILL.md Speaking to the user) (11/12).
// Then that rule moved to flow-values.md with the measured truth of a condition, refresh_grid waitRows, the saveTo { formula }
// and { step } shapes and one complete example; the bootstrap paragraph said in fewer words (the core stays at its size) (11/12).
// Then actions.<step>.value saved as the reference No Code Studio writes, the entry alone never used, and a flow run from
// the key, not from a change of the list (test-nocode, 11/12) (flow-values.md).
// Then the call of a web service named where an agent looks: the drawer line of flow-values.md and the limitation line of
// SKILL.md, the step and the library it needs in flow-values.md; the freshness and reveal lines in fewer words (an agent
// told the user that no form can call a web service, test-nocode 11/12).
// Then the user's language for every text they read, whatever language the turn context names, and the refusal pattern
// without a reply template in English (test-nocode 11/12: a French request answered in English) (SKILL.md).
// Then reset_fields aimed at some fields of a page, one step each or the page with except, never the whole page
// (readable-interface.md; test-nocode 11/12).
// Then a value that reads data written in {{ }}, text_value_looks_like_code named and a saved step corrected with
// update_flow_element (flow-values.md, C8Oforms 2.4.0-beta26, 11/12); the web service lines of that drawer in fewer words.
// Then "Confirmer avant de modifier" holds the writes of Tigo only, an MCP client outside Tigo is never held (SKILL.md;
// owner's decision on the tester feedback 2026-12-14-2 M3).
// Then whether a list read rows by the conditions has_no_row / has_rows where the contract lists them (c8oforms-v131),
// else api.rows(...).length (flow-values.md).
// Then rollup and count fields, the decimals of a formula or a rollup and the row label of a table written by
// nocode-baserow-schema-apply, a total per day as a field, and the preview capture run as the signed-in user (workflow-existing.md,
// sources.md, checks.md; an agent told the user none of it was possible, test-nocode 15/12).
// Then where the agent runs (18/12): Tigo applies the skill as written; an external agent (any other MCP client) reads
// external-agent.md first, keeps the boundary to Convertigo and uses its own browser, web search, files and sub-agents
// (checks.md, native-design.md and generation-quality.md point to it); the capability it needs is one none of its tools
// gives, the authentication line names both hosts, and the reveal line says that the host passes reveal:true (the router
// injects it), to stay within the budget.
// Then nocode-form-preview-inspect (18/12): allowed in SKILL.md, the rendering of an application checked with it (tool
// order); checks.md says when to inspect (each changed page on mobile, the desktop when its layout changed, before saying
// done; steps for a button or a flow; held calls), the capture kept for the look; generation-quality.md, native-design.md
// and external-agent.md name it; one sentence of the Next steps section shortened to stay within the budget.
// Then the dry run of flows and the detail of elements (19/12): checks.md says how to check a calculation or a flow with
// steps (values, flowSteps, notSent) and a layout defect with detail; the line on missing capabilities drops its examples,
// tools now (a browser view, Baserow rows, a calculation or a flow run).
// Then api.debug of C8Oforms 2.4.1 (19/12): checks.md says a step that would send or leave the page is skipped in a dry run,
// and that a formula failing on a fill shows in flowSteps; wouldOpen names the page a skipped step would have opened.
// Then the triage of 22/12, lot F (44557fc6): checks.md waits for a pending capture until the final answer, within secondsLeft.
// Then lot F (b509a003): project-mode.md says what alreadyOnline means.
// Then lot F (1c42171b): checks.md says no_conversation answers the same on every call (previewUrl is then the proof);
// external-agent.md gives previewUrl to the user without a browser.
const SKILL_TEXT_SHA256 = '165b7b1f845feaa22f2bb791d1cd63db21275220e39218afdf7f47bd308ca742';

test('SKILL.md names each drawer once, and each drawer file of its folder is named', () => {
  const named = pointers.map(p => p.file);
  assert.ok(named.length >= 8, 'the skill is split');
  assert.equal(new Set(named).size, named.length, 'a drawer named twice');
  const files = fs.readdirSync(folder).filter(name => name !== 'SKILL.md');
  assert.deepEqual(files.sort(), [...named].sort());
  for (const name of files) assert.match(name, /^[a-z0-9][a-z0-9-]*\.md$/);
});

test('the drawers put back in place give the text of the single-file skill, each part once', () => {
  const text = skillText();
  assert.equal(sha(text), SKILL_TEXT_SHA256, 'the reassembled skill changed: see SKILL_TEXT_SHA256');
  // Each body comes back once: a sentence kept in SKILL.md and repeated in a drawer would appear twice above.
  for (const { file } of pointers) {
    const body = drawerBody(readSkillFile(file)).replace(/\n$/, '');
    assert.ok(body.length > 200, file);
    assert.equal(text.split(body).length, 2, file + ' once');
    assert.ok(!summary.includes(body.split('\n').find(line => line.length > 60)), file + ' is not also in SKILL.md');
  }
});

test('the Drawers section and the drawer lines are new text, never a copy of the skill', () => {
  const lines = summary.split('\n');
  const start = lines.indexOf('## Drawers');
  const end = lines.findIndex((line, i) => i > start && /^## /.test(line));
  const added = lines.slice(start, end).concat(pointers.map(p => p.line)).join(' ');
  const text = skillText();
  for (const sentence of added.split(/(?<=\.) /).filter(s => s.length > 40)) {
    assert.ok(!text.includes(sentence), sentence);
  }
});

test('each drawer opens with its title, when to read it and the way back to SKILL.md', () => {
  for (const { file, title, when } of pointers) {
    const [heading, blank, reading, blank2, rule, blank3] = readSkillFile(file).split('\n');
    assert.equal(heading, '# ' + title, file);
    assert.equal(reading, when[0].toUpperCase() + when.slice(1) + '. Summary: `SKILL.md`, in this folder.', file);
    assert.deepEqual([blank, blank2, rule, blank3], ['', '', '---', ''], file);
    assert.equal((readSkillFile(file).match(/^```/gm) || []).length % 2, 0, 'Split code fence in ' + file);
  }
});

test('SKILL.md keeps the rules of every turn and says how to read a drawer before naming one', () => {
  const head = summary.slice(0, summary.indexOf('> Drawer '));
  assert.ok(head.indexOf('## Drawers') < head.indexOf('## Skill freshness'));
  for (const rule of [/next to this `SKILL\.md`, in the skill's base directory/, /also where no other file may be read/,
    /never guess what it says/, /one `nocode-app-create` call/, /`nocode-form-contract-get` once per conversation/,
    /read by outline then by parts before any proposal or change/, /after `nocode-form-list` when it is named without its id/]) {
    assert.match(head, rule);
  }
  for (const rule of [/^- Skill guidance version: `[^`]+`\.$/m, /^- Expected MCP endpoint: `[^`]+`\.$/m, /^## Hard Tool Boundary$/m,
    /Do not ask the user to copy or paste a token/, /runs only on the user's explicit request/, /Never publish on your own initiative/,
    /"Confirmer avant de modifier"/, /`awaiting_confirmation`/, /Forbidden Convertigo MCP tools include/, /log-view/,
    /say exactly which no-code limitation blocks it/, /^## Refusal Pattern$/m, /Do not call the forbidden tool first\./]) {
    assert.match(summary, rule);
  }
});

test('a write is told with the names No Code Studio shows, never an id, a rev, a technical name or a type', () => {
  const at = summary.indexOf('## Speaking to the user\n');
  assert.ok(at > summary.indexOf('## Long answers') && at < summary.indexOf('## Publishing'), 'its own section of every turn');
  assert.match(summary, /^After a write, tell the user what changed with the names No Code Studio shows them \(`form-rules\.md`\): never an id, a `rev`, a technical name or a type, not even in parentheses, unless they ask for it\.$/m);
  const rules = readSkillFile('form-rules.md');
  assert.match(rules, /^- Tell the user what you made or changed with what No Code Studio shows them, after `nocode-form-create`, `nocode-form-edit`, `nocode-form-update`, `nocode-app-create` or `nocode-form-publish`: /m);
  for (const word of [/the application's name, its pages by the title they show, the labels of its fields and buttons/, /the names of its flows \(`name`, never their `id`\)/,
    /a condition « Si… Sinon si… Sinon »/, /« vide les champs Pays et Montant »/, /not even in parentheses or quotes/,
    /the id of the form or of its publication, its revision \(`rev`\)/, /a technical name \(`btn_verifier`, `flow_verifier`, `page_test`\)/,
    /a type of component or step \(`if_else`, `for_loop`, `refresh_grid`, `reset_fields`, `toast`\)/, /Give one only when the user asks for it\./]) {
    assert.match(rules, word);
  }
  assert.match(readSkillFile('workflow-new.md'), /tell the user what it made with the names they will see \(`form-rules\.md`\), keep the id for your calls/);
  // a request in French got an English answer and card when the turn context named the language of the interface (11/12)
  assert.match(summary, /^Write to the user in the language of their message \(answers, cards, requests, next steps\), even when the turn context names another\./m);
  // no reply template in a language of its own
  assert.doesNotMatch(summary, /I can’t do that under the Convertigo no-code-only boundary/);
  assert.match(summary, /^When a user asks for a low-code action while this skill applies, say briefly which forbidden tool or category it needs and the no-code-safe alternative\.$/m);
  // a script returns next with the fields it reads, so the words of the answer reach the agent (bench run 04/12: an edit
  // told « page_test » and « reset_fields » while its script returned { status, saved, id, rev, validation })
  assert.match(summary, /return `\{ status, saved, id, rev, removed, changed, validation, next \}` and what you check/);
  assert.match(readSkillFile('workflow-new.md'), /Then read `status`, `saved`, `id`, `rev`, `validation` and `next` after a create or an edit/);
  assert.doesNotMatch(readSkillFile('workflow-new.md'), /bindings\): report it,/);
  const app = fs.readFileSync(path.join(root, 'js/nocode_app.js'), 'utf8');
  // after the measure of 09/12 on MCP 0.3.0-beta.77 (an agent read the application back over 14 calls): shorter, directive
  assert.match(app, /Do not read it again or capture its preview in this turn \(no nocode-form-get, " \+\s+"answer-page or nocode-form-preview-capture for it\): tell the user now what it made/);
  assert.match(app, /with the names No Code " \+\s+"Studio shows \(application, pages, tables, fields, buttons\), never an id, a rev or a technical name unless they ask\./);
  assert.doesNotMatch(app, /report this outline to the user/);
});

// java.io.File, java.nio.file.Files and java.lang.String over the real disk, for the setup scripts.
function javaOverDisk() {
  class File {
    constructor(parent, child) {
      const base = parent instanceof File ? parent.p : String(parent);
      this.p = child === undefined ? base : path.join(base, String(child));
    }
    getCanonicalFile() { return new File(path.resolve(this.p)); }
    getAbsolutePath() { return path.resolve(this.p); }
    exists() { return fs.existsSync(this.p); }
    isFile() { return fs.existsSync(this.p) && fs.statSync(this.p).isFile(); }
    isDirectory() { return fs.existsSync(this.p) && fs.statSync(this.p).isDirectory(); }
    getName() { return path.basename(this.p); }
    getParentFile() { return new File(path.dirname(this.p)); }
    listFiles() { return this.isDirectory() ? fs.readdirSync(this.p).map(name => new File(this, name)) : null; }
    delete() { fs.rmSync(this.p); return true; }
    toPath() { return this.p; }
  }
  function JavaString(value) {
    const text = new String(Buffer.isBuffer(value) ? value.toString('utf8') : String(value));
    text.getBytes = () => Buffer.from(String(text), 'utf8');
    return text;
  }
  const Files = {
    readAllBytes: p => fs.readFileSync(p),
    write: (p, bytes) => fs.writeFileSync(p, bytes),
    createDirectories: p => fs.mkdirSync(p, { recursive: true }),
    move: (from, to) => { assert.ok(!fs.existsSync(to), 'a move never replaces a file'); fs.renameSync(from, to); }
  };
  const java = { io: { File }, nio: { file: { Files, StandardOpenOption: {} }, charset: { StandardCharsets: { UTF_8: 'UTF-8' } } },
    lang: { String: JavaString, System: { getProperty: () => os.homedir(), getenv: () => null } } };
  return { java, Packages: { java } };
}

const LONG_ENDPOINT = 'https://nocode.example.test/convertigo/api/mcp?jsonOnly=true&from_bridge=true&descriptorVersion=2026-09-18.skill-layers.0123456789abcdef&toolsRevision=0123456789abcdef';

// The two setup sequences that install the skill, as the engine runs them, reading the catalog from `resources` (the repository's by default).
function loadSetups(resources = path.join(root, 'resources')) {
  const { java, Packages } = javaOverDisk();
  const context = {
    java, Packages,
    C8O: {
      MCP_GUIDANCE_VERSION: '2026-09-18.skill-layers.0123456789abcdef',
      util: { toBoolean: (value, fallback) => (value === undefined || value === '' ? fallback : value === true || String(value) === 'true'), mcpNoLogEnabled: () => true },
      setupCommon: { buildSkillMarkdown: harness => '---\nname: convertigo-generalist\n---\n' + harness + '\n' },
      setupCodex: { autoRun: false },
      setupClaude: { autoRun: false }
    },
    c8oReadCatalogFile: (folderName, file) => {
      assert.equal(folderName, 'resources');
      const target = path.join(resources, file);
      if (!fs.existsSync(target)) throw new Error('Catalog file not found: ' + target);
      return new java.lang.String(fs.readFileSync(target));
    }
  };
  vm.createContext(context);
  const strip = source => source.replace(/^include\([^\n]+\);\s*$/gm, '');
  vm.runInContext(strip(fs.readFileSync(path.join(root, 'js/setup_codex.js'), 'utf8')), context, { filename: 'setup_codex.js' });
  vm.runInContext(strip(fs.readFileSync(path.join(root, 'js/setup_claude.js'), 'utf8')), context, { filename: 'setup_claude.js' });
  return {
    codex: (home, extra) => JSON.parse(JSON.stringify(context.C8O.setupCodex.run(Object.assign({ codexHome: home, mcpUrl: LONG_ENDPOINT }, extra)))),
    claude: (home, extra) => JSON.parse(JSON.stringify(context.C8O.setupClaude.run(Object.assign({ claudeHome: home, mcpUrl: LONG_ENDPOINT, configureMcp: false }, extra))))
  };
}

function withTemp(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nocode-drawers-'));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the setups install SKILL.md and every drawer, each within its budget', () => {
  withTemp(dir => {
    const setups = loadSetups();
    for (const [harness, setup] of Object.entries(setups)) {
      const home = path.join(dir, harness);
      const result = setup(home);
      const skillDir = path.join(home, 'skills/convertigo-nocode');
      assert.equal(result.skills.nocode.status, 'created', harness);
      assert.equal(result.skills.nocode.path, path.join(skillDir, 'SKILL.md'));
      assert.deepEqual(result.skills.nocode.drawers.map(d => d.file), pointers.map(p => p.file), harness);
      assert.deepEqual(result.skills.nocode.removedDrawers, []);
      assert.deepEqual(fs.readdirSync(skillDir).sort(), fs.readdirSync(folder).sort(), harness);
      const installed = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
      assert.match(installed, /^- Skill guidance version: `2026-09-18\.skill-layers\.0123456789abcdef`\.$/m);
      assert.ok(installed.includes('- Expected MCP endpoint: `' + LONG_ENDPOINT + '`.'), harness);
      assert.match(installed, harness === 'claude' ? /rerun `_setupClaude`/ : /rerun `_setupCodex`/);
      assert.ok(installed.length < SKILL_BUDGET, harness + ' SKILL.md: ' + installed.length);
      for (const { file } of pointers) {
        const drawer = fs.readFileSync(path.join(skillDir, file), 'utf8');
        assert.equal(drawer, readSkillFile(file), harness + ' ' + file);
        assert.ok(drawer.length < DRAWER_BUDGET, harness + ' ' + file + ': ' + drawer.length);
      }
      // the setup answer names the files, it never carries them
      assert.ok(JSON.stringify(result).length < 4000, harness + ' answer: ' + JSON.stringify(result).length);
      assert.equal(setup(home).skills.nocode.status, 'unchanged', harness + ' a second run');
    }
  });
});

test('an install removes the drawers the last install named, and keeps every other file of the folder', () => {
  withTemp(dir => {
    const setups = loadSetups();
    for (const [harness, setup] of Object.entries(setups)) {
      const skillDir = path.join(dir, harness, 'skills/convertigo-nocode');
      fs.mkdirSync(skillDir, { recursive: true });
      fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# No Code\n\n> Drawer `old-drawer.md` — Old: read it before.\n');
      fs.writeFileSync(path.join(skillDir, 'old-drawer.md'), '# Old drawer\n');
      fs.writeFileSync(path.join(skillDir, 'my-notes.md'), 'mine\n');
      fs.writeFileSync(path.join(skillDir, 'notes.txt'), 'kept\n');
      const dry = setup(path.join(dir, harness), { dryRun: true });
      assert.deepEqual(dry.skills.nocode.removedDrawers, ['old-drawer.md'], harness + ' dry run');
      assert.deepEqual(fs.readdirSync(skillDir).sort(), ['SKILL.md', 'my-notes.md', 'notes.txt', 'old-drawer.md'], harness + ' a dry run writes nothing');
      const result = setup(path.join(dir, harness));
      assert.deepEqual(result.skills.nocode.removedDrawers, ['old-drawer.md'], harness);
      assert.ok(!fs.existsSync(path.join(skillDir, 'old-drawer.md')), harness);
      assert.ok(fs.existsSync(path.join(skillDir, 'notes.txt')), harness);
      assert.equal(fs.readFileSync(path.join(skillDir, 'my-notes.md'), 'utf8'), 'mine\n', harness);
      // a drawer that changed is rewritten, and the skill reported updated
      fs.writeFileSync(path.join(skillDir, pointers[0].file), 'stale\n');
      assert.equal(setup(path.join(dir, harness)).skills.nocode.status, 'updated', harness);
      assert.equal(fs.readFileSync(path.join(skillDir, pointers[0].file), 'utf8'), readSkillFile(pointers[0].file));
    }
  });
});

test('a file of the user with the name of a new drawer is kept aside, once', () => {
  withTemp(dir => {
    for (const [harness, setup] of Object.entries(loadSetups())) {
      const home = path.join(dir, harness);
      const skillDir = path.join(home, 'skills/convertigo-nocode');
      const read = file => fs.readFileSync(path.join(skillDir, file), 'utf8');
      const name = pointers[0].file.replace(/\.md$/, '');
      fs.mkdirSync(skillDir, { recursive: true });
      // the skill of 0.2.29: SKILL.md alone
      fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# No Code\n');
      fs.writeFileSync(path.join(skillDir, name + '.md'), 'mine\n');
      fs.writeFileSync(path.join(skillDir, name + '.user.md'), 'mine too\n');
      const result = setup(home);
      assert.ok(result.warnings.includes(`The skill now has a file ${name}.md: yours is kept as ${name}.user-2.md.`), result.warnings.join('\n'));
      assert.deepEqual([read(name + '.md'), read(name + '.user.md'), read(name + '.user-2.md')], [readSkillFile(name + '.md'), 'mine too\n', 'mine\n']);
      // the drawer is ours from now on
      fs.writeFileSync(path.join(skillDir, name + '.md'), 'an older version of the drawer\n');
      setup(home);
      assert.ok(!fs.existsSync(path.join(skillDir, name + '.user-3.md')), harness);
    }
  });
});

test('a single-file skill leaves no drawer behind, and a missing drawer is a warning, not a failed setup', () => {
  withTemp(dir => {
    const resources = path.join(dir, 'resources/convertigo-nocode');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(resources, 'SKILL.md'), skillText());
    const home = path.join(dir, 'home');
    fs.mkdirSync(path.join(home, 'skills/convertigo-nocode'), { recursive: true });
    fs.writeFileSync(path.join(home, 'skills/convertigo-nocode/SKILL.md'), summary);
    for (const { file } of pointers) fs.writeFileSync(path.join(home, 'skills/convertigo-nocode', file), 'from a newer install\n');
    const single = loadSetups(path.join(dir, 'resources')).codex(home);
    assert.deepEqual(single.skills.nocode.drawers, []);
    assert.deepEqual(single.skills.nocode.removedDrawers.sort(), pointers.map(p => p.file).sort());
    assert.deepEqual(fs.readdirSync(path.join(home, 'skills/convertigo-nocode')), ['SKILL.md']);

    fs.writeFileSync(path.join(resources, 'SKILL.md'), summary);
    for (const { file } of pointers.slice(1)) fs.copyFileSync(path.join(folder, file), path.join(resources, file));
    const partial = loadSetups(path.join(dir, 'resources')).codex(home);
    assert.deepEqual(partial.skills.nocode.drawers.map(d => d.file), pointers.slice(1).map(p => p.file));
    assert.ok(partial.warnings.some(w => w.startsWith('No Code skill drawer not installed: ' + pointers[0].file)), partial.warnings.join('\n'));
    // a drawer that cannot be read this time keeps the file of the last install
    fs.writeFileSync(path.join(home, 'skills/convertigo-nocode', pointers[0].file), 'from the last install\n');
    assert.deepEqual(loadSetups(path.join(dir, 'resources')).codex(home).skills.nocode.removedDrawers, []);
  });
});
