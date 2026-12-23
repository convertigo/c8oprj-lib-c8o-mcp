/*
 * No Code Baserow helpers for lib_ConvertigoMCP.
 * Baserow access stays delegated to lib_BaseRow requestables.
 */

var HashMap = Packages.java.util.HashMap;
var InternalRequester = Packages.com.twinsoft.convertigo.engine.requesters.InternalRequester;
var InternalHttpServletRequest = Packages.com.twinsoft.convertigo.engine.requesters.InternalHttpServletRequest;
var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
var JsonOutput = Packages.com.twinsoft.convertigo.engine.enums.JsonOutput;
var Engine = Packages.com.twinsoft.convertigo.engine.Engine;

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeBaserow = C8O.nocodeBaserow || {};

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

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  // The HTTP request the calls go through: the internal request of an edit running in a thread of its own
  // (js/nocode_form_edit_job.js), which outlives the call, else the request of the call.
  function callRequest() {
    if (C8O.detachedRequest) {
      return C8O.detachedRequest;
    }
    return typeof context !== "undefined" && context && context.httpServletRequest ? context.httpServletRequest : null;
  }

  function requestBearerToken() {
    try {
      var bearerRequest = callRequest();
      if (!bearerRequest) {
        return "";
      }
      var authorization = bearerRequest.getHeader("Authorization");
      var value = trimmed(authorization);
      var prefix = "Bearer ";
      if (value.substring(0, prefix.length).toLowerCase() === prefix.toLowerCase()) {
        return trimmed(value.substring(prefix.length));
      }
    } catch (_ignoreBearer) {}
    return "";
  }

  function ensureArray(value) {
    if (value == null) {
      return [];
    }
    return Array.isArray(value) ? value : [value];
  }

  function callC8oSequence(project, sequence, variables) {
    var params = new HashMap();
    var projectArray = java.lang.reflect.Array.newInstance(java.lang.String, 1);
    projectArray[0] = project;
    params.put("__project", projectArray);
    params.put("__sequence", sequence);
    params.put("__context", "syncContext_" + java.util.UUID.randomUUID());
    var keys = Object.keys(variables || {});
    for (var i = 0; i < keys.length; i++) {
      if (variables[keys[i]] != null) {
        params.put(keys[i], variables[keys[i]]);
      }
    }
    // read once: the engine removes context from the scope when the sequence of the call ends, which an edit running
    // in a thread of its own (js/nocode_form_edit_job.js) outlives
    var hasContext = typeof context !== "undefined" && context ? context : null;
    var request = callRequest() || new InternalHttpServletRequest();
    var requester = new InternalRequester(params, request);
    var response = requester.processRequest();
    var json = JSON.parse(XMLUtils.XmlToJson(response.getDocumentElement(), true, true, JsonOutput.JsonRoot.docNode).toString());
    try {
      var ctx2 = requester.getContext();
      Engine.theApp.contextManager.remove(ctx2);
    } catch (_ignoreCtx) {}
    if (hasContext && hasContext.logParameters) {
      org.apache.log4j.MDC.put("ContextualParameters", hasContext.logParameters);
    }
    return json;
  }

  function callC8oTransaction(project, connector, transaction, variables) {
    var params = new HashMap();
    var projectArray = java.lang.reflect.Array.newInstance(java.lang.String, 1);
    projectArray[0] = project;
    params.put("__project", projectArray);
    params.put("__connector", connector);
    params.put("__transaction", transaction);
    params.put("__context", "syncContext_" + java.util.UUID.randomUUID());
    var keys = Object.keys(variables || {});
    for (var i = 0; i < keys.length; i++) {
      if (variables[keys[i]] != null) {
        params.put(keys[i], variables[keys[i]]);
      }
    }
    // read once: the engine removes context from the scope when the sequence of the call ends, which an edit running
    // in a thread of its own (js/nocode_form_edit_job.js) outlives
    var hasContext = typeof context !== "undefined" && context ? context : null;
    var request = callRequest() || new InternalHttpServletRequest();
    var requester = new InternalRequester(params, request);
    var response = requester.processRequest();
    var json = JSON.parse(XMLUtils.XmlToJson(response.getDocumentElement(), true, true, JsonOutput.JsonRoot.docNode).toString());
    try {
      var ctx2 = requester.getContext();
      Engine.theApp.contextManager.remove(ctx2);
    } catch (_ignoreCtx) {}
    if (hasContext && hasContext.logParameters) {
      org.apache.log4j.MDC.put("ContextualParameters", hasContext.logParameters);
    }
    return json;
  }

  // A native lib_BaseRow sequence (TableGetDataNative) called as the native sequences of lib_BaseRow call each other
  // (__nativeCall): its outputs come back as a map of their values, a JSON text when its run built a document (an
  // error step), or a document on an engine that answers XML.
  function callC8oSequenceNative(project, sequence, variables) {
    var params = new HashMap();
    var projectArray = java.lang.reflect.Array.newInstance(java.lang.String, 1);
    projectArray[0] = project;
    params.put("__project", projectArray);
    params.put("__sequence", sequence);
    params.put("__context", "syncContext_" + java.util.UUID.randomUUID());
    params.put("__nativeCall", "true");
    var keys = Object.keys(variables || {});
    for (var i = 0; i < keys.length; i++) {
      if (variables[keys[i]] != null) {
        params.put(keys[i], variables[keys[i]]);
      }
    }
    // read once: the engine removes context from the scope when the sequence of the call ends, which an edit running
    // in a thread of its own (js/nocode_form_edit_job.js) outlives
    var hasContext = typeof context !== "undefined" && context ? context : null;
    var request = callRequest() || new InternalHttpServletRequest();
    var requester = new InternalRequester(params, request);
    var response = requester.processRequest();
    var out = {};
    if (response != null && typeof response.entrySet === "function") {
      var entries = response.entrySet().iterator();
      while (entries.hasNext()) {
        var entry = entries.next();
        out[String(entry.getKey())] = entry.getValue();
      }
    } else if (response != null && typeof response.getDocumentElement === "function") {
      var json = JSON.parse(XMLUtils.XmlToJson(response.getDocumentElement(), true, true, JsonOutput.JsonRoot.docNode).toString());
      out = json.document || json;
    } else if (response != null) {
      var parsed = JSON.parse(String(response));
      out = (parsed && parsed.document) || parsed || {};
    }
    try {
      var ctx2 = requester.getContext();
      Engine.theApp.contextManager.remove(ctx2);
    } catch (_ignoreCtx) {}
    if (hasContext && hasContext.logParameters) {
      org.apache.log4j.MDC.put("ContextualParameters", hasContext.logParameters);
    }
    return out;
  }

  function currentMcpProjectName() {
    try {
      if (typeof context !== "undefined" && context && context.project && context.project.getName) {
        return String(context.project.getName());
      }
    } catch (_ignoreProjectName) {}
    return "lib_ConvertigoMCP";
  }

  function unwrapSequenceResult(response) {
    if (!response) {
      return response;
    }
    if (response.document && response.document.result) {
      return response.document.result;
    }
    if (response.doc && response.doc.document && response.doc.document.result) {
      return response.doc.document.result;
    }
    if (response.result) {
      return response.result;
    }
    return response;
  }

  // Baserow answers a refused request with an error code and, beside it, the detail of what it refused, such as
  // { error: "ERROR_REQUEST_BODY_VALIDATION", detail: { <column>: [{ error, code }] } }: the code alone told an agent
  // nothing it could change (a west longitude refused by a number column without negative values, 17/11).
  function withDetail(error, holder) {
    var detail = holder ? holder.detail : null;
    if (detail == null || (error && typeof error === "object")) {
      return error;
    }
    return { code: String(error), message: String(error), detail: detail };
  }

  function detailText(detail) {
    if (detail == null) {
      return "";
    }
    var text = typeof detail === "string" ? detail : JSON.stringify(detail);
    return text.length > 600 ? text.substring(0, 600) + "..." : text;
  }

  function errorMessage(error) {
    if (error == null) {
      return "";
    }
    if (typeof error !== "object") {
      return String(error);
    }
    var message = String(error.message || error.code || (error.detail != null ? "" : JSON.stringify(error)));
    var detail = detailText(error.detail);
    return detail.length && message.indexOf(detail) < 0 ? (message.length ? message + " " : "") + detail : message;
  }

  function apiError(response) {
    if (!response) {
      return null;
    }
    if (response.document && response.document.error) {
      return withDetail(response.document.error, response.document);
    }
    if (response.doc && response.doc.document && response.doc.document.error) {
      return withDetail(response.doc.document.error, response.doc.document);
    }
    if (response.error) {
      return withDetail(response.error, response);
    }
    if (response.detail || response.code) {
      return {
        code: response.code || "baserow_error",
        message: response.detail || response.message || response.code
      };
    }
    if (response.document && (response.document.detail || response.document.code)) {
      return {
        code: response.document.code || "baserow_error",
        message: response.document.detail || response.document.message || response.document.code
      };
    }
    return null;
  }

  function validateToken(token) {
    var tokenValue = trimmed(token) || requestBearerToken();
    if (!tokenValue.length) {
      return {
        status: "invalid",
        authenticated: false,
        error: { code: "missing_token", message: "No Code assistant authentication is required." }
      };
    }
    var response = callC8oSequence(currentMcpProjectName(), "nocode_validate_token", { token: tokenValue, __nolog: "true" });
    var error = apiError(response);
    if (error) {
      return {
        status: "invalid",
        authenticated: false,
        error: error,
        response: unwrapSequenceResult(response)
      };
    }
    return unwrapSequenceResult(response);
  }

  function readApplications() {
    var response = callC8oSequence("lib_BaseRow", "formscommon_ApplicationsList", {});
    var error = apiError(response);
    if (error) {
      throw new Error(String(error.message || error.code || JSON.stringify(error)));
    }
    if (response && response.document && response.document.array != null) {
      return ensureArray(response.document.array);
    }
    if (response && response.doc && response.doc.document && response.doc.document.array != null) {
      return ensureArray(response.doc.document.array);
    }
    if (response && response.array != null) {
      return ensureArray(response.array);
    }
    return [];
  }

  // Runs fn with the engine logs off (the answers below hold the Baserow account and its token), then restores the
  // caller's setting: a tool call may already run without logs.
  function withoutLogs(fn) {
    var MDC = org.apache.log4j.MDC;
    var previous = MDC.get("nolog");
    MDC.put("nolog", true);
    try {
      return fn();
    } finally {
      if (previous == null) {
        MDC.remove("nolog");
      } else {
        MDC.put("nolog", previous);
      }
    }
  }

  // The Baserow token of the authenticated No Code user, as formscommon_FieldsList gets it for an editor. Asking
  // TokenGetOrRefresh with the account also makes it the session's previous token, so the lib_BaseRow sequences called
  // afterwards without an account (TableCreateColumn, TableUpdateRow...) use it instead of the Baserow admin account.
  function editorBaserowBearer() {
    return withoutLogs(function () {
      var account = callC8oSequence("C8Oforms", "BaserowAccountGet", {});
      var accountDoc = (account && (account.document || (account.doc && account.doc.document))) || {};
      if (accountDoc.error || !trimmed(accountDoc.email).length || !trimmed(accountDoc.password).length) {
        return "";
      }
      var token = callC8oSequence("lib_BaseRow", "TokenGetOrRefresh", {
        email: String(accountDoc.email),
        password: String(accountDoc.password)
      });
      var tokenDoc = (token && (token.document || (token.doc && token.doc.document))) || {};
      var bearer = trimmed(tokenDoc.Bearer);
      return !tokenDoc.error && /^JWT\s+\S+/.test(bearer) ? bearer : "";
    });
  }

  // lib_BaseRow keeps the fields of a table for 60 seconds (Baserow_API_spec._api_database_fields_table__table_id___GET,
  // responseExpiryDate absolute,60): right after a schema change it still answers the old columns, and a form using a
  // new column was refused. The same transaction called directly with __nocache reads Baserow again.
  function readFreshTableFields(tableId, bearer) {
    var response = withoutLogs(function () {
      return callC8oTransaction("lib_BaseRow", "Baserow_API_spec", "_api_database_fields_table__table_id___GET", {
        table_id: baserowId(tableId),
        __header_Authorization: bearer,
        __nocache: "true"
      });
    });
    var error = transactionError(response);
    if (error) {
      var failure = new Error("table " + tableId + ": " + String(error.message || error.code || JSON.stringify(error)));
      failure.baserowError = error;
      throw failure;
    }
    var envelope = (response && (response.document || (response.doc && response.doc.document))) || response || {};
    return envelope.array != null ? ensureArray(envelope.array) : null;
  }

  function readTableFields(tableId, editor, bearer) {
    if (trimmed(bearer).length) {
      try {
        var fresh = readFreshTableFields(tableId, bearer);
        if (fresh) {
          return fresh;
        }
      } catch (_freshFieldsError) {}
    }
    var fieldsConfig = {
      table_id: baserowId(tableId),
      editor: trimmed(editor)
    };
    var response = callC8oSequence("lib_BaseRow", "formscommon_FieldsList", {
      forms_config: JSON.stringify(fieldsConfig)
    });
    var error = apiError(response);
    if (error) {
      throw new Error("table " + tableId + ": " + String(error.message || error.code || JSON.stringify(error)));
    }
    if (response && response.document && response.document.array != null) {
      return ensureArray(response.document.array);
    }
    if (response && response.doc && response.doc.document && response.doc.document.array != null) {
      return ensureArray(response.doc.document.array);
    }
    if (response && response.array != null) {
      return ensureArray(response.array);
    }
    return [];
  }

  function numberOrNull(value) {
    if (value == null || value === "") {
      return null;
    }
    var parsed = Number(value);
    return isNaN(parsed) ? null : parsed;
  }

  function baserowId(value) {
    var parsed = numberOrNull(value);
    if (parsed == null) {
      return "";
    }
    return String(Math.round(parsed));
  }

  function normalizeTable(table, base, workspace) {
    var raw = table || {};
    return {
      id: numberOrNull(raw.id),
      name: trimmed(raw.name),
      order: numberOrNull(raw.order),
      databaseId: numberOrNull(raw.database_id || raw.databaseId || (base && base.id)),
      baseId: numberOrNull(base && base.id),
      baseName: trimmed(base && base.name),
      workspaceId: numberOrNull(workspace && workspace.id),
      workspaceName: trimmed(workspace && workspace.name)
    };
  }

  function booleanValue(value) {
    if (value === true) {
      return true;
    }
    if (value === false || value == null) {
      return false;
    }
    var text = trimmed(value).toLowerCase();
    return text === "true" || text === "1" || text === "yes";
  }

  function booleanDefault(value, defaultValue) {
    if (value == null || value === "") {
      return defaultValue;
    }
    return booleanValue(value);
  }

  function cloneShallow(value) {
    var out = {};
    if (!value) {
      return out;
    }
    var keys = Object.keys(value);
    for (var i = 0; i < keys.length; i++) {
      out[keys[i]] = value[keys[i]];
    }
    return out;
  }

  function normalizeColumn(field, table) {
    var raw = cloneShallow(field);
    raw.id = numberOrNull(raw.id);
    raw.name = trimmed(raw.name);
    raw.type = trimmed(raw.type);
    raw.order = numberOrNull(raw.order);
    raw.primary = raw.primary === true || raw.primary === "true";
    raw.readOnly = raw.read_only === true || raw.readOnly === true || raw.read_only === "true" || raw.readOnly === "true";
    raw.tableId = numberOrNull(table && table.id);
    raw.tableName = trimmed(table && table.name);
    raw.databaseId = numberOrNull(table && table.databaseId);
    raw.baseId = numberOrNull(table && table.baseId);
    raw.baseName = trimmed(table && table.baseName);
    raw.workspaceId = numberOrNull(table && table.workspaceId);
    raw.workspaceName = trimmed(table && table.workspaceName);
    return raw;
  }

  // A name filter matches whatever the case and the accents ("Suivi des actions" finds "suivi des Actions").
  function catalogNameKey(value) {
    var text = trimmed(value).toLowerCase();
    try {
      text = String(java.text.Normalizer.normalize(new java.lang.String(text), java.text.Normalizer.Form.NFD)).replace(/[\u0300-\u036f]/g, "");
    } catch (_noNormalizer) {
      if (typeof text.normalize === "function") {
        text = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      }
    }
    return text;
  }

  // How close two names are once case and accents are ignored, 0 to 1: one inside the other, else the share of their
  // letters an edit keeps (Levenshtein), raised by a word of four letters or more they share. A workspace named by the
  // user and not found is answered with the closest names, so the agent asks instead of creating a second one
  // (usage feedback 11/12: 39 workspaces in 4 pages, the one named not among them, a workspace of that name created).
  function nameCloseness(a, b) {
    var x = catalogNameKey(a);
    var y = catalogNameKey(b);
    if (!x.length || !y.length) {
      return 0;
    }
    if (x === y) {
      return 1;
    }
    if (Math.min(x.length, y.length) >= 3 && (x.indexOf(y) >= 0 || y.indexOf(x) >= 0)) {
      return 0.9;
    }
    var previous = [];
    for (var j = 0; j <= y.length; j++) {
      previous.push(j);
    }
    for (var i = 1; i <= x.length; i++) {
      var current = [i];
      for (var k = 1; k <= y.length; k++) {
        current.push(Math.min(previous[k] + 1, current[k - 1] + 1, previous[k - 1] + (x.charAt(i - 1) === y.charAt(k - 1) ? 0 : 1)));
      }
      previous = current;
    }
    var score = 1 - previous[y.length] / Math.max(x.length, y.length);
    var words = x.split(/[^a-z0-9]+/).filter(function (word) { return word.length >= 4; });
    var shared = y.split(/[^a-z0-9]+/).some(function (word) { return word.length >= 4 && words.indexOf(word) >= 0; });
    return shared ? Math.max(score, 0.6) : score;
  }

  // The items whose name is close to the one wanted (nameCloseness 0.5 or more), the closest first, at most max.
  function closestByName(items, wanted, max) {
    return ensureArray(items).map(function (item) {
      return { item: item, score: nameCloseness(item && item.name, wanted) };
    }).filter(function (entry) {
      return entry.score >= 0.5 && entry.score < 1;
    }).sort(function (a, b) {
      return b.score - a.score;
    }).slice(0, max || 5).map(function (entry) {
      return { id: entry.item.id, name: entry.item.name };
    });
  }

  // The workspaces of the user's own Baserow account, those without a base included (the catalog lists workspaces
  // through their bases: an empty workspace was not in it, and a schema naming it created a second one). null when they
  // cannot be read: the catalog is then answered as before.
  function readUserWorkspaces(bearer) {
    if (!trimmed(bearer).length) {
      return null;
    }
    try {
      var response = withoutLogs(function () {
        return callBaserowTransaction("_api_workspaces__GET", { __header_Authorization: bearer });
      });
      if (transactionError(response)) {
        return null;
      }
      var list = (response && response.document && response.document.array) ||
        (response && response.doc && response.doc.document && response.doc.document.array) || (response && response.array);
      if (list == null) {
        return null;
      }
      return ensureArray(list).map(function (item) {
        return { id: numberOrNull(item && item.id), name: trimmed(item && item.name) };
      }).filter(function (item) { return item.id != null; });
    } catch (_workspacesUnread) {
      return null;
    }
  }

  // The catalog with the user's workspaces that hold no base, each { id, name, bases: [] }, after the others.
  function withEmptyWorkspaces(catalog, workspaces) {
    if (!workspaces) {
      return catalog;
    }
    var known = {};
    ensureArray(catalog.workspaces).forEach(function (workspace) { known[String(workspace.id)] = true; });
    workspaces.forEach(function (workspace) {
      if (!known[String(workspace.id)]) {
        known[String(workspace.id)] = true;
        catalog.workspaces.push({ id: workspace.id, name: workspace.name, bases: [] });
      }
    });
    return catalog;
  }

  function catalogFiltered(filters) {
    filters = filters || {};
    return numberOrNull(filters.workspaceId) != null || numberOrNull(filters.databaseId) != null || numberOrNull(filters.tableId) != null ||
      trimmed(filters.workspaceName).length > 0 || trimmed(filters.databaseName).length > 0 || trimmed(filters.tableName).length > 0;
  }

  // A filter on the workspace alone answers the workspaces themselves, with all their bases, those without a table and
  // the empty workspaces included.
  function workspaceOnlyFilter(filters) {
    return numberOrNull(filters.databaseId) == null && numberOrNull(filters.tableId) == null &&
      !trimmed(filters.databaseName).length && !trimmed(filters.tableName).length;
  }

  function filterCatalog(catalog, filters) {
    var workspaceId = numberOrNull(filters.workspaceId);
    var databaseId = numberOrNull(filters.databaseId);
    var tableId = numberOrNull(filters.tableId);
    var databaseName = catalogNameKey(filters.databaseName);
    var tableName = catalogNameKey(filters.tableName);
    var workspaceName = catalogNameKey(filters.workspaceName);
    if (!catalogFiltered(filters)) {
      return catalog;
    }
    if (workspaceOnlyFilter(filters)) {
      var chosen = ensureArray(catalog.workspaces).filter(function (workspace) {
        return (workspaceId == null || numberOrNull(workspace.id) === workspaceId) &&
          (!workspaceName.length || catalogNameKey(workspace.name) === workspaceName);
      });
      var chosenBases = [];
      var chosenTables = [];
      chosen.forEach(function (workspace) {
        ensureArray(workspace.bases).forEach(function (base) {
          chosenBases.push(base);
          ensureArray(base.tables).forEach(function (table) { chosenTables.push(cloneShallow(table)); });
        });
      });
      return { workspaces: chosen, bases: chosenBases, tables: chosenTables };
    }

    var workspaces = [];
    var bases = [];
    var tables = [];
    var workspaceById = {};
    var baseById = {};
    var catalogBaseById = {};

    for (var b = 0; b < catalog.bases.length; b++) {
      var catalogBase = catalog.bases[b];
      if (catalogBase.id != null) {
        catalogBaseById["id:" + catalogBase.id] = catalogBase;
      }
    }

    function workspaceKey(table) {
      return table.workspaceId == null ? "name:" + table.workspaceName : "id:" + table.workspaceId;
    }

    function baseKey(table) {
      return table.baseId == null ? "name:" + table.workspaceId + ":" + table.baseName : "id:" + table.baseId;
    }

    for (var i = 0; i < catalog.tables.length; i++) {
      var table = catalog.tables[i];
      if (workspaceId != null && table.workspaceId !== workspaceId) {
        continue;
      }
      if (databaseId != null && table.databaseId !== databaseId && table.baseId !== databaseId) {
        continue;
      }
      if (tableId != null && table.id !== tableId) {
        continue;
      }
      if (databaseName.length && catalogNameKey(table.baseName) !== databaseName) {
        continue;
      }
      if (tableName.length && catalogNameKey(table.name) !== tableName) {
        continue;
      }
      if (workspaceName.length && catalogNameKey(table.workspaceName) !== workspaceName) {
        continue;
      }

      var wKey = workspaceKey(table);
      if (!workspaceById[wKey]) {
        workspaceById[wKey] = {
          id: table.workspaceId,
          name: table.workspaceName,
          bases: []
        };
        workspaces.push(workspaceById[wKey]);
      }

      var bKey = baseKey(table);
      if (!baseById[bKey]) {
        var baseMeta = catalogBaseById[bKey] || {};
        baseById[bKey] = {
          id: table.baseId,
          name: table.baseName,
          order: numberOrNull(baseMeta.order),
          type: trimmed(baseMeta.type) || "database",
          workspaceId: table.workspaceId,
          workspaceName: table.workspaceName,
          tables: []
        };
        bases.push(baseById[bKey]);
        workspaceById[wKey].bases.push(baseById[bKey]);
      }

      var tableCopy = cloneShallow(table);
      baseById[bKey].tables.push(tableCopy);
      tables.push(tableCopy);
    }

    return {
      workspaces: workspaces,
      bases: bases,
      tables: tables
    };
  }

  function hydrateColumns(catalog, authentication, bearer) {
    var columns = [];
    var editor = authentication && authentication.user;
    for (var i = 0; i < catalog.tables.length; i++) {
      var table = catalog.tables[i];
      var rawFields = readTableFields(table.id, editor, bearer);
      table.columns = [];
      for (var f = 0; f < rawFields.length; f++) {
        var column = normalizeColumn(rawFields[f], table);
        table.columns.push(column);
        columns.push(column);
      }
      table.columnCount = table.columns.length;
    }
    return columns;
  }

  function normalizeBase(application) {
    var app = application || {};
    var workspace = app.workspace || app.group || {};
    var base = {
      id: numberOrNull(app.id),
      name: trimmed(app.name),
      order: numberOrNull(app.order),
      type: trimmed(app.type),
      workspaceId: numberOrNull(workspace.id),
      workspaceName: trimmed(workspace.name),
      tables: []
    };
    var tables = ensureArray(app.tables);
    for (var i = 0; i < tables.length; i++) {
      base.tables.push(normalizeTable(tables[i], base, workspace));
    }
    return base;
  }

  function normalizeCatalog(applications) {
    var apps = ensureArray(applications);
    var workspaceById = {};
    var workspaces = [];
    var bases = [];
    var tables = [];

    for (var i = 0; i < apps.length; i++) {
      var app = apps[i] || {};
      if (trimmed(app.type) !== "database") {
        continue;
      }
      var workspace = app.workspace || app.group || {};
      var workspaceId = numberOrNull(workspace.id);
      var workspaceKey = workspaceId == null ? "name:" + trimmed(workspace.name) : "id:" + workspaceId;
      if (!workspaceById[workspaceKey]) {
        workspaceById[workspaceKey] = {
          id: workspaceId,
          name: trimmed(workspace.name),
          bases: []
        };
        workspaces.push(workspaceById[workspaceKey]);
      }
      var base = normalizeBase(app);
      bases.push(base);
      workspaceById[workspaceKey].bases.push(base);
      for (var t = 0; t < base.tables.length; t++) {
        tables.push(base.tables[t]);
      }
    }
    return {
      workspaces: workspaces,
      bases: bases,
      tables: tables
    };
  }

  // The view an agent reads: the workspace > base > table tree once, each column once with what a source, a filter or a
  // write needs (type, select choices, link target). The full view repeats every table in workspaces, bases and tables
  // (and every column four times), with all the raw Baserow field properties and the names of the workspace members:
  // 230 KB for 433 tables, spilled to a file the agent then parsed with shell commands. The Assistant's table picker
  // calls the sequence directly and keeps the full view.
  function compactColumn(column) {
    var out = { name: column.name, type: column.type };
    if (column.id != null) {
      out.id = column.id;
    }
    if (column.primary) {
      out.primary = true;
    }
    if (column.readOnly) {
      out.readOnly = true;
    }
    var options = ensureArray(column.select_options || column.selectOptions);
    if (options.length) {
      out.options = [];
      for (var i = 0; i < options.length; i++) {
        var value = trimmed(options[i] && typeof options[i] === "object" ? options[i].value : options[i]);
        if (value.length) {
          out.options.push(value);
        }
      }
    }
    var linkedTable = numberOrNull(column.link_row_table_id || column.linkRowTableId);
    if (linkedTable != null) {
      out.linksTo = linkedTable;
    }
    if (column.type === "formula" && trimmed(column.formula_type).length) {
      out.formulaType = trimmed(column.formula_type);
    }
    if (trimmed(column.error).length) {
      out.error = trimmed(column.error);
    }
    return out;
  }

  function compactCatalog(catalog) {
    var workspaces = [];
    var sourceWorkspaces = ensureArray(catalog && catalog.workspaces);
    for (var w = 0; w < sourceWorkspaces.length; w++) {
      var workspace = { id: sourceWorkspaces[w].id, name: sourceWorkspaces[w].name, bases: [] };
      var bases = ensureArray(sourceWorkspaces[w].bases);
      for (var b = 0; b < bases.length; b++) {
        var base = { id: bases[b].id, name: bases[b].name, tables: [] };
        var tables = ensureArray(bases[b].tables);
        for (var t = 0; t < tables.length; t++) {
          var table = { id: tables[t].id, name: tables[t].name };
          if (tables[t].columns) {
            table.columns = ensureArray(tables[t].columns).map(compactColumn);
          }
          base.tables.push(table);
        }
        workspace.bases.push(base);
      }
      workspaces.push(workspace);
    }
    return workspaces;
  }

  // The names view: each workspace with its bases, each base one line « name (id, n tables) », enough to choose one, in
  // one page. Past NAMES_VIEW_BUDGET characters as a client weighs the answer (JSON indented by 2) the bases are only
  // counted (39 workspaces made 82,000 characters in the compact view, 4 pages).
  var NAMES_VIEW_BUDGET = 12000;
  function namesCatalog(catalog, notes) {
    var full = ensureArray(catalog && catalog.workspaces).map(function (workspace) {
      return {
        id: workspace.id,
        name: workspace.name,
        bases: ensureArray(workspace.bases).map(function (base) {
          var count = ensureArray(base.tables).length;
          return base.name + " (" + base.id + ", " + count + " table" + (count === 1 ? "" : "s") + ")";
        })
      };
    });
    if (JSON.stringify(full, null, 2).length <= NAMES_VIEW_BUDGET) {
      return full;
    }
    notes.push("The bases are counted, not named, to keep this answer in one page: call again with workspaceId or workspaceName to list the bases of one workspace.");
    return full.map(function (workspace) { return { id: workspace.id, name: workspace.name, baseCount: workspace.bases.length }; });
  }

  function compactAuthentication(authentication) {
    var auth = authentication || {};
    return { status: auth.status, authenticated: auth.authenticated === true, user: auth.user };
  }

  function parseJsonInput(value, label, fallback) {
    if (value == null || value === "") {
      return fallback;
    }
    var isJavaString = false;
    try {
      isJavaString = value.getClass && String(value.getClass().getName()) === "java.lang.String";
    } catch (_ignoreStringClass) {}
    if (typeof value === "string" || value instanceof String || isJavaString) {
      try {
        return JSON.parse(String(value));
      } catch (e) {
        throw new Error(label + " must be valid JSON: " + e.message);
      }
    }
    return value;
  }

  function callBaserowTransaction(transaction, variables) {
    return callC8oTransaction("lib_BaseRow", "Baserow_API_spec", transaction, variables || {});
  }

  function getBaserowBearer() {
    var response = callC8oSequence("lib_BaseRow", "TokenGetOrRefresh", { __nolog: "true" });
    var error = apiError(response);
    if (error) {
      throw new Error(String(error.message || error.code || JSON.stringify(error)));
    }
    var bearer = "";
    if (response && response.document && response.document.Bearer) {
      bearer = trimmed(response.document.Bearer);
    } else if (response && response.doc && response.doc.document && response.doc.document.Bearer) {
      bearer = trimmed(response.doc.document.Bearer);
    } else if (response && response.Bearer) {
      bearer = trimmed(response.Bearer);
    }
    if (!/^JWT\s+\S+/.test(bearer)) {
      throw new Error("lib_BaseRow.TokenGetOrRefresh did not return a valid JWT bearer token.");
    }
    return bearer;
  }

  function firstObject(response) {
    if (!response) {
      return null;
    }
    if (response.document && response.document.object) {
      return response.document.object;
    }
    if (response.doc && response.doc.document && response.doc.document.object) {
      return response.doc.document.object;
    }
    if (response.object) {
      return response.object;
    }
    if (response.document) {
      return response.document;
    }
    return response;
  }

  function pathValue(value, path) {
    var current = value;
    for (var i = 0; i < path.length; i++) {
      if (current == null) {
        return null;
      }
      current = current[path[i]];
    }
    return current;
  }

  function transactionError(response) {
    var error = apiError(response);
    if (error) {
      return error;
    }
    var object = firstObject(response);
    if (object && object.error) {
      return withDetail(object.error, object);
    }
    if (object && object.detail && detailText(object.detail).length) {
      return { code: "baserow_error", message: detailText(object.detail) };
    }
    var httpStatus = pathValue(response, ["document", "HttpInfo", "status"]);
    if (httpStatus && numberOrNull(httpStatus.code) >= 400) {
      return {
        code: "http_" + httpStatus.code,
        message: String(httpStatus.text || "HTTP " + httpStatus.code)
      };
    }
    var httpErrors = pathValue(response, ["document", "HttpInfo", "errors"]);
    if (httpErrors) {
      return {
        code: "http_error",
        message: String(httpErrors)
      };
    }
    return null;
  }

  function callBaserowJson(transaction, variables) {
    var response = callBaserowTransaction(transaction, variables);
    var error = transactionError(response);
    if (error) {
      throw new Error(errorMessage(error));
    }
    return firstObject(response);
  }

  function isUrlNotFoundError(error) {
    return String(error && error.message ? error.message : error).indexOf("URL_NOT_FOUND") !== -1;
  }

  function normalizeFieldType(type) {
    var value = trimmed(type).toLowerCase();
    var aliases = {
      link: "link_row",
      relation: "link_row",
      relationship: "link_row",
      lookup_field: "lookup",
      reported: "lookup",
      rapport: "lookup",
      single: "single_select",
      select: "single_select",
      multiselect: "multiple_select",
      multi_select: "multiple_select",
      multiple: "multiple_select",
      checkbox: "boolean",
      bool: "boolean",
      integer: "number",
      decimal: "number",
      text_long: "long_text",
      datetime: "date"
    };
    return aliases[value] || value;
  }

  // the color of a choice given as a plain value, by its place among the values
  var SELECT_DEFAULT_COLORS = ["light-blue", "light-green", "light-orange", "light-red", "light-purple", "light-pink", "light-gray"];

  function normalizeSelectOptions(values) {
    var array = ensureArray(values);
    var out = [];
    for (var i = 0; i < array.length; i++) {
      var value = array[i];
      if (value && typeof value === "object") {
        out.push(value);
      } else if (trimmed(value).length) {
        out.push({ value: trimmed(value), color: SELECT_DEFAULT_COLORS[i % SELECT_DEFAULT_COLORS.length] });
      }
    }
    return out;
  }

  function indexByName(items) {
    var map = {};
    for (var i = 0; i < ensureArray(items).length; i++) {
      var item = items[i];
      var name = trimmed(item && item.name).toLowerCase();
      if (name.length) {
        map[name] = item;
      }
    }
    return map;
  }

  function fieldNameKey(name) {
    return trimmed(name).toLowerCase();
  }

  function buildRowFieldResolver(tableSpec, existingFields) {
    var existingByName = {};
    var primaryField = null;
    var fields = ensureArray(existingFields);
    for (var i = 0; i < fields.length; i++) {
      var existing = fields[i] || {};
      var existingName = trimmed(existing.name);
      if (existingName.length) {
        existingByName[fieldNameKey(existingName)] = existing;
      }
      if (existing.primary === true || existing.primary === "true") {
        primaryField = existing;
      }
    }

    var byInputKey = {};
    for (var f = 0; f < tableSpec.fields.length; f++) {
      var spec = tableSpec.fields[f];
      var key = fieldNameKey(spec.name);
      var realField = existingByName[key] || null;
      byInputKey[key] = {
        spec: spec,
        name: realField ? trimmed(realField.name) : spec.name,
        field: realField || spec
      };
    }

    if (primaryField) {
      var primaryName = trimmed(primaryField.name);
      var primaryEntry = { spec: null, name: primaryName, field: primaryField };
      byInputKey[fieldNameKey(primaryName)] = primaryEntry;
      // The schema's primaryField, "name" and "nom" stand for the primary field only when no column has that name: on
      // Habilitations_KPI_Test (primary Email, a column Nom), rows given alone with { Email, Nom } wrote the Nom into
      // Email (test-nocode, 23/11).
      [tableSpec.primaryField, "name", "nom"].forEach(function (alias) {
        var key = fieldNameKey(alias);
        if (key.length && !byInputKey[key] && !existingByName[key]) {
          byInputKey[key] = primaryEntry;
        }
      });
    }

    return {
      resolve: function (name) {
        var key = fieldNameKey(name);
        return byInputKey[key] || {
          spec: null,
          name: name,
          field: existingByName[key] || null
        };
      }
    };
  }

  function findByIdOrName(items, id, name) {
    var targetId = numberOrNull(id);
    var targetName = trimmed(name).toLowerCase();
    for (var i = 0; i < ensureArray(items).length; i++) {
      var item = items[i];
      if (targetId != null && numberOrNull(item && item.id) === targetId) {
        return item;
      }
      if (targetName.length && trimmed(item && item.name).toLowerCase() === targetName) {
        return item;
      }
    }
    return null;
  }

  function findTableInBase(catalog, table, base) {
    // A base still to create (a plan) holds no table yet: a table of that name in another base is another table
    // (test-nocode: the plan of a new base "Congés Charles" showed table 5281 of the Vacations workspace as existing).
    if (base && numberOrNull(base.id) == null) {
      return null;
    }
    var targetId = numberOrNull(table && table.id);
    var targetName = trimmed(table && table.name).toLowerCase();
    var baseId = numberOrNull(base && base.id);
    for (var i = 0; i < ensureArray(catalog && catalog.tables).length; i++) {
      var candidate = catalog.tables[i];
      var candidateBaseId = numberOrNull(candidate.baseId || candidate.databaseId);
      if (baseId != null && candidateBaseId !== baseId) {
        continue;
      }
      if (targetId != null && numberOrNull(candidate.id) === targetId) {
        return candidate;
      }
      if (targetName.length && trimmed(candidate.name).toLowerCase() === targetName) {
        return candidate;
      }
    }
    return null;
  }

  function buildTableMapForSchema(schema, catalog, base) {
    var map = {};
    for (var i = 0; i < ensureArray(schema && schema.tables).length; i++) {
      var table = findTableInBase(catalog, schema.tables[i], base);
      if (table) {
        map[schema.tables[i].name.toLowerCase()] = table;
      }
    }
    return map;
  }

  // Rollup fields (an aggregate of a field of the linked rows: the total of the amounts of the lines of an order) and
  // count fields (how many rows a link holds) are written like a lookup: through, the link field of the table, and for a
  // rollup targetField, the field of the linked table, with rollupFunction (sum by default), the names
  // nocode-baserow-schema-get reads them with (lib_BaseRow baserow_schema.js). They were left out of the apply, and an
  // agent told the user that the No Code tools could not total the linked rows (test-nocode 15/12).
  var ROLLUP_FUNCTIONS = ["sum", "min", "max", "avg", "count", "countall", "any", "every", "join", "stddev_pop",
    "stddev_sample", "variance_pop", "variance_sample", "median", "mode"];
  var ROLLUP_FUNCTION_ALIASES = { average: "avg", mean: "avg", total: "sum", minimum: "min", maximum: "max" };
  // the computed fields whose number result takes decimal places (Baserow number_decimal_places of the field)
  var COMPUTED_DECIMAL_TYPES = ["formula", "rollup"];
  // the types Baserow holds as the primary field of a table (lib_BaseRow baserow_schema.js PRIMARY_TYPES)
  var PRIMARY_TYPES = ["text", "long_text", "number", "boolean", "date", "email", "phone_number", "url", "rating",
    "duration", "uuid", "autonumber", "created_on", "last_modified", "formula", "single_select"];

  function rollupFunctionOf(field, type, path) {
    var given = trimmed(field.rollupFunction || field.rollup_function || field["function"] || field.aggregate).toLowerCase();
    if (!given.length) {
      return null;
    }
    if (type !== "rollup") {
      throw new Error(path + ": rollupFunction is for a rollup field, not a " + type + " field");
    }
    var name = ROLLUP_FUNCTION_ALIASES[given] || given;
    if (ROLLUP_FUNCTIONS.indexOf(name) < 0) {
      throw new Error(path + ": unknown rollupFunction " + given + " (one of " + ROLLUP_FUNCTIONS.join(", ") + ")");
    }
    return name;
  }

  // decimals of a formula or a rollup field: the decimal places of its number result (none when not given)
  function computedDecimalsOf(field, type, path) {
    if (COMPUTED_DECIMAL_TYPES.indexOf(type) < 0) {
      return null;
    }
    var given = field.decimals != null ? field.decimals : field.decimalPlaces;
    if (given == null || !trimmed(given).length) {
      return null;
    }
    var decimals = Number(given);
    if (!(decimals >= 0 && decimals <= NUMBER_MAX_DECIMALS && Math.floor(decimals) === decimals)) {
      throw new Error(path + ".decimals must be a whole number from 0 to " + NUMBER_MAX_DECIMALS);
    }
    return decimals;
  }

  // Baserow number fields refuse a value below 0 unless number_negative is set, and more decimals than
  // number_decimal_places (0 by default): a field created with neither refused a west longitude (17/11). A number field
  // accepts negative values unless the schema says otherwise (negative:false, unsigned:true or min >= 0); decimals sets
  // its decimal places (0 for the type alias "integer", 2 for "decimal", else those of the sample rows, when not given).
  // The options given in baserowOptions win.
  var NUMBER_MAX_DECIMALS = 10;
  function numberSpec(field, rawType, path) {
    var negative = null;
    var decimals = null;
    function setNegative(value, option) {
      if (negative !== null && negative !== value) {
        throw new Error(path + ": " + option + " contradicts another option of the field (negative, unsigned, min): give one");
      }
      negative = value;
    }
    if (field.negative != null) { setNegative(booleanValue(field.negative), "negative"); }
    if (field.unsigned != null) { setNegative(!booleanValue(field.unsigned), "unsigned"); }
    if (field.min != null && trimmed(field.min).length) {
      var min = Number(field.min);
      if (!isFinite(min)) { throw new Error(path + ".min must be a number"); }
      setNegative(min < 0, "min");
    }
    var givenDecimals = field.decimals != null ? field.decimals : field.decimalPlaces;
    if (givenDecimals != null && trimmed(givenDecimals).length) {
      decimals = Number(givenDecimals);
      if (!(decimals >= 0 && decimals <= NUMBER_MAX_DECIMALS && Math.floor(decimals) === decimals)) {
        throw new Error(path + ".decimals must be a whole number from 0 to " + NUMBER_MAX_DECIMALS);
      }
    }
    var options = field.baserowOptions || field.optionsObject || {};
    var explicit = { negative: negative !== null, decimals: decimals !== null };
    if (hasOwnKey(options, "number_negative")) {
      negative = booleanValue(options.number_negative);
      explicit.negative = true;
    }
    if (hasOwnKey(options, "number_decimal_places")) {
      decimals = numberOrNull(options.number_decimal_places);
      explicit.decimals = decimals != null;
    }
    if (decimals === null && rawType === "integer") {
      decimals = 0;
      explicit.decimals = true;
    } else if (decimals === null && rawType === "decimal") {
      decimals = 2;
    }
    return {
      negative: negative === null ? true : negative,
      decimals: decimals,
      explicit: explicit
    };
  }

  // The sign and the decimal places of a value written to a number field, as Baserow counts them on the text sent
  // (trailing zeros of a text included); null for what is not a plain number.
  function numberValueFacts(value) {
    if (value == null || typeof value === "object" || typeof value === "boolean") {
      return null;
    }
    var text = trimmed(value);
    if (!text.length || !isFinite(Number(text))) {
      return null;
    }
    var match = /^([+-]?)\d*(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text);
    if (!match) {
      return null;
    }
    var decimals = (match[2] || "").length - (match[3] ? Number(match[3]) : 0);
    return { negative: Number(text) < 0, decimals: Math.max(0, decimals) };
  }

  // What the sample rows of a table need from each number field the schema lists: a field without decimals given gets
  // the decimal places of its values (a coordinate given with 5 decimals keeps them).
  function sampleNumberNeeds(fields, rows) {
    fields.forEach(function (field) {
      if (field.type !== "number" || !field.number) {
        return;
      }
      var key = fieldNameKey(field.name);
      var need = { negative: false, decimals: 0 };
      rows.forEach(function (row) {
        Object.keys(row && typeof row === "object" ? row : {}).forEach(function (name) {
          var facts = fieldNameKey(name) === key ? numberValueFacts(row[name]) : null;
          if (facts) {
            need.negative = need.negative || facts.negative;
            need.decimals = Math.max(need.decimals, facts.decimals);
          }
        });
      });
      need.decimals = Math.min(need.decimals, NUMBER_MAX_DECIMALS);
      field.number.need = need;
      if (!field.number.explicit.decimals && need.decimals > (field.number.decimals || 0)) {
        field.number.decimals = need.decimals;
      }
    });
  }

  function hasOwnKey(object, key) {
    return !!object && typeof object === "object" && Object.prototype.hasOwnProperty.call(object, key);
  }

  function normalizeSchema(rawSchema) {
    var schema = rawSchema || {};
    var tables = ensureArray(schema.tables || schema.entities || schema.collections);
    var normalizedTables = [];
    for (var i = 0; i < tables.length; i++) {
      var table = tables[i] || {};
      var tableName = trimmed(table.name || table.table || table.id);
      if (!tableName.length) {
        throw new Error("schema.tables[" + i + "].name is required.");
      }
      var fields = ensureArray(table.fields || table.columns);
      var normalizedFields = [];
      for (var f = 0; f < fields.length; f++) {
        var field = fields[f] || {};
        var fieldName = trimmed(field.name || field.column);
        if (!fieldName.length) {
          throw new Error("schema.tables[" + i + "].fields[" + f + "].name is required.");
        }
        var type = normalizeFieldType(field.type || "text");
        var fieldPath = "schema.tables[" + i + "].fields[" + f + "] (" + fieldName + ")";
        normalizedFields.push({
          name: fieldName,
          type: type,
          required: booleanValue(field.required || field.mandatory || field.obligatoire),
          description: trimmed(field.description || field.notes || field.comment),
          values: field.values || field.options,
          targetTable: trimmed(field.targetTable || field.linkRowTable || field.relation || field.target || field.table),
          through: trimmed(field.through || field.throughField || field.linkField),
          targetField: trimmed(field.targetField || field.lookupField || field.field),
          multiple: field.multiple,
          createRelatedField: field.createRelatedField,
          relatedFieldName: trimmed(field.relatedFieldName || field.linkRowRelatedFieldName),
          formula: trimmed(field.formula),
          rollupFunction: rollupFunctionOf(field, type, fieldPath),
          computedDecimals: computedDecimalsOf(field, type, fieldPath),
          remove: field.delete === true || field.remove === true || trimmed(field.delete).toLowerCase() === "true" || trimmed(field.remove).toLowerCase() === "true",
          confirmDelete: field.confirmDelete === true || trimmed(field.confirmDelete).toLowerCase() === "true",
          rename: trimmed(field.rename || field.newName),
          baserowOptions: field.baserowOptions || field.optionsObject || {},
          number: type === "number" ? numberSpec(field, trimmed(field.type).toLowerCase(), fieldPath) : null,
          raw: field
        });
      }
      sampleNumberNeeds(normalizedFields, ensureArray(table.sampleRows || table.rows || table.data));
      normalizedTables.push({
        id: numberOrNull(table.id || table.tableId),
        name: tableName,
        primaryField: trimmed(table.primaryField || table.primary || table.displayField),
        fields: normalizedFields,
        views: ensureArray(table.views),
        sampleRows: ensureArray(table.sampleRows || table.rows || table.data),
        upsertKey: trimmed(table.upsertKey || table.keyField),
        raw: table
      });
    }
    return {
      workspaceId: numberOrNull(schema.workspaceId),
      workspaceName: trimmed(schema.workspaceName || schema.workspace),
      baseId: numberOrNull(schema.baseId || schema.databaseId),
      baseName: trimmed(schema.baseName || schema.databaseName || schema.base || schema.database),
      tables: normalizedTables
    };
  }

  function pushAction(plan, type, message, extra) {
    var item = { type: type, message: message };
    var keys = Object.keys(extra || {});
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] !== "type" && keys[i] !== "message") {
        item[keys[i]] = extra[keys[i]];
      }
    }
    plan.actions.push(item);
    return item;
  }

  function formatLibWriteError(label, error) {
    var message = errorMessage(error);
    if (message.indexOf("URL_NOT_FOUND") !== -1) {
      return label + ": lib_BaseRow write primitive returned URL_NOT_FOUND. The schema is valid, but the loaded lib_BaseRow Baserow_API_spec connector cannot persist this write endpoint in the current runtime.";
    }
    return label + ": " + message;
  }

  function ensureWorkspace(plan, schema, create, apply, bearer, catalog) {
    if (schema.workspaceId != null) {
      return { id: schema.workspaceId, name: schema.workspaceName || "" };
    }
    if (!schema.workspaceName.length) {
      return null;
    }
    var workspace = findByIdOrName(catalog.workspaces, null, schema.workspaceName) || ensureArray(catalog.workspaces).filter(function (item) {
      return catalogNameKey(item && item.name) === catalogNameKey(schema.workspaceName);
    })[0] || null;
    if (workspace) {
      pushAction(plan, "workspace_exists", "Workspace already exists.", { workspaceId: workspace.id, workspaceName: workspace.name });
      return workspace;
    }
    if (!booleanDefault(create.workspace, false)) {
      pushAction(plan, "workspace_missing", "Workspace is missing and create.workspace is false.", { workspaceName: schema.workspaceName });
      return null;
    }
    pushAction(plan, "create_workspace", "Create workspace.", { workspaceName: schema.workspaceName });
    if (!apply) {
      return { id: null, name: schema.workspaceName };
    }
    var bearerToken = bearer || getBaserowBearer();
    var created = callBaserowJson("_api_workspaces__POST", {
      name: schema.workspaceName,
      __header_Authorization: bearerToken
    });
    var createdWorkspace = { id: numberOrNull(created.id), name: trimmed(created.name || schema.workspaceName) };
    plan.created.workspaces.push(createdWorkspace);
    return createdWorkspace;
  }

  function basesOfWorkspace(catalog, workspace) {
    var workspaceId = numberOrNull(workspace && workspace.id);
    if (workspaceId == null && workspace && trimmed(workspace.name).length) {
      // a workspace the plan creates holds no base yet
      return [];
    }
    if (workspaceId == null) {
      return ensureArray(catalog.bases);
    }
    return ensureArray(catalog.bases).filter(function (item) { return numberOrNull(item && item.workspaceId) === workspaceId; });
  }

  function ensureBase(plan, schema, create, apply, bearer, catalog, workspace) {
    if (schema.baseId != null) {
      return { id: schema.baseId, name: schema.baseName || "" };
    }
    if (!schema.baseName.length) {
      throw new Error("schema.baseId or schema.baseName is required.");
    }
    // A base name is looked up in the target workspace only: the same name in another workspace is another base
    // (test-nocode, Mistral run: workspace My APPS and "Gestion des congés" wrote into the base of Vacations).
    var base = findByIdOrName(basesOfWorkspace(catalog, workspace), null, schema.baseName);
    if (base) {
      pushAction(plan, "base_exists", "Base already exists.", { baseId: base.id, baseName: base.name, workspaceId: base.workspaceId });
      return base;
    }
    // the plan of a new workspace has no id yet: its base is planned as apply would create it
    if (!workspace || (numberOrNull(workspace.id) == null && (apply || !trimmed(workspace.name).length))) {
      throw new Error("Cannot create base without an existing or newly created workspace id.");
    }
    if (!booleanDefault(create.base, true)) {
      pushAction(plan, "base_missing", "Base is missing and create.base is false.", { baseName: schema.baseName, workspaceId: workspace.id });
      return null;
    }
    pushAction(plan, "create_base", "Create Baserow database application.", { baseName: schema.baseName, workspaceId: workspace.id });
    if (!apply) {
      return { id: null, name: schema.baseName, workspaceId: workspace.id };
    }
    var created;
    var bearerToken = bearer || getBaserowBearer();
    try {
      created = callBaserowJson("_api_applications_workspace__workspace_id___POST", {
        workspace_id: baserowId(workspace.id),
        name: schema.baseName,
        type: "database",
        __body: JSON.stringify({ name: schema.baseName, type: "database" }),
        __contentType: "application/json",
        __header_Authorization: bearerToken
      });
    } catch (workspaceCreateError) {
      try {
        created = callBaserowJson("_api_applications_group__group_id___POST", {
          group_id: baserowId(workspace.id),
          __body: JSON.stringify({ name: schema.baseName, type: "database" }),
          __contentType: "application/json",
          __header_Authorization: bearerToken
        });
      } catch (groupCreateError) {
        if (isUrlNotFoundError(workspaceCreateError) && isUrlNotFoundError(groupCreateError)) {
          throw new Error("Baserow base creation is unavailable in the loaded lib_BaseRow Baserow_API_spec connector (URL_NOT_FOUND). Use an existing baseId/baseName, or update the lib_BaseRow connector endpoints.");
        }
        throw workspaceCreateError;
      }
    }
    var createdBase = { id: numberOrNull(created.id), name: trimmed(created.name || schema.baseName), workspaceId: workspace.id };
    plan.created.bases.push({ id: createdBase.id, name: createdBase.name });
    return createdBase;
  }

  // The primary field of a new table: the schema's primaryField, else its first text field, else its first field.
  function tablePrimaryFieldName(table) {
    if (trimmed(table.primaryField).length) {
      return trimmed(table.primaryField);
    }
    var fields = ensureArray(table.fields);
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].type === "text") {
        return fields[i].name;
      }
    }
    return fields.length ? fields[0].name : "Name";
  }

  function ensureTable(plan, table, create, apply, bearer, base, catalog) {
    var existing = findTableInBase(catalog, table, base);
    if (existing) {
      pushAction(plan, "table_exists", "Table already exists.", { table: table.name, tableId: existing.id });
      return existing;
    }
    if (!booleanDefault(create.tables, true)) {
      pushAction(plan, "table_missing", "Table is missing and create.tables is false.", { table: table.name });
      return null;
    }
    if ((!base || numberOrNull(base.id) == null) && apply) {
      throw new Error("Cannot create table " + table.name + " without an existing or newly created base id.");
    }
    pushAction(plan, "create_table", "Create table.", { table: table.name, baseId: base ? base.id : null, primaryField: tablePrimaryFieldName(table) });
    if (!apply) {
      return { id: null, name: table.name, baseId: base ? base.id : null, databaseId: base ? base.id : null };
    }
    // Without data Baserow creates its example table (Name, Notes, Active and example rows). A header row alone gives a
    // table holding only its primary field, named as the schema asks, and no rows.
    var primaryField = tablePrimaryFieldName(table);
    var body = { name: table.name };
    if (Array.isArray(table.raw.data) && table.raw.data.length && Array.isArray(table.raw.data[0])) {
      body.data = table.raw.data;
      body.first_row_header = table.raw.first_row_header == null ? true : booleanValue(table.raw.first_row_header);
      primaryField = trimmed(body.first_row_header ? table.raw.data[0][0] : "") || primaryField;
    } else {
      body.data = [[primaryField]];
      body.first_row_header = true;
    }
    var created;
    var bearerToken = bearer || getBaserowBearer();
    try {
      created = callBaserowJson("_api_database_tables_database__database_id___POST", {
        database_id: baserowId(base.id),
        __body: JSON.stringify(body),
        __header_Authorization: bearerToken
      });
    } catch (tableCreateError) {
      if (isUrlNotFoundError(tableCreateError)) {
        throw new Error("Baserow table creation is unavailable in the loaded lib_BaseRow Baserow_API_spec connector (URL_NOT_FOUND). Use an existing table id/name, or update the lib_BaseRow connector endpoints.");
      }
      throw tableCreateError;
    }
    var createdTable = { id: numberOrNull(created.id), name: trimmed(created.name || table.name), baseId: base.id, databaseId: base.id };
    plan.created.tables.push({ id: createdTable.id, name: createdTable.name, primaryField: primaryField });
    return createdTable;
  }

  // Usage feedback (23/11): a link field to a table of the base that the schema did not list failed with "links to unknown
  // or unsaved table", a message that did not say to add that table, without fields, to the schema. The target of a link
  // is looked up in the schema first, then among the tables of the base (by id, name or Workspace~>Base~>Table path):
  // Baserow links only tables of the same base. outside: { catalog, base, fieldsOf(tableId) }.
  function linkTargetOutsideSchema(field, outside) {
    if (!outside || !outside.base || numberOrNull(outside.base.id) == null) {
      return null;
    }
    var ref = trimmed(field.targetTable);
    var segments = ref.split("~>").map(function (part) { return trimmed(part); });
    var tableName = segments[segments.length - 1];
    var wantedId = numberOrNull(field.raw && (field.raw.targetTableId || field.raw.linkRowTableId)) || numberOrNull(tableName);
    var baseId = numberOrNull(outside.base.id);
    var tables = ensureArray(outside.catalog && outside.catalog.tables);
    var matches = function (table) {
      return (wantedId != null && numberOrNull(table.id) === wantedId) || (tableName.length && trimmed(table.name).toLowerCase() === tableName.toLowerCase());
    };
    var inBase = tables.filter(function (table) { return numberOrNull(table.baseId || table.databaseId) === baseId && matches(table); });
    if (inBase.length) {
      return inBase[0];
    }
    var elsewhere = tables.filter(matches);
    var ofBase = tables.filter(function (table) { return numberOrNull(table.baseId || table.databaseId) === baseId; });
    var baseTables = ofBase.map(function (table) { return table.name + " (" + table.id + ")"; });
    var namedBase = findByIdOrName(outside.catalog && outside.catalog.bases, baseId, null);
    var baseName = trimmed(outside.base.name) || trimmed(namedBase && namedBase.name) || trimmed(ofBase.length && ofBase[0].baseName) || String(baseId);
    if (elsewhere.length) {
      throw new Error("Field " + field.name + " links to table " + ref + ", which is in another base (" + (elsewhere[0].baseName || elsewhere[0].baseId || elsewhere[0].databaseId) +
        "): Baserow links only tables of the same base, " + baseName + ". Its tables: " + baseTables.join(", ") + ".");
    }
    throw new Error("Field " + field.name + " links to table " + ref + ", which is neither in schema.tables nor among the tables of base " + baseName +
      " (" + (baseTables.length ? baseTables.join(", ") : "none") + "): give the name or the id of one of them as targetTable, or add the table to schema.tables to create it.");
  }

  function buildFieldBody(field, tableByName, fieldsByTableName, allowUnresolved, outside) {
    var body = { name: field.name, type: field.type };
    if (field.description.length) {
      body.description = field.description;
    }
    if (field.type === "number" && field.number) {
      body.number_negative = field.number.negative;
      if (field.number.decimals != null) {
        body.number_decimal_places = field.number.decimals;
      }
    }
    var optionKeys = Object.keys(field.baserowOptions || {});
    for (var i = 0; i < optionKeys.length; i++) {
      body[optionKeys[i]] = field.baserowOptions[optionKeys[i]];
    }
    if (field.type === "single_select" || field.type === "multiple_select") {
      body.select_options = normalizeSelectOptions(field.values);
    }
    if (field.type === "link_row") {
      var linkedTable = tableByName[field.targetTable.toLowerCase()];
      if (!linkedTable || numberOrNull(linkedTable.id) == null) {
        try {
          linkedTable = linkTargetOutsideSchema(field, outside) || linkedTable;
        } catch (outsideError) {
          if (!allowUnresolved) {
            throw outsideError;
          }
          if (outside && outside.warnings) {
            outside.warnings.push({ code: "link_target_unknown", table: field.raw && field.raw.tableName, field: field.name, message: String(outsideError && outsideError.message ? outsideError.message : outsideError) });
          }
        }
      }
      if (!linkedTable || numberOrNull(linkedTable.id) == null) {
        if (!allowUnresolved) {
          throw new Error("Field " + field.name + " links to unknown or unsaved table " + field.targetTable + ".");
        }
        body.link_row_table_id = null;
        body.link_row_table_name = field.targetTable;
      } else {
        body.link_row_table_id = numberOrNull(linkedTable.id);
      }
      if (field.createRelatedField != null) {
        body.has_related_field = booleanValue(field.createRelatedField);
      }
      if (field.relatedFieldName.length) {
        body.link_row_related_field_name = field.relatedFieldName;
      }
      if (field.multiple != null) {
        body.link_row_multiple_relationships = booleanValue(field.multiple);
      }
    }
    if (field.type === "rollup") {
      body.rollup_function = field.rollupFunction || "sum";
    }
    if (field.computedDecimals != null) {
      body.number_decimal_places = field.computedDecimals;
    }
    if (field.type === "lookup" || field.type === "rollup" || field.type === "count") {
      var kind = field.type.charAt(0).toUpperCase() + field.type.substring(1);
      if (!field.through.length) {
        throw new Error(kind + " field " + field.name + " needs through, the link_row field of its table that leads to the rows it reads.");
      }
      if (field.type !== "count" && !field.targetField.length) {
        throw new Error(kind + " field " + field.name + " needs targetField, the field of the linked table it reads.");
      }
      var currentFields = fieldsByTableName[trimmed(field.raw.tableName || "").toLowerCase()] || [];
      var throughField = findByIdOrName(currentFields, field.raw.throughFieldId, field.through);
      if (throughField && trimmed(throughField.type) && normalizeFieldType(throughField.type) !== "link_row") {
        throw new Error(kind + " field " + field.name + ": through " + field.through + " is a " + throughField.type + " field, not a link_row field of its table.");
      }
      if (!throughField) {
        if (!allowUnresolved) {
          throw new Error(kind + " field " + field.name + " needs an existing link field " + field.through + ".");
        }
        body.through_field_name = field.through;
        if (field.type !== "count") {
          body.target_field_name = field.targetField;
        }
        return body;
      }
      body.through_field_id = numberOrNull(throughField.id);
      if (field.type === "count") {
        return body;
      }
      var linkedTableId = numberOrNull(throughField.link_row_table_id || throughField.linkRowTableId);
      var targetFields = [];
      var tableNames = Object.keys(tableByName);
      for (var t = 0; t < tableNames.length; t++) {
        if (numberOrNull(tableByName[tableNames[t]].id) === linkedTableId) {
          targetFields = fieldsByTableName[tableNames[t]] || [];
          break;
        }
      }
      if (!targetFields.length && linkedTableId != null && outside && typeof outside.fieldsOf === "function") {
        // a link to a table of the base the schema does not list
        try { targetFields = outside.fieldsOf(linkedTableId) || []; } catch (_unreadLinkedFields) { targetFields = []; }
      }
      var targetField = findByIdOrName(targetFields, field.raw.targetFieldId, field.targetField);
      if (!targetField) {
        if (!allowUnresolved) {
          throw new Error(kind + " field " + field.name + " needs target field " + field.targetField + " in the linked table.");
        }
        body.target_field_name = field.targetField;
        return body;
      }
      body.target_field_id = numberOrNull(targetField.id);
    }
    if (field.type === "formula" && field.formula.length) {
      body.formula = field.formula;
    }
    return body;
  }

  // A change of a field names its type, and Baserow then asks again for what defines a field of that type, even unchanged
  // (usage feedback 07/12: a formula field renamed alone was refused with "formula: This field is required"). The change
  // carries the current values the field read gave.
  var FIELD_DEFINING_ATTRIBUTES = {
    formula: ["formula"],
    lookup: ["through_field_id", "target_field_id"],
    rollup: ["through_field_id", "target_field_id", "rollup_function"],
    count: ["through_field_id"]
  };
  function keepDefiningAttributes(body, existing) {
    var keys = FIELD_DEFINING_ATTRIBUTES[trimmed(existing && existing.type).toLowerCase()] || [];
    for (var k = 0; k < keys.length; k++) {
      if (body[keys[k]] == null && existing[keys[k]] != null && trimmed(existing[keys[k]]).length) {
        body[keys[k]] = existing[keys[k]];
      }
    }
    return body;
  }

  // ---- fields changed or deleted (usage feedback 18/11) -------------------------------------------------------------
  // An existing field of the schema: rename (rename: "<new name>"), a formula or a description that differs is changed
  // in place, with the user's account. Its type is never changed (a field_type_mismatch warning says it).
  function changeField(plan, tableSpec, existing, field, apply, bearer, existingByName, table, follow) {
    var body = {};
    var what = [];
    var previousName = trimmed(existing.name);
    if (field.rename.length && field.rename !== existing.name) {
      var taken = existingByName[field.rename.toLowerCase()];
      if (taken && taken !== existing) {
        throw new Error("Rename " + tableSpec.name + "." + field.name + " to " + field.rename + ": the table already has a field " + taken.name + ". Nothing of this field was changed.");
      }
      body.name = field.rename;
      what.push("name " + field.rename);
    }
    if (field.type === "formula" && field.formula.length && normalizeFieldType(existing.type) === "formula") {
      if (trimmed(existing.formula) !== field.formula) {
        body.formula = field.formula;
        what.push("formula");
      } else if (trimmed(existing.error).length) {
        // the formula it has, given while Baserow shows the field in error: saved again so Baserow computes it again
        // (usage feedback 07/12: a field stayed in error once its source was right, until saved again by hand)
        body.formula = field.formula;
        what.push("formula saved again to compute it again (in error: " + trimmed(existing.error) + ")");
      }
    }
    var existingType = normalizeFieldType(existing.type);
    if (field.computedDecimals == null && field.raw && field.raw.decimals != null && field.type !== existingType && COMPUTED_DECIMAL_TYPES.indexOf(existingType) >= 0) {
      plan.warnings.push({ code: "decimals_need_type", table: tableSpec.name, field: field.name,
        message: "decimals of " + tableSpec.name + "." + field.name + " was not applied: give its type (" + existingType + ") with it." });
    }
    // the decimal places of an existing formula or rollup (its values are computed again: nothing is lost)
    if (field.computedDecimals != null && existingType === field.type && numberOrNull(existing.number_decimal_places) !== field.computedDecimals) {
      body.number_decimal_places = field.computedDecimals;
      what.push("decimals " + field.computedDecimals);
    }
    if (field.type === "rollup" && existingType === "rollup" && field.rollupFunction && trimmed(existing.rollup_function).toLowerCase() !== field.rollupFunction) {
      body.rollup_function = field.rollupFunction;
      what.push("rollupFunction " + field.rollupFunction);
    }
    if (field.description.length && trimmed(existing.description) !== field.description) {
      body.description = field.description;
      what.push("description");
    }
    if (!what.length) {
      return false;
    }
    body.type = existing.type;
    if (!body.name) {
      body.name = existing.name;
    }
    keepDefiningAttributes(body, existing);
    // the plan shows the change as the apply sends it (usage feedback 07/12: the plan said {name} and the apply sent more)
    pushAction(plan, "update_field", "Change field: " + what.join(", ") + ".", { table: tableSpec.name, field: field.name, fieldId: existing.id, patch: cloneShallow(body) });
    if (follow) {
      if (body.name !== previousName) {
        follow.renames.push({ tableId: numberOrNull(table && table.id), table: tableSpec.name, fieldId: numberOrNull(existing.id), from: previousName, to: body.name });
      }
      follow.changed.push(numberOrNull(existing.id));
    }
    if (!apply) {
      return false;
    }
    var saved;
    try {
      saved = patchField(existing.id, body, bearer);
    } catch (patchError) {
      throw new Error(formatLibWriteError("Change field " + tableSpec.name + "." + field.name, patchError));
    }
    Object.keys(body).forEach(function (key) { existing[key] = body[key]; });
    if (saved && saved.error !== undefined) {
      existing.error = saved.error;
      if (trimmed(saved.error).length) {
        plan.warnings.push({ code: "field_in_error", table: tableSpec.name, field: trimmed(body.name), error: trimmed(saved.error),
          message: "Field " + tableSpec.name + "." + trimmed(body.name) + " was changed and Baserow shows it in error: " + trimmed(saved.error) + ". Correct its formula, or the field it reads, then apply again." });
      }
    }
    return true;
  }

  // A field changed: Baserow answers the field, whose error is the state of a formula (references the deleted or unknown
  // field…), not a refusal of the change: an answer naming the field is taken as it is.
  function patchField(fieldId, body, bearer) {
    var response = callBaserowTransaction("_api_database_fields__field_id___PATCH", {
      field_id: baserowId(fieldId),
      __body: JSON.stringify(body),
      __header_Authorization: trimmed(bearer).length ? bearer : getBaserowBearer()
    });
    var saved = firstObject(response);
    if (saved && numberOrNull(saved.id) === numberOrNull(fieldId) && trimmed(saved.name).length) {
      return saved;
    }
    var error = transactionError(response);
    if (error) {
      throw new Error(errorMessage(error));
    }
    return saved;
  }

  // ---- what reads a renamed or changed field (usage feedback 07/12) ------------------------------------------------
  // Baserow follows a renamed field in the field('…') of its own table, not in the lookup('<link>', '<field>') of the
  // formulas of other tables: those went in error, and the fields reading them with them. A field in error could also stay
  // so once its source was right again (a formula reading a lookup field), until saved again by hand.

  // A string of a Baserow formula at `at` (single or double quotes, a backslash escaping the next character).
  function readFormulaString(text, at) {
    var quote = text.charAt(at);
    if (quote !== "'" && quote !== "\"") {
      return null;
    }
    var value = "";
    for (var i = at + 1; i < text.length; i++) {
      var c = text.charAt(i);
      if (c === "\\" && i + 1 < text.length) {
        value += text.charAt(++i);
      } else if (c === quote) {
        return { value: value, start: at, end: i + 1, quote: quote };
      } else {
        value += c;
      }
    }
    return null;
  }

  function formulaString(value, quote) {
    return quote + String(value).replace(/\\/g, "\\\\").split(quote).join("\\" + quote) + quote;
  }

  function skipFormulaSpaces(text, at) {
    while (at < text.length && /\s/.test(text.charAt(at))) {
      at++;
    }
    return at;
  }

  // The field('<name>') and lookup('<link>', '<field>') of a formula, with the place of the looked up field's name.
  function formulaReferences(formula) {
    var text = String(formula == null ? "" : formula);
    var out = [];
    var i = 0;
    while (i < text.length) {
      var c = text.charAt(i);
      if (c === "'" || c === "\"") {
        var skipped = readFormulaString(text, i);
        i = skipped ? skipped.end : text.length;
        continue;
      }
      if (!/[A-Za-z_]/.test(c)) {
        i++;
        continue;
      }
      var j = i;
      while (j < text.length && /[A-Za-z0-9_]/.test(text.charAt(j))) {
        j++;
      }
      var name = text.substring(i, j).toLowerCase();
      var open = skipFormulaSpaces(text, j);
      if ((name === "field" || name === "lookup") && text.charAt(open) === "(") {
        var first = readFormulaString(text, skipFormulaSpaces(text, open + 1));
        var after = first ? skipFormulaSpaces(text, first.end) : -1;
        if (first && name === "field" && text.charAt(after) === ")") {
          out.push({ kind: "field", name: first.value });
        } else if (first && name === "lookup" && text.charAt(after) === ",") {
          var second = readFormulaString(text, skipFormulaSpaces(text, after + 1));
          if (second && text.charAt(skipFormulaSpaces(text, second.end)) === ")") {
            out.push({ kind: "lookup", link: first.value, target: second.value, targetAt: second });
          }
        }
      }
      i = j;
    }
    return out;
  }

  // The formula with the lookups through the given links of a renamed field naming it by its new name.
  // rewrites: [{ links: { <link field name>: true }, from, to }]
  function rewriteLookups(formula, rewrites) {
    var text = String(formula == null ? "" : formula);
    var refs = formulaReferences(text).filter(function (ref) { return ref.kind === "lookup"; });
    for (var r = refs.length - 1; r >= 0; r--) {
      for (var w = 0; w < rewrites.length; w++) {
        if (rewrites[w].links[refs[r].link] === true && refs[r].target === rewrites[w].from) {
          text = text.substring(0, refs[r].targetAt.start) + formulaString(rewrites[w].to, refs[r].targetAt.quote) + text.substring(refs[r].targetAt.end);
          break;
        }
      }
    }
    return text;
  }

  // The tables of the base of the schema, with their fields read now with the user's account (Baserow links only tables
  // of one base: no other base holds a lookup of its fields).
  function readBaseFields(plan, outside, warningCode, warningText) {
    var baseId = numberOrNull(outside && outside.base && outside.base.id);
    var tables = baseId == null ? [] : ensureArray(outside.catalog && outside.catalog.tables).filter(function (t) {
      return numberOrNull(t && t.databaseId) === baseId && numberOrNull(t.id) != null;
    });
    var out = { tables: [], fields: {} };
    tables.forEach(function (t) {
      try {
        out.fields[t.id] = ensureArray(outside.fieldsOf(t.id));
        out.tables.push(t);
      } catch (unreadError) {
        plan.warnings.push({ code: warningCode, table: t.name, message: "Table " + t.name + " could not be read with the user's account (" +
          String(unreadError && unreadError.message ? unreadError.message : unreadError) + "): " + warningText });
      }
    });
    return out;
  }

  // The formulas of every table of the base that read a field renamed by this call through a link (lookup('<link>',
  // '<old name>')) are rewritten with its new name: listed in a plan, saved in an apply.
  function followRenames(plan, apply, bearer, outside, follow) {
    if (!follow.renames.length) {
      return;
    }
    var read = readBaseFields(plan, outside, "lookups_not_checked",
      "its formulas reading a renamed field through a link (lookup) are not rewritten; tell the user to check them in No Code Studio.");
    read.tables.forEach(function (table) {
      var fields = read.fields[table.id];
      var rewrites = [];
      follow.renames.forEach(function (rename) {
        var links = {};
        fields.forEach(function (link) {
          if (trimmed(link.type) === "link_row" && rename.tableId != null && numberOrNull(link.link_row_table_id || link.linkRowTableId) === rename.tableId) {
            links[trimmed(link.name)] = true;
          }
        });
        if (Object.keys(links).length) {
          rewrites.push({ links: links, from: rename.from, to: rename.to, rename: rename });
        }
      });
      if (!rewrites.length) {
        return;
      }
      fields.forEach(function (formulaField) {
        if (trimmed(formulaField.type) !== "formula") {
          return;
        }
        var before = String(formulaField.formula == null ? "" : formulaField.formula);
        var after = rewriteLookups(before, rewrites);
        if (after === before) {
          return;
        }
        var body = keepDefiningAttributes({ name: formulaField.name, type: formulaField.type, formula: after }, formulaField);
        pushAction(plan, "rewrite_lookup", "Formula reading a renamed field through a link: written with its new name.",
          { table: table.name, field: formulaField.name, fieldId: formulaField.id, previousFormula: before, formula: after, patch: cloneShallow(body) });
        follow.changed.push(numberOrNull(formulaField.id));
        if (!apply) {
          return;
        }
        try {
          patchField(formulaField.id, body, bearer);
        } catch (rewriteError) {
          plan.warnings.push({ code: "lookup_not_rewritten", table: table.name, field: formulaField.name, formula: after,
            message: formatLibWriteError("Rewrite formula " + table.name + "." + formulaField.name, rewriteError) + ". The formula still names the old field: give it with nocode-baserow-schema-apply as written in formula." });
        }
      });
    });
  }

  // The fields of the base a field reads: field('…') of its table, lookup('<link>', '<field>') through a link of its
  // table, and the link and the field a lookup, rollup or count field reads.
  function fieldReads(field, table, byName) {
    var ids = [];
    function named(tableId, name) {
      var found = byName[tableId + "\u0000" + trimmed(name)];
      if (found) {
        ids.push(numberOrNull(found.id));
      }
      return found;
    }
    if (trimmed(field.type) === "formula") {
      formulaReferences(field.formula).forEach(function (ref) {
        if (ref.kind === "field") {
          named(table.id, ref.name);
        } else {
          var link = named(table.id, ref.link);
          if (link) {
            named(numberOrNull(link.link_row_table_id || link.linkRowTableId), ref.target);
          }
        }
      });
    }
    ["through_field_id", "target_field_id"].forEach(function (key) {
      if (numberOrNull(field[key]) != null) {
        ids.push(numberOrNull(field[key]));
      }
    });
    return ids;
  }

  var RECALCULATED_TYPES = { formula: true, lookup: true, rollup: true, count: true };
  var RECALCULATION_MAX = 200;

  // After an apply that changed fields, the formula, lookup, rollup and count fields of the base Baserow shows in error
  // and that read one of them, directly or through other fields, are saved again as they are, nearest first, so Baserow
  // computes them again; a second round takes those the first one left in error. A plan names the ones in error now.
  function recalculateDependants(plan, apply, bearer, outside, follow) {
    var changed = {};
    follow.changed.forEach(function (id) { if (id != null) { changed[id] = true; } });
    if (!Object.keys(changed).length) {
      return;
    }
    function dependantsInError() {
      var read = readBaseFields(plan, outside, "recalculation_not_checked",
        "its fields in error reading a changed field are not computed again; tell the user to check them in No Code Studio.");
      var byName = {};
      var tableOf = {};
      read.tables.forEach(function (table) {
        read.fields[table.id].forEach(function (field) {
          byName[table.id + "\u0000" + trimmed(field.name)] = field;
          tableOf[numberOrNull(field.id)] = table;
        });
      });
      var dependants = {};
      read.tables.forEach(function (table) {
        read.fields[table.id].forEach(function (field) {
          fieldReads(field, table, byName).forEach(function (id) {
            (dependants[id] = dependants[id] || []).push(field);
          });
        });
      });
      // nearest first
      var seen = {};
      var queue = Object.keys(changed).map(Number);
      queue.forEach(function (id) { seen[id] = true; });
      var found = [];
      while (queue.length) {
        var id = queue.shift();
        ensureArray(dependants[id]).forEach(function (field) {
          var fieldId = numberOrNull(field.id);
          if (seen[fieldId]) {
            return;
          }
          seen[fieldId] = true;
          queue.push(fieldId);
          if (RECALCULATED_TYPES[trimmed(field.type)] && trimmed(field.error).length) {
            found.push({ field: field, table: tableOf[fieldId] });
          }
        });
      }
      return found;
    }
    var inError = dependantsInError();
    if (!apply) {
      inError.forEach(function (item) {
        pushAction(plan, "recalculate_field", "In error and reads a field this schema changes: saved again after the change, so Baserow computes it again.",
          { table: item.table.name, field: item.field.name, fieldId: item.field.id, error: trimmed(item.field.error) });
      });
      return;
    }
    var recalculated = {};
    var recalculatedOrder = [];
    var refused = {};
    var count = 0;
    for (var round = 0; round < 2 && inError.length; round++) {
      var progressed = false;
      for (var i = 0; i < inError.length && count < RECALCULATION_MAX; i++) {
        var item = inError[i];
        if (refused[item.field.id]) {
          continue;
        }
        var body = keepDefiningAttributes({ name: item.field.name, type: item.field.type }, item.field);
        count++;
        try {
          patchField(item.field.id, body, bearer);
          progressed = true;
          if (!recalculated[item.field.id]) {
            recalculatedOrder.push(item.field.id);
          }
          recalculated[item.field.id] = { table: item.table.name, field: item.field.name, fieldId: numberOrNull(item.field.id) };
        } catch (recalculateError) {
          // Baserow refuses to save a formula naming a field it does not find (ERROR_WITH_FORMULA): its error is real
          refused[item.field.id] = true;
          plan.warnings.push({ code: "field_in_error", table: item.table.name, field: item.field.name, error: trimmed(item.field.error),
            message: "Field " + item.table.name + "." + item.field.name + " reads a field this schema changed and Baserow keeps it in error (" +
              formatLibWriteError("saved again", recalculateError) + "). Correct what it names (its formula, or the field it reads), then apply again." });
        }
      }
      if (!progressed) {
        break;
      }
      inError = dependantsInError();
    }
    var stillInError = {};
    inError.forEach(function (item) { stillInError[item.field.id] = trimmed(item.field.error); });
    var list = recalculatedOrder.map(function (id) {
      var entry = recalculated[id];
      entry.inError = stillInError[id] != null;
      if (entry.inError) {
        entry.error = stillInError[id];
      }
      pushAction(plan, "recalculate_field", entry.inError ? "Saved again, still in error: " + entry.error : "Saved again: Baserow computes it again.", entry);
      return entry;
    });
    inError.forEach(function (item) {
      if (refused[item.field.id]) {
        return;
      }
      plan.warnings.push({ code: "field_in_error", table: item.table.name, field: item.field.name, error: trimmed(item.field.error),
        message: "Field " + item.table.name + "." + item.field.name + " reads a field this schema changed and Baserow shows it in error: " + trimmed(item.field.error) +
          ". Correct what it names (its formula, or the field it reads), then apply again." });
    });
    if (list.length) {
      plan.recalculated = list;
    }
  }

  // delete: true removes a field and every value it holds. A plan lists it; an apply deletes it only with
  // confirmDelete: true on the same field, given once the user agreed (the plan says so), and never the primary field.
  function removeField(plan, tableSpec, table, existing, field, apply, bearer) {
    if (!existing) {
      pushAction(plan, "field_absent", "Field to delete is not in the table: nothing to do.", { table: tableSpec.name, field: field.name });
      return;
    }
    if (existing.primary === true || existing.primary === "true") {
      throw new Error("Field " + tableSpec.name + "." + field.name + " is the primary field of its table: Baserow never deletes it. Rename it instead (rename).");
    }
    pushAction(plan, "delete_field", "Delete field and all its values" + (field.confirmDelete ? "." : ": the user must agree, then apply with confirmDelete: true on this field."), { table: tableSpec.name, field: field.name, fieldId: existing.id, type: existing.type });
    if (!apply) {
      return;
    }
    if (!field.confirmDelete) {
      throw new Error("Field " + tableSpec.name + "." + field.name + " is to be deleted with all its values: tell the user, then send it again with confirmDelete: true. Nothing was changed.");
    }
    try {
      callBaserowJson("_api_database_fields__field_id___DELETE", {
        field_id: baserowId(existing.id),
        __header_Authorization: trimmed(bearer).length ? bearer : getBaserowBearer()
      });
    } catch (deleteError) {
      throw new Error(formatLibWriteError("Delete field " + tableSpec.name + "." + field.name, deleteError));
    }
    plan.deleted = plan.deleted || { fields: [] };
    plan.deleted.fields.push({ table: tableSpec.name, tableId: table && table.id, name: field.name, id: numberOrNull(existing.id) });
  }

  // relatedFieldName: Baserow names the field it creates in the linked table after the table of the link; it was not
  // taken at creation (usage feedback 18/11): that field is renamed once the link exists.
  function nameRelatedField(plan, tableSpec, created, field, bearer) {
    var relatedId = numberOrNull(created.link_row_related_field_id || created.link_row_related_field);
    if (relatedId == null) {
      plan.warnings.push({ code: "related_field_not_named", table: tableSpec.name, field: field.name, message: "Baserow gave no related field for " + field.name + " (has_related_field false?): relatedFieldName " + field.relatedFieldName + " was not applied." });
      return;
    }
    try {
      callBaserowJson("_api_database_fields__field_id___PATCH", {
        field_id: baserowId(relatedId),
        __body: JSON.stringify({ name: field.relatedFieldName, type: "link_row" }),
        __header_Authorization: trimmed(bearer).length ? bearer : getBaserowBearer()
      });
      pushAction(plan, "name_related_field", "Related field named.", { table: tableSpec.name, field: field.name, relatedFieldId: relatedId, name: field.relatedFieldName });
    } catch (renameError) {
      plan.warnings.push({ code: "related_field_not_named", table: tableSpec.name, field: field.name, message: "The related field of " + field.name + " keeps the name Baserow gave it: " + String(renameError && renameError.message ? renameError.message : renameError) });
    }
  }

  function tableCreatedInCall(plan, table) {
    var id = numberOrNull(table && table.id);
    return id != null && plan.created.tables.some(function (item) { return numberOrNull(item.id) === id; });
  }

  // The primary field of a table this call created is a text field named as the schema asks (ensureTable): when the
  // schema gives it another type Baserow holds as primary (a date, a number, a formula naming each row), it takes that
  // type while the table is still empty. The primary field of a table that existed keeps its type (field_type_mismatch).
  function convertNewPrimaryField(plan, tableSpec, existing, field, apply, bearer, tableByName, fieldsByTableName, outside) {
    var body = buildFieldBody(field, tableByName, fieldsByTableName, !apply, outside);
    body.name = existing.name;
    pushAction(plan, "update_field", "Give the primary field of the new table its type.", { table: tableSpec.name, field: field.name, fieldId: existing.id, fieldType: field.type, patch: cloneShallow(body) });
    if (!apply) {
      return;
    }
    var saved;
    try {
      saved = patchField(existing.id, body, bearer);
    } catch (patchError) {
      throw new Error(formatLibWriteError("Change the primary field " + tableSpec.name + "." + field.name + " to " + field.type, patchError));
    }
    Object.keys(body).forEach(function (key) { existing[key] = body[key]; });
    if (saved && trimmed(saved.error).length) {
      plan.warnings.push({ code: "field_in_error", table: tableSpec.name, field: field.name, error: trimmed(saved.error),
        message: "Field " + tableSpec.name + "." + field.name + " was created and Baserow shows it in error: " + trimmed(saved.error) + ". Correct its formula, or the field it reads, then apply again." });
    }
  }

  // The row label of an existing table (what a link, a choice and Baserow show for a row): its primary field. A
  // primaryField naming another field the table already has makes that field the primary one (Baserow
  // change-primary-field; the values of both fields are kept). A primaryField naming no field of the table is refused
  // before anything is written (primary_field_conflict).
  function ensurePrimaryField(plan, tableSpec, table, fields, apply, bearer) {
    var wanted = trimmed(tableSpec.primaryField);
    if (!wanted.length || !table || numberOrNull(table.id) == null || tableCreatedInCall(plan, table)) {
      return;
    }
    var current = ensureArray(fields).filter(function (item) { return item && (item.primary === true || item.primary === "true"); })[0];
    var target = ensureArray(fields).filter(function (item) { return item && trimmed(item.name).toLowerCase() === wanted.toLowerCase(); })[0];
    if (!current || !target || target === current || numberOrNull(target.id) === numberOrNull(current.id)) {
      return;
    }
    // Baserow 1.34 takes any type but a link as the primary field (ERROR_INCOMPATIBLE_PRIMARY_FIELD_TYPE)
    if (normalizeFieldType(target.type) === "link_row") {
      plan.warnings.push({ code: "primary_field_type", table: tableSpec.name, field: target.name, type: target.type,
        message: "Baserow does not hold a link field as the primary field of a table: " + tableSpec.name + " keeps " + current.name +
          ". Name the rows with a lookup or a formula field reading the link instead, then make it primaryField." });
      return;
    }
    pushAction(plan, "change_primary_field", "Make this field the primary field (the row label) of the table.", { table: tableSpec.name, tableId: table.id, field: target.name, fieldId: target.id, previous: current.name });
    if (!apply) {
      return;
    }
    try {
      callBaserowJson("_api_database_fields_table__table_id__change_primary_field__POST", {
        table_id: baserowId(table.id),
        new_primary_field_id: String(numberOrNull(target.id)),
        __header_Authorization: trimmed(bearer).length ? bearer : getBaserowBearer()
      });
    } catch (primaryError) {
      if (/INCOMPATIBLE_PRIMARY_FIELD_TYPE/.test(String(primaryError && primaryError.message ? primaryError.message : primaryError))) {
        throw new Error("Make " + tableSpec.name + "." + target.name + " the primary field: this Baserow does not hold a " + target.type +
          " field as the primary field (ERROR_INCOMPATIBLE_PRIMARY_FIELD_TYPE). Name the rows with a formula field instead, then make it primaryField.");
      }
      throw new Error(formatLibWriteError("Make " + tableSpec.name + "." + target.name + " the primary field", primaryError));
    }
    current.primary = false;
    target.primary = true;
  }

  function ensureFields(plan, tableSpec, table, create, apply, fieldsByTableName, tableByName, editor, bearer, outside) {
    if ((!table || numberOrNull(table.id) == null) && apply) {
      pushAction(plan, "fields_skipped", "Fields skipped because table is not available.", { table: tableSpec.name });
      return;
    }
    table = table || { id: null, name: tableSpec.name };
    var tableKey = tableSpec.name.toLowerCase();
    var existingFields = fieldsByTableName[tableKey] || [];
    var existingByName = indexByName(existingFields);
    // Formulas come with the lookups, after the links: a formula reading a link created in the same call failed (usage
    // feedback 18/11), as Baserow refuses a formula naming a field that does not exist yet.
    var phases = [
      function (field) { return field.type !== "link_row" && field.type !== "lookup" && field.type !== "rollup" && field.type !== "count" && field.type !== "formula"; },
      function (field) { return field.type === "link_row"; },
      function (field) { return field.type === "lookup" || field.type === "rollup" || field.type === "count" || field.type === "formula"; }
    ];
    for (var p = 0; p < phases.length; p++) {
      for (var f = 0; f < tableSpec.fields.length; f++) {
        var field = tableSpec.fields[f];
        field.raw.tableName = tableSpec.name;
        if (!phases[p](field)) {
          continue;
        }
        var existing = existingByName[field.name.toLowerCase()];
        if (field.remove) {
          // usage feedback (18/11): fields no longer used stayed in the tables, no tool deleted one
          removeField(plan, tableSpec, table, existing, field, apply, bearer);
          if (apply && existing) {
            existingFields = existingFields.filter(function (item) { return item !== existing; });
            fieldsByTableName[tableKey] = existingFields;
            existingByName = indexByName(existingFields);
          }
          continue;
        }
        if (existing && changeField(plan, tableSpec, existing, field, apply, bearer, existingByName, table, outside && outside.follow)) {
          existingByName = indexByName(existingFields);
        }
        if (existing) {
          pushAction(plan, "field_exists", "Field already exists.", { table: tableSpec.name, field: field.name, fieldId: existing.id, type: existing.type });
          if ((existing.primary === true || existing.primary === "true") && trimmed(field.raw.type).length && normalizeFieldType(existing.type) !== field.type &&
              PRIMARY_TYPES.indexOf(field.type) >= 0 && tableCreatedInCall(plan, table)) {
            convertNewPrimaryField(plan, tableSpec, existing, field, apply, bearer, tableByName, fieldsByTableName, outside);
          } else if (existing.type && trimmed(field.raw.type).length && normalizeFieldType(existing.type) !== field.type) {
            plan.warnings.push({
              code: "field_type_mismatch",
              table: tableSpec.name,
              field: field.name,
              existingType: existing.type,
              requestedType: field.type,
              message: "Existing field type differs from requested type. The tool does not change field types automatically."
            });
          } else if (field.values != null && (field.type === "single_select" || field.type === "multiple_select" ||
              (!trimmed(field.raw.type).length && /^(single|multiple)_select$/.test(normalizeFieldType(existing.type))))) {
            // the values of a select given without its type change it too (convertigo/C8Oforms#2225)
            updateSelectOptions(plan, tableSpec, existing, field, apply);
          } else if (field.type === "number") {
            updateNumberOptions(plan, tableSpec, existing, field, apply, bearer);
          }
          continue;
        }
        if (!booleanDefault(create.fields, true)) {
          pushAction(plan, "field_missing", "Field is missing and create.fields is false.", { table: tableSpec.name, field: field.name, type: field.type });
          continue;
        }
        var body = buildFieldBody(field, tableByName, fieldsByTableName, !apply, outside);
        if (field.type === "number" && field.number) {
          field.number.planned = { negative: booleanValue(body.number_negative), decimals: numberOrNull(body.number_decimal_places) || 0 };
        }
        pushAction(plan, "create_field", "Create field.", { table: tableSpec.name, tableId: table.id, field: field.name, fieldType: field.type, body: body });
        if (apply) {
          var response = callC8oSequence("lib_BaseRow", "TableCreateColumn", {
            table_id: baserowId(table.id),
            data: JSON.stringify(body)
          });
          var error = apiError(response);
          if (error) {
            throw new Error(formatLibWriteError("Create field " + tableSpec.name + "." + field.name, error));
          }
          var freshFields = null;
          if (trimmed(bearer).length) {
            try { freshFields = readFreshTableFields(table.id, bearer); } catch (_freshReadError) { freshFields = null; }
          }
          existingFields = freshFields || readTableFields(table.id, editor);
          fieldsByTableName[tableKey] = existingFields;
          existingByName = indexByName(existingFields);
          var createdField = existingByName[field.name.toLowerCase()];
          // TableCreateColumn answers nothing when Baserow refuses the field: check on a fresh read that it is there.
          if (!createdField && freshFields) {
            throw new Error("Create field " + tableSpec.name + "." + field.name + ": Baserow did not create it (no field of that name in the table after the call).");
          }
          plan.created.fields.push({ table: tableSpec.name, tableId: table.id, name: field.name, type: field.type, id: createdField ? numberOrNull(createdField.id) : null });
          if (field.type === "link_row" && field.relatedFieldName.length && createdField) {
            nameRelatedField(plan, tableSpec, createdField, field, bearer);
          }
        }
      }
    }
  }

  // An existing number field the schema lists: widened when the schema asks it (negative, decimals, baserowOptions) or
  // when the sample rows of the call need it, through the user's Baserow account. Narrowing one (no negative values
  // any more, fewer decimals) would change or empty the values it holds: reported, never done.
  function updateNumberOptions(plan, tableSpec, existing, field, apply, bearer) {
    var wanted = field.number;
    if (!wanted) {
      return;
    }
    var currentNegative = booleanValue(existing.number_negative);
    var currentDecimals = numberOrNull(existing.number_decimal_places) || 0;
    var need = wanted.need || { negative: false, decimals: 0 };
    var wantNegative = wanted.explicit.negative ? wanted.negative : (need.negative ? true : null);
    var wantDecimals = wanted.explicit.decimals ? wanted.decimals : (need.decimals > currentDecimals ? need.decimals : null);
    var patch = {};
    var narrowed = [];
    if (wantNegative === true && !currentNegative) {
      patch.number_negative = true;
    } else if (wantNegative === false && currentNegative) {
      narrowed.push("number_negative false");
    }
    if (wantDecimals != null && wantDecimals > currentDecimals) {
      patch.number_decimal_places = wantDecimals;
    } else if (wantDecimals != null && wantDecimals < currentDecimals) {
      narrowed.push("number_decimal_places " + wantDecimals);
    }
    wanted.planned = {
      negative: hasOwnKey(patch, "number_negative") ? true : currentNegative,
      decimals: hasOwnKey(patch, "number_decimal_places") ? patch.number_decimal_places : currentDecimals
    };
    if (narrowed.length) {
      plan.warnings.push({
        code: "number_field_not_narrowed",
        table: tableSpec.name,
        field: field.name,
        fieldId: existing.id,
        current: { number_negative: currentNegative, number_decimal_places: currentDecimals },
        message: "The schema asks " + narrowed.join(" and ") + " for an existing number field: the tool does not narrow a field, since Baserow would change or empty the values it holds. The field is left as it is."
      });
    }
    if (!Object.keys(patch).length) {
      return;
    }
    pushAction(plan, "update_number_options", "Widen number field options.", {
      table: tableSpec.name,
      field: field.name,
      fieldId: existing.id,
      current: { number_negative: currentNegative, number_decimal_places: currentDecimals },
      patch: patch
    });
    if (!apply) {
      return;
    }
    var body = { type: "number" };
    Object.keys(patch).forEach(function (key) { body[key] = patch[key]; });
    try {
      callBaserowJson("_api_database_fields__field_id___PATCH", {
        field_id: baserowId(existing.id),
        __body: JSON.stringify(body),
        __header_Authorization: trimmed(bearer).length ? bearer : getBaserowBearer()
      });
    } catch (patchError) {
      throw new Error(formatLibWriteError("Update number field " + tableSpec.name + "." + field.name, patchError));
    }
    Object.keys(patch).forEach(function (key) { existing[key] = patch[key]; });
  }

  // The number values of sample rows a field refuses (a negative value without number_negative, more decimals than
  // number_decimal_places), found before any row is written: Baserow refuses such a row with
  // ERROR_REQUEST_BODY_VALIDATION after the rows before it were written. A plan uses the options the fields will have;
  // an apply the fields as Baserow gives them, when it gives their options.
  function numberValueProblems(tableSpec, items, existingFields, apply) {
    var options = {};
    tableSpec.fields.forEach(function (field) {
      if (field.type === "number" && field.number && field.number.planned) {
        options[fieldNameKey(field.name)] = { name: field.name, negative: field.number.planned.negative, decimals: field.number.planned.decimals, listed: true };
      }
    });
    ensureArray(existingFields).forEach(function (field) {
      var key = fieldNameKey(field && field.name);
      if (!field || normalizeFieldType(field.type) !== "number" || !hasOwnKey(field, "number_negative") || (options[key] && !apply)) {
        return;
      }
      options[key] = {
        name: trimmed(field.name),
        negative: booleanValue(field.number_negative),
        decimals: numberOrNull(field.number_decimal_places) || 0,
        listed: !!options[key]
      };
    });
    var problems = {};
    var order = [];
    items.forEach(function (item, index) {
      Object.keys(item || {}).forEach(function (name) {
        var option = options[fieldNameKey(name)];
        var facts = option ? numberValueFacts(item[name]) : null;
        if (!facts || (!(facts.negative && !option.negative) && facts.decimals <= option.decimals)) {
          return;
        }
        var problem = problems[option.name];
        if (!problem) {
          problem = problems[option.name] = { field: option.name, option: option, negative: false, decimals: 0, rows: [] };
          order.push(option.name);
        }
        problem.negative = problem.negative || (facts.negative && !option.negative);
        problem.decimals = Math.max(problem.decimals, facts.decimals > option.decimals ? facts.decimals : 0);
        if (problem.rows.length < 3) {
          problem.rows.push({ row: index + 1, value: item[name] });
        }
      });
    });
    return order.map(function (name) { return problems[name]; });
  }

  function numberProblemsMessage(tableSpec, problems, apply) {
    var parts = problems.map(function (problem) {
      var fixes = [];
      if (problem.negative) {
        fixes.push("negative: true");
      }
      if (problem.decimals) {
        fixes.push("decimals: " + problem.decimals);
      }
      return problem.field + " " + problem.rows.map(function (row) { return JSON.stringify(row.value) + " (row " + row.row + ")"; }).join(", ") +
        ": the number field has number_negative " + problem.option.negative + " and number_decimal_places " + problem.option.decimals +
        "; give " + (problem.option.listed ? "its entry" : "it an entry") + " in tables[].fields " + fixes.join(" and ");
    });
    return "Sample rows of table " + tableSpec.name + " hold numbers that Baserow refuses (ERROR_REQUEST_BODY_VALIDATION)" +
      (apply ? ", so no row was written: " : ": ") + parts.join("; ") +
      ". The tool widens an existing number field the schema lists; it never narrows one.";
  }

  // ---- the choices of an existing select (convertigo/C8Oforms#2225) ------------------------------------------------
  // The values of an existing single or multiple select: a choice given by its id (without an id, by its value) takes the
  // label and the color given, a choice the field does not have is added, a choice left out stays as it is (never
  // deleted). A plain value gives no color: an existing choice keeps its own. What cannot be changed is warned.
  function selectOptionText(option) {
    return trimmed(option && typeof option === "object" ? option.value : option);
  }

  function selectOptionsList(options) {
    return options.length ? options.map(function (o) { return selectOptionText(o) + " (" + o.id + ")"; }).join(", ") : "none";
  }

  function updateSelectOptions(plan, tableSpec, existing, field, apply) {
    var given = ensureArray(field.values);
    var existingOptions = ensureArray(existing.select_options || existing.selectOptions);
    var options = existingOptions.map(function (o) { return { id: o.id, value: o.value, color: o.color }; });
    var changed = [];
    var missing = [];
    var unknown = [];
    for (var i = 0; i < given.length; i++) {
      var item = given[i];
      var isObject = item != null && typeof item === "object";
      var value = selectOptionText(item);
      var color = isObject ? trimmed(item.color) : "";
      var id = isObject ? numberOrNull(item.id) : null;
      var match = null;
      for (var o = 0; o < options.length && !match; o++) {
        if (id != null ? numberOrNull(options[o].id) === id : (value.length && selectOptionText(options[o]) === value)) {
          match = options[o];
        }
      }
      if (!match && id != null) {
        unknown.push(id + (value.length ? " (" + value + ")" : ""));
        continue;
      }
      if (!match) {
        if (value.length) {
          var added = { value: value, color: color || SELECT_DEFAULT_COLORS[i % SELECT_DEFAULT_COLORS.length] };
          options.push(added);
          missing.push(added);
        }
        continue;
      }
      var was = { value: match.value, color: match.color };
      var labelChanges = value.length && value !== selectOptionText(match);
      var colorChanges = color.length && color !== trimmed(match.color);
      if (!labelChanges && !colorChanges) {
        continue;
      }
      if (labelChanges) {
        match.value = value;
      }
      if (colorChanges) {
        match.color = color;
      }
      if (match.id == null) {
        continue; // a choice added by this call, given twice: it is added as given last
      }
      var change = changed.filter(function (c) { return c.id === match.id; })[0];
      if (change) {
        change.value = match.value;
        change.color = match.color;
      } else {
        changed.push({ id: match.id, value: match.value, color: match.color, was: was });
      }
    }
    if (unknown.length) {
      plan.warnings.push({
        code: "select_option_unknown",
        table: tableSpec.name,
        field: field.name,
        message: tableSpec.name + "." + field.name + " has no choice of id " + unknown.join(", ") + ": nothing was changed for " +
          (unknown.length > 1 ? "them" : "it") + ". Its choices are " + selectOptionsList(existingOptions) +
          ". Give the id of one of them to change it, or a value without id to add a choice."
      });
    }
    if (!changed.length && !missing.length) {
      return;
    }
    var said = [];
    if (changed.length) {
      said.push("change " + changed.map(function (c) { return selectOptionText(c.was) + " (" + c.id + ")"; }).join(", "));
    }
    if (missing.length) {
      said.push("add " + missing.map(function (m) { return m.value; }).join(", "));
    }
    pushAction(plan, "update_select_options", "Choices: " + said.join("; ") + ". The other choices stay as they are.", {
      table: tableSpec.name,
      field: field.name,
      fieldId: existing.id,
      changedOptions: changed,
      missingOptions: missing
    });
    if (!apply) {
      return;
    }
    var selectOptions = options.map(function (o) {
      return o.id != null ? { id: o.id, value: o.value, color: o.color } : { value: o.value, color: o.color };
    });
    var saved;
    try {
      // the account these choices were always changed with
      saved = patchField(existing.id, { name: existing.name, type: existing.type, select_options: selectOptions }, getBaserowBearer());
    } catch (patchError) {
      throw new Error(formatLibWriteError("Change the choices of " + tableSpec.name + "." + field.name, patchError) + ". No choice of the field was changed.");
    }
    var savedOptions = saved && Array.isArray(saved.select_options) ? saved.select_options : null;
    if (!savedOptions) {
      existing.select_options = selectOptions;
      return;
    }
    existing.select_options = savedOptions;
    var notKept = [];
    changed.forEach(function (c) {
      var now = savedOptions.filter(function (s) { return numberOrNull(s && s.id) === numberOrNull(c.id); })[0];
      var name = selectOptionText(c.was) + " (" + c.id + ")";
      if (!now) {
        notKept.push(name + ": no longer among the choices");
        return;
      }
      if (selectOptionText(now) !== selectOptionText(c)) {
        notKept.push(name + ": value " + selectOptionText(c) + " asked, " + selectOptionText(now) + " kept");
      }
      if (trimmed(c.color).length && trimmed(now.color) !== trimmed(c.color)) {
        notKept.push(name + ": color " + c.color + " asked, " + trimmed(now.color) + " kept");
      }
    });
    missing.forEach(function (m) {
      if (!savedOptions.some(function (s) { return selectOptionText(s) === m.value; })) {
        notKept.push(m.value + ": not added");
      }
    });
    if (notKept.length) {
      plan.warnings.push({
        code: "select_options_not_changed",
        table: tableSpec.name,
        field: field.name,
        message: "Baserow did not keep these choices of " + tableSpec.name + "." + field.name + " as asked: " + notKept.join("; ") +
          ". A color is one of the names of Baserow (light-blue, blue, dark-blue, darker-blue, and so for green, orange, red, purple, pink, gray...)."
      });
    }
  }

  function normalizeRowValue(value, field, rowKeyLookup) {
    if (!field) {
      return value;
    }
    if (field.type === "link_row") {
      if (value == null || value === "") {
        return [];
      }
      var values = ensureArray(value);
      var out = [];
      for (var i = 0; i < values.length; i++) {
        var item = values[i];
        var id = numberOrNull(item && typeof item === "object" ? item.id : item);
        if (id == null) {
          var key = trimmed(item && typeof item === "object" ? (item.key || item.value || item.name) : item);
          var target = rowKeyLookup[trimmed(field.targetTable).toLowerCase()] || {};
          id = numberOrNull(target[key]);
        }
        if (id == null || id <= 0 || Math.floor(id) !== id) {
          throw new Error("Unresolved Baserow relationship in " + (field.name || "link_row") + ". Use a verified row id or a business key resolved from an earlier table; never guess row ids");
        }
        out.push(id);
      }
      return out;
    }
    if (field.type === "multiple_select") {
      return ensureArray(value);
    }
    return value;
  }

  function extractRows(response) {
    var object = firstObject(response);
    if (!object) {
      return [];
    }
    if (object.results != null) {
      return ensureArray(object.results);
    }
    if (object.rows != null) {
      return ensureArray(object.rows);
    }
    if (object.array != null) {
      return ensureArray(object.array);
    }
    if (response && response.document && response.document.array != null) {
      return ensureArray(response.document.array);
    }
    return [];
  }

  // The rows of a table, read for an upsertKey. lib_BaseRow 1.2 (native engines) has no TableGetData any more: its
  // TableGetDataNative answers native JSON, which the XML answer of an internal call does not carry. The rows endpoint
  // of Baserow_API_spec is in every lib_BaseRow and takes the Bearer of the editor, as readFreshTableFields does.
  function readTableRowsPage(tableId, size, page, bearer) {
    var response;
    if (trimmed(bearer).length) {
      response = withoutLogs(function () {
        return callC8oTransaction("lib_BaseRow", "Baserow_API_spec", "_api_database_rows_table__table_id___GET", {
          table_id: baserowId(tableId),
          size: String(size || 200),
          page: String(page || 1),
          user_field_names: "true",
          __header_Authorization: bearer,
          __nocache: "true"
        });
      });
    } else {
      response = callC8oSequence("lib_BaseRow", "TableGetData", {
        table_id: baserowId(tableId),
        size: String(size || 200),
        page: String(page || 1)
      });
    }
    var error = transactionError(response);
    if (error) {
      throw new Error(formatLibWriteError("Read rows from table " + tableId, error));
    }
    var object = firstObject(response);
    return {
      rows: extractRows(response),
      hasNext: !!(object && object.next != null && String(object.next).length && String(object.next) !== "null")
    };
  }

  function readTableRows(tableId, bearer) {
    var all = [];
    var size = 100;
    for (var page = 1; page <= 20; page++) {
      var read = readTableRowsPage(tableId, size, page, bearer);
      for (var i = 0; i < read.rows.length; i++) {
        all.push(read.rows[i]);
      }
      if (read.rows.length < size || !read.hasNext) {
        break;
      }
    }
    return all;
  }

  function rowValueKey(value) {
    if (value == null) {
      return "";
    }
    if (value && typeof value === "object") {
      if (value.value != null) {
        return rowValueKey(value.value);
      }
      if (value.name != null) {
        return rowValueKey(value.name);
      }
      if (value.id != null) {
        return rowValueKey(value.id);
      }
    }
    return trimmed(value);
  }

  function indexRowsByField(rows, fieldName) {
    var map = {};
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i] || {};
      var key = rowValueKey(row[fieldName]);
      if (!key.length) {
        continue;
      }
      map[key] = map[key] || [];
      map[key].push(row);
    }
    return map;
  }

  function buildRowItems(tableSpec, rowKeyLookup, existingFields) {
    var fieldResolver = buildRowFieldResolver(tableSpec, existingFields);
    var rows = [];
    for (var i = 0; i < tableSpec.sampleRows.length; i++) {
      var raw = tableSpec.sampleRows[i] || {};
      var item = {};
      var keys = Object.keys(raw);
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        if (key.charAt(0) === "_") {
          continue;
        }
        var resolved = fieldResolver.resolve(key);
        item[resolved.name] = normalizeRowValue(raw[key], resolved.spec || resolved.field, rowKeyLookup);
      }
      rows.push({ raw: raw, item: item });
    }
    return {
      rows: rows,
      fieldResolver: fieldResolver
    };
  }

  function createRows(plan, tableSpec, table, create, apply, bearer, rowKeyLookup, existingFields) {
    if (!tableSpec.sampleRows.length) {
      return;
    }
    if ((!table || numberOrNull(table.id) == null) && apply) {
      pushAction(plan, "rows_skipped", "Sample rows skipped because table is not available.", { table: tableSpec.name, count: tableSpec.sampleRows.length });
      return;
    }
    table = table || { id: null, name: tableSpec.name };
    if (!booleanDefault(create.sampleRows, true)) {
      pushAction(plan, "rows_skipped", "Sample rows are present but create.sampleRows is false.", { table: tableSpec.name, count: tableSpec.sampleRows.length });
      return;
    }
    var built = buildRowItems(tableSpec, rowKeyLookup, existingFields);
    var items = [];
    for (var bi = 0; bi < built.rows.length; bi++) {
      items.push(built.rows[bi].item);
    }
    var numberProblems = numberValueProblems(tableSpec, items, existingFields, apply);
    if (numberProblems.length && apply) {
      throw new Error(numberProblemsMessage(tableSpec, numberProblems, true));
    }
    if (numberProblems.length) {
      plan.warnings.push({
        code: "number_value_refused",
        table: tableSpec.name,
        fields: numberProblems.map(function (problem) { return problem.field; }),
        message: numberProblemsMessage(tableSpec, numberProblems, false)
      });
    }
    var upsertKey = trimmed(tableSpec.upsertKey);
    var upsertField = upsertKey.length ? built.fieldResolver.resolve(upsertKey) : null;
    var action = pushAction(plan, upsertKey.length ? "upsert_rows" : "create_rows", upsertKey.length ? "Upsert sample rows." : "Create sample rows.", {
      table: tableSpec.name,
      tableId: table.id,
      count: items.length,
      upsertKey: upsertKey || null
    });
    if (!apply || !items.length) {
      return;
    }
    var rowsByKey = {};
    if (upsertField && trimmed(upsertField.name).length) {
      rowsByKey = indexRowsByField(readTableRows(table.id, bearer), upsertField.name);
    }
    var createdItems = [];
    var createdRows = 0;
    var updatedRows = 0;
    for (var c = 0; c < built.rows.length; c++) {
      var rawItem = built.rows[c].raw;
      var rowItem = built.rows[c].item;
      var upsertValue = upsertField ? rowValueKey(rowItem[upsertField.name]) : "";
      var matchingRows = upsertValue.length ? ensureArray(rowsByKey[upsertValue]) : [];
      if (matchingRows.length) {
        for (var m = 0; m < matchingRows.length; m++) {
          var existingRow = matchingRows[m] || {};
          if (existingRow.id == null) {
            continue;
          }
          var updateResponse = callC8oSequence("lib_BaseRow", "TableUpdateRow", {
            table_id: baserowId(table.id),
            row_id: baserowId(existingRow.id),
            data: JSON.stringify(rowItem)
          });
          var updateError = apiError(updateResponse);
          if (updateError) {
            throw new Error(formatLibWriteError("Update row " + tableSpec.name + "#" + existingRow.id, updateError));
          }
          updatedRows += 1;
          createdItems.push(firstObject(updateResponse));
        }
        continue;
      }
      var response = callC8oSequence("lib_BaseRow", "TableCreateRow", {
        table_id: baserowId(table.id),
        data: JSON.stringify(rowItem)
      });
      var error = apiError(response);
      if (error) {
        throw new Error(formatLibWriteError("Create row " + tableSpec.name + "#" + (c + 1), error));
      }
      createdItems.push(firstObject(response));
      plan.created.rows += 1;
      createdRows += 1;
    }
    rowKeyLookup[tableSpec.name.toLowerCase()] = rowKeyLookup[tableSpec.name.toLowerCase()] || {};
    var keyField = tableSpec.upsertKey || tableSpec.primaryField || "name";
    for (var r = 0; r < createdItems.length; r++) {
      var rawRow = tableSpec.sampleRows[Math.min(r, tableSpec.sampleRows.length - 1)] || {};
      var createdRow = createdItems[r] || {};
      var key = trimmed(rawRow._key || rawRow[keyField] || rawRow.name || rawRow.nom || rawRow.reference);
      if (key.length && createdRow.id != null) {
        rowKeyLookup[tableSpec.name.toLowerCase()][key] = numberOrNull(createdRow.id);
      }
    }
    action.created = createdRows;
    action.updated = updatedRows;
    // The rows as Baserow saved them (id and values): the proof of the write, nothing to read again.
    var written = writtenRowsView(createdItems);
    action.rows = written.rows;
    if (written.more) {
      action.moreRows = written.more;
    }
    plan.rows.push({ table: tableSpec.name, tableId: table.id, created: createdRows, updated: updatedRows, rows: written.rows, moreRows: written.more || 0 });
  }

  var WRITTEN_ROWS_MAX = 50;
  var WRITTEN_VALUE_MAX = 200;

  // {rows: [{id, values}], more}: a value of a link, a select or a file is reduced to what a user reads.
  function writtenRowsView(items) {
    var rows = [];
    var list = ensureArray(items);
    for (var i = 0; i < list.length && rows.length < WRITTEN_ROWS_MAX; i++) {
      var item = list[i] || {};
      var values = {};
      for (var key in item) {
        // attr: the attributes the engine's XML to JSON conversion adds (connector, context), not a column
        if (!Object.prototype.hasOwnProperty.call(item, key) || key === "id" || key === "order" || key === "attr") {
          continue;
        }
        var value = item[key];
        if (value === null || typeof value === "undefined" || value === "" || (Array.isArray(value) && !value.length)) {
          continue;
        }
        if (Array.isArray(value)) {
          value = value.map(function (entry) { return entry && typeof entry === "object" ? (entry.value != null ? entry.value : (entry.name != null ? entry.name : entry.id)) : entry; });
        } else if (typeof value === "object") {
          value = value.value != null ? value.value : (value.name != null ? value.name : JSON.stringify(value));
        }
        if (typeof value === "string" && value.length > WRITTEN_VALUE_MAX) {
          value = value.substring(0, WRITTEN_VALUE_MAX) + "…";
        }
        values[key] = value;
      }
      rows.push({ id: numberOrNull(item.id), values: values });
    }
    return { rows: rows, more: Math.max(0, list.length - rows.length) };
  }

  function createViews(plan, tableSpec, table, create, apply) {
    if (!tableSpec.views.length) {
      return;
    }
    if ((!table || numberOrNull(table.id) == null) && apply) {
      pushAction(plan, "views_skipped", "Views skipped because table is not available.", { table: tableSpec.name, count: tableSpec.views.length });
      return;
    }
    table = table || { id: null, name: tableSpec.name };
    if (!booleanDefault(create.views, true)) {
      pushAction(plan, "views_skipped", "Views are present but create.views is false.", { table: tableSpec.name, count: tableSpec.views.length });
      return;
    }
    for (var i = 0; i < tableSpec.views.length; i++) {
      var view = tableSpec.views[i] || {};
      var body = {
        name: trimmed(view.name || view.view || ("View " + (i + 1))),
        type: trimmed(view.type || "grid"),
        filter_type: trimmed(view.filterType || view.filter_type || "AND"),
        filters_disabled: booleanValue(view.filtersDisabled || view.filters_disabled),
        public: booleanValue(view.public)
      };
      pushAction(plan, "create_view", "Create view.", { table: tableSpec.name, tableId: table.id, view: body.name, body: body });
      if (!apply) {
        continue;
      }
      var response = callC8oSequence("lib_BaseRow", "TableCreateView", {
        table_id: baserowId(table.id),
        data: JSON.stringify(body)
      });
      var error = apiError(response);
      if (error) {
        throw new Error(formatLibWriteError("Create view " + tableSpec.name + "." + body.name, error));
      }
      var viewObject = firstObject(response);
      // lib_BaseRow.TableCreateView answers nothing when the view is not created (on test-nocode its transaction
      // declares a variable named include, which hides include() in its handler): an agent announced a view that did
      // not exist. Say so instead, and leave its filters.
      if (!viewObject || numberOrNull(viewObject.id) == null) {
        plan.warnings.push({
          code: "view_not_created",
          table: tableSpec.name,
          view: body.name,
          message: "Baserow did not create this view (lib_BaseRow.TableCreateView returned no view). The table and its fields are not affected; do not tell the user the view exists."
        });
        continue;
      }
      plan.created.views.push({ table: tableSpec.name, name: body.name, id: numberOrNull(viewObject.id) });
      var filters = ensureArray(view.filters);
      for (var f = 0; f < filters.length; f++) {
        var filter = filters[f] || {};
        if (!viewObject || numberOrNull(viewObject.id) == null) {
          continue;
        }
        callC8oSequence("lib_BaseRow", "TableCreateViewFilter", {
          table_id: baserowId(table.id),
          view_id: baserowId(viewObject.id),
          data: JSON.stringify({
            field: filter.field,
            type: filter.type,
            value: filter.value
          })
        });
      }
    }
  }

  // The error goes right after the status: a reader that keeps the first "message" of the answer (the Assistant's
  // feedback did) took the first planned action, "Table already exists.", for the error.
  // The workspaces to choose from, without listing every base: a test account answered more than 30 of them.
  C8O.nocodeBaserow.workspaceSummary = function (catalog) {
    return ensureArray(catalog && catalog.workspaces).map(function (workspace) {
      var bases = ensureArray(catalog.bases).filter(function (base) { return base.workspaceId === workspace.id; });
      var out = { id: workspace.id, name: workspace.name, baseCount: bases.length };
      if (bases.length) { out.bases = bases.slice(0, 5).map(function (base) { return { id: base.id, name: base.name }; }); }
      return out;
    });
  };

  // The workspace a new base goes to when the call names none, the same for nocode-app-create and
  // nocode-baserow-schema-apply: the user's only workspace; with several, the one No Code Studio made for the user,
  // named after their e-mail ("Convertigo NoCode Databases - <e-mail>" on test-nocode), when exactly one is; else the
  // user chooses (workspace_required, with the workspaces). None: no_workspace. A workspace is never created here.
  // {workspace, reason} or {error: {code, workspaces}}.
  C8O.nocodeBaserow.defaultWorkspace = function (catalog, user) {
    var workspaces = ensureArray(catalog && catalog.workspaces);
    if (workspaces.length === 1) {
      return { workspace: workspaces[0], reason: "the only workspace of the user" };
    }
    var email = trimmed(user).toLowerCase().split(":").pop();
    if (workspaces.length > 1 && email.indexOf("@") >= 0) {
      var own = workspaces.filter(function (workspace) { return trimmed(workspace.name).toLowerCase().indexOf(email) >= 0; });
      if (own.length === 1) {
        return { workspace: own[0], reason: "the workspace No Code Studio made for the user" };
      }
    }
    return { error: { code: workspaces.length ? "workspace_required" : "no_workspace", workspaces: C8O.nocodeBaserow.workspaceSummary(catalog) } };
  };

  function failedPlan(plan, error) {
    var out = { status: "error", error: error };
    Object.keys(plan).forEach(function (key) {
      if (key !== "status" && key !== "error") {
        out[key] = plan[key];
      }
    });
    return out;
  }

  // The bearer of the call: the token given, else the Authorization header of the request.
  C8O.nocodeBaserow.callerToken = function (options) {
    return trimmed(options && options.token) || requestBearerToken();
  };

  C8O.nocodeBaserow.schemaApply = function (options) {
    var opts = options || {};
    var mode = trimmed(opts.mode || "plan").toLowerCase();
    var apply = mode === "apply";
    var create = parseJsonInput(opts.create, "create", {});
    var authentication = validateToken(opts.token);
    if (!authentication || authentication.authenticated !== true) {
      return {
        status: "auth_required",
        authentication: authentication || { authenticated: false },
        actions: []
      };
    }
    var compactView = trimmed(opts.view).toLowerCase() === "compact";
    var plan = {
      status: "ok",
      mode: apply ? "apply" : "plan",
      authentication: authentication,
      actions: [],
      warnings: [],
      created: {
        workspaces: [],
        bases: [],
        tables: [],
        fields: [],
        rows: 0,
        views: []
      },
      rows: [],
      readBack: null
    };
    try {
      var schema = normalizeSchema(parseJsonInput(opts.schema, "schema", {}));
      var applications = readApplications();
      var catalog = normalizeCatalog(applications);
      // Writes go with the user's own Baserow account, never the admin account lib_BaseRow falls back to.
      var bearer = editorBaserowBearer();
      if (apply && !bearer.length) {
        return noCodeUiLabels(failedPlan(plan, {
          code: "baserow_account_unavailable",
          message: "The Baserow account of the authenticated No Code user could not be opened, so nothing was changed. Ask the user to open Home (Database) in the side menu of No Code Studio once, then retry."
        }), ["homeDatabase"]);
      }
      if (schema.baseId != null && !findByIdOrName(catalog.bases, schema.baseId, null)) {
        return failedPlan(plan, {
          code: "base_not_in_catalog",
          message: "Base " + schema.baseId + " is not among the bases of the authenticated No Code user (nocode-baserow-catalog-list). Use one of them, or baseName to create a base in an accessible workspace."
        });
      }
      if (schema.baseId == null && schema.workspaceId == null && !schema.workspaceName.length && schema.baseName.length) {
        var sameName = ensureArray(catalog.bases).filter(function (item) { return trimmed(item && item.name).toLowerCase() === schema.baseName.toLowerCase(); });
        if (sameName.length > 1) {
          return failedPlan(plan, {
            code: "base_name_ambiguous",
            message: "Several workspaces hold a base named " + schema.baseName + ": give baseId, or workspaceId with baseName.",
            bases: sameName.map(function (item) { return { id: item.id, name: item.name, workspaceId: item.workspaceId }; })
          });
        }
      }
      // No workspace named and no base of that name: the new base goes where nocode-app-create puts one (TigoAccess
      // 1ca4964b, 17/11: "Cannot create base without an existing or newly created workspace id").
      var chosenWorkspace = null;
      if (schema.baseId == null && schema.workspaceId == null && !schema.workspaceName.length && schema.baseName.length &&
          !findByIdOrName(catalog.bases, null, schema.baseName)) {
        var choice = C8O.nocodeBaserow.defaultWorkspace(catalog, authentication.user);
        if (choice.error) {
          return noCodeUiLabels(failedPlan(plan, {
            code: choice.error.code,
            message: choice.error.code === "workspace_required"
              ? "Nothing was changed: the schema names no workspace for the new base " + schema.baseName + " and the user has several " +
                "Baserow workspaces. Ask the user which one (workspaces lists them), then give workspaceId with baseName."
              : "Nothing was changed: the user has no Baserow workspace for the new base " + schema.baseName + ". Ask them to open " +
                "Home (Database) in the side menu of No Code Studio once, then retry; this tool does not create a workspace on its own.",
            workspaces: choice.error.workspaces
          }), choice.error.code === "workspace_required" ? [] : ["homeDatabase"]);
        }
        chosenWorkspace = choice.workspace;
        pushAction(plan, "workspace_chosen", "The schema names no workspace: the new base goes to " + choice.reason + ".",
          { workspaceId: chosenWorkspace.id, workspaceName: chosenWorkspace.name });
      }
      // A workspace named: the user's empty workspaces count too (the catalog lists workspaces through their bases, and
      // a schema naming an empty workspace created a second one). Not found: the closest names are answered, and a new
      // workspace is created only when no name is close or the user confirmed it (usage feedback 11/12).
      if (!chosenWorkspace && schema.workspaceId == null && schema.workspaceName.length) {
        withEmptyWorkspaces(catalog, readUserWorkspaces(bearer));
        var namedKey = catalogNameKey(schema.workspaceName);
        var exists = ensureArray(catalog.workspaces).some(function (item) { return catalogNameKey(item && item.name) === namedKey; });
        if (!exists) {
          var closest = closestByName(catalog.workspaces, schema.workspaceName, 5);
          var closestText = closest.length ? "; the closest: " + closest.map(function (item) { return item.name + " (" + item.id + ")"; }).join(", ") : "";
          if (!booleanDefault(create.workspace, false)) {
            return failedPlan(plan, {
              code: "workspace_not_found",
              message: "Nothing was changed: no workspace of the user is named " + schema.workspaceName + " (case and accents ignored)" + closestText +
                ". Ask the user which workspace they mean, then give its workspaceId; create.workspace: true makes a new one when the user asks for it.",
              closestWorkspaces: closest
            });
          }
          if (closest.length && !booleanValue(create.newWorkspaceConfirmed)) {
            if (apply) {
              return failedPlan(plan, {
                code: "workspace_name_close",
                message: "Nothing was changed: no workspace is named " + schema.workspaceName + closestText + ". Ask the user whether they meant one of " +
                  "them (then give its workspaceId), or a new workspace of that name (then call again with create.newWorkspaceConfirmed: true).",
                closestWorkspaces: closest
              });
            }
            plan.warnings.push({ code: "workspace_name_close", message: "No workspace is named " + schema.workspaceName + closestText +
              ": ask the user whether they meant one of them before applying.", closestWorkspaces: closest });
          }
        }
      }
      // The catalog is read again only after a creation: rows written into existing tables read it once.
      var createdBefore = plan.created.workspaces.length;
      var workspace = chosenWorkspace || ensureWorkspace(plan, schema, create, apply, bearer, catalog);
      if (apply && plan.created.workspaces.length > createdBefore) {
        catalog = normalizeCatalog(readApplications());
      }
      createdBefore = plan.created.bases.length;
      var base = ensureBase(plan, schema, create, apply, bearer, catalog, workspace);
      if (apply && plan.created.bases.length > createdBefore) {
        catalog = normalizeCatalog(readApplications());
      }

      var tableByName = buildTableMapForSchema(schema, catalog, base);
      for (var t = 0; t < schema.tables.length; t++) {
        var tablesBefore = plan.created.tables.length;
        var ensuredTable = ensureTable(plan, schema.tables[t], create, apply, bearer, base, catalog);
        if (ensuredTable) {
          tableByName[schema.tables[t].name.toLowerCase()] = ensuredTable;
        }
        if (apply && plan.created.tables.length > tablesBefore) {
          catalog = normalizeCatalog(readApplications());
          tableByName = buildTableMapForSchema(schema, catalog, base);
          var refreshedTable = findTableInBase(catalog, schema.tables[t], base);
          if (refreshedTable) {
            tableByName[schema.tables[t].name.toLowerCase()] = refreshedTable;
          } else if (ensuredTable) {
            tableByName[schema.tables[t].name.toLowerCase()] = ensuredTable;
          }
        }
      }

      if (apply) {
        // a deletion the user has not agreed to changes nothing of the call
        var unconfirmed = [];
        schema.tables.forEach(function (spec) {
          spec.fields.forEach(function (item) { if (item.remove && !item.confirmDelete) { unconfirmed.push(spec.name + "." + item.name); } });
        });
        if (unconfirmed.length) {
          return failedPlan(plan, {
            code: "field_delete_not_confirmed",
            message: "Nothing was changed: deleting " + unconfirmed.join(", ") + " removes every value " + (unconfirmed.length > 1 ? "they hold" : "it holds") +
              ". Run the schema with mode plan, tell the user which fields go, then apply with confirmDelete: true on each of them."
          });
        }
      }
      var fieldsByTableName = {};
      for (var ft = 0; ft < schema.tables.length; ft++) {
        var spec = schema.tables[ft];
        var existingTable = tableByName[spec.name.toLowerCase()];
        if (existingTable && numberOrNull(existingTable.id) != null) {
          fieldsByTableName[spec.name.toLowerCase()] = readTableFields(existingTable.id, authentication.user, bearer);
        } else {
          fieldsByTableName[spec.name.toLowerCase()] = [];
        }
      }
      // A table that exists keeps its primary field: a primaryField of the schema that is none of its fields would be created
      // beside it as a second name column (test-nocode 10/12: « Nom du projet » added next to the primary « Projet » of the
      // table an earlier application had filled, and left empty in its rows). Nothing is changed: the schema names the
      // primary field as the table has it, or renames it ({ name: <current>, rename: <new name> }).
      var primaryClashes = [];
      schema.tables.forEach(function (spec) {
        var wantedPrimary = trimmed(spec.primaryField);
        var held = fieldsByTableName[spec.name.toLowerCase()] || [];
        if (!wantedPrimary.length || !held.length) {
          return;
        }
        var key = wantedPrimary.toLowerCase();
        var current = held.filter(function (item) { return item && (item.primary === true || item.primary === "true"); })[0];
        if (!current || held.some(function (item) { return trimmed(item && item.name).toLowerCase() === key; })) {
          return;
        }
        var renamed = spec.fields.some(function (item) { return item.name.toLowerCase() === trimmed(current.name).toLowerCase() && item.rename.toLowerCase() === key; });
        if (!renamed) {
          primaryClashes.push({ table: spec.name, primaryField: trimmed(current.name), asked: wantedPrimary });
        }
      });
      if (primaryClashes.length) {
        return failedPlan(plan, {
          code: "primary_field_conflict",
          message: "Nothing was changed: " + primaryClashes.map(function (item) {
            return "table " + item.table + " already has the primary field " + item.primaryField + ", so primaryField " + item.asked + " would be a second name column";
          }).join("; ") + ". Write primaryField as the table has it (and its rows with that name), or rename the primary field with " +
            "{ name: \"" + primaryClashes[0].primaryField + "\", rename: \"" + primaryClashes[0].asked + "\" } when the user wants that name " +
            "(the forms that read the old name must then be changed too).",
          tables: primaryClashes
        });
      }
      var outsideTables = {
        catalog: catalog,
        base: base,
        warnings: plan.warnings,
        fieldsOf: function (tableId) { return readTableFields(tableId, authentication.user, bearer); },
        // the fields this call renames or changes, for what reads them in the base (followRenames, recalculateDependants)
        follow: { renames: [], changed: [] }
      };
      for (var ef = 0; ef < schema.tables.length; ef++) {
        ensureFields(plan, schema.tables[ef], tableByName[schema.tables[ef].name.toLowerCase()], create, apply, fieldsByTableName, tableByName, authentication.user, bearer, outsideTables);
      }
      for (var pf = 0; pf < schema.tables.length; pf++) {
        ensurePrimaryField(plan, schema.tables[pf], tableByName[schema.tables[pf].name.toLowerCase()], fieldsByTableName[schema.tables[pf].name.toLowerCase()], apply, bearer);
      }
      followRenames(plan, apply, bearer, outsideTables, outsideTables.follow);
      recalculateDependants(plan, apply, bearer, outsideTables, outsideTables.follow);

      var rowKeyLookup = {};
      for (var sr = 0; sr < schema.tables.length; sr++) {
        createRows(
          plan,
          schema.tables[sr],
          tableByName[schema.tables[sr].name.toLowerCase()],
          create,
          apply,
          bearer,
          rowKeyLookup,
          fieldsByTableName[schema.tables[sr].name.toLowerCase()] || []
        );
      }
      for (var cv = 0; cv < schema.tables.length; cv++) {
        createViews(plan, schema.tables[cv], tableByName[schema.tables[cv].name.toLowerCase()], create, apply);
      }

      var onlyRows = apply && plan.created.rows + plan.rows.reduce(function (sum, item) { return sum + (item.updated || 0); }, 0) > 0 &&
        !plan.created.workspaces.length && !plan.created.bases.length && !plan.created.tables.length && !plan.created.fields.length && !plan.created.views.length;
      if (onlyRows) {
        // nothing of the schema changed: the rows written above are the read back
        plan.readBack = null;
        plan.readBackSkipped = "Only rows were written: rows lists them as Baserow saved them (id and values). Do not list them again to check them.";
      } else if (booleanDefault(opts.readBack, true)) {
        var finalCatalog = normalizeCatalog(readApplications());
        var readFilter = {};
        if (base && numberOrNull(base.id) != null) {
          readFilter.databaseId = numberOrNull(base.id);
        }
        var scoped = filterCatalog(finalCatalog, readFilter);
        if (base && numberOrNull(base.id) != null) {
          hydrateColumns(scoped, authentication, bearer);
        }
        plan.readBack = compactView ? { workspaces: compactCatalog(scoped) } : scoped;
      }
      if (compactView) {
        plan.authentication = compactAuthentication(plan.authentication);
      }
      plan.counts = {
        actions: plan.actions.length,
        warnings: plan.warnings.length
      };
      return plan;
    } catch (e) {
      return failedPlan(plan, {
        code: "baserow_schema_apply_failed",
        message: String(e && e.message ? e.message : e)
      });
    }
  };

  C8O.nocodeBaserow.catalogList = function (options) {
    var opts = options || {};
    var includeColumns = booleanValue(opts.includeColumns);
    var authentication = validateToken(opts.token);
    if (!authentication || authentication.authenticated !== true) {
      return {
        status: "auth_required",
        authentication: authentication || { authenticated: false },
        workspaces: [],
        bases: [],
        tables: []
      };
    }
    try {
      var applications = readApplications();
      var allCatalog = normalizeCatalog(applications);
      var view = trimmed(opts.view).toLowerCase();
      // the agent views list the user's workspaces that hold no base too (the full view stays the table picker's;
      // nocode-app-create keeps choosing its default workspace among those holding bases: emptyWorkspaces false)
      if ((view === "compact" || view === "names") && opts.emptyWorkspaces !== false) {
        withEmptyWorkspaces(allCatalog, readUserWorkspaces(editorBaserowBearer()));
      }
      var catalog = filterCatalog(allCatalog, opts);
      var columns = [];
      var notes = [];
      var closest = null;
      if (trimmed(opts.workspaceName).length && !catalog.workspaces.length) {
        closest = closestByName(allCatalog.workspaces, opts.workspaceName, 5);
        notes.push("No workspace of the user is named " + trimmed(opts.workspaceName) + " (case and accents ignored)" +
          (closest.length ? "; the closest: " + closest.map(function (item) { return item.name; }).join(", ") : "; none is close") +
          ". Ask the user which workspace they mean before anything else: never create a workspace of that name without their answer.");
      }
      if (includeColumns) {
        // Without a filter the columns of every table would be read: the tree is answered without them, with the ids to
        // ask for (an empty refusal read as "no workspace", 27/10).
        if (!catalogFiltered(opts)) {
          notes.push("Columns are not listed (columns_filter_required): includeColumns=true reads the columns of the tables of one workspaceId, databaseId, tableId, databaseName or tableName, not of all " + allCatalog.tables.length + " tables. Call again with the id or the name of the table, base or workspace you need, from the tree below.");
        } else {
          columns = hydrateColumns(catalog, authentication, editorBaserowBearer());
        }
      }
      var answer;
      if (view === "names") {
        answer = {
          status: "ok",
          view: "names",
          authentication: compactAuthentication(authentication),
          workspaces: namesCatalog(catalog, notes),
          counts: {
            workspaces: catalog.workspaces.length,
            bases: catalog.bases.length,
            tables: catalog.tables.length,
            availableTables: allCatalog.tables.length
          }
        };
      } else if (view === "compact") {
        answer = {
          status: "ok",
          view: "compact",
          authentication: compactAuthentication(authentication),
          workspaces: compactCatalog(catalog),
          counts: {
            workspaces: catalog.workspaces.length,
            bases: catalog.bases.length,
            tables: catalog.tables.length,
            columns: columns.length,
            availableTables: allCatalog.tables.length
          }
        };
      } else {
        answer = {
          status: "ok",
          authentication: authentication,
          workspaces: catalog.workspaces,
          bases: catalog.bases,
          tables: catalog.tables,
          columns: columns,
          counts: {
            workspaces: catalog.workspaces.length,
            bases: catalog.bases.length,
            tables: catalog.tables.length,
            columns: columns.length,
            availableTables: allCatalog.tables.length
          }
        };
      }
      if (closest) {
        answer.closestWorkspaces = closest;
      }
      if (notes.length) {
        answer.notes = notes;
      }
      return answer;
    } catch (e) {
      return {
        status: "error",
        authentication: authentication,
        error: {
          code: "baserow_catalog_failed",
          message: String(e && e.message ? e.message : e)
        },
        workspaces: [],
        bases: [],
        tables: [],
        columns: []
      };
    }
  };

  // A table of the user's catalog from its id or its path (Workspace~>Base~>Table), for the reduced Baserow source and
  // save shorthands of nocode_forms.js: they name a table by its id, the native configuration needs both.
  C8O.nocodeBaserow.tableIndex = function (token) {
    var authentication = validateToken(token);
    if (!authentication || authentication.authenticated !== true) {
      return null;
    }
    var catalog = normalizeCatalog(readApplications());
    return ensureArray(catalog.tables).map(function (table) {
      return { id: table.id, name: table.name, path: [table.workspaceName, table.baseName, table.name].join("~>") };
    });
  };

  // The current fields of a table for the form tools' column check (nocode_forms.js), past the 60-second cache of
  // lib_BaseRow; bearer is the user's Baserow token when the caller already has it.
  C8O.nocodeBaserow.tableFields = function (tableId, editor, bearer) {
    var token = trimmed(bearer).length ? trimmed(bearer) : editorBaserowBearer();
    return { bearer: token, fields: readTableFields(tableId, editor, token) };
  };

  // The number of rows of a table, read with the Baserow account of the user (one row asked: Baserow answers the count),
  // null when it cannot be read. nocode-app-create checks a table of the same name with it; the outline of an
  // application says it.
  C8O.nocodeBaserow.rowCount = function (tableId, bearer) {
    var token = trimmed(bearer).length ? trimmed(bearer) : editorBaserowBearer();
    if (!token.length || numberOrNull(tableId) == null) {
      return null;
    }
    try {
      var read = withoutLogs(function () {
        return callC8oSequenceNative("lib_BaseRow", "TableGetDataNative", {
          table_id: baserowId(tableId), page: "1", size: "1", raw_json: "true", describeStructure: "false", authorization: token
        });
      });
      var rawText = nativeText(read && read.raw);
      var parsed = rawText == null ? null : (typeof rawText === "string" ? JSON.parse(rawText) : rawText);
      if (!parsed || nativeError(read && read.error) || parsed.error) {
        return null;
      }
      var count = Number(parsed.count);
      return isFinite(count) && count >= 0 ? count : null;
    } catch (_noCount) {
      return null;
    }
  };

  // nocode-baserow-rows-list: one page of the rows of a table, read with the Baserow account of the authenticated No
  // Code user, never the admin account lib_BaseRow falls back to without one. The rows come from
  // lib_BaseRow.TableGetDataNative, which the viewer's grids read through (formssource_GetTableData, bound to a saved
  // form): a filter matches as in a grid (a select compared by its label, contains on a link or a checkbox, an empty
  // equal keeping no row). Nothing is written.
  var ROWS_PAGE_SIZE = 20;
  var ROWS_PAGE_SIZE_MAX = 50;
  var ROWS_TEXT_MAX = 2000;
  var ROWS_FILTER_DEPTH_MAX = 8;
  var ROWS_FILTER_CONDITIONS_MAX = 50;
  var ROWS_UNREADABLE = /ERROR_USER_NOT_IN_GROUP|ERROR_TABLE_DOES_NOT_EXIST|PERMISSION_DENIED|ERROR_NO_PERMISSION|http_40[134]\b/i;
  var ROWS_REFUSED_QUERY = /ERROR_\w*FILTER\w*|ERROR_ORDER_BY\w*|ERROR_FIELD_DOES_NOT_EXIST|not found in the list of table columns/;
  // Usage feedback (23/11, a base imported again): a filter or a sort on a field the table has answered
  // ERROR_FILTER_FIELD_NOT_FOUND with the id of a field the table no longer had, while other reads of the same field
  // worked. lib_BaseRow.TableGetDataNative maps the names to ids with the fields of the table it keeps 60 s for a token
  // (js/fields_cache.js), and only its own field writes renew them: a field deleted and created again in Baserow (an
  // import, a restore, the data tab) kept its old id there for up to a minute. The names were checked on a fresh read
  // above: the field list of the lib is renewed once and the read made again; a second refusal says it.
  var ROWS_FIELD_GONE = /ERROR_FILTER_FIELD_NOT_FOUND|ERROR_ORDER_BY_FIELD_NOT_FOUND|ERROR_FIELD_DOES_NOT_EXIST/;
  function renewLibFieldsCache() {
    try {
      var project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName("lib_BaseRow");
      var generation = project != null ? project.get("fields_cache_generation") : null;
      if (generation != null && typeof generation.incrementAndGet === "function") {
        generation.incrementAndGet();
        return true;
      }
    } catch (_noLibFieldsCache) {}
    return false;
  }
  C8O.nocodeBaserow.renewLibFieldsCache = renewLibFieldsCache;

  function rowsRequestError(code, message) {
    var error = new Error(message);
    error.rowsCode = code;
    return error;
  }

  // A JSON object or list given as text, else the text; null for an argument left out. A sequence variable reaches the
  // step as a String object (Sequence.insertObjectsInScope wraps every value with Context.toObject), a value of the
  // engine as a java.lang.String: both are text, never an object to read keys from (rows-list answered table_required
  // for every id and path, 27/10).
  function jsonOrText(value) {
    var text = trimmed(value);
    var boxed = /^\[object (String|Number|Boolean)\]$/.test(Object.prototype.toString.call(value));
    if (value != null && typeof value === "object" && typeof value.getClass !== "function" && !boxed) {
      return value;
    }
    if (!text.length || text === "null" || text === "undefined") {
      return null;
    }
    if (/^[\[{]/.test(text)) {
      try {
        return JSON.parse(text);
      } catch (_notJson) {}
    }
    return text;
  }

  function errorText(error) {
    if (error == null) {
      return "";
    }
    if (typeof error !== "object") {
      return String(error);
    }
    var parts = [];
    ["code", "error", "message", "detail"].forEach(function (key) {
      var value = error[key];
      if (value != null && String(value).length) {
        var text = typeof value === "object" ? JSON.stringify(value) : String(value);
        if (parts.indexOf(text) < 0) {
          parts.push(text);
        }
      }
    });
    return parts.length ? parts.join(": ") : JSON.stringify(error);
  }

  function editDistance(a, b) {
    var previous = [];
    for (var j = 0; j <= b.length; j++) {
      previous.push(j);
    }
    for (var i = 1; i <= a.length; i++) {
      var current = [i];
      for (var k = 1; k <= b.length; k++) {
        current.push(Math.min(previous[k] + 1, current[k - 1] + 1, previous[k - 1] + (a.charAt(i - 1) === b.charAt(k - 1) ? 0 : 1)));
      }
      previous = current;
    }
    return previous[b.length];
  }

  // " Did you mean "Amount"? Its fields: Name, Amount, ..." for an unknown field name.
  function fieldNamesHint(name, names) {
    var comparable = function (value) { return trimmed(value).toLowerCase().replace(/[^a-z0-9]+/g, ""); };
    var wanted = comparable(name);
    var close = names.filter(function (candidate) {
      var other = comparable(candidate);
      return wanted.length && other.length && (other.indexOf(wanted) >= 0 || wanted.indexOf(other) >= 0 ||
        editDistance(wanted, other) <= Math.max(2, Math.floor(wanted.length / 4)));
    }).slice(0, 3);
    var shown = names.slice(0, 30);
    return (close.length ? " Did you mean " + close.map(function (text) { return "\"" + text + "\""; }).join(" or ") + "?" : "") +
      " Its fields: " + shown.join(", ") + (names.length > shown.length ? ", ... (" + names.length + ")" : "") + ".";
  }

  // The field of the table a name designates: its exact name, else the same name in another case.
  function rowsFieldResolver(fields) {
    var byName = {};
    var byLowerName = {};
    var names = [];
    fields.forEach(function (field) {
      var name = trimmed(field && field.name);
      if (!name.length || Object.prototype.hasOwnProperty.call(byName, name)) {
        return;
      }
      names.push(name);
      byName[name] = field;
      var lower = name.toLowerCase();
      byLowerName[lower] = Object.prototype.hasOwnProperty.call(byLowerName, lower) ? null : field;
    });
    var resolve = function (name, what) {
      var text = trimmed(name);
      var field = Object.prototype.hasOwnProperty.call(byName, text) ? byName[text] :
        (Object.prototype.hasOwnProperty.call(byLowerName, text.toLowerCase()) ? byLowerName[text.toLowerCase()] : null);
      if (!field) {
        throw rowsRequestError("unknown_field", what + ": the table has no field \"" + text + "\"." + fieldNamesHint(text, names));
      }
      return field;
    };
    resolve.names = names;
    return resolve;
  }

  function rowsTableReference(value) {
    var ref = jsonOrText(value);
    var id = null;
    var path = "";
    if (ref && typeof ref === "object" && !Array.isArray(ref)) {
      id = numberOrNull(ref.id);
      path = trimmed(ref.path);
    } else if (typeof ref === "number" || /^\d+$/.test(trimmed(ref))) {
      id = numberOrNull(ref);
    } else {
      path = trimmed(ref);
    }
    if (id == null && !path.length) {
      throw rowsRequestError("table_required", "table is the id of a table of nocode-baserow-catalog-list, or its path Workspace~>Base~>Table (a form source gives both: forms_config.table_id_int and table_id).");
    }
    return { id: id, path: path };
  }

  // A table named by its path Workspace~>Base~>Table (or by its name alone when one table of the catalog has it).
  function rowsTableFromCatalog(path) {
    var tables = normalizeCatalog(readApplications()).tables.map(function (table) {
      return { id: table.id, name: table.name, path: [table.workspaceName, table.baseName, table.name].join("~>") };
    });
    var wanted = path.toLowerCase();
    var found = tables.filter(function (table) { return table.path.toLowerCase() === wanted; });
    if (!found.length && path.indexOf("~>") < 0) {
      found = tables.filter(function (table) { return trimmed(table.name).toLowerCase() === wanted; });
    }
    if (found.length !== 1) {
      throw rowsRequestError(found.length ? "table_ambiguous" : "table_not_in_catalog", found.length ?
        "Several tables are named " + path + ": " + found.map(function (table) { return table.path + " (" + table.id + ")"; }).join(", ") + ". Give the table id." :
        "Table " + path + " is not in the Baserow catalog of the authenticated No Code user: give the id of a table of nocode-baserow-catalog-list.");
    }
    return { id: found[0].id, path: found[0].path };
  }

  // A list of names: a JSON list, or names separated by commas (a list that reached the sequence as [a, b]).
  function rowsNameList(value) {
    var list = jsonOrText(value);
    if (list == null) {
      return [];
    }
    if (!Array.isArray(list)) {
      list = String(list).replace(/^\s*\[|\]\s*$/g, "").split(",").map(function (name) { return trimmed(name).replace(/^["']|["']$/g, ""); });
    }
    return list.filter(function (name) { return name != null && (typeof name === "object" || trimmed(name).length); });
  }

  // The reduced filter of the contract (baserowShorthand.filter), { column, operator, value } and { all: [...] } /
  // { any: [...] } nested, as the filter expression of TableGetDataNative: { mode, filters: [{ field, op, value }] }.
  // Here a filter compares literal values: { field } reads a component of a form at runtime.
  function rowsFilterExpression(spec, resolveField) {
    var conditions = 0;
    function literal(value, what) {
      if (value == null) {
        return "";
      }
      if (Array.isArray(value)) {
        return value.map(function (item) { return literal(item, what); }).join(",");
      }
      if (typeof value === "object") {
        if (Object.prototype.hasOwnProperty.call(value, "value")) {
          return literal(value.value, what);
        }
        if (Object.prototype.hasOwnProperty.call(value, "field")) {
          throw rowsRequestError("invalid_filter", what + ": { field } reads a component of a form at runtime; this tool compares literal values, give the value itself.");
        }
        throw rowsRequestError("invalid_filter", what + ": a value is a text, a number, a boolean or a list of them.");
      }
      return String(value);
    }
    function condition(item, what) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw rowsRequestError("invalid_filter", what + ": a condition is { column, operator, value }, a group is { all: [...] } or { any: [...] }.");
      }
      var column = trimmed(item.column != null ? item.column : item.field);
      var operator = trimmed(item.operator != null ? item.operator : item.op);
      if (!column.length || !operator.length) {
        throw rowsRequestError("invalid_filter", what + ": a condition is { column, operator, value }.");
      }
      if (!/^[a-z_]+$/.test(operator)) {
        throw rowsRequestError("invalid_filter", what + ": operator " + operator + " is not a Baserow filter type (contains, equal, higher_than, single_select_equal, boolean, empty, date_is on a date...; baserowShorthand.operators).");
      }
      if (++conditions > ROWS_FILTER_CONDITIONS_MAX) {
        throw rowsRequestError("invalid_filter", "filter: more than " + ROWS_FILTER_CONDITIONS_MAX + " conditions.");
      }
      return { field: resolveField(column, what).name, op: operator, value: literal(item.value, what + ".value") };
    }
    function group(node, depth, what) {
      if (depth > ROWS_FILTER_DEPTH_MAX) {
        throw rowsRequestError("invalid_filter", what + ": groups nested more than " + ROWS_FILTER_DEPTH_MAX + " levels.");
      }
      var out = { mode: "AND", filters: [] };
      var items = [node];
      var where = what;
      if (node && Array.isArray(node.all)) {
        items = node.all;
        where = what + ".all";
      } else if (node && Array.isArray(node.any)) {
        out.mode = "OR";
        items = node.any;
        where = what + ".any";
      }
      items.forEach(function (item, index) {
        var itemWhere = items.length === 1 && items[0] === node ? what : where + "[" + index + "]";
        if (item && typeof item === "object" && (Array.isArray(item.all) || Array.isArray(item.any))) {
          var sub = group(item, depth + 1, itemWhere);
          if (sub.filters.length) {
            out.filters.push(sub);
          }
        } else {
          out.filters.push(condition(item, itemWhere));
        }
      });
      return out;
    }
    if (spec == null || (typeof spec === "object" && !Array.isArray(spec) && !Object.keys(spec).length)) {
      return null;
    }
    if (typeof spec !== "object" || Array.isArray(spec)) {
      throw rowsRequestError("invalid_filter", "filter: a condition { column, operator, value } or a group { all: [...] } / { any: [...] }.");
    }
    var root = group(spec, 0, "filter");
    return root.filters.length ? root : null;
  }

  // The filters of a date column in Baserow 1.34 (lib_BaseRow getFilter.js): date_is and its kind, whose value is
  // "<time zone>?<date>?exact_date" or "<time zone>??today" (the filters of the grids of C8Oforms write the same); equal or
  // higher_than are refused on it (ERROR_VIEW_FILTER_TYPE_UNSUPPORTED_FIELD). Feedback groups 2674424b and a3af8a04
  // (12/12): the refusal pointed to a list of operators that named none for a date.
  var DATE_FILTER_OPERATORS = ["date_is", "date_is_not", "date_is_before", "date_is_on_or_before", "date_is_after", "date_is_on_or_after", "date_is_within"];
  C8O.nocodeBaserow.DATE_FILTER_OPERATORS = DATE_FILTER_OPERATORS;
  C8O.nocodeBaserow.DATE_FILTER_HINT = "A date column takes the date filters of Baserow: " + DATE_FILTER_OPERATORS.join(", ") +
    ", with the value \"<time zone>?<YYYY-MM-DD>?exact_date\" (\"Europe/Paris?2026-12-23?exact_date\") or \"<time zone>??today\" for today " +
    "(also yesterday, tomorrow, this_week, this_month, this_year); empty and not_empty for no date. equal and higher_than do not apply to a date.";

  function isDateField(field) {
    var type = trimmed(field && field.type);
    return type === "date" || type === "created_on" || type === "last_modified" || (type === "formula" && trimmed(field.formula_type) === "date");
  }

  // The date filters, named after a refusal of Baserow when the filter compares a date column; "" otherwise.
  function rowsDateFilterHint(expression, fields) {
    var byName = {};
    ensureArray(fields).forEach(function (field) { byName[trimmed(field && field.name)] = field; });
    var dates = rowsFilterFields(expression).filter(function (name, i, list) {
      return list.indexOf(name) === i && isDateField(byName[trimmed(name)]);
    });
    return dates.length ? " " + dates.map(function (name) { return "\"" + name + "\""; }).join(", ") + (dates.length > 1 ? " are date columns. " : " is a date column. ") +
      C8O.nocodeBaserow.DATE_FILTER_HINT : "";
  }

  // The field names a filter expression of rowsFilterExpression compares, its groups included.
  function rowsFilterFields(expression) {
    var names = [];
    (function walk(node) {
      ensureArray(node && node.filters).forEach(function (item) {
        if (item && Array.isArray(item.filters)) {
          walk(item);
        } else if (item && trimmed(item.field).length) {
          names.push(item.field);
        }
      });
    })(expression);
    return names;
  }

  // The order of TableGetDataNative ({ sorts: [{ name, order }] }, which it gives Baserow quoted, a text formula
  // formatting a number or a date sorted by that field) from "Name,-Date" or a list of names and { column, order }.
  function rowsSorts(value, resolveField) {
    var sorts = [];
    rowsNameList(value).forEach(function (entry) {
      var name = "";
      var order = "asc";
      if (entry && typeof entry === "object") {
        name = trimmed(entry.column != null ? entry.column : (entry.name != null ? entry.name : entry.field));
        order = trimmed(entry.order).toLowerCase() === "desc" ? "desc" : "asc";
      } else {
        name = trimmed(entry);
        if (name.charAt(0) === "-" || name.charAt(0) === "+") {
          order = name.charAt(0) === "-" ? "desc" : "asc";
          name = trimmed(name.substring(1));
        }
      }
      if (name.length) {
        sorts.push({ name: resolveField(name, "sort").name, order: order });
      }
    });
    return sorts;
  }

  // include of Baserow: names separated by commas, a name holding a comma, a quote or a backslash quoted.
  function baserowFieldList(names) {
    return names.map(function (name) {
      var mustQuote = name.indexOf(",") !== -1 || name.indexOf("\"") !== -1 || name.indexOf("\\") !== -1;
      return mustQuote ? "\"" + name.replace(/\\/g, "\\\\").replace(/"/g, "\\\"") + "\"" : name;
    }).join(",");
  }

  function rowsPageNumber(value, fallback, what) {
    var text = trimmed(jsonOrText(value));
    if (!text.length) {
      return fallback;
    }
    if (!/^\d+$/.test(text) || Number(text) < 1) {
      throw rowsRequestError("invalid_page", what + " is a whole number from 1.");
    }
    return Number(text);
  }

  // A cell as an agent reads it: a select by its label, a link by { id, value }, a lookup or a formula list by its
  // values, a user by name, a file by its name and type; a long text cut.
  function compactCell(value, type, state) {
    if (value == null) {
      return null;
    }
    if (Array.isArray(value)) {
      return value.map(function (item) {
        if (type === "link_row" && item && typeof item === "object" && !Array.isArray(item)) {
          return { id: item.id, value: compactCell(item.value, "", state) };
        }
        return compactCell(item, type === "file" ? type : "", state);
      });
    }
    if (typeof value === "object") {
      if (type === "file" || (value.visible_name != null && value.mime_type != null)) {
        return { name: trimmed(value.visible_name || value.name), mimeType: value.mime_type, size: value.size };
      }
      if (Object.prototype.hasOwnProperty.call(value, "value")) {
        return compactCell(value.value, "", state);
      }
      if (value.name != null && Object.keys(value).every(function (key) { return key === "id" || key === "name"; })) {
        return value.name;
      }
      return value;
    }
    if (typeof value === "string" && value.length > ROWS_TEXT_MAX) {
      state.truncated++;
      return value.substring(0, ROWS_TEXT_MAX) + "\u2026";
    }
    return value;
  }

  // An output of a native call: a text (a Java string), or the value itself.
  function nativeText(value) {
    return value == null ? null : (typeof value === "string" || typeof value.getClass === "function" ? String(value) : value);
  }

  function nativeError(value) {
    if (value == null || value === "") {
      return null;
    }
    var error = nativeText(value);
    if (typeof error === "string") {
      try {
        error = JSON.parse(error);
      } catch (_plainError) {}
    }
    return error;
  }

  C8O.nocodeBaserow.rowsList = function (options) {
    var opts = options || {};
    var authentication = validateToken(opts.token);
    if (!authentication || authentication.authenticated !== true) {
      return { status: "auth_required", authentication: authentication || { authenticated: false }, rows: [] };
    }
    function answer(status, code, message, table) {
      var out = { status: status, error: { code: code, message: message }, rows: [] };
      if (table) {
        out.table = table;
      }
      return out;
    }
    var table = null;
    try {
      var tableRef = rowsTableReference(opts.table);
      var page = rowsPageNumber(opts.page, 1, "page");
      var size = rowsPageNumber(opts.size, ROWS_PAGE_SIZE, "size");
      var notes = [];
      if (size > ROWS_PAGE_SIZE_MAX) {
        notes.push("size " + size + " is above " + ROWS_PAGE_SIZE_MAX + ": pages of " + ROWS_PAGE_SIZE_MAX + " rows are read.");
        size = ROWS_PAGE_SIZE_MAX;
      }
      var bearer = editorBaserowBearer();
      if (!bearer.length) {
        return noCodeUiLabels(answer("unauthorized", "baserow_account_unavailable", "The Baserow account of the authenticated No Code user could not be opened, so no row was read. Ask the user to open Home (Database) in the side menu of No Code Studio once, then retry."), ["homeDatabase"]);
      }
      table = tableRef.id != null ? { id: tableRef.id } : rowsTableFromCatalog(tableRef.path);
      if (tableRef.id != null && tableRef.path.length) {
        table.path = tableRef.path;
      }
      // The fields of the table with the user's account: the names below are checked against them, and Baserow refuses
      // here a table the user cannot read, before any row is asked.
      var tableFields;
      try {
        tableFields = readFreshTableFields(table.id, bearer);
      } catch (readError) {
        var readText = errorText(readError.baserowError) + " " + String(readError && readError.message ? readError.message : readError);
        if (ROWS_UNREADABLE.test(readText)) {
          return answer("unauthorized", "table_not_readable", "The Baserow account of the user cannot read table " + table.id + " (" + trimmed(errorText(readError.baserowError) || readText) + "): use a table of nocode-baserow-catalog-list.", table);
        }
        throw readError;
      }
      if (!tableFields) {
        return answer("unauthorized", "table_not_readable", "Baserow gave no fields for table " + table.id + " to the account of the user: use a table of nocode-baserow-catalog-list.", table);
      }
      var resolveField = rowsFieldResolver(tableFields);
      var fieldByName = {};
      tableFields.forEach(function (field) { fieldByName[trimmed(field && field.name)] = field; });
      var wanted = [];
      rowsNameList(opts.fields).forEach(function (name) {
        var real = resolveField(typeof name === "object" ? name.name : name, "fields").name;
        if (wanted.indexOf(real) < 0) {
          wanted.push(real);
        }
      });
      var filter = rowsFilterExpression(jsonOrText(opts.filter), resolveField);
      var sorts = rowsSorts(opts.sort, resolveField);
      // Baserow filters and sorts only on the fields its include keeps: a filter on a field the agent did not ask to see
      // was refused with ERROR_FILTER_FIELD_NOT_FOUND, a sort with ERROR_ORDER_BY_FIELD_NOT_FOUND (test-nocode 23/11,
      // Pilotage KPI import). They are read too, and only the fields asked are answered.
      var included = wanted.length ? wanted.concat(rowsFilterFields(filter), sorts.map(function (sort) { return sort.name; })).filter(function (name, index, all) {
        return all.indexOf(name) === index;
      }) : [];

      var readRows = function () { return withoutLogs(function () {
        return callC8oSequenceNative("lib_BaseRow", "TableGetDataNative", {
          table_id: baserowId(table.id),
          page: String(page),
          size: String(size),
          include_fields: included.length ? baserowFieldList(included) : null,
          order_by: sorts.length ? JSON.stringify({ sorts: sorts }) : null,
          filterExpression: filter ? JSON.stringify(filter) : null,
          raw_json: "true",
          describeStructure: "false",
          authorization: bearer
        });
      }); };
      var outcome = function (read) {
        var rawText = nativeText(read && read.raw);
        var parsed = rawText == null ? null : (typeof rawText === "string" ? JSON.parse(rawText) : rawText);
        return { data: parsed, failure: nativeError(read && read.error) || (parsed && parsed.error ? parsed : null) };
      };
      var first = outcome(readRows());
      var renewed = false;
      if (first.failure && ROWS_FIELD_GONE.test(errorText(first.failure)) && (filter || sorts.length) && C8O.nocodeBaserow.renewLibFieldsCache()) {
        renewed = true;
        first = outcome(readRows());
      }
      var data = first.data;
      var failure = first.failure;
      if (failure || !data) {
        var failureText = failure ? errorText(failure) : "lib_BaseRow.TableGetDataNative answered no rows";
        if (ROWS_UNREADABLE.test(failureText)) {
          return answer("unauthorized", "table_not_readable", "The Baserow account of the user cannot read the rows of table " + table.id + " (" + failureText + ").", table);
        }
        if (/ERROR_INVALID_PAGE/.test(failureText)) {
          return answer("invalid_request", "invalid_page", "Page " + page + " is past the last page of the rows that match: read from page 1, nextPage says when a page follows.", table);
        }
        if (ROWS_FIELD_GONE.test(failureText)) {
          return answer("error", "field_list_stale", "Baserow does not know a field id the read used (" + failureText + "), though every column named is a field of table " + table.id +
            " now: lib_BaseRow keeps the fields of a table 60 seconds and they changed in Baserow since (a field deleted and created again, a base imported again)" +
            (renewed ? ", and the read made again after renewing them was refused too" : "") + ". The filter is right: read again in a minute, or tell the user if it goes on.", table);
        }
        if (ROWS_REFUSED_QUERY.test(failureText)) {
          return answer("invalid_request", "baserow_refused_query", "Baserow refused the filter or the sort (" + failureText + "). Check each operator against the type of its column (baserowShorthand.operators)." +
            rowsDateFilterHint(filter, tableFields), table);
        }
        return answer("error", "baserow_rows_failed", failureText, table);
      }

      var shown = wanted.length ? wanted : resolveField.names;
      var state = { truncated: 0 };
      var rows = ensureArray(data.results).map(function (row) {
        var out = { id: row && row.id };
        shown.forEach(function (name) {
          if (row && Object.prototype.hasOwnProperty.call(row, name)) {
            out[name] = compactCell(row[name], trimmed(fieldByName[name] && fieldByName[name].type), state);
          }
        });
        return out;
      });
      if (renewed) {
        notes.push("The first read used a field list of the table older than a change made in Baserow: it was read again with the current fields.");
      }
      if (state.truncated) {
        notes.push(state.truncated + " text cell" + (state.truncated > 1 ? "s" : "") + " longer than " + ROWS_TEXT_MAX + " characters " + (state.truncated > 1 ? "are" : "is") + " cut (\u2026).");
      }
      var result = {
        status: "ok",
        table: table,
        fields: shown.map(function (name) {
          var field = fieldByName[name] || {};
          var out = { name: name, type: trimmed(field.type) };
          if (field.primary === true || field.primary === "true") {
            out.primary = true;
          }
          if (trimmed(field.formula_type).length && ["formula", "lookup", "rollup", "count"].indexOf(out.type) >= 0) {
            out.formulaType = trimmed(field.formula_type);
          }
          return out;
        }),
        rows: rows,
        count: rows.length,
        total: numberOrNull(data.count),
        page: page,
        size: size,
        nextPage: data.next != null && String(data.next).length && String(data.next) !== "null" ? page + 1 : null
      };
      if (notes.length) {
        result.notes = notes;
      }
      return result;
    } catch (e) {
      if (e && e.rowsCode) {
        return answer("invalid_request", e.rowsCode, String(e.message), table);
      }
      return answer("error", "baserow_rows_failed", String(e && e.message ? e.message : e), table);
    }
  };

  // nocode-baserow-rows-delete (usage feedback 25/11: the rows of 5 tables, 178 in all, emptied by hand in Baserow before
  // an application went live, no tool could delete a row). The rows of a table of the user's catalog, by their ids, by
  // a filter (the filter of nocode-baserow-rows-list) or all of them, with the user's own Baserow account. mode plan
  // (the default) deletes nothing: it answers how many rows match and the first of them. mode apply deletes them only
  // when expectedCount is the count the plan answered (ids alone need none): a table that changed since is refused, and
  // nothing is deleted. At most DELETE_MAX rows per call, in batches of DELETE_BATCH (Baserow's limit): the answer says
  // how many remain and the call that deletes them. In the "confirm before changing" mode of the user, an apply waits
  // for the user's answer like every No Code write (js/nocode_write_confirm.js).
  var DELETE_MAX = 1000;
  var DELETE_BATCH = 200;
  var DELETE_PAGE = 200;
  var DELETE_SCAN_MAX = 5000;
  var DELETE_SAMPLE = 10;

  function deleteIdList(value) {
    var list = jsonOrText(value);
    if (list == null || list === "") {
      return [];
    }
    if (!Array.isArray(list)) {
      list = String(list).replace(/^\s*\[|\]\s*$/g, "").split(",");
    }
    var ids = [];
    list.forEach(function (item) {
      var id = numberOrNull(item && typeof item === "object" ? item.id : item);
      if (id == null || id <= 0 || Math.floor(id) !== id) {
        throw rowsRequestError("invalid_ids", "ids are the ids of rows (positive whole numbers, as nocode-baserow-rows-list answers them), not " + JSON.stringify(item) + ".");
      }
      if (ids.indexOf(id) < 0) {
        ids.push(id);
      }
    });
    return ids;
  }

  C8O.nocodeBaserow.rowsDelete = function (options) {
    var opts = options || {};
    var authentication = validateToken(opts.token);
    if (!authentication || authentication.authenticated !== true) {
      return { status: "auth_required", authentication: authentication || { authenticated: false }, deleted: 0 };
    }
    var table = null;
    function answer(status, code, message, extra) {
      var out = { status: status, error: { code: code, message: message }, deleted: 0 };
      if (table) {
        out.table = table;
      }
      Object.keys(extra || {}).forEach(function (key) { out[key] = extra[key]; });
      return out;
    }
    try {
      var mode = trimmed(opts.mode || "plan").toLowerCase();
      if (mode !== "plan" && mode !== "apply") {
        return answer("invalid_request", "invalid_mode", "mode is plan (count the rows, delete nothing) or apply (delete them).");
      }
      var tableRef = rowsTableReference(opts.table);
      var ids = deleteIdList(opts.ids);
      var all = opts.all === true || trimmed(opts.all).toLowerCase() === "true";
      var filterSpec = jsonOrText(opts.filter);
      var hasFilter = filterSpec != null && !(typeof filterSpec === "object" && !Array.isArray(filterSpec) && !Object.keys(filterSpec).length) && trimmed(filterSpec) !== "";
      if ((ids.length ? 1 : 0) + (hasFilter ? 1 : 0) + (all ? 1 : 0) !== 1) {
        return answer("invalid_request", "rows_required", "Name the rows to delete with one of: ids (a list of row ids), filter (as nocode-baserow-rows-list takes it) or all: true (every row of the table).");
      }
      if (ids.length > DELETE_MAX) {
        return answer("invalid_request", "too_many_ids", ids.length + " ids: a call deletes at most " + DELETE_MAX + " rows; give them in several calls.");
      }
      var bearer = editorBaserowBearer();
      if (!bearer.length) {
        return noCodeUiLabels(answer("unauthorized", "baserow_account_unavailable", "The Baserow account of the authenticated No Code user could not be opened, so nothing was deleted. Ask the user to open Home (Database) in the side menu of No Code Studio once, then retry."), ["homeDatabase"]);
      }
      table = tableRef.id != null ? { id: tableRef.id } : rowsTableFromCatalog(tableRef.path);
      var tableFields;
      try {
        tableFields = readFreshTableFields(table.id, bearer);
      } catch (readError) {
        var readText = errorText(readError.baserowError) + " " + String(readError && readError.message ? readError.message : readError);
        if (ROWS_UNREADABLE.test(readText)) {
          return answer("unauthorized", "table_not_readable", "The Baserow account of the user cannot read table " + table.id + ": use a table of nocode-baserow-catalog-list. Nothing was deleted.");
        }
        throw readError;
      }
      if (!tableFields) {
        return answer("unauthorized", "table_not_readable", "Baserow gave no fields for table " + table.id + " to the account of the user: use a table of nocode-baserow-catalog-list. Nothing was deleted.");
      }
      var resolveField = rowsFieldResolver(tableFields);
      var primary = tableFields.filter(function (field) { return field && (field.primary === true || field.primary === "true"); })[0];
      var primaryName = primary ? trimmed(primary.name) : "";
      var filter = hasFilter ? rowsFilterExpression(filterSpec, resolveField) : null;
      var readPage = function (page) {
        var read = withoutLogs(function () {
          return callC8oSequenceNative("lib_BaseRow", "TableGetDataNative", {
            table_id: baserowId(table.id),
            page: String(page),
            size: String(DELETE_PAGE),
            include_fields: primaryName.length ? baserowFieldList([primaryName].concat(filter ? rowsFilterFields(filter) : []).filter(function (name, i, list) { return list.indexOf(name) === i; })) : null,
            filterExpression: filter ? JSON.stringify(filter) : null,
            raw_json: "true",
            describeStructure: "false",
            authorization: bearer
          });
        });
        var rawText = nativeText(read && read.raw);
        var data = rawText == null ? null : (typeof rawText === "string" ? JSON.parse(rawText) : rawText);
        var failure = nativeError(read && read.error) || (data && data.error ? data : null);
        if (failure || !data) {
          var error = new Error(failure ? errorText(failure) : "lib_BaseRow.TableGetDataNative answered no rows");
          error.readFailure = true;
          throw error;
        }
        return data;
      };
      var shown = function (row) {
        var out = { id: row.id };
        if (primaryName.length && row && Object.prototype.hasOwnProperty.call(row, primaryName)) {
          out[primaryName] = compactCell(row[primaryName], trimmed(primary.type), { truncated: 0 });
        }
        return out;
      };
      // the rows that will be deleted: their count, the first of them, and the ids of the first DELETE_MAX
      var count = 0;
      var sample = [];
      var targets = [];
      var missing = [];
      var scanned = true;
      if (ids.length) {
        var wanted = {};
        ids.forEach(function (id) { wanted[id] = true; });
        var found = {};
        for (var scanPage = 1; (scanPage - 1) * DELETE_PAGE < DELETE_SCAN_MAX; scanPage++) {
          var scan = readPage(scanPage);
          ensureArray(scan.results).forEach(function (row) {
            if (row && wanted[row.id] && !found[row.id]) {
              found[row.id] = true;
              targets.push(row.id);
              if (sample.length < DELETE_SAMPLE) { sample.push(shown(row)); }
            }
          });
          if (targets.length === ids.length || scan.next == null || !String(scan.next).length || String(scan.next) === "null") {
            break;
          }
          if (scanPage * DELETE_PAGE >= DELETE_SCAN_MAX) {
            scanned = targets.length === ids.length;
          }
        }
        missing = scanned ? ids.filter(function (id) { return !found[id]; }) : [];
        count = targets.length;
        if (!scanned) {
          // a table too large to look for every id: the ids not found yet are counted as given, Baserow checks them
          ids.forEach(function (id) { if (!found[id]) { targets.push(id); } });
          count = ids.length;
        }
      } else {
        var first = readPage(1);
        count = numberOrNull(first.count) || 0;
        ensureArray(first.results).slice(0, DELETE_SAMPLE).forEach(function (row) { sample.push(shown(row)); });
      }
      var what = ids.length ? { ids: ids } : all ? { all: true } : { filter: filterSpec };
      var callText = function (expected) {
        var args = ["table: " + JSON.stringify(table.id)];
        Object.keys(what).forEach(function (key) { args.push(key + ": " + JSON.stringify(what[key])); });
        args.push("mode: \"apply\"");
        if (!ids.length) { args.push("expectedCount: " + expected); }
        return "nocode-baserow-rows-delete({ " + args.join(", ") + " })";
      };
      if (mode === "plan") {
        var plan = { status: "ok", mode: "plan", table: table, count: count, sample: sample, deleted: 0 };
        if (missing.length) {
          plan.missing = missing;
        }
        if (!scanned) {
          plan.notes = ["The table holds more than " + DELETE_SCAN_MAX + " rows: the ids not found among them are left to Baserow to check."];
        }
        plan.next = count ? "Tell the user how many rows will be deleted (" + count + (count > DELETE_MAX ? ", " + DELETE_MAX + " per call" : "") + "), then: " + callText(count) + ". Deleted rows go to the Baserow trash of the base." :
          "No row matches: nothing to delete.";
        return plan;
      }
      if (missing.length) {
        return answer("invalid_request", "rows_missing", "Table " + table.id + " has no row " + missing.join(", ") + ": nothing was deleted. Give the ids of existing rows (nocode-baserow-rows-list).", { missing: missing, count: count });
      }
      if (!ids.length) {
        var expected = opts.expectedCount == null || trimmed(opts.expectedCount) === "" ? null : numberOrNull(opts.expectedCount);
        if (expected == null) {
          return answer("invalid_request", "expected_count_required", "Nothing was deleted: an apply with a filter or all:true gives expectedCount, the count of mode plan, which is " + count + " now. Tell the user, then: " + callText(count) + ".", { count: count });
        }
        if (expected !== count) {
          return answer("conflict", "count_changed", "Nothing was deleted: " + count + " rows match now, not " + expected + " (the table changed since the plan). Tell the user the new count, then: " + callText(count) + ".", { count: count });
        }
        // the ids of the first DELETE_MAX rows that match
        for (var page = 1; targets.length < Math.min(count, DELETE_MAX); page++) {
          var rows = ensureArray(readPage(page).results);
          if (!rows.length) {
            break;
          }
          rows.forEach(function (row) { if (row && row.id != null && targets.length < DELETE_MAX) { targets.push(row.id); } });
        }
      }
      var deleted = [];
      for (var at = 0; at < targets.length; at += DELETE_BATCH) {
        var batch = targets.slice(at, at + DELETE_BATCH);
        try {
          callBaserowJson("_api_database_rows_table__table_id__batch_delete__POST", {
            table_id: baserowId(table.id),
            __body: JSON.stringify({ items: batch }),
            __header_Authorization: bearer
          });
        } catch (deleteError) {
          return answer(deleted.length ? "partial" : "error", "rows_delete_failed", (deleted.length ? deleted.length + " rows were deleted, then " : "") + "Baserow refused to delete rows " + batch[0] + " to " + batch[batch.length - 1] +
            ": " + String(deleteError && deleteError.message ? deleteError.message : deleteError) + ". Check with nocode-baserow-rows-list before any retry.", { deleted: deleted.length, deletedIds: deleted });
        }
        deleted = deleted.concat(batch);
      }
      var remaining = Math.max(0, count - deleted.length);
      var done = { status: "ok", mode: "apply", table: table, deleted: deleted.length, deletedIds: deleted.slice(0, 200), remaining: remaining };
      if (deleted.length > 200) {
        done.notes = ["deletedIds lists the first 200 ids."];
      }
      done.next = remaining ? remaining + " rows still match: " + callText(remaining) + "." : "Deleted rows go to the Baserow trash of the base, where the user can restore them.";
      return done;
    } catch (e) {
      if (e && e.rowsCode) {
        return answer("invalid_request", e.rowsCode, String(e.message) + " Nothing was deleted.");
      }
      if (e && e.readFailure) {
        var text = String(e.message);
        if (ROWS_UNREADABLE.test(text)) {
          return answer("unauthorized", "table_not_readable", "The Baserow account of the user cannot read the rows of table " + (table && table.id) + " (" + text + "). Nothing was deleted.");
        }
        if (ROWS_REFUSED_QUERY.test(text)) {
          return answer("invalid_request", "baserow_refused_query", "Baserow refused the filter (" + text + "). Check each operator against the type of its column (baserowShorthand.operators)." +
            rowsDateFilterHint(filter, tableFields) + " Nothing was deleted.");
        }
      }
      return answer("error", "rows_delete_failed", String(e && e.message ? e.message : e) + ". Nothing was deleted.");
    }
  };

  // nocode-baserow-rows-create and nocode-baserow-rows-update (2026-12-10-2 M7: no tool wrote a row, and a row a refused
  // flow left « En attente » could not be put right). The rows of a table of the user's catalog, written with the user's
  // own Baserow account as nocode-baserow-rows-delete deletes them: Baserow refuses a table that account may not change,
  // and nothing is written. Values by field name, as nocode-baserow-rows-list answers them: a select by its option (its
  // value, or its id), a link by the ids of the rows it links, a checkbox true or false. A computed field (formula,
  // lookup, rollup, count, created or modified on or by, autonumber, uuid) and a file field are refused before anything is
  // written, with the fields that are written. mode plan checks the rows and writes nothing; apply (the default) writes
  // them in one call of Baserow, 200 rows at most. In the "confirm before changing" mode of the user an apply waits for
  // the user's answer, as every No Code write (js/nocode_write_confirm.js).
  var WRITE_ROWS_MAX = 200;
  var WRITE_READ_ONLY_TYPES = ["formula", "lookup", "rollup", "count", "created_on", "last_modified", "created_by", "last_modified_by", "autonumber", "uuid"];
  var WRITE_UNSUPPORTED_TYPES = ["file"];
  var ROWS_NOT_WRITABLE = /ERROR_USER_NOT_IN_GROUP|PERMISSION_DENIED|ERROR_NO_PERMISSION|http_40[13]\b|ERROR_CANNOT_UPDATE_READ_ONLY|read[ _-]?only/i;

  function writeRowsList(value) {
    var list = jsonOrText(value);
    if (list && typeof list === "object" && !Array.isArray(list)) {
      list = [list];
    }
    if (!Array.isArray(list) || !list.length) {
      throw rowsRequestError("rows_required", "rows is a list of rows, each an object of field names and values, as nocode-baserow-rows-list answers them.");
    }
    if (list.length > WRITE_ROWS_MAX) {
      throw rowsRequestError("too_many_rows", list.length + " rows: a call writes at most " + WRITE_ROWS_MAX + " rows; give them in several calls.");
    }
    list.forEach(function (row, index) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw rowsRequestError("invalid_row", "rows[" + index + "] is an object of field names and values, not " + JSON.stringify(row) + ".");
      }
    });
    return list;
  }

  function selectOptionId(field, value, at) {
    var options = ensureArray(field.select_options);
    var item = value && typeof value === "object" && !Array.isArray(value) ? value : null;
    var id = numberOrNull(item ? item.id : value);
    if (id != null && options.some(function (option) { return numberOrNull(option && option.id) === id; })) {
      return id;
    }
    var label = trimmed(item ? (item.value != null ? item.value : item.name) : value);
    var found = options.filter(function (option) { return trimmed(option && option.value) === label; });
    if (!found.length) {
      found = options.filter(function (option) { return trimmed(option && option.value).toLowerCase() === label.toLowerCase(); });
    }
    if (found.length !== 1) {
      throw rowsRequestError("unknown_option", at + ": " + trimmed(field.name) + " has no option " + JSON.stringify(item ? (item.value != null ? item.value : item.id) : value) +
        ". Its options: " + options.map(function (option) { return trimmed(option && option.value); }).filter(function (text) { return text.length; }).join(", ") + ".");
    }
    return numberOrNull(found[0].id);
  }

  // A value as Baserow takes it for its field (user_field_names), or an error naming the row and the field.
  function writeCellValue(field, value, at) {
    var type = trimmed(field.type);
    if (value == null || value === "") {
      return type === "link_row" || type === "multiple_select" ? [] : (type === "boolean" ? false : null);
    }
    if (type === "single_select") {
      return selectOptionId(field, value, at);
    }
    if (type === "multiple_select") {
      return ensureArray(Array.isArray(value) ? value : [value]).map(function (item) { return selectOptionId(field, item, at); });
    }
    if (type === "link_row") {
      return ensureArray(Array.isArray(value) ? value : [value]).map(function (item) {
        var id = numberOrNull(item && typeof item === "object" ? item.id : item);
        if (id == null || id <= 0 || Math.floor(id) !== id) {
          throw rowsRequestError("invalid_link", at + ": " + trimmed(field.name) + " links rows by their ids (nocode-baserow-rows-list on table " +
            trimmed(field.link_row_table_id || field.linkRowTableId) + "), not " + JSON.stringify(item) + ".");
        }
        return id;
      });
    }
    if (type === "boolean") {
      if (value === true || value === false) {
        return value;
      }
      var text = trimmed(value).toLowerCase();
      if (text === "true" || text === "1" || text === "yes") {
        return true;
      }
      if (text === "false" || text === "0" || text === "no") {
        return false;
      }
      throw rowsRequestError("invalid_value", at + ": " + trimmed(field.name) + " is a checkbox: true or false, not " + JSON.stringify(value) + ".");
    }
    return value;
  }

  function rowsWrite(kind, options) {
    var create = kind === "create";
    var verb = create ? "created" : "updated";
    var opts = options || {};
    var authentication = validateToken(opts.token);
    if (!authentication || authentication.authenticated !== true) {
      return { status: "auth_required", authentication: authentication || { authenticated: false } };
    }
    var table = null;
    function answer(status, code, message, extra) {
      var out = { status: status, error: { code: code, message: message } };
      out[verb] = 0;
      if (table) {
        out.table = table;
      }
      Object.keys(extra || {}).forEach(function (key) { out[key] = extra[key]; });
      return out;
    }
    try {
      var mode = trimmed(opts.mode || "apply").toLowerCase();
      if (mode !== "plan" && mode !== "apply") {
        return answer("invalid_request", "invalid_mode", "mode is apply (the default: write the rows) or plan (check them, write nothing).");
      }
      var tableRef = rowsTableReference(opts.table);
      var given = writeRowsList(opts.rows);
      var bearer = editorBaserowBearer();
      if (!bearer.length) {
        return noCodeUiLabels(answer("unauthorized", "baserow_account_unavailable", "The Baserow account of the authenticated No Code user could not be opened, so nothing was written. Ask the user to open Home (Database) in the side menu of No Code Studio once, then retry."), ["homeDatabase"]);
      }
      table = tableRef.id != null ? { id: tableRef.id } : rowsTableFromCatalog(tableRef.path);
      var tableFields;
      try {
        tableFields = readFreshTableFields(table.id, bearer);
      } catch (readError) {
        var readText = errorText(readError.baserowError) + " " + String(readError && readError.message ? readError.message : readError);
        if (ROWS_UNREADABLE.test(readText)) {
          return answer("unauthorized", "table_not_readable", "The Baserow account of the user cannot read table " + table.id + ": use a table of nocode-baserow-catalog-list. Nothing was written.");
        }
        throw readError;
      }
      if (!tableFields) {
        return answer("unauthorized", "table_not_readable", "Baserow gave no fields for table " + table.id + " to the account of the user: use a table of nocode-baserow-catalog-list. Nothing was written.");
      }
      var resolveField = rowsFieldResolver(tableFields);
      var writable = tableFields.filter(function (field) {
        var type = trimmed(field && field.type);
        return WRITE_READ_ONLY_TYPES.indexOf(type) < 0 && WRITE_UNSUPPORTED_TYPES.indexOf(type) < 0 && !(field && (field.read_only === true || field.read_only === "true"));
      }).map(function (field) { return trimmed(field.name); });
      var items = given.map(function (row, index) {
        var at = "rows[" + index + "]";
        var item = {};
        if (!create) {
          var id = numberOrNull(row.id);
          if (id == null || id <= 0 || Math.floor(id) !== id) {
            throw rowsRequestError("row_id_required", at + ": a row to update gives its id (nocode-baserow-rows-list answers it), with the fields it changes.");
          }
          item.id = id;
        }
        Object.keys(row).forEach(function (name) {
          if (name === "id") {
            if (create) {
              throw rowsRequestError("invalid_row", at + ": a row created gets its id from Baserow; to change a row, use nocode-baserow-rows-update.");
            }
            return;
          }
          var field = resolveField(name, at);
          var type = trimmed(field.type);
          if (WRITE_READ_ONLY_TYPES.indexOf(type) >= 0 || field.read_only === true || field.read_only === "true") {
            throw rowsRequestError("read_only_field", at + ": " + trimmed(field.name) + " (" + type + ") is computed by Baserow and never written. The fields written: " + writable.join(", ") + ".");
          }
          if (WRITE_UNSUPPORTED_TYPES.indexOf(type) >= 0) {
            throw rowsRequestError("unsupported_field", at + ": " + trimmed(field.name) + " holds files, which this tool does not write: the user adds them in the application or in the database. The fields written: " + writable.join(", ") + ".");
          }
          item[trimmed(field.name)] = writeCellValue(field, row[name], at);
        });
        if (!create && Object.keys(item).length === 1) {
          throw rowsRequestError("nothing_to_update", at + ": row " + item.id + " gives no field to change.");
        }
        return item;
      });
      var primary = tableFields.filter(function (field) { return field && (field.primary === true || field.primary === "true"); })[0];
      var primaryName = primary ? trimmed(primary.name) : "";
      if (mode === "plan") {
        var plan = { status: "ok", mode: "plan", table: table, rows: items };
        plan[verb] = 0;
        plan.next = "Nothing was written. Tell the user what will be " + verb + " (" + items.length + " row" + (items.length > 1 ? "s" : "") + "), then call nocode-baserow-rows-" + kind + " with the same rows and mode: \"apply\".";
        return plan;
      }
      var saved;
      try {
        saved = callBaserowJson(create ? "_api_database_rows_table__table_id__batch__POST" : "_api_database_rows_table__table_id__batch__PATCH", {
          table_id: baserowId(table.id),
          user_field_names: "true",
          __body: JSON.stringify({ items: items }),
          __header_Authorization: bearer
        });
      } catch (writeError) {
        var text = String(writeError && writeError.message ? writeError.message : writeError);
        if (ROWS_NOT_WRITABLE.test(text)) {
          return answer("unauthorized", "table_not_writable", "The Baserow account of the user may not change the rows of table " + table.id + " (" + text + "). Nothing was written.");
        }
        if (/ERROR_ROW_DOES_NOT_EXIST/.test(text)) {
          return answer("invalid_request", "rows_missing", "Table " + table.id + " has no row " + (/\[([^\]]*)\]/.exec(text) || [null, "among those given"])[1] + " (" + text + "). Nothing was written: give the ids of existing rows (nocode-baserow-rows-list).");
        }
        return answer("error", "rows_" + kind + "_failed", "Baserow refused the rows (" + text + "). Nothing was written: one call writes all its rows or none.");
      }
      var rows = ensureArray(saved && saved.items).map(function (row) {
        var out = { id: row.id };
        if (primaryName.length && row && Object.prototype.hasOwnProperty.call(row, primaryName)) {
          out[primaryName] = compactCell(row[primaryName], trimmed(primary.type), { truncated: 0 });
        }
        return out;
      });
      var done = { status: "ok", mode: "apply", table: table, rows: rows };
      done[verb] = rows.length || items.length;
      done.next = "The rows are " + verb + ": nocode-baserow-rows-list reads them, with their computed fields, if the user wants to see them.";
      return done;
    } catch (e) {
      if (e && e.rowsCode) {
        return answer("invalid_request", e.rowsCode, String(e.message) + " Nothing was written.");
      }
      return answer("error", "rows_" + kind + "_failed", String(e && e.message ? e.message : e) + ". Nothing was written.");
    }
  }

  C8O.nocodeBaserow.rowsCreate = function (options) { return rowsWrite("create", options); };
  C8O.nocodeBaserow.rowsUpdate = function (options) { return rowsWrite("update", options); };

  // nocode-baserow-schema-get: the read counterpart of nocode-baserow-schema-apply. The structure of tables of the
  // user's catalog, as lib_BaseRow.formscommon_SchemaApply mode describe (lib_BaseRow 1.2.0-beta24) reads it with the
  // Baserow account of the authenticated No Code user, never the admin account: one schema of the
  // c8oforms.baserow-template format per base (the format of the template packs and of the export of an application
  // with its no-code database, C8Oforms #1836), with the tables the asked ones link (linked) and their rows on demand
  // (rows, keyed by _key, the Baserow id of the row). Beside each schema, the ids of the tables and select options read;
  // beside the bases, what was left out: tables out of reach (skipped), fields the format cannot carry (omitted), file
  // fields whose files are not carried (files). The limits are those of the lib (100 tables, 2,000 rows and 1 MB of
  // rows per table), with 1.8 MB in all, so that the answer pages keep it (js/mcp_answer_pages.js, 2,000,000 characters):
  // above, a refusal naming the table and the limit. Nothing is written.
  var SCHEMA_GET_MAX_TABLES = 100;
  var SCHEMA_GET_MAX_BYTES = 1800000;
  var SCHEMA_GET_LIB = "lib_BaseRow 1.2.0-beta24 (C8Oforms 2.3.0-beta9)";
  var SCHEMA_GET_LIMITS = {
    tables_too_many: "Ask the tables you need by id or name (" + SCHEMA_GET_MAX_TABLES + " at most, with the tables they link), or set linked: false.",
    rows_too_many: "Read the schema without rows (rows: false), and the rows of that table page by page with nocode-baserow-rows-list.",
    rows_too_large: "Read the schema without rows (rows: false), and the rows of that table page by page with nocode-baserow-rows-list.",
    export_too_large: "Ask fewer tables, set linked: false, or read without rows (rows: false)."
  };

  function schemaGetAnswer(status, code, message, extra) {
    var out = { status: status, error: { code: code, message: message } };
    Object.keys(extra || {}).forEach(function (key) {
      out[key] = extra[key];
    });
    return out;
  }

  // A table or a base as an argument names it: {id}, {path} (Workspace~>Base~>Table, or Workspace~>Base for a base) or
  // {name}; a number or a text of digits is an id, a text holding ~> a path, another text a name.
  function schemaRef(item) {
    if (item == null) {
      return null;
    }
    if (typeof item === "object" && !Array.isArray(item)) {
      var id = numberOrNull(item.id != null ? item.id : (item.tableId != null ? item.tableId : (item.baseId != null ? item.baseId : item.databaseId)));
      if (id != null) {
        return { id: id };
      }
      if (trimmed(item.path).length) {
        return { path: trimmed(item.path) };
      }
      return trimmed(item.name).length ? schemaRef(trimmed(item.name)) : null;
    }
    var text = trimmed(item);
    if (!text.length) {
      return null;
    }
    if (/^\d+$/.test(text)) {
      return { id: Number(text) };
    }
    return text.indexOf("~>") >= 0 ? { path: text } : { name: text };
  }

  // A list of tables: a JSON list, a reference, or ids separated by commas ("30,31"); a name may hold a comma.
  function schemaRefList(value) {
    var parsed = jsonOrText(value);
    if (parsed == null) {
      return [];
    }
    var items;
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (typeof parsed === "object") {
      items = [parsed];
    } else {
      var parts = String(parsed).split(",");
      items = parts.length > 1 && parts.every(function (part) { return /^\s*\d+\s*$/.test(part); }) ? parts : [parsed];
    }
    var seen = {};
    return items.map(schemaRef).filter(function (ref) {
      var key = ref ? JSON.stringify(ref) : "";
      if (!ref || seen[key]) {
        return false;
      }
      seen[key] = true;
      return true;
    });
  }

  function refText(ref) {
    return ref.id != null ? String(ref.id) : (ref.path || ref.name || "");
  }

  // The arguments of the tool as one request: {tables, base, linked, rows}, or an invalid_request answer. The same
  // arguments give the same request (a retry of a long read joins it, js/nocode_form_write_job.js).
  C8O.nocodeBaserow.schemaGetInput = function (raw) {
    var opts = raw || {};
    var tables = schemaRefList(opts.tables);
    var bases = schemaRefList(opts.base);
    if (bases.length > 1) {
      return schemaGetAnswer("invalid_request", "base_single", "base names one base (its id, its name or Workspace~>Base). To read tables of several bases, give them in tables.");
    }
    if (!tables.length && !bases.length) {
      return schemaGetAnswer("invalid_request", "tables_required", "Name what to read: tables (ids, names or paths Workspace~>Base~>Table of nocode-baserow-catalog-list), or a base (its id or name) for all its tables.");
    }
    if (tables.length > SCHEMA_GET_MAX_TABLES) {
      return schemaGetAnswer("invalid_request", "tables_too_many", tables.length + " tables asked, " + SCHEMA_GET_MAX_TABLES + " at most. " + SCHEMA_GET_LIMITS.tables_too_many);
    }
    var linked = jsonOrText(opts.linked);
    var rows = jsonOrText(opts.rows);
    return {
      tables: tables,
      base: bases.length ? bases[0] : null,
      linked: booleanDefault(linked, true),
      rows: booleanDefault(rows, false)
    };
  };

  // The tables a request names, found in the user's catalog: {tables: [{id, path}], skipped} or {answer} (a refusal).
  // A base alone gives all its tables; with tables, the tables named are looked for in that base.
  function schemaGetTables(catalog, request) {
    var entries = catalog.tables.map(function (table) {
      return {
        id: table.id,
        name: table.name,
        baseId: table.baseId,
        path: [table.workspaceName, table.baseName, table.name].join("~>")
      };
    });
    var base = null;
    if (request.base) {
      var wanted = request.base;
      var found = catalog.bases.filter(function (item) {
        if (wanted.id != null) {
          return numberOrNull(item.id) === wanted.id;
        }
        if (wanted.path) {
          return catalogNameKey([item.workspaceName, item.name].join("~>")) === catalogNameKey(wanted.path);
        }
        return catalogNameKey(item.name) === catalogNameKey(wanted.name);
      });
      if (found.length !== 1) {
        return {
          answer: found.length ?
            schemaGetAnswer("invalid_request", "base_ambiguous", "Several bases are named " + refText(wanted) + ": give the id of the base.", {
              bases: found.map(function (item) { return { id: item.id, name: item.name, workspace: item.workspaceName }; })
            }) :
            schemaGetAnswer("invalid_request", "base_not_in_catalog", "Base " + refText(wanted) + " is not among the bases of the authenticated No Code user: give the id or the name of a base of nocode-baserow-catalog-list.")
        };
      }
      base = found[0];
      entries = entries.filter(function (entry) { return entry.baseId === numberOrNull(base.id); });
    }
    var tables = [];
    var skipped = [];
    var take = function (entry) {
      if (!tables.some(function (table) { return table.id === entry.id; })) {
        tables.push({ id: entry.id, path: entry.path });
      }
    };
    if (!request.tables.length) {
      entries.forEach(take);
    }
    for (var i = 0; i < request.tables.length; i++) {
      var ref = request.tables[i];
      var matches = entries.filter(function (entry) {
        if (ref.id != null) {
          return entry.id === ref.id;
        }
        if (ref.path) {
          return catalogNameKey(entry.path) === catalogNameKey(ref.path);
        }
        return catalogNameKey(entry.name) === catalogNameKey(ref.name);
      });
      if (matches.length > 1) {
        return {
          answer: schemaGetAnswer("invalid_request", "table_ambiguous", "Several tables are named " + refText(ref) + (base ? " in base " + base.name : "") + ": " +
            matches.map(function (entry) { return entry.path + " (" + entry.id + ")"; }).join(", ") + ". Give the table id, or the base.")
        };
      }
      if (matches.length) {
        take(matches[0]);
      } else {
        skipped.push({ table: refText(ref), reason: "not_in_catalog" });
      }
    }
    if (!tables.length && request.tables.length) {
      return {
        answer: schemaGetAnswer("invalid_request", "table_not_in_catalog", "No table asked is in the Baserow catalog of the authenticated No Code user" + (base ? " in base " + base.name : "") +
          " (" + skipped.map(function (item) { return item.table; }).join(", ") + "): give ids, names or paths of nocode-baserow-catalog-list.")
      };
    }
    if (tables.length > SCHEMA_GET_MAX_TABLES) {
      return {
        answer: schemaGetAnswer("error", "tables_too_many", (base ? "Base " + base.name + " holds " : "") + tables.length + " tables, " + SCHEMA_GET_MAX_TABLES + " at most.", {
          refused: true, next: SCHEMA_GET_LIMITS.tables_too_many
        })
      };
    }
    return { tables: tables, skipped: skipped, base: base };
  }

  // The answer of mode describe, read back from its JSON text (its XML round trip would turn a list of one into an
  // object), or null.
  function describeAnswer(response) {
    var doc = response && (response.document || (response.doc && response.doc.document));
    if (!doc || doc.json == null) {
      return null;
    }
    try {
      return JSON.parse(String(doc.json));
    } catch (_notJson) {
      return null;
    }
  }

  function describeFailure(described, response) {
    var error = (described && described.error) || {};
    var code = trimmed(error.code);
    if (code === "mode_invalid") {
      return schemaGetAnswer("error", "describe_unavailable", "The lib_BaseRow of this server cannot read a schema (mode describe): it needs " + SCHEMA_GET_LIB + ". Read the tables with nocode-baserow-catalog-list (includeColumns) instead.");
    }
    if (code === "baserow_account_unavailable") {
      return noCodeUiLabels(schemaGetAnswer("unauthorized", "baserow_account_unavailable", "The Baserow account of the authenticated No Code user could not be opened, so nothing was read. Ask the user to open Home (Database) in the side menu of No Code Studio once, then retry."), ["homeDatabase"]);
    }
    if (described && described.refused === true && SCHEMA_GET_LIMITS[code]) {
      var limit = { refused: true, next: SCHEMA_GET_LIMITS[code] };
      var out = schemaGetAnswer("error", code, trimmed(error.message), limit);
      ["table", "count", "bytes", "max"].forEach(function (key) {
        if (error[key] != null) {
          out.error[key] = error[key];
        }
      });
      return out;
    }
    if (!described) {
      var engineError = apiError(response);
      return schemaGetAnswer("error", "baserow_schema_get_failed", engineError ? errorMessage(engineError) : "lib_BaseRow.formscommon_SchemaApply gave no answer: this server may need " + SCHEMA_GET_LIB + ".", { retryable: true });
    }
    var failed = schemaGetAnswer("error", code === "baserow_unreachable" ? code : "baserow_schema_get_failed", trimmed(error.message) || errorText(error) || "The schema could not be read.");
    if (described.retryable === true) {
      failed.retryable = true;
    }
    return failed;
  }

  C8O.nocodeBaserow.schemaGet = function (options) {
    var opts = options || {};
    var authentication = validateToken(opts.token);
    if (!authentication || authentication.authenticated !== true) {
      return { status: "auth_required", authentication: authentication || { authenticated: false }, bases: [] };
    }
    try {
      var request = C8O.nocodeBaserow.schemaGetInput(opts);
      if (request.status) {
        return request;
      }
      var bearer = editorBaserowBearer();
      if (!bearer.length) {
        return describeFailure({ error: { code: "baserow_account_unavailable" } });
      }
      var catalog = normalizeCatalog(readApplications());
      var resolved = schemaGetTables(catalog, request);
      if (resolved.answer) {
        return resolved.answer;
      }
      if (!resolved.tables.length) {
        return { status: "ok", bases: [], skipped: resolved.skipped, omitted: [], files: [], counts: { bases: 0, tables: 0, rows: 0 },
          notes: ["Base " + resolved.base.name + " holds no table."] };
      }
      var response = withoutLogs(function () {
        return callC8oSequence("lib_BaseRow", "formscommon_SchemaApply", {
          mode: "describe",
          options: JSON.stringify({ tables: resolved.tables, linked: request.linked, rows: request.rows, maxBytes: SCHEMA_GET_MAX_BYTES }),
          authorization: bearer
        });
      });
      var described = describeAnswer(response);
      if (!described || described.status !== "ok") {
        return describeFailure(described, response);
      }
      var asked = {};
      resolved.tables.forEach(function (table) { asked[table.id] = true; });
      var baseOfTable = {};
      catalog.tables.forEach(function (table) { baseOfTable[table.id] = table.baseId; });
      var anyLinked = false;
      var bases = ensureArray(described.bases).map(function (item) {
        var tables = ensureArray(item.tables).map(function (table) {
          var out = { id: numberOrNull(table.id), key: trimmed(table.key), path: trimmed(table.path) };
          if (!asked[out.id]) {
            out.linked = true;
            anyLinked = true;
          }
          return out;
        });
        var base = {
          baseId: tables.length && baseOfTable[tables[0].id] != null ? baseOfTable[tables[0].id] : null,
          base: trimmed(item.base),
          workspace: trimmed(item.workspace),
          schema: item.schema,
          tables: tables
        };
        if (ensureArray(item.options).length) {
          base.options = ensureArray(item.options);
        }
        return base;
      });
      var result = {
        status: "ok",
        bases: bases,
        skipped: resolved.skipped.concat(ensureArray(described.skipped)),
        omitted: ensureArray(described.omitted),
        files: ensureArray(described.files),
        counts: described.counts || {}
      };
      var notes = [];
      if (!request.linked && anyLinked) {
        notes.push("linked: false is not taken by the lib_BaseRow of this server (it needs the version after 1.2.0-beta24): the tables the asked ones link are read too, marked linked: true in tables.");
      }
      var computedLeftOut = result.omitted.filter(function (item) { return item && item.reason === "reference"; });
      if (computedLeftOut.length) {
        notes.push(computedLeftOut.length + " computed field" + (computedLeftOut.length > 1 ? "s are" : " is") + " left out of the schema (omitted, reason reference): " +
          computedLeftOut.slice(0, 10).map(function (item) {
            return trimmed(item.table) + "." + trimmed(item.field) + (trimmed(item.detail) ? " (" + trimmed(item.detail) + ")" : "");
          }).join("; ") + (computedLeftOut.length > 10 ? "; ..." : "") +
          (computedLeftOut.length > 1 ? ". They name a field this read does not carry; they are unchanged in Baserow, keep them" : ". It names a field this read does not carry; it is unchanged in Baserow, keep it") +
          " when changing these tables.");
      }
      if (notes.length) {
        result.notes = notes;
      }
      return result;
    } catch (e) {
      return schemaGetAnswer("error", "baserow_schema_get_failed", String(e && e.message ? e.message : e));
    }
  };
})();
