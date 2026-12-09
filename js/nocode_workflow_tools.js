/*
 * The workflow tools of a No Code Studio user (nocode-workflow-list, nocode-workflow-get, nocode-workflow-create,
 * nocode-workflow-update, nocode-workflow-form-create, nocode-workflow-publish): Tigo builds a workflow end to end as
 * the Workflow Studio of No Code Studio does (menu Workflows): from a template or a published form, its fields, steps,
 * roles and actions, the No Code Studio forms of its start and of its steps made by the form generator, then its
 * publication with its forms.
 *
 * They act as the user of the No Code token (a C8Oforms user), through the internal session of js/workflow_tools.js:
 * the engine gives that user the roles it gives on the Workflows page (lib_WorkflowEngine.rolesSequence, the symbols
 * lib_WorkflowEngine.designers and lib_WorkflowEngine.admins), and checks every right itself; the bridge
 * (lib_WorkflowEngine_c8oforms) creates and publishes the forms with the C8Oforms rights of that user. Nothing here
 * grants a role, reads or writes the workflow database, or names another user.
 *
 * Tigo writes a workflow as No Code Studio writes a form: values as C8Oforms text templates ({{ field }},
 * {{ api.user.email }}...), conditions as C8Oforms conditions ({ field, operator, value }, all, any, never), the people of
 * a step as groups of No Code Studio, users by their e-mail address (stored as the user of the sharing dialog,
 * C8Oreserved_<login>), the requester, anyone, or the roles of a role directory (a table of the no-code database). The
 * =expressions of the engine stay internal: nocode-workflow-get shows them converted (lib_WorkflowEngine.workflowSyntaxConvert),
 * nocode-workflow-update converts the ones it is sent, and keeps and names the ones that have no equivalent.
 * Requires js/workflow_tools.js; js/nocode_baserow.js when loaded checks a role directory (and reads its roles when the bridge
 * cannot).
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeWorkflowTools = C8O.nocodeWorkflowTools || {};

(function (api) {
  var tools = C8O.workflowTools.internal;
  var run = tools.run, refusal = tools.refusal, draftView = tools.draftView, validationOf = tools.validationOf;
  var requireKey = tools.requireKey, jsonArgument = tools.jsonArgument, badArgument = tools.badArgument;
  var failure = tools.failure, trimmed = tools.trimmed, isObject = tools.isObject, clone = tools.clone;
  var bool = tools.bool, integer = tools.integer, isTrue = tools.isTrue, loadedProjects = tools.loadedProjects;
  var mergePatch = tools.mergePatch;
  var BRIDGE = tools.BRIDGE_PROJECT, UI = tools.UI_PROJECT;
  var KINDS = { start: true, step: true, invite: true };
  var NEW_REQUEST = { fr: "Nouvelle demande", es: "Nueva solicitud", it: "Nuova richiesta", "zh-CN": "新申请" };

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

  // Without the engine or the bridge, the workflows of No Code Studio do not exist on this server: the user's
  // administrator loads them, Tigo cannot.
  function unavailable() {
    return noCodeUiLabels(failure("unavailable", "workflows_unavailable",
      "This server has no workflows: No Code Studio needs lib_WorkflowEngine, lib_WorkflowEngine_c8oforms and " +
      "lib_WorkflowEngine_ui_ngx for them (its menu Workflows shows when they are loaded). Tell the user to ask their " +
      "administrator to load them; nothing else can be done here."), ["workflows"]);
  }

  var OPTIONS = { nocode: true, missing: unavailable };

  // The engine runs the workflows, the bridge makes their forms, the application shows them to their users. Checked
  // before any session: a server without them answers the same to everyone.
  function librariesLoaded() {
    var loaded = loadedProjects();
    return !!(loaded[tools.ENGINE_PROJECT] && loaded[BRIDGE] && loaded[UI]);
  }

  // The answers of the engine and of js/workflow_tools.js name the tools of a developer: a No Code user has the
  // nocode-workflow-* ones, and asks their administrator for a role.
  var RENAMED = { "workflow-get": "nocode-workflow-get", "workflow-list": "nocode-workflow-list",
    "workflow-draft-create": "nocode-workflow-create", "workflow-draft-put": "nocode-workflow-update",
    "workflow-validate": "nocode-workflow-get", "workflow-publish": "nocode-workflow-publish" };
  function renamed(text) {
    return String(text).replace(/(^|[^-\w])(workflow-(?:get|list|draft-create|draft-put|validate|publish))(?![-\w])/g, function (all, before, name) {
      return before + RENAMED[name];
    });
  }
  function forNocode(out) {
    if (!isObject(out)) {
      return out;
    }
    if (isObject(out.error)) {
      if (out.error.message) { out.error.message = renamed(out.error.message); }
      if (out.error.hint) {
        out.error.hint = out.error.code === "FORBIDDEN" && out.actor && !out.actor.isDesigner
          ? "This No Code token acts as " + out.actor.user + ", who cannot design workflows (roles: " + (out.actor.roles.join(", ") || "none") + "): " +
            "the administrator of No Code Studio names the designers of workflows (WorkflowDesigner role). Tell the user to ask them; never work around it."
          : renamed(out.error.hint);
      }
    }
    if (typeof out.message === "string") { out.message = renamed(out.message); }
    return out;
  }

  function withBridge(body) {
    if (!librariesLoaded()) {
      return unavailable();
    }
    return forNocode(run(body, OPTIONS));
  }

  function language(args) {
    var lang = trimmed(args.language);
    return /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(lang) ? lang : "en";
  }

  function own(object, key) {
    return object !== null && typeof object === "object" && Object.prototype.hasOwnProperty.call(object, key);
  }

  // A list of the definition: a list, or one item written alone (the engine reads both).
  function listOf(value) {
    return Array.isArray(value) ? value : (isObject(value) ? [value] : []);
  }

  function unique(list) {
    var out = [];
    var seen = {};
    list.forEach(function (item) {
      var text = trimmed(item);
      if (text.length && !seen[text.toLowerCase()]) {
        seen[text.toLowerCase()] = true;
        out.push(text);
      }
    });
    return out;
  }

  function caseless(a, b) {
    var x = a.toLowerCase(), y = b.toLowerCase();
    return x < y ? -1 : (x > y ? 1 : 0);
  }

  // ------------------------------------------------------------------ values and conditions in the C8Oforms syntax

  // Where a definition, or a merge patch of it, holds a value or a condition, as the validator of the engine reads them
  // (lib_WorkflowEngine checkExpressionValue and checkCondition): the =expressions among the values, and the texts among
  // the conditions (a condition written as a text is an expression). valueExpr (a computed value) and a fieldErrors text
  // giving { field: message } are expressions by nature: left out. Each place: { kind, holder, key, path, value }.
  function syntaxPlaces(definition) {
    var places = [];
    function add(kind, holder, key, path) {
      if (!own(holder, key)) {
        return;
      }
      var value = holder[key];
      if (typeof value === "string" && (kind === "value" ? value.charAt(0) === "=" : trimmed(value).length > 0)) {
        places.push({ kind: kind, holder: holder, key: key, path: path, value: value });
      }
    }
    function values(holder, path) {
      if (isObject(holder)) {
        Object.keys(holder).forEach(function (key) { add("value", holder, key, path + "." + key); });
      }
    }
    function formFields(fields, path) {
      listOf(fields).forEach(function (field, i) {
        if (isObject(field)) {
          add("value", field, "defaultValue", path + "[" + i + "].defaultValue");
          add("condition", field, "visibleIf", path + "[" + i + "].visibleIf");
        }
      });
    }
    function calls(actions, path) {
      listOf(actions).forEach(function (action, i) {
        if (isObject(action)) {
          values(action.input, path + "[" + i + "].input");
          add("condition", action, "when", path + "[" + i + "].when");
        }
      });
    }
    function view(holder, at) {
      listOf(holder.sections).forEach(function (section, s) {
        if (isObject(section)) {
          add("condition", section, "visibleIf", at + ".sections[" + s + "].visibleIf");
          formFields(section.fields, at + ".sections[" + s + "].fields");
        }
      });
      formFields(holder.fields, at + ".fields");
      if (typeof holder.notices === "string") {
        add("value", holder, "notices", at + ".notices");
      }
      listOf(holder.notices).forEach(function (notice, n) {
        if (typeof notice === "string") {
          add("value", holder.notices, n, at + ".notices[" + n + "]");
        } else if (isObject(notice)) {
          add("value", notice, "text", at + ".notices[" + n + "].text");
          add("condition", notice, "when", at + ".notices[" + n + "].when");
        }
      });
      values(holder.fieldErrors, at + ".fieldErrors");
    }
    function transition(holder, at) {
      add("condition", holder, "guard", at + ".guard");
      values(holder.set, at + ".set");
      calls(holder.actions, at + ".actions");
      listOf(holder.cases).forEach(function (item, c) {
        if (isObject(item)) {
          add("condition", item, "when", at + ".cases[" + c + "].when");
          add("condition", item, "guard", at + ".cases[" + c + "].guard");
          values(item.set, at + ".cases[" + c + "].set");
        }
      });
      if (isObject(holder.payloadForm)) {
        formFields(holder.payloadForm.fields, at + ".payloadForm.fields");
      }
    }
    function state(holder, at) {
      add("value", holder, "assignee", at + ".assignee");
      values(holder.entrySet, at + ".entrySet");
      values(holder.exitSet, at + ".exitSet");
      calls(holder.onEnter, at + ".onEnter");
      if (isObject(holder.ui)) { values(holder.ui.params, at + ".ui.params"); }
      if (isObject(holder.service)) { values(holder.service.input, at + ".service.input"); }
      if (isObject(holder.timeout)) { add("value", holder.timeout, "at", at + ".timeout.at"); }
      if (isObject(holder.notify)) {
        ["to", "subject", "message"].forEach(function (key) { add("value", holder.notify, key, at + ".notify." + key); });
      }
      if (isObject(holder.view)) { view(holder.view, at + ".view"); }
      if (isObject(holder.on)) {
        Object.keys(holder.on).forEach(function (event) {
          if (isObject(holder.on[event])) { transition(holder.on[event], at + ".on." + event); }
        });
      }
      listOf(holder.always).forEach(function (rule, a) {
        if (isObject(rule)) {
          add("condition", rule, "when", at + ".always[" + a + "].when");
          values(rule.set, at + ".always[" + a + "].set");
        }
      });
    }
    if (!isObject(definition)) {
      return places;
    }
    add("value", definition, "instanceTitle", "instanceTitle");
    if (isObject(definition.fields)) {
      Object.keys(definition.fields).forEach(function (name) {
        add("value", definition.fields[name], "defaultValue", "fields." + name + ".defaultValue");
        add("condition", definition.fields[name], "visibleIf", "fields." + name + ".visibleIf");
      });
    }
    if (isObject(definition.startForm)) {
      formFields(definition.startForm.fields, "startForm.fields");
    }
    if (isObject(definition.states)) {
      Object.keys(definition.states).forEach(function (key) {
        if (isObject(definition.states[key])) { state(definition.states[key], "states." + key); }
      });
    }
    return places;
  }

  var CONVERT_BATCH = 500;

  // Converts the =expressions of target in place (lib_WorkflowEngine.workflowSyntaxConvert): a converted value replaces
  // its expression, a condition that always holds is removed (null in a merge patch, which removes it from the draft),
  // an expression without equivalent stays as written. fields: those of the workflow, which make a condition on a
  // boolean, a number or a multiple choice exact. { converted: [{ path, from, to }], kept: [{ path, value, reason }],
  // unavailable }: unavailable (an engine without the conversion) leaves the rest as written.
  function convertSyntax(session, target, fields, asPatch) {
    var places = syntaxPlaces(target);
    var out = { converted: [], kept: [], unavailable: null };
    for (var start = 0; start < places.length; start += CONVERT_BATCH) {
      var batch = places.slice(start, start + CONVERT_BATCH);
      var answer = session.call("workflowSyntaxConvert", {
        items: batch.map(function (place, i) { return { key: String(i), kind: place.kind, value: place.value }; }),
        fields: isObject(fields) ? fields : {}
      });
      if (!answer.ok || !Array.isArray(answer.result)) {
        out.unavailable = answer.ok ? "lib_WorkflowEngine.workflowSyntaxConvert answered no list" : answer.error.message;
        return out;
      }
      var byKey = {};
      answer.result.forEach(function (item) {
        if (isObject(item)) { byKey[trimmed(item.key)] = item; }
      });
      batch.forEach(function (place, i) {
        var item = byKey[String(i)];
        if (item && isTrue(item.ok)) {
          var to = item.value === undefined ? null : item.value;
          if (to === null && !asPatch && place.kind === "condition") {
            delete place.holder[place.key];
          } else {
            place.holder[place.key] = to;
          }
          out.converted.push({ path: place.path, from: place.value, to: to });
        } else {
          out.kept.push({ path: place.path, value: place.value, reason: item && trimmed(item.error).length ? trimmed(item.error) : "no C8Oforms equivalent" });
        }
      });
    }
    return out;
  }

  // ------------------------------------------------------------------ roles: groups, users, role directory

  var RESERVED = "C8Oreserved_";
  var EMAIL = /^[^\s@,;:"'<>()\[\]\\]+@[^\s@,;:"'<>()\[\]\\]+\.[^\s@,;:"'<>()\[\]\\]+$/;
  var ENGINE_ROLES = { workflowadmin: true, workflowdesigner: true };

  // The login of a role C8Oreserved_<login> (a user of the sharing dialog of No Code Studio), else null.
  function reservedLogin(role) {
    var text = trimmed(role);
    return text.toLowerCase().indexOf(RESERVED.toLowerCase()) === 0 && text.length > RESERVED.length ? text.substring(RESERVED.length) : null;
  }

  // The lists of roles of a definition or of a merge patch of it: who starts, who reads, who acts on a step, who may
  // perform an action (roles, or role written alone as the engine also reads it). Each: { holder, key, path }.
  function roleLists(definition) {
    var lists = [];
    function add(holder, at) {
      ["roles", "role"].forEach(function (key) {
        if (own(holder, key) && (Array.isArray(holder[key]) || typeof holder[key] === "string")) {
          lists.push({ holder: holder, key: key, path: at + key });
        }
      });
    }
    if (!isObject(definition)) {
      return lists;
    }
    ["startRoles", "readRoles"].forEach(function (key) {
      if (own(definition, key) && (Array.isArray(definition[key]) || typeof definition[key] === "string")) {
        lists.push({ holder: definition, key: key, path: key });
      }
    });
    var states = isObject(definition.states) ? definition.states : {};
    Object.keys(states).forEach(function (stateKey) {
      var state = states[stateKey];
      if (!isObject(state)) {
        return;
      }
      add(state, "states." + stateKey + ".");
      var on = isObject(state.on) ? state.on : {};
      Object.keys(on).forEach(function (event) {
        if (isObject(on[event])) { add(on[event], "states." + stateKey + ".on." + event + "."); }
      });
    });
    return lists;
  }

  function roleItems(value) {
    return (Array.isArray(value) ? value : String(value).split(",")).map(function (item) { return typeof item === "string" ? trimmed(item) : item; });
  }

  // Users given by their e-mail address in a list of roles become the user No Code Studio shares with
  // (C8Oreserved_<e-mail>), as its sharing dialog stores them; the engine compares them without case.
  function usersToRoles(definition, converted) {
    roleLists(definition).forEach(function (list) {
      var changed = false;
      var items = roleItems(list.holder[list.key]).map(function (item) {
        if (typeof item === "string" && EMAIL.test(item)) {
          changed = true;
          converted.push({ path: list.path, from: item, to: RESERVED + item });
          return RESERVED + item;
        }
        return item;
      });
      if (changed) {
        list.holder[list.key] = items;
      }
    });
  }

  // For Tigo, a user whose login is an e-mail address is that address in the lists of roles (the tool writes it back).
  function rolesToUsers(definition) {
    roleLists(definition).forEach(function (list) {
      var changed = false;
      var items = roleItems(list.holder[list.key]).map(function (item) {
        var login = typeof item === "string" ? reservedLogin(item) : null;
        if (login !== null && EMAIL.test(login)) {
          changed = true;
          return login;
        }
        return item;
      });
      if (changed) {
        list.holder[list.key] = items;
      }
    });
  }

  // The definition as Tigo reads and writes it: its =expressions converted when they can be, the users by e-mail.
  // { definition, kept: [{ path, value }] }.
  function displayed(session, definition) {
    if (!isObject(definition)) {
      return { definition: definition, kept: [] };
    }
    var shown = clone(definition);
    var syntax = convertSyntax(session, shown, shown.fields, false);
    rolesToUsers(shown);
    return { definition: shown, kept: syntax.kept.map(function (item) { return { path: item.path, value: item.value }; }) };
  }

  // The groups of No Code Studio that are no role (lib_WorkflowEngine_c8oforms technicalGroup): personal and publication
  // groups, reserved groups, hashed names; and the roles of the engine, given only by its permissions.
  // KEEP IDENTICAL in js/nocode_groups.js and js/nocode_workflow_tools.js (tests/scripts/validate_nocode_groups.cjs).
  // The group names worth reading first when a server has more than a message can list: the same name in other
  // capitals, then a name holding one asked or held by it, then a name sharing one of its words (3 letters or more), then
  // the others, each rank in the order given. wanted: a name or a list of names; max: how many to keep.
  function closestNames(names, wanted, max) {
    var asked = (Array.isArray(wanted) ? wanted : [wanted]).map(function (each) { return trimmed(each).toLowerCase(); }).filter(function (each) { return each.length > 0; });
    var words = [];
    asked.forEach(function (each) {
      each.split(/[\s_.,;:\/'"()\[\]-]+/).forEach(function (word) { if (word.length >= 3 && words.indexOf(word) === -1) { words.push(word); } });
    });
    function rank(name) {
      var key = String(name).toLowerCase();
      if (asked.indexOf(key) !== -1) { return 0; }
      if (asked.some(function (each) { return key.indexOf(each) !== -1 || each.indexOf(key) !== -1; })) { return 1; }
      return words.some(function (word) { return key.indexOf(word) !== -1; }) ? 2 : 3;
    }
    return names.map(function (name, index) { return { name: name, rank: rank(name), index: index }; })
      .sort(function (a, b) { return a.rank - b.rank || a.index - b.index; })
      .slice(0, max).map(function (item) { return item.name; });
  }

  function businessGroup(name) {
    var text = trimmed(name);
    return text.length > 0 && text.indexOf("_C8O_HIDDEN_") !== 0 && reservedLogin(text) === null && text.length !== 64 && !ENGINE_ROLES[text.toLowerCase()];
  }

  function textList(value) {
    return listOf(Array.isArray(value) ? value : (value === null || value === undefined || value === "" ? [] : [value])).map(function (item) {
      return isObject(item) ? trimmed(item.group || item.name || item.text) : trimmed(item);
    });
  }

  // The groups of No Code Studio the user sees, as its sharing dialog lists them: every group for an administrator of No
  // Code Studio (C8Oforms.admin_groups_get), else the groups the user is in (C8Oforms.getCurrentUserSettings); without
  // an answer of No Code Studio, the groups among the roles the engine gives the user. { groups, scope: all | member }.
  // The groups of an earlier No Code Studio, without APIV2_WorkflowPrincipals (choosableGroups).
  function visibleGroups(session, actor) {
    var settings = session.read("getCurrentUserSettings", {}, "C8Oforms");
    var res = settings.ok && isObject(settings.document.res) ? settings.document.res : null;
    if (res === null) {
      return { groups: unique(actor.roles.filter(businessGroup)).sort(caseless), scope: "member" };
    }
    var groups = textList(res.groups);
    var scope = "member";
    if (isTrue(res.admin) || isTrue(res.admin_readonly)) {
      var all = session.read("admin_groups_get", {}, "C8Oforms");
      if (all.ok && isObject(all.document.data)) {
        groups = groups.concat(textList(all.document.data.values));
        scope = "all";
      }
    }
    return { groups: unique(groups.filter(businessGroup)).sort(caseless), scope: scope };
  }

  // The groups the user can choose from, as the dialog No Code Studio opens over the Workflow Studio to choose who acts lists
  // them (C8Oforms.APIV2_WorkflowPrincipals: every group and user to a No Code Studio administrator or to a holder of the
  // right workflow_rights, decision of 2026-12-03); its users stay out of the answer (Tigo gets a user from the e-mail
  // address the user gives). Without that sequence (an earlier No Code Studio), or when it does not let the user list
  // them, the groups its sharing dialog lists (visibleGroups). { groups, scope: all | member }.
  function choosableGroups(session, actor) {
    var answer = session.read("APIV2_WorkflowPrincipals", {}, "C8Oforms");
    var res = answer.ok && isObject(answer.document.res) ? answer.document.res : null;
    if (res !== null && isTrue(res.allowed)) {
      var groups = listOf(res.grpsOrUsers).filter(function (entry) { return trimmed(entry.type) === "group"; }).map(function (entry) { return trimmed(entry.value); });
      return { groups: unique(groups.filter(businessGroup)).sort(caseless), scope: "all" };
    }
    return visibleGroups(session, actor);
  }

  // The no-code database of the user (js/nocode_baserow.js), when the sequence of the tool loaded it.
  function noCodeDatabase() {
    return typeof C8O.nocodeBaserow !== "undefined" && C8O.nocodeBaserow ? C8O.nocodeBaserow : null;
  }

  var DIRECTORY_PAGES = 4;
  var DIRECTORY_PAGE_SIZE = 50;

  // The roles a role directory gives, as the Workflow Studio reads them: by the bridge (lib_WorkflowEngine_c8oforms.
  // workflow_directory_roles, input directory: the distinct values of its role column, read with the no-code database
  // account of the signed-in designer, without the roles of the engine, anybody, the requester and the users); without
  // that sequence (an earlier bridge), or when it refuses or fails, read here (directoryRowsRoles). { roles, complete } or
  // { roles: null, note }.
  function directoryRoles(session, directory) {
    var answer;
    try {
      answer = session.call("workflow_directory_roles", { directory: { table: directory.table, emailColumn: trimmed(directory.emailColumn), roleColumn: trimmed(directory.roleColumn) } }, BRIDGE);
    } catch (e) {
      answer = { ok: false };
    }
    if (answer.ok) {
      return { roles: unique(textList(isObject(answer.result) ? answer.result.roles : null)).sort(caseless), complete: true };
    }
    return directoryRowsRoles(directory);
  }

  // The roles a role directory gives: the values of its role column (several separated by commas), read with the
  // no-code database account of the user, as the bridge reads them with the account of its owner. { roles, complete }
  // or { roles: null, note }.
  function directoryRowsRoles(directory) {
    var database = noCodeDatabase();
    if (database === null || typeof database.rowsList !== "function") {
      return { roles: null, note: "The roles of the table are not read here: read its column " + directory.roleColumn + " with nocode-baserow-rows-list." };
    }
    var roles = [];
    for (var page = 1; page <= DIRECTORY_PAGES; page++) {
      var read;
      try {
        read = database.rowsList({ table: String(directory.table.id), fields: [directory.roleColumn], size: String(DIRECTORY_PAGE_SIZE), page: String(page) });
      } catch (e) {
        read = { status: "error", error: { message: String(e && e.message ? e.message : e) } };
      }
      if (!isObject(read) || read.status !== "ok") {
        var why = isObject(read) && isObject(read.error) ? trimmed(read.error.message) : "no answer";
        return { roles: roles.length ? unique(roles).sort(caseless) : null, note: "The table could not be read with the no-code database account of the user (" + why + "): the owner of the role directory reads it for the workflow." };
      }
      listOf(read.rows).forEach(function (row) {
        var cell = isObject(row) ? row[directory.roleColumn] : null;
        (Array.isArray(cell) ? cell : (cell === null || cell === undefined ? [] : String(cell).split(","))).forEach(function (role) {
          roles.push(isObject(role) ? (role.value || role.name) : role);
        });
      });
      if (!read.nextPage) {
        return { roles: unique(roles).sort(caseless), complete: true };
      }
    }
    return { roles: unique(roles).sort(caseless), complete: false, note: "Read from the first " + DIRECTORY_PAGES * DIRECTORY_PAGE_SIZE + " rows of the table only." };
  }

  // What Tigo can give as the people of a step (states.<key>.roles, startRoles, readRoles, on.<action>.roles), and what
  // the workflow already gives, each with its kind: group, user, directory (a role of the role directory), requester,
  // anyone, or other (no group the user sees, no role of the directory).
  // withoutDirectory: the roles of the role directory are not read (an update checks its groups only, and says nothing
  // of a role that may come from the directory).
  function roleChoicesOf(session, actor, definition, withoutDirectory) {
    var visible = choosableGroups(session, actor);
    var out = {
      groups: visible.groups,
      groupsScope: visible.scope,
      requester: "initiator",
      anyone: "*",
      users: "A user of No Code Studio is given by their e-mail address in a list of roles; the tool stores the user of the sharing dialog of No Code Studio.",
      directory: null
    };
    var directory = isObject(definition) && isObject(definition.roleDirectory) ? definition.roleDirectory : null;
    if (directory !== null && isObject(directory.table) && trimmed(directory.table.id).length) {
      var read = withoutDirectory === true ? { roles: null, note: "not read" } : directoryRoles(session, directory);
      out.directory = { table: directory.table, emailColumn: directory.emailColumn || null, roleColumn: directory.roleColumn || null, roles: read.roles };
      if (read.note) { out.directory.note = read.note; }
    }
    var groups = {}, roles = {};
    out.groups.forEach(function (name) { groups[name.toLowerCase()] = true; });
    (out.directory && out.directory.roles ? out.directory.roles : []).forEach(function (name) { roles[name.toLowerCase()] = true; });
    var used = [];
    roleLists(definition).forEach(function (list) { used = used.concat(roleItems(list.holder[list.key])); });
    out.inUse = unique(used.filter(function (item) { return typeof item === "string"; })).map(function (role) {
      var login = reservedLogin(role);
      if (login !== null) {
        return { role: EMAIL.test(login) ? login : role, kind: "user" };
      }
      var key = role.toLowerCase();
      var kind = key === "initiator" ? "requester" : (key === "*" ? "anyone" : (groups[key] ? "group" : (roles[key] ? "directory" : "other")));
      return { role: role, kind: kind };
    });
    return out;
  }

  // What the roles of a workflow lack (usage feedback M52, 09/12: a step named a group nobody had created, and the
  // engine only said it was not declared): the roles no group the user sees holds (nor a user, the requester, anyone or a
  // role of the role directory), with the groups that exist and the tools that list and create them; and the roles the
  // engine says the workflow does not declare in its own roles list. [] when nothing is missing.
  function roleWarningsOf(choices, validation) {
    var warnings = [];
    var member = choices.groupsScope === "member";
    var unread = choices.directory !== null && !Array.isArray(choices.directory.roles);
    var unknown = (choices.inUse || []).filter(function (item) { return item.kind === "other"; }).map(function (item) { return item.role; });
    if (unknown.length && !unread) {
      var names = (choices.groups.length > 30 ? closestNames(choices.groups, unknown, 30) : choices.groups).join(", ") + (choices.groups.length > 30 ? ", … (" + choices.groups.length + " groups in all; nocode-group-list with name finds any other one)" : "");
      warnings.push({
        code: "role_without_group",
        roles: unknown,
        message: (member ? "None of the groups the user is in is named " : "No group of No Code Studio is named ") + unknown.join(", ") +
          ": nobody holds " + (unknown.length > 1 ? "these roles" : "this role") + ", so " + (unknown.length > 1 ? "their" : "its") + " steps wait for nobody. " +
          (choices.groups.length ? (member ? "The user's groups" : "The groups") + (choices.groups.length > 30 ? " closest to " + (unknown.length > 1 ? "these roles" : "this role") : "") + ": " + names + "." : (member ? "The user is in no group." : "No Code Studio has no group yet.")) +
          " Write an existing group exactly as nocode-group-list gives it, or have an administrator create it: nocode-group-create (the user allows it on a card)" +
          (member ? "; the user may not see every group." : ".")
      });
    }
    var undeclared = [];
    (validation && Array.isArray(validation.warnings) ? validation.warnings : []).forEach(function (issue) {
      var found = /role '([^']+)' is not declared in 'roles'/.exec(String(isObject(issue) ? issue.message : issue));
      if (found && undeclared.indexOf(found[1]) === -1) {
        undeclared.push(found[1]);
      }
    });
    if (undeclared.length) {
      warnings.push({
        code: "role_not_declared",
        roles: undeclared,
        message: "The workflow declares its roles (roles: [{key, label}]) and not " + undeclared.join(", ") + ": add {key, label} to roles for each " +
          "(the key is the group name, the label what the screens show), or give its steps a declared role."
      });
    }
    return warnings;
  }

  // The roles a definition gives that are neither the requester, anyone nor a user: a check of the groups is needed.
  function namesGroups(definition) {
    var used = [];
    roleLists(definition).forEach(function (list) { used = used.concat(roleItems(list.holder[list.key])); });
    return used.some(function (role) {
      var key = typeof role === "string" ? role.toLowerCase() : "";
      return key.length && key !== "initiator" && key !== "*" && reservedLogin(role) === null && !EMAIL.test(role);
    });
  }

  // The table of a role directory in the no-code database of the user, when js/nocode_baserow.js is loaded: the table of
  // nocode-baserow-catalog-list (its path and name taken from its id) and its two columns. Throws a bad argument when the
  // table or a column is not there; says nothing when the database cannot be read.
  function checkDirectoryTable(directory) {
    var database = noCodeDatabase();
    if (database === null || typeof database.tableIndex !== "function") {
      return directory.table;
    }
    var tables;
    try {
      tables = database.tableIndex(null);
    } catch (_unreadCatalog) {
      return directory.table;
    }
    if (!Array.isArray(tables)) {
      return directory.table;
    }
    var id = trimmed(directory.table.id);
    var found = tables.filter(function (table) { return isObject(table) && trimmed(table.id) === id; })[0];
    if (!found) {
      throw badArgument("roleDirectory.table: " + id + " is not a table of the no-code database of the user; choose one with nocode-baserow-catalog-list (its id, and the names of its columns with includeColumns)");
    }
    var table = { id: integer(found.id) === null ? found.id : integer(found.id), path: found.path || null, name: found.name || null };
    var columns = null;
    try {
      var read = typeof database.tableFields === "function" ? database.tableFields(found.id, "", "") : null;
      columns = read && Array.isArray(read.fields) ? read.fields.map(function (field) { return trimmed(isObject(field) ? field.name : field); }) : null;
    } catch (_unreadColumns) {
      columns = null;
    }
    if (columns !== null && columns.length) {
      ["emailColumn", "roleColumn"].forEach(function (key) {
        var column = trimmed(directory[key]);
        if (column.length && columns.indexOf(column) < 0) {
          throw badArgument("roleDirectory." + key + ": " + column + " is not a column of the table " + (table.name || id) + " (its columns: " + columns.join(", ") + ")");
        }
      });
    }
    return table;
  }

  // The role directory Tigo writes, before it is saved: { table: { id, path, name }, emailColumn, roleColumn }. The owner,
  // whose account reads the table for the workflow, is never written by Tigo: the engine makes the designer who saves a
  // new table its owner, and keeps the owner of the same table. { changed, directory } (directory null: none any more).
  function prepareDirectory(written, current, asPatch) {
    if (!own(written, "roleDirectory")) {
      return { changed: false };
    }
    var before = isObject(current) && isObject(current.roleDirectory) ? current.roleDirectory : null;
    var raw = written.roleDirectory;
    if (raw === null) {
      return { changed: before !== null, directory: null };
    }
    if (!isObject(raw)) {
      throw badArgument("roleDirectory must be { table: { id, path, name }, emailColumn, roleColumn }: a table of nocode-baserow-catalog-list and two of its columns, or null to remove it");
    }
    delete raw.owner;
    if (own(raw, "table") && !isObject(raw.table) && raw.table !== null) {
      raw.table = { id: raw.table };
    }
    if (isObject(raw.table) && integer(raw.table.id) !== null) {
      raw.table.id = integer(raw.table.id);
    }
    var after = asPatch ? mergePatch(before, raw) : clone(raw);
    var tableOf = function (directory) { return directory && isObject(directory.table) ? trimmed(directory.table.id) : ""; };
    var sameTable = before !== null && tableOf(before).length && tableOf(before) === tableOf(after);
    if (!asPatch && sameTable && trimmed(before.owner).length) {
      raw.owner = before.owner;
    }
    var changed = !sameTable || trimmed(before.emailColumn) !== trimmed(after.emailColumn) || trimmed(before.roleColumn) !== trimmed(after.roleColumn);
    if (tableOf(after).length && (changed || !trimmed(after.table.path).length)) {
      var table = checkDirectoryTable(after);
      raw.table = table;
      after.table = table;
    }
    return { changed: changed, directory: after };
  }

  // The accepted risk of a role directory, said to the user when one is set (lib_WorkflowEngine readme, Role directory).
  function directoryRisk(directory) {
    var name = isObject(directory.table) ? trimmed(directory.table.name) || trimmed(directory.table.path) || trimmed(directory.table.id) : "";
    var columns = trimmed(directory.emailColumn).length && trimmed(directory.roleColumn).length
      ? " (the rows whose " + trimmed(directory.emailColumn) + " is the e-mail address of a user give them the roles of " + trimmed(directory.roleColumn) + ")" : "";
    return "Tell the user, in their language: the table " + name + " of the no-code database now gives the roles of this workflow" + columns +
      ", so whoever can edit its rows can give themselves or anyone a role of this workflow and act on its steps; they should let only trusted " +
      "people edit this table in the no-code database.";
  }

  // The next calls, in the words of the nocode-workflow-* tools.
  // The forms the workflow still lacks: its start form, and the steps where a person acts (a state with actions, not
  // final, not a service step) with no form, page or component. null when the definition is not known.
  function missingForms(definition) {
    if (!isObject(definition)) {
      return null;
    }
    var missing = [];
    if (!(isObject(definition.startForm) && trimmed(definition.startForm.form).length)) {
      missing.push("start");
    }
    var states = isObject(definition.states) ? definition.states : {};
    Object.keys(states).forEach(function (key) {
      var state = states[key];
      var ui = isObject(state) && isObject(state.ui) ? state.ui : {};
      if (isObject(state) && !isTrue(state.final) && !isObject(state.service) && isObject(state.on) && Object.keys(state.on).length
          && !trimmed(ui.form).length && !trimmed(ui.page).length && !trimmed(ui.component).length) {
        missing.push(key);
      }
    });
    return missing;
  }

  function nextOf(draft) {
    var revision = draft && draft.draftRevision;
    var missing = missingForms(draft && draft.definition);
    var forms = missing === null
      ? "create the No Code Studio form of its start and of each step with nocode-workflow-form-create"
      : (missing.length
        ? "create the forms it still lacks with nocode-workflow-form-create (" + missing.map(function (key) { return key === "start" ? "kind start" : "stateKey " + key; }).join(", ") + ")"
        : "its start and its steps have their forms (forms)");
    return "Change the workflow with nocode-workflow-update (expectedRevision " + revision + "), " + forms +
      ", and publish it with nocode-workflow-publish only when the user asks. Write its values as {{ }} templates and its conditions as " +
      "C8Oforms conditions, never =expressions, and its people from roleChoices of nocode-workflow-get (a user by e-mail address).";
  }

  // The draft as Tigo edits it (nocode-workflow-get, nocode-workflow-create): the definition in the C8Oforms syntax, the
  // expressions that have none, and the people a step can be given to.
  function draftForNocode(session, actor, draft) {
    var out = draftView(draft);
    var shown = displayed(session, draft.definition);
    out.definition = shown.definition;
    if (shown.kept.length) {
      out.advancedExpressions = shown.kept;
    }
    out.status = "ok";
    out.actor = actor;
    out.roleChoices = roleChoicesOf(session, actor, draft.definition);
    var roleWarnings = roleWarningsOf(out.roleChoices, out.validation);
    if (roleWarnings.length) {
      out.roleWarnings = roleWarnings;
    }
    return out;
  }

  function nextOfDraft(out) {
    var next = nextOf(out);
    if (out.advancedExpressions) {
      next += " advancedExpressions are engine expressions with no C8Oforms equivalent: keep them as they are, and tell the user what they do in plain words when it matters.";
    }
    return next;
  }

  function readDraft(session, actor, key, expected) {
    var draft = session.call("workflowDraftGet", { workflowKey: key });
    if (!draft.ok) {
      return { refused: refusal(draft, actor, true) };
    }
    if (expected !== null && String(draft.result.draftRevision) !== String(expected)) {
      return { refused: refusal({ error: { code: "CONFLICT", message: "The workflow is at revision " + draft.result.draftRevision +
        " (saved by " + (draft.result.draftUpdatedBy || "someone") + "), not at the revision " + expected + " given",
        details: { draftRevision: draft.result.draftRevision } } }, actor, true) };
    }
    return { draft: draft.result };
  }

  // A workflow without start form (startForm.form empty): New request opens no form, and an application that starts the
  // workflow (its action Start a workflow, in a flow or on Send) is not linked to it. A tester saw it only through a
  // refusal far from its cause; the draft now says it, with what to set.
  function startFormWarning(definition, key) {
    var start = isObject(definition) && isObject(definition.startForm) ? definition.startForm : null;
    if (start !== null && trimmed(start.form).length) {
      return null;
    }
    return { code: "no_start_form", level: "warning",
      message: "startForm.form is empty: New request opens no form, and an application whose flow or Send starts this workflow (action Start a workflow, forms_workflow_key " + key +
        ") is not its start form. Set startForm.form to published_<id of that application> with nocode-workflow-update, then publish the workflow." };
  }

  // The No Code Studio forms of a workflow, as the card of the Workflow Studio checks them (workflow_forms_check).
  function formsOf(session, definition) {
    var checked = session.call("workflow_forms_check", { definition: definition }, BRIDGE);
    if (!checked.ok || !isObject(checked.result)) {
      return null;
    }
    return (Array.isArray(checked.result.forms) ? checked.result.forms : []).map(function (form) {
      var out = { form: form.form, name: form.name || null, kind: form.kind || null, state: form.state || null,
        published: isTrue(form.isPublished), changed: isTrue(form.changed) };
      var problems = (Array.isArray(form.issues) ? form.issues : []).map(function (issue) {
        return { code: issue.code, level: issue.level, message: issue.message };
      });
      if (problems.length) { out.issues = problems; }
      return out;
    });
  }

  // What the confirmation card of a held nocode-workflow-* write names (js/nocode_write_confirm.js): the title of the
  // workflow, the label of the step of a form, and for a publication its next version and the forms published with it.
  // Read as the user of the token, as the tool reads it; null when nothing can be read (the card then names the key).
  api.describe = function (sequence, args) {
    args = args || {};
    var key = trimmed(args.workflowKey);
    if (sequence === "tools_nocode_workflow_create" || !key.length || !librariesLoaded()) {
      return null;
    }
    var out = run(function (session) {
      var draft = session.call("workflowDraftGet", { workflowKey: key });
      if (!draft.ok || !isObject(draft.result)) {
        return { described: null };
      }
      var result = draft.result;
      var definition = isObject(result.definition) ? result.definition : {};
      var described = { title: trimmed(result.title) || trimmed(definition.title) || key };
      var stateKey = trimmed(args.stateKey);
      if (stateKey.length && isObject(definition.states) && isObject(definition.states[stateKey])) {
        described.stateLabel = trimmed(definition.states[stateKey].label) || stateKey;
      }
      if (sequence === "tools_nocode_workflow_publish") {
        var current = integer(result.publishedVersion);
        described.version = current && !isTrue(result.hasUnpublishedChanges) ? current : (current || 0) + 1;
        var status = session.call("workflow_forms_status", { definition: definition }, BRIDGE);
        if (status.ok && isObject(status.result) && Array.isArray(status.result.forms)) {
          described.forms = status.result.forms.filter(function (form) { return isTrue(form.changed) && isTrue(form.readable); })
            .map(function (form) { return trimmed(form.name) || trimmed(form.form); });
        }
      }
      return { described: described };
    }, OPTIONS);
    return isObject(out) && isObject(out.described) ? out.described : null;
  };

  // nocode-workflow-list: the workflows the user designs, and the templates for makers in their language.
  api.list = function (args) {
    return withBridge(function (session, actor) {
      var drafts = session.call("workflowDraftList", { includeArchived: "false", language: language(args) });
      if (!drafts.ok) {
        return refusal(drafts, actor, true);
      }
      return {
        status: "ok",
        actor: actor,
        workflows: (drafts.result.workflows || []).map(function (item) {
          return { workflowKey: item.workflowKey, title: item.title, description: item.description || null,
            publishedVersion: item.publishedVersion === undefined ? null : item.publishedVersion,
            hasUnpublishedChanges: isTrue(item.hasUnpublishedChanges), draftRevision: item.draftRevision };
        }),
        templates: (drafts.result.templates || []).filter(function (template) {
          return trimmed(template.audience).toLowerCase() !== "developers" && template.valid !== false && trimmed(template.valid) !== "false";
        }).map(function (template) {
          return { templateKey: template.templateKey, title: template.title, description: template.description || null,
            category: template.category || null, stateCount: template.stateCount };
        }),
        next: "nocode-workflow-create makes a workflow from a template (templateKey), from a published form (fromForm) or blank; nocode-workflow-get reads one."
      };
    });
  };

  // nocode-workflow-get: the draft to edit, its revision, its validation and the state of its No Code Studio forms.
  api.get = function (args) {
    return withBridge(function (session, actor) {
      var key = requireKey(args.workflowKey);
      var read = readDraft(session, actor, key, null);
      if (read.refused) {
        return read.refused;
      }
      var out = draftForNocode(session, actor, read.draft);
      out.forms = formsOf(session, read.draft.definition);
      var noStartForm = startFormWarning(read.draft.definition, key);
      if (noStartForm) {
        out.warnings = (Array.isArray(out.warnings) ? out.warnings : []).concat([noStartForm]);
      }
      out.next = nextOfDraft(out);
      return out;
    });
  };

  // nocode-workflow-create: from a template, from a published form of No Code Studio (its fields, a circuit, the forms
  // of the steps made by the generator, the action Start a workflow added to the form), or blank.
  api.create = function (args) {
    return withBridge(function (session, actor) {
      var title = trimmed(args.title);
      if (!title.length) {
        throw badArgument("title is required: the name of the workflow, in the language of the user");
      }
      var templateKey = trimmed(args.templateKey);
      var fromForm = trimmed(args.fromForm);
      if (templateKey.length && fromForm.length) {
        throw badArgument("give templateKey or fromForm, not both");
      }
      var lang = language(args);
      var key;
      var warnings = [];
      if (fromForm.length) {
        var circuit = trimmed(args.circuit) || "approval";
        if (circuit !== "approval" && circuit !== "two-levels") {
          throw badArgument("circuit must be approval (one review) or two-levels (two reviews)");
        }
        var made = session.call("workflow_from_form", { form: /^published_/.test(fromForm) ? fromForm : "published_" + fromForm,
          title: title, circuit: circuit, language: lang, stepForms: "true", startAction: "true" }, BRIDGE);
        if (!made.ok) {
          return refusal(made, actor, true);
        }
        key = made.result.workflowKey;
        warnings = made.result.warnings || [];
      } else {
        var variables = { title: title, language: lang };
        if (trimmed(args.description).length) { variables.description = trimmed(args.description); }
        if (templateKey.length) { variables.templateKey = templateKey; }
        var created = session.call("workflowDraftCreate", variables);
        if (!created.ok) {
          return refusal(created, actor, true);
        }
        key = created.result.workflowKey;
      }
      var read = readDraft(session, actor, key, null);
      if (read.refused) {
        return read.refused;
      }
      var out = draftForNocode(session, actor, read.draft);
      out.created = true;
      if (warnings.length) { out.warnings = warnings; }
      out.forms = formsOf(session, read.draft.definition);
      out.next = nextOfDraft(out);
      return out;
    });
  };

  // The values Tigo wrote at the same places as before (an expression already in the draft is not Tigo's).
  function placeValues(definition) {
    var values = {};
    syntaxPlaces(definition).forEach(function (place) { values[place.path] = place.value; });
    return values;
  }

  // nocode-workflow-update: the whole definition, or a JSON merge patch of the draft, at the revision Tigo read. What it
  // writes is made the C8Oforms way first: the users given by e-mail become users of No Code Studio, the =expressions
  // are converted (kept and named when they have no equivalent), and a role directory is checked, its owner left to
  // the engine.
  api.update = function (args) {
    return withBridge(function (session, actor) {
      var key = requireKey(args.workflowKey);
      var expected = integer(args.expectedRevision);
      if (expected === null || expected < 1) {
        throw badArgument("expectedRevision is required: the draftRevision read with nocode-workflow-get or returned by the last change");
      }
      var definition = jsonArgument("definition", args.definition);
      var patch = jsonArgument("patch", args.patch);
      if ((definition === null) === (patch === null)) {
        throw badArgument("give either definition (the whole definition) or patch (a JSON merge patch of the draft)");
      }
      if (definition !== null && !isObject(definition)) {
        throw badArgument("definition must be a JSON object");
      }
      if (patch !== null && !isObject(patch)) {
        throw badArgument("patch must be a JSON object (JSON merge patch: null removes a key, objects merge, lists replace)");
      }
      var asPatch = patch !== null;
      var written = clone(asPatch ? patch : definition);
      var read = readDraft(session, actor, key, expected);
      if (read.refused) {
        return read.refused;
      }
      var current = isObject(read.draft.definition) ? read.draft.definition : {};
      var directory = prepareDirectory(written, current, asPatch);
      var converted = [];
      usersToRoles(written, converted);
      var fields = !asPatch ? written.fields : (isObject(written.fields) ? mergePatch(current.fields, written.fields) : current.fields);
      var before = placeValues(current);
      var syntax = convertSyntax(session, written, fields, asPatch);
      converted = converted.concat(syntax.converted);
      var kept = syntax.kept.filter(function (item) { return before[item.path] !== item.value; });
      var next = asPatch ? mergePatch(current, written) : written;
      if (next.workflowKey !== undefined && trimmed(next.workflowKey) !== key) {
        throw badArgument("definition.workflowKey is " + next.workflowKey + ", not " + key + ": the key of a workflow does not change here");
      }
      next.workflowKey = key;
      var variables = { workflowKey: key, definition: next, expectedRevision: String(expected) };
      if (trimmed(args.notes).length) { variables.notes = trimmed(args.notes); }
      var saved = session.call("workflowDraftPut", variables);
      if (!saved.ok) {
        return refusal(saved, actor, true);
      }
      var result = saved.result;
      var out = {
        status: "ok",
        actor: actor,
        saved: true,
        workflowKey: result.workflowKey,
        title: result.title,
        draftRevision: result.draftRevision,
        publishedVersion: result.publishedVersion === undefined ? null : result.publishedVersion,
        hasUnpublishedChanges: isTrue(result.hasUnpublishedChanges),
        validation: validationOf(result.validation)
      };
      var messages = [];
      if (converted.length) {
        out.converted = converted;
        messages.push("Written the way No Code Studio writes it (converted): users by e-mail address as users of No Code Studio, =expressions as {{ }} templates and C8Oforms conditions. Write them that way.");
      }
      if (kept.length) {
        out.expressionsKept = kept;
        messages.push("Kept as written, with no C8Oforms equivalent: the =expressions of expressionsKept. Write the value as a {{ }} template or the condition as a C8Oforms condition, or tell the user it stays an expression of the engine.");
      }
      if (syntax.unavailable) {
        out.conversion = "unavailable: " + syntax.unavailable;
      }
      if (directory.changed && directory.directory) {
        out.roleDirectory = { table: directory.directory.table || null, emailColumn: directory.directory.emailColumn || null, roleColumn: directory.directory.roleColumn || null };
        messages.push(directoryRisk(directory.directory));
      }
      // the groups its steps name, checked when it names any (one read of No Code Studio)
      var roleWarnings = namesGroups(next) || (out.validation && (out.validation.warnings || []).length)
        ? roleWarningsOf(namesGroups(next) ? roleChoicesOf(session, actor, next, true) : { inUse: [], groups: [], directory: null }, out.validation) : [];
      if (roleWarnings.length) {
        out.roleWarnings = roleWarnings;
      }
      if (messages.length) {
        out.message = messages.join(" ");
      }
      out.next = nextOf({ draftRevision: result.draftRevision, definition: next });
      return out;
    });
  };

  // The workflow with the form the generator made, as the Workflow Studio records it (withGeneratedForm): the start
  // form, the form of a step with the parameters that fill it, or the form of an invitation of a service step.
  function withGeneratedForm(definition, kind, stateKey, result, lang) {
    var d = clone(definition);
    var params = isObject(result.params) ? result.params : {};
    if (kind === "start") {
      d.startForm = isObject(d.startForm) ? d.startForm : { title: NEW_REQUEST[lang] || NEW_REQUEST[lang.split("-")[0]] || "New request", fields: [] };
      d.startForm.form = result.published;
      return d;
    }
    var state = isObject(d.states) ? d.states[stateKey] : null;
    if (!isObject(state)) {
      return null;
    }
    if (kind === "invite") {
      var service = isObject(state.service) ? state.service : { call: "", input: {} };
      service.input = isObject(service.input) ? service.input : {};
      service.input.form = result.published;
      if (!service.input.button && result.button) {
        service.input.button = result.button;
      }
      // the prefill as the generator gives it, C8Oforms templates ({ "<field>": "{{ <field> }}" }) which the engine renders
      // inside the input; an earlier generator, which gives expressions (=data.<field>), the expression of the object as before
      var names = Object.keys(params);
      if (names.length) {
        var templates = names.every(function (name) { return typeof params[name] !== "string" || params[name].indexOf("=") !== 0; });
        service.input.params = templates ? clone(params) : "={ " + names.map(function (name) { return name + ": data." + name; }).join(", ") + " }";
      }
      state.service = service;
      return d;
    }
    var ui = isObject(state.ui) ? state.ui : {};
    delete ui.page;
    delete ui.component;
    ui.form = result.published;
    if (Object.keys(params).length) {
      ui.params = params;
    } else {
      delete ui.params;
    }
    state.ui = ui;
    return d;
  }

  // nocode-workflow-form-create: the No Code Studio form of the start, of a step or of an invitation, made by the form
  // generator from the workflow (lib_WorkflowEngine_c8oforms.workflow_form_generate), then recorded in the workflow,
  // saved at the revision given.
  api.formCreate = function (args) {
    return withBridge(function (session, actor) {
      var key = requireKey(args.workflowKey);
      var expected = integer(args.expectedRevision);
      if (expected === null || expected < 1) {
        throw badArgument("expectedRevision is required: the draftRevision read with nocode-workflow-get or returned by the last change");
      }
      var kind = trimmed(args.kind).toLowerCase() || "step";
      if (!KINDS[kind]) {
        throw badArgument("kind must be start (the form that starts a request), step (the form of a step) or invite (the form an outside respondent fills)");
      }
      var stateKey = trimmed(args.stateKey);
      if (kind !== "start" && !stateKey.length) {
        throw badArgument("stateKey is required for a step or an invitation: the key of the state in definition.states");
      }
      var fields = jsonArgument("fields", args.fields);
      if (fields !== null && !Array.isArray(fields)) {
        throw badArgument("fields must be a list of field names of the workflow");
      }
      var read = readDraft(session, actor, key, expected);
      if (read.refused) {
        return read.refused;
      }
      var definition = read.draft.definition;
      if (kind !== "start" && !(isObject(definition.states) && isObject(definition.states[stateKey]))) {
        throw badArgument("the workflow has no state " + stateKey + ": its states are " + Object.keys(isObject(definition.states) ? definition.states : {}).join(", "));
      }
      var lang = language(args);
      var generated = session.call("workflow_form_generate", { definition: definition, kind: kind, stateKey: stateKey,
        fields: fields || [], language: lang }, BRIDGE);
      if (!generated.ok) {
        return refusal(generated, actor, true);
      }
      var result = generated.result || {};
      var next = withGeneratedForm(definition, kind, stateKey, result, lang);
      var saved = session.call("workflowDraftPut", { workflowKey: key, definition: next, expectedRevision: String(expected) });
      if (!saved.ok) {
        var refused = refusal(saved, actor, true);
        refused.form = { form: result.published, name: result.name || null, recorded: false };
        return refused;
      }
      return {
        status: "ok",
        actor: actor,
        workflowKey: key,
        kind: kind,
        stateKey: kind === "start" ? null : stateKey,
        form: { form: result.published, name: result.name || null, recorded: true },
        draftRevision: saved.result.draftRevision,
        validation: validationOf(saved.result.validation),
        next: "The form is published for the workflow and recorded in it. nocode-form-get reads it (its draft id is the form id without published_); change it with the nocode-form tools, keeping its workflow variables and its submit action. " + nextOf({ draftRevision: saved.result.draftRevision, definition: next })
      };
    });
  };

  // nocode-workflow-publish: the No Code Studio forms of the workflow changed since their publication, then the workflow
  // at the revision the user checked, as Publish of the Workflow Studio does. Only when the user asked (confirm).
  api.publish = function (args) {
    return withBridge(function (session, actor) {
      var key = requireKey(args.workflowKey);
      var expected = integer(args.expectedRevision);
      if (expected === null || expected < 1) {
        throw badArgument("expectedRevision is required: the draftRevision the user checked");
      }
      var read = readDraft(session, actor, key, expected);
      if (read.refused) {
        return read.refused;
      }
      var definition = read.draft.definition;
      var status = session.call("workflow_forms_status", { definition: definition }, BRIDGE);
      var toPublish = status.ok && isObject(status.result) && Array.isArray(status.result.forms)
        ? status.result.forms.filter(function (form) { return isTrue(form.changed) && isTrue(form.readable); }) : [];
      if (!bool(args.confirm, false)) {
        return {
          status: "confirmation_required",
          actor: actor,
          published: false,
          workflowKey: key,
          draftRevision: read.draft.draftRevision,
          publishedVersion: read.draft.publishedVersion === undefined ? null : read.draft.publishedVersion,
          hasUnpublishedChanges: isTrue(read.draft.hasUnpublishedChanges),
          validation: validationOf(read.draft.validation),
          formsToPublish: toPublish.map(function (form) { return { form: form.form, name: form.name || null }; }),
          message: "Nothing was published. Publish only when the user explicitly asked to publish this workflow: then call again with confirm true and the draftRevision they checked. Its No Code Studio forms changed since their publication are published with it; requests already running keep their version."
        };
      }
      var forms = [];
      if (toPublish.length) {
        var names = {};
        toPublish.forEach(function (form) { names[form.form] = form.name || form.form; });
        var published = session.call("workflow_forms_publish", { definition: definition, forms: toPublish.map(function (form) { return form.form; }) }, BRIDGE);
        if (published.ok && isObject(published.result) && Array.isArray(published.result.forms)) {
          forms = published.result.forms.map(function (form) {
            var item = { form: form.form, name: names[form.form] || null, published: isTrue(form.ok) };
            if (!item.published && form.error) { item.error = form.error; }
            return item;
          });
        } else {
          forms = toPublish.map(function (form) {
            return { form: form.form, name: form.name || null, published: false, error: published.error ? published.error.message : "not published" };
          });
        }
      }
      var variables = { workflowKey: key, expectedRevision: String(expected) };
      if (trimmed(args.notes).length) { variables.notes = trimmed(args.notes); }
      var done = session.call("workflowDraftPublish", variables);
      if (!done.ok) {
        var refused = refusal(done, actor, true);
        refused.published = false;
        refused.forms = forms;
        if (done.error.code === "VALIDATION" && isObject(done.error.details)) {
          refused.validation = validationOf(done.error.details);
          delete refused.error.details;
        }
        return refused;
      }
      var result = done.result;
      var out = {
        status: "ok",
        actor: actor,
        published: !isTrue(result.unchanged),
        unchanged: isTrue(result.unchanged),
        workflowKey: result.workflowKey,
        publishedVersion: result.publishedVersion,
        publishedAt: result.publishedAt || null,
        forms: forms,
        validation: validationOf(result.validation),
        next: "Requesters start it from New request in the menu Workflows of No Code Studio (or from its start form); the steps wait in the Inbox " +
          "of the users of the group of each role. Name these screens as No Code Studio shows them in the user's language (uiLabels), " +
          "alone, never followed by their English name. Tell the user who acts at each step: a group of No Code Studio (an administrator puts the right people in it: side menu Administration → Groups), " +
          "a user (by their e-mail address) or a role of the role directory (the rows of its table give it). " +
          "Call the role initiator the requester in the user's language (« le demandeur » in French), never by its key, not even in parentheses. " +
          "Name the workflow, its forms, steps and actions by their titles and labels, never by workflowKey, a form id (published_…) or a key, not even in parentheses."
      };
      if (forms.some(function (form) { return !form.published; })) {
        out.message = "The workflow is published, but some of its forms were not: see forms. Publish them with nocode-form-publish, or call again after fixing them.";
      }
      return noCodeUiLabels(out, ["workflows", "newRequest", "inbox", "administration", "groups"]);
    });
  };
})(C8O.nocodeWorkflowTools);
