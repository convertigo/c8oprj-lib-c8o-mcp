// Shared storage contract across Tigo projects. Resolved only on the engine.
if (typeof C8O === "undefined") { var C8O = {}; }
if (typeof C8O.tigoAgentsDirectory !== "function") {
  C8O.tigoAgentsDirectory = function (workspaceRoot, FileClass) {
    var F = FileClass || Packages.java.io.File;
    var configured = "";
    try {
      var value = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.symbolsGetValue("assistant.agents.directory");
      configured = value == null ? "" : String(value).replace(/^\s+|\s+$/g, "");
    } catch (_noAgentsDirectorySymbol) {}
    if (!configured.length) { return new F(workspaceRoot, "agents"); }
    if (configured.indexOf("\u0000") !== -1) { throw new Error("Invalid assistant.agents.directory"); }
    var directory = new F(configured);
    if (!directory.isAbsolute()) { throw new Error("assistant.agents.directory must be an absolute path"); }
    if (directory.getParentFile() === null) { throw new Error("assistant.agents.directory must be a dedicated directory, not a filesystem root"); }
    return directory;
  };
}
// End shared storage contract.

// Centralized dispatcher for MCP requests (initialize/tools/prompts/etc.).
include("js/nocode_tool_policy.js");
include("js/gateway_tool_policy.js");
include("js/user_key_server_policy.js");
include("js/mcp_repeated_failures.js");
include("js/retired_tools.js");
include("js/edit_profile.js");
// An answer over the budget a client shows at once is answered by its first page (BoundAnswer of mcp_endpoint).
include("js/mcp_answer_pages.js");
var paramsJson = "{}";
try {
  paramsJson = JSON.stringify(paramsObject);
} catch (_p) {
  paramsJson = "{}";
}

if (typeof C8O === "undefined") {
  var C8O = {};
}
if (!C8O.util || !C8O.util.parseObjectInput || !C8O.util.toBoolean) {
  include("js/util.js");
}
if (!C8O.guidance || !C8O.guidance.warningForToolCall) {
  include("js/guidance_version.js");
}
if (!C8O.schemaOverrides || !C8O.schemaOverrides.applyInput) {
  include("js/schema_overrides.js");
}

// Minimal helper to avoid duplicating truthy checks in sequences.
if (typeof notEmpty === "undefined") {
  function notEmpty(value) {
    return value !== null && value !== undefined && String(value).length > 0;
  }
}
if (typeof C8O !== "undefined" && C8O.util) {
  C8O.util.notEmpty = C8O.util.notEmpty || notEmpty;
}
var metaObject = paramsObject && typeof paramsObject._meta === "object" ? paramsObject._meta : null;
var metaNextCursor = metaObject && metaObject.nextCursor !== undefined ? metaObject.nextCursor : null;
var metaProgressToken = metaObject && metaObject.progressToken !== undefined ? metaObject.progressToken : null;
var managedViewerDebugPort = 0;
try {
  var managedViewerDebugPortHeader = context && context.httpServletRequest
    ? context.httpServletRequest.getHeader("X-Convertigo-Viewer-Debug-Port")
    : null;
  managedViewerDebugPort = parseInt(String(managedViewerDebugPortHeader || "0"), 10);
  if (isNaN(managedViewerDebugPort) || managedViewerDebugPort < 1024 || managedViewerDebugPort > 65535) {
    managedViewerDebugPort = 0;
  }
} catch (_ignoreManagedViewerDebugPort) {
  managedViewerDebugPort = 0;
}
// The managed agent hosts name the Tigo conversation: sub-agent runs are recorded under it.
// Vibe's run_typescript turns a tool error (isError) into a bare exception that loses its message: the run 11a agent could
// not read why a call failed. For a Vibe client the error comes back as a result (isError false) whose structured content
// keeps the error field: {error: {code, message, details}}.
var mcpUserAgent = context && context.httpServletRequest ? String(context.httpServletRequest.getHeader("User-Agent") || "") : "";
mcpErrorsAsResult = /^MistralAI-VibeCLI\//.test(mcpUserAgent);

var managedConversationId = "";
try {
  var managedConversationIdHeader = context && context.httpServletRequest
    ? context.httpServletRequest.getHeader("X-Convertigo-Conversation-Id")
    : null;
  managedConversationId = String(managedConversationIdHeader || "").trim();
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(managedConversationId)) {
    managedConversationId = "";
  }
} catch (_ignoreManagedConversationId) {
  managedConversationId = "";
}
// Reveal mode requested by the agent host through the MCP client configuration:
// inject reveal=true on the tools that support it when the model did not pass it.
var managedRevealMode = false;
try {
  var managedRevealModeHeader = context && context.httpServletRequest
    ? context.httpServletRequest.getHeader("X-Convertigo-Reveal-Mode")
    : null;
  managedRevealMode = String(managedRevealModeHeader || "").trim().toLowerCase() === "true";
} catch (_ignoreManagedRevealMode) {
  managedRevealMode = false;
}
// showExperimental=true on the endpoint URL (or X-Convertigo-Show-Experimental: true) shows the experimental
// features of the engine (JSON native steps and properties) to the tools that list or describe them, even while the
// engine switch hides them. Only the endpoint sets _showExperimental: a value passed by the model is dropped.
var managedShowExperimental = false;
try {
  var managedRequest = context ? context.httpServletRequest : null;
  if (managedRequest) {
    var managedShowExperimentalHeader = managedRequest.getHeader("X-Convertigo-Show-Experimental");
    var managedQuery = String(managedRequest.getQueryString() || "");
    managedShowExperimental = String(managedShowExperimentalHeader || "").trim().toLowerCase() === "true"
      || /(^|&)showExperimental=true(&|$)/i.test(managedQuery);
  }
} catch (_ignoreManagedShowExperimental) {
  managedShowExperimental = false;
}
// X-Convertigo-No-Log mutes the engine logs of this request. From Convertigo 8.4.6
// the engine MdcFilter already does it for the whole request; before, the /api path
// is not covered by ProjectsDataFilter, so the marker is set here and log4j2 thread
// context inheritance propagates it to the tool sequence threads.
try {
  var managedNoLogHeader = context && context.httpServletRequest
    ? context.httpServletRequest.getHeader("X-Convertigo-No-Log")
    : null;
  if (String(managedNoLogHeader || "").trim().toLowerCase() === "true") {
    Packages.org.apache.log4j.MDC.put("nolog", Packages.java.lang.Boolean.TRUE);
  }
} catch (_ignoreManagedNoLog) {}

var diagnosticArguments = paramsObject && paramsObject.arguments;
var exchangesCredentials = diagnosticArguments && Object.keys(diagnosticArguments).some(function (key) {
  return /^(?:mcpBearerToken|mcpToken|token|gatewayKey|apiKey|secret)$/i.test(key);
});
if (!exchangesCredentials) {
  include("js/tigo_request_logs.js");
}
var EXPERIMENTAL_CAPABLE_SEQUENCES = {
  tools_palette_list: true,
  tools_palette_describe: true,
  tools_databaseobject_schema: true,
  tools_batch_call: true
};
// In the reveal mode of the host (X-Convertigo-Reveal-Mode), the user follows the agent: a reveal:false of the model
// does not hide what these tools create or change. mobile-builder-open keeps the model's choice (it opens a view).
var REVEAL_FORCED_SEQUENCES = {
  tools_databaseobject_tree_apply: true,
  tools_batch_call: true,
  tools_nocode_form_create: true,
  tools_nocode_form_edit: true,
  tools_nocode_form_update: true
};

var REVEAL_CAPABLE_SEQUENCES = {
  tools_mobile_builder_open: true,
  tools_databaseobject_tree_apply: true,
  tools_batch_call: true,
  tools_nocode_form_create: true,
  tools_nocode_form_edit: true,
  tools_nocode_form_update: true
};

// In reveal mode (the Reveal of the Assistant), the tools that build an app show what they created or changed, as
// tree-apply and batch-call do: in the Eclipse Studio tree, or through the engine in the web Studio
// (C8O.dbo.revealStudioTreeByQName). One QName per tool, from its answer; ngx-theme-apply answers none.
function revealListOf(value) {
  return value == null ? [] : (Array.isArray(value) ? value : [value]);
}

function revealLastOf(value) {
  var values = revealListOf(value);
  return values.length ? values[values.length - 1] : "";
}

var REVEAL_AFTER_CALL = {
  tools_ngx_page_create: function (r) {
    var pages = revealListOf(r.created).filter(function (q) { return /\.pg:[^.]+$/.test(String(q)); });
    return pages.length ? pages[pages.length - 1] : r.page;
  },
  tools_business_sequence_create: function (r) { return r.qname || r.sequence; },
  tools_facade_create: function (r) { return r.qname || r.sequence; },
  tools_sql_transaction_create: function (r) { var t = revealLastOf(r.transactions); return t && (t.qname || t.requestable); },
  tools_upsert_crud: function (r) { var targets = r.primaryTargets || {}; return revealLastOf(targets.flow) || targets.sql; },
  tools_databaseobject_rename: function (r) { return String(r.renamed) === "true" ? r.newQName : ""; },
  tools_databaseobject_move: function (r) { return r.qname; },
  tools_databaseobject_delete: function (r) { return r.parentQName; },
  // the start of a run: the project created from a template, a library imported, or the project given a reference to it
  tools_marketplace_import: function (r, a) {
    var target = String(a && a.targetProject || "").trim();
    if (target.length && (String(r.referenceAdded) === "true" || String(r.referenceUpdated) === "true")) {
      return target;
    }
    return String(r.loadedBefore) !== "true" && String(r.loadedAfter) === "true" ? r.project : "";
  }
};

// What the call did, for the activity of the web Studio (StudioReveal.revealChange): the kind of change, the QName before
// a rename, a move or a delete, and the other objects the same call created or changed. An older engine ignores it.
function revealObjectName(qname) {
  return String(qname || "").split(".").pop().replace(/^[a-z]+:/, "");
}

function revealQNamesOf(values) {
  return revealListOf(values).map(function (v) { return String(v && typeof v === "object" ? (v.qname || v.requestable || "") : (v || "")); })
    .filter(function (q) { return q.length > 0; });
}

var REVEAL_DETAILS_AFTER_CALL = {
  tools_ngx_page_create: function (r, q) { return { change: "created", summary: "Created the page " + revealObjectName(q), touched: revealQNamesOf(r.created) }; },
  tools_business_sequence_create: function (r, q) { return { change: "created", summary: "Created the sequence " + revealObjectName(q) }; },
  tools_facade_create: function (r, q) { return { change: "created", summary: "Created the sequence " + revealObjectName(q) }; },
  tools_sql_transaction_create: function (r, q) {
    var all = revealQNamesOf(r.transactions);
    return { change: "created", summary: all.length > 1 ? "Created " + all.length + " transactions" : "Created the transaction " + revealObjectName(q), touched: all };
  },
  tools_upsert_crud: function (r) {
    var targets = r.primaryTargets || {};
    return { change: "changed", summary: "Built the data access", touched: revealQNamesOf([].concat(revealListOf(targets.sql), revealListOf(targets.flow))) };
  },
  tools_databaseobject_rename: function (r) {
    return { change: "renamed", previous: r.qname, summary: "Renamed " + (r.oldName || revealObjectName(r.qname)) + " to " + (r.newName || revealObjectName(r.newQName)) };
  },
  tools_databaseobject_move: function (r) {
    var q = String(r.qname || ""), from = String(r.fromParent || ""), to = String(r.toParent || "");
    var previous = from.length && to.length && from !== to && q.indexOf(to + ".") === 0 ? from + q.substring(to.length) : "";
    return { change: "moved", previous: previous, summary: (r.reordered === true ? "Reordered " : "Moved ") + (r.name || revealObjectName(q)) };
  },
  tools_databaseobject_delete: function (r) { return { change: "deleted", previous: r.qname, summary: "Deleted " + (r.name || revealObjectName(r.qname)) }; },
  tools_marketplace_import: function (r, q, a) {
    if (q === String(a && a.targetProject || "").trim()) {
      return { change: "changed", summary: "Added the reference to " + r.library, touched: revealQNamesOf(r.project) };
    }
    return { change: "created", summary: String(r.library || "") !== String(r.project || "") ? "Created the project " + q + " from " + r.library : "Imported " + q };
  }
};

function revealAfterToolCall(sequenceName, toolResult, callArguments) {
  try {
    if (managedRevealMode !== true || typeof REVEAL_AFTER_CALL[sequenceName] !== "function" || !toolResult || typeof toolResult !== "object") {
      return null;
    }
    if (/^(error|failed|refused|invalid)$/i.test(String(toolResult.status || ""))) {
      return null;
    }
    var args = callArguments && typeof callArguments === "object" ? callArguments : {};
    var qname = String(REVEAL_AFTER_CALL[sequenceName](toolResult, args) || "").trim();
    if (!qname.length) {
      return null;
    }
    var details = null;
    try {
      details = typeof REVEAL_DETAILS_AFTER_CALL[sequenceName] === "function" ? REVEAL_DETAILS_AFTER_CALL[sequenceName](toolResult, qname, args) : null;
      if (details) {
        details.tool = sequenceName.replace(/^tools_/, "").replace(/_/g, "-");
      }
    } catch (_ignoreRevealDetails) {
      details = null;
    }
    if (typeof C8O.dbo === "undefined" || typeof C8O.dbo.revealStudioTreeByQName !== "function") {
      include("js/databaseobject_studio.js");
    }
    return C8O.dbo.revealStudioTreeByQName(qname, [], details);
  } catch (_ignoreRevealAfterCall) {
    // a reveal never fails the tool call
    return null;
  }
}

// A page copied from a model keeps the model's zones (js/model_zones.js): a copy of a page records them, and a write that
// touches the copy and leaves it different from its model is warned in its answer, a batch included. Never fails the call.
function zoneWarningsAfterToolCall(sequenceName, toolResult, callArguments, journalEntry) {
  try {
    if (typeof C8O.modelZones === "undefined" || typeof C8O.modelZones.warningsAfter !== "function") {
      include("js/model_zones.js");
    }
    var answer = toolResult.result && typeof toolResult.result === "object" ? toolResult.result : toolResult;
    if (sequenceName === "tools_databaseobject_copy") {
      C8O.modelZones.afterCopy(context, answer);
      return;
    }
    var written = [];
    var add = function (value) {
      if (typeof value === "string" && value.length) {
        written.push(value);
      }
    };
    ((journalEntry && journalEntry.objects) || []).forEach(function (o) { add(o && o.q); });
    add(callArguments && callArguments.target);
    add(callArguments && callArguments.qname);
    add(answer.targetQName);
    add(answer.qname);
    (Array.isArray(answer.touchedQNames) ? answer.touchedQNames : []).forEach(add);
    var references = answer.references && typeof answer.references === "object" ? answer.references : {};
    Object.keys(references).forEach(function (id) {
      add(references[id] && references[id].targetQName);
      add(references[id] && references[id].qname);
    });
    if (!written.length) {
      return;
    }
    var warnings = C8O.modelZones.warningsAfter(context, written);
    if (!warnings.length) {
      return;
    }
    if (Array.isArray(answer.warnings)) {
      warnings.forEach(function (w) { answer.warnings.push(w); });
    } else if (answer.message === undefined || typeof answer.message === "string") {
      answer.message = (answer.message ? answer.message + " " : "") + warnings.join(" ");
    }
  } catch (_ignoreZones) {}
}

// After a tool answered (RevealAfterCall of mcp_endpoint): what a write tool created, changed, renamed, moved or deleted,
// the runs of requestable-execute and the proofs (crud-proof, seed-proof, browser-verify and the verifier of
// subagent-run) go to the journal of the conversation that project-changes answers (js/write_journal.js), which then
// writes the proof state of the conversation for the Agent Bridge. Other reads and error answers record nothing; the
// journal never fails the tool call.
function journalAfterToolCall(sequenceName, toolResult, callArguments) {
  try {
    var proofTools = { tools_crud_proof: true, tools_seed_proof: true, tools_browser_verify: true };
    if (String(sequenceName || "").indexOf("tools_") !== 0 || !toolResult || typeof toolResult !== "object") {
      return null;
    }
    // A No Code agent cannot call project-changes (nocode-* tools only): nothing is recorded for it.
    if (typeof mcpAuthentication !== "undefined" && mcpAuthentication && mcpAuthentication.kind === "nocode") {
      return null;
    }
    // the write tools are those of the Studio confirmation; a read loads nothing more
    if (typeof C8O.studioWriteConfirm === "undefined" || !C8O.studioWriteConfirm.WRITE_TOOLS) {
      include("js/studio_write_confirm.js");
    }
    if (C8O.studioWriteConfirm.WRITE_TOOLS[sequenceName] === undefined && proofTools[sequenceName] !== true) {
      return null;
    }
    if (typeof C8O.writeJournal === "undefined" || typeof C8O.writeJournal.recordCall !== "function") {
      include("js/write_journal.js");
    }
    var journalEntry = C8O.writeJournal.recordCall(context, sequenceName, toolResult, callArguments, { conversationId: managedConversationId });
    if (typeof zoneWarningsAfterToolCall === "function") {
      zoneWarningsAfterToolCall(sequenceName, toolResult, callArguments, journalEntry);
    }
    // A sequence run again and again in one conversation is usually a seed or a setup being proven by hand (a measured run
    // ran its seed 9 times, then claimed it replayable from an error): say once in a while that seed-proof does it.
    if (sequenceName === "tools_requestable_execute" && journalEntry && journalEntry.run) {
      var ranRequestable = String(journalEntry.run.r || "");
      var runs = /^[^.]+\.[^.]+$/.test(ranRequestable) ? C8O.writeJournal.runCount(context, ranRequestable) : 0;
      var executed = toolResult.result && typeof toolResult.result === "object" ? toolResult.result : toolResult;
      if (runs >= 2 && (runs - 2) % 4 === 0 && executed && typeof executed === "object") {
        executed.hint = "This conversation ran " + ranRequestable + " " + runs + " times. If it writes data (a seed, a setup), " +
          "prove it with seed-proof {requestable:\"" + ranRequestable + "\"}: two runs and the counts of the tables it writes, in one call; " +
          "a run that answers an error proves nothing.";
      }
    }
    // The measured runs saved, compiled and answered without project-changes, the report of what the conversation changed
    // (probes left included): the save that ends a change says when to call it, in its message.
    if (sequenceName === "tools_project_save") {
      var savedAnswer = toolResult.result && typeof toolResult.result === "object" ? toolResult.result : toolResult;
      var savedProject = savedAnswer && savedAnswer.saved === true ? String(savedAnswer.project || "") : "";
      if (savedProject.length && C8O.writeJournal.changedCount(context, savedProject) > 0 &&
          (savedAnswer.message === undefined || typeof savedAnswer.message === "string")) {
        var reminder = "Before your final answer, call project-changes {project:\"" + savedProject + "\"}: it lists what this " +
          "conversation created, changed and deleted, and the probes it left; report from it.";
        savedAnswer.message = savedAnswer.message ? savedAnswer.message + " " + reminder : reminder;
      }
    }
    return journalEntry;
  } catch (_ignoreJournal) {
    return null;
  }
}

function getSchemaType(schema) {
  if (!schema || typeof schema !== "object") {
    return null;
  }
  if (typeof schema.type === "string") {
    return schema.type.toLowerCase();
  }
  if (Array.isArray(schema.type)) {
    for (var i = 0; i < schema.type.length; i++) {
      var candidate = String(schema.type[i] || "").toLowerCase();
      if (candidate.length) {
        return candidate;
      }
    }
  }
  return null;
}

function schemaAllowsType(schema, typeName) {
  if (!schema || typeof schema !== "object") {
    return false;
  }
  var expected = String(typeName || "").toLowerCase();
  if (!expected.length) {
    return false;
  }
  var typeValue = schema.type;
  if (typeof typeValue === "string" && typeValue.toLowerCase() === expected) {
    return true;
  }
  if (Array.isArray(typeValue)) {
    for (var i = 0; i < typeValue.length; i++) {
      if (String(typeValue[i] || "").toLowerCase() === expected) {
        return true;
      }
    }
  }
  var unions = ["oneOf", "anyOf", "allOf"];
  for (var u = 0; u < unions.length; u++) {
    var key = unions[u];
    var list = schema[key];
    if (!Array.isArray(list)) {
      continue;
    }
    for (var j = 0; j < list.length; j++) {
      if (schemaAllowsType(list[j], expected)) {
        return true;
      }
    }
  }
  return false;
}

function parseStructuredString(input) {
  var text = C8O.util.toTrimmedString(input);
  if (!text.length) {
    return { ok: false, value: input };
  }
  var first = text.charAt(0);
  if (first !== "{" && first !== "[" && first !== "\"") {
    return { ok: false, value: input };
  }
  var candidate = text;
  for (var depth = 0; depth < 4; depth++) {
    var parsed = null;
    try {
      parsed = JSON.parse(candidate);
    } catch (_parseError) {
      return { ok: false, value: input };
    }
    if (typeof parsed === "string") {
      candidate = C8O.util.toTrimmedString(parsed);
      if (!candidate.length) {
        return { ok: false, value: input };
      }
      continue;
    }
    return { ok: true, value: parsed };
  }
  return { ok: false, value: input };
}

function getPropertySchema(schema, key) {
  if (!schema || typeof schema !== "object" || !key) {
    return null;
  }
  if (schema.properties && typeof schema.properties === "object" && schema.properties[key]) {
    return schema.properties[key];
  }
  var unions = ["oneOf", "anyOf", "allOf"];
  for (var u = 0; u < unions.length; u++) {
    var list = schema[unions[u]];
    if (!Array.isArray(list)) {
      continue;
    }
    for (var i = 0; i < list.length; i++) {
      var fromUnion = getPropertySchema(list[i], key);
      if (fromUnion) {
        return fromUnion;
      }
    }
  }
  if (schema.additionalProperties && typeof schema.additionalProperties === "object" && !Array.isArray(schema.additionalProperties)) {
    return schema.additionalProperties;
  }
  return null;
}

function coerceBySchema(value, schema, depth) {
  var level = depth || 0;
  if (level > 8 || !schema || typeof schema !== "object") {
    return value;
  }

  var result = value;
  if (typeof result === "string") {
    if (schemaAllowsType(schema, "object") || schemaAllowsType(schema, "array")) {
      var parsed = parseStructuredString(result);
      if (parsed.ok) {
        result = parsed.value;
      }
    } else if (schemaAllowsType(schema, "boolean")) {
      result = C8O.util.toBoolean(result, result);
    } else if (schemaAllowsType(schema, "integer")) {
      var trimmedInt = C8O.util.toTrimmedString(result);
      if (/^-?\d+$/.test(trimmedInt)) {
        try {
          result = parseInt(trimmedInt, 10);
        } catch (_ignoreInt) {}
      }
    } else if (schemaAllowsType(schema, "number")) {
      var trimmedNum = C8O.util.toTrimmedString(result);
      if (/^-?\d+(?:\.\d+)?$/.test(trimmedNum)) {
        try {
          result = Number(trimmedNum);
        } catch (_ignoreNum) {}
      }
    }
  }

  if (Array.isArray(result)) {
    var itemSchema = null;
    var typeName = getSchemaType(schema);
    if (typeName === "array" && schema.items && typeof schema.items === "object") {
      itemSchema = schema.items;
    } else {
      var unionKeys = ["oneOf", "anyOf", "allOf"];
      for (var uk = 0; uk < unionKeys.length && !itemSchema; uk++) {
        var entries = schema[unionKeys[uk]];
        if (!Array.isArray(entries)) {
          continue;
        }
        for (var ei = 0; ei < entries.length; ei++) {
          var candidateSchema = entries[ei];
          if (getSchemaType(candidateSchema) === "array" && candidateSchema.items && typeof candidateSchema.items === "object") {
            itemSchema = candidateSchema.items;
            break;
          }
        }
      }
    }
    if (itemSchema) {
      var coercedArray = [];
      for (var ai = 0; ai < result.length; ai++) {
        coercedArray.push(coerceBySchema(result[ai], itemSchema, level + 1));
      }
      return coercedArray;
    }
    return result;
  }

  var isPlainObject = result !== null && typeof result === "object" && !Array.isArray(result);
  if (isPlainObject) {
    var coercedObject = {};
    for (var key in result) {
      if (!Object.prototype.hasOwnProperty.call(result, key)) {
        continue;
      }
      var propertySchema = getPropertySchema(schema, key);
      coercedObject[key] = coerceBySchema(result[key], propertySchema, level + 1);
    }
    return coercedObject;
  }

  return result;
}

function coerceToolArguments(argumentsObject, sequenceName, requestableObject) {
  if (!argumentsObject || typeof argumentsObject !== "object" || Array.isArray(argumentsObject)) {
    return {};
  }
  var schema = null;
  try {
    schema = C8O.schemaOverrides.applyInput(sequenceName, null, requestableObject);
  } catch (_ignoreSchema) {
    schema = null;
  }
  if (!schema || typeof schema !== "object") {
    return argumentsObject;
  }
  return coerceBySchema(argumentsObject, schema, 0);
}

// Arguments agents give under another name: the tool ignored them and answered as if they were absent
// (databaseobject-search with query and project scanned nothing and found nothing, run 9a). An alias is used when its
// field is not given; the field and an alias, or two aliases, given different values refuse the call
// (argumentAliasConflict). A client that checks the arguments against a closed input schema (Vibe) refuses a name the
// schema does not declare before the call is sent: the aliases of the databaseobject tools are declared in their schemas
// ("Alias of <field>.", js/schema_overrides.js), as agents guessed them (search with project and query, tree-get with
// qname, move with at, 17/11).
var ARGUMENT_ALIASES = {
  tools_databaseobject_search: { query: "filter", q: "filter", text: "filter", search: "filter", project: "qname", target: "qname" },
  tools_databaseobject_tree_get: { qname: "target", project: "target", depth: "childrenDepth" },
  // project-list answers nextCursor; the sequence reads it as _nextCursor (an agent's {cursor} was refused, 18/11)
  tools_project_list: { cursor: "_nextCursor", nextCursor: "_nextCursor" },
  tools_databaseobject_move: { at: "position" },
  // filename is the file under js/: path, file and name were refused with a bare "filename is required" (TigoAccess 3b7fb6f2)
  tools_project_js_set: { path: "filename", file: "filename", fileName: "filename", file_name: "filename", name: "filename", code: "content", source: "content", text: "content" },
  tools_project_js_get: { path: "filename", file: "filename", fileName: "filename", file_name: "filename", name: "filename" },
  tools_databaseobject_copy: { position: "at" },
  tools_nocode_baserow_rows_delete: { tableId: "table", table_id: "table", table_id_int: "table", rowIds: "ids", row_ids: "ids", rows: "ids", where: "filter", expected: "expectedCount", expected_count: "expectedCount", count: "expectedCount" },
  // 2026-12-10-2 M7 and M2
  tools_nocode_baserow_rows_create: { tableId: "table", table_id: "table", table_id_int: "table", items: "rows", row: "rows", values: "rows", data: "rows" },
  tools_nocode_baserow_rows_update: { tableId: "table", table_id: "table", table_id_int: "table", items: "rows", row: "rows", values: "rows", data: "rows" },
  tools_nocode_form_pwa_update: { formId: "id", form_id: "id", short_name: "shortName", theme_color: "themeColor", background_color: "backgroundColor", splashColor: "backgroundColor", iconBase64: "icon", icon_base64: "icon", image: "icon", icon_color: "iconColor" },
  tools_nocode_baserow_rows_list: { tableId: "table", table_id: "table", table_id_int: "table", columns: "fields", where: "filter", order: "sort", orderBy: "sort", order_by: "sort", pageSize: "size", limit: "size" },
  // the names of catalog-list (tableId, databaseId) and of schema-apply (baseId, databaseName) for what to read
  tools_nocode_baserow_schema_get: { table: "tables", tableId: "tables", tableIds: "tables", table_id: "tables", tableName: "tables", tableNames: "tables", baseId: "base", base_id: "base", databaseId: "base", database_id: "base", database: "base", baseName: "base", databaseName: "base", includeLinked: "linked", linkedTables: "linked", withRows: "rows", includeRows: "rows", data: "rows" },
  // the names of the version history and of the other form tools for the application and the name of its version
  tools_nocode_form_version_create: { formId: "id", form_id: "id", applicationId: "id", appId: "id", label: "name", versionName: "name", version_name: "name", title: "name", version: "name" },
  // the names of a group (its role in a workflow) and of the users to put in it (js/nocode_groups.js)
  tools_nocode_group_list: { query: "name", q: "name", search: "name", filter: "name", group: "name", groupName: "name" },
  tools_nocode_group_create: { group: "name", groupName: "name", group_name: "name", role: "name", roleName: "name", users: "members", emails: "members", member: "members", user: "members", email: "members" },
  tools_nocode_group_member_add: { name: "group", groupName: "group", group_name: "group", role: "group", roleName: "group", users: "members", emails: "members", member: "members", user: "members", email: "members" },
  // 2026-12-10 B1: the revision to read and the list of the revisions kept, by the names CouchDB and the agents give them
  tools_nocode_form_get: { revision: "rev", _rev: "rev", version: "rev", revs_info: "revisions", listRevisions: "revisions", list_revisions: "revisions", revsInfo: "revisions" },
  tools_nocode_form_list: { query: "name", q: "name", search: "name", filter: "name", text: "name", size: "limit", pageSize: "limit", page_size: "limit", nextCursor: "cursor", pageToken: "cursor", page_token: "cursor", next: "cursor" },
  // a path the agent saw keeps only its file name (js/attachment_read.js)
  tools_nocode_attachment_read: { file: "name", fileName: "name", filename: "name", file_name: "name", attachment: "name", attachmentName: "name", path: "name", sheetName: "sheet", sheet_name: "sheet", tab: "sheet", nextOffset: "offset", next_offset: "offset", start: "offset", cursor: "offset", rows: "limit", size: "limit", pageSize: "limit", page_size: "limit", maxRows: "limit" },
  tools_attachment_read: { file: "name", fileName: "name", filename: "name", file_name: "name", attachment: "name", attachmentName: "name", path: "name", sheetName: "sheet", sheet_name: "sheet", tab: "sheet", nextOffset: "offset", next_offset: "offset", start: "offset", cursor: "offset", rows: "limit", size: "limit", pageSize: "limit", page_size: "limit", maxRows: "limit" },
  // the agent's offers (js/next_steps.js): its argument steps, and the names agents give it, reach the variable stepList (an
  // engine drops a sequence variable named steps: the call ran without it, measured on an 8.5 engine 10/12)
  // the project mode of No Code (js/nocode_pm_tools.js): the names agents give its arguments (each name of its variables
  // was proven on a headless 8.5 engine; only a variable named steps is dropped, see next-steps)
  tools_nocode_requests_update: { items: "requests", list: "requests" },
  tools_nocode_decision_ask: { choices: "options", request: "requestId" },
  tools_nocode_validation_ask: { formId: "id", applicationId: "id", appId: "id", pageName: "page", pageTechName: "page", request: "requestId" },
  tools_nocode_publish_ask: { formId: "id", applicationId: "id", appId: "id" },
  // nocode-form-preview-inspect: its steps reach the variable stepList, as for next-steps (the live proof of 19/12 ran
  // every inspection without its steps)
  tools_nocode_form_preview_inspect: { steps: "stepList" },
  tools_next_steps: { steps: "stepList", nextSteps: "stepList", next_steps: "stepList", items: "stepList", suggestions: "stepList", offers: "stepList", followUps: "stepList" },
  // Its answer gives nextCursor and says to browse with cursor, which the sequence reads as _nextCursor: an agent that
  // passed cursor got the first page again.
  tools_marketplace_list: { cursor: "_nextCursor", nextCursor: "_nextCursor", query: "search", q: "search" },
  // the names an agent gives the skill, its installed version, its folder's files and the plan (js/skill_package.js)
  tools_skill_install: { skills: "skill", name: "skill", client: "harness", agent: "harness", version: "installedVersion", installed: "installedVersion",
    installed_version: "installedVersion", currentVersion: "installedVersion", installed_files: "installedFiles", files: "installedFiles",
    dryRun: "plan", dry_run: "plan", path: "file" },
  tools_workflow_get: { key: "workflowKey", workflow: "workflowKey", workflowId: "workflowKey" },
  tools_workflow_draft_create: { key: "workflowKey", template: "templateKey", form: "fromForm", formId: "fromForm" },
  tools_workflow_draft_put: { key: "workflowKey", workflow: "workflowKey", revision: "expectedRevision", draftRevision: "expectedRevision", rev: "expectedRevision", mergePatch: "patch" },
  tools_workflow_validate: { key: "workflowKey", workflow: "workflowKey" },
  tools_workflow_simulate: { key: "workflowKey", workflow: "workflowKey", action: "event", id: "instanceId", requestId: "instanceId", events: "path" },
  tools_workflow_publish: { key: "workflowKey", workflow: "workflowKey", revision: "expectedRevision", draftRevision: "expectedRevision", rev: "expectedRevision" },
  tools_workflow_requests: { id: "instanceId", requestId: "instanceId", key: "workflowKey", workflow: "workflowKey", query: "search", pageSize: "limit" },
  tools_workflow_catalog: { type: "kind", filter: "search", query: "search" },
  tools_nocode_workflow_get: { key: "workflowKey", workflow: "workflowKey", workflowId: "workflowKey" },
  tools_nocode_workflow_create: { name: "title", template: "templateKey", form: "fromForm", formId: "fromForm" },
  tools_nocode_workflow_update: { key: "workflowKey", workflow: "workflowKey", revision: "expectedRevision", draftRevision: "expectedRevision", rev: "expectedRevision", mergePatch: "patch" },
  tools_nocode_workflow_form_create: { key: "workflowKey", workflow: "workflowKey", revision: "expectedRevision", draftRevision: "expectedRevision", rev: "expectedRevision", state: "stateKey", type: "kind" },
  tools_nocode_workflow_publish: { key: "workflowKey", workflow: "workflowKey", revision: "expectedRevision", draftRevision: "expectedRevision", rev: "expectedRevision" }
};

// Arguments an agent gets by default when it does not give them; a direct sequence call (the Assistant's table picker)
// keeps the sequence's own default.
var AGENT_ARGUMENT_DEFAULTS = {
  tools_nocode_baserow_catalog_list: { view: "compact" },
  tools_nocode_baserow_schema_apply: { view: "compact" }
};

function applyAgentArgumentDefaults(sequenceName, args) {
  var defaults = AGENT_ARGUMENT_DEFAULTS[sequenceName];
  if (!defaults || !args || typeof args !== "object") {
    return args;
  }
  Object.keys(defaults).forEach(function (key) {
    if (args[key] === undefined || args[key] === null || String(args[key]).trim() === "") {
      args[key] = defaults[key];
    }
  });
  return args;
}

// A client fails a tool call that has not answered in about a minute (Vibe: mcp_timeout, "The provided tool call
// failed"; Codex: tool_timeout_sec 60 by default). mobile-builder-open waited 90 s by default: waits of 90 then 60 s
// failed one after the other (PCA eval 30/10). An agent's wait stays under that; the answer still says building and the
// agent calls again. Internal callers (crud-proof) do not come through here.
var AGENT_MAX_WAIT_SEC = {
  tools_mobile_builder_open: 45
};

function capAgentWait(sequenceName, args) {
  var cap = AGENT_MAX_WAIT_SEC[sequenceName];
  if (!cap || !args || typeof args !== "object" || String(args.wait) === "false") {
    return "";
  }
  var asked = args.timeoutSec === undefined || args.timeoutSec === null || String(args.timeoutSec).trim() === ""
    ? null
    : Number(args.timeoutSec);
  if (asked !== null && !(asked > cap)) {
    return "";
  }
  args.timeoutSec = cap;
  return asked === null
    ? ""
    : "timeoutSec " + asked + " was lowered to " + cap + ": a tool call longer than about a minute fails on the client side. " +
      "While the answer says building, call again.";
}

function applyArgumentAliases(sequenceName, args) {
  var aliases = ARGUMENT_ALIASES[sequenceName];
  if (!aliases || !args || typeof args !== "object") {
    return args;
  }
  for (var alias in aliases) {
    if (Object.prototype.hasOwnProperty.call(aliases, alias) && Object.prototype.hasOwnProperty.call(args, alias)) {
      var canonical = aliases[alias];
      var given = argumentGiven(args[canonical]) ? argumentText(args[canonical]) : "";
      var aliasValue = argumentGiven(args[alias]) ? argumentText(args[alias]) : "";
      // the deeper of a project and a QName inside it is kept, whichever name holds it
      if (!given.length || (aliasValue.length > given.length && aliasValue.indexOf(given + ".") === 0)) {
        args[canonical] = args[alias];
      }
      delete args[alias];
    }
  }
  return args;
}

function argumentGiven(value) {
  return value !== undefined && value !== null && String(value).trim() !== "";
}

function argumentText(value) {
  return value !== null && typeof value === "object" ? JSON.stringify(value) : String(value).trim();
}

// A project and, under the QName field it is an alias of, a QName relative to it ({project: "Shop", qname: "sq:orders"}
// or {project, qname: "orders"}): one QName, "Shop.sq:orders". The pair was refused as two different values
// (TigoAccess fe0435be). A QName of another project ("Other.sq:x") is left as it is, and its conflict refused.
function joinProjectQName(sequenceName, args) {
  var aliases = ARGUMENT_ALIASES[sequenceName];
  if (!aliases || !args || typeof args !== "object" || !aliases.project || !argumentGiven(args.project)) {
    return args;
  }
  var field = aliases.project;
  if (!argumentGiven(args[field]) || typeof args[field] === "object" || typeof args.project === "object") {
    return args;
  }
  var project = String(args.project).trim();
  var qname = String(args[field]).trim();
  var first = qname.split(".")[0];
  var relative = first.indexOf(":") >= 0 || qname.indexOf(".") < 0;
  if (qname !== project && qname.indexOf(project + ".") !== 0 && relative && /^[A-Za-z_][A-Za-z0-9_]*$/.test(project)) {
    args[field] = project + "." + qname;
  }
  return args;
}

// The field of a tool and an alias of it (or two of its aliases) given different values: which one the agent meant is
// unknown, so the call is refused, naming the field to give once, rather than run on one of them.
function argumentAliasConflict(sequenceName, args) {
  var aliases = ARGUMENT_ALIASES[sequenceName];
  if (!aliases || !args || typeof args !== "object") {
    return "";
  }
  var given = {};
  for (var alias in aliases) {
    if (Object.prototype.hasOwnProperty.call(aliases, alias) && Object.prototype.hasOwnProperty.call(args, alias) && argumentGiven(args[alias])) {
      var canonical = aliases[alias];
      if (!given[canonical]) {
        given[canonical] = argumentGiven(args[canonical]) ? [canonical] : [];
      }
      given[canonical].push(alias);
    }
  }
  var conflicts = [];
  for (var field in given) {
    var names = given[field];
    var values = names.map(function (name) { return argumentText(args[name]); });
    // A project and a QName inside it agree (tree-get {project, qname}, measured run 18/11): the QName is kept.
    var deepest = values.reduce(function (a, b) { return b.length > a.length ? b : a; }, "");
    if (values.every(function (value) { return value === deepest || deepest.indexOf(value + ".") === 0; })) {
      continue;
    }
    if (values.some(function (value) { return value !== values[0]; })) {
      conflicts.push(field + " is given twice with different values (" + names.map(function (name, n) {
        var shown = values[n].length > 80 ? values[n].substring(0, 77) + "..." : values[n];
        return name + (name === field ? "" : " is an alias of " + field) + ": " + JSON.stringify(shown);
      }).join("; ") + "): give " + field + " once");
    }
  }
  return conflicts.length ? "Nothing was run: " + conflicts.join(". ") + "." : "";
}

// Arguments that are neither in the tool's schema nor variables of its sequence were dropped with no word: marketplace-list
// called with query instead of search listed the whole marketplace (2026-10-19). Name them, and the arguments the tool takes.
var ROUTER_SET_ARGUMENTS = { browserDebugPort: true, conversationId: true, reveal: true };

function schemaPropertyNames(schema, into, depth) {
  if (!schema || typeof schema !== "object" || depth > 4) {
    return into;
  }
  if (schema.properties && typeof schema.properties === "object") {
    for (var name in schema.properties) {
      if (Object.prototype.hasOwnProperty.call(schema.properties, name)) {
        into[name] = true;
      }
    }
  }
  ["oneOf", "anyOf", "allOf"].forEach(function (union) {
    if (Array.isArray(schema[union])) {
      schema[union].forEach(function (part) { schemaPropertyNames(part, into, depth + 1); });
    }
  });
  return into;
}

function unknownArgumentsWarning(sequenceName, requestableObject, args) {
  try {
    var schema = null;
    try {
      schema = C8O.schemaOverrides.applyInput(sequenceName, null, requestableObject);
    } catch (_noSchema) {}
    if (schema && (schema.additionalProperties === true || (schema.additionalProperties && typeof schema.additionalProperties === "object"))) {
      return "";
    }
    var allowed = schemaPropertyNames(schema, {}, 0);
    var variables = requestableObject ? requestableObject.getVariablesList() : null;
    for (var v = 0; variables != null && v < variables.size(); v++) {
      allowed[String(variables.get(v).getName())] = true;
    }
    var unknown = [];
    for (var key in args) {
      if (Object.prototype.hasOwnProperty.call(args, key) && allowed[key] !== true && key.charAt(0) !== "_" && ROUTER_SET_ARGUMENTS[key] !== true) {
        unknown.push(key);
      }
    }
    if (!unknown.length) {
      return "";
    }
    var names = Object.keys(allowed).filter(function (k) { return k.charAt(0) !== "_"; }).sort();
    return (unknown.length > 1 ? "Ignored arguments " : "Ignored argument ") + unknown.join(", ") +
      ": not taken by this tool, the call ran without " + (unknown.length > 1 ? "them" : "it") + ". Its arguments: " + names.join(", ") + ".";
  } catch (_ignoreArgumentCheck) {
    return "";
  }
}

// Notes for the agent at work from the person who supervises it: a file under <engine workspace>/agents/notes, named after
// the conversation (the X-Convertigo-Conversation-Id the Bridge sends) or next.md for the next call of any conversation.
// The next successful tool answer carries it once, as operatorNote, and the file is renamed .delivered. Vibe and Claude
// read the user only between turns: in run 10 every note waited for the end of a 47 min turn and arrived too late.
function takeOperatorNote() {
  try {
    var Files = java.nio.file.Files;
    var dir = new java.io.File(C8O.tigoAgentsDirectory(String(Packages.com.twinsoft.convertigo.engine.Engine.USER_WORKSPACE_PATH), java.io.File), "notes");
    var names = managedConversationId.length ? [managedConversationId + ".md", "next.md"] : ["next.md"];
    for (var i = 0; i < names.length; i++) {
      var file = new java.io.File(dir, names[i]);
      if (!file.isFile()) {
        continue;
      }
      // Renamed before it is read: of two calls at once, only one takes it.
      var taken = new java.io.File(dir, names[i].replace(/\.md$/, "") + "." + java.lang.System.currentTimeMillis() + ".delivered.md");
      if (!file.renameTo(taken)) {
        continue;
      }
      var text = String(new java.lang.String(Files.readAllBytes(taken.toPath()), "UTF-8")).trim();
      if (text.length) {
        return text.length > 4000 ? text.substring(0, 4000) + " [cut]" : text;
      }
    }
  } catch (_ignoreOperatorNote) {}
  return "";
}

function injectMeta(target) {
  if (!target || typeof target !== "object") {
    return;
  }
  if (metaNextCursor !== null && metaNextCursor !== undefined) {
    var cursorText = String(metaNextCursor);
    if (cursorText.length > 0) {
      target._nextCursor = cursorText;
    }
  }
  if (metaProgressToken !== null && metaProgressToken !== undefined) {
    target._progressToken = metaProgressToken;
  }
}
if (methodName === "initialize") {
  callSequence = "mcp_initialize";
  // the server instructions bootstrap the skill of the caller's kind (js/server_instructions.js)
  callVariables = {
    initProtocol: SUPPORTED_PROTOCOL,
    authKind: typeof mcpAuthentication !== "undefined" && mcpAuthentication && mcpAuthentication.kind
      ? String(mcpAuthentication.kind)
      : ""
  };
} else if (methodName === "notifications/initialized") {
  responseStatus = "202";
  responseHasBody = false;
} else if (methodName === "ping") {
  // Answer health checks inline, without internal_call or mcp_ping.
  pingInline = true;
} else if (methodName === "prompts/list") {
  callSequence = "mcp_prompts_list";
  callVariables = {};
  injectMeta(callVariables);
} else if (methodName === "prompts/call" || methodName === "prompts/get") {
  var promptNameRaw = paramsObject && typeof paramsObject.name === "string" ? paramsObject.name : "";
  var promptName = String(promptNameRaw || "").trim();
  if (!promptName.length) {
    callSequence = "mcp_error_response";
    responseStatus = "400";
    callVariables = {
      status: "400",
      code: "-32602",
      message: "Missing prompt name",
      dataJson: JSON.stringify({ name: promptNameRaw }),
      requestIdJson: requestIdJson
    };
  } else {
    callSequence = "mcp_prompts_call";
    callVariables = { name: promptName };
    injectMeta(callVariables);
  }
} else if (methodName === "resources/list") {
  var listCursor = paramsObject && typeof paramsObject.cursor === "string" ? paramsObject.cursor : "";
  callSequence = "mcp_resources_list";
  callVariables = { cursor: listCursor };
  injectMeta(callVariables);
} else if (methodName === "resources/templates/list") {
  var templatesCursor = paramsObject && typeof paramsObject.cursor === "string" ? paramsObject.cursor : "";
  callSequence = "mcp_resources_templates_list";
  callVariables = { cursor: templatesCursor };
  injectMeta(callVariables);
} else if (methodName === "resources/read") {
  var resourceUriRaw = paramsObject && typeof paramsObject.uri === "string" ? paramsObject.uri : "";
  var resourceUri = String(resourceUriRaw || "").trim();
  if (!resourceUri.length) {
    callSequence = "mcp_error_response";
    responseStatus = "400";
    callVariables = {
      status: "400",
      code: "-32602",
      message: "Missing resource uri",
      dataJson: JSON.stringify({ uri: resourceUriRaw }),
      requestIdJson: requestIdJson
    };
  } else {
    callSequence = "mcp_resources_read";
    callVariables = { uri: resourceUri };
    injectMeta(callVariables);
  }
} else if (methodName === "tools/list") {
  callSequence = "mcp_tools_list";
  callVariables = {
    paramsJson: paramsJson,
    authKind: typeof mcpAuthentication !== "undefined" && mcpAuthentication && mcpAuthentication.kind
      ? String(mcpAuthentication.kind)
      : ""
  };
  injectMeta(callVariables);
  // Vibe sends this same tools/list after each of its tool calls (js/mcp_tools_list_cache.js): the kept answer of an
  // identical request is answered by ToolsListCachedInline, without internal_call; a built one is kept by KeepToolsList.
  if (!C8O.mcpToolsListCache || !C8O.mcpToolsListCache.lookup) {
    include("js/mcp_tools_list_cache.js");
  }
  var toolsListLookup = C8O.mcpToolsListCache.lookup(context, {
    params: paramsObject,
    authentication: typeof mcpAuthentication !== "undefined" ? mcpAuthentication : null
  });
  toolsListCached = toolsListLookup.answer;
  toolsListCacheKey = toolsListLookup.key;
} else if (methodName === "tools/call") {
  var toolNameRaw = paramsObject && typeof paramsObject.name === "string" ? paramsObject.name : "";
  var toolArgs = paramsObject && typeof paramsObject.arguments === "object" && !Array.isArray(paramsObject.arguments) ? paramsObject.arguments : {};
  try {
    mcpGuidanceWarning = C8O.guidance.warningForToolCall(
      toolNameRaw,
      paramsObject,
      (typeof guidanceHeaderVersion !== "undefined") ? guidanceHeaderVersion : "",
      toolArgs
    );
  } catch (_guidanceError) {
    mcpGuidanceWarning = "";
  }
  // A No Code tool: an out-of-date installed skill is said once per session, on a write (js/guidance_version.js).
  try {
    var noCodeSkillNotice = C8O.guidance.noCodeSkillNotice(
      toolNameRaw,
      paramsObject,
      (typeof guidanceHeaderVersion !== "undefined") ? guidanceHeaderVersion : "",
      toolArgs,
      context ? context.server : null,
      C8O.mcpRepeat && C8O.mcpRepeat.sessionKey ? C8O.mcpRepeat.sessionKey(context) : "",
      function () { return new java.util.concurrent.ConcurrentHashMap(); }
    );
    if (noCodeSkillNotice !== null) {
      mcpGuidanceWarning = noCodeSkillNotice;
    }
  } catch (_ignoreNoCodeSkillNotice) {}
  toolArgs = C8O.guidance.stripToolArguments(toolArgs);
  // The answer of this call says when an identical call of the session already failed the same way; keying it never
  // fails the call.
  try {
    mcpCallKey = C8O.mcpRepeat.callKey(toolNameRaw, toolArgs);
  } catch (_ignoreCallKey) {
    mcpCallKey = "";
  }
  var targetSequence = "";
  var mappingError = null;
  var normalizedRequestedTool = String(toolNameRaw || "").trim().toLowerCase();
  // A No Code token calls the no-code tools, and the tools they share with every agent (answer-page).
  if (typeof mcpAuthentication !== "undefined" && mcpAuthentication && mcpAuthentication.kind === "nocode"
      && normalizedRequestedTool.indexOf("nocode-") !== 0
      && normalizedRequestedTool.indexOf("nocode.") !== 0
      && !C8O.nocodeToolPolicy.sharedToolName(normalizedRequestedTool)) {
    mappingError = {
      status: "403",
      code: "-32003",
      message: "This token is restricted to Convertigo No Code tools",
      data: { name: toolNameRaw, scope: mcpAuthentication.scope || "forms:write" }
    };
  }
  function sanitizeToken(value, replaceWithUnderscore) {
    var token = String(value || "").toLowerCase();
    if (replaceWithUnderscore) {
      token = token.replace(/[^a-z0-9]+/g, "_");
    } else {
      token = token.replace(/[^a-z0-9-]+/g, "-");
    }
    token = token.replace(/[_-]{2,}/g, function(match) {
      return match.charAt(0);
    });
    token = token.replace(/^[-_]+|[-_]+$/g, "");
    return token;
  }
  if (!mappingError && (!toolNameRaw || String(toolNameRaw).trim().length === 0)) {
    mappingError = { status: "400", code: "-32602", message: "Missing tool name" };
  } else if (!mappingError) {
    var normalizedName = String(toolNameRaw).trim();
    if (normalizedName.indexOf('.') !== -1) {
      var dotParts = normalizedName.split('.');
      if (dotParts.length < 2) {
        mappingError = { status: "400", code: "-32602", message: "Invalid tool identifier", data: { name: toolNameRaw } };
      } else {
        var cat = sanitizeToken(dotParts[0], true);
        var actionTokens = [];
        for (var di = 1; di < dotParts.length; di++) {
          var clean = sanitizeToken(dotParts[di], true);
          if (clean.length) {
            actionTokens.push(clean);
          }
        }
        if (!cat.length || actionTokens.length === 0) {
          mappingError = { status: "400", code: "-32602", message: "Invalid tool identifier", data: { name: toolNameRaw } };
        } else {
          targetSequence = "tools_" + cat + "_" + actionTokens.join("_");
        }
      }
    } else {
      var slug = sanitizeToken(normalizedName, false);
      var parts = slug.split('-');
      if (parts.length < 2) {
        parts = sanitizeToken(normalizedName, true).split('_');
      }
      if (parts.length < 2) {
        mappingError = { status: "400", code: "-32602", message: "Invalid tool identifier", data: { name: toolNameRaw } };
      } else {
        var catSlug = sanitizeToken(parts.shift(), true);
        var actionSlug = sanitizeToken(parts.join('-'), true);
        if (!catSlug.length || !actionSlug.length) {
          mappingError = { status: "400", code: "-32602", message: "Invalid tool identifier", data: { name: toolNameRaw } };
        } else {
          targetSequence = "tools_" + catSlug + "_" + actionSlug;
        }
      }
    }
  }
  // Former tool names still answer: facade-create became business-sequence-create.
  var RENAMED_TOOL_SEQUENCES = { tools_facade_create: "tools_business_sequence_create" };
  if (!mappingError && RENAMED_TOOL_SEQUENCES[targetSequence]) {
    targetSequence = RENAMED_TOOL_SEQUENCES[targetSequence];
  }
  // A removed tool answers what replaces it (js/retired_tools.js), not "Unknown tool".
  var retiredRefusal = !mappingError && C8O.retiredToolRefusal ? C8O.retiredToolRefusal(targetSequence) : "";
  if (retiredRefusal.length) {
    mappingError = {
      status: "404", code: "-32601", message: retiredRefusal,
      data: { name: toolNameRaw, sequence: targetSequence, replacement: C8O.retiredTools[targetSequence] }
    };
  }
  if (!mappingError) {
    if (String(toolNameRaw || "").trim().toLowerCase() === "requestable-execute") {
      var nestedRequestable = toolArgs && toolArgs.requestable != null ? String(toolArgs.requestable).trim() : "";
      if (/^(lib_ConvertigoMCP\.)?mcp_endpoint$/i.test(nestedRequestable)) {
        mappingError = {
          status: "400",
          code: "-32602",
          message: "Refusing recursive MCP endpoint execution",
          data: { requestable: nestedRequestable }
        };
      }
    }
  }
  var gatewayPolicy = C8O.gatewayToolPolicy || null;
  if (!mappingError && gatewayPolicy && !gatewayPolicy.allows(targetSequence)) {
    mappingError = { status: "403", code: "-32601", message: gatewayPolicy.refusal(targetSequence) };
  }
  // A server with per-user Tigo keys runs no agent outside the Bridge's confinement and no model call with the server's
  // key: whatever the bearer.
  var userKeyServer = C8O.userKeyServerPolicy || null;
  if (!mappingError && userKeyServer && !userKeyServer.allows(targetSequence)) {
    mappingError = { status: "403", code: "-32601", message: userKeyServer.refusal(targetSequence), data: { code: userKeyServer.codeOf(targetSequence) } };
  }
  // The edit profile of the conversation (js/edit_profile.js): yaml runs no tool that changes a project, nor such a
  // tool through requestable-execute or a constructor sub-agent (batch-call refuses its inner calls itself).
  var editProfilePolicy = C8O.editProfile || null;
  var editProfileRefused = !mappingError && editProfilePolicy ? editProfilePolicy.refused(targetSequence, toolArgs) : "";
  if (editProfileRefused.length) {
    mappingError = { status: "403", code: "-32601", message: editProfilePolicy.refusal(editProfileRefused), data: { editProfile: editProfilePolicy.current() } };
  }
  // The text review of project-lint calls a gateway model too, with the server's key: the agent reviews the texts itself.
  if (!mappingError && targetSequence === "tools_project_lint" && toolArgs &&
      ((gatewayPolicy && gatewayPolicy.active()) || (userKeyServer && userKeyServer.active()))) {
    toolArgs.checkTexts = false;
  }
  if (!mappingError && C8O.nocodeToolPolicy.active() && !C8O.nocodeToolPolicy.allows(targetSequence)) {
    mappingError = {
      status: "403", code: "-32601",
      message: "This tool is not available in the No Code assistant. Use the no-code tools only."
    };
  }
  if (mappingError) {
    callSequence = "mcp_error_response";
    responseStatus = mappingError.status;
    callVariables = {
      status: mappingError.status,
      code: mappingError.code,
      message: mappingError.message,
      dataJson: mappingError.data ? JSON.stringify(mappingError.data) : "",
      requestIdJson: requestIdJson
    };
  } else {
    var projectRef = Engine.theApp.databaseObjectsManager.getOriginalProjectByName("lib_ConvertigoMCP");
    // getSequenceByName throws for a missing name: an unknown tool answered "Internal MCP routing error" (preflight checks).
    var requestable = null;
    try {
      requestable = projectRef ? projectRef.getSequenceByName(targetSequence) : null;
    } catch (_unknownSequence) {
      requestable = null;
    }
    var aliasConflict = requestable == null ? "" : argumentAliasConflict(targetSequence, joinProjectQName(targetSequence, toolArgs || {}));
    if (requestable == null) {
      callSequence = "mcp_error_response";
      responseStatus = "404";
      var closeTools = [];
      try {
        var asked = String(toolNameRaw || "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
        var words = asked.split("-").filter(function (w) { return w.length > 2; });
        var scored = [];
        var sequences = projectRef ? projectRef.getSequencesList() : null;
        for (var si = 0; sequences && si < sequences.size(); si++) {
          var seqName = String(sequences.get(si).getName());
          if (seqName.indexOf("tools_") !== 0) {
            continue;
          }
          var toolName = seqName.substring(6).replace(/_/g, "-");
          // A name that starts the asked one or the reverse first (project-save for project-saved), then shared words.
          var score = (asked.indexOf(toolName) === 0 || toolName.indexOf(asked) === 0) ? 10 : 0;
          words.forEach(function (w) {
            if (toolName.indexOf(w) !== -1) {
              score += 1;
            }
          });
          if (score > 0) {
            scored.push({ name: toolName, score: score });
          }
        }
        scored.sort(function (a, b) { return b.score - a.score || (a.name < b.name ? -1 : 1); });
        closeTools = scored.slice(0, 5).map(function (x) { return x.name; });
      } catch (_noSuggestions) {}
      callVariables = {
        status: "404",
        code: "-32601",
        message: "Unknown tool " + toolNameRaw + (closeTools.length ? ". Close tools: " + closeTools.join(", ") : "") + ". tools/list gives every tool.",
        dataJson: JSON.stringify({ name: toolNameRaw, sequence: targetSequence, closeTools: closeTools }),
        requestIdJson: requestIdJson
      };
    } else if (aliasConflict.length) {
      // Answered as the error of the tool with HTTP 200, so that the client hands its message to the agent.
      callSequence = "mcp_error_response";
      responseStatus = "200";
      callVariables = {
        status: "200",
        code: "-32602",
        message: aliasConflict,
        dataJson: JSON.stringify({ name: toolNameRaw, aliases: ARGUMENT_ALIASES[targetSequence] }),
        requestIdJson: requestIdJson
      };
    } else {
      callSequence = targetSequence;
      responseStatus = "200";
      callVariables = applyAgentArgumentDefaults(targetSequence, coerceToolArguments(applyArgumentAliases(targetSequence, toolArgs || {}), targetSequence, requestable));
      mcpArgumentWarning = unknownArgumentsWarning(targetSequence, requestable, toolArgs || {});
      var waitCapNote = capAgentWait(targetSequence, callVariables);
      if (waitCapNote.length) {
        mcpArgumentWarning = mcpArgumentWarning ? mcpArgumentWarning + " " + waitCapNote : waitCapNote;
      }
      // Sub-agents drive the same viewer as the agent's Playwright MCP (the conversation's debug port) and are recorded
      // under the conversation.
      var subagentSequence = targetSequence === "tools_browser_verify" || targetSequence === "tools_subagent_run";
      if ((targetSequence === "tools_mobile_builder_open" || targetSequence === "tools_viewer_sign_in" || subagentSequence) && managedViewerDebugPort > 0) {
        callVariables.browserDebugPort = managedViewerDebugPort;
      }
      if (subagentSequence && managedConversationId.length) {
        callVariables.conversationId = managedConversationId;
      }
      // The capture and the inspection are requested in the conversation of the call only, never in one the model names.
      if (targetSequence === "tools_nocode_form_preview_capture" || targetSequence === "tools_nocode_form_preview_inspect") {
        callVariables.conversationId = managedConversationId;
      }
      // next-steps tells whether a Tigo panel shows the steps: the conversation of the call, never one the model names.
      if (targetSequence === "tools_next_steps") {
        callVariables.conversationId = managedConversationId;
      }
      // the project mode checks the declaration of the panel of the conversation of the call (js/nocode_pm_tools.js)
      // and nocode-form-publish takes the pass of the go of the user there (the lock of the go, contract 3.7)
      if (targetSequence === "tools_nocode_requests_update" || targetSequence === "tools_nocode_decision_ask" ||
          targetSequence === "tools_nocode_validation_ask" || targetSequence === "tools_nocode_publish_ask" ||
          targetSequence === "tools_nocode_form_publish") {
        callVariables.conversationId = managedConversationId;
      }
      // A form read whole again at the same revision in the same conversation answers its outline (js/nocode_forms.js).
      if (targetSequence === "tools_nocode_form_get") {
        callVariables.conversationId = managedConversationId;
      }
      // skill-install answers the skills of the caller's kind (js/skill_package.js): the kind of its token, never an argument.
      if (targetSequence === "tools_skill_install") {
        callVariables.authKind = typeof mcpAuthentication !== "undefined" && mcpAuthentication && mcpAuthentication.kind
          ? String(mcpAuthentication.kind)
          : "";
      }
      // One writer per project while a constructor sub-agent builds it: its own session only.
      try {
        if (typeof C8O.subagents === "undefined" || !C8O.subagents.projectsOfCall) {
          include("js/subagents.js");
        }
        var writtenProjects = C8O.subagents.projectsOfCall(targetSequence, toolArgs || {});
        if (writtenProjects.length) {
          var subagentRunHeader = context && context.httpServletRequest
            ? String(context.httpServletRequest.getHeader("X-Convertigo-Subagent-Run") || "") : "";
          var lockHost = C8O.subagents.javaHost();
          for (var wp = 0; wp < writtenProjects.length; wp++) {
            var blocked = C8O.subagents.projectWriteBlocked(writtenProjects[wp], subagentRunHeader, lockHost);
            if (blocked) {
              callSequence = "mcp_error_response";
              responseStatus = "409";
              callVariables = {
                status: "409",
                code: "-32010",
                message: blocked.message,
                dataJson: JSON.stringify({ project: writtenProjects[wp], runId: blocked.runId }),
                requestIdJson: requestIdJson
              };
              break;
            }
          }
        }
      } catch (_ignoreProjectLock) {}
      if (callSequence === targetSequence && managedRevealMode && REVEAL_CAPABLE_SEQUENCES[targetSequence] === true
          && (REVEAL_FORCED_SEQUENCES[targetSequence] === true
            || callVariables.reveal === undefined || callVariables.reveal === null || String(callVariables.reveal).trim().length === 0)) {
        callVariables.reveal = "true";
      }
      delete callVariables._showExperimental;
      if (callSequence === targetSequence && managedShowExperimental && EXPERIMENTAL_CAPABLE_SEQUENCES[targetSequence] === true) {
        callVariables._showExperimental = "true";
      }
      // "Confirmer avant de modifier": while the No Code user has it on, a write of Tigo waits for their answer on a card of
      // the Tigo panel (js/nocode_write_confirm.js), whatever the agent's provider. Off unless the Assistant wrote it on.
      // M3 (2026-12-14-2): a client outside Tigo (its token is no Tigo token of C8Oforms: no client "tigo") is not held.
      if (callSequence === targetSequence && typeof mcpAuthentication !== "undefined" && mcpAuthentication && mcpAuthentication.kind === "nocode") {
        var heldAnswer = null;
        var nocodeExternal = !(mcpAuthentication.payload && String(mcpAuthentication.payload.client || "").trim() === "tigo");
        try {
          if (typeof C8O.nocodeWriteConfirm === "undefined" || !C8O.nocodeWriteConfirm.run) {
            include("js/nocode_write_confirm.js");
          }
          heldAnswer = C8O.nocodeWriteConfirm.run(targetSequence, callVariables, { user: mcpAuthentication.user, conversationId: managedConversationId, external: nocodeExternal }, C8O.nocodeWriteConfirm.javaHost());
        } catch (heldError) {
          // A user who asked to confirm never gets an unconfirmed write.
          var confirmOn = true;
          try {
            // a group change waits for a card whatever the user's choice (js/nocode_groups.js)
            confirmOn = (C8O.nocodeWriteConfirm.ALWAYS_CONFIRM && C8O.nocodeWriteConfirm.ALWAYS_CONFIRM[targetSequence] === true)
              || (!(nocodeExternal && !managedConversationId) && C8O.nocodeWriteConfirm.isOn(context.server, mcpAuthentication.user));
          } catch (_unknownChoice) {}
          if (confirmOn && C8O.nocodeWriteConfirm.WRITE_TOOLS && C8O.nocodeWriteConfirm.WRITE_TOOLS[targetSequence]) {
            heldAnswer = { status: "refused", saved: false, reason: "confirm_unavailable", message: "The confirmation of this change could not be asked: nothing was saved. Tell the user in one sentence." };
          }
          try {
            com.twinsoft.convertigo.engine.Engine.logEngine.warn("[lib_ConvertigoMCP] change confirmation failed: " + heldError);
          } catch (_ignoreHeldLog) {}
        }
        if (heldAnswer) {
          callSequence = "nocode_write_held";
          callVariables = { answer: JSON.stringify(heldAnswer) };
        }
      }
      // In a Studio, "Confirmer avant de modifier" or "Lecture seule" of the Tigo panel (js/studio_write_confirm.js): a
      // write of a Tigo agent or of its sub-agents (their managed token) waits for the user's answer on a card, or is
      // refused. Off unless the Assistant wrote another choice; the durable tokens of other MCP clients are not concerned.
      // Nothing to read before the Assistant first writes a choice.
      var studioChoiceKnown = false;
      try {
        studioChoiceKnown = context.server.get("lib_ConvertigoAssistant.writeConfirm") != null;
      } catch (_noServerStore) {
        studioChoiceKnown = true;
      }
      if (callSequence === targetSequence && studioChoiceKnown && typeof mcpAuthentication !== "undefined" && mcpAuthentication && mcpAuthentication.kind === "managed") {
        var studioAnswer = null;
        try {
          if (typeof C8O.studioWriteConfirm === "undefined" || !C8O.studioWriteConfirm.run) {
            include("js/studio_write_confirm.js");
          }
          var studioHost = C8O.studioWriteConfirm.javaHost();
          if (targetSequence === "tools_batch_call" && C8O.studioWriteConfirm.mode(context.server) !== "off") {
            studioAnswer = C8O.studioWriteConfirm.inlineCallsFile(callVariables, studioHost);
          }
          if (!studioAnswer) {
            var studioRunHeader = context && context.httpServletRequest
              ? String(context.httpServletRequest.getHeader("X-Convertigo-Subagent-Run") || "") : "";
            studioAnswer = C8O.studioWriteConfirm.run(targetSequence, callVariables, { conversationId: managedConversationId, subagentRun: studioRunHeader }, studioHost);
          }
        } catch (studioError) {
          // A user who asked to confirm, or to change nothing, never gets an unconfirmed write.
          var studioMode = "confirm";
          try {
            studioMode = C8O.studioWriteConfirm.mode(context.server);
          } catch (_unknownStudioChoice) {}
          var studioWrite = true;
          try {
            studioWrite = C8O.studioWriteConfirm.WRITE_TOOLS[targetSequence] !== undefined;
          } catch (_unknownStudioWrites) {}
          if (studioMode !== "off" && studioWrite) {
            studioAnswer = { status: "refused", saved: false, reason: "confirm_unavailable", message: "The confirmation of this change could not be asked: nothing was saved. Tell the user in one sentence." };
          }
          try {
            com.twinsoft.convertigo.engine.Engine.logEngine.warn("[lib_ConvertigoMCP] Studio change confirmation failed: " + studioError);
          } catch (_ignoreStudioLog) {}
        }
        if (studioAnswer) {
          callSequence = "nocode_write_held";
          callVariables = { answer: JSON.stringify(studioAnswer) };
        }
      }
      if (callSequence === targetSequence) {
        injectMeta(callVariables);
      }
    }
  }
} else if (methodName === "logging/setLevel") {
  callSequence = "mcp_logging_set_level";
  responseStatus = "200";
  callVariables = { requestIdJson: requestIdJson, paramsJson: paramsJson };
} else {
  callSequence = "mcp_error_response";
  responseStatus = "404";
  callVariables = {
    status: "404",
    code: "-32601",
    message: "Method not implemented",
    dataJson: JSON.stringify({ method: methodName }),
    requestIdJson: requestIdJson
  };
}
