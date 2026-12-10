// nocode-app-create on a C8Oforms that serves the theme of the application (contract v93), the header a page draws
// (v94) and the styles of the product with the text classes of the theme (v95): the application takes the theme of its
// preset and brand color, every page a header, every surface and button a style of the product, every text a class of
// the theme; no color, size, weight or spacing written by hand. On an older C8Oforms the output of before is kept.
// Run with C8OFORMS_PROJECT_ROOT pointing at a C8Oforms export (origin/NGX) that has the theme model; without it the
// themed tests are skipped.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { formsEngine } = require('../helpers/c8oforms_contract.cjs');

const root = path.resolve(__dirname, '../..');
const formsRoot = process.env.C8OFORMS_PROJECT_ROOT || path.resolve(root, '../C8oForms');
const source = fs.readFileSync(path.join(root, 'js/nocode_forms.js'), 'utf8');
const clone = x => JSON.parse(JSON.stringify(x));
// the keys the generator gives of a theme (the compiler fills the others from the preset)
const given = theme => ({ preset: theme.preset, color: theme.color, radius: theme.radius, density: theme.density });

// js/nocode_forms.js with js/nocode_baserow.js, js/nocode_app_design.js and js/nocode_app.js in one context, the No Code
// form contract of the C8Oforms export answering NoCode_Contract and NoCode_Form (as validate_nocode_generation.cjs).
function c8o() {
  const forms = formsEngine(formsRoot);
  const transport = (sequence, params) => forms.handles(sequence) ? forms.sequence(sequence, params) : undefined;
  class File {
    constructor(parent, child) { this.path = child ? path.join(String(parent), child) : String(parent); }
    isFile() { return fs.statSync(this.path).isFile(); }
    getAbsolutePath() { return this.path; }
  }
  const empty = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : empty });
  class HashMap {
    constructor() { this.values = {}; }
    put(key, value) { this.values[key] = value; }
  }
  class InternalRequester {
    constructor(params) { this.params = params.values; }
    processRequest() {
      const response = transport(this.params.__sequence, this.params);
      return { getDocumentElement: () => response };
    }
    getContext() { return {}; }
  }
  const engine = { theApp: { databaseObjectsManager: { getOriginalProjectByName: () => forms.project() }, contextManager: { remove() {} } } };
  const packages = new Proxy(empty, { get: (_, key) => {
    if (key === 'java') return { io: { File }, util: { HashMap, Base64: empty } };
    if (key === 'com') return { twinsoft: { convertigo: { engine: { Engine: engine, requesters: { InternalRequester, InternalHttpServletRequest: class {} }, util: { XMLUtils: { XmlToJson: response => JSON.stringify(response) } }, enums: empty } } } };
    if (key === 'org') return { apache: { commons: { io: { FileUtils: { readFileToString: file => fs.readFileSync(file.path, 'utf8') } } } } };
    return empty;
  } });
  const sandbox = { Packages: packages, java: { util: { UUID: { randomUUID: () => require('node:crypto').randomUUID() } }, lang: { System: { currentTimeMillis: () => 1800000000000 }, String, reflect: { Array: { newInstance: () => [] } } } } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'nocode_forms.js' });
  ['js/nocode_baserow.js', 'js/nocode_app_design.js', 'js/nocode_app.js'].forEach(file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file }));
  return sandbox.C8O;
}

// The application planned and compiled, nothing written: no table yet in an empty workspace. features: what the served
// contract writes, as C8O.nocodeForms.servedFeatures answers it; left out, read from the contract of the export.
function planApp(spec, features) {
  const C8O = c8o();
  Object.assign(C8O.nocodeBaserow, {
    catalogList: () => ({ status: 'ok', authentication: { authenticated: true, user: 'person@example.invalid' }, workspaces: [{ id: 10, name: 'Team', bases: [] }] }),
    tableFields: () => ({ bearer: 'JWT test', fields: [] }),
    schemaApply: o => ({ status: 'ok', schema: clone(o.schema), actions: o.schema.tables.map(t => ({ type: 'create_table', table: t.name })), created: {} })
  });
  if (features) C8O.nocodeForms.servedFeatures = () => features;
  let compiled = null;
  const compile = C8O.nocodeForms.compile;
  C8O.nocodeForms.compile = (reduced, o) => (compiled = compile(reduced, o));
  const result = C8O.nocodeApp.create({ mode: 'plan', ...spec }, { token: 't' });
  return { result: clone(result), form: compiled && clone(compiled.form), validation: compiled && clone(compiled.validation) };
}

const interventions = (theme = 'fresh') => ({ name: 'Suivi des interventions', language: 'fr', description: 'Interventions des techniciens sur le terrain', theme,
  entities: [{ name: 'intervention', feminine: true, table: 'Interventions', fields: [
    { name: 'Client', required: true }, { name: 'Technicien', required: true }, { name: 'Date', type: 'date', default: 'today' },
    { name: 'Durée', type: 'number', decimals: 1 }, { name: 'Montant', type: 'number', decimals: 2 },
    { name: 'Statut', type: 'single_select', options: ['Planifiée', 'En cours', 'Terminée', 'Annulée'] }, { name: 'Commentaire', type: 'long_text' }],
    screens: { list: { search: ['Client'], filters: ['Statut'] }, form: true, detail: true, dashboard: true } }] });

const served = (() => { try { return clone(c8o().nocodeForms.servedFeatures({ token: 't' })); } catch (_none) { return {}; } })();
const hasTheme = served.theme === true && served.pageHeader === true && Array.isArray(served.productStyles) && served.productStyles.includes('c8o:panel');
const themedTest = hasTheme ? test : test.skip;
const OLD = { columnFormats: true };
// what the tool already filters for the agent, and a table the plan has not created yet
const TOOL_CHECKED = ['baserow_identity_pending_creation', 'context_expression_runtime_check'];

function every(form, fn) {
  const out = [];
  form.formulaire.forEach(item => out.push(...[].concat(fn(item) || [])));
  return out;
}
// the HTML of the descriptions and of the card templates of a form
function htmlOf(form) {
  return every(form, item => [item.config && item.config.html, item.config && item.config.galleryTemplate && item.config.galleryTemplate.str].filter(Boolean));
}

themedTest('servedFeatures reads the theme, the page header and the styles of the product from the served contract', () => {
  assert.equal(served.theme, true);
  assert.equal(served.pageHeader, true);
  for (const id of ['c8o:banner', 'c8o:panel', 'c8o:section', 'c8o:button', 'c8o:button-outline', 'c8o:button-subtle']) {
    assert.ok(served.productStyles.includes(id), id);
  }
});

themedTest('nocode-app-create: the theme of the application, a header on every page, the styles of the product', () => {
  const { result, form, validation } = planApp(interventions('fresh'));
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.ok(validation.issues.every(i => i.code === 'missing_baserow_table'), JSON.stringify(validation.issues));
  assert.deepEqual(validation.warnings.filter(w => !TOOL_CHECKED.includes(w.code)).map(w => w.code + ' ' + w.path), [], 'no design warning');
  // the theme of its preset (fresh: emerald), its main color, radius and density, the fonts and status colors of the
  // preset filled by the compiler; no color of the bar or style sheet
  assert.deepEqual(given(form.config.theme), { preset: 'emerald', color: '#0F766E', radius: 'md', density: 'normal' });
  assert.equal(form.config.theme.headingFont, 'nunito-sans');
  assert.equal(form.themeColor, undefined);
  assert.equal(form.styleSheet || '', '');
  assert.deepEqual(form.config.styles.map(s => s.id), ['st_readonly'], 'only the value shown is a named style');
  // a header on every page: a banner on the home page, the title of the others under the name of the application
  const headers = Object.fromEntries(form.pages.map(page => [page.name, clone(page.header)]));
  assert.deepEqual(headers['Accueil'], { title: 'Suivi des interventions', text: 'Interventions des techniciens sur le terrain', style: 'c8o:banner' });
  for (const name of ['Interventions', 'Intervention', 'Nouvelle intervention', 'Tableau de bord']) {
    assert.equal(headers[name].eyebrow, 'Suivi des interventions', name);
    assert.equal(headers[name].title, name);
    assert.equal(headers[name].style, 'title');
  }
  assert.ok(!form.formulaire.some(item => /^header_|^home_hero$/.test(item.name)), 'no description draws a header');
  // the surfaces and the buttons take the styles of the product, the fields of the detail its value shown
  const styles = every(form, item => item.config && item.config.style ? [item.type + ' ' + item.config.style] : []);
  const ids = new Set(styles.map(s => s.split(' ')[1]));
  assert.ok([...ids].every(id => /^c8o:/.test(id) || id === 'st_readonly'), [...ids].join(', '));
  for (const id of ['c8o:section', 'c8o:panel', 'c8o:button', 'c8o:button-outline']) assert.ok(ids.has(id), id);
  const buttons = form.formulaire.filter(item => item.type === 'button');
  assert.ok(buttons.length > 5);
  assert.ok(buttons.every(b => /^c8o:button/.test(b.config.style)), 'every button has a button style of the product');
  // no color written by hand on a box, no size, weight, font, color or spacing written in the HTML: the classes of the theme
  const hex = /#[0-9a-f]{3,8}\b/i;
  const boxes = every(form, item => [item.config && item.config.boxStyle, item.config && item.config.componentBoxStyle].filter(Boolean).map(b => JSON.stringify(b)));
  assert.deepEqual(boxes.filter(b => hex.test(b)), [], 'no hex in a box style');
  const html = htmlOf(form);
  assert.ok(html.length >= 8);
  const handWritten = html.filter(text => /style="[^"]*(font|color|margin|padding|gap|size|weight)/i.test(text));
  assert.deepEqual(handWritten, [], 'the texts take the classes of the theme');
  assert.ok(html.some(text => text.includes('class="c8o-figure"')) && html.some(text => text.includes('class="c8o-muted"')));
});

themedTest('nocode-app-create: the brand color of the user is the main color of the theme', () => {
  const { form, validation } = planApp({ ...interventions({ preset: 'clean', primary: '#B4235A' }), name: 'Notes de frais' });
  assert.deepEqual(given(form.config.theme), { preset: 'classic', color: '#B4235A', radius: 'md', density: 'normal' });
  assert.deepEqual(validation.warnings.filter(w => !TOOL_CHECKED.includes(w.code)).map(w => w.code), []);
  const dense = planApp(interventions('dense')).form;
  assert.deepEqual(given(dense.config.theme), { preset: 'slate', color: '#0B7285', radius: 'sm', density: 'compact' });
});

themedTest('nocode-app-create: the dashboard on the theme: key figures, an empty state and cards drawn by the classes of the theme', () => {
  const { form } = planApp(interventions('warm'));
  const byName = name => form.formulaire.find(item => item.name === name);
  const kpis = byName('intervention_kpis');
  // the indicator tile of the product (bench 10/12: a c8o-note left white bands in its card)
  // in blocks: the margins of the paragraphs of a card list go over those of the text classes (bench, 2.4.0-beta19)
  assert.equal(kpis.config.galleryTemplate.str, '<div class="c8o-eyebrow">{{value: Label}}</div><div class="c8o-figure">{{value: Value}}</div><div class="c8o-muted">{{value: Hint}}</div>');
  assert.equal(kpis.config.cardBorderColor, undefined, 'the cards take the border of the theme');
  // the panels and cards side by side keep a gutter (the styles of the product have no margin)
  const rowItems = form.formulaire.filter(item => item.type === 'chart');
  assert.ok(rowItems.length >= 2, 'two charts in a row');
  assert.ok(rowItems.every(chart => chart.config.style === 'c8o:panel'));
  for (const chart of rowItems) assert.equal(chart.config.boxStyle && chart.config.boxStyle.margin, '8px', chart.name);
  const empty = byName('intervention_board_empty');
  assert.equal(empty.config.style, 'c8o:panel');
  assert.match(byName('intervention_board_empty_text').config.html, /<p class="c8o-figure">0<\/p><h3 class="c8o-title">Aucune intervention pour l'instant<\/h3>/);
  const group = byName('intervention_breakdown').config.galleryTemplate.str;
  assert.match(group, /<span class="c8o-title">\{\{value: count\}\}<\/span>/);
  // the total of the group as one line that wraps in a narrow card (bench: two flex items squeezed the value on a phone)
  assert.match(group, /<div class="c8o-muted">Durée <b>\{\{value: sum_Durée\}\}<\/b><\/div>$/);
});

test('nocode-app-create: a C8Oforms without the theme model keeps the colors and named styles of before', () => {
  for (const features of [OLD, { ...OLD, theme: true }, { ...OLD, theme: true, pageHeader: true, productStyles: ['c8o:panel'] }]) {
    const { result, form } = planApp(interventions('fresh'), features);
    assert.equal(result.status, 'ok', JSON.stringify(result));
    assert.equal(form.config.theme, undefined, JSON.stringify(features));
    assert.ok(form.pages.every(page => page.header == null || page.header.style == null), 'no header of the page model');
    assert.ok(form.formulaire.some(item => item.name === 'home_hero'));
    assert.ok(form.config.styles.some(s => s.id === 'st_section'));
    assert.ok(!JSON.stringify(form.formulaire).includes('c8o:'), 'no style of the product');
  }
});
