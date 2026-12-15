// nocode-form-publish publishes a No Code draft only through C8Oforms.APIV2_Publish, on the user's explicit request,
// for the revision the user checked. C8Oforms is faked here; the real sequence is ~/git/C8oForms APIV2_Publish.yaml.
// Run: C8OFORMS_PROJECT_ROOT=<C8Oforms project> node --test tests/scripts/validate_nocode_publish.cjs
// (the drafts are compiled from the C8Oforms prototypes, as in validate_nocode_generation.cjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { formsEngine } = require('../helpers/c8oforms_contract.cjs');
const root = path.resolve(__dirname, '../..');
const formsRoot = process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const clone = x => JSON.parse(JSON.stringify(x));

const OWNER = 'owner@example.invalid';
const DRAFT = 'form-draft-1';
const MCP_URL = 'https://forms.example.invalid/convertigo/api/mcp';

function sandbox(transport, files) {
  // NoCode_Contract and NoCode_Form: the No Code form contract of the C8Oforms checkout (formsRoot)
  const forms = formsEngine(formsRoot);
  const answer = transport;
  transport = (sequence, params) => forms.handles(sequence) ? forms.sequence(sequence, params) : answer ? answer(sequence, params) : undefined;
  class File {
    constructor(parent, child) { this.path = child ? path.join(String(parent), child) : String(parent); }
    isFile() { return fs.statSync(this.path).isFile(); }
    getAbsolutePath() { return this.path; }
    deleteOnExit() {}
    delete() { files.deleted.push(this.path); return true; }
    toPath() { return this.path; }
    static createTempFile(prefix, suffix) { return new File(path.join('/tmp', prefix + (1000 + files.created.length) + suffix)); }
  }
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  class HashMap {
    constructor() { this.values = {}; }
    put(key, value) { this.values[key] = value; }
  }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() {
      const response = transport(this.params.__sequence, clone(this.params));
      return { getDocumentElement: () => response };
    }
    getContext() { return {}; }
  }
  const engine = { theApp: { databaseObjectsManager: { getOriginalProjectByName: () => forms.project() }, contextManager: { remove() {} } } };
  const engineApi = {
    Engine: engine,
    requesters: { InternalRequester, InternalHttpServletRequest: class {} },
    util: { XMLUtils: { XmlToJson: response => JSON.stringify(response) }, HttpUtils: { originalRequestURL: () => MCP_URL } },
    enums: empty
  };
  const packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { io: { File }, util: { HashMap, Base64: empty } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: engineApi } } };
    if (key === 'org') return { apache: { commons: { io: { FileUtils: { readFileToString: file => fs.readFileSync(file.path, 'utf8') } } } } };
    return empty;
  } });
  class BufferedImage {
    constructor(width, height) { this.width = width; this.height = height; }
    getWidth() { return this.width; }
    getHeight() { return this.height; }
    createGraphics() {
      const image = this;
      return { setColor(color) { image.color = color.rgb; }, fillRect() {}, drawImage(from) { image.drawn = from; }, dispose() {} };
    }
  }
  BufferedImage.TYPE_INT_RGB = 1;
  BufferedImage.TYPE_INT_ARGB = 2;
  class IndexColorModel {}
  class ByteArrayOutputStream {
    constructor() { this.parts = []; }
    write(bytes, offset, length) { this.parts.push(Buffer.from(bytes).subarray(offset, offset + length)); }
    toByteArray() { return Buffer.concat(this.parts); }
  }
  const context = {
    Packages: packages,
    java: {
      util: { UUID: { randomUUID: () => require('node:crypto').randomUUID() }, Base64: { getDecoder: () => ({ decode: text => Buffer.from(String(text), 'base64') }) } },
      lang: { System: { currentTimeMillis: () => 1800000000000 }, String, reflect: { Array: { newInstance: () => [] } } },
      io: { File, ByteArrayInputStream: class { constructor(bytes) { this.bytes = bytes; } }, ByteArrayOutputStream },
      nio: { file: { Files: { write(file, bytes) { (files.written = files.written || []).push({ path: String(file), bytes: Buffer.from(bytes) }); } } } },
      awt: { image: { BufferedImage, IndexColorModel }, Color: class { constructor(rgb) { this.rgb = rgb; } } }
    },
    javax: { imageio: { ImageIO: {
      write(image, format, file) {
        // the icon converted to true colors (2026-12-15-2 B1): its bytes in memory
        if (file instanceof ByteArrayOutputStream) { file.write(Buffer.from('RGBA-PNG ' + image.width + 'x' + image.height), 0, 9 + String(image.width).length + 1 + String(image.height).length); return true; }
        files.created.push({ path: file.path, format, color: image.color, size: image.width });
        return true;
      },
      // a PNG read from its IHDR chunk, as ImageIO decodes it; anything else (a JPEG of these tests, a cut PNG) is null. A tEXt
      // chunk stands for a malformed ancillary chunk: ImageIO refuses the whole image (Error reading PNG metadata); color type
      // 3 is a palette (an IndexColorModel)
      read(stream) {
        const bytes = Buffer.from(stream.bytes);
        if (bytes.length < 33 || bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
        if (bytes.includes(Buffer.from('tEXt', 'latin1'))) {
          const cause = { getMessage: () => 'tEXt chunk length is not proper' };
          throw Object.assign(new Error('Error reading PNG metadata'), { javaException: { getMessage: () => 'Error reading PNG metadata', getCause: () => cause } });
        }
        return { getWidth: () => bytes.readUInt32BE(16), getHeight: () => bytes.readUInt32BE(20), getColorModel: () => bytes[25] === 3 ? new IndexColorModel() : {} };
      }
    } } },
    context: { httpServletRequest: { getHeader: () => null, getContextPath: () => '/convertigo' } }
  };
  vm.runInNewContext(read('js/nocode_forms.js'), context, { filename: 'nocode_forms.js' });
  vm.runInNewContext(read('js/nocode_publish.js'), context, { filename: 'nocode_publish.js' });
  return context.C8O;
}

function draftForm(extra = {}) {
  const C8O = sandbox(() => { throw new Error('no call expected'); }, { created: [], deleted: [] });
  const form = clone(C8O.nocodeForms.compile({ name: 'Inscription', pages: [{ name: 'Demande', fields: [{ type: 'text', name: 'nom', label: 'Nom' }] }] }).form);
  return Object.assign(form, { _id: DRAFT, _rev: '3-checked', c8o_view_type_drafts_form: true, creator: OWNER, '~c8oAcl': OWNER }, extra);
}

// The parts of APIV2_Publish (C8Oforms 2.2, js/publish_guard.js) the tool relies on: the editor check, pwa_required on
// a first publication without application metadata, the copy of the current revision (the rev it is given is ignored),
// the version and the access kept from the application document.
function harness(options = {}) {
  const state = { docs: {}, calls: [], publishes: [], reads: [], user: options.user || OWNER };
  const files = { created: [], deleted: [] };
  state.docs[DRAFT] = draftForm(options.draft);
  Object.assign(state.docs, clone(options.docs || {}));
  const transport = (sequence, params) => {
    state.calls.push(sequence);
    if (sequence === 'nocode_validate_token') return { document: { result: { authenticated: !options.authFail, user: state.user } } };
    if (sequence === 'APIV2_getDocument') {
      state.reads.push({ id: params.id, rev: params.rev });
      return { document: { res: state.docs[params.id] ? clone(state.docs[params.id]) : {} } };
    }
    if (sequence === 'APIV2_Publish') {
      const meta = JSON.parse(params.meta);
      state.publishes.push({ id: params.id, rev: params.rev, meta, file: params.file, fileDeleted: files.deleted.includes(params.file) });
      if (options.serverError) return { document: { error: { code: 'pwa_generation_failed', message: 'PWA generation failed' } } };
      if (options.refusal) return { document: { res: { error: options.refusal } } };
      if (options.onPublish) options.onPublish(state);
      const draft = state.docs[params.id];
      const publishedId = 'published_' + params.id;
      const pwaId = publishedId + '_pwa_document';
      if (!draft || draft.c8o_view_type_drafts_form !== true || draft['~c8oAcl'] !== state.user ||
          (meta.pwa && meta.pwa.originalFormId !== publishedId)) {
        return { document: { res: { error: 'unauthorized' } } };
      }
      if (meta.publishing === false) {
        // the screen that updates the progressive web app: its document only, no new version
        Object.assign(state.docs[pwaId], { name: meta.pwa.name, shortName: meta.pwa.shortName, themeColor: meta.pwa.themeColor, backgroundColor: meta.pwa.backgroundColor, notAnonymous: meta.pwa.notAnonymous });
        return { document: { res: '' } };
      }
      if (!state.docs[pwaId] && !meta.pwa) return { document: { res: { pwa_required: true } } };
      const before = state.docs[publishedId];
      const anonymous = meta.pwa ? meta.pwa.notAnonymous === false : state.docs[pwaId].notAnonymous === false;
      state.docs[publishedId] = {
        _id: publishedId, parentId: params.id, parentRev: draft._rev, '~c8oAcl': draft.creator, c8o_view_type_published_form: true,
        version: String(before ? Number(before.version) + 1 : 1), sharedAnonymous: anonymous, pwa_subPath: before && before.pwa_subPath
      };
      if (meta.pwa) {
        state.docs[pwaId] = { _id: pwaId, '~c8oAcl': draft.creator, notAnonymous: meta.pwa.notAnonymous, name: meta.pwa.name };
        state.docs[publishedId].pwa_subPath = 'pwas/' + publishedId + '/index.html';
      }
      // C8Oforms 2.4: who the publication reaches
      if (options.sharing) return { document: { res: { sharing: clone(options.sharing) } } };
      // An empty JSON object comes back from the XML response as an empty string.
      return { document: { res: '' } };
    }
    throw new Error('Unexpected requestable ' + sequence);
  };
  const C8O = sandbox(transport, files);
  const publish = (args = {}) => C8O.nocodePublish.publish(args.id === undefined ? DRAFT : args.id,
    Object.assign({ rev: '3-checked', confirm: true, token: 'unit-test-token-not-a-credential' }, args));
  const pwaUpdate = (args = {}) => C8O.nocodePublish.pwaUpdate(args.id === undefined ? DRAFT : args.id,
    Object.assign({ token: 'unit-test-token-not-a-credential' }, args));
  return { state, files, publish, pwaUpdate };
}

function republished(access) {
  return {
    ['published_' + DRAFT]: { _id: 'published_' + DRAFT, version: '4', sharedAnonymous: access === 'anonymous', '~c8oAcl': OWNER, pwa_subPath: 'pwas/published_' + DRAFT + '/index.html' },
    ['published_' + DRAFT + '_pwa_document']: { _id: 'published_' + DRAFT + '_pwa_document', notAnonymous: access !== 'anonymous', '~c8oAcl': OWNER }
  };
}

test('nothing reaches C8Oforms without the confirmation, the draft id, the revision or a known access', () => {
  for (const [args, status, code] of [
    [{ confirm: false }, 'confirmation_required', 'confirmation_required'],
    [{ confirm: undefined }, 'confirmation_required', 'confirmation_required'],
    [{ confirm: 'yes' }, 'confirmation_required', 'confirmation_required'],
    [{ id: '' }, 'invalid', 'missing_id'],
    [{ id: 'published_' + DRAFT }, 'invalid', 'published_id'],
    [{ rev: '' }, 'invalid', 'missing_revision'],
    [{ access: 'public' }, 'invalid', 'invalid_access']
  ]) {
    const h = harness();
    const result = h.publish(args);
    assert.equal(result.status, status, JSON.stringify(args));
    assert.equal(result.published, false);
    assert.equal(result.error.code, code);
    assert.deepEqual(h.state.calls, [], JSON.stringify(args));
  }
});

test('a token failure publishes nothing', () => {
  const h = harness({ authFail: true });
  const result = h.publish();
  assert.equal(result.status, 'auth_required');
  assert.equal(result.published, false);
  assert.ok(!h.state.calls.includes('APIV2_Publish'));
});

test('a draft saved after the checked revision is a conflict, not a publication', () => {
  const h = harness({ draft: { _rev: '4-newer' } });
  const result = h.publish();
  assert.equal(result.status, 'conflict');
  assert.equal(result.error.code, 'revision_changed');
  assert.equal(result.rev, '4-newer');
  assert.equal(h.state.reads[0].rev, '', 'the latest draft is read, not the checked revision');
  assert.ok(!h.state.calls.includes('APIV2_Publish'));
});

test('a document that is not a draft, or a draft with blocking issues, is not published', () => {
  const notDraft = harness({ draft: { c8o_view_type_drafts_form: undefined } });
  assert.equal(notDraft.publish().error.code, 'not_a_draft');
  assert.ok(!notDraft.state.calls.includes('APIV2_Publish'));
  const broken = draftForm();
  broken.formulaire.push(clone(broken.formulaire[0]));
  const h = harness({ draft: { formulaire: broken.formulaire } });
  const result = h.publish();
  assert.equal(result.status, 'invalid');
  assert.equal(result.error.code, 'form_invalid');
  assert.ok(result.validation.issues.some(issue => issue.code === 'duplicate_component_id'));
  assert.ok(!h.state.calls.includes('APIV2_Publish'));
});

test('a first publication creates the application for signed-in users and answers its link', () => {
  const h = harness();
  const result = h.publish();
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.equal(h.state.publishes.length, 2, 'Publish, then the application metadata C8Oforms asked for');
  assert.deepEqual(h.state.publishes[0].meta, { publishing: true });
  const second = h.state.publishes[1];
  assert.equal(second.rev, '3-checked');
  assert.equal(h.state.publishes[0].rev, '3-checked');
  assert.equal(second.meta.publishing, true);
  assert.equal(second.meta.pwa.notAnonymous, true);
  assert.equal(second.meta.pwa.originalFormId, 'published_' + DRAFT);
  assert.equal(second.meta.pwa.name, 'Inscription');
  assert.equal(second.meta.pwa.themeColor, '#0cbbe7');
  assert.equal(second.meta.pwa.originalThumbnail, undefined, 'an uploaded icon must never be written on the draft');
  // No custom thumbnail: a plain icon of the theme color, under a name C8Oforms accepts as an MCP upload.
  assert.deepEqual(second.meta.pwa.thumbnail, { fromVar: true, fromId: '', content_type: 'image/png' });
  assert.match(path.basename(second.file), /^c8o-nocode-thumbnail-\d+\.png$/);
  assert.equal(second.fileDeleted, false);
  assert.deepEqual(h.files.created.map(file => [file.format, file.color, file.size]), [['png', 0x0cbbe7, 512]]);
  assert.deepEqual(h.files.deleted, [second.file], 'the temporary icon is removed after the call');
  assert.deepEqual(Object.keys(result).slice(0, 4), ['status', 'published', 'id', 'rev']);
  assert.equal(result.published, true);
  assert.equal(result.publishedId, 'published_' + DRAFT);
  assert.equal(result.version, '1');
  assert.equal(result.firstPublication, true);
  assert.equal(result.access, 'authenticated');
  assert.equal(result.link, 'https://forms.example.invalid/convertigo/projects/C8Oforms/DisplayObjects/pwas/published_' + DRAFT + '/index.html');
});

test('anonymous access is set only when asked, on the first publication', () => {
  const h = harness();
  const result = h.publish({ access: 'anonymous' });
  assert.equal(result.status, 'ok');
  assert.equal(h.state.publishes[1].meta.pwa.notAnonymous, false);
  assert.equal(result.access, 'anonymous');
});

test('the application icon is the custom thumbnail of the draft, else its thumbnail color', () => {
  const custom = harness({ draft: { thumbnail: { enabled: true, index: 0, type: 'custom' }, _attachments: { thumbnail: { content_type: 'image/png', stub: true } } } });
  assert.equal(custom.publish().status, 'ok');
  assert.deepEqual(custom.state.publishes[1].meta.pwa.thumbnail, { fromVar: false, fromId: DRAFT, content_type: '' });
  assert.equal(custom.state.publishes[1].file, undefined);
  assert.deepEqual(custom.files.created, []);
  const missing = harness({ draft: { thumbnail: { enabled: true, index: 0, type: 'custom' } } });
  assert.equal(missing.publish().status, 'ok');
  assert.equal(missing.state.publishes[1].meta.pwa.thumbnail.fromVar, true, 'a custom thumbnail without attachment has nothing to copy');
  const color = harness({ draft: { thumbnail: { enabled: true, index: 0, type: 'color', color: '#2F6' } } });
  assert.equal(color.publish().status, 'ok');
  assert.equal(color.files.created[0].color, 0x22ff66);
});

test('a republication keeps the application and its access', () => {
  for (const access of ['authenticated', 'anonymous']) {
    const h = harness({ docs: republished(access) });
    const result = h.publish();
    assert.equal(result.status, 'ok');
    assert.equal(h.state.publishes.length, 1);
    assert.deepEqual(h.state.publishes[0].meta, { publishing: true });
    assert.equal(result.firstPublication, false);
    assert.equal(result.version, '5');
    assert.equal(result.access, access);
    assert.deepEqual(h.files.created, []);
    assert.equal(harness({ docs: republished(access) }).publish({ access }).status, 'ok', 'the current access may be repeated');
  }
});

test('publishing never changes the access of a published form', () => {
  const h = harness({ docs: republished('authenticated') });
  const result = h.publish({ access: 'anonymous' });
  assert.equal(result.status, 'refused');
  assert.equal(result.error.code, 'access_change_not_supported');
  assert.equal(result.access, 'authenticated');
  assert.match(result.error.message, /Share the application/);
  assert.ok(!h.state.calls.includes('APIV2_Publish'));
});

test('C8Oforms refusals and failures are answered as such, without retry', () => {
  const reader = harness({ draft: { '~c8oAcl': 'someone-else@example.invalid', creator: 'someone-else@example.invalid' } });
  const refused = reader.publish();
  assert.equal(refused.status, 'unauthorized');
  assert.equal(refused.published, false);
  assert.equal(reader.state.publishes.length, 1);
  const failing = harness({ serverError: true });
  const failed = failing.publish();
  assert.equal(failed.status, 'error');
  assert.equal(failed.error.code, 'publish_failed');
  assert.match(failed.error.message, /PWA generation failed/);
  assert.match(failed.error.message, /partly published/);
  assert.equal(failing.state.publishes.length, 1);
  const deleted = harness({ refusal: 'draft_not_found' });
  const gone = deleted.publish();
  assert.equal(gone.status, 'error');
  assert.equal(gone.error.code, 'draft_not_found');
  assert.equal(gone.published, false);
});

test('a save during the publication is reported: C8Oforms publishes the current revision', () => {
  const h = harness({ docs: republished('authenticated'), onPublish: state => { state.docs[DRAFT]._rev = '4-saved-meanwhile'; } });
  const result = h.publish();
  assert.equal(result.status, 'ok');
  assert.equal(result.publishedRev, '4-saved-meanwhile');
  assert.equal(result.warnings[0].code, 'newer_revision_published');
  const quiet = harness({ docs: republished('authenticated') }).publish();
  assert.equal(quiet.publishedRev, undefined);
  assert.equal(quiet.warnings, undefined);
});

test('a No Code token reaches nocode-form-publish, a guarded mutation listed in the No Code catalog', () => {
  const routerSource = read('js/mcp_endpoint_router.js');
  const start = routerSource.indexOf('  var toolNameRaw = paramsObject');
  const end = routerSource.indexOf('  if (mappingError) {', start);
  const context = {
    context: { httpServletRequest: { getHeader: () => 'nocode' } },
    C8O: { guidance: { warningForToolCall: () => '', stripToolArguments: args => args } },
    paramsObject: { name: 'nocode-form-publish', arguments: {} },
    mcpAuthentication: { kind: 'nocode' }
  };
  vm.runInNewContext(read('js/nocode_tool_policy.js'), context);
  vm.runInNewContext(read('js/gateway_tool_policy.js'), context);
  vm.runInNewContext(routerSource.slice(start, end), context);
  assert.equal(context.mappingError, null);
  assert.equal(context.targetSequence, 'tools_nocode_form_publish');
  const guidance = { include: () => {}, Packages: {}, java: { lang: { System: { getProperty: () => null } } } };
  vm.runInNewContext(read('js/guidance_version.js'), guidance);
  assert.equal(guidance.C8O.guidance.isGuardedTool('nocode-form-publish'), true);
});

test('the tool asks for the checked revision and the confirmation, and offers only the two accesses', () => {
  const schemaSource = read('js/schema_overrides.js');
  const start = schemaSource.indexOf('  function nocodeFormPublishInputSchema()');
  const end = schemaSource.indexOf('\n  }\n', start) + 4;
  const context = { nocodeFormsProjectProperty: () => ({ type: 'string' }), nocodeFormsTokenProperty: () => ({ type: 'string' }) };
  vm.runInNewContext(schemaSource.slice(start, end), context);
  const schema = clone(context.nocodeFormPublishInputSchema());
  assert.deepEqual(schema.required, ['id', 'rev', 'confirm']);
  assert.equal(schema.properties.confirm.type, 'boolean');
  assert.deepEqual(schema.properties.access.enum, ['authenticated', 'anonymous']);
  assert.equal(schema.additionalProperties, false);
  assert.match(schemaSource, /seq === "tools_nocode_form_publish"\) \{\n\s+return nocodeFormPublishInputSchema\(\);/);
  const sequence = read('_c8oProject/sequences/tools_nocode_form_publish.yaml');
  assert.match(sequence, /^accessibility: Private$/m);
  assert.match(sequence, /include\("js\/nocode_forms\.js"\);\n\s+include\("js\/nocode_publish\.js"\);/);
  assert.match(read('c8oProject.yaml'), /tools_nocode_form_publish \[sequences\.GenericSequence\]: 🗏 sequences\/tools_nocode_form_publish\.yaml/);
  const skill = read('resources/convertigo-nocode/SKILL.md');
  assert.match(skill, /^- `nocode-form-publish`$/m);
  assert.match(skill, /^## Publishing$/m);
  assert.match(skill, /Never publish on your own initiative/);
});

test('the answer tells who the publication reaches, and warns about the accounts that lost the access', () => {
  const sharing = {
    accounts: [{ who: 'C8Oreserved_editor@example.invalid', roles: ['edit', 'access'] }],
    gaining: [],
    losing: [{ who: 'C8Oreserved_stray@example.invalid', roles: ['access'] }],
    changed: [],
    firstPublication: false
  };
  const h = harness({ sharing });
  const result = h.publish();
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.deepEqual(clone(result.sharing), sharing);
  const warning = (result.warnings || []).find(item => item.code === 'access_removed');
  assert.ok(warning, JSON.stringify(result.warnings));
  assert.match(warning.message, /C8Oreserved_stray@example\.invalid/);
  // a C8Oforms without it: nothing more, as before
  const before = harness();
  const plain = before.publish();
  assert.equal(plain.sharing, undefined);
  assert.equal((plain.warnings || []).some(item => item.code === 'access_removed'), false);
});

// ---- nocode-form-pwa-update (tester feedback 2026-12-10-2 M2) ------------------------------------------------------

// A PNG of that size as ImageIO reads it (its signature and IHDR chunk; the fake ImageIO reads no more).
function png(width, height) {
  const bytes = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString('base64');
}

function installed(access, settings = {}) {
  const docs = republished(access);
  Object.assign(docs['published_' + DRAFT + '_pwa_document'], { name: 'Inscription', shortName: 'Inscr', themeColor: '#111111', backgroundColor: '#222222' }, settings);
  return docs;
}

test('pwa-update changes the settings given of the installed application, keeps the rest and its access, and publishes no version', () => {
  for (const access of ['authenticated', 'anonymous']) {
    const h = harness({ docs: installed(access) });
    const result = h.pwaUpdate({ shortName: 'Inscriptions', themeColor: '#0A7' });
    assert.equal(result.status, 'ok', JSON.stringify(result));
    assert.equal(result.updated, true);
    assert.equal(h.state.publishes.length, 1);
    const { meta, rev, file } = h.state.publishes[0];
    assert.equal(meta.publishing, false, 'no new version');
    assert.equal(rev, '');
    assert.ok(!file, 'no icon file');
    assert.deepEqual({ ...meta.pwa, querystr: undefined, queryStr: undefined }, {
      backgroundColor: '#222222', name: 'Inscription', notAnonymous: access !== 'anonymous', originalFormId: 'published_' + DRAFT,
      querystr: undefined, queryStr: undefined, shortName: 'Inscriptions', themeColor: '#00aa77', thumbnail: { fromVar: false, fromId: '', content_type: '' }
    });
    assert.ok(!('originalThumbnail' in meta.pwa), 'the thumbnail of the form is never sent');
    assert.equal(h.state.docs['published_' + DRAFT].version, '4', 'the published version stays');
    assert.deepEqual(clone(result.application), { name: 'Inscription', shortName: 'Inscriptions', themeColor: '#00aa77', backgroundColor: '#222222', icon: 'unchanged', access });
    assert.match(result.link, /published_form-draft-1/);
    assert.equal(result.warnings, undefined);
  }
});

// test-nocode 11/12: { name: "Vérif b62" } on an application named "Vérif b62 09h29" left "Vérif b62 09h29" under the
// icon; the agent saw it in the answer, called again with shortName, then a third time with the same settings.
test('pwa-update: a short name that was the name follows a new name; one set apart stays, and the answer says which and how to change it', () => {
  const same = harness({ docs: installed('authenticated', { name: 'Vérif b62 09h29', shortName: 'Vérif b62 09h29' }) });
  const followed = same.pwaUpdate({ name: 'Vérif b62', themeColor: '#2E7D32' });
  assert.equal(followed.status, 'ok', JSON.stringify(followed));
  assert.equal(same.state.publishes.length, 1, 'one call');
  assert.deepEqual([same.state.publishes[0].meta.pwa.name, same.state.publishes[0].meta.pwa.shortName], ['Vérif b62', 'Vérif b62']);
  assert.deepEqual([followed.application.name, followed.application.shortName], ['Vérif b62', 'Vérif b62']);
  assert.deepEqual(clone(followed.notes).map(n => n.code), ['short_name_follows_name']);
  assert.match(followed.notes[0].message, /Give shortName to set another one/);

  // an application whose document never held a short name (a first publication): the same
  const bare = harness({ docs: republished('authenticated') });
  bare.state.docs['published_' + DRAFT + '_pwa_document'].name = 'Inscription';
  assert.equal(bare.pwaUpdate({ name: 'Inscriptions 2027' }).application.shortName, 'Inscriptions 2027');

  // a short name set apart from the name stays; the answer says it and how to change it
  const apart = harness({ docs: installed('authenticated') });
  const kept = apart.pwaUpdate({ name: 'Inscriptions' });
  assert.deepEqual([apart.state.publishes[0].meta.pwa.name, apart.state.publishes[0].meta.pwa.shortName], ['Inscriptions', 'Inscr']);
  assert.deepEqual(clone(kept.notes).map(n => n.code), ['short_name_kept']);
  assert.match(kept.notes[0].message, /^shortName \(the label under the icon\) stays "Inscr": it was set apart from the name\. Call again with shortName alone to change it/);

  // a new name too long for a short name: the short name stays, with the reason
  const long = harness({ docs: installed('authenticated', { name: 'Inscription', shortName: 'Inscription' }) });
  const tooLong = long.pwaUpdate({ name: 'Inscriptions aux activités de l’été 2027' });
  assert.equal(long.state.publishes[0].meta.pwa.shortName, 'Inscription');
  assert.match(tooLong.notes[0].message, /stays "Inscription": the new name has 40 characters and a short name 30 at most\./);

  // both given, or no name: no note, as before
  const both = harness({ docs: installed('authenticated', { name: 'A', shortName: 'A' }) });
  const explicit = both.pwaUpdate({ name: 'Bibliothèque', shortName: 'Biblio' });
  assert.equal(explicit.notes, undefined);
  assert.deepEqual([both.state.publishes[0].meta.pwa.name, both.state.publishes[0].meta.pwa.shortName], ['Bibliothèque', 'Biblio']);
  assert.equal(harness({ docs: installed('authenticated') }).pwaUpdate({ backgroundColor: '#ffffff' }).notes, undefined);
});

test('pwa-update sends nothing when the installed application already has the settings given, and says so', () => {
  const h = harness({ docs: installed('anonymous', { name: 'Vérif b62', shortName: 'Vérif b62', themeColor: '#2e7d32' }) });
  for (const args of [{ shortName: 'Vérif b62' }, { name: 'Vérif b62', themeColor: '#2E7D32' }, { backgroundColor: '#222222' }]) {
    const again = h.pwaUpdate(args);
    assert.deepEqual([again.status, again.updated, again.unchanged], ['ok', false, true], JSON.stringify(args));
    assert.match(again.next, /already has these settings: nothing was sent, do not call again with them/);
    assert.deepEqual(clone(again.application), { name: 'Vérif b62', shortName: 'Vérif b62', themeColor: '#2e7d32', backgroundColor: '#222222', icon: 'unchanged', access: 'anonymous' });
    assert.match(again.link, /published_form-draft-1/);
  }
  assert.equal(h.state.publishes.length, 0);
  // one setting that differs, or an icon, is an update
  assert.equal(h.pwaUpdate({ name: 'Vérif b62', themeColor: '#2E7D33' }).updated, true);
  assert.equal(h.pwaUpdate({ iconColor: '#336699' }).updated, true);
  assert.equal(h.state.publishes.length, 2);
  // the tool says it in its description, and that it needs no read of the form first
  const sequence = read('_c8oProject/sequences/tools_nocode_form_pwa_update.yaml');
  assert.match(sequence, /A name given without shortName: a short name that was the same as the name takes the new name too, one set apart stays, and notes says which/);
  assert.match(sequence, /the id of the form is enough, no nocode-form-get before it/);
});

test('pwa-update checks that the icon is a PNG or JPEG image of a fitting size, then sends it as the file of the screen', () => {
  const h = harness({ docs: installed('authenticated') });
  const square = h.pwaUpdate({ icon: png(512, 512) });
  assert.equal(square.status, 'ok', JSON.stringify(square));
  const sent = h.state.publishes[0];
  assert.match(sent.file, /\/c8o-nocode-thumbnail-\d+\.png$/, 'a file name C8Oforms takes as an MCP upload');
  assert.deepEqual(sent.meta.pwa.thumbnail, { fromVar: true, fromId: '', content_type: 'image/png' });
  assert.deepEqual(h.files.written.map(w => w.path), [sent.file]);
  assert.equal(h.files.written[0].bytes.toString('base64'), png(512, 512), 'the image as given');
  assert.ok(h.files.deleted.includes(sent.file), 'the file is deleted after the call');
  assert.equal(square.application.icon, 'image/png, 512 x 512');
  assert.equal(square.warnings, undefined);
  // a data URL, or { base64, contentType }; a small or not square image is taken with warnings
  const wide = h.pwaUpdate({ icon: 'data:image/png;base64,' + png(300, 200) });
  assert.equal(wide.status, 'ok', JSON.stringify(wide));
  assert.deepEqual(clone(wide.warnings).map(w => w.code), ['icon_not_square', 'icon_small']);
  assert.equal(h.pwaUpdate({ icon: JSON.stringify({ base64: png(256, 256), contentType: 'image/png' }) }).status, 'ok');
  // an icon of one color, as the screen draws it
  const color = h.pwaUpdate({ iconColor: '#336699' });
  assert.equal(color.status, 'ok', JSON.stringify(color));
  assert.equal(h.state.publishes.at(-1).meta.pwa.thumbnail.fromVar, true);
  assert.equal(color.application.icon, 'one color, #336699');
  // refused before anything reaches C8Oforms
  const calls = h.state.publishes.length;
  const refusals = [
    [{ icon: Buffer.from('hello, not an image').toString('base64') }, /not a PNG nor a JPEG image/],
    [{ icon: 'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64') }, /not a PNG nor a JPEG image \(its first bytes say so, whatever its type image\/png says\)/],
    [{ icon: png(20, 20) }, /is 20 x 20 pixels: each side is 48 to 4096 pixels/],
    [{ icon: png(5000, 512) }, /is 5000 x 512 pixels/],
    [{ icon: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64') }, /could not be read as an image/],
    [{ icon: 'not base64 !' }, /icon is an image in base64/],
    [{ icon: 'A'.repeat(3 * 1024 * 1024) }, /over 2 MB/],
    [{ icon: png(512, 512), iconColor: '#000' }, /give icon or iconColor, not both/],
    [{ themeColor: 'blue' }, /themeColor is a color #RRGGBB or #RGB, not "blue"/],
    [{ name: 'x'.repeat(46) }, /name has 45 characters at most/],
    [{ shortName: 'x'.repeat(31) }, /shortName has 30 characters at most/]
  ];
  for (const [args, message] of refusals) {
    const refused = h.pwaUpdate(args);
    assert.equal(refused.status, 'invalid', JSON.stringify(args).slice(0, 80));
    assert.equal(refused.error.code, 'invalid_pwa_settings');
    assert.match(refused.error.message, /^Nothing was changed: /);
    assert.match(refused.error.message, message);
    assert.equal(refused.updated, false);
  }
  assert.equal(h.state.publishes.length, calls, 'nothing reached C8Oforms');
});

// Tester feedback 2026-12-15-2 B1: a valid PNG with a palette was refused as the icon (« could not be read as an image ») while
// the same image was taken as the thumbnail. A PNG with a palette is sent in true colors; a PNG whose ancillary chunk ImageIO
// refuses is read again with its critical chunks; a refusal says why.
function pngChunks(width, height, colorType, extra = []) {
  const zlib = require('node:zlib');
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = colorType;
  const parts = [chunk('IHDR', ihdr)];
  if (colorType === 3) { parts.push(chunk('PLTE', Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255]))); }
  extra.forEach(([type, data]) => parts.push(chunk(type, Buffer.from(data, 'latin1'))));
  parts.push(chunk('IDAT', zlib.deflateSync(Buffer.alloc(height * (width + 1)))), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])].concat(parts));
}

test('pwa-update takes a PNG with a palette, and a PNG whose extra chunk ImageIO refuses, as the icon', () => {
  const h = harness({ docs: installed('authenticated') });
  const palette = h.pwaUpdate({ icon: pngChunks(480, 480, 3).toString('base64') });
  assert.equal(palette.status, 'ok', JSON.stringify(palette));
  assert.equal(palette.application.icon, 'image/png, 480 x 480');
  assert.deepEqual(clone(palette.warnings).map(w => w.code), ['icon_small', 'icon_converted']);
  assert.match(palette.warnings[1].message, /^The icon is a PNG with a palette \(indexed colors\): it was sent as a PNG in true colors with its transparency \(RGBA\), the same picture\.$/);
  assert.equal(h.files.written.at(-1).bytes.toString('latin1'), 'RGBA-PNG 480x480', 'the image in true colors is sent');
  // a PNG in true colors is sent as given
  const rgb = pngChunks(512, 512, 2);
  assert.equal(h.pwaUpdate({ icon: rgb.toString('base64') }).warnings, undefined);
  assert.ok(h.files.written.at(-1).bytes.equals(rgb));
  // a malformed ancillary chunk: read again without it
  const extra = h.pwaUpdate({ icon: pngChunks(512, 512, 3, [['tEXt', 'nonull']]).toString('base64') });
  assert.equal(extra.status, 'ok', JSON.stringify(extra));
  assert.match(clone(extra.warnings).find(w => w.code === 'icon_converted').message, /^The icon is a PNG whose extra data could not be read/);
  // a PNG cut before its end: refused with the reason ImageIO gives
  const cut = pngChunks(512, 512, 3, [['tEXt', 'nonull']]);
  const refused = h.pwaUpdate({ icon: cut.subarray(0, cut.length - 30).toString('base64') });
  assert.equal(refused.status, 'invalid');
  assert.match(refused.error.message, /The icon could not be read as an image \(tEXt chunk length is not proper\): give a valid PNG or JPEG image \(a PNG with a palette, in true colors or in grays, with or without transparency, is read\)\./);
});

test('pwa-update needs a published form and the rights of the screen, and says what C8Oforms answered', () => {
  assert.equal(harness({ docs: installed('authenticated') }).pwaUpdate({}).error.code, 'nothing_to_update');
  assert.equal(harness({ docs: installed('authenticated') }).pwaUpdate({ id: 'published_' + DRAFT, name: 'x' }).error.code, 'published_id');
  const draftOnly = harness();
  const unpublished = draftOnly.pwaUpdate({ name: 'Inscriptions' });
  assert.equal(unpublished.error.code, 'not_published');
  assert.equal(draftOnly.state.publishes.length, 0);
  // another account: C8Oforms refuses as the screen would
  const other = harness({ docs: installed('authenticated'), user: 'other@example.invalid', draft: { '~c8oAcl': 'other@example.invalid' } });
  other.state.user = 'stranger@example.invalid';
  const refused = other.pwaUpdate({ name: 'Inscriptions' });
  assert.equal(refused.status, 'unauthorized', JSON.stringify(refused));
  assert.match(refused.error.message, /only the owner of the form or an editor with the publication right/);
  const failed = harness({ docs: installed('authenticated'), serverError: true }).pwaUpdate({ icon: png(512, 512) });
  assert.equal(failed.error.code, 'pwa_update_failed');
  assert.match(failed.error.message, /Do not retry/);
  assert.equal(harness({ docs: installed('authenticated'), refusal: 'pwa_generation_failed' }).pwaUpdate({ name: 'x' }).error.code, 'pwa_update_refused');
  assert.equal(harness({ docs: installed('authenticated'), authFail: true }).pwaUpdate({ name: 'x' }).updated, false);
  // the main color of the application is the theme color an installed application shows
  const themed = harness({ docs: installed('authenticated'), draft: { config: { theme: { color: '#d81b60' } } } });
  const warned = themed.pwaUpdate({ themeColor: '#0055aa' });
  assert.equal(warned.status, 'ok', JSON.stringify(warned));
  assert.deepEqual(clone(warned.warnings).map(w => w.code), ['theme_color_of_application']);
  assert.match(warned.warnings[0].message, /#d81b60/);
});

test('pwa-update is a No Code write held by the confirmation of changes, run as a write job', () => {
  const sequence = read('_c8oProject/sequences/tools_nocode_form_pwa_update.yaml');
  assert.match(sequence, /^accessibility: Private$/m);
  assert.match(read('c8oProject.yaml'), /tools_nocode_form_pwa_update \[sequences\.GenericSequence\]: 🗏 sequences\/tools_nocode_form_pwa_update\.yaml/);
  for (const name of ['icon', 'iconColor', 'name', 'shortName', 'themeColor', 'backgroundColor', 'pwaId']) {
    assert.match(sequence, new RegExp('^↓' + name + ' \\[variables\\.RequestableVariable-\\d+\\]', 'm'), name);
  }
  assert.match(read('js/nocode_form_write_job.js'), /C8O\.nocodePublish\.pwaUpdate\(/);
  const context = { C8O: {} };
  vm.runInNewContext(read('js/nocode_tool_policy.js'), context);
  assert.equal(context.C8O.nocodeToolPolicy.allows('tools_nocode_form_pwa_update'), true);
  const skill = read('resources/convertigo-nocode/SKILL.md');
  assert.match(skill, /^- `nocode-form-pwa-update`$/m);
  assert.match(read('resources/convertigo-nocode/publishing.md'), /`nocode-form-pwa-update` changes the installed application of a published form/);
});
