/*
 * nocode-app-create for lib_ConvertigoMCP: a Baserow application of C8Oforms from a short business spec, the No Code
 * counterpart of upsert-crud. An agent rebuilt the same patterns piece by piece in each conversation (3 to 7.5 minutes
 * and 30 to 64 tool calls for a data application on test-nocode, most of them reading contract sections and writing
 * the native Baserow encodings). This tool plans and applies the tables with C8O.nocodeBaserow.schemaApply, reads
 * their columns, writes the reduced form JSON of the proven patterns with the Baserow shorthand of the compiler
 * (source, saveTo, { field } references) and creates it with C8O.nocodeForms.create.
 * Requires js/nocode_forms.js and js/nocode_baserow.js.
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeApp = C8O.nocodeApp || {};

// The look of the applications (themes, named styles, tones), loaded with this file: a creation may run in a thread of its
// own (js/nocode_form_write_job.js).
if (typeof C8O.nocodeAppDesign === "undefined" && typeof include === "function") {
  include("js/nocode_app_design.js");
}

(function () {
  // The names of No Code Studio in its five languages (js/nocode_ui_labels.js, usage feedback M44): an English name in
  // a message, its labels in uiLabels for the agent to say the user's one.
  function noCodeUiLabels(answer, ids) {
    try {
      if (typeof C8O.nocodeUiLabels === "undefined" || typeof C8O.nocodeUiLabels.withLabels !== "function") {
        include("js/nocode_ui_labels.js");
      }
      return C8O.nocodeUiLabels.withLabels(answer, ids);
    } catch (_noLabels) {
      return answer;
    }
  }

  var FIELD_TYPES = ["text", "long_text", "number", "date", "boolean", "single_select", "email", "phone_number", "url", "link_row", "rating"];
  var FIELD_TYPE_ALIASES = { string: "text", textarea: "long_text", integer: "number", decimal: "number", amount: "number", datetime: "date", select: "single_select", choice: "single_select", checkbox: "boolean", bool: "boolean", phone: "phone_number", tel: "phone_number", link: "link_row", relation: "link_row" };
  // Computed or managed by Baserow: shown in lists and details, never entered.
  var READ_ONLY_TYPES = ["formula", "lookup", "rollup", "count", "created_on", "created_by", "last_modified", "last_modified_by", "autonumber", "uuid"];
  // What lib_BaseRow.forms_AddRow writes from an input of the same name. A boolean is entered with a Oui/Non radio and
  // written by a hidden field of the column's name (booleanInput).
  var ENTERED_TYPES = ["text", "long_text", "number", "date", "single_select", "email", "phone_number", "url", "rating", "link_row", "boolean"];
  var SCREENS = ["list", "form", "detail", "dashboard"];
  var AGGREGATIONS = ["count", "sum", "avg", "min", "max"];
  var NUMERIC_TYPES = ["number", "rating", "count", "rollup", "autonumber"];
  var PAGE_ICONS = { home: "home", list: "list", form: "add", detail: "document-text", dashboard: "stats-chart" };
  var LIST_COLUMN_LIMIT = 5;
  // A choice list fed by the options of a column (formssource_GetFieldValues) submits the id of the option: the
  // viewer sent "12779" for Haute on test-nocode, which contains never matches. An empty search keeps every row (a
  // contains condition is dropped while its value is empty). An equality is not: since C8Oforms contract v107 an equality
  // on a field written without ifEmpty reads no row while the field is empty (a list created with two choice filters
  // opened empty on a table holding rows, usage feedback 10/12). A filter of the search bar is optional: it is written
  // ifEmpty "ignore" (optionalFilter) when the contract served knows ifEmpty, and as before for an older contract, which
  // drops every empty condition.
  var CHOICE_FILTER_OPERATOR = "single_select_equal";
  var OPTIONAL_FILTER_IF_EMPTY = "ignore";
  // A condition of a list on a field of its search bar, that the user may leave empty: every row while it is empty.
  function optionalFilter(condition, features) {
    if (features && features.filterIfEmpty === true) { condition.ifEmpty = OPTIONAL_FILTER_IF_EMPTY; }
    return condition;
  }
  var SEARCH_OPERATOR = "contains";
  var KPI_OPERATORS = ["count", "sum", "avg", "min", "max"];
  var KPI_LIMIT = 4;
  // A block that draws nothing around its content: an action group, a row of cards, a card list of KPI.
  var BARE_BLOCK = { margin: "0 0 16px 0", padding: "0", border: "0", backgroundColor: "transparent" };
  // The row of cards that line up with the blocks above and below (styleRendering.cardsInLayout): the cards carry an 8px
  // margin, the row takes it back.
  var CARD_ROW = { margin: "0 -8px 16px -8px", padding: "0", border: "0", backgroundColor: "transparent" };

  // The look of the application: js/nocode_app_design.js (themes, named styles, tones of the choice values).
  function design() {
    if (typeof C8O.nocodeAppDesign === "undefined" || typeof C8O.nocodeAppDesign.tokens !== "function") {
      include("js/nocode_app_design.js");
    }
    return C8O.nocodeAppDesign;
  }

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  function ensureArray(value) {
    if (Array.isArray(value)) { return value; }
    if (value == null) { return []; }
    return [value];
  }

  function hasOwn(value, key) {
    return value != null && Object.prototype.hasOwnProperty.call(value, key);
  }

  function capitalize(text) {
    var value = trimmed(text);
    return value.length ? value.charAt(0).toUpperCase() + value.substring(1) : value;
  }

  function lowerFirst(text) {
    var value = trimmed(text);
    // Keep acronyms (ID, TVA) as they are.
    return value.length > 1 && value.charAt(1) === value.charAt(1).toLowerCase() ? value.charAt(0).toLowerCase() + value.substring(1) : value;
  }

  var ACCENTS = { "à": "a", "â": "a", "ä": "a", "á": "a", "ç": "c", "é": "e", "è": "e", "ê": "e", "ë": "e", "î": "i", "ï": "i", "í": "i", "ô": "o", "ö": "o", "ó": "o", "ù": "u", "û": "u", "ü": "u", "ú": "u", "ÿ": "y", "ñ": "n", "œ": "oe", "æ": "ae" };
  function slug(text) {
    var value = trimmed(text).toLowerCase().replace(/[^\u0000-\u007f]/g, function (c) { return hasOwn(ACCENTS, c) ? ACCENTS[c] : "_"; });
    value = value.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return value.length ? value : "item";
  }

  function fail(path, message) {
    throw { specError: true, path: path, message: message };
  }

  // ---- Texts -------------------------------------------------------------------------------------------------------

  var VOWEL = /^[aeiouyhàâäéèêëîïôöùûü]/i;
  function frenchArticle(word, feminine) { return VOWEL.test(word) ? "l'" : (feminine ? "la " : "le "); }

  function entityTexts(language, entity, multiple) {
    var one = trimmed(entity.name);
    var many = trimmed(entity.plural);
    var fem = entity.feminine === true;
    if (language === "fr") {
      var newTitle = (fem ? "Nouvelle " : (VOWEL.test(one) ? "Nouvel " : "Nouveau ")) + one;
      return {
        listTitle: capitalize(many),
        listSubtitle: (fem ? "Toutes les " : "Tous les ") + many + ".",
        formTitle: newTitle,
        formSubtitle: "Remplissez les champs puis enregistrez.",
        detailTitle: capitalize(one),
        detailSubtitle: capitalize(frenchArticle(one, fem) + one) + " sélectionné" + (fem ? "e" : "") + " dans la liste.",
        dashboardTitle: multiple ? "Tableau de bord des " + many : "Tableau de bord",
        chartLabel: function (groupBy) { return capitalize(many) + " par " + lowerFirst(groupBy); },
        section: capitalize(one),
        save: "Enregistrer",
        cancel: "Annuler",
        back: "Retour à la liste",
        home: "Accueil",
        openDetail: "Voir le détail",
        search: "Rechercher",
        searchPlaceholder: function (columns) { return "Rechercher dans " + columns.map(lowerFirst).join(", "); },
        clear: "Effacer",
        apply: "Rechercher",
        all: "Tous",
        saved: capitalize(one) + " enregistré" + (fem ? "e" : ""),
        // Shown under the list whether it has rows or not: a hint, not an empty state.
        empty: function (hasForm) { return "Les " + many + " enregistré" + (fem ? "es" : "s") + " apparaissent ici." + (hasForm ? " Utilisez « " + newTitle + " » pour en ajouter " + (fem ? "une." : "un.") : ""); },
        saveFlow: "Enregistrer " + frenchArticle(one, fem) + one,
        cancelFlow: "Annuler la saisie",
        clearFlow: "Effacer la recherche",
        applyFlow: "Appliquer les filtres",
        open: function (title) { return "Afficher " + lowerFirst(title); },
        aggregation: { count: "Nombre de " + many, sum: "Total ", avg: "Moyenne ", min: "Minimum ", max: "Maximum " },
        yesNo: ["Oui", "Non"],
        dashboardSubtitle: "Les chiffres clés des " + many + ".",
        kpiCount: capitalize(many),
        kpiCountHint: "au total",
        kpiSumHint: "au total",
        kpiAvg: function (column) { return "Moyenne · " + lowerFirst(column); },
        kpiAvgHint: "par " + one,
        kpiMin: function (column) { return "Minimum · " + lowerFirst(column); },
        kpiMax: function (column) { return "Maximum · " + lowerFirst(column); },
        kpiOpen: "À traiter",
        kpiOpenHint: function (values) { return values.map(lowerFirst).join(", "); },
        byColumn: function (column) { return capitalize(many) + " par " + lowerFirst(column); },
        sumBy: function (number, column) { return capitalize(number) + " par " + lowerFirst(column); },
        byMonth: capitalize(many) + " par mois",
        groupHint: function (column) { return column + " : "; },
        recentTitle: (fem ? "Dernières " : "Derniers ") + many,
        recentHint: function (hasDate) { return hasDate ? (fem ? "Les plus récentes en premier." : "Les plus récents en premier.") : "Un aperçu de la liste."; },
        cardList: "Consulter, rechercher et filtrer les " + many + ".",
        cardForm: (fem ? "Saisir une nouvelle " : (VOWEL.test(one) ? "Saisir un nouvel " : "Saisir un nouveau ")) + one + ".",
        cardDashboard: "Les chiffres clés et les graphiques des " + many + ".",
        openPage: "Ouvrir",
        addRecord: "Ajouter",
        boardState: "État du tableau de bord",
        emptyTitle: (fem ? "Aucune " : "Aucun ") + one + " pour l'instant",
        emptyText: "Le tableau de bord se remplit dès " + (fem ? "la première " : "le premier ") + one + " enregistré" + (fem ? "e" : "") + "."
      };
    }
    return {
      listTitle: capitalize(many),
      listSubtitle: "All " + many + ".",
      formTitle: "New " + one,
      formSubtitle: "Fill in the fields, then save.",
      detailTitle: capitalize(one),
      detailSubtitle: "The " + one + " selected in the list.",
      dashboardTitle: multiple ? capitalize(many) + " dashboard" : "Dashboard",
      chartLabel: function (groupBy) { return capitalize(many) + " by " + lowerFirst(groupBy); },
      section: capitalize(one),
      save: "Save",
      cancel: "Cancel",
      back: "Back to the list",
      home: "Home",
      openDetail: "View details",
      search: "Search",
      searchPlaceholder: function (columns) { return "Search in " + columns.map(lowerFirst).join(", "); },
      clear: "Clear",
      apply: "Search",
      all: "All",
      saved: capitalize(one) + " saved",
      empty: function (hasForm) { return "Saved " + many + " show here." + (hasForm ? " Use “New " + one + "” to add one." : ""); },
      saveFlow: "Save the " + one,
      cancelFlow: "Cancel the entry",
      clearFlow: "Clear the search",
      applyFlow: "Apply the filters",
      open: function (title) { return "Open " + lowerFirst(title); },
      aggregation: { count: "Number of " + many, sum: "Total ", avg: "Average ", min: "Minimum ", max: "Maximum " },
      yesNo: ["Yes", "No"],
      dashboardSubtitle: "The key figures of the " + many + ".",
      kpiCount: capitalize(many),
      kpiCountHint: "in all",
      kpiSumHint: "in all",
      kpiAvg: function (column) { return "Average · " + lowerFirst(column); },
      kpiAvgHint: "per " + one,
      kpiMin: function (column) { return "Minimum · " + lowerFirst(column); },
      kpiMax: function (column) { return "Maximum · " + lowerFirst(column); },
      kpiOpen: "To handle",
      kpiOpenHint: function (values) { return values.map(lowerFirst).join(", "); },
      byColumn: function (column) { return capitalize(many) + " by " + lowerFirst(column); },
      sumBy: function (number, column) { return capitalize(number) + " by " + lowerFirst(column); },
      byMonth: capitalize(many) + " by month",
      groupHint: function (column) { return column + ": "; },
      recentTitle: "Latest " + many,
      recentHint: function (hasDate) { return hasDate ? "The most recent first." : "A glimpse of the list."; },
      cardList: "Browse, search and filter the " + many + ".",
      cardForm: "Enter a new " + one + ".",
      cardDashboard: "The key figures and charts of the " + many + ".",
      openPage: "Open",
      addRecord: "Add",
      boardState: "Dashboard state",
      emptyTitle: "No " + many + " yet",
      emptyText: "The dashboard fills in from the first " + one + " saved."
    };
  }

  function appTexts(language) {
    return language === "fr"
      ? { homeTitle: "Accueil", homeSubtitle: "Choisissez ce que vous voulez faire.", home: "Accueil", homeFlow: "Revenir à l'accueil" }
      : { homeTitle: "Home", homeSubtitle: "Choose what you want to do.", home: "Home", homeFlow: "Back to home" };
  }

  // ---- Spec --------------------------------------------------------------------------------------------------------

  function normalizeFieldSpec(raw, path, language) {
    if (typeof raw === "string") { raw = { name: raw }; }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { fail(path, "a field is { name, type, required, options, default }"); }
    var name = trimmed(raw.name);
    if (!name.length) { fail(path + ".name", "a field needs the name of its Baserow column, in the user's language (it is the list header)"); }
    var type = trimmed(raw.type || "text").toLowerCase();
    if (hasOwn(FIELD_TYPE_ALIASES, type)) { type = FIELD_TYPE_ALIASES[type]; }
    if (FIELD_TYPES.indexOf(type) < 0) { fail(path + ".type", "type is one of " + FIELD_TYPES.join(", ")); }
    var field = { name: name, type: type, required: raw.required === true || raw.mandatory === true };
    if (type === "single_select") {
      field.options = ensureArray(raw.options || raw.values || raw.choices).map(trimmed).filter(function (option) { return option.length; });
    }
    if (type === "boolean") {
      // See ENTERED_TYPES: a yes/no question is a single select the list and the filters read as text.
      field.type = "single_select";
      field.options = language === "fr" ? ["Oui", "Non"] : ["Yes", "No"];
      field.fromBoolean = true;
    }
    if (type === "number" && raw.decimals != null) {
      var decimals = Number(raw.decimals);
      if (!(decimals >= 0 && decimals <= 10 && Math.floor(decimals) === decimals)) { fail(path + ".decimals", "decimals is a whole number from 0 to 10"); }
      field.decimals = decimals;
    }
    if (type === "rating" && raw.max != null) { field.max = Number(raw.max); }
    if (type === "link_row") {
      field.targetTable = raw.targetTable != null ? raw.targetTable : (raw.table != null ? raw.table : raw.target);
      if (field.targetTable == null || !trimmed(field.targetTable).length) { fail(path + ".targetTable", "a link_row names the entity or the table it points to"); }
    }
    if (raw["default"] != null) {
      var value = trimmed(raw["default"]);
      if (["user", "user.name", "user.email", "today", "now"].indexOf(value) < 0) { fail(path + ".default", "default is user, user.email or today"); }
      field.defaultValue = value;
    }
    if (trimmed(raw.label).length) { field.label = trimmed(raw.label); }
    if (trimmed(raw.placeholder).length) { field.placeholder = trimmed(raw.placeholder); }
    return field;
  }

  function normalizeScreens(raw, path) {
    var screens = {};
    if (raw == null) { raw = { list: true, form: true }; }
    if (Array.isArray(raw)) {
      raw.forEach(function (name) { screens[trimmed(name)] = {}; });
    } else if (typeof raw === "object") {
      Object.keys(raw).forEach(function (name) {
        var value = raw[name];
        if (value === false || value == null) { return; }
        screens[name] = value === true ? {} : value;
      });
    } else {
      fail(path, "screens is { list, form, detail, dashboard }, each true or an object");
    }
    Object.keys(screens).forEach(function (name) {
      if (SCREENS.indexOf(name) < 0) { fail(path + "." + name, "screens are " + SCREENS.join(", ")); }
      if (typeof screens[name] !== "object" || Array.isArray(screens[name])) { fail(path + "." + name, "a screen is true or an object"); }
    });
    if (!Object.keys(screens).length) { fail(path, "ask for at least one screen: list, form, detail or dashboard"); }
    if (screens.detail && !screens.list) { fail(path + ".detail", "the detail page shows the row selected in the list: ask for the list too"); }
    return screens;
  }

  function normalizeEntity(raw, index, language) {
    var path = "entities[" + index + "]";
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { fail(path, "an entity is { name, plural, table, fields, screens }"); }
    var name = trimmed(raw.name || raw.singular);
    if (!name.length) { fail(path + ".name", "name is the singular business name, for example \"demande\""); }
    var entity = {
      name: name,
      plural: trimmed(raw.plural) || name + "s",
      feminine: raw.feminine === true || (raw.masculine === false) || ["f", "feminine", "féminin"].indexOf(trimmed(raw.gender).toLowerCase()) >= 0,
      key: slug(name),
      fields: ensureArray(raw.fields || raw.columns).map(function (field, f) { return normalizeFieldSpec(field, path + ".fields[" + f + "]", language); }),
      screens: normalizeScreens(raw.screens, path + ".screens")
    };
    var table = raw.table != null ? raw.table : (raw.tableId != null ? raw.tableId : null);
    if (table && typeof table === "object" && !Array.isArray(table)) { table = table.id != null ? table.id : table.name; }
    if (typeof table === "number" || /^\d+$/.test(trimmed(table))) {
      entity.tableId = Number(table);
    } else {
      entity.tableName = trimmed(table) || capitalize(entity.plural);
      if (!entity.fields.length) { fail(path + ".fields", "a new table needs its fields; give the id of an existing table in table to reuse its columns"); }
      if (!entity.fields.some(function (field) { return field.type === "text"; })) { fail(path + ".fields", "a new table needs a text field: the first one is its primary field"); }
    }
    var seen = {};
    entity.fields.forEach(function (field, f) {
      var key = field.name.toLowerCase();
      if (seen[key]) { fail(path + ".fields[" + f + "].name", "two fields are named " + field.name); }
      seen[key] = true;
    });
    // A dashboard the tool composes counts the rows by month of their first date: Baserow groups by a value, so a new
    // table gets a formula column holding the month of that date (YYYY-MM), shown nowhere else.
    var board = entity.screens.dashboard;
    var date = entity.fields.filter(function (field) { return field.type === "date"; })[0];
    if (board && !trimmed(board.groupBy).length && board.month !== false && entity.tableName && date) {
      var monthName = language === "fr" ? "Mois" : "Month";
      if (seen[monthName.toLowerCase()]) { monthName += " (" + date.name + ")"; }
      if (seen[monthName.toLowerCase()]) { fail(path + ".fields", "the month of " + date.name + " needs a column of its own: rename the field " + monthName); }
      entity.monthField = { name: monthName, from: date.name, formula: "datetime_format(field(" + JSON.stringify(date.name) + "), 'YYYY-MM')" };
    }
    return entity;
  }

  function normalizeSpec(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { fail("", "the spec is { name, language, baserow, entities }"); }
    var name = trimmed(raw.name);
    if (!name.length) { fail("name", "name is the visible name of the application"); }
    var language = trimmed(raw.language || raw.lang || "fr").toLowerCase().substring(0, 2);
    if (["fr", "en"].indexOf(language) < 0) { fail("language", "language is fr or en"); }
    var mode = trimmed(raw.mode || "apply").toLowerCase();
    if (["plan", "apply"].indexOf(mode) < 0) { fail("mode", "mode is plan or apply"); }
    var entities = ensureArray(raw.entities);
    if (!entities.length) { fail("entities", "list the business entities: [{ name, plural, table, fields, screens }]"); }
    var app = {
      name: name,
      description: trimmed(raw.description),
      language: language,
      mode: mode,
      theme: design().normalizeTheme(raw.theme, fail),
      baserow: raw.baserow && typeof raw.baserow === "object" ? raw.baserow : {},
      entities: entities.map(function (entity, e) { return normalizeEntity(entity, e, language); })
    };
    var keys = {};
    app.entities.forEach(function (entity, e) {
      if (keys[entity.key]) { fail("entities[" + e + "].name", "two entities are named " + entity.name); }
      keys[entity.key] = true;
    });
    // The list is the hub of its entity: its buttons open the entry form and the detail. A home page links the
    // entities, and the screens a list does not lead to (a dashboard, a form without a list).
    var needsHome = app.entities.length > 1 || app.entities.some(function (entity) {
      var s = entity.screens;
      return s.list ? !!s.dashboard : !!(s.form && s.dashboard);
    });
    if (raw.home === true || (raw.home && typeof raw.home === "object")) {
      app.home = raw.home === true ? {} : raw.home;
    } else if (raw.home !== false && needsHome) {
      app.home = {};
    } else if (raw.home === false && needsHome) {
      fail("home", "without a home page some pages could not be reached: keep it or ask for fewer screens");
    }
    return app;
  }

  // ---- Baserow -----------------------------------------------------------------------------------------------------

  function flattenCatalog(workspaces) {
    var catalog = { workspaces: [], bases: [], tables: [] };
    ensureArray(workspaces).forEach(function (workspace) {
      catalog.workspaces.push({ id: workspace.id, name: workspace.name });
      ensureArray(workspace.bases).forEach(function (base) {
        catalog.bases.push({ id: base.id, name: base.name, workspaceId: workspace.id, workspaceName: workspace.name });
        ensureArray(base.tables).forEach(function (table) {
          catalog.tables.push({ id: Number(table.id), name: table.name, baseId: base.id, baseName: base.name, workspaceId: workspace.id, path: [workspace.name, base.name, table.name].join("~>") });
        });
      });
    });
    return catalog;
  }

  function catalogTable(catalog, id) {
    return catalog.tables.filter(function (table) { return Number(table.id) === Number(id); })[0] || null;
  }

  function baseTable(catalog, baseId, name) {
    return catalog.tables.filter(function (table) { return Number(table.baseId) === Number(baseId) && trimmed(table.name).toLowerCase() === trimmed(name).toLowerCase(); })[0] || null;
  }

  // The workspaces to choose from (C8O.nocodeBaserow.workspaceSummary).
  function workspaceSummary(catalog) {
    return C8O.nocodeBaserow.workspaceSummary(catalog);
  }

  // The base of the new tables: the one given, else the one of the existing tables, else a base named after the
  // application in the user's only workspace. Several workspaces and nothing given: the user chooses.
  function destination(app, catalog, user) {
    var given = app.baserow;
    var existing = app.entities.filter(function (entity) { return entity.tableId != null; }).map(function (entity) { return catalogTable(catalog, entity.tableId); });
    var needsBase = app.entities.some(function (entity) { return entity.tableId == null; });
    var base = null;
    if (given.baseId != null) {
      base = catalog.bases.filter(function (item) { return Number(item.id) === Number(given.baseId); })[0];
      if (!base) { return { error: { code: "base_not_in_catalog", message: "Base " + given.baseId + " is not among the bases of the authenticated user.", workspaces: workspaceSummary(catalog) } }; }
      return { base: base, chosen: "given" };
    }
    var workspace = null;
    if (given.workspaceId != null || trimmed(given.workspaceName).length) {
      workspace = catalog.workspaces.filter(function (item) { return given.workspaceId != null ? Number(item.id) === Number(given.workspaceId) : trimmed(item.name).toLowerCase() === trimmed(given.workspaceName).toLowerCase(); })[0];
      if (!workspace) { return { error: { code: "workspace_not_in_catalog", message: "Workspace " + (given.workspaceId != null ? given.workspaceId : given.workspaceName) + " is not among the workspaces of the authenticated user.", workspaces: workspaceSummary(catalog) } }; }
    }
    var baseName = trimmed(given.baseName);
    if (!baseName.length && !needsBase && existing.length) {
      base = catalog.bases.filter(function (item) { return Number(item.id) === Number(existing[0].baseId); })[0];
      return { base: base, chosen: "tables" };
    }
    if (!workspace) {
      if (existing.length) {
        workspace = catalog.workspaces.filter(function (item) { return item.id === existing[0].workspaceId; })[0];
      } else {
        // the rule nocode-baserow-schema-apply follows too (C8O.nocodeBaserow.defaultWorkspace)
        var choice = C8O.nocodeBaserow.defaultWorkspace(catalog, user);
        if (choice.error) {
          return { error: { code: choice.error.code, message: choice.error.code === "workspace_required" ? "The user has several Baserow workspaces: give baserow.baseId (an existing base) or baserow.workspaceId with baserow.baseName (a new base)." : "The user has no Baserow workspace: ask them to open Home (Database) in the side menu of No Code Studio once.", workspaces: choice.error.workspaces }, ui: choice.error.code === "workspace_required" ? [] : ["homeDatabase"] };
        }
        workspace = choice.workspace;
      }
    }
    // "name": the base is the application's by its name only, nobody chose it (see clashes)
    var chosen = baseName.length ? "given" : "name";
    baseName = baseName || app.name;
    base = catalog.bases.filter(function (item) { return item.workspaceId === workspace.id && trimmed(item.name).toLowerCase() === baseName.toLowerCase(); })[0];
    return base ? { base: base, chosen: chosen } : { base: { id: null, name: baseName, workspaceId: workspace.id, workspaceName: workspace.name }, newBase: true, chosen: chosen };
  }

  // The first text field of an entity: the primary field of its table, the value that names a record.
  function primaryFieldOf(entity) {
    return entity.fields.filter(function (field) { return field.type === "text"; })[0] || null;
  }

  // The columns of an existing table once a plan is applied: its primary field renamed, the fields of the spec it lacks.
  function plannedColumns(entity, columns, rename) {
    var out = columns.map(function (column) {
      var copy = {};
      Object.keys(column).forEach(function (key) { copy[key] = column[key]; });
      if (rename && isPrimaryColumn(column)) { copy.name = rename.to; }
      return copy;
    });
    var known = {};
    out.forEach(function (column) { known[trimmed(column.name).toLowerCase()] = true; });
    entity.fields.forEach(function (field) {
      if (!known[field.name.toLowerCase()]) {
        out.push({ name: field.name, type: field.type, select_options: (field.options || []).map(function (option) { return { value: option }; }) });
      }
    });
    return out;
  }

  function isPrimaryColumn(column) {
    return column != null && (column.primary === true || column.primary === "true");
  }

  // A table of the base named like the table of a new entity is that table only when it is the same one: its primary
  // field is the first text field of the entity, and it holds every field of the spec or no row yet (a call that stopped
  // half way). Any other is a table of something else, most often an earlier application of the same name: on
  // test-nocode (10/12) Flash's « Suivi de projets » met the table Projets of the « Suivi de projets » of the day
  // before (primary field Projet, 6 rows), added its own name column « Nom du projet » and 3 others to it, and showed
  // the 6 rows with empty names. A clash: { entity (index), table {id, name}, reason primary|rows, primary, rows, missing }.
  // A table holding nothing but its primary field and no row (left by a call that stopped half way, or Baserow's own
  // first table) is the entity's: its primary field takes the name of the first text field (renames, by entity key).
  function tableClashes(app, catalog, base, readColumns, rowCount, renames) {
    if (!base || base.id == null) { return []; }
    var clashes = [];
    app.entities.forEach(function (entity, e) {
      if (entity.tableId != null) { return; }
      var table = baseTable(catalog, base.id, entity.tableName);
      if (!table) { return; }
      var columns = readColumns(table.id);
      var known = {};
      columns.forEach(function (column) { known[trimmed(column.name).toLowerCase()] = true; });
      var primary = columns.filter(isPrimaryColumn)[0];
      var wanted = primaryFieldOf(entity);
      var clash = null;
      if (primary && wanted && trimmed(primary.name).toLowerCase() !== wanted.name.toLowerCase()) {
        if (columns.length === 1 && rowCount(table.id) === 0 && !known[wanted.name.toLowerCase()]) {
          if (renames) { renames[entity.key] = { from: trimmed(primary.name), to: wanted.name }; }
        } else {
          clash = { reason: "primary", primary: primary.name };
        }
      } else {
        var missing = entity.fields.filter(function (field) { return !known[field.name.toLowerCase()]; }).map(function (field) { return field.name; });
        var rows = missing.length ? rowCount(table.id) : 0;
        if (missing.length && rows !== 0) { clash = { reason: "rows", rows: rows, missing: missing }; }
      }
      if (clash) {
        clash.entity = e;
        clash.table = { id: table.id, name: table.name };
        clashes.push(clash);
      }
    });
    return clashes;
  }

  function clashText(clash, baseName) {
    return "base " + baseName + " already has a table " + clash.table.name + " (" + clash.table.id + ") " + (clash.reason === "primary"
      ? "whose primary field is " + clash.primary + ": its first text field would be a second name column beside it"
      : "holding " + (clash.rows == null ? "rows" : clash.rows + " rows") + " without " + clash.missing.join(", ") + ": they would show empty there");
  }

  // The base of an application whose name met tables of something else: the first of « <name> 2 », « <name> 3 »... that
  // is free, or whose tables are the application's own (a call that stopped half way, made again).
  function ownBase(app, catalog, target, readColumns, rowCount, renames) {
    var workspaceId = target.base.workspaceId;
    var workspace = catalog.workspaces.filter(function (item) { return item.id === workspaceId; })[0] || {};
    for (var n = 2; n < 100; n++) {
      var name = target.base.name + " " + n;
      var found = catalog.bases.filter(function (item) { return item.workspaceId === workspaceId && trimmed(item.name).toLowerCase() === name.toLowerCase(); })[0];
      if (!found) {
        return { base: { id: null, name: name, workspaceId: workspaceId, workspaceName: target.base.workspaceName || workspace.name }, newBase: true, chosen: "name" };
      }
      var kept = {};
      if (!tableClashes(app, catalog, found, readColumns, rowCount, kept).length) {
        Object.keys(kept).forEach(function (key) { renames[key] = kept[key]; });
        return { base: found, chosen: "name" };
      }
    }
    fail("name", "bases " + target.base.name + " 2 to " + target.base.name + " 99 all hold tables of other applications: give baserow.baseName");
  }

  function schemaField(field, app) {
    var out = { name: field.name, type: field.type };
    // the options in the colors of their meaning (done green, late red...) rather than Baserow's colors in turn
    if (field.type === "single_select") { out.values = design().optionsWithColors(field.options); }
    if (field.type === "link_row") { out.targetTable = field.targetTableName; }
    if (field.type === "number") { out.baserowOptions = { number_decimal_places: field.decimals || 0 }; }
    if (field.type === "date") { out.baserowOptions = { date_format: app.language === "fr" ? "EU" : "US", date_include_time: false }; }
    if (field.type === "rating") { out.baserowOptions = { max_value: field.max || 5 }; }
    return out;
  }

  // The tables to create, and the fields an existing table of the target base lacks.
  function buildSchema(app, catalog, target, columnsByEntity, renames) {
    var tables = [];
    app.entities.forEach(function (entity) {
      entity.fields.forEach(function (field) {
        if (field.type !== "link_row") { return; }
        var other = app.entities.filter(function (item) { return item.key === slug(field.targetTable) || trimmed(item.tableName).toLowerCase() === trimmed(field.targetTable).toLowerCase() || (item.tableId != null && String(item.tableId) === trimmed(field.targetTable)); })[0];
        if (other && other.tableName) { field.targetTableName = other.tableName; }
        else if (other) { field.targetTableName = catalogTable(catalog, other.tableId).name; }
        else { field.targetTableName = trimmed(field.targetTable); }
      });
      if (entity.tableId == null) {
        var primary = entity.fields.filter(function (field) { return field.type === "text"; })[0];
        var rename = renames && renames[entity.key];
        // the primary field of a bare table of that name is renamed, never doubled by a second name column
        var fields = entity.fields.filter(function (field) { return !rename || field !== primary; }).map(function (field) { return schemaField(field, app); });
        if (rename) { fields.unshift({ name: rename.from, rename: rename.to }); }
        if (entity.monthField) { fields.push({ name: entity.monthField.name, type: "formula", formula: entity.monthField.formula }); }
        tables.push({ name: entity.tableName, primaryField: primary.name, fields: fields });
        return;
      }
      var known = {};
      ensureArray(columnsByEntity[entity.key]).forEach(function (column) { known[trimmed(column.name).toLowerCase()] = true; });
      var missing = entity.fields.filter(function (field) { return !known[field.name.toLowerCase()]; });
      if (!missing.length) { return; }
      var table = catalogTable(catalog, entity.tableId);
      // The first text field is the primary field: a new one beside the primary field of the table, which the spec does
      // not name, would be a second name column, empty in the rows the table holds.
      var primaryColumn = ensureArray(columnsByEntity[entity.key]).filter(isPrimaryColumn)[0];
      var wanted = primaryFieldOf(entity);
      if (primaryColumn && wanted && !known[wanted.name.toLowerCase()] &&
          !entity.fields.some(function (field) { return field.name.toLowerCase() === trimmed(primaryColumn.name).toLowerCase(); })) {
        fail("entities[" + app.entities.indexOf(entity) + "].fields[" + entity.fields.indexOf(wanted) + "].name", "the primary field of table " + table.name + " is " +
          primaryColumn.name + ", and the first text field of an entity is its primary field: " + wanted.name + " would be a second name column beside it. " +
          "Name that field " + primaryColumn.name + " (the list header reads it), or list " + primaryColumn.name + " among the fields too.");
      }
      if (target.base.id == null || Number(table.baseId) !== Number(target.base.id)) {
        fail("entities[" + app.entities.indexOf(entity) + "].fields", "table " + table.name + " has no column " + missing.map(function (field) { return field.name; }).join(", ") + ", and it is not in the base of the application: add them with nocode-baserow-schema-apply first");
      }
      tables.push({ id: table.id, name: table.name, fields: missing.map(function (field) { return schemaField(field, app); }) });
    });
    if (!tables.length) { return null; }
    var schema = { tables: tables };
    if (target.base.id != null) { schema.baseId = target.base.id; } else { schema.baseName = target.base.name; schema.workspaceId = target.base.workspaceId; }
    return schema;
  }

  // ---- Reduced form ------------------------------------------------------------------------------------------------

  function cols(sizes) {
    var out = sizes.map(function (size) { return { size: size }; });
    while (out.length < 6) { out.push({ size: 0 }); }
    return out;
  }

  function actionLayout(name, buttons) {
    var size = buttons.length >= 3 ? 4 : (buttons.length === 2 ? 6 : 12);
    var sizes = buttons.map(function () { return size; });
    return { type: "layout", name: name, cols: cols(sizes), tablet: cols(sizes), phoneL: cols([12]), phoneP: cols([12]), children: buttons,
      boxStyle: { margin: "8px 0 24px 0", padding: "0", border: "0", backgroundColor: "transparent" },
      layoutChildrenStyle: { "default": { margin: "0", padding: "4px", border: "0", backgroundColor: "transparent" } } };
  }

  // A visible surface of the theme (a section, a list, a chart): its named style, and its margin on its own box style
  // (the spacing C8Oforms checks; the named style gives the padding, the border and the background).
  function surface(item, style, margin) {
    item.style = style;
    // a section passes its config to the layout it becomes, not its style (C8Oforms 2.4 sectionToLayout)
    if (item.type === "section") { item.config = { style: style }; }
    item.boxStyle = { margin: margin || "0 0 24px 0" };
    return item;
  }
  // A block that draws nothing around it (a text, a title).
  function flat(item, margin) {
    item.boxStyle = { margin: margin || "0 0 16px 0", padding: "0", border: "0", backgroundColor: "transparent" };
    return item;
  }

  function button(name, label, icon, variant, flow, extra) {
    var out = { type: "button", name: name, label: label, icon: icon, variant: variant, flow: flow, expand: "block" };
    Object.keys(extra || {}).forEach(function (key) { out[key] = extra[key]; });
    return out;
  }

  function isReadOnly(column) {
    return column.read_only === true || column.readOnly === true || READ_ONLY_TYPES.indexOf(trimmed(column.type)) >= 0;
  }

  // The reduced JSON and the outline of the application, from the entities and the actual columns of their tables.
  // features: what the C8Oforms of the server writes beyond its first contracts (C8O.nocodeForms.servedFeatures).
  function buildReduced(app, model, features) {
    var served = {};
    Object.keys(features || {}).forEach(function (key) { served[key] = features[key]; });
    // the number formats write the separators of the language of the application
    served.language = app.language;
    features = served;
    var reduced = {
      name: app.name,
      description: app.description || undefined,
      language: app.language,
      navigationMode: "custom",
      pages: [],
      flows: []
    };
    if (!reduced.description) { delete reduced.description; }
    var D = design();
    var theme = app.theme;
    // a C8Oforms that serves the theme of the application, the header of a page and the styles of the product
    theme.themed = D.themed(features);
    // the main color, the page background, the thumbnail, the style sheet and the named styles of the theme
    var root = D.root(theme, app.language);
    Object.keys(root).forEach(function (key) { reduced[key] = root[key]; });
    var outline = { pages: [] };
    var global = appTexts(app.language);
    var multiple = app.entities.length > 1;
    var usedNames = {};
    var usedPages = {};
    function claim(name, what) {
      var key = trimmed(name);
      if (usedNames[key]) { fail("", "two components would be named " + key + " (" + what + "): rename a field or an entity"); }
      usedNames[key] = true;
      return key;
    }
    // The head of a page: the name of the application over the title and the subtitle, in the colors of the theme (the
    // name the compiler gives a page header, header_<page>).
    function head(title, subtitle) {
      var base = "header_" + trimmed(title).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      var name = base;
      for (var n = 2; usedNames[name]; n++) { name = base + "_" + n; }
      return { type: "description", name: claim(name, "the head of a page"), description: D.pageHead(theme, app.name, title, subtitle), boxStyle: { margin: "0 0 20px 0", padding: "0", border: "0", backgroundColor: "transparent" } };
    }
    // The header a page draws itself (C8Oforms contract v94): the name of the application over the title and its line.
    function pageHeader(title, text, style, eyebrow) {
      var out = { title: title };
      if (eyebrow) { out.eyebrow = eyebrow; }
      if (text) { out.text = text; }
      out.style = style;
      return out;
    }
    function page(title, kind, header, fields, notes, extra) {
      if (usedPages[title.toLowerCase()]) { fail("", "two pages would be named " + title + ": give the screens a title"); }
      usedPages[title.toLowerCase()] = true;
      var built = theme.themed ? { name: title, iconName: PAGE_ICONS[kind], header: pageHeader(header.title, header.subtitle, "title", app.name), fields: fields } :
        { name: title, iconName: PAGE_ICONS[kind], fields: [head(header.title, header.subtitle)].concat(fields) };
      Object.keys(extra || {}).forEach(function (key) { built[key] = extra[key]; });
      reduced.pages.push(built);
      outline.pages.push({ name: title, kind: kind, components: notes });
    }
    function flow(id, name, elements) {
      reduced.flows.push({ id: id, name: name, elements: elements });
      return id;
    }
    // Inputs carry the names of their columns (forms_AddRow matches them); a name another entity took first is
    // prefixed, and that entity's form writes its columns explicitly (forms_AddRowFromData).
    var inputNames = {};
    app.entities.forEach(function (entity) {
      var spec = model[entity.key];
      spec.inputs = spec.columns.filter(function (column) { return spec.entered(column); }).map(function (column) {
        var name = column.name;
        if (usedNames[name] || inputNames[name]) { name = entity.key + "_" + slug(column.name); spec.explicitSave = true; }
        inputNames[name] = true;
        return { column: column, name: name };
      });
    });
    Object.keys(inputNames).forEach(function (name) { claim(name, "an input"); });

    var homeTitle = app.home ? (trimmed(app.home.title) || global.homeTitle) : null;
    // the cards of the home page: { name, title, text, button }
    var homeCards = [];

    app.entities.forEach(function (entity) {
      var spec = model[entity.key];
      var t = entityTexts(app.language, entity, multiple);
      var screens = entity.screens;
      var k = entity.key;
      var titles = {
        list: trimmed(screens.list && screens.list.title) || t.listTitle,
        form: trimmed(screens.form && screens.form.title) || t.formTitle,
        detail: trimmed(screens.detail && screens.detail.title) || t.detailTitle,
        dashboard: trimmed(screens.dashboard && screens.dashboard.title) || t.dashboardTitle
      };
      var listName = k + "_list";
      var chartName = k + "_chart";
      // the data views of the dashboard, read again after a save
      var boardNames = screens.dashboard ? dashboardNames(k, spec.dashboard) : null;
      var flows = {};
      SCREENS.forEach(function (screen) {
        if (screens[screen]) { flows[screen] = flow("open_" + k + "_" + screen, t.open(titles[screen]), [{ type: "push_page", targetPage: titles[screen] }]); }
      });
      // Where the form goes back to; a single page needs none.
      var backPage = screens.list ? titles.list : homeTitle;
      function homeButton(where) { return button(claim(k + "_" + where + "_home", "a button"), global.home, "home", "ghost", "open_home"); }

      // A card per screen on the home page: its title, what it is for, a button that opens it.
      function homeCard(screen, text, icon, variant) {
        var opener = button(claim(k + "_home_" + screen, "a button"), screen === "form" ? t.addRecord : t.openPage, icon, variant, flows[screen]);
        homeCards.push({ name: k + "_card_" + screen, title: titles[screen], text: text, button: opener });
      }
      if (screens.form) { homeCard("form", t.cardForm, "add", "primary"); }
      if (screens.list) { homeCard("list", t.cardList, "list", "secondary"); }
      if (screens.dashboard) { homeCard("dashboard", t.cardDashboard, "stats-chart", "secondary"); }

      if (screens.list) {
        var list = screens.list;
        var listColumns = spec.listColumns;
        var notes = [];
        var fields = [];
        var searchColumns = spec.searchColumns;
        var filterColumns = spec.filterColumns;
        var conditions = [];
        var searchName = k + "_search";
        filterColumns.forEach(function (column) {
          conditions.push(optionalFilter({ column: column, operator: CHOICE_FILTER_OPERATOR, value: { field: k + "_filter_" + slug(column) } }, features));
        });
        if (searchColumns.length) {
          var search = searchColumns.map(function (column) { return optionalFilter({ column: column, operator: SEARCH_OPERATOR, value: { field: searchName } }, features); });
          conditions.push(search.length > 1 ? { any: search } : search[0]);
        }
        if (searchColumns.length || filterColumns.length) {
          if (filterColumns.length > 2) { fail("entities[" + app.entities.indexOf(entity) + "].screens.list.filters", "a list takes at most two filters next to its search"); }
          var inputs = [];
          if (searchColumns.length) {
            inputs.push({ type: "text", name: claim(searchName, "the search field"), label: t.search, placeholder: t.searchPlaceholder(searchColumns), config: { type: "search" } });
          }
          filterColumns.forEach(function (column) {
            inputs.push({ type: "select", name: claim(k + "_filter_" + slug(column), "a filter"), label: column, placeholder: t.all, source: { table: spec.table, field: column } });
          });
          var clear = button(claim(k + "_clear", "a button"), t.clear, "close", "ghost", flow("clear_" + k, t.clearFlow, [
            { type: "reset_fields", scope: "component", targetField: k + "_search_bar" },
            { type: "refresh_grid", targetGrid: listName }
          ]));
          var bar;
          if (!filterColumns.length) {
            // A typed search reloads the list by itself.
            bar = { type: "layout", name: claim(k + "_search_bar", "the search bar"), cols: cols([9, 3]), tablet: cols([9, 3]), phoneL: cols([12]), phoneP: cols([12]), children: inputs.concat([clear]) };
          } else {
            // Choosing an option does not reload the list (C8Oforms viewer, 22/10 on test-nocode): a button applies it.
            var apply = button(claim(k + "_apply", "a button"), t.apply, "search", "secondary", flow("apply_" + k, t.applyFlow, [{ type: "refresh_grid", targetGrid: listName }]));
            var widths = inputs.length === 1 ? [12] : (inputs.length === 2 ? [7, 5] : [6, 3, 3]);
            // Inside the bar the compiler gives no role spacing: the group of buttons is made transparent here.
            apply.expand = "false";
            clear.expand = "false";
            var searchActions = { type: "layout", name: claim(k + "_search_actions", "the search actions"), cols: cols([3, 3]), tablet: cols([4, 4]), phoneL: cols([6, 6]), phoneP: cols([6, 6]), children: [apply, clear] };
            searchActions.boxStyle = { margin: "0 0 12px 0", padding: "0", border: "0", backgroundColor: "transparent" };
            searchActions.layoutChildrenStyle = { "default": { margin: "0", padding: "0 8px 0 0", border: "0", backgroundColor: "transparent" } };
            bar = { type: "layout", name: claim(k + "_search_bar", "the search bar"), cols: cols([12]), tablet: cols([12]), phoneL: cols([12]), phoneP: cols([12]), children: [
              { type: "layout", name: claim(k + "_search_fields", "the search fields"), cols: cols(widths), tablet: cols(widths), phoneL: cols([12]), phoneP: cols([12]), children: inputs },
              searchActions
            ] };
          }
          bar.sticky = "always";
          // the look of the named style st_toolbar of the theme; the margin given keeps the role spacing off
          bar.style = "st_toolbar";
          bar.boxStyle = { margin: "0 0 16px 0" };
          fields.push(bar);
          notes.push(k + "_search_bar: always visible" + (searchColumns.length ? ", search in " + searchColumns.join(" OR ") : "") + (filterColumns.length ? ", filter by " + filterColumns.join(", ") + " (applied by its " + t.apply + " button)" : ""));
        }
        var source = { table: spec.table, columns: spec.gridColumns, hidden: spec.gridColumns.filter(function (column) { return listColumns.indexOf(column) < 0; }) };
        if (conditions.length) { source.filter = conditions.length > 1 ? { all: conditions } : conditions[0]; }
        if (trimmed(list.sort).length) { source.sort = trimmed(list.sort); }
        fields.push(surface({ type: "grid", name: claim(listName, "the list"), returned_value: "row_selected", AutoSizeColumns: false, source: source, config: gridLook(listColumns, spec, features) }, "st_data", "0 0 16px 0"));
        notes.push(listName + ": " + spec.tableLabel + ", columns " + listColumns.join(", ") + (source.hidden.length ? " (hidden for the detail: " + source.hidden.join(", ") + ")" : "") + (source.sort ? ", sort " + source.sort : ""));
        fields.push(flat({ type: "description", name: claim(k + "_empty", "the empty state"), description: (app.theme.themed ? "<p class=\"c8o-muted\">" : "<p style=\"margin:0;color:" + app.theme.muted + "\">") + escapeHtml(t.empty(!!screens.form)) + "</p>" }));
        var listButtons = [];
        if (screens.form) { listButtons.push(button(claim(k + "_list_new", "a button"), titles.form, "add", "primary", flows.form)); }
        if (screens.detail) { listButtons.push(button(claim(k + "_list_detail", "a button"), t.openDetail, "document-text", screens.form ? "secondary" : "primary", flows.detail, { disabledIf: { field: listName, operator: "is_empty" } })); }
        if (homeTitle) { listButtons.push(homeButton("list")); }
        if (listButtons.length) {
          fields.push(actionLayout(claim(k + "_list_actions", "the actions"), listButtons));
          notes.push(k + "_list_actions: " + listButtons.map(function (item) { return item.label; }).join(", "));
        }
        page(titles.list, "list", { title: titles.list, subtitle: trimmed(list.subtitle) || t.listSubtitle }, fields, notes);
      }

      if (screens.detail) {
        var detailFields = spec.detailColumns.map(function (column) {
          return detailField(column, claim(k + "_detail_" + slug(column.name), "a detail field"), listName, app, t);
        });
        page(titles.detail, "detail", { title: titles.detail, subtitle: trimmed(screens.detail.subtitle) || t.detailSubtitle }, [
          surface({ type: "section", name: claim(k + "_detail_main", "the detail section"), title: t.section, columns: 2, fields: detailFields }, "st_section"),
          actionLayout(claim(k + "_detail_actions", "the actions"), [button(claim(k + "_detail_back", "a button"), t.back, "arrow-back", "secondary", flows.list)])
        ], [k + "_detail_main: " + spec.detailColumns.map(function (column) { return column.name; }).join(", ") + ", read from the row selected in " + listName]);
      }

      if (screens.form) {
        var inputs = [];
        spec.inputs.forEach(function (input) {
          if (trimmed(input.column.type) === "boolean") { Array.prototype.push.apply(inputs, booleanInput(input, spec, t, claim)); return; }
          inputs.push(inputField(input, spec, entity, app, t));
        });
        var save = { type: "submit", name: k + "_save_row", saveTo: { table: spec.table } };
        if (spec.explicitSave) {
          save.saveTo.values = {};
          spec.inputs.forEach(function (input) { save.saveTo.values[input.column.name] = input.name; });
        }
        var saveElements = [save, { type: "toast", message: t.saved, color: "success", duration: 3, position: "bottom" }];
        if (screens.list) { saveElements.push({ type: "refresh_grid", targetGrid: listName }); }
        if (boardNames) { boardNames.forEach(function (name) { saveElements.push({ type: "refresh_grid", targetGrid: name }); }); }
        saveElements.push({ type: "reset_fields", scope: "page", targetPage: titles.form });
        if (backPage) { saveElements.push({ type: "push_page", targetPage: backPage }); }
        var cancelElements = [{ type: "reset_fields", scope: "page", targetPage: titles.form }];
        if (backPage) { cancelElements.push({ type: "push_page", targetPage: backPage }); }
        var formButtons = [
          button(claim(k + "_save", "a button"), t.save, "save", "primary", flow("save_" + k, t.saveFlow, saveElements)),
          button(claim(k + "_cancel", "a button"), t.cancel, "close", "secondary", flow("cancel_" + k, t.cancelFlow, cancelElements))
        ];
        page(titles.form, "form", { title: titles.form, subtitle: trimmed(screens.form.subtitle) || t.formSubtitle }, [
          surface({ type: "section", name: claim(k + "_form_main", "the form section"), title: t.section, columns: 2, fields: inputs }, "st_section"),
          actionLayout(claim(k + "_form_actions", "the actions"), formButtons)
        ], [
          k + "_form_main: " + spec.inputs.map(function (input) { return input.name === input.column.name ? input.name : input.name + " -> " + input.column.name; }).join(", "),
          "save_" + k + ": " + (spec.explicitSave ? "forms_AddRowFromData" : "forms_AddRow") + " on " + spec.tableLabel + ", toast, " + (screens.list ? "refresh " + listName + ", " : "") + (boardNames && boardNames.length ? "refresh the dashboard, " : "") + "reset, " + (backPage ? "back to " + backPage : "stay")
        ]);
      }

      if (screens.dashboard) {
        var board = spec.dashboard;
        var built = dashboardFields(app, board, spec, k, t, claim, boardNames, { features: features, formFlow: flows.form, formTitle: screens.form ? titles.form : "" });
        if (homeTitle) { built.fields.push(actionLayout(claim(k + "_dashboard_actions", "the actions"), [homeButton("dashboard")])); }
        page(titles.dashboard, "dashboard", { title: titles.dashboard, subtitle: trimmed(screens.dashboard.subtitle) || (board.given ? t.chartLabel(board.given.groupBy) + "." : t.dashboardSubtitle) }, built.fields, built.notes, built.page);
      }
    });

    if (homeTitle) {
      // One primary action on the home page.
      var primary = false;
      homeCards.forEach(function (card) { if (card.button.variant === "primary") { if (primary) { card.button.variant = "secondary"; } primary = true; } });
      reduced.flows.push({ id: "open_home", name: global.homeFlow, elements: [{ type: "push_page", targetPage: homeTitle }] });
      if (usedPages[homeTitle.toLowerCase()]) { fail("home.title", "the home page and another page are both named " + homeTitle); }
      var homeSubtitle = trimmed(app.home.subtitle) || app.description || global.homeSubtitle;
      // the home banner: the header of the page in a banner of the theme, else a description on the brand color
      var homeFields = theme.themed ? [] : [{ type: "description", name: claim("home_hero", "the home banner"), description: D.heroHtml(theme, app.name, homeSubtitle), style: "st_hero", boxStyle: { margin: "0 0 24px 0" } }];
      // rows of at most three cards on a computer, two on a tablet, one on a phone
      for (var r = 0; r < homeCards.length; r += 3) {
        var row = homeCards.slice(r, r + 3);
        var size = row.length === 3 ? 4 : (row.length === 2 ? 6 : (homeCards.length > 3 ? 4 : 12));
        homeFields.push({ type: "layout", name: claim(r ? "home_cards_" + (r / 3 + 1) : "home_cards", "the home cards"),
          cols: cols(row.map(function () { return size; })), tablet: cols(row.length > 1 ? row.map(function () { return 6; }) : [12]), phoneL: cols([12]), phoneP: cols([12]),
          boxStyle: CARD_ROW, layoutChildrenStyle: { "default": { margin: "0", padding: "0" } },
          children: row.map(function (card) {
            card.button.boxStyle = { margin: "0", padding: "0", border: "0", backgroundColor: "transparent" };
            return { type: "layout", name: claim(card.name, "a home card"), cols: cols([12]), tablet: cols([12]), phoneL: cols([12]), phoneP: cols([12]), style: "st_card",
              layoutChildrenStyle: { "default": { margin: "0", padding: "0", border: "0", backgroundColor: "transparent" } },
              children: [{ type: "description", name: claim(card.name + "_text", "a home card"), description: D.cardHtml(theme, card.title, card.text), boxStyle: { margin: "0 0 16px 0", padding: "0", border: "0", backgroundColor: "transparent" } }, card.button] };
          }) });
      }
      var homePage = { name: homeTitle, iconName: PAGE_ICONS.home, fields: homeFields };
      if (theme.themed) { homePage.header = pageHeader(app.name, homeSubtitle, "c8o:banner"); }
      reduced.pages.unshift(homePage);
      outline.pages.unshift({ name: homeTitle, kind: "home", components: [(theme.themed ? "header: banner " : "home_hero: ") + app.name, "home_cards: " + homeCards.map(function (card) { return card.title + " (" + card.button.label + ")"; }).join(", ")] });
    }
    paintButtons(reduced.pages, D, theme);
    return { reduced: reduced, outline: outline };
  }

  // The config of a grid: one line per cell (a phone keeps its rows short, the whole text shows on hover or focus) and, when
  // the C8Oforms of the server writes column formats, its numbers in the language of the application (3 and 1,5 rather than
  // the 3.0 and 1.5 of the database).
  function gridLook(names, spec, features) {
    var config = { gridTruncateText: true };
    var formats = numberFormats(names, spec, features);
    if (formats) { config.columnFormats = formats; }
    return config;
  }

  // config.columnFormats of the number columns among names (an aggregation key sum_<column> counts as its column), or null
  // when the contract served has no column formats (C8Oforms before contract v91) or no number column is shown. A format
  // names the separators of the language of the application: the save of C8Oforms does not keep an empty format {}. A
  // column asking two decimals or more keeps them (an amount shows its cents); the others show up to two, without the
  // trailing zeros.
  var LANGUAGE_SEPARATORS = { fr: "SPACE_COMMA", de: "PERIOD_COMMA", es: "PERIOD_COMMA", it: "PERIOD_COMMA", pt: "PERIOD_COMMA", nl: "PERIOD_COMMA" };
  function numberFormats(names, spec, features) {
    if (!features || features.columnFormats !== true) { return null; }
    var columns = {};
    spec.columns.forEach(function (column) { columns[trimmed(column.name)] = column; });
    var separators = LANGUAGE_SEPARATORS[trimmed(features.language).toLowerCase().split(/[-_]/)[0]] || "COMMA_PERIOD";
    var formats = {};
    ensureArray(names).forEach(function (name) {
      var key = trimmed(name);
      var base = /^(sum|avg|min|max)_/.test(key) ? key.substring(key.indexOf("_") + 1) : key;
      var column = columns[base];
      if (!column || NUMERIC_TYPES.indexOf(trimmed(column.type)) < 0) { return; }
      var format = { separators: separators };
      var decimals = columnDecimals(spec, column);
      if (decimals >= 2) { format.decimals = Math.min(decimals, 6); }
      formats[key] = format;
    });
    return Object.keys(formats).length ? formats : null;
  }
  // The decimals a number column asks: those of its spec, else those of its Baserow column, else none.
  function columnDecimals(spec, column) {
    var field = spec.fieldSpecs ? spec.fieldSpecs[trimmed(column.name).toLowerCase()] : null;
    if (field && field.decimals != null) { return Number(field.decimals); }
    return column.number_decimal_places != null ? Number(column.number_decimal_places) : 0;
  }

  // The names of the data views of a dashboard, in the order of the page: a save reads them again.
  function dashboardNames(k, board) {
    var names = [];
    if (board.breakdown) { names.push(k + "_breakdown"); }
    if (board.given) { names.push(k + "_chart"); }
    board.charts.forEach(function (chart) { names.push(k + "_chart_" + (chart.kind === "month" ? "month" : slug(chart.column))); });
    if (board.recent) { names.push(k + "_recent"); }
    return names;
  }

  function cardsPerLine(count) {
    return count >= 4 ? 4 : Math.max(1, count);
  }

  // The rows of the KPI cards, computed in the viewer from the groups of the breakdown card list (api.rows): the count and
  // the totals of each group added up, an average as a total over a count, a minimum or a maximum over the groups. A cell
  // comes as a value or as { value } (a choice as { id, value, color }).
  function kpiExpression(listName, breakdown, kpis, language) {
    var locale = language === "fr" ? "fr-FR" : "en-US";
    function values(kpi) { return kpi.values && kpi.values.length ? JSON.stringify(kpi.values) : "null"; }
    var rows = kpis.map(function (kpi) {
      var digits = kpi.column && breakdown.decimals[kpi.column] != null ? breakdown.decimals[kpi.column] : 2;
      var value;
      if (kpi.op === "count") { value = "fmt(total(pick(" + values(kpi) + "), 'count'), 0)"; }
      else if (kpi.op === "sum") { value = "fmt(total(pick(" + values(kpi) + "), " + JSON.stringify(kpi.key) + "), " + digits + ")"; }
      else if (kpi.op === "avg") { value = "(l => { const c = total(l, 'count'); return fmt(c ? total(l, " + JSON.stringify(kpi.key) + ") / c : null, " + Math.max(1, digits) + "); })(pick(" + values(kpi) + "))"; }
      else { value = "(l => fmt(l.length ? Math." + kpi.op + "(...l) : null, " + digits + "))(pick(" + values(kpi) + ").map(r => raw(r[" + JSON.stringify(kpi.key) + "])).filter(v => v !== null && v !== '' && isFinite(Number(v))).map(Number))"; }
      return "  { Label: " + JSON.stringify(kpi.label) + ", Value: " + value + ", Hint: " + JSON.stringify(kpi.hint || "") + " }";
    });
    return "(() => {\n" +
      "const rows = api.rows(" + JSON.stringify(listName) + ") || [];\n" +
      "const raw = c => (c != null && typeof c === 'object' && !Array.isArray(c) && 'value' in c) ? c.value : c;\n" +
      "const text = c => { c = raw(c); if (Array.isArray(c)) { c = raw(c[0]); } return c == null ? '' : String(typeof c === 'object' ? (c.value == null ? '' : c.value) : c); };\n" +
      "const num = c => { const n = Number(raw(c)); return isFinite(n) ? n : 0; };\n" +
      "const fmt = (n, d) => (n == null || !isFinite(n)) ? '-' : Number(n).toLocaleString(" + JSON.stringify(locale) + ", { maximumFractionDigits: d });\n" +
      "const pick = v => v ? rows.filter(r => v.indexOf(text(r[" + JSON.stringify(breakdown.column) + "])) >= 0) : rows;\n" +
      "const total = (l, key) => l.reduce((s, r) => s + num(r[key]), 0);\n" +
      "return [\n" + rows.join(",\n") + "\n];\n})()";
  }

  // The colors of the values of a status on the cards of the breakdown: a done value green, a late one red...
  function toneRules(column, values, name) {
    var D = design();
    var cases = values.filter(function (value) { return D.tone(value); }).map(function (value) {
      var tone = D.tone(value);
      return { when: { condVisible: "and", conds: [{ subject: "row", operator: "equals", val1: { column: column }, val2: { type: "text", str: value } }], groups: [] },
        effect: { borderColor: tone === "info" ? "primary" : tone } };
    });
    return cases.length ? [{ id: "tone_" + slug(column), name: name, enabled: true, kind: "cases", apply: { to: "card" }, cases: cases }] : [];
  }

  // The components of a dashboard page and the outline of what they show. options: { features, formFlow, formTitle }.
  // A dashboard with a breakdown knows whether its table has rows: a hidden field reads the groups of the breakdown
  // (empty, loading or data). On an empty table the KPI read 0 and the rest gives way to one card saying the dashboard
  // fills in from the first record, with the button of the entry form; the breakdown stays on the page (hidden, it would
  // not read its rows again) and the style sheet of the page hides the empty box of the card lists.
  function dashboardFields(app, board, spec, k, t, claim, names, options) {
    var D = design();
    var theme = app.theme;
    var opts = options || {};
    var fields = [];
    var notes = [];
    var look = D.cardsLook(theme);
    var breakdownName = k + "_breakdown";
    var stateName = board.breakdown ? k + "_board_state" : null;
    function bare(margin) { return { margin: margin || "0 0 16px 0", padding: "0", border: "0", backgroundColor: "transparent" }; }
    function whenRows(item) {
      if (stateName) { item.visibleIf = { field: stateName, operator: "different", value: "empty" }; }
      return item;
    }
    function title(name, text, hint) {
      fields.push(whenRows({ type: "description", name: claim(name, "a title"), description: D.sectionTitle(theme, text, hint), boxStyle: bare("8px 0 12px 0") }));
    }
    function gallery(name, config, source) {
      var item = { type: "gallery", name: name, boxStyle: bare("0 0 16px 0"), config: config };
      Object.keys(look).forEach(function (key) { config[key] = look[key]; });
      if (source) { item.source = source; }
      return item;
    }
    if (stateName) {
      fields.push({ type: "text", name: claim(stateName, "the state of the dashboard"), label: t.boardState, disabled: true, visibleIf: { never: true },
        defaultFrom: { source: "expression", mode: "reactive", expression: "(function () { var rows = api.rows(" + JSON.stringify(breakdownName) + ") || []; " +
          "return rows.length ? \"data\" : (api.loading(" + JSON.stringify(breakdownName) + ") ? \"loading\" : \"empty\"); })()" } });
    }
    if (board.kpis.length) {
      var n = cardsPerLine(board.kpis.length);
      fields.push(gallery(claim(k + "_kpis", "the KPI"), {
        rowsFrom: "expression",
        rowsExpression: { str: kpiExpression(breakdownName, board.breakdown, board.kpis, app.language), type: "ts" },
        columns: [{ name: "Label" }, { name: "Value" }, { name: "Hint" }],
        galleryTemplate: { str: D.kpiTemplate(theme), html: true, type: "html" },
        cardsPerLine: n, cardsPerLineTablet: Math.min(n, 2), cardsPerLinePhoneL: Math.min(n, 2), cardsPerLinePhoneP: Math.min(n, 2)
      }));
      notes.push(k + "_kpis: " + board.kpis.map(function (kpi) { return kpi.label + " (" + kpi.op + (kpi.column ? " " + kpi.column : "") + (kpi.values && kpi.values.length ? " of " + kpi.values.join("|") : "") + ")"; }).join(", "));
    }
    if (stateName) {
      var emptyChildren = [{ type: "description", name: claim(k + "_board_empty_text", "the empty state"), description: D.emptyHtml(theme, t.emptyTitle, t.emptyText), boxStyle: bare("0 0 16px 0") }];
      if (opts.formFlow) {
        var add = button(claim(k + "_board_empty_add", "a button"), opts.formTitle || t.formTitle, "add", "primary", opts.formFlow);
        add.expand = "false";
        add.justify = "center";
        add.boxStyle = bare("0");
        emptyChildren.push(add);
      }
      fields.push({ type: "layout", name: claim(k + "_board_empty", "the empty state"), cols: cols([12]), tablet: cols([12]), phoneL: cols([12]), phoneP: cols([12]),
        style: "st_card", boxStyle: { margin: "0 0 24px 0", padding: "32px 24px" }, visibleIf: { field: stateName, operator: "equals", value: "empty" },
        layoutChildrenStyle: { "default": { margin: "0", padding: "0", border: "0", backgroundColor: "transparent" } }, children: emptyChildren });
      notes.push(k + "_board_empty: shown while the table has no row, with " + (opts.formFlow ? "the button of the entry form" : "no button"));
    }
    if (board.breakdown) {
      var b = board.breakdown;
      title(k + "_breakdown_title", t.byColumn(b.column));
      var config = {
        galleryTemplate: { str: D.groupTemplate(theme, b.column, "count", b.hintKey, b.hintColumn || ""), html: true, type: "html" },
        galleryPaging: "all",
        cardsPerLine: cardsPerLine(b.values.length), cardsPerLineTablet: Math.min(cardsPerLine(b.values.length), 2), cardsPerLinePhoneL: 2, cardsPerLinePhoneP: 2
      };
      var rules = b.status ? toneRules(b.column, b.values, app.language === "fr" ? "Couleur de " + lowerFirst(b.column) : lowerFirst(b.column) + " colors") : [];
      if (rules.length) { config.formatRules = rules; }
      var hintFormats = b.hintKey ? numberFormats([b.hintKey], spec, opts.features) : null;
      if (hintFormats) { config.columnFormats = hintFormats; }
      fields.push(gallery(claim(breakdownName, "the breakdown"), config, { table: spec.table, columns: b.columns, groupBy: b.column, aggregations: b.aggregations.join(",") }));
      notes.push(breakdownName + ": a card per " + b.column + " (" + b.aggregations.map(function (item) { return item.split("=")[0]; }).join(", ") + "), the source of the KPI");
    }
    var charts = [];
    if (board.given) {
      var g = board.given;
      charts.push(surface({ type: "chart", name: claim(k + "_chart", "the chart"), label: t.chartLabel(g.groupBy), config: { type: g.chart, height: "320" }, source: { table: spec.table, columns: g.columns, groupBy: g.groupBy, aggregations: g.aggregations.join(",") } }, "st_data"));
      notes.push(k + "_chart: " + g.chart + " grouped by " + g.groupBy + ", " + g.aggregations.join(", "));
    }
    board.charts.forEach(function (chart) {
      var name = claim(k + "_chart_" + (chart.kind === "month" ? "month" : slug(chart.column)), "a chart");
      var item = { type: "chart", name: name, label: chart.label, config: { type: chart.chart, height: "300" },
        source: { table: spec.table, columns: chart.aggregation ? [chart.column, chart.aggregation.split(":")[1].split("=")[0]] : [chart.column], groupBy: chart.column, aggregations: chart.aggregation || "count=" + t.kpiCount } };
      if (chart.kind === "month") {
        item.source.sort = chart.column;
        item.source.filter = { column: chart.column, operator: "not_empty" };
        item.xAxis = { format: "month_short" };
      }
      charts.push(surface(item, "st_data"));
      notes.push(name + ": " + chart.chart + (chart.aggregation ? " of " + chart.aggregation.split("=")[0] : "") + " by " + (chart.kind === "month" ? "month (formula column " + chart.column + ")" : chart.column));
    });
    if (charts.length > 1) {
      charts.forEach(function (chart) { chart.style = "st_panel"; delete chart.boxStyle; });
      fields.push(whenRows({ type: "layout", name: claim(k + "_charts", "the charts"), cols: cols(charts.map(function () { return 6; })), tablet: cols(charts.map(function () { return 6; })), phoneL: cols([12]), phoneP: cols([12]),
        boxStyle: CARD_ROW, layoutChildrenStyle: { "default": { margin: "0", padding: "0" } }, children: charts }));
    } else if (charts.length) {
      fields.push(whenRows(charts[0]));
    }
    if (board.recent) {
      title(k + "_recent_title", board.recent.label, board.recent.hint);
      var source = { table: spec.table, columns: board.recent.columns };
      if (board.recent.sort) { source.sort = board.recent.sort; }
      var recentConfig = gridLook(board.recent.columns, spec, opts.features);
      recentConfig.gridRowsPerPage = 5;
      recentConfig.gridToolbarEnabled = false;
      recentConfig.gridFiltersEnabled = false;
      recentConfig.gridFooterEnabled = false;
      fields.push(whenRows(surface({ type: "grid", name: claim(k + "_recent", "the latest rows"), AutoSizeColumns: false, source: source, config: recentConfig }, "st_data")));
      notes.push(k + "_recent: the 5 latest" + (board.recent.sort ? " by " + board.recent.sort : "") + ", columns " + board.recent.columns.join(", "));
    }
    // the empty box of a card list, under the empty state of the dashboard (the box while loading stays)
    var page = stateName ? { styleSheet: ".c8o-gallery-empty:not(.c8o-gallery-loading) { display: none; }\n" } : null;
    return { fields: fields, notes: notes, page: page };
  }

  // The colors of the theme on every button that has a variant, unless a color was written for it.
  function paintButtons(pages, D, theme) {
    function visit(list) {
      ensureArray(list).forEach(function (item) {
        if (!item || typeof item !== "object") { return; }
        if (theme.themed) {
          // the styles of the product instead of the named styles of the surfaces and the colors of the buttons
          if (item.type === "button" && item.variant && item.style == null && D.buttonStyle(item.variant)) { item.style = D.buttonStyle(item.variant); }
          // a card or a panel side by side with others keeps its gutter: the styles of the product have no margin
          if ((item.style === "st_card" || item.style === "st_panel") && !(item.boxStyle && item.boxStyle.margin)) {
            item.boxStyle = item.boxStyle || {};
            item.boxStyle.margin = "8px";
          }
          if (typeof item.style === "string") { item.style = D.styleId(theme, item.style); }
          if (item.config && typeof item.config.style === "string") { item.config.style = D.styleId(theme, item.config.style); }
          // the header of the page names what the section holds: no title over it (C8Oforms writes it with its own style)
          if (item.type === "section") { delete item.title; }
        } else if (item.type === "button" && item.variant) {
          var colors = D.button(theme, item.variant);
          Object.keys(colors).forEach(function (key) {
            if (key === "componentBoxStyle") { item.componentBoxStyle = item.componentBoxStyle || colors.componentBoxStyle; return; }
            if (item[key] == null) { item[key] = colors[key]; }
          });
        }
        visit(item.children);
        visit(item.fields);
      });
    }
    pages.forEach(function (page) { visit(page.fields); });
  }

  function escapeHtml(value) {
    return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // A read-only field showing a column of the row selected in the list. The selected row is the raw Baserow row (a text,
  // number or date as is, a single select { id, value, color }, a link or a multiple select a list of { id, value }) or,
  // with lean cells, cells wrapped in { value }: defaultFrom column reads its text whatever the shape.
  function detailField(column, name, listName, app, t) {
    var type = trimmed(column.type);
    var field = { type: "text", name: name, label: column.name, disabled: true, style: "st_readonly" };
    var cell = "(fields[" + JSON.stringify(listName) + "] ? fields[" + JSON.stringify(listName) + "][" + JSON.stringify(column.name) + "] : null)";
    if (type === "date") {
      field.type = "datetime";
      field.display_format = app.language === "fr" ? "DD/MM/YYYY" : "MM/DD/YYYY";
      field.picker_format = field.display_format;
      field.defaultFrom = { source: "field", field: listName, column: column.name, mode: "reactive", fallback: "" };
    } else if (type === "boolean") {
      field.defaultFrom = { source: "expression", mode: "reactive", expression: "(function (c) { var v = c != null && typeof c === 'object' ? c.value : c; return v === true || v === 'true' ? " + JSON.stringify(t.yesNo[0]) + " : (v === false || v === 'false' ? " + JSON.stringify(t.yesNo[1]) + " : ''); })" + cell };
    } else {
      field.defaultFrom = { source: "field", field: listName, column: column.name, mode: "reactive", fallback: "" };
    }
    if (type === "long_text") { field.short = false; field.fullWidth = true; }
    return field;
  }

  // A static radio shows the value it submits, and Baserow refuses Oui as a boolean (an unanswered one too). The radio
  // shows Oui and Non; a hidden field named after the column writes true or false from it, false when unanswered.
  function booleanInput(input, spec, t, claim) {
    var fieldSpec = spec.fieldSpecs[input.column.name.toLowerCase()] || {};
    var choice = claim(input.name + "_choice", "a yes/no choice");
    var radio = { type: "radio", name: choice, label: fieldSpec.label || input.column.name, values: [{ value: t.yesNo[0], selected: false }, { value: t.yesNo[1], selected: false }] };
    if (fieldSpec.required) { radio.mandatory = true; }
    var written = { type: "text", name: input.name, label: input.column.name, disabled: true, visibleIf: { never: true },
      defaultFrom: { source: "expression", mode: "reactive", expression: "(function (v) { v = v && typeof v === 'object' ? v.value : v; return v === " + JSON.stringify(t.yesNo[0]) + " ? 'true' : 'false'; })(fields[" + JSON.stringify(choice) + "])" } };
    return [radio, written];
  }

  function inputField(input, spec, entity, app, t) {
    var column = input.column;
    var fieldSpec = spec.fieldSpecs[column.name.toLowerCase()] || {};
    var field = { type: "text", name: input.name, label: fieldSpec.label || column.name };
    if (fieldSpec.required) { field.mandatory = true; }
    if (fieldSpec.placeholder) { field.placeholder = fieldSpec.placeholder; }
    var type = trimmed(column.type);
    if (type === "long_text") { field.short = false; field.fullWidth = true; }
    if (type === "number") { field.config = { type: "number" }; }
    if (type === "email") { field.config = { type: "email" }; }
    if (type === "phone_number") { field.config = { type: "tel" }; }
    if (type === "url") { field.config = { type: "url" }; }
    if (type === "date") {
      field.type = "datetime";
      field.display_format = app.language === "fr" ? "DD/MM/YYYY" : "MM/DD/YYYY";
      field.picker_format = field.display_format;
    }
    if (type === "rating") {
      field.type = "slider";
      field.min = 0;
      field.max = Number(column.max_value) || 5;
      field.step = 1;
    }
    if (type === "single_select") {
      field.type = "select";
      field.source = { table: spec.table, field: column.name };
    }
    if (type === "link_row") {
      var target = spec.links[column.name.toLowerCase()];
      field.type = "select";
      // The linked row id is written (value "id"), its primary field shown: lib_BaseRow writes a text as is and Baserow
      // links the first row of that primary text (Skyjo, a select of player names written into Scores.Joueur, 26/10).
      field.source = { table: target.table, display: target.display, value: "id", sort: target.display };
    }
    var value = fieldSpec.defaultValue;
    if (value === "user" || value === "user.name") { field.defaultFrom = { source: "user", property: "name", fallback: "" }; }
    if (value === "user.email") { field.defaultFrom = { source: "user", property: "email", fallback: "" }; }
    if ((value === "today" || value === "now") && field.type === "datetime") { field.defaultFrom = { source: "clock", property: "today" }; }
    if (field.defaultFrom && ["text", "datetime", "slider"].indexOf(field.type) < 0) { delete field.defaultFrom; }
    return field;
  }

  // What the pages show of each entity, from the actual columns of its table.
  function entityModel(app, entity, table, columns, catalog, columnsByTable) {
    var index = app.entities.indexOf(entity);
    var path = "entities[" + index + "].screens";
    var byName = {};
    columns.forEach(function (column) { byName[trimmed(column.name).toLowerCase()] = column; });
    function column(name, where) {
      var found = byName[trimmed(name).toLowerCase()];
      if (!found) { fail(where, "table " + table.name + " has no column " + name + " (its columns: " + columns.map(function (item) { return item.name; }).join(", ") + ")"); }
      return found;
    }
    var fieldSpecs = {};
    entity.fields.forEach(function (field) { fieldSpecs[field.name.toLowerCase()] = field; });
    // An existing table keeps its order; the fields of the spec choose and order the columns when given. A table
    // reused by its name keeps a primary column the spec does not name (Name of an earlier table on test-nocode): it
    // stays out of the application.
    var ordered = entity.fields.length ? entity.fields.map(function (field) { return column(field.name, "entities[" + index + "].fields"); }) : columns.slice();
    var model = { table: { id: Number(table.id), path: table.path }, tableLabel: Number(table.id) > 0 ? "table " + table.id : "new table " + table.name, columns: ordered, fieldSpecs: fieldSpecs, links: {}, skipped: [] };
    ordered.forEach(function (item) {
      if (trimmed(item.type) !== "link_row") { return; }
      var targetTable = catalogTable(catalog, item.link_row_table_id);
      var targetColumns = targetTable ? columnsByTable(targetTable.id) : [];
      var display = targetColumns.filter(function (targetColumn) { return targetColumn.primary === true; })[0];
      if (targetTable && display) { model.links[trimmed(item.name).toLowerCase()] = { table: { id: Number(targetTable.id), path: targetTable.path }, display: display.name }; }
    });
    model.entered = function (item) {
      if (isReadOnly(item) || ENTERED_TYPES.indexOf(trimmed(item.type)) < 0) { return false; }
      return trimmed(item.type) !== "link_row" || !!model.links[trimmed(item.name).toLowerCase()];
    };
    ordered.forEach(function (item) {
      if (entity.screens.form && !model.entered(item)) { model.skipped.push(item.name + " (" + item.type + "): shown, not entered"); }
    });
    var shown = ordered.filter(function (item) { return ["file", "password"].indexOf(trimmed(item.type)) < 0; });
    var list = entity.screens.list || {};
    model.listColumns = list.columns ? ensureArray(list.columns).map(function (name) { return column(name, path + ".list.columns").name; }) : shown.filter(function (item) { return trimmed(item.type) !== "long_text"; }).slice(0, LIST_COLUMN_LIMIT).map(function (item) { return item.name; });
    if (model.listColumns.length > LIST_COLUMN_LIMIT) { fail(path + ".list.columns", "a list shows at most " + LIST_COLUMN_LIMIT + " columns; the others go on the detail page"); }
    var search = list.search === true ? shown.filter(function (item) { return ["text", "long_text", "email"].indexOf(trimmed(item.type)) >= 0; }).slice(0, 3).map(function (item) { return item.name; }) : ensureArray(list.search);
    model.searchColumns = search.map(function (name) { return column(name, path + ".list.search").name; });
    model.filterColumns = ensureArray(list.filters || list.filter).map(function (name) {
      var found = column(name, path + ".list.filters");
      if (trimmed(found.type) !== "single_select") { fail(path + ".list.filters", found.name + " is a " + found.type + ": a list filters on single select columns; search finds the text ones"); }
      return found.name;
    });
    model.detailColumns = entity.screens.detail ? shown : [];
    var gridColumns = model.listColumns.slice();
    model.detailColumns.forEach(function (item) { if (gridColumns.indexOf(item.name) < 0) { gridColumns.push(item.name); } });
    model.gridColumns = gridColumns;
    if (entity.screens.dashboard) {
      model.dashboard = dashboardModel(app, entity, model, columns, column, path + ".dashboard");
    }
    return model;
  }

  // The values of a single select column (its options).
  function optionValues(item) {
    return ensureArray(item.select_options || item.selectOptions).map(function (option) { return trimmed(option && typeof option === "object" ? option.value : option); }).filter(function (value) { return value.length; });
  }

  // What the dashboard of an entity shows, from the actual columns of its table. The agent may give its chart (groupBy,
  // aggregations, chart) and its KPI (kpis); the rest is composed from the columns:
  // - the breakdown: a card per value of the status (else of the first choice column) with its count, and the totals of
  //   the numbers; it is the source of the KPI, computed over its groups (count, sum, avg, min and max by group work on any
  //   Baserow, a whole-table aggregation needs the c8oforms plugin of Baserow);
  // - KPI cards: the count, the rows still to handle (a status that is neither done nor set aside), the totals and the
  //   average of the numbers;
  // - charts: by another choice column (else by the breakdown) and by month of the first date;
  // - the latest rows, newest first.
  function dashboardModel(app, entity, model, columns, column, path) {
    var board = entity.screens.dashboard;
    var D = design();
    var t = entityTexts(app.language, entity, app.entities.length > 1);
    var out = { charts: [], kpis: [], breakdown: null, recent: null, refresh: [] };
    if (trimmed(board.groupBy).length) { out.given = givenChart(app, entity, board, column, path, t); }
    var shown = model.columns.filter(function (item) { return ["file", "password"].indexOf(trimmed(item.type)) < 0; });
    var selects = shown.filter(function (item) { return trimmed(item.type) === "single_select" && optionValues(item).length; });
    var boolean = function (item) { var spec = model.fieldSpecs[trimmed(item.name).toLowerCase()]; return !!(spec && spec.fromBoolean); };
    var choices = selects.filter(function (item) { return !boolean(item); });
    var flags = selects.filter(boolean);
    var status = choices.filter(function (item) { return D.isStatus(item.name, optionValues(item)); })[0];
    // A yes/no column saying a row is done (Validé, Paid): its No is what remains to handle.
    var doneFlag = flags.filter(function (item) { return D.tone(item.name) === "success"; })[0];
    var group = board.breakdown != null ? column(board.breakdown, path + ".breakdown") : (status || choices[0] || doneFlag || null);
    if (group && trimmed(group.type) !== "single_select") { fail(path + ".breakdown", group.name + " is a " + group.type + ": the breakdown groups the rows by a single select column"); }
    var numbers = shown.filter(function (item) { return NUMERIC_TYPES.indexOf(trimmed(item.type)) >= 0; });
    var dates = shown.filter(function (item) { return trimmed(item.type) === "date"; });
    var monthColumn = entity.monthField ? columns.filter(function (item) { return trimmed(item.name).toLowerCase() === entity.monthField.name.toLowerCase(); })[0] : null;

    // KPI: the agent's, else composed. Each is { label, hint, op, column, values }.
    var kpis = [];
    if (board.kpis === false) {
      // no KPI cards
    } else if (board.kpis != null) {
      ensureArray(board.kpis).forEach(function (raw, i) {
        var where = path + ".kpis[" + i + "]";
        if (typeof raw === "string") { raw = { value: raw }; }
        if (!raw || typeof raw !== "object") { fail(where, "a KPI is { label, value: count | sum:Column | avg:Column | min:Column | max:Column, values, hint }"); }
        var text = trimmed(raw.value || raw.aggregation || "count");
        var op = (text.indexOf(":") >= 0 ? text.substring(0, text.indexOf(":")) : text).toLowerCase();
        if (KPI_OPERATORS.indexOf(op) < 0) { fail(where + ".value", "value is count, sum:Column, avg:Column, min:Column or max:Column"); }
        var target = null;
        if (op !== "count") {
          target = column(text.substring(text.indexOf(":") + 1), where + ".value");
          if (NUMERIC_TYPES.indexOf(trimmed(target.type)) < 0) { fail(where + ".value", op + " needs a number column, " + target.name + " is a " + target.type); }
        }
        var values = ensureArray(raw.values || raw.where).map(trimmed).filter(function (value) { return value.length; });
        if (values.length && !group) { fail(where + ".values", "values counts the rows of some values of the breakdown column: the table has no single select column to group by"); }
        var label = trimmed(raw.label) || (op === "count" ? (values.length ? values.join(", ") : t.kpiCount) : (op === "sum" ? target.name : t["kpi" + capitalize(op)](target.name)));
        kpis.push({ label: label, hint: trimmed(raw.hint), op: op, column: target && target.name, values: values });
      });
    } else if (group) {
      kpis.push({ label: t.kpiCount, hint: t.kpiCountHint, op: "count" });
      var open = group === doneFlag ? [t.yesNo[1]] : (group === status ? D.openValues(optionValues(group)) : []);
      if (open.length && open.length < optionValues(group).length) {
        kpis.push({ label: t.kpiOpen, hint: group === doneFlag ? group.name + " : " + t.yesNo[1] : t.kpiOpenHint(open), op: "count", values: open });
      }
      numbers.slice(0, 2).forEach(function (item) { kpis.push({ label: item.name, hint: t.kpiSumHint, op: "sum", column: item.name }); });
      if (numbers.length === 1) { kpis.push({ label: t.kpiAvg(numbers[0].name), hint: t.kpiAvgHint, op: "avg", column: numbers[0].name }); }
    }
    if (kpis.length > KPI_LIMIT) { fail(path + ".kpis", "a dashboard shows at most " + KPI_LIMIT + " KPI"); }
    if (kpis.length && !group) { fail(path + ".kpis", "the KPI are computed over the groups of a single select column (breakdown): the table has none"); }

    if (group) {
      // the aggregations the KPI read, the count first; their keys stay count and <operator>_<column>
      var aggregations = ["count=" + t.kpiCount];
      var keys = { count: true };
      var need = function (op, name) {
        var key = op + "_" + name;
        if (!keys[key]) { keys[key] = true; aggregations.push(op + ":" + name + "=" + (op === "sum" ? name : t["kpi" + capitalize(op)](name)).replace(/[,=<>]/g, " ")); }
        return key;
      };
      kpis.forEach(function (kpi) {
        if (kpi.op === "sum" || kpi.op === "avg") { kpi.key = need("sum", kpi.column); }
        if (kpi.op === "min" || kpi.op === "max") { kpi.key = need(kpi.op, kpi.column); }
      });
      var hint = numbers.length ? need("sum", numbers[0].name) : null;
      var readColumns = [group.name];
      kpis.concat(hint ? [{ column: numbers[0].name }] : []).forEach(function (kpi) { if (kpi.column && readColumns.indexOf(kpi.column) < 0) { readColumns.push(kpi.column); } });
      out.breakdown = { column: group.name, values: optionValues(group), status: group === status, columns: readColumns, aggregations: aggregations, hintKey: hint, hintColumn: hint ? numbers[0].name : null, decimals: {} };
      numbers.forEach(function (item) { var spec = model.fieldSpecs[trimmed(item.name).toLowerCase()]; out.breakdown.decimals[item.name] = spec && spec.decimals != null ? spec.decimals : (item.number_decimal_places != null ? Number(item.number_decimal_places) : 2); });
    }
    out.kpis = kpis;

    if (!out.given && board.charts !== false) {
      var other = choices.filter(function (item) { return !group || item.name !== group.name; })[0];
      var by = other || group;
      if (by && by === group && numbers.length) {
        // the cards already count the rows by that column: the chart shares the first number out instead
        out.charts.push({ kind: "category", column: by.name, values: optionValues(by), status: by === status, chart: "donut", label: t.sumBy(numbers[0].name, by.name), aggregation: "sum:" + numbers[0].name + "=" + numbers[0].name.replace(/[,=<>]/g, " ") });
      } else if (by) {
        out.charts.push({ kind: "category", column: by.name, values: optionValues(by), status: by === status, chart: "donut", label: t.byColumn(by.name) });
      }
      if (monthColumn) {
        out.charts.push({ kind: "month", column: monthColumn.name, chart: "bar", label: t.byMonth });
      }
    }
    if (board.recent !== false) {
      var sortBy = dates[0] ? "-" + dates[0].name : "";
      out.recent = { columns: model.listColumns.length ? model.listColumns : shown.slice(0, LIST_COLUMN_LIMIT).map(function (item) { return item.name; }), sort: sortBy, label: t.recentTitle, hint: t.recentHint(!!dates[0]) };
    }
    return out;
  }

  // The chart the agent described: a chart of the rows grouped by a column, with named series.
  function givenChart(app, entity, board, column, path, t) {
    var groupBy = column(board.groupBy, path + ".groupBy").name;
    var chartColumns = [groupBy];
    var aggregations = ensureArray(board.aggregations || "count").map(function (spec) {
      var text = trimmed(spec);
      var label = "";
      if (text.indexOf("=") >= 0) { label = trimmed(text.substring(text.indexOf("=") + 1)); text = trimmed(text.substring(0, text.indexOf("="))); }
      var operator = text.indexOf(":") >= 0 ? trimmed(text.substring(0, text.indexOf(":"))).toLowerCase() : text.toLowerCase();
      if (AGGREGATIONS.indexOf(operator) < 0) { fail(path + ".aggregations", "an aggregation is count or sum:Column, avg:, min:, max:, with an optional =Label"); }
      if (operator === "count") { return "count=" + (label || t.aggregation.count); }
      var target = column(text.substring(text.indexOf(":") + 1), path + ".aggregations");
      if ((operator === "sum" || operator === "avg") && NUMERIC_TYPES.indexOf(trimmed(target.type)) < 0) { fail(path + ".aggregations", operator + " needs a number column, " + target.name + " is a " + target.type); }
      if (chartColumns.indexOf(target.name) < 0) { chartColumns.push(target.name); }
      if (/[,=<>]/.test(label)) { fail(path + ".aggregations", "a label has no comma, =, < or >"); }
      return operator + ":" + target.name + "=" + (label || t.aggregation[operator] + lowerFirst(target.name));
    });
    var chartType = trimmed(board.chart || board.type || "bar").toLowerCase();
    if (["bar", "line", "area", "pie", "donut"].indexOf(chartType) < 0) { fail(path + ".chart", "chart is bar, line, area, pie or donut"); }
    return { groupBy: groupBy, aggregations: aggregations, columns: chartColumns, chart: chartType };
  }

  // ---- Tool --------------------------------------------------------------------------------------------------------

  function specErrorResult(e) {
    return { status: "invalid_spec", saved: false, error: { code: "invalid_spec", path: e.path, message: e.message } };
  }

  // The identities a plan cannot have yet are bound by the creation: not a warning to act on. Nor are, in a plan, the
  // tables it has not created yet, nor the runtime check asked of any expression: the tool's expressions (the detail of
  // a link or a boolean, the value written for a yes/no choice) were checked in the viewer on test-nocode.
  var EXPECTED_BEFORE_CREATION = ["baserow_identity_pending_creation", "context_expression_runtime_check"];
  var EXPECTED_BEFORE_TABLES = ["missing_baserow_table"];
  function compactValidation(validation, tablesPending) {
    var value = validation || {};
    var warnings = ensureArray(value.warnings).filter(function (item) { return EXPECTED_BEFORE_CREATION.indexOf(item && item.code) < 0; });
    var issues = ensureArray(value.issues).filter(function (item) { return !tablesPending || EXPECTED_BEFORE_TABLES.indexOf(item && item.code) < 0; });
    var out = { valid: tablesPending ? !issues.length : value.valid === true, issueCount: issues.length, warningCount: warnings.length };
    if (issues.length) { out.issues = issues.slice(0, 10).map(function (item) { return { code: item.code, message: item.message, path: item.path }; }); }
    if (warnings.length) { out.warnings = warnings.slice(0, 10).map(function (item) { return { code: item.code, message: item.message, path: item.path }; }); }
    return out;
  }

  // options: { project, token }. A plan reads the catalog and the columns and compiles the application without writing
  // anything; an apply creates the tables and fields, then the form.
  C8O.nocodeApp.create = function (rawSpec, options) {
    var opts = options || {};
    var app;
    try {
      app = normalizeSpec(rawSpec);
    } catch (e) {
      if (e && e.specError) { return specErrorResult(e); }
      throw e;
    }
    var apply = app.mode === "apply";
    var listed = C8O.nocodeBaserow.catalogList({ token: opts.token, view: "compact", emptyWorkspaces: false });
    if (!listed || listed.status !== "ok") {
      return { status: listed && listed.status === "auth_required" ? "auth_required" : "error", saved: false, authentication: listed && listed.authentication, error: listed && listed.error };
    }
    var user = trimmed(listed.authentication && listed.authentication.user);
    var catalog = flattenCatalog(listed.workspaces);
    var bearer = "";
    var fieldCache = {};
    function readColumns(tableId) {
      if (!fieldCache[tableId]) {
        var read = C8O.nocodeBaserow.tableFields(tableId, user, bearer);
        bearer = read.bearer || bearer;
        fieldCache[tableId] = ensureArray(read.fields);
      }
      return fieldCache[tableId];
    }
    var result = { status: "ok", mode: app.mode, saved: false };
    try {
      var columnsByEntity = {};
      app.entities.forEach(function (entity, e) {
        if (entity.tableId == null) { return; }
        if (!catalogTable(catalog, entity.tableId)) { fail("entities[" + e + "].table", "table " + entity.tableId + " is not in the Baserow catalog of the authenticated user (nocode-baserow-catalog-list)"); }
        columnsByEntity[entity.key] = readColumns(entity.tableId);
      });
      var target = destination(app, catalog, user);
      if (target.error) { return noCodeUiLabels({ status: "error", saved: false, error: target.error }, target.ui || []); }
      var rowCounts = {};
      var rowCount = function (tableId) {
        if (!hasOwn(rowCounts, tableId)) {
          rowCounts[tableId] = C8O.nocodeBaserow.rowCount ? C8O.nocodeBaserow.rowCount(tableId, bearer) : null;
        }
        return rowCounts[tableId];
      };
      // A new table is never merged into a table of something else that has its name: the application named like an
      // earlier one gets a base of its own; in a base the spec chose, the spec names another table or that one.
      var renames = {};
      var clashes = tableClashes(app, catalog, target.base, readColumns, rowCount, renames);
      var insteadOf = null;
      if (clashes.length) {
        if (target.chosen !== "name") {
          fail("entities[" + clashes[0].entity + "].table", clashText(clashes[0], target.base.name) + ". Give the entity another table name, or that table by its id (\"table\": " +
            clashes[0].table.id + ") with " + (clashes[0].primary || "its primary field") + " as its first text field.");
        }
        insteadOf = { name: target.base.name, id: target.base.id, why: clashes.map(function (clash) { return clashText(clash, target.base.name); }).join("; ") };
        renames = {};
        target = ownBase(app, catalog, target, readColumns, rowCount, renames);
      }
      var schema = buildSchema(app, catalog, target, columnsByEntity, renames);
      result.baserow = { base: { id: target.base.id, name: target.base.name, created: false }, tables: [] };
      var applied = null;
      if (schema) {
        applied = C8O.nocodeBaserow.schemaApply({
          token: opts.token,
          mode: app.mode,
          schema: schema,
          create: { workspace: false, base: true, tables: true, fields: true, views: false, sampleRows: false },
          readBack: false,
          view: "compact"
        });
        result.baserow.actions = ensureArray(applied && applied.actions).map(function (action) { return action.type + (action.table ? " " + action.table : "") + (action.field ? "." + action.field : ""); });
        if (!applied || applied.status !== "ok") {
          result.status = "error";
          result.stage = "baserow";
          result.error = applied && applied.error ? applied.error : { code: "baserow_schema_apply_failed", message: "The Baserow schema could not be applied." };
          result.next = "Nothing was saved in C8Oforms. Fix the cause, then call nocode-app-create again with the same spec: the tables and fields already created are reused.";
          return result;
        }
        if (apply) {
          listed = C8O.nocodeBaserow.catalogList({ token: opts.token, view: "compact", emptyWorkspaces: false });
          catalog = flattenCatalog(listed.workspaces);
          ensureArray(applied.created && applied.created.bases).forEach(function (base) { result.baserow.base = { id: base.id, name: base.name, created: true }; });
          if (result.baserow.base.id == null) {
            var foundBase = catalog.bases.filter(function (base) { return base.workspaceId === target.base.workspaceId && trimmed(base.name).toLowerCase() === trimmed(target.base.name).toLowerCase(); })[0];
            if (foundBase) { result.baserow.base.id = foundBase.id; }
          }
        } else {
          result.baserow.base.created = target.newBase === true;
        }
      }
      if (insteadOf) {
        result.baserow.base.insteadOf = insteadOf.name;
        result.baserow.note = "The application has a base of its own, " + target.base.name + ": " + insteadOf.why + ". Base " + insteadOf.name +
          " and the application using it are unchanged.";
      }
      var model = {};
      var placeholderId = -1;
      var createdTables = {};
      ensureArray(applied && applied.created && applied.created.tables).forEach(function (table) { createdTables[trimmed(table.name).toLowerCase()] = true; });
      ensureArray(applied && applied.actions).forEach(function (action) { if (action.type === "create_table" && action.table) { createdTables[trimmed(action.table).toLowerCase()] = true; } });
      if (schema && apply) { fieldCache = {}; }
      app.entities.forEach(function (entity) {
        var table;
        var columns;
        if (entity.tableId != null) {
          table = catalogTable(catalog, entity.tableId);
          columns = readColumns(entity.tableId);
        } else {
          table = result.baserow.base.id != null ? baseTable(catalog, result.baserow.base.id, entity.tableName) : null;
          if (table) {
            columns = readColumns(table.id);
            // a plan has not renamed nor created yet: the columns as the apply would leave them
            if (!apply) { columns = plannedColumns(entity, columns, renames[entity.key]); }
          } else if (!apply) {
            // A plan has no table yet: the columns are the ones it would create.
            var primaryName = entity.fields.filter(function (item) { return item.type === "text"; })[0].name;
            table = { id: placeholderId--, name: entity.tableName, path: [target.base.workspaceName || "", target.base.name, entity.tableName].join("~>") };
            columns = entity.fields.map(function (field) { return { name: field.name, type: field.type, primary: field.name === primaryName, select_options: (field.options || []).map(function (option) { return { value: option }; }) }; });
            if (entity.monthField) { columns.push({ name: entity.monthField.name, type: "formula", formula_type: "text", read_only: true }); }
          } else {
            fail("entities[" + app.entities.indexOf(entity) + "].table", "table " + entity.tableName + " was not found after the schema was applied");
          }
        }
        var created = entity.tableId == null && createdTables[trimmed(entity.tableName).toLowerCase()] === true;
        model[entity.key] = entityModel(app, entity, table, columns, catalog, readColumns);
        var tableSummary = { id: table.id > 0 ? table.id : null, name: table.name, created: created, columns: model[entity.key].columns.map(function (column) { return column.name; }) };
        // the rows a table already holds: none in a new table (this tool writes no row), those of a table reused as it is
        if (table.id > 0) {
          var held = created ? 0 : rowCount(table.id);
          if (held != null) { tableSummary.rows = held; }
        }
        if (model[entity.key].skipped.length) { tableSummary.notEntered = model[entity.key].skipped; }
        if (renames[entity.key]) { tableSummary.renamed = renames[entity.key].from + " -> " + renames[entity.key].to; }
        result.baserow.tables.push(tableSummary);
      });
      var formOptions = { project: opts.project, token: opts.token };
      var built = buildReduced(app, model, C8O.nocodeForms.servedFeatures ? C8O.nocodeForms.servedFeatures(formOptions) : {});
      result.pages = built.outline.pages;
      if (!apply) {
        var compiled = C8O.nocodeForms.compile(built.reduced, formOptions);
        result.validation = compactValidation(compiled && compiled.validation, placeholderId < -1);
        if (compiled && compiled.repairs) { result.repairs = compiled.repairs; }
        result.status = result.validation.valid ? "ok" : "invalid";
        result.next = result.status === "ok" ? "Nothing was written. Call nocode-app-create again with mode apply to create the tables and the form." : "Fix the spec from the validation issues.";
        return result;
      }
      var saved = C8O.nocodeForms.create(built.reduced, formOptions);
      result.saved = saved && saved.saved === true;
      result.status = saved && saved.status ? saved.status : "error";
      if (saved && saved.id) { result.id = saved.id; result.rev = saved.rev; }
      if (saved && saved.form && saved.form._id) {
        // The Assistant opens the saved form in the No Code Studio editor from these.
        result.form = { _id: String(saved.form._id), _rev: String(saved.form._rev || saved.rev || ""), name: saved.form.name };
      }
      // the bindings in one word when they are ready, their recovery otherwise
      if (saved && saved.bindingFinalization) { result.bindings = saved.bindingFinalization.status === "ready" ? { status: "ready" } : saved.bindingFinalization; }
      // what Baserow did is in tables (created or reused) and in the base: the list of its actions is for a plan
      if (result.baserow && result.saved !== false) { delete result.baserow.actions; }
      result.validation = compactValidation(saved && saved.validation);
      if (saved && saved.repairs) { result.repairs = saved.repairs; }
      if (saved && saved.error) { result.error = saved.error; }
      if (result.saved && result.status === "ok") {
        result.next = "Done: saved, read back and validated by this call. Do not read it again or capture its preview in this turn (no nocode-form-get, " +
          "answer-page or nocode-form-preview-capture for it): tell the user now what it made, from pages and tables above, with the names No Code " +
          "Studio shows (application, pages, tables, fields, buttons), never an id, a rev or a technical name unless they ask. Later changes: " +
          "nocode-form-edit on id " + result.id + ", never nocode-app-create again.";
      } else if (result.saved) {
        result.next = "The form is saved but not finished: follow bindings.recovery on id " + result.id + "; never call nocode-app-create again for this application.";
      } else {
        result.next = "No form was saved" + (schema ? "; the Baserow tables are created and reused if you call nocode-app-create again with the same spec" : "") + ". Fix the cause from validation or error first.";
      }
      return result;
    } catch (e) {
      if (e && e.specError) {
        var invalid = specErrorResult(e);
        if (result.baserow) { invalid.baserow = result.baserow; }
        return invalid;
      }
      return { status: "error", saved: false, baserow: result.baserow, error: { code: "app_create_failed", message: String(e && e.message ? e.message : e) } };
    }
  };

  C8O.nocodeApp.normalizeSpec = normalizeSpec;
  C8O.nocodeApp.buildReduced = buildReduced;
  C8O.nocodeApp.entityModel = entityModel;
})();
