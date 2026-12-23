if (typeof C8O === "undefined") {
  var C8O = {};
}

if (!C8O.util || typeof C8O.util.toTrimmedString !== "function") {
  include("js/util.js");
}

if (typeof C8O.dbo === "undefined" || typeof C8O.dbo.batchUnwrapValue !== "function") {
  include("js/databaseobject_batch.js");
}

if (typeof C8O.retiredToolRefusal !== "function") {
  include("js/retired_tools.js");
}

if (typeof C8O.editProfile === "undefined") {
  include("js/edit_profile.js");
}

(function () {
  C8O.mcp = C8O.mcp || {};

  function nowMillis() {
    return java.lang.System.currentTimeMillis();
  }

  function asTrimmed(value) {
    if (C8O.util && typeof C8O.util.toTrimmedString === "function") {
      return C8O.util.toTrimmedString(value);
    }
    return value == null ? "" : String(value).trim();
  }

  function safeString(value) {
    if (value === null || value === undefined) {
      return "";
    }
    return String(value);
  }

  function isPlainObject(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    return Object.prototype.toString.call(value) === "[object Object]";
  }

  function unwrapValue(value) {
    if (typeof C8O.dbo !== "undefined" && typeof C8O.dbo.batchUnwrapValue === "function") {
      return C8O.dbo.batchUnwrapValue(value);
    }
    return value;
  }

  function toArrayValue(value) {
    var current = unwrapValue(value);
    if (current == null) {
      return null;
    }
    if (Array.isArray(current)) {
      return current;
    }
    if (
      typeof current !== "string" &&
      typeof current.length === "number" &&
      !(typeof current.charAt === "function" && typeof current.substring === "function")
    ) {
      var outByLength = [];
      for (var i = 0; i < current.length; i++) {
        outByLength.push(unwrapValue(current[i]));
      }
      return outByLength;
    }
    if (typeof current.size === "function" && typeof current.get === "function") {
      var outBySize = [];
      var size = 0;
      try {
        size = current.size();
      } catch (_ignoreSize) {
        size = 0;
      }
      for (var j = 0; j < size; j++) {
        outBySize.push(unwrapValue(current.get(j)));
      }
      return outBySize;
    }
    return null;
  }

  function parseJsonMaybe(value, label, errors, expectedType) {
    var raw = unwrapValue(value);
    if (raw === null || raw === undefined) {
      return null;
    }
    if (expectedType === "array") {
      var asArray = toArrayValue(raw);
      if (asArray != null) {
        return asArray;
      }
    }
    if (expectedType === "object" && isPlainObject(raw)) {
      return raw;
    }
    if (typeof raw === "string") {
      var text = asTrimmed(raw);
      if (!text.length) {
        return null;
      }
      try {
        var parsed = JSON.parse(text);
        if (expectedType === "array" && !Array.isArray(parsed)) {
          if (errors && errors.push) {
            errors.push({ code: "validation_error", message: label + " must be a JSON array." });
          }
          return null;
        }
        if (expectedType === "object" && !isPlainObject(parsed)) {
          if (errors && errors.push) {
            errors.push({ code: "validation_error", message: label + " must be a JSON object." });
          }
          return null;
        }
        return parsed;
      } catch (parseError) {
        if (errors && errors.push) {
          errors.push({ code: "validation_error", message: label + " JSON parse error: " + String(parseError) });
        }
        return null;
      }
    }
    var fallbackText = asTrimmed(String(raw));
    if (fallbackText.length && fallbackText !== "[object Object]") {
      return parseJsonMaybe(fallbackText, label, errors, expectedType);
    }
    return null;
  }

  function parseCallsInput(rawCalls, errors) {
    var input = unwrapValue(rawCalls);
    if (input == null) {
      return [];
    }
    var asArray = toArrayValue(input);
    if (asArray != null) {
      return asArray;
    }
    var parsedArray = parseJsonMaybe(input, "calls", errors, "array");
    if (parsedArray) {
      return parsedArray;
    }
    if (errors && errors.push) {
      errors.push({ code: "validation_error", message: "calls must be a JSON array." });
    }
    return [];
  }

  var CALLS_FILE_MAX_BYTES = 10 * 1024 * 1024;

  // Lets an agent pass a batch generated on disk instead of re-typing it as tool arguments.
  // Only .json files under the projects workspace are read, and their content is never echoed.
  function readCallsFile(rawPath, errors) {
    var File = Packages.java.io.File;
    var pathText = asTrimmed(rawPath);
    var root = new File(String(Packages.com.twinsoft.convertigo.engine.Engine.PROJECTS_PATH)).getCanonicalFile();
    var file = new File(pathText);
    if (!file.isAbsolute()) {
      file = new File(root, pathText);
    }
    file = file.getCanonicalFile();
    var fail = function (message) {
      errors.push({ code: "validation_error", message: message });
      return [];
    };
    // The temporary folder of a conversation (<workspace>/.agent-tmp/<conversation>, the Bridge names it at each turn) is
    // outside the projects workspace when the projects are in <workspace>/projects (Electron Studio, servers).
    var agentTmp = new File(String(Packages.com.twinsoft.convertigo.engine.Engine.USER_WORKSPACE_PATH), ".agent-tmp").getCanonicalFile();
    if (!file.toPath().startsWith(root.toPath()) && !file.toPath().startsWith(agentTmp.toPath())) {
      return fail("callsFile must be inside the projects workspace " + root.getPath() + " or the temporary folder of the conversation, under " +
        agentTmp.getPath() + ".");
    }
    if (!/\.json$/i.test(String(file.getName()))) {
      return fail("callsFile must be a .json file.");
    }
    if (!file.isFile()) {
      return fail("callsFile not found: " + file.getPath());
    }
    if (file.length() > CALLS_FILE_MAX_BYTES) {
      return fail("callsFile is larger than 10 MB.");
    }
    var text = String(new java.lang.String(Packages.java.nio.file.Files.readAllBytes(file.toPath()), "UTF-8"));
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_invalidJson) {
      return fail("callsFile is not valid JSON.");
    }
    if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.calls)) {
      parsed = parsed.calls;
    }
    if (!Array.isArray(parsed)) {
      return fail("callsFile must contain a JSON array of calls or an object with a calls array.");
    }
    return parsed;
  }

  function normalizeOnError(rawOnError) {
    var text = asTrimmed(rawOnError).toLowerCase();
    return text === "continue" ? "continue" : "stop";
  }

  function normalizeResponseDetail(rawDetail) {
    return asTrimmed(rawDetail).toLowerCase() === "full" ? "full" : "compact";
  }

  function isRevealSequence(sequenceName) {
    return sequenceName === "tools_databaseobject_tree_apply" ||
      sequenceName === "tools_mobile_builder_open" ||
      sequenceName === "tools_nocode_form_create" ||
      sequenceName === "tools_nocode_form_edit" ||
      sequenceName === "tools_nocode_form_update";
  }

  function isExperimentalSequence(sequenceName) {
    return sequenceName === "tools_palette_list" ||
      sequenceName === "tools_palette_describe" ||
      sequenceName === "tools_databaseobject_schema";
  }

  function parseResumeFrom(rawValue) {
    if (rawValue === null || rawValue === undefined) {
      return 0;
    }
    try {
      var parsed = parseInt(String(rawValue), 10);
      return isNaN(parsed) || parsed < 0 ? 0 : parsed;
    } catch (_ignore) {
      return 0;
    }
  }

  function sanitizeToken(value, replaceWithUnderscore) {
    var token = String(value || "").toLowerCase();
    if (replaceWithUnderscore) {
      token = token.replace(/[^a-z0-9]+/g, "_");
    } else {
      token = token.replace(/[^a-z0-9-]+/g, "-");
    }
    token = token.replace(/[_-]{2,}/g, function (match) {
      return match.charAt(0);
    });
    token = token.replace(/^[-_]+|[-_]+$/g, "");
    return token;
  }

  function mapToolToSequence(rawToolName) {
    var toolName = asTrimmed(rawToolName);
    if (!toolName.length) {
      throw new Error("tool is required");
    }
    var targetSequence = "";
    if (toolName.indexOf(".") !== -1) {
      var dotParts = toolName.split(".");
      if (dotParts.length < 2) {
        throw new Error("Invalid tool identifier: " + toolName);
      }
      var cat = sanitizeToken(dotParts[0], true);
      var actionTokens = [];
      for (var di = 1; di < dotParts.length; di++) {
        var clean = sanitizeToken(dotParts[di], true);
        if (clean.length) {
          actionTokens.push(clean);
        }
      }
      if (!cat.length || actionTokens.length === 0) {
        throw new Error("Invalid tool identifier: " + toolName);
      }
      targetSequence = "tools_" + cat + "_" + actionTokens.join("_");
    } else {
      var slug = sanitizeToken(toolName, false);
      var parts = slug.split("-");
      if (parts.length < 2) {
        parts = sanitizeToken(toolName, true).split("_");
      }
      if (parts.length < 2) {
        throw new Error("Invalid tool identifier: " + toolName);
      }
      var catSlug = sanitizeToken(parts.shift(), true);
      var actionSlug = sanitizeToken(parts.join("-"), true);
      if (!catSlug.length || !actionSlug.length) {
        throw new Error("Invalid tool identifier: " + toolName);
      }
      targetSequence = "tools_" + catSlug + "_" + actionSlug;
    }
    // Former tool names, as in the MCP router: facade-create became business-sequence-create.
    if (targetSequence === "tools_facade_create") {
      targetSequence = "tools_business_sequence_create";
    }
    return targetSequence;
  }

  function resolveSequence(sequenceName) {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName("lib_ConvertigoMCP");
    if (!project) {
      throw new Error("Project lib_ConvertigoMCP is not available.");
    }
    try {
      return project.getSequenceByName(sequenceName);
    } catch (_missingSequence) {
      // The engine throws for an unknown name: the caller reports it as an unknown tool.
      return null;
    }
  }

  // Checks a call's arguments against the tool's declared variables before running it: a misnamed
  // argument is otherwise dropped silently. Common misnamings (target for qname, newName for name)
  // are renamed when the tool only declares the other one, with a warning.
  // The aliases a tool's input schema declares ("Alias of <field>.", js/schema_overrides.js), mapped as the router maps them
  // for a direct call: through batch-call they reached the tool under their own name, and it ran without them.
  function schemaAliases(sequenceName) {
    try {
      if (typeof C8O.schemaOverrides === "undefined" || typeof C8O.schemaOverrides.applyInput !== "function") {
        include("js/schema_overrides.js");
      }
      var schema = C8O.schemaOverrides.applyInput(sequenceName, { type: "object", properties: {} }, null);
      var properties = schema && schema.properties ? schema.properties : {};
      var out = {};
      Object.keys(properties).forEach(function (name) {
        var match = /^Alias of ([A-Za-z_]\w*)\./.exec(String(properties[name] && properties[name].description || ""));
        if (match) {
          out[name] = match[1];
        }
      });
      return out;
    } catch (_noSchema) {
      return {};
    }
  }

  function checkCallArguments(requestable, toolName, args, report, givenKeys) {
    if (!requestable || !args || typeof args !== "object" || Array.isArray(args)) {
      return;
    }
    var declared = {};
    var names = [];
    try {
      var variables = requestable.getVariablesList();
      for (var vi = 0; vi < variables.size(); vi++) {
        var variable = variables.get(vi);
        var vname = String(variable.getName());
        declared[vname] = true;
        if (vname.indexOf("__") !== 0) {
          names.push(vname);
        }
      }
    } catch (_ignoreVariables) {
      return;
    }
    var declaredAliases = schemaAliases(String(requestable.getName()));
    Object.keys(declaredAliases).forEach(function (alias) {
      var field = declaredAliases[alias];
      if (args[alias] === undefined || declared[alias] || !declared[field]) {
        return;
      }
      var fieldText = args[field] === undefined || args[field] === null ? "" : String(args[field]).trim();
      var aliasText = String(args[alias] === null ? "" : args[alias]).trim();
      if (!fieldText.length || (aliasText.length > fieldText.length && aliasText.indexOf(fieldText + ".") === 0)) {
        // the deeper of a project and a QName inside it is kept
        args[field] = args[alias];
      } else if (fieldText.indexOf(aliasText + ".") === 0) {
        // the field already holds a QName inside the project the alias names
      } else if (JSON.stringify(args[field]) !== JSON.stringify(args[alias])) {
        report.warnings.push(toolName + ": " + alias + " is an alias of " + field + " and both were given with different values: " +
          field + " was kept.");
      }
      delete args[alias];
    });
    var aliases = { target: "qname", qname: "target", newName: "name", name: "newName" };
    var keys = Object.keys(args);
    for (var ki = 0; ki < keys.length; ki++) {
      var key = keys[ki];
      var wanted = aliases[key];
      if (!declared[key] && wanted && declared[wanted] && args[wanted] === undefined) {
        args[wanted] = args[key];
        delete args[key];
        report.warnings.push(toolName + " takes " + wanted + ", not " + key + ": the value was passed as " + wanted + ".");
      }
    }
    // Only the caller's own arguments: batch-call adds finalize flags of its own.
    var unknown = [];
    keys = givenKeys || [];
    for (var ui = 0; ui < keys.length; ui++) {
      if (args[keys[ui]] !== undefined && !declared[keys[ui]] && keys[ui].indexOf("__") !== 0) {
        unknown.push(keys[ui]);
      }
    }
    if (unknown.length) {
      report.warnings.push(toolName + " ignores " + unknown.join(", ") + " (it accepts: " + names.join(", ") + ").");
    }
  }

  // Tool names of the same family (scheduler-list, scheduler-apply for scheduler-remove).
  function sameFamilyTools(sequenceName) {
    var family = String(sequenceName).replace(/^tools_/, "").split("_")[0];
    var names = [];
    try {
      var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
      var sequences = Engine.theApp.databaseObjectsManager.getOriginalProjectByName("lib_ConvertigoMCP").getSequencesList();
      for (var i = 0; i < sequences.size(); i++) {
        var name = String(sequences.get(i).getName());
        if (name.indexOf("tools_" + family + "_") === 0) {
          names.push(name.substring(6).replace(/_/g, "-"));
        }
      }
    } catch (_ignoreList) {}
    return names;
  }

  function toRequestValue(value) {
    var current = unwrapValue(value);
    if (current === null || current === undefined) {
      return null;
    }
    if (typeof current === "string") {
      return current;
    }
    if (typeof current === "number" || typeof current === "boolean") {
      return String(current);
    }
    try {
      return JSON.stringify(current);
    } catch (_ignore) {
      return String(current);
    }
  }

  function extractPayloadFromDocument(document) {
    if (!document) {
      return null;
    }
    var root = null;
    try {
      root = document.getDocumentElement ? document.getDocumentElement() : document;
    } catch (_ignoreRoot) {
      root = null;
    }
    if (!root) {
      return null;
    }

    var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
    var asJson = null;
    try {
      asJson = JSON.parse(String(XMLUtils.XmlToJson(root, true, true)));
    } catch (jsonError) {
      throw new Error("Unable to parse internal response XML: " + String(jsonError));
    }

    var node = asJson && asJson.document ? asJson.document : asJson;
    if (node == null) {
      return null;
    }
    if (node.result !== undefined) {
      return node.result;
    }
    return node;
  }

  function internalCallSequence(sequenceName, argsMap) {
    var InternalRequester = Packages.com.twinsoft.convertigo.engine.requesters.InternalRequester;
    var HashMap = Packages.java.util.HashMap;

    var request = new HashMap();
    request.put("__project", "lib_ConvertigoMCP");
    request.put("__sequence", sequenceName);

    var keys = Object.keys(argsMap || {});
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (!Object.prototype.hasOwnProperty.call(argsMap, key)) {
        continue;
      }
      var requestValue = toRequestValue(argsMap[key]);
      if (requestValue === null) {
        continue;
      }
      request.put(String(key), String(requestValue));
    }

    var requester = null;
    try {
      requester = new InternalRequester(request, context.httpServletRequest);
    } catch (_ignoreHttpRequest) {
      requester = new InternalRequester(request);
    }
    var response = requester.processRequest();
    return extractPayloadFromDocument(response);
  }

  function deepClone(value) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_ignoreClone) {
      return value;
    }
  }

  // project-changes lists the writes of a conversation (js/write_journal.js). The batch records each call that did not
  // fail with the whole answer of its tool: the compact answer of the batch keeps only a slot for a clean mutation, and
  // the endpoint records nothing for batch-call itself. Never fails the call.
  function journalInnerCall(sequenceName, payload, callArguments) {
    try {
      if (typeof C8O.writeJournal === "undefined" || typeof C8O.writeJournal.recordCall !== "function") {
        include("js/write_journal.js");
      }
      C8O.writeJournal.recordCall(context, sequenceName, payload, callArguments, { via: "batch-call" });
    } catch (_ignoreJournal) {}
    // a page copied inside a batch records the zones of its model too (js/model_zones.js)
    if (sequenceName === "tools_databaseobject_copy") {
      try {
        if (typeof C8O.modelZones === "undefined" || typeof C8O.modelZones.afterCopy !== "function") {
          include("js/model_zones.js");
        }
        C8O.modelZones.afterCopy(context, payload);
      } catch (_ignoreZones) {}
    }
  }

  function isMutationSequence(sequenceName) {
    if (!sequenceName || !sequenceName.length) {
      return false;
    }
    return (
      sequenceName === "tools_databaseobject_delete" ||
      sequenceName === "tools_databaseobject_move" ||
      sequenceName === "tools_databaseobject_rename" ||
      sequenceName === "tools_databaseobject_tree_apply"
    );
  }

  function optimizeMutationArgs(sequenceName, argsMap) {
    var optimized = deepClone(argsMap || {});
    if (!isPlainObject(optimized)) {
      optimized = {};
    }

    // Defer persistence/refresh to a single post-batch finalization.
    optimized.autoSave = false;
    optimized.triggerMobileBuilder = false;
    if (sequenceName === "tools_databaseobject_delete" ||
        sequenceName === "tools_databaseobject_move" ||
        sequenceName === "tools_databaseobject_rename" ||
        sequenceName === "tools_databaseobject_tree_apply") {
      optimized.refresh = false;
    }
    return optimized;
  }

  function addUnique(list, set, value) {
    var text = asTrimmed(value);
    if (!text.length || set[text]) {
      return;
    }
    set[text] = true;
    list.push(text);
  }

  function collectTouchedQNamesFromPayload(payload, touchedList, touchedSet) {
    if (payload == null) {
      return;
    }
    if (Array.isArray(payload.touchedQNames)) {
      for (var t = 0; t < payload.touchedQNames.length; t++) {
        addUnique(touchedList, touchedSet, payload.touchedQNames[t]);
      }
    }
    addUnique(touchedList, touchedSet, payload.targetQName);
    addUnique(touchedList, touchedSet, payload.qname);
    addUnique(touchedList, touchedSet, payload.parentQName);
    addUnique(touchedList, touchedSet, payload.newQName);
    addUnique(touchedList, touchedSet, payload.fromParent);
    addUnique(touchedList, touchedSet, payload.toParent);

    var operations = payload.operations;
    if (!Array.isArray(operations)) {
      return;
    }
    for (var i = 0; i < operations.length; i++) {
      var op = operations[i];
      if (!op || !Array.isArray(op.applied)) {
        continue;
      }
      for (var a = 0; a < op.applied.length; a++) {
        var applied = op.applied[a];
        if (!applied) {
          continue;
        }
        addUnique(touchedList, touchedSet, applied.qname);
        addUnique(touchedList, touchedSet, applied.parentQName);
      }
    }
  }

  // Keeps only the QNames that are not below another touched QName: creating a sequence
  // and its 30 steps yields the sequence QName alone.
  function rootQNames(qnames) {
    var list = Array.isArray(qnames) ? qnames : [];
    var sorted = [];
    for (var i = 0; i < list.length; i++) {
      var text = asTrimmed(list[i]);
      if (text.length) {
        sorted.push(text);
      }
    }
    sorted.sort();
    var roots = [];
    for (var j = 0; j < sorted.length; j++) {
      var candidate = sorted[j];
      var last = roots.length ? roots[roots.length - 1] : null;
      if (last !== null && (candidate === last || candidate.indexOf(last + ".") === 0)) {
        continue;
      }
      roots.push(candidate);
    }
    return roots;
  }

  function compactMutationPayload(payload) {
    if (!payload || typeof payload !== "object") {
      return payload;
    }
    var compact = {};
    var keys = [
      "status", "message", "targetQName", "qname", "parentQName", "newQName",
      "summary", "notes", "warnings", "errors"
    ];
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (payload[key] !== undefined) {
        compact[key] = payload[key];
      }
    }
    if (Array.isArray(payload.touchedQNames)) {
      compact.touchedCount = payload.touchedQNames.length;
      compact.touchedRoots = rootQNames(payload.touchedQNames);
    }
    if (payload.stop) {
      compact.stop = payload.stop;
    }
    var operationErrors = [];
    var ops = Array.isArray(payload.operations) ? payload.operations : [];
    for (var oi = 0; oi < ops.length; oi++) {
      var opErrors = ops[oi] && Array.isArray(ops[oi].errors) ? ops[oi].errors : [];
      for (var ei = 0; ei < opErrors.length; ei++) {
        operationErrors.push(opErrors[ei]);
      }
    }
    if (operationErrors.length && !(Array.isArray(compact.errors) && compact.errors.length)) {
      compact.errors = operationErrors;
    }
    return compact;
  }

  // In compact mode the full touched list, saveResults and mobileBuilder are already
  // summarized or present at the top level: keep the finalize block to counts and roots.
  function outputMutationFinalize(mutationFinalize, responseDetail) {
    if (responseDetail === "full") {
      return mutationFinalize;
    }
    var compact = {};
    var keys = Object.keys(mutationFinalize);
    for (var i = 0; i < keys.length; i++) {
      compact[keys[i]] = mutationFinalize[keys[i]];
    }
    compact.touchedCount = mutationFinalize.touchedQNames.length;
    compact.touchedRoots = rootQNames(mutationFinalize.touchedQNames);
    compact.touchedQNames = [];
    compact.mobileBuilder = [];
    compact.saveResults = [];
    return compact;
  }

  // The generators answer with their whole contract (inputs, logic signature, error codes, next step): 23
  // business-sequence-create calls in one batch made about 10 000 tokens (run 8g). Compact keeps what a batch
  // needs to go on; responseDetail:"full" or a single call of the tool gives the rest.
  var GENERATOR_SEQUENCES = { tools_business_sequence_create: true, tools_sql_transaction_create: true, tools_ngx_page_create: true,
    tools_ngx_theme_apply: true };

  function compactGeneratorPayload(payload) {
    if (!payload || typeof payload !== "object") {
      return payload;
    }
    var compact = {};
    ["status", "sequence", "qname", "requestable", "page", "segment", "created", "style", "theme", "preset", "mode", "badgeColors", "bindings", "warnings", "errors"].forEach(function (key) {
      if (payload[key] !== undefined) {
        compact[key] = payload[key];
      }
    });
    if (Array.isArray(payload.transactions)) {
      compact.transactions = payload.transactions.map(function (t) {
        return { qname: t.qname, requestable: t.requestable, status: t.status, variables: t.variables };
      });
    }
    if (Array.isArray(payload.transactionsCreated) && payload.transactionsCreated.length) {
      compact.transactionsCreated = payload.transactionsCreated.map(function (t) { return t.qname; });
    }
    if (payload.contract && Array.isArray(payload.contract.inputs)) {
      compact.inputs = payload.contract.inputs;
    }
    return compact;
  }

  function outputPayload(sequenceName, payload, responseDetail) {
    if (responseDetail === "full") {
      return payload;
    }
    if (GENERATOR_SEQUENCES[sequenceName]) {
      return compactGeneratorPayload(payload);
    }
    if (!isMutationSequence(sequenceName)) {
      return payload;
    }
    return compactMutationPayload(payload);
  }

  function isAutoCallId(callId) {
    return /^call_\d+$/.test(asTrimmed(callId));
  }

  function isCleanMutation(report) {
    if (!report || !isMutationSequence(report.sequence) || report.status !== "applied") {
      return false;
    }
    var payload = report.payload || {};
    var count = function (list) { return Array.isArray(list) ? list.length : 0; };
    return count(report.warnings) + count(report.errors) + count(payload.warnings) + count(payload.errors) === 0;
  }

  function outputReports(reports, responseDetail) {
    if (responseDetail === "full") {
      return reports;
    }
    var compactReports = [];
    // 40 reads in one call answered 32 000 characters (preflight checks): past about 10 000 characters of reports
    // indented by 2 (Vibe weighs a script's return that way against its 16 000), a report keeps its status and says how
    // much of its payload it left out. A first payload larger than that comes in pages (js/mcp_answer_pages.js).
    var payloadChars = 0;
    var omittedNoted = false;
    for (var i = 0; i < reports.length; i++) {
      var report = reports[i] || {};
      // A clean mutation is already counted in summary and mutationFinalize: keep only its slot.
      if (isCleanMutation(report)) {
        var slot = { index: report.index, tool: report.tool, status: report.status };
        if (!isAutoCallId(report.callId)) {
          slot.callId = report.callId;
        }
        compactReports.push(slot);
        continue;
      }
      // Compact: the tool names the call (sequence is its implementation), and empty lists are left out.
      var compact = {
        index: report.index,
        callId: report.callId,
        tool: report.tool,
        status: report.status
      };
      if (!report.tool) {
        compact.sequence = report.sequence;
      }
      if (report.warnings && report.warnings.length) {
        compact.warnings = report.warnings;
      }
      if (report.errors && report.errors.length) {
        compact.errors = report.errors;
      }
      if (report.phase !== undefined) {
        compact.phase = report.phase;
      }
      if (report.optimizedMutation === true) {
        compact.optimizedMutation = true;
      }
      if (report.payload !== undefined) {
        var payloadOut = outputPayload(report.sequence, report.payload, responseDetail);
        var payloadSize = 0;
        try {
          payloadSize = JSON.stringify(payloadOut, null, 2).length;
        } catch (_noSize) {}
        if (payloadChars > 0 && payloadChars + payloadSize > 10000) {
          compact.payloadOmitted = omittedNoted
            ? { characters: payloadSize }
            : { characters: payloadSize, reason: "The answer reached about 10 000 characters: call these tools alone, or batch fewer calls." };
          omittedNoted = true;
        } else {
          compact.payload = payloadOut;
          payloadChars += payloadSize;
        }
      }
      compactReports.push(compact);
      try {
        payloadChars += JSON.stringify(compact, null, 2).length - (compact.payload !== undefined ? JSON.stringify(compact.payload, null, 2).length : 0);
      } catch (_noReportSize) {}
    }
    return compactReports;
  }

  function outputRefs(refs, reports, responseDetail) {
    if (responseDetail === "full") {
      return refs;
    }
    var reportsById = {};
    for (var i = 0; i < reports.length; i++) {
      var report = reports[i] || {};
      reportsById[report.callId] = report;
    }
    var compactRefs = {};
    var ids = Object.keys(refs);
    for (var j = 0; j < ids.length; j++) {
      var id = ids[j];
      if (isAutoCallId(id)) {
        continue;
      }
      var matchingReport = reportsById[id] || {};
      var referencedPayload = refs[id] || {};
      compactRefs[id] = {
        callIndex: matchingReport.index,
        status: matchingReport.status || classifyPayloadStatus(referencedPayload)
      };
      if (referencedPayload.targetQName !== undefined) {
        compactRefs[id].targetQName = referencedPayload.targetQName;
      } else if (referencedPayload.qname !== undefined) {
        compactRefs[id].qname = referencedPayload.qname;
      }
    }
    return compactRefs;
  }

  function registerRef(refs, callId, payload) {
    var id = asTrimmed(callId);
    if (!id.length) {
      return;
    }
    refs[id] = payload === undefined ? null : payload;
  }

  function resolveRefToken(refs, token) {
    var text = asTrimmed(token);
    if (!text.length) {
      throw new Error("Empty $ref token.");
    }

    var dot = text.indexOf(".");
    var refId = dot >= 0 ? text.substring(0, dot) : text;
    var path = dot >= 0 ? text.substring(dot + 1) : "";

    if (!Object.prototype.hasOwnProperty.call(refs, refId)) {
      throw new Error("Unknown $ref id: " + refId);
    }

    var value = refs[refId];
    if (!path.length) {
      return value;
    }

    var segments = path.split(".");
    for (var i = 0; i < segments.length; i++) {
      var segment = segments[i];
      if (value == null) {
        throw new Error("Unknown $ref path: " + text);
      }
      if (Array.isArray(value)) {
        var index = parseInt(segment, 10);
        if (isNaN(index) || index < 0 || index >= value.length) {
          throw new Error("Unknown $ref path: " + text);
        }
        value = value[index];
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(value, segment)) {
        throw new Error("Unknown $ref path: " + text);
      }
      value = value[segment];
    }
    return value;
  }

  function ensureSupportedRefStringSyntax(value) {
    if (typeof value !== "string") {
      return;
    }
    var text = String(value);
    var trimmed = text.trim();
    if (/^\$\{\{[^}]+\}\}$/.test(trimmed)) {
      throw new Error("Unsupported reference syntax '${{...}}'. Use object form {\"$ref\":\"<callId>.<path>\"}.");
    }
  }

  function resolveRefsInValue(refs, value) {
    if (value === null || value === undefined) {
      return value;
    }
    ensureSupportedRefStringSyntax(value);
    // String form "$ref:<callId>.<path>", accepted like the object form {"$ref":"<callId>.<path>"}.
    if (typeof value === "string" && value.indexOf("$ref:") === 0) {
      return resolveRefToken(refs, value.substring(5));
    }
    if (Array.isArray(value)) {
      var arr = [];
      for (var i = 0; i < value.length; i++) {
        arr.push(resolveRefsInValue(refs, value[i]));
      }
      return arr;
    }
    if (isPlainObject(value)) {
      if (value.$ref !== undefined) {
        return resolveRefToken(refs, value.$ref);
      }
      var out = {};
      var keys = Object.keys(value);
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        out[key] = resolveRefsInValue(refs, value[key]);
      }
      return out;
    }
    return value;
  }

  function classifyPayloadStatus(payload) {
    if (!payload || typeof payload !== "object") {
      return "applied";
    }

    if (payload.error !== undefined && payload.error !== null) {
      if (typeof payload.error === "string") {
        if (asTrimmed(payload.error).length > 0) {
          return "failed";
        }
      } else {
        return "failed";
      }
    }

    var statusText = asTrimmed(payload.status).toLowerCase();
    if (statusText === "failed" || statusText === "error") {
      return "failed";
    }
    if (statusText === "partial" || statusText === "warning" || statusText === "warn") {
      return "partial";
    }

    if (payload.success === false || payload.ok === false) {
      return "failed";
    }

    return "applied";
  }

  function extractPayloadFailureMessage(payload) {
    if (payload == null) {
      return "Call failed (empty payload).";
    }
    if (payload.error) {
      if (typeof payload.error === "string") {
        return payload.error;
      }
      // A script error in the callee arrives as the engine's generic "An exception occured while
      // executing step"; the real message is in details, in one of the three shapes of the engine
      // (a thrown error, a runtime error such as a TypeError, an evaluation error).
      // Any other failure of a step: the step and the cause its error document holds, as requestable-execute gives
      // them (js/requestable_failure.js messageOf).
      var details = payload.error.details ? String(payload.error.details) : "";
      try {
        if (typeof C8O.requestableFailure === "undefined" || typeof C8O.requestableFailure.messageOf !== "function") {
          include("js/requestable_failure.js");
        }
        var explained = C8O.requestableFailure.scriptError(details) || C8O.requestableFailure.GENERIC.test(String(payload.error.message || ""))
          ? C8O.requestableFailure.messageOf(payload.error) : "";
        if (explained) {
          return explained;
        }
      } catch (_ignoreScriptError) {}
      if (payload.error.message) {
        return String(payload.error.message) + (details.length ? ": " + details.split("\n")[0] : "");
      }
      return safeString(payload.error);
    }
    // A failed tree-apply reports the real cause in stop/operations, not in message.
    if (payload.stop && payload.stop.message) {
      return String(payload.stop.message);
    }
    if (payload.message) {
      return String(payload.message);
    }
    return "Call failed.";
  }

  // A requestable-execute call whose run answered an error: {requestable, cause} (cause on one line, without the values
  // it may quote), else null. Only requestable-execute: other tools put their failure in their own status.
  function requestableRunFailure(sequenceName, payload) {
    if (sequenceName !== "tools_requestable_execute" || !payload || typeof payload !== "object") {
      return null;
    }
    var run = payload.result && typeof payload.result === "object" ? payload.result : payload;
    var statusText = asTrimmed(run.status).toLowerCase();
    var error = run.error && typeof run.error === "object" ? run.error : null;
    if (statusText !== "error" && statusText !== "failed" && !error) {
      return null;
    }
    var cause = "";
    try {
      if (typeof C8O.requestableFailure === "undefined" || typeof C8O.requestableFailure.messageOf !== "function") {
        include("js/requestable_failure.js");
      }
      cause = error ? String(C8O.requestableFailure.messageOf(error)) : "";
    } catch (_noExplain) {
      cause = error && error.message ? String(error.message) : "";
    }
    cause = firstLineCause(cause || "the run answered " + (statusText || "an error"));
    return { requestable: asTrimmed(run.requestable) || "the requestable", cause: cause.length > 220 ? cause.substring(0, 217) + "..." : cause };
  }

  // The cause of the stop line, on one line and without the values it may quote (js/requestable_failure.js).
  function firstLineCause(message) {
    var line = String(message).replace(/\s*\n[\s\S]*$/, "").replace(/\.$/, "");
    try {
      if (typeof C8O.requestableFailure === "undefined" || typeof C8O.requestableFailure.withoutValues !== "function") {
        include("js/requestable_failure.js");
      }
      return C8O.requestableFailure.withoutValues(line);
    } catch (_noRedaction) {
      return line.replace(/ in statement \[[\s\S]*$/, "").replace(/(["'])[^"'\n]*\1/g, "$1…$1");
    }
  }

  function normalizeCallItem(rawItem) {
    var item = unwrapValue(rawItem);
    if (!isPlainObject(item)) {
      throw new Error("Each call entry must be an object.");
    }

    var tool = asTrimmed(item.tool || item.name);
    if (!tool.length) {
      throw new Error("call.tool is required.");
    }

    var args = item.arguments;
    if (args === undefined || args === null) {
      args = item.args;
    }
    if (args === undefined || args === null) {
      args = {};
    }
    if (typeof args === "string") {
      var parsedArgs = parseJsonMaybe(args, "call.arguments", null, "object");
      if (parsedArgs) {
        args = parsedArgs;
      }
    }
    if (!isPlainObject(args)) {
      throw new Error("call.arguments must be a JSON object.");
    }

    return {
      id: asTrimmed(item.id || item.callId || item.opId),
      tool: tool,
      arguments: args
    };
  }

  // About 40 s per batch-call. The hosts end a tool call at about 60 s, and a batch chained its calls with no bound of its
  // own: each lock wait was bounded (30 s for a write, 120 s for a requestable-execute in a Studio) but not their sum, so
  // a batch ran 66 s and the client ended it as mcp_timeout without a word on what ran (feedback group de16fa01). Once
  // the budget is spent the batch starts no other call: the calls left answer not_run, nothing of them changed, and
  // resume.fromOpIndex is the resumeFrom of the same calls sent again. The calls of the batch see its deadline on the
  // HTTP request they share, and their lock waits stop there (C8O.util.batchBoundedWait). The deferred finalize (refresh,
  // save, build) still runs whole after the last call: what ran is saved.
  C8O.mcp.BATCH_TIME_BUDGET_MS = 40000;

  function batchRequest() {
    try {
      return typeof context !== "undefined" && context != null ? context.httpServletRequest : null;
    } catch (_noRequest) {
      return null;
    }
  }

  function setBatchDeadline(deadline) {
    try {
      var request = batchRequest();
      if (request != null) {
        request.setAttribute(C8O.util.BATCH_DEADLINE_ATTRIBUTE, String(deadline));
        return true;
      }
    } catch (_ignoreDeadline) {}
    return false;
  }

  function clearBatchDeadline() {
    try {
      var request = batchRequest();
      if (request != null) {
        request.removeAttribute(C8O.util.BATCH_DEADLINE_ATTRIBUTE);
      }
    } catch (_ignoreClear) {}
  }

  // A call of the batch that failed because its lock wait reached the batch's deadline: it changed nothing.
  function isBudgetCutWait(message) {
    return String(message || "").indexOf(C8O.util.BATCH_WAIT_CUT) >= 0;
  }

  function budgetStopOf(index, rawCall, reportForIndex) {
    var tool = reportForIndex && reportForIndex.tool ? reportForIndex.tool : "";
    var opId = reportForIndex && reportForIndex.callId ? reportForIndex.callId : "call_" + index;
    if (!tool.length || !reportForIndex) {
      try {
        var normalizedLeft = normalizeCallItem(rawCall);
        tool = normalizedLeft.tool;
        if (normalizedLeft.id.length) {
          opId = normalizedLeft.id;
        }
      } catch (_unreadableLeft) {}
    }
    return {
      opIndex: index,
      opId: opId,
      type: tool,
      phase: "time_budget",
      code: "time_budget",
      message: "The batch stopped starting calls after its time budget of " + Math.round(C8O.mcp.BATCH_TIME_BUDGET_MS / 1000) +
        " s, so the client does not end it: call " + index + " (" + (tool || "?") + ") and the calls after it did not run and " +
        "changed nothing. Send the same calls again with resumeFrom: " + index + " (the calls before it are skipped)."
    };
  }

  C8O.mcp.batchCall = function (args) {
    var params = args || {};
    var startedAt = nowMillis();

    var errors = [];
    var calls = parseCallsInput(params.calls, errors);
    var callsFile = asTrimmed(unwrapValue(params.callsFile));
    if (callsFile.length) {
      if (calls.length) {
        errors.push({ code: "validation_error", message: "Pass either calls or callsFile, not both." });
        calls = [];
      } else {
        calls = readCallsFile(callsFile, errors);
      }
    }
    var onError = normalizeOnError(params.onError);
    var responseDetail = normalizeResponseDetail(params.responseDetail);
    var resumeFrom = parseResumeFrom(params.resumeFrom);
    var optimizeMutations = true;
    if (params.optimizeMutations !== undefined) {
      optimizeMutations = C8O.util.toBoolean(params.optimizeMutations, true) === true;
    }
    var revealRequested = C8O.util.toBoolean(params.reveal, false) === true;
    var showExperimental = C8O.util.toBoolean(params.showExperimental, false) === true;

    var executionId = asTrimmed(params.executionId);
    if (!executionId.length) {
      executionId = "batch-" + String(startedAt);
    }

    var reports = [];
    var refs = {};
    var failedCallIds = [];
    var mutationTouchedQNames = [];
    var mutationTouchedQNameSet = {};
    var optimizedMutationCalls = 0;

    // The first errors of the calls that ended partial, for the message: a long answer is paged, and its calls (where these
    // errors sit) come after the first page; an agent read "partial" and missed that the sources of its checks were
    // refused (measured run, 17/11).
    var partialErrors = [];
    // requestable-execute answers a run that failed inside its result ({result: {status: "error", error}}): the call
    // went through, the run did not. Counted and said, without stopping the batch (it never stopped on them).
    var runErrors = [];
    var summary = {
      planned: calls.length,
      applied: 0,
      successfulCalls: 0,
      partialCalls: 0,
      failedCalls: 0,
      skippedCalls: 0,
      notRunCalls: 0
    };

    var stop = null;
    var budgetStop = null;
    var budgetStopReported = false;
    var deadline = startedAt + C8O.mcp.BATCH_TIME_BUDGET_MS;
    var deadlineSet = setBatchDeadline(deadline);
    var ranCalls = 0;
    var i = 0;

    for (i = 0; i < calls.length; i++) {
      var report = {
        index: i,
        callId: "call_" + i,
        tool: "",
        sequence: "",
        status: "pending",
        warnings: [],
        errors: []
      };

      if (i < resumeFrom) {
        report.status = "skipped";
        report.phase = "resume_skip";
        reports.push(report);
        summary.skippedCalls += 1;
        continue;
      }

      // the time budget: once spent, no other call starts (at least one call runs per batch)
      if (ranCalls > 0 && nowMillis() >= deadline) {
        budgetStop = budgetStopOf(i, calls[i], null);
        break;
      }
      ranCalls += 1;

      try {
        var normalized = normalizeCallItem(calls[i]);
        report.tool = normalized.tool;
        if (normalized.id.length) {
          report.callId = normalized.id;
        }

        var sequenceName = mapToolToSequence(normalized.tool);
        report.sequence = sequenceName;

        if (sequenceName === "tools_batch_call") {
          throw new Error("Recursive call to batch-call is not allowed.");
        }

        // A removed tool answers what replaces it, as in the MCP router.
        var retiredRefusal = C8O.retiredToolRefusal(sequenceName);
        if (retiredRefusal.length) {
          throw new Error(retiredRefusal);
        }

        var requestable = resolveSequence(sequenceName);
        if (!requestable) {
          var family = sameFamilyTools(sequenceName);
          throw new Error("Unknown tool: " + normalized.tool + (family.length ? ". Tools of this family: " + family.join(", ") +
            " (their descriptions say which one removes or disables)" : "") + ".");
        }

        var callArguments = resolveRefsInValue(refs, normalized.arguments);
        // the edit profile of the conversation (js/edit_profile.js): yaml runs no inner call that changes a project
        C8O.editProfile.assertAllowed(sequenceName, callArguments);
        if (
          revealRequested &&
          isRevealSequence(sequenceName) &&
          callArguments.reveal === undefined &&
          !(optimizeMutations && sequenceName === "tools_databaseobject_tree_apply")
        ) {
          callArguments.reveal = true;
        }
        // the experimental features shown by the endpoint, for the calls that list or describe them
        delete callArguments._showExperimental;
        if (showExperimental && isExperimentalSequence(sequenceName)) {
          callArguments._showExperimental = "true";
        }
        if (optimizeMutations && isMutationSequence(sequenceName)) {
          callArguments = optimizeMutationArgs(sequenceName, callArguments);
          optimizedMutationCalls += 1;
          report.optimizedMutation = true;
        }

        if (sequenceName === "tools_databaseobject_tree_apply") {
          // The deferred finalize and $ref substitutions need every touched QName and applied entry.
          callArguments.responseDetail = "full";
        }
        checkCallArguments(requestable, normalized.tool, callArguments, report, Object.keys(normalized.arguments || {}));
        var payload = internalCallSequence(sequenceName, callArguments);
        report.payload = payload;
        report.status = classifyPayloadStatus(payload);
        // Surface the callee's own warnings on the call, so a partial call always says why.
        if (payload && Array.isArray(payload.warnings)) {
          for (var pw = 0; pw < payload.warnings.length; pw++) {
            if (report.warnings.indexOf(String(payload.warnings[pw])) < 0) {
              report.warnings.push(String(payload.warnings[pw]));
            }
          }
        }
        if (report.status === "failed" && isBudgetCutWait(extractPayloadFailureMessage(payload))) {
          // its lock wait reached the deadline: it changed nothing, the batch resumes at it
          report.status = "not_run";
          report.phase = "time_budget";
          report.warnings.push(extractPayloadFailureMessage(payload));
          summary.notRunCalls += 1;
          budgetStop = budgetStopOf(i, calls[i], report);
          budgetStopReported = true;
          reports.push(report);
          break;
        }
        if (report.status === "failed") {
          var payloadErrorMessage = extractPayloadFailureMessage(payload);
          report.phase = "call_payload";
          report.errors.push({ code: "call_failed", message: payloadErrorMessage });
          summary.failedCalls += 1;
          failedCallIds.push(report.callId);

          if (!stop && onError === "stop") {
            stop = {
              opIndex: i,
              opId: report.callId,
              type: report.tool,
              phase: "call_payload",
              code: "call_failed",
              message: payloadErrorMessage
            };
            reports.push(report);
            break;
          }
          reports.push(report);
          continue;
        }

        var runFailure = report.status === "applied" ? requestableRunFailure(sequenceName, payload) : "";
        if (runFailure) {
          report.status = "failed";
          report.phase = "requestable_run";
          report.errors.push({ code: "run_failed", message: runFailure.requestable + ": " + runFailure.cause });
          summary.failedCalls += 1;
          failedCallIds.push(report.callId);
          runErrors.push(report.callId + " (" + runFailure.requestable + "): " + runFailure.cause);
          registerRef(refs, report.callId, payload);
          journalInnerCall(sequenceName, payload, callArguments);
          reports.push(report);
          continue;
        }
        registerRef(refs, report.callId, payload);
        journalInnerCall(sequenceName, payload, callArguments);
        if (isMutationSequence(sequenceName) && !(payload && payload.dryRun === true)) {
          collectTouchedQNamesFromPayload(payload, mutationTouchedQNames, mutationTouchedQNameSet);
        }
        summary.applied += 1;
        if (report.status === "partial") {
          (payload && Array.isArray(payload.errors) ? payload.errors : []).forEach(function (entry) {
            var text = safeString(entry && typeof entry === "object" ? (entry.message || entry.code || "") : entry);
            if (text.length) {
              partialErrors.push(report.callId + ": " + (text.length > 220 ? text.substring(0, 217) + "..." : text));
            }
          });
          summary.partialCalls += 1;
          summary.successfulCalls += 1;
        } else {
          summary.successfulCalls += 1;
        }
      } catch (callError) {
        var message = safeString(callError);
        report.status = "failed";
        report.phase = "call";
        report.errors.push({ code: "call_error", message: message });
        summary.failedCalls += 1;
        failedCallIds.push(report.callId);

        if (!stop && onError === "stop") {
          stop = {
            opIndex: i,
            opId: report.callId,
            type: report.tool,
            phase: "call",
            code: "call_error",
            message: message
          };
          reports.push(report);
          break;
        }
      }

      reports.push(report);
    }
    // the deferred finalize below is not bounded: what ran is refreshed and saved whole (each call catches its own error,
    // and the attribute lives on this HTTP request only)
    if (deadlineSet) {
      clearBatchDeadline();
    }

    if (stop || budgetStop) {
      for (var nr = stop || budgetStopReported ? i + 1 : i; nr < calls.length; nr++) {
        reports.push({
          index: nr,
          callId: "call_" + nr,
          tool: "",
          sequence: "",
          status: "not_run",
          phase: budgetStop ? "time_budget" : "not_run",
          warnings: [],
          errors: []
        });
        summary.notRunCalls += 1;
      }
    }

    var status = "ok";
    if (stop) {
      status = "failed";
    } else if (budgetStop || summary.failedCalls > 0 || summary.partialCalls > 0 || errors.length > 0) {
      status = "partial";
    }

    var message = "Batch call completed.";
    if (status === "failed") {
      // the call and its cause in the first line: the agent and the feedback collector read that one
      message = "Batch call stopped on error" + (stop && stop.message ? " at " + (stop.opId || "call " + stop.opIndex) +
        (stop.type ? " (" + stop.type + ")" : "") + ": " + firstLineCause(stop.message) : "") + ".";
    } else if (status === "partial") {
      message = summary.failedCalls > 0 || errors.length > 0
        ? "Batch call completed with errors."
        : "Batch call completed with warnings.";
    }
    if (runErrors.length) {
      message += " Runs that answered an error: " + runErrors.slice(0, 3).join("; ") +
        (runErrors.length > 3 ? " (+" + (runErrors.length - 3) + " more in calls[].errors)" : "") + ".";
    }
    if (partialErrors.length) {
      message += " Not applied: " + partialErrors.slice(0, 3).join("; ") +
        (partialErrors.length > 3 ? " (+" + (partialErrors.length - 3) + " more in calls[].errors)" : "") + ".";
    }
    if (budgetStop) {
      message = (summary.failedCalls > 0 || summary.partialCalls > 0 ? message + " " : "") + budgetStop.message;
    }

    var resumeFromIndex = calls.length;
    if (stop && stop.opIndex != null) {
      resumeFromIndex = stop.opIndex + 1;
    } else if (budgetStop) {
      resumeFromIndex = budgetStop.opIndex;
    }
    var remaining = Math.max(0, calls.length - resumeFromIndex);

    var finishedAt = nowMillis();
    var resultReports = outputReports(reports, responseDetail);
    var resultRefs = outputRefs(refs, reports, responseDetail);

    var mutationFinalize = {
      optimized: optimizeMutations,
      optimizedCalls: optimizedMutationCalls,
      touchedQNames: mutationTouchedQNames,
      refreshQName: "",
      studioRefresh: null,
      reveal: null,
      mobileBuilder: [],
      saveResults: [],
      errors: []
    };

    if (optimizeMutations && mutationTouchedQNames.length > 0) {
      try {
        mutationFinalize.refreshQName = C8O.dbo.computeBatchRefreshQName({
          targetQName: "",
          touchedQNames: mutationTouchedQNames,
          status: "ok",
          dryRun: false
        });
      } catch (_ignoreRefreshQNameCompute) {
        mutationFinalize.refreshQName = "";
      }

      if (mutationFinalize.refreshQName.length > 0) {
        try {
          mutationFinalize.studioRefresh = C8O.dbo.refreshStudioTreeByQName(mutationFinalize.refreshQName, mutationFinalize.errors);
        } catch (refreshError) {
          mutationFinalize.errors.push({ code: "refresh_error", message: String(refreshError) });
        }
      }

      try {
        var finalizeResult = C8O.dbo.finalizeMutationsByQNames({
          qnames: mutationTouchedQNames,
          autoSave: true,
          triggerMobileBuilder: true,
          errors: mutationFinalize.errors
        });
        mutationFinalize.mobileBuilder = finalizeResult && finalizeResult.mobileBuilder ? finalizeResult.mobileBuilder : [];
        mutationFinalize.saveResults = finalizeResult && finalizeResult.saveResults ? finalizeResult.saveResults : [];
      } catch (finalizeError) {
        mutationFinalize.errors.push({ code: "finalize_error", message: String(finalizeError) });
      }

      if (revealRequested && mutationTouchedQNames.length > 0) {
        try {
          // The last touched object leads; the web Studio lights all the others of the batch with it (a page edited
          // next to a sequence comment is seen, not only the sequence).
          var batchRevealTarget = mutationTouchedQNames[mutationTouchedQNames.length - 1];
          mutationFinalize.reveal = C8O.dbo.revealStudioTreeByQName(
            batchRevealTarget,
            mutationFinalize.errors,
            {
              change: "changed",
              tool: "batch-call",
              summary: "Changed " + mutationTouchedQNames.length + " object" + (mutationTouchedQNames.length > 1 ? "s" : ""),
              touched: mutationTouchedQNames
            }
          );
        } catch (revealError) {
          mutationFinalize.errors.push({ code: "reveal_error", message: String(revealError) });
        }
      }
    }

    if (mutationFinalize.errors.length > 0) {
      status = status === "ok" ? "partial" : status;
      for (var me = 0; me < mutationFinalize.errors.length; me++) {
        errors.push(mutationFinalize.errors[me]);
      }
    }

    // Library components placed by the calls reach the build only once their app is loaded again.
    if (status !== "failed" && typeof C8O.dbo.reloadForLibraryComponents === "function") {
      var reloadedApps = {};
      (mutationTouchedQNames || []).forEach(function (touched) {
        var app = String(touched || "").split(".")[0];
        if (app.length && !reloadedApps[app]) {
          reloadedApps[app] = true;
          var libraryReload = C8O.dbo.reloadForLibraryComponents(app, calls);
          if (libraryReload.length) {
            message = (message ? message + " " : "") + libraryReload;
          }
        }
      });
    }

    return {
      status: status,
      message: message,
      responseDetail: responseDetail,
      targetQName: "",
      onError: onError,
      strict: false,
      dryRun: false,
      autoSave: false,
      saved: false,
      summary: summary,
      touchedQNames: mutationTouchedQNames,
      refs: resultRefs,
      operations: resultReports,
      calls: resultReports,
      errors: errors,
      stop: stop || budgetStop,
      resume: {
        executionId: executionId,
        fromOpIndex: resumeFromIndex,
        totalOperations: calls.length,
        remaining: remaining,
        canResume: remaining > 0,
        failedOpIds: failedCallIds
      },
      saveResults: mutationFinalize.saveResults,
      mobileBuilder: mutationFinalize.mobileBuilder,
      mutationFinalize: outputMutationFinalize(mutationFinalize, responseDetail),
      durationMs: finishedAt - startedAt,
      timestamp: finishedAt
    };
  };
})();
