/*
 * The outline of a No Code application, for an agent: what it needs to know before it changes or fills an application,
 * in about 3,000 characters instead of the whole form (80,000 to 120,000 characters for an application nocode-app-create
 * writes, answered in 6 to 9 answer pages).
 *
 * On test-nocode (10/12), the first agent turn after Flash read the same revision of « Suivi de projets » whole 6 times
 * (36 calls, about 100 s) to learn which column its list and its detail show and what its save button writes. The
 * outline says it in one block:
 *  - the application: name, id, revision, language, theme, pages, flows;
 *  - each table it is bound to: its columns with their type (* = the primary field), the choices of a select, its rows;
 *  - each page: the components bound to data (a list, a gallery, a chart, a choice list fed by a column, a field fed by
 *    the selected row), the inputs (* = mandatory), and each button with what its flow does (open a page, save a row to
 *    a table with the columns it writes, refresh, reset, toast); the other components counted.
 *
 * nocode-form-get answers it with outline "app" (js/nocode_forms.js); the Assistant puts it in the context of each No
 * Code turn, read once per revision of the open application. It is kept per user, form and revision for KEEP_MS (the
 * row counts are those of that moment).
 * Requires js/nocode_baserow.js for the tables (columns and rows), read with the Baserow account of the user.
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeAppOutline = C8O.nocodeAppOutline || {};

(function () {
  var api = C8O.nocodeAppOutline;
  api.KEEP_MS = 5 * 60 * 1000;
  api.MAX_ENTRIES = 64;
  // Past this, the pages are cut to their bound components and buttons, then the outline says where it stops.
  api.MAX_CHARS = 6000;
  var STORE_KEY = "lib_ConvertigoMCP.appOutlines";
  var READS_KEY = "lib_ConvertigoMCP.formReads";
  // what a conversation read whole is remembered this long
  api.READS_KEEP_MS = 6 * 60 * 60 * 1000;
  var OPTIONS_SHOWN = 8;
  var INPUT_TYPES = { text: 1, textarea: 1, select: 1, radio: 1, radio_group: 1, checkbox: 1, checkbox_group: 1, datetime: 1, time: 1, slider: 1, file: 1,
    signature: 1, location: 1, barcode: 1, rating: 1 };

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

  function parsed(value) {
    if (value && typeof value === "object" && typeof value.str === "string") { value = value.str; }
    if (typeof value !== "string") { return value && typeof value === "object" ? value : null; }
    try { return JSON.parse(value); } catch (_notJson) { return null; }
  }

  function textOf(value) {
    if (value && typeof value === "object" && typeof value.str === "string") { return trimmed(value.str); }
    return trimmed(value);
  }

  function short(text, max) {
    var value = trimmed(text).replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
    return value.length > max ? value.substring(0, max - 1) + "…" : value;
  }

  function quote(text) {
    return "« " + short(text, 60) + " »";
  }

  function tableIdOf(config) {
    if (!config) { return null; }
    var id = Number(config.table_id_int);
    if (id > 0) { return id; }
    var text = trimmed(config.table_id);
    return /^\d+$/.test(text) && Number(text) > 0 ? Number(text) : null;
  }

  function pathParts(config) {
    var text = trimmed(config && config.table_id);
    return /~>/.test(text) ? text.split("~>").map(trimmed) : [];
  }

  // ---- what the form is bound to ---------------------------------------------------------------------------------------

  // The tables a form reads or writes (its sources, its save actions, the steps of its flows): [{ id, name, base, path }],
  // each once, the id null when the form names a table by its path only.
  api.boundTables = function (form) {
    var tables = [];
    var seen = {};
    function add(config) {
      config = parsed(config);
      if (!config || typeof config !== "object") { return; }
      var id = tableIdOf(config);
      var parts = pathParts(config);
      var key = id != null ? "id:" + id : (parts.length ? "path:" + parts.join("~>") : "");
      if (!key.length) { return; }
      var known = seen[key] || (parts.length ? seen["path:" + parts.join("~>")] : null);
      if (known) {
        // a choice list names the table by its id only, a list by its path too: the names come from either
        if (known.id == null && id != null) { known.id = id; seen["id:" + id] = known; }
        if (!known.path.length && parts.length >= 3) { known.name = parts[2]; known.base = parts[1]; known.path = parts.join("~>"); seen["path:" + known.path] = known; }
        return;
      }
      var table = { id: id, name: parts.length >= 3 ? parts[2] : "", base: parts.length >= 3 ? parts[1] : "", path: parts.join("~>") };
      seen[key] = table;
      if (parts.length) { seen["path:" + table.path] = table; }
      tables.push(table);
    }
    function walk(value, depth) {
      if (!value || typeof value !== "object" || depth > 40) { return; }
      if (Array.isArray(value)) { value.forEach(function (item) { walk(item, depth + 1); }); return; }
      Object.keys(value).forEach(function (key) {
        if (key === "forms_config") { add(value[key]); } else { walk(value[key], depth + 1); }
      });
    }
    walk(form && form.formulaire, 0);
    walk(form && form.flows, 0);
    walk(form && form.actions, 0);
    return tables;
  };

  // ---- the outline (pure: the form and what is known of its tables) --------------------------------------------------

  // What is known of the table a source or a save names: by its id, else by the name of its path, else the only table
  // of the application (a choice list may name none).
  function tableOf(config, tables) {
    var id = tableIdOf(config);
    if (id != null && tables.byId[id]) { return tables.byId[id]; }
    var parts = pathParts(config);
    var name = parts.length >= 3 ? parts[2].toLowerCase() : "";
    var named = name.length ? tables.list.filter(function (table) { return trimmed(table.name).toLowerCase() === name; }) : [];
    if (named.length === 1) { return named[0]; }
    return id == null && !name.length && tables.list.length === 1 ? tables.list[0] : null;
  }

  function tableLabel(config, tables) {
    var known = tableOf(config, tables);
    var id = tableIdOf(config);
    if (id == null && known && known.id != null) { id = known.id; }
    var parts = pathParts(config);
    // a table of the Tables list goes by its name; another one with its id
    if (known && trimmed(known.name).length) { return trimmed(known.name); }
    var name = parts.length >= 3 ? parts[2] : "";
    return name.length ? name + (id != null ? " (" + id + ")" : "") : (id != null ? "table " + id : "a table");
  }

  // A filter of a source in words: column operator value, where a value that reads a field names it.
  function filterText(filter, byId) {
    filter = parsed(filter) || filter;
    if (!filter || typeof filter !== "object") { return ""; }
    function value(val2) {
      var str = textOf(val2);
      var ref = /\$\$START(\d+)\{[\s\S]*?"c8opath":"([^"]*)"/.exec(str);
      if (ref) { return byId[ref[1]] ? byId[ref[1]].name : ref[2]; }
      return str.length ? JSON.stringify(short(str, 30)) : "\"\"";
    }
    function group(item) {
      var parts = ensureArray(item.conds).map(function (cond) {
        var operator = trimmed(cond && cond.operator);
        return trimmed(cond && cond.val1 && (cond.val1.name || cond.val1.displayName)) + " " + operator + (/^(not_)?empty$/.test(operator) ? "" : " " + value(cond && cond.val2));
      }).concat(ensureArray(item.groups).map(function (sub) { var text = group(sub); return text.length ? "(" + text + ")" : ""; }));
      parts = parts.filter(function (text) { return text.length; });
      return parts.join(trimmed(item.condVisible).toLowerCase() === "or" ? " OR " : " AND ");
    }
    return group(filter);
  }

  function sourceText(component, tables, byId) {
    var sources = component.sources || {};
    var out = [];
    Object.keys(sources).forEach(function (key) {
      if (key === "self") { return; }
      var vars = (sources[key] && sources[key].vars) || {};
      var config = parsed(vars.forms_config);
      if (/GetFieldValues$/.test(key)) {
        out.push("choices of " + tableLabel(config, tables) + "." + ensureArray(config && config.columns).join(", "));
        return;
      }
      if (/^lib_BaseRow\./.test(key) && config) {
        var columns = ensureArray(config.columns);
        var hidden = ensureArray(config.hidden);
        var shown = columns.filter(function (name) { return hidden.indexOf(name) < 0; });
        var text = "← " + tableLabel(config, tables) + (shown.length ? " [" + shown.join(", ") + "]" : "") + (hidden.length ? " (read, hidden: " + hidden.join(", ") + ")" : "");
        var groupBy = textOf(vars.forms_tableGroupBy);
        if (groupBy.length) { text += " grouped by " + groupBy; }
        var aggregations = textOf(vars.forms_tableAggregations);
        if (aggregations.length) { text += " {" + aggregations.split(",").map(function (item) { return trimmed(item.split("=")[0]); }).join(", ") + "}"; }
        var filter = filterText(vars.forms_tableFilter, byId);
        if (filter.length) { text += " where " + filter; }
        var sort = textOf(vars.forms_tableSort || vars.forms_sort);
        if (sort.length) { text += " sort " + sort; }
        out.push(text);
        return;
      }
      out.push("← " + key);
    });
    return out.join("; ");
  }

  // Where a field takes its value: the selected row of a list (contextDefault), an expression on other fields.
  function defaultText(component) {
    var declared = component.config && component.config.contextDefault;
    if (declared && typeof declared === "object") {
      if (declared.source === "field") { return "← " + trimmed(declared.field) + (trimmed(declared.column).length ? "." + trimmed(declared.column) : ""); }
      if (declared.source === "user") { return "← user" + (trimmed(declared.property || declared.field).length ? "." + trimmed(declared.property || declared.field) : ""); }
      if (declared.source === "expression") { return "← expression"; }
      if (declared.source === "literal" && trimmed(declared.value).length) { return "= " + JSON.stringify(short(declared.value, 30)); }
    }
    var self = component.sources && component.sources.self && component.sources.self.vars && component.sources.self.vars.selfVar;
    if (self && trimmed(self.type) === "ts") {
      var reads = [];
      var re = /fields\[\s*["']([^"']+)["']\s*\]/g;
      var match;
      while ((match = re.exec(String(self.str))) !== null) { if (reads.indexOf(match[1]) < 0) { reads.push(match[1]); } }
      return "← expression" + (reads.length ? " on " + reads.join(", ") : "");
    }
    return "";
  }

  function inputText(component) {
    var config = component.config || {};
    var type = component.type === "text" && trimmed(config.type).length && config.type !== "text" ? component.type + ":" + config.type : component.type;
    return component.name + (config.mandatory === true ? "*" : "") + " " + type;
  }

  // What a flow does, step by step, in a few words. inputs: the names of the inputs of the form (what forms_AddRow saves
  // when they are named like a column).
  function flowText(flow, ctx, page) {
    var steps = ensureArray(flow && flow.elements).map(function (element) {
      var config = element.config || {};
      switch (element.type) {
        case "push_page": return "→ " + (ctx.pageNames[trimmed(config.targetPage)] || trimmed(config.targetPage) || "?");
        case "pop_page": return "→ back";
        case "refresh_grid": return "refresh " + (ctx.byId[trimmed(config.targetGrid)] ? ctx.byId[trimmed(config.targetGrid)].name : trimmed(config.targetGrid));
        case "reset_fields": return "reset " + (config.scope === "page" ? "page" : (ctx.byId[trimmed(config.targetElement)] ? ctx.byId[trimmed(config.targetElement)].name : "fields"));
        case "toast": return "toast";
        case "submit": return submitText(element, ctx, page);
        default: return trimmed(element.type) || "step";
      }
    });
    // refresh a, refresh b -> refresh a, b
    var out = [];
    steps.forEach(function (step) {
      var last = out.length ? out[out.length - 1] : "";
      if (/^refresh /.test(step) && /^refresh /.test(last)) { out[out.length - 1] = last + ", " + step.substring(8); } else { out.push(step); }
    });
    return out.join(", ");
  }

  function submitText(element, ctx, page) {
    var actions = element.actions || {};
    var keys = Object.keys(actions);
    if (!keys.length) { return "submit the answers"; }
    return keys.map(function (key) {
      var vars = (actions[key] && actions[key].vars) || {};
      var config = parsed(vars.forms_config);
      var label = tableLabel(config, ctx.tables);
      var action = key.replace(/^lib_BaseRow\.forms_/, "");
      var columns = [];
      var values = parsed(vars.forms_values || vars.forms_data || vars.forms_rowData);
      if (values && typeof values === "object" && !Array.isArray(values)) {
        columns = Object.keys(values).map(function (column) { var from = textOf(values[column]); return from.length && from !== column ? column + "←" + short(from, 24) : column; });
      } else if (/AddRow$|UpdateRow$/.test(key)) {
        // forms_AddRow saves the inputs named like a column of the table: those of its columns, else those of the page
        var table = tableOf(config, ctx.tables);
        var known = table && ensureArray(table.columns).length ? table.columns.map(function (column) { return trimmed(column.name); }) : null;
        columns = ctx.inputs.filter(function (input) { return known ? known.indexOf(input.name) >= 0 : input.page === page; }).map(function (input) { return input.name; });
      }
      var verb = /AddRow/.test(action) ? "add a row to " : (/UpdateRow/.test(action) ? "update the row of " : (/DeleteRow/.test(action) ? "delete the row of " : action + " on "));
      return verb + label + (columns.length ? " {" + columns.join(", ") + "}" : "");
    }).join("; ");
  }

  function columnText(column) {
    var type = trimmed(column.type);
    var text = trimmed(column.name) + (column.primary === true || column.primary === "true" ? "*" : "") + " " + (type === "single_select" ? "select" : type);
    var options = ensureArray(column.select_options || column.selectOptions || column.options).map(function (option) {
      return trimmed(option && typeof option === "object" ? option.value : option);
    }).filter(function (value) { return value.length; });
    if (options.length) { text += " [" + options.slice(0, OPTIONS_SHOWN).join("|") + (options.length > OPTIONS_SHOWN ? "|+" + (options.length - OPTIONS_SHOWN) : "") + "]"; }
    if (trimmed(column.link_row_table_id).length) { text += " → table " + trimmed(column.link_row_table_id); }
    if (trimmed(column.formula_type).length && type === "formula") { text += " (" + trimmed(column.formula_type) + ")"; }
    return text;
  }

  function themeText(form) {
    var theme = form && form.config && form.config.theme;
    if (theme && typeof theme === "object") {
      return "theme " + [trimmed(theme.preset), trimmed(theme.color)].filter(function (part) { return part.length; }).join(" ");
    }
    var color = form && form.thumbnail && trimmed(form.thumbnail.color);
    return color.length ? "main color " + color : "";
  }

  // An input whose answer a save by name (forms_AddRow) writes into the column of its name.
  api.savedByName = function (item) {
    var off = item && item.config && (item.config.componentDisabled === true || item.config.componentDisabled === "true");
    return !!(item && INPUT_TYPES[item.type] && !off);
  };
  api.tableIdOf = function (formsConfig) { return tableIdOf(parsed(formsConfig)); };

  // The outline as lines. tables: [{ id, name, base, baseId, columns: [Baserow fields], rows }] (what is known; the
  // columns the form uses otherwise).
  api.lines = function (form, tables, options) {
    var opts = options || {};
    var list = ensureArray(tables);
    var byTable = {};
    list.forEach(function (table) { if (table && table.id != null) { byTable[Number(table.id)] = table; } });
    var formulaire = ensureArray(form && form.formulaire);
    var byId = {};
    formulaire.forEach(function (item) { if (item && item.id != null) { byId[String(item.id)] = item; } });
    var pages = ensureArray(form && form.pages);
    var pageNames = {};
    pages.forEach(function (page) { if (page) { pageNames[trimmed(page.pageTechName)] = trimmed(page.name); } });
    var flows = {};
    ensureArray(form && form.flows).forEach(function (flow) { if (flow && flow.id != null) { flows[String(flow.id)] = flow; } });
    function rootPage(item) {
      var current = item;
      var guard = 0;
      while (current && current.parentRef != null && byId[String(current.parentRef)] && guard++ < 50) { current = byId[String(current.parentRef)]; }
      return trimmed(current && current.config && current.config.page);
    }
    // The inputs a save by name writes: a read-only one too (disabled: its default, its computation and the steps of a
    // flow still fill it, and it is saved with the answer), not one turned off (componentDisabled: as if it did not
    // exist). Leaving the read-only ones out made an agent believe its computed columns were no longer written (10/12).
    var inputs = formulaire.filter(api.savedByName).map(function (item) {
      return { name: trimmed(item.name), page: rootPage(item) };
    });
    var ctx = { tables: { byId: byTable, list: list.filter(function (table) { return !!table; }) }, byId: byId, pageNames: pageNames, inputs: inputs };

    var lines = [];
    var head = "Application " + quote(form && form.name) + " (id " + trimmed(opts.id || (form && form._id)) + ", rev " + trimmed(opts.rev || (form && form._rev)) +
      (trimmed(form && form.lang).length ? ", " + trimmed(form.lang) : "") + ")";
    var facts = [pages.length + " page" + (pages.length === 1 ? "" : "s"), Object.keys(flows).length + " flows", formulaire.length + " components"];
    var theme = themeText(form);
    if (theme.length) { facts.push(theme); }
    lines.push(head + ": " + facts.join(", ") + ".");

    if (list.length) {
      lines.push("Tables (No Code database):");
      list.forEach(function (table) {
        var where = (trimmed(table.name) || "table") + " (table " + (table.id != null ? table.id : "?") + (trimmed(table.base).length ? ", database " + quote(table.base) + (table.baseId != null ? " " + table.baseId : "") : "") +
          (table.rows != null ? ", " + table.rows + " row" + (table.rows === 1 ? "" : "s") : "") + ")";
        var columns = ensureArray(table.columns);
        lines.push("- " + where + (columns.length ? ": " + columns.map(columnText).join(", ") : (table.error ? ": columns not read (" + table.error + ")" : "")));
      });
      lines.push("(* after a column: its primary field. Rows as counted when this outline was read.)");
    }

    lines.push("Pages (component names as nocode-form-get component/page take them; * = mandatory):");
    var detailed = [];
    pages.forEach(function (page, index) {
      var tech = trimmed(page.pageTechName);
      var onPage = formulaire.filter(function (item) { return item && rootPage(item) === tech; });
      var bound = [];
      var fields = [];
      var buttons = [];
      var other = {};
      onPage.forEach(function (item) {
        var config = item.config || {};
        var source = sourceText(item, ctx.tables, byId);
        if (item.type === "button") {
          var flow = flows[trimmed(item.flow)];
          var state = item.conditions && item.conditions.buttonStateIf;
          var when = "";
          if (state && ensureArray(state.conds).length) {
            when = " (disabled while " + ensureArray(state.conds).map(function (cond) { return trimmed(cond.val1 && cond.val1.name) + " " + trimmed(cond.operator).replace(/_/g, " "); }).join(" and ") + ")";
          }
          buttons.push(item.name + " " + quote(config.label || config.text || item.name) + (flow ? ": " + (flowText(flow, ctx, tech) || "no step") : (trimmed(item.flow).length ? ": flow " + item.flow : "")) + when);
          return;
        }
        if (source.length && INPUT_TYPES[item.type]) {
          fields.push(inputText(item) + " (" + source + ")");
          return;
        }
        if (source.length) {
          bound.push(item.type + " " + item.name + (trimmed(config.type).length && ["chart"].indexOf(item.type) >= 0 ? " (" + config.type + ")" : "") + " " + source);
          return;
        }
        var from = defaultText(item);
        if (INPUT_TYPES[item.type] && from.length) {
          fields.push(item.name + " " + from);
          return;
        }
        if (INPUT_TYPES[item.type]) {
          fields.push(inputText(item));
          return;
        }
        other[item.type] = (other[item.type] || 0) + 1;
      });
      var parts = [];
      if (bound.length) { parts.push("data: " + bound.join("; ")); }
      if (fields.length) { parts.push("fields: " + fields.join(", ")); }
      if (buttons.length) { parts.push("buttons: " + buttons.join("; ")); }
      var others = Object.keys(other).map(function (type) { return other[type] + " " + type; });
      if (others.length) { parts.push("+ " + others.join(", ")); }
      detailed.push({ head: (index + 1) + ". " + quote(page.name), parts: parts, bound: bound, buttons: buttons });
    });
    detailed.forEach(function (page) { lines.push(page.head + (page.parts.length ? ": " + page.parts.join(" | ") : ": empty")); });

    // flows no button runs (on load, on change...): named, with their steps
    var usedFlows = {};
    formulaire.forEach(function (item) { if (item && trimmed(item.flow).length) { usedFlows[trimmed(item.flow)] = true; } });
    var others = Object.keys(flows).filter(function (id) { return !usedFlows[id] && ensureArray(flows[id].elements).length; }).map(function (id) {
      return id + ": " + flowText(flows[id], ctx, "");
    });
    if (others.length) { lines.push("Flows run by no button: " + others.join("; ")); }
    lines.push("Read a part with nocode-form-get {id, component | page | flow} (names above), a word with find; the whole form only with whole:true.");

    var text = lines.join("\n");
    if (text.length > api.MAX_CHARS) {
      // the bound components and the buttons only, then a cut
      var start = lines.indexOf("Pages (component names as nocode-form-get component/page take them; * = mandatory):") + 1;
      var kept = lines.slice(0, start);
      detailed.forEach(function (page) {
        var compact = [];
        if (page.bound.length) { compact.push("data: " + page.bound.join("; ")); }
        if (page.buttons.length) { compact.push("buttons: " + page.buttons.join("; ")); }
        kept.push(page.head + (compact.length ? ": " + compact.join(" | ") : ""));
      });
      kept.push(lines[lines.length - 1]);
      lines = kept;
      text = lines.join("\n");
      if (text.length > api.MAX_CHARS) {
        lines = [];
        var size = 0;
        for (var i = 0; i < kept.length; i++) {
          if (size + kept[i].length + 1 > api.MAX_CHARS - 160) { break; }
          lines.push(kept[i]);
          size += kept[i].length + 1;
        }
        lines.push("(Outline cut at " + api.MAX_CHARS + " characters: read the other pages with nocode-form-get page, by name or number.)");
      }
    }
    return lines;
  };

  // ---- in the engine: the tables read with the account of the user, kept per revision ---------------------------------

  // The store the engine shares between requests (context.server), and its maps: replaced by the tests.
  api.store = function () {
    try { return typeof context !== "undefined" && context && context.server ? context.server : null; } catch (_noContext) { return null; }
  };
  api.newMap = function () {
    return new java.util.concurrent.ConcurrentHashMap();
  };
  api.now = function () {
    return new Date().getTime();
  };

  // context.server has no putIfAbsent: the first call of the engine creates the map, once.
  function sharedMap(key) {
    var server = api.store();
    if (!server) { return null; }
    var map = server.get(key);
    if (map == null) {
      var create = function () {
        if (server.get(key) == null) { server.set(key, api.newMap()); }
        return server.get(key);
      };
      try { map = new Packages.org.mozilla.javascript.Synchronizer(create, server)(); } catch (_noSynchronizer) { map = null; }
      if (map == null || typeof map.get !== "function") { map = create(); }
    }
    return map;
  }

  function now() {
    return api.now();
  }

  // The tables of the form with their columns and rows, read with the Baserow account of the user: by id, else by the
  // name of their path in the catalog.
  function readTables(form, user, token) {
    if (typeof C8O.nocodeBaserow === "undefined" || typeof C8O.nocodeBaserow.tableFields !== "function") {
      include("js/nocode_baserow.js");
    }
    var bound = api.boundTables(form);
    var catalog = null;
    var bearer = "";
    return bound.slice(0, 8).map(function (table) {
      var out = { id: table.id, name: table.name, base: table.base };
      try {
        if ((out.id == null && table.path.length) || (out.id != null && !out.name.length)) {
          catalog = catalog || C8O.nocodeBaserow.tableIndex(token) || [];
          var found = catalog.filter(function (item) { return out.id != null ? Number(item.id) === out.id : trimmed(item.path) === table.path; })[0];
          if (found) {
            out.id = Number(found.id);
            var parts = trimmed(found.path).split("~>");
            if (!out.name.length) { out.name = trimmed(found.name); }
            if (!out.base.length && parts.length >= 3) { out.base = parts[1]; }
          }
        }
        if (out.id == null) { out.error = "not found in the catalog"; return out; }
        var read = C8O.nocodeBaserow.tableFields(out.id, user, bearer);
        bearer = read.bearer || bearer;
        out.columns = ensureArray(read.fields);
        var rows = C8O.nocodeBaserow.rowCount(out.id, bearer);
        if (rows != null) { out.rows = rows; }
      } catch (e) {
        out.error = short(e && e.message ? e.message : e, 120);
      }
      return out;
    });
  }

  // The outline of a saved form for its user: kept KEEP_MS per user, form and revision.
  api.read = function (form, user, token) {
    var key = trimmed(user) + "|" + trimmed(form && form._id) + "|" + trimmed(form && form._rev);
    var cache = sharedMap(STORE_KEY);
    var at = now();
    if (cache) {
      var kept = cache.get(key);
      if (kept != null && at - Number(kept.at) < api.KEEP_MS) { return { lines: JSON.parse(String(kept.text)), cached: true }; }
    }
    var lines = api.lines(form, readTables(form, user, token));
    if (cache) {
      if (cache.size() >= api.MAX_ENTRIES) {
        var oldest = null;
        var keys = cache.keySet().toArray();
        for (var i = 0; i < keys.length; i++) {
          var entry = cache.get(keys[i]);
          if (entry == null || at - Number(entry.at) >= api.KEEP_MS) { cache.remove(keys[i]); continue; }
          if (oldest == null || Number(entry.at) < Number(cache.get(oldest).at)) { oldest = keys[i]; }
        }
        if (cache.size() >= api.MAX_ENTRIES && oldest != null) { cache.remove(oldest); }
      }
      cache.put(key, { at: at, text: JSON.stringify(lines) });
    }
    return { lines: lines, cached: false };
  };

  // ---- what a conversation read whole --------------------------------------------------------------------------------

  // The revision of a form this conversation read whole, and when: { rev, at } or null.
  api.wholeRead = function (conversationId, formId) {
    var reads = sharedMap(READS_KEY);
    if (!reads || !trimmed(conversationId).length) { return null; }
    var mine = reads.get(trimmed(conversationId));
    var entry = mine ? mine.get(trimmed(formId)) : null;
    if (entry == null) { return null; }
    var parts = String(entry).split("|");
    var at = Number(parts[1]);
    return now() - at < api.READS_KEEP_MS ? { rev: parts[0], at: at } : null;
  };

  api.rememberWholeRead = function (conversationId, formId, rev) {
    var reads = sharedMap(READS_KEY);
    if (!reads || !trimmed(conversationId).length) { return; }
    var at = now();
    reads.putIfAbsent(trimmed(conversationId), api.newMap());
    reads.get(trimmed(conversationId)).put(trimmed(formId), trimmed(rev) + "|" + at);
    // the conversations of more than READS_KEEP_MS go
    if (reads.size() > 200) {
      var keys = reads.keySet().toArray();
      for (var i = 0; i < keys.length; i++) {
        var forms = reads.get(keys[i]);
        var values = forms ? forms.values().toArray() : [];
        var fresh = false;
        for (var j = 0; j < values.length; j++) { if (at - Number(String(values[j]).split("|")[1]) < api.READS_KEEP_MS) { fresh = true; break; } }
        if (!fresh) { reads.remove(keys[i]); }
      }
    }
  };
})();
