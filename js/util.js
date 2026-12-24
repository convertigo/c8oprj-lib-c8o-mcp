/*
 * Generic utility helpers shared across lib_ConvertigoMCP scripts.
 * Can be safely included multiple times (idempotent definitions).
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.util = C8O.util || {};
C8O.project = C8O.project || {};

C8O.project.resolveProjectDirectory = function (options) {
  var File = Packages.java.io.File;
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var opts = options || {};
  var projectInstance = null;
  var projectName = opts.projectName || (context && context.projectName) || (context && context.project) || "lib_ConvertigoMCP";
  if (opts.project) {
    projectInstance = opts.project;
  } else if (opts.projectName) {
    projectInstance = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(projectName));
  } else if (context && context.requestedObject && context.requestedObject.getProject) {
    try {
      projectInstance = context.requestedObject.getProject();
    } catch (_ignore) {
      projectInstance = null;
    }
  }
  if (!projectInstance) {
    projectInstance = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(projectName));
  }
  if (projectInstance == null) {
    throw new Error("Unable to resolve project '" + projectName + "'");
  }
  var dirFile = null;
  if (projectInstance.getDirFile) {
    var df = projectInstance.getDirFile();
    if (df != null) {
      dirFile = df;
    }
  }
  if (!dirFile && projectInstance.getDirPath) {
    var dirPath = projectInstance.getDirPath();
    if (dirPath != null) {
      dirFile = new File(String(dirPath));
    }
  }
  if (!dirFile && projectInstance.getProjectDirectory) {
    var value = projectInstance.getProjectDirectory();
    if (value != null) {
      dirFile = value instanceof File ? value : new File(String(value));
    }
  }
  if (!dirFile) {
    throw new Error("Project directory is not available for '" + projectName + "'");
  }
  return dirFile;
};

C8O.project._readProcessStream = function (stream) {
  if (!stream) {
    return "";
  }
  var Scanner = Packages.java.util.Scanner;
  var scanner = null;
  try {
    scanner = new Scanner(stream, "UTF-8").useDelimiter("\\A");
    return scanner.hasNext() ? String(scanner.next()) : "";
  } finally {
    if (scanner && scanner.close) {
      try {
        scanner.close();
      } catch (_ignoreScannerClose) {}
    }
  }
};

C8O.project._runCommand = function (args, cwd) {
  var ArrayList = Packages.java.util.ArrayList;
  var File = Packages.java.io.File;
  var ProcessBuilder = Packages.java.lang.ProcessBuilder;
  var command = new ArrayList();
  var items = args || [];
  for (var i = 0; i < items.length; i++) {
    command.add(String(items[i]));
  }
  var builder = new ProcessBuilder(command);
  if (cwd) {
    builder.directory(cwd instanceof File ? cwd : new File(String(cwd)));
  }
  var process = builder.start();
  var stdout = C8O.project._readProcessStream(process.getInputStream());
  var stderr = C8O.project._readProcessStream(process.getErrorStream());
  var exitCode = process.waitFor();
  return {
    exitCode: Number(exitCode || 0),
    stdout: C8O.util.toTrimmedString(stdout),
    stderr: C8O.util.toTrimmedString(stderr)
  };
};

C8O.project.bumpRightmostVersionSegment = function (versionText) {
  var version = C8O.util.toTrimmedString(versionText);
  if (!version.length) {
    return "";
  }
  var parts = version.split(".");
  if (!parts.length) {
    return "";
  }
  var lastIndex = parts.length - 1;
  if (!/^\d+$/.test(parts[lastIndex])) {
    return "";
  }
  var nextValue = parseInt(parts[lastIndex], 10) + 1;
  parts[lastIndex] = String(nextValue);
  return parts.join(".");
};

C8O.project.readHeadProjectVersion = function (projectDir) {
  var root = C8O.util.toTrimmedString(projectDir);
  if (!root.length) {
    return {
      gitRoot: "",
      headVersion: "",
      tracked: false,
      reason: "missing-project-dir"
    };
  }
  try {
    var gitRootResult = C8O.project._runCommand(["git", "-C", root, "rev-parse", "--show-toplevel"], root);
    if (gitRootResult.exitCode !== 0 || !gitRootResult.stdout.length) {
      return {
        gitRoot: "",
        headVersion: "",
        tracked: false,
        reason: "not-git"
      };
    }
    var gitRoot = gitRootResult.stdout;
    var trackedResult = C8O.project._runCommand(["git", "-C", gitRoot, "ls-files", "--error-unmatch", "c8oProject.yaml"], gitRoot);
    if (trackedResult.exitCode !== 0) {
      return {
        gitRoot: gitRoot,
        headVersion: "",
        tracked: false,
        reason: "project-file-not-tracked"
      };
    }
    var headResult = C8O.project._runCommand(["git", "-C", gitRoot, "show", "HEAD:c8oProject.yaml"], gitRoot);
    if (headResult.exitCode !== 0 || !headResult.stdout.length) {
      return {
        gitRoot: gitRoot,
        headVersion: "",
        tracked: false,
        reason: "head-project-file-unavailable"
      };
    }
    var match = /(?:^|\n)\s*version:\s*([^\n#]+)/.exec(headResult.stdout);
    return {
      gitRoot: gitRoot,
      headVersion: match && match[1] ? C8O.util.toTrimmedString(match[1]) : "",
      tracked: true,
      reason: ""
    };
  } catch (commandError) {
    return {
      gitRoot: "",
      headVersion: "",
      tracked: false,
      reason: String(commandError)
    };
  }
};

C8O.project.checkUpdateProjectVersion = function (projectInstance) {
  var result = {
    checked: false,
    bumped: false,
    dirty: false,
    previousVersion: "",
    version: "",
    headVersion: "",
    gitRoot: "",
    reason: "",
    message: ""
  };
  if (!projectInstance) {
    result.reason = "missing-project";
    return result;
  }
  try {
    result.previousVersion = C8O.util.toTrimmedString(projectInstance.getVersion ? projectInstance.getVersion() : "");
    result.version = result.previousVersion;
  } catch (_ignoreCurrentVersion) {}
  try {
    result.dirty = projectInstance.hasChanged === true;
  } catch (_ignoreDirtyFlag) {
    result.dirty = false;
  }
  if (!result.dirty) {
    result.reason = "project-clean";
    return result;
  }
  var projectDir = null;
  try {
    projectDir = C8O.project.resolveProjectDirectory({ project: projectInstance, projectName: String(projectInstance.getName()) });
  } catch (resolveError) {
    result.reason = String(resolveError);
    return result;
  }
  var gitInfo = C8O.project.readHeadProjectVersion(String(projectDir));
  result.checked = true;
  result.gitRoot = C8O.util.toTrimmedString(gitInfo.gitRoot);
  result.headVersion = C8O.util.toTrimmedString(gitInfo.headVersion);
  if (!gitInfo.tracked) {
    result.reason = gitInfo.reason || "not-tracked";
    return result;
  }
  if (!result.previousVersion.length) {
    result.reason = "missing-project-version";
    return result;
  }
  if (!result.headVersion.length) {
    result.reason = "missing-head-version";
    return result;
  }
  if (result.previousVersion !== result.headVersion) {
    result.reason = "version-already-diverged";
    return result;
  }
  var nextVersion = C8O.project.bumpRightmostVersionSegment(result.previousVersion);
  if (!nextVersion.length || nextVersion === result.previousVersion) {
    result.reason = "unsupported-version-format";
    return result;
  }
  try {
    if (typeof projectInstance.setVersion === "function") {
      projectInstance.setVersion(nextVersion);
    } else {
      result.reason = "setVersion-unavailable";
      return result;
    }
    result.bumped = true;
    result.version = nextVersion;
    result.message = "Project version auto-bumped from " + result.previousVersion + " to " + nextVersion + " before save.";
    return result;
  } catch (bumpError) {
    result.reason = String(bumpError);
    return result;
  }
};

/**
 * Returns a trimmed string representation or an empty string when null/undefined.
 */
C8O.util.toTrimmedString = function (value) {
  return value == null ? "" : String(value).trim();
};

/**
 * Parses auto-save flags ("false", "0", "no") into booleans.
 */
C8O.util.parseAutoSaveFlag = function (value, defaultValue) {
  if (value === undefined || value === null) {
    return defaultValue === undefined ? true : !!defaultValue;
  }
  var text = C8O.util.toTrimmedString(value).toLowerCase();
  if (text === "false" || text === "0" || text === "no") {
    return false;
  }
  if (text === "true" || text === "1" || text === "yes") {
    return true;
  }
  return defaultValue === undefined ? true : !!defaultValue;
};

/**
 * Backward-compatible alias for legacy commit flag parsing.
 */
C8O.util.parseCommitFlag = function (value, defaultValue) {
  return C8O.util.parseAutoSaveFlag(value, defaultValue);
};

/**
 * Attempts to JSON.parse the provided text. On failure, pushes an error descriptor when provided.
 */
C8O.util.tryParseJson = function (text, errors, label) {
  if (text == null || String(text).trim().length === 0) {
    return null;
  }
  try {
    return JSON.parse(String(text));
  } catch (parseError) {
    if (errors && errors.push) {
      errors.push({ name: label || "__parse__", message: String(parseError) });
    }
    return null;
  }
};

/**
 * Normalizes a value into boolean. Returns defaultValue when null/undefined.
 */
C8O.util.toBoolean = function (value, defaultValue) {
  if (value === null || value === undefined) {
    return defaultValue;
  }
  var text = String(value).toLowerCase();
  if (text === "true" || text === "1" || text === "yes") {
    return true;
  }
  if (text === "false" || text === "0" || text === "no") {
    return false;
  }
  return defaultValue;
};

/**
 * Whether the setup sequences write X-Convertigo-No-Log: true in the MCP client
 * configuration, so that Convertigo 8.4.6+ mutes the engine logs of every MCP
 * request of that client (MdcFilter). The setup option is explicit and defaults to true.
 */
C8O.util.mcpNoLogEnabled = function (value) {
  return C8O.util.toBoolean(value, true);
};

C8O.util.isPlainObject = function (value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
};

/**
 * Coerces a request value to a plain object.
 * Accepts plain objects, JSON object strings, and double-stringified JSON object strings.
 */
C8O.util.parseObjectInput = function (value, options) {
  var opts = options || {};
  var label = C8O.util.toTrimmedString(opts.label || "value");
  if (!label.length) {
    label = "value";
  }
  var allowEmpty = opts.allowEmpty !== false;
  var allowArray = opts.allowArray === true;
  var maxDepth = 3;

  function objectFromJavaMap(mapValue) {
    var out = {};
    try {
      var it = mapValue.keySet().iterator();
      while (it.hasNext()) {
        var key = it.next();
        out[String(key)] = mapValue.get(key);
      }
      return out;
    } catch (_ignoreMap) {
      return null;
    }
  }

  if (value != null) {
    try {
      var JavaMap = Packages.java.util.Map;
      if (value instanceof JavaMap) {
        var mapped = objectFromJavaMap(value);
        if (mapped != null) {
          return mapped;
        }
      }
    } catch (_ignoreJavaMap) {}

    // Keep only plain JS objects; Java wrappers (String, JSONObject...) must be parsed from text.
    var tag = "";
    try {
      tag = Object.prototype.toString.call(value);
    } catch (_ignoreTag) {
      tag = "";
    }
    if (tag === "[object Object]") {
      return value;
    }
    if (allowArray && tag === "[object Array]") {
      return value;
    }
  }

  var text = C8O.util.toTrimmedString(value);
  if (!text.length) {
    if (allowEmpty) {
      return {};
    }
    throw new Error(label + " is required");
  }

  var candidate = text;
  var depth = 0;
  while (depth < maxDepth) {
    var parsed = null;
    try {
      parsed = JSON.parse(candidate);
    } catch (parseError) {
      throw new Error(label + " must be a JSON object: " + parseError);
    }
    if (C8O.util.isPlainObject(parsed)) {
      return parsed;
    }
    if (allowArray && Array.isArray(parsed)) {
      return parsed;
    }
    if (typeof parsed === "string") {
      var nested = C8O.util.toTrimmedString(parsed);
      if (nested.length) {
        candidate = nested;
        depth++;
        continue;
      }
    }
    break;
  }

  throw new Error(label + (allowArray ? " must be a JSON object or array" : " must be a JSON object"));
};

/**
 * Converts a Rhino/Java value into a printable preview string.
 */
C8O.util.previewValue = function (value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch (_ignore) {
      return String(value);
    }
  }
  return String(value);
};

/**
 * Recursively converts Rhino/Java values into JSON-safe plain JS values.
 */
C8O.util.toJsonSafe = function (value, options) {
  var opts = options || {};
  var warnings = opts.warnings && opts.warnings.push ? opts.warnings : null;
  var path = C8O.util.toTrimmedString(opts.path || "$");
  var maxDepth = opts.maxDepth == null ? 12 : opts.maxDepth;
  var seen = opts._seen || [];

  function addWarning(message) {
    if (warnings) {
      warnings.push(path + ": " + message);
    }
  }

  function convert(current, currentPath, depth) {
    var localOpts = {
      warnings: warnings,
      maxDepth: maxDepth,
      _seen: seen
    };
    localOpts.path = currentPath;
    return C8O.util.toJsonSafe(current, localOpts);
  }

  try {
    var NativeJavaObject = Packages.org.mozilla.javascript.NativeJavaObject;
    if (value instanceof NativeJavaObject) {
      value = value.unwrap();
    }
  } catch (_ignoreNativeJavaObject) {}

  if (value === null || value === undefined) {
    return null;
  }
  if (maxDepth <= 0) {
    addWarning("max depth reached during JSON-safe conversion");
    return C8O.util.previewValue(value);
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  try {
    if (value instanceof Packages.java.lang.Number) {
      return Number(value);
    }
  } catch (_ignoreJavaNumber) {}
  try {
    if (value instanceof Packages.java.lang.Boolean) {
      return Boolean(value.booleanValue());
    }
  } catch (_ignoreJavaBoolean) {}
  try {
    if (value instanceof Packages.java.lang.CharSequence) {
      return String(value);
    }
  } catch (_ignoreJavaCharSequence) {}

  if (Array.isArray(value)) {
    var jsArray = [];
    for (var i = 0; i < value.length; i++) {
      jsArray.push(convert(value[i], path + "[" + i + "]", maxDepth - 1));
    }
    return jsArray;
  }

  try {
    if (value instanceof Packages.java.util.Map) {
      var mapped = {};
      var mapIterator = value.entrySet().iterator();
      while (mapIterator.hasNext()) {
        var mapEntry = mapIterator.next();
        var mapKey = String(mapEntry.getKey());
        mapped[mapKey] = convert(mapEntry.getValue(), path + "." + mapKey, maxDepth - 1);
      }
      return mapped;
    }
  } catch (_ignoreJavaMap) {}

  try {
    if (value instanceof Packages.java.util.Collection) {
      var coll = [];
      var collIterator = value.iterator();
      var index = 0;
      while (collIterator.hasNext()) {
        coll.push(convert(collIterator.next(), path + "[" + index + "]", maxDepth - 1));
        index++;
      }
      return coll;
    }
  } catch (_ignoreJavaCollection) {}

  if (typeof value === "object") {
    for (var si = 0; si < seen.length; si++) {
      if (seen[si] === value) {
        addWarning("circular reference replaced with preview string");
        return C8O.util.previewValue(value);
      }
    }
    seen.push(value);
    try {
      var tag = "";
      try {
        tag = Object.prototype.toString.call(value);
      } catch (_ignoreTag) {
        tag = "";
      }
      if (tag === "[object Object]") {
        var plain = {};
        for (var key in value) {
          if (Object.prototype.hasOwnProperty.call(value, key)) {
            plain[key] = convert(value[key], path + "." + key, maxDepth - 1);
          }
        }
        return plain;
      }
    } finally {
      seen.pop();
    }
  }

  addWarning("non-plain value converted to preview string");
  return C8O.util.previewValue(value);
};

/**
 * Builds a standard result envelope for operations that need status/message metadata.
 */
C8O.util.makeFileResult = function (status, message, extras) {
  var result = {
    status: status || "ok",
    message: message || "",
    timestamp: java.lang.System.currentTimeMillis()
  };
  if (extras && typeof extras === "object") {
    for (var key in extras) {
      if (Object.prototype.hasOwnProperty.call(extras, key)) {
        result[key] = extras[key];
      }
    }
  }
  return result;
};


C8O.requestable = C8O.requestable || {};

// The engine inherits the MCP request's MDC. Lift just its log flag while running an application target.
C8O.requestable.beginTargetLogs = function (project, variables) {
  if (/^lib_Convertigo(?:Assistant|AgentBridge|MCP)$/.test(String(project)) || String((variables || {}).__nolog) === "true") {
    return null;
  }
  var mdc = Packages.org.apache.log4j.MDC;
  var previous = mdc.get("nolog");
  if (previous != null) { mdc.remove("nolog"); }
  return previous;
};

C8O.requestable.endTargetLogs = function (previous) {
  if (previous != null) { Packages.org.apache.log4j.MDC.put("nolog", previous); }
};

/**
 * The requestable a client names, <project>.<sequence> or <project>.<connector>.<transaction>, also written as the
 * Studio QName other tools return (<project>.sq:<sequence>, <project>.cn:<connector>.tr:<transaction>).
 */
C8O.requestable.parseTarget = function (value) {
  var text = C8O.util.toTrimmedString(value);
  if (!text.length) {
    throw new Error('requestable is required');
  }
  var parts = text.split('.');
  if (parts.length < 2) {
    throw new Error('requestable must be <project>[.<connector>].<requestable>');
  }
  var target = { requestable: text, project: parts[0], connector: null, name: null, isSequence: parts.length == 2 };
  if (target.isSequence) {
    target.name = parts[1].replace(/^sq:/, '');
  } else {
    target.connector = parts[1].replace(/^cn:/, '');
    target.name = parts.slice(2).join('.').replace(/^tr:/, '');
  }
  if (!target.name.length) {
    throw new Error('requestable name is missing');
  }
  return target;
};

C8O.requestable._findChild = function (container, options) {
  var opts = options || {};
  function matches(node) {
    if (!node) {
      return false;
    }
    var matchesName = !opts.name;
    if (!matchesName) {
      try {
        matchesName = node.getName && String(node.getName()) === opts.name;
      } catch (_ignoreName) {
        matchesName = false;
      }
    }
    var matchesClass = !opts.className;
    if (!matchesClass) {
      try {
        matchesClass = node.getClass() && String(node.getClass().getName()) === opts.className;
      } catch (_ignoreClass) {
        matchesClass = false;
      }
    }
    return matchesName && matchesClass;
  }

  function walk(node) {
    if (!node) {
      return null;
    }
    if (matches(node)) {
      return node;
    }
    var children = null;
    try {
      children = node.getDatabaseObjectChildren ? node.getDatabaseObjectChildren() : null;
    } catch (_ignoreChildren) {
      children = null;
    }
    if (!children) {
      return null;
    }
    for (var i = 0; i < children.size(); i++) {
      var child = children.get(i);
      var found = walk(child);
      if (found) {
        return found;
      }
    }
    return null;
  }

  if (!container) {
    return null;
  }
  var roots = null;
  try {
    roots = container.getDatabaseObjectChildren ? container.getDatabaseObjectChildren() : null;
  } catch (_ignoreRoot) {
    roots = null;
  }
  if (!roots) {
    return null;
  }
  for (var i = 0; i < roots.size(); i++) {
    var target = walk(roots.get(i));
    if (target) {
      return target;
    }
  }
  return null;
};

// A step of a running sequence is a clone that shares its variable order with the step of the project and with every
// other running clone (RequestableStep.clone keeps orderedVariables). Removing or adding variables on it changed that one
// list for every call: it grew with each call and two calls at once broke it. The clone gets its own order first.
C8O.requestable._ownVariableOrder = function (step) {
  if (!step || typeof step.setOrderedVariables !== 'function') {
    return;
  }
  var XMLVector = Packages.com.twinsoft.convertigo.beans.common.XMLVector;
  var priorities = new XMLVector();
  var vars = null;
  try {
    vars = step.getVariables ? step.getVariables() : null;
  } catch (_ignoreVars) {
    vars = null;
  }
  for (var i = 0; vars && i < vars.size(); i++) {
    priorities.add(java.lang.Long.valueOf(vars.get(i).priority));
  }
  var order = new XMLVector();
  order.add(priorities);
  step.setOrderedVariables(order);
};

C8O.requestable._clearVariables = function (step) {
  if (!step) {
    return;
  }
  C8O.requestable._ownVariableOrder(step);
  var vars = null;
  try {
    vars = step.getVariables ? step.getVariables() : null;
  } catch (_ignoreVars) {
    vars = null;
  }
  if (!vars) {
    return;
  }
  var iter = vars.iterator();
  var buffer = [];
  while (iter.hasNext()) {
    buffer.push(iter.next());
  }
  for (var i = 0; i < buffer.length; i++) {
    step.remove(buffer[i]);
  }
};

C8O.requestable._addVariables = function (step, map) {
  if (!step || !map) {
    return;
  }
  C8O.requestable._ownVariableOrder(step);
  var StepVariable = Packages.com.twinsoft.convertigo.beans.variables.StepVariable;
  function addSingle(key, rawValue) {
    if (rawValue === null || rawValue === undefined) {
      return;
    }
    var sv = new StepVariable();
    sv.setName(String(key));
    sv.setValueOrNull(String(rawValue));
    step.addVariable(sv);
  }
  for (var key in map) {
    if (!Object.prototype.hasOwnProperty.call(map, key)) {
      continue;
    }
    var value = map[key];
    if (value === null || value === undefined) {
      continue;
    }
    try {
      this[key] = value;
    } catch (_ignoreAssign) {}
    // An array is one variable holding its JSON text, as a Flow input of type array reads it: one variable per
    // item, all with the same name, gave the call its first item only.
    if (typeof value === 'object') {
      addSingle(key, JSON.stringify(value));
    } else {
      addSingle(key, value);
    }
  }
};

C8O.requestable._resetExecutionState = function (executionPlan, seqStep, txStep) {
  if (!executionPlan || !C8O.dbo) {
    return;
  }
  if (executionPlan.isSequence) {
    try {
      var seqQName = executionPlan.project + ".sq:" + executionPlan.name;
      var seqDbo = C8O.dbo.resolve(seqQName, { optional: true });
      C8O.dbo._resetIfNeeded(seqStep, []);
      C8O.dbo._resetIfNeeded(seqDbo, []);
      if (seqDbo && seqDbo.getProject) {
        C8O.dbo._resetIfNeeded(seqDbo.getProject(), []);
      }
    } catch (_ignoreSeqReset) {}
    return;
  }
  try {
    var txQName = executionPlan.project + ".cn:" + executionPlan.connector + ".tr:" + executionPlan.name;
    var txDbo = C8O.dbo.resolve(txQName, { optional: true });
    C8O.dbo._resetIfNeeded(txStep, []);
    C8O.dbo._resetIfNeeded(txDbo, []);
    if (txDbo && txDbo.getConnector) {
      C8O.dbo._resetIfNeeded(txDbo.getConnector(), []);
    }
    if (txDbo && txDbo.getProject) {
      C8O.dbo._resetIfNeeded(txDbo.getProject(), []);
    }
  } catch (_ignoreTxReset) {}
};

/**
 * Configures the CallSequence/CallTransaction steps inside tools_requestable_execute
 * so that sequences/transactions can be invoked without relying on a separate internal_call.
 */
// Tables a SQL text empties or drops: DELETE FROM t with no WHERE (or one that is always true: 1=1, TRUE), TRUNCATE t,
// DROP TABLE t, u (and DROP SCHEMA as *). The forms of the usual databases, not a SQL parser: names between "", `` or [],
// an alias, no FROM or no TABLE. In doubt the table is listed; a DELETE with a real condition never is.
// A gap is a space, or nothing before a quoted name (DELETE FROM`t`).
C8O.requestable._sqlPatterns = (function () {
  var name = '(?:"[^"]+"|`[^`]+`|\\[[^\\]]+\\]|[^\\s.,;(){}=\'"`\\[\\]]{1,256})';
  var table = name + '(?: ?\\. ?' + name + ')*';
  var gap = '(?: |(?=["`\\[]))';
  return {
    name: new RegExp(name, 'g'),
    remove: new RegExp('^DELETE (?:(?:LOW_PRIORITY|QUICK|IGNORE) )*(?:(?:' + name + ' )?FROM' + gap + ')?(?:ONLY )?(?!FROM\\b)(' + table +
      ')(?: ?(?:AS )?(?!(?:WHERE|FROM)\\b)(?:"[^"]+"|`[^`]+`|\\[[^\\]]+\\]|[A-Za-z_]\\w{0,127}))?(?: ?WHERE\\b(.*?))?(?: RETURNING\\b.*)?$', 'i'),
    drop: /^(?:TRUNCATE(?: TABLE)?|DROP (?:TEMPORARY )?TABLE)(?: IF EXISTS)?(?= |["`\[])/i,
    list: new RegExp('(?:^|,) ?(?:ONLY )?(' + table + ')', 'gi'),
    schema: /^(?:DROP|TRUNCATE) SCHEMA\b/i,
    always: /^(?:TRUE|[1-9]\d*|('?\w+'?)=\1)$/i
  };
})();

// One statement without its comments, a string kept when it is one word ('1') and emptied otherwise. mysql: \ escapes a
// quote in a string and # opens a comment. A string or a comment left open goes to the end.
C8O.requestable._sqlWithoutText = function (statement, mysql) {
  var opening = mysql ? /['"`#]|--|\/\*/g : /['"`]|--|\/\*/g;
  var out = [];
  var from = 0;
  var found;
  while ((found = opening.exec(statement)) !== null) {
    var open = found[0];
    var start = found.index;
    out.push(statement.substring(from, start));
    if (open === '--' || open === '#') {
      // the engine puts a statement on one line before it runs it: the comment goes to its end
      return out.join('');
    }
    var bracket = open === "'" ? /\[[^\]'"]{0,128}$/.exec(statement.substring(Math.max(from, start - 130), start)) : null;
    var closed = bracket ? /^'[^\]'"]{0,128}\]/.exec(statement.substr(start, 130)) : null;
    if (closed) {
      // [l'ordre] is a name
      out.push(closed[0]);
      from = opening.lastIndex = start + closed[0].length;
      continue;
    }
    var close = open === '/*' ? '*/' : open;
    var end = statement.indexOf(close, start + open.length);
    while (mysql && (open === "'" || open === '"') && end > 0 && /(?:^|[^\\])(?:\\\\)*\\$/.test(statement.substring(Math.max(start + 1, end - 64), end))) {
      end = statement.indexOf(close, end + 1);
    }
    if (end < 0) {
      return out.join('');
    }
    var text = statement.substring(start, end + close.length);
    out.push(open === '/*' ? ' ' : open === "'" && !/^'\w*'$/.test(text) ? "''" : text);
    from = opening.lastIndex = end + close.length;
  }
  out.push(statement.substring(from));
  return out.join('');
};

// The tables as written in the SQL, in the order they are emptied. The engine cuts the SQL at every ;, in a string or a
// comment too, and puts each statement on one line, so that a -- comment hides all that follows it, a WHERE included. In
// doubt, more is listed: a \ or a # does not read the same in every database (both readings count), a statement the engine
// skips because it starts with a -- line is read without that line, and a string or a comment left open does not end the
// reading: the engine may skip the statement, or the database read it otherwise (SQLite closes a comment at the end;
// $$, q'', a comment within a comment).
C8O.requestable._resetTargets = function (sql) {
  var patterns = C8O.requestable._sqlPatterns;
  var targets = [];
  var add = function (target) {
    if (targets.indexOf(target) < 0) {
      targets.push(target);
    }
  };
  var statements = String(sql || '').split(';');
  for (var i = 0; i < statements.length; i++) {
    var text = statements[i].replace(/^\s*(?:--[^\n]*\n\s*)+/, '');
    var readings = [C8O.requestable._sqlWithoutText(text, false)];
    if (/[\\#]/.test(text)) {
      readings.push(C8O.requestable._sqlWithoutText(text, true));
    }
    for (var r = 0; r < readings.length; r++) {
      var statement = readings[r].replace(/\s+/g, ' ').trim();
      if (patterns.schema.test(statement)) {
        add('*');
        continue;
      }
      var remove = patterns.remove.exec(statement);
      if (remove) {
        if (remove[2] === undefined || remove[2] === null || patterns.always.test(remove[2].replace(/[\s()]/g, ''))) {
          add(remove[1]);
        }
        continue;
      }
      var drop = patterns.drop.exec(statement);
      if (drop) {
        var names = statement.substring(drop[0].length);
        var found;
        patterns.list.lastIndex = 0;
        while ((found = patterns.list.exec(names)) !== null) {
          add(found[1]);
        }
      }
    }
  }
  return targets;
};

// The table alone, without its schema and its quotes.
C8O.requestable._tableName = function (target) {
  return target === '*' ? '*' : target.match(C8O.requestable._sqlPatterns.name).pop().replace(/["`\[\]]/g, '');
};

C8O.requestable.resetTables = function (sql) {
  return C8O.requestable._resetTargets(sql).map(C8O.requestable._tableName);
};

// An agent ran init_schema by hand on an app in use to apply a schema change: its seed deleted every row and put the
// demo rows back (usage tests 29/10). A transaction that empties or drops a table holding rows runs only with
// allowDataReset:true; the rows are counted through the connector's JDBC metadata. The refusal leaves its mark in the
// context of the call (NOT_RUN_KEY, JSON {kind: "data_reset", requestable, tables}), which the engine copies into the
// error document (error.context): crud-proof reads it there and shows the transaction as not run, neither failed nor
// proven (trial 4 of 23/12).
C8O.requestable.NOT_RUN_KEY = 'lib_ConvertigoMCP.notRun';
C8O.requestable._clearNotRun = function () {
  try {
    context.remove(C8O.requestable.NOT_RUN_KEY);
  } catch (_noContext) {}
};
// how (optional), when the transaction is not the target of the call itself: {before: index of the before item, via:
// the sequence that calls it, call: the requestable the call asked for, conditional: the step that calls it runs only
// under a condition (a branch, a loop), so the call may empty the tables, not surely}.
C8O.requestable.guardDataReset = function (executionPlan, how) {
  if (executionPlan.allowDataReset === true) {
    return;
  }
  how = how || {};
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var tx = null;
  var connector = null;
  try {
    var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(executionPlan.project, false);
    connector = project != null ? project.getConnectorByName(executionPlan.connector) : null;
    tx = connector != null ? connector.getTransactionByName(executionPlan.name) : null;
  } catch (_noTransaction) {}
  if (!tx || typeof tx.getSqlQuery !== 'function') {
    return;
  }
  var targets = C8O.requestable._resetTargets(tx.getSqlQuery());
  if (!targets.length) {
    return;
  }
  var counts = C8O.requestable._countRows(connector, targets.map(C8O.requestable._tableName), targets);
  var full = [];
  for (var t = 0; t < counts.length; t++) {
    if (counts[t].rows > 0) {
      full.push(counts[t].table + ' (' + counts[t].rows + ' rows)');
    }
  }
  if (full.length) {
    var inBefore = how.before !== undefined && how.before !== null;
    var asked = how.via ? String(how.via) : String(executionPlan.requestable);
    var mark = { kind: 'data_reset', requestable: asked, tables: full };
    if (how.via) {
      mark.transaction = String(executionPlan.requestable);
    }
    if (inBefore) {
      mark.before = how.before;
    }
    if (how.conditional === true) {
      mark.conditional = true;
    }
    try {
      context.set(C8O.requestable.NOT_RUN_KEY, JSON.stringify(mark));
    } catch (_noMark) {}
    var what = (inBefore ? 'before[' + how.before + '] ' : '') + (how.via ? how.via + ' calls ' + executionPlan.requestable +
      (how.conditional === true ? ' in a step that runs under a condition (a branch or a loop)' : '') + ', which' :
      executionPlan.requestable);
    var notRun = how.call ? ' Nothing was run, ' + how.call + ' included.' : '';
    throw new Error(what + (how.conditional === true ? ' may empty or drop' : ' empties or drops') + ' tables that hold rows: ' + full.join(', ') +
      '. On an app in use that deletes the user\'s data (an init_schema with a seed inserts the demo rows again). To change ' +
      'the schema, run upsert-crud, which keeps the rows and adds the columns, or a one-shot ALTER TABLE.' + notRun +
      (inBefore ? ' A reset never runs in before, and allowDataReset of the call does not cover before: when the user asked ' +
        'to reset these rows, reset them in a requestable-execute of their own, with allowDataReset:true, then make the call.'
        : ' Run it with allowDataReset:true only when the user asked to reset these rows.'));
  }
};

// The SQL transactions a target runs: the transaction itself, or the transactions a sequence calls, through its steps and
// the sequences it calls (enabled steps only). [{project, connector, name, conditional}]; none when the target cannot be
// read. conditional: every step that calls it sits in a container that runs only under a condition or may not run at
// all (If..., Then, Else, IsIn..., While, Loop, Iterator...); such a call is still counted: it may run.
C8O.requestable._calledTransactions = function (target) {
  var out = [];
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var projectOf = function (name) {
    try {
      return Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(name), false);
    } catch (_noProject) {
      return null;
    }
  };
  var CONDITIONAL = /^(If|IsIn|Then|Else|While|Loop|Iterator|SimpleIterator)/;
  // seen: false once visited in a step that always runs, true when visited only under a condition
  var seen = {};
  var visitSequence = function (projectName, sequenceName, depth, conditional) {
    var key = projectName + '.' + sequenceName;
    if (seen[key] === false || (seen[key] === true && conditional) || depth > 8 || String(projectName) === 'lib_ConvertigoMCP') {
      return;
    }
    seen[key] = conditional;
    var project = projectOf(projectName);
    var sequence = null;
    try {
      sequence = project != null ? project.getSequenceByName(String(sequenceName)) : null;
    } catch (_noSequence) {}
    if (sequence == null) {
      return;
    }
    visitSteps(sequence.getSteps(), depth, conditional);
  };
  var visitSteps = function (steps, depth, conditional) {
    if (steps == null) {
      return;
    }
    for (var i = 0; i < steps.size(); i++) {
      var step = steps.get(i);
      try {
        if (step.isEnabled && !step.isEnabled()) {
          continue;
        }
      } catch (_noEnabled) {}
      var className = String(step.getClass().getName());
      var parts;
      if (className === 'com.twinsoft.convertigo.beans.steps.TransactionStep') {
        parts = String(step.getSourceTransaction() || '').split('.');
        if (parts.length >= 3) {
          out.push({ project: parts[0], connector: parts[1], name: parts.slice(2).join('.'), conditional: conditional === true });
        }
      } else if (className === 'com.twinsoft.convertigo.beans.steps.SequenceStep') {
        parts = String(step.getSourceSequence() || '').split('.');
        if (parts.length >= 2) {
          visitSequence(parts[0], parts.slice(1).join('.'), depth + 1, conditional === true);
        }
      }
      try {
        if (typeof step.getSteps === 'function') {
          visitSteps(step.getSteps(), depth, conditional === true || CONDITIONAL.test(className.substring(className.lastIndexOf('.') + 1)));
        }
      } catch (_noChildren) {}
    }
  };
  try {
    if (!target.isSequence && target.connector) {
      var project = projectOf(target.project);
      var hasConnector = false;
      try {
        hasConnector = project != null && project.getConnectorByName(String(target.connector)) != null;
      } catch (_noConnector) {}
      // <project>.sequences.<name>: a sequence written like a transaction, run as the sequence (_configureExecutor)
      if (project != null && !hasConnector) {
        visitSequence(target.project, target.name, 0, false);
      } else {
        out.push({ project: target.project, connector: target.connector, name: target.name, conditional: false });
      }
    } else {
      visitSequence(target.project, target.name, 0, false);
    }
  } catch (_unreadable) {}
  // one entry per transaction: conditional only when every call of it is
  var byName = {};
  var unique = [];
  for (var u = 0; u < out.length; u++) {
    var named = out[u].project + '.' + out[u].connector + '.' + out[u].name;
    if (byName[named]) {
      byName[named].conditional = byName[named].conditional && out[u].conditional;
    } else {
      byName[named] = out[u];
      unique.push(out[u]);
    }
  }
  return unique;
};

// What a target would empty or drop, read on the SQL only, whatever rows the tables hold now (scheduler-apply: a table
// empty when a run is scheduled may be full when it runs). [{requestable, tables, conditional}], tables as resetTables
// gives them ('*': every table of the schema).
C8O.requestable.resetsBySql = function (target) {
  var out = [];
  var transactions = C8O.requestable._calledTransactions(target);
  for (var t = 0; t < transactions.length; t++) {
    var tx = transactions[t];
    var sql = null;
    try {
      var project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(tx.project, false);
      var connector = project != null ? project.getConnectorByName(tx.connector) : null;
      var transaction = connector != null ? connector.getTransactionByName(tx.name) : null;
      sql = transaction && typeof transaction.getSqlQuery === 'function' ? transaction.getSqlQuery() : null;
    } catch (_noTransaction) {}
    var tables = sql == null ? [] : C8O.requestable.resetTables(sql);
    if (tables.length) {
      out.push({ requestable: tx.project + '.' + tx.connector + '.' + tx.name, tables: tables, conditional: tx.conditional === true });
    }
  }
  return out;
};

// Every transaction the call would run that empties or drops tables holding rows, checked once, before anything runs:
// the target and what a target sequence calls, then each before item and what it calls (a reset in before replaced the
// rows with the demo rows, with nothing said: trial 5 of 23/12). allowDataReset of the call covers its target only, never
// before. The one place the data-reset guard runs for requestable-execute, and through it for batch-call, crud-proof,
// seed-proof, sub-agents and the internal calls of upsert-crud.
C8O.requestable.guardDataResets = function (executionPlan) {
  // the mark of a refusal belongs to the call that gave it: a context reused by the next call starts without it
  C8O.requestable._clearNotRun();
  if (!executionPlan || executionPlan.resetsChecked === true) {
    return;
  }
  executionPlan.resetsChecked = true;
  var items = C8O.requestable._beforeItems(executionPlan);
  var call = items.length ? String(executionPlan.requestable) : null;
  var checks = [{ target: executionPlan, allow: executionPlan.allowDataReset === true, before: null }];
  for (var i = 0; i < items.length; i++) {
    checks.push({ target: items[i].target, allow: false, before: i, requestable: items[i].requestable });
  }
  for (var c = 0; c < checks.length; c++) {
    if (checks[c].allow) {
      continue;
    }
    var target = checks[c].target;
    var asked = checks[c].before === null ? String(executionPlan.requestable) : checks[c].requestable;
    var transactions = C8O.requestable._calledTransactions(target);
    for (var t = 0; t < transactions.length; t++) {
      var tx = transactions[t];
      var named = tx.project + '.' + tx.connector + '.' + tx.name;
      var direct = !target.isSequence && named === target.project + '.' + target.connector + '.' + target.name;
      C8O.requestable.guardDataReset({ requestable: direct ? asked : named, project: tx.project, connector: tx.connector,
        name: tx.name }, { before: checks[c].before, via: direct ? null : asked, call: call, conditional: tx.conditional === true });
    }
  }
};

// written: the tables as the SQL writes them (with their schema and quotes), in the order of tables.
C8O.requestable._countRows = function (connector, tables, written) {
  var out = [];
  var jdbc = null;
  try {
    var url = '';
    try { url = String(connector.getRealJdbcURL() || ''); } catch (_noRealUrl) {}
    if (!url.length || url === 'null') {
      url = String(connector.getJdbcURL() || '');
      if (url.indexOf('jdbc:hsqldb:file:') === 0) {
        url = 'jdbc:hsqldb:file:' + String(Packages.com.twinsoft.convertigo.engine.Engine.theApp.filePropertyManager.getFilepathFromProperty(
          url.substring('jdbc:hsqldb:file:'.length), String(connector.getProject().getName())));
      }
    }
    if (url.indexOf('jdbc:hsqldb:file:') === 0) {
      url = url.split(';')[0] + ';ifexists=true';
    }
    try { java.lang.Class.forName(String(connector.getJdbcDriverClassName())); } catch (_driverLoaded) {}
    var user = '';
    var password = '';
    try { user = String(connector.getRealJdbcUserName() || ''); } catch (_noUser) {}
    try { password = String(connector.getRealJdbcUserPassword() || ''); } catch (_noPassword) {}
    jdbc = java.sql.DriverManager.getConnection(url, user, password);
    var quote = String(jdbc.getMetaData().getIdentifierQuoteString() || '').trim();
    // each table with the ways to read it: as the SQL writes it, which is the table it empties, then its name alone and
    // its name quoted
    var reads = [];
    for (var n = 0; n < tables.length; n++) {
      if (tables[n] !== '*') {
        reads.push({ table: tables[n], from: [written ? written[n] : tables[n], tables[n], quote + tables[n] + quote] });
        continue;
      }
      var rs = jdbc.getMetaData().getTables(null, null, '%', ['TABLE']);
      while (rs.next()) {
        var schema = String(rs.getString('TABLE_SCHEM') || '');
        if (!/^(INFORMATION_SCHEMA|SYSTEM_LOBS|SYS|pg_catalog)$/i.test(schema)) {
          var name = String(rs.getString('TABLE_NAME'));
          var exact = quote + name + quote;
          reads.push({ table: name, from: [schema.length ? quote + schema + quote + '.' + exact : exact, exact, name] });
        }
      }
      rs.close();
    }
    for (var i = 0; i < reads.length; i++) {
      var rows = null;
      for (var w = 0; w < reads[i].from.length && rows === null; w++) {
        var statement = jdbc.createStatement();
        try {
          var count = statement.executeQuery('SELECT COUNT(*) FROM ' + reads[i].from[w]);
          rows = count.next() ? Number(count.getLong(1)) : 0;
        } catch (_noTable) {
        } finally {
          statement.close();
        }
      }
      out.push({ table: reads[i].table, rows: rows === null ? 0 : rows });
    }
  } catch (_unreachable) {
    // A database that cannot be read has no rows to keep: the transaction runs as before.
  } finally {
    if (jdbc) {
      try { jdbc.close(); } catch (_closed) {}
    }
  }
  return out;
};

// A call that needs a session another requestable sets (a login storing the user or a role) could not be run: each
// requestable-execute has its own session, and authenticatedUser sets the user only, not what the login stores; an agent
// spent its run on it (usage tests 29/10). executionPlan.before runs requestables first, in order, through the same
// HTTP request, so they share the session of the call; endBefore removes what they added once the call has answered.
// The items of executionPlan.before, read once: [{target, variables, requestable}].
C8O.requestable._beforeItems = function (executionPlan) {
  if (executionPlan.beforeItems) {
    return executionPlan.beforeItems;
  }
  var items = [];
  var raw = executionPlan.before;
  if (raw === null || raw === undefined || !C8O.util.toTrimmedString(raw).length) {
    executionPlan.beforeItems = items;
    return items;
  }
  var list = [];
  var javaArray = false;
  try {
    javaArray = !!(raw.getClass && raw.getClass().isArray());
  } catch (_notJava) {}
  if (javaArray) {
    // An array argument can reach the sequence as a multivalued variable: one JSON text per item.
    for (var j = 0; j < raw.length; j++) {
      list.push(C8O.util.parseObjectInput(raw[j], { label: 'before[' + j + ']', allowEmpty: true, allowArray: true }));
    }
    if (list.length === 1 && Array.isArray(list[0])) {
      list = list[0];
    }
  } else {
    var parsed = C8O.util.parseObjectInput(raw, { label: 'before', allowEmpty: true, allowArray: true });
    list = Array.isArray(parsed) ? parsed : (Object.keys(parsed || {}).length ? [parsed] : []);
  }
  for (var i = 0; i < list.length; i++) {
    var item = typeof list[i] === 'string' ? { requestable: list[i] }
      : C8O.util.parseObjectInput(list[i], { label: 'before[' + i + ']', allowEmpty: true });
    if (!C8O.util.toTrimmedString(item.requestable).length) {
      throw new Error('before[' + i + '] needs a requestable: {"requestable": "<project>.<sequence>", "variables": {...}}.');
    }
    var target = C8O.requestable.parseTarget(item.requestable);
    var variables = C8O.util.parseObjectInput(item.variables, { label: 'before[' + i + '].variables', allowEmpty: true }) || {};
    var named = target.project + '.' + (target.isSequence ? '' : target.connector + '.') + target.name;
    items.push({ target: target, variables: variables, requestable: named });
  }
  executionPlan.beforeItems = items;
  return items;
};

C8O.requestable.runBefore = function (executionPlan) {
  if (!executionPlan || executionPlan.beforeDone === true) {
    return;
  }
  executionPlan.beforeDone = true;
  // Every item is read before anything runs: a sign-in that already failed in this conversation with the same values
  // refuses the whole call (js/before_guard.js).
  var items = C8O.requestable._beforeItems(executionPlan);
  if (!items.length) {
    return;
  }
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var HashMap = Packages.java.util.HashMap;
  var InternalRequester = Packages.com.twinsoft.convertigo.engine.requesters.InternalRequester;
  var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
  var JsonOutput = Packages.com.twinsoft.convertigo.engine.enums.JsonOutput;
  var guard = C8O.requestable._beforeGuard();
  var refused = guard ? guard.refusal(context, items) : null;
  if (refused) {
    executionPlan.beforeResults = [{ requestable: refused.requestable, status: 'refused' }];
    throw new Error(refused.message + ' ' + executionPlan.requestable + ' was not run.');
  }
  executionPlan.sessionAttributesBefore = C8O.requestable._sessionAttributeNames();
  executionPlan.beforeResults = [];
  for (var n = 0; n < items.length; n++) {
    var target = items[n].target;
    var variables = items[n].variables;
    var params = new HashMap();
    params.put('__project', target.project);
    if (target.isSequence) {
      params.put('__sequence', target.name);
    } else {
      params.put('__connector', target.connector);
      params.put('__transaction', target.name);
    }
    params.put('__context', 'mcp_before_' + java.lang.System.currentTimeMillis() + '_' + n);
    var keys = Object.keys(variables);
    for (var k = 0; k < keys.length; k++) {
      var value = variables[keys[k]];
      if (value !== null && value !== undefined) {
        params.put(String(keys[k]), typeof value === 'object' ? JSON.stringify(value) : String(value));
      }
    }
    var requester = null;
    try {
      requester = context.httpServletRequest ? new InternalRequester(params, context.httpServletRequest) : new InternalRequester(params);
    } catch (_noRequest) {
      requester = new InternalRequester(params);
    }
    var response = null;
    var previousNoLog = C8O.requestable.beginTargetLogs(target.project, variables);
    try {
      response = requester.processRequest();
    } catch (callError) {
      executionPlan.beforeResults.push({ requestable: target.requestable, status: 'error' });
      var cause = callError && callError.javaException ? callError.javaException.getMessage() : (callError && callError.message) || String(callError);
      throw new Error('before[' + n + '] ' + target.requestable + ' failed: ' + cause + ' ' + executionPlan.requestable + ' was not run.');
    } finally {
      C8O.requestable.endTargetLogs(previousNoLog);
    }
    try {
      Engine.theApp.contextManager.remove(requester.getContext());
    } catch (_ignoreContext) {}
    var json = {};
    try {
      json = JSON.parse(String(XMLUtils.XmlToJson(response.getDocumentElement(), true, true, JsonOutput.JsonRoot.docNode)));
    } catch (_unreadable) {}
    var documentJson = json && json.document ? json.document : json;
    var error = documentJson && documentJson.error ? documentJson.error : null;
    executionPlan.beforeResults.push({ requestable: target.requestable, status: error ? 'error' : 'ok' });
    if (error) {
      if (guard) {
        guard.failed(context, items[n].requestable, variables);
      }
      var errorText = error.message || JSON.stringify(error);
      // the generic step message names nothing: the cause the engine gave (js/requestable_failure.js)
      try {
        if (/executing step/i.test(String(error.message || '')) && typeof include === 'function') {
          include('js/requestable_failure.js');
          var described = C8O.requestableFailure ? C8O.requestableFailure.describe(error) : null;
          if (described && described.cause) {
            errorText = described.cause + (described.step ? ' (step ' + described.step + ')' : '');
          }
        }
      } catch (_ignoreDescribe) {}
      throw new Error('before[' + n + '] ' + target.requestable + ' answered an error: ' + errorText +
        '. ' + executionPlan.requestable + ' was not run.' + (guard ? ' The same before with the same values is refused in this ' +
        'conversation from now on: never guess a password; ask the user for a working test account if none is known.' : ''));
    }
  }
};

// The name a sign-in has in the before guard, the same for a before item and a direct call: <project>.<sequence>.
C8O.requestable._signInName = function (executionPlan) {
  return executionPlan.project + '.' + (executionPlan.isSequence ? '' : executionPlan.connector + '.') + executionPlan.name;
};

// A sequence that signs a user in, run directly by requestable-execute (not in before): a login was tried 61 times with
// guessed passwords that way (TigoAccess 8e1d46fe, 13-18/11). Its failures go to the before guard, so the same values are
// refused, and so is any try after REQUESTABLE_TRIES different values in the conversation.
C8O.requestable.guardSignIn = function (executionPlan, sequence) {
  var guard = C8O.requestable._beforeGuard();
  if (!guard || typeof guard.signsIn !== 'function' || !sequence) {
    return;
  }
  var signsIn = false;
  try {
    signsIn = guard.signsIn(sequence) === true;
  } catch (_ignoreSignIn) {
    signsIn = false;
  }
  if (!signsIn) {
    return;
  }
  executionPlan.signIn = true;
  var refused = guard.refusal(context, [{ requestable: C8O.requestable._signInName(executionPlan), variables: executionPlan.variables || {} }], true);
  if (refused) {
    throw new Error(refused.message + ' ' + executionPlan.requestable + ' was not run.');
  }
};

// js/repeated_failure.js, when the engine has it.
C8O.requestable._repeatedFailure = function () {
  try {
    if (typeof C8O.repeatedFailure === 'undefined' && typeof include === 'function') {
      include('js/repeated_failure.js');
    }
  } catch (_noRepeatedFailure) {}
  return typeof C8O.repeatedFailure !== 'undefined' && typeof C8O.repeatedFailure.refusal === 'function' ? C8O.repeatedFailure : null;
};

// The SQL of the transaction of the call ('' when it has none or it cannot be read), and what else decides how the
// database reads it: the driver and the URL of its connector, the default values of its variables (a {{x}} default is
// written into the SQL). A change of any of them runs the call again.
C8O.requestable._transactionSource = function (executionPlan) {
  var source = { sql: '', fingerprint: '' };
  try {
    var project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(executionPlan.project, false);
    var connector = project ? project.getConnectorByName(executionPlan.connector) : null;
    var transaction = connector ? connector.getTransactionByName(executionPlan.name) : null;
    source.sql = transaction && transaction.getSqlQuery ? String(transaction.getSqlQuery()) : '';
    var parts = [source.sql];
    try {
      parts.push(String(connector.getJdbcDriverClassName()), String(connector.getJdbcURL()));
    } catch (_noConnection) {}
    try {
      var list = transaction.getVariablesList();
      for (var i = 0; list != null && i < list.size(); i++) {
        var value = list.get(i).getValueOrNull();
        parts.push(String(list.get(i).getName()) + '=' + (value == null ? '' : String(value)));
      }
    } catch (_noVariables) {}
    source.fingerprint = parts.join('\n');
  } catch (_noSql) {
    source.sql = '';
  }
  return source;
};

// What the code of a sequence is, followed through: each of its steps serialized (nested ones too), the sequences and
// transactions its steps call (theirs too, in any project), and each js/ file the code includes (the files they include
// too). A change of any of them makes another code. '' when it cannot be read.
C8O.requestable.SOURCE_MAX_OBJECTS = 400;
C8O.requestable._sequenceSource = function (project, sequence) {
  var parts = [];
  try {
    var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
    var document = XMLUtils.getDefaultDocumentBuilder().newDocument();
    var seen = {};
    var budget = C8O.requestable.SOURCE_MAX_OBJECTS;
    var includes = [];
    var included = {};
    var serialize = function (dbo) {
      try {
        return String(XMLUtils.prettyPrintDOM(dbo.toXml(document)));
      } catch (_noXml) {
        var expression = '';
        try {
          expression = typeof dbo.getExpression === 'function' ? String(dbo.getExpression()) : '';
        } catch (_noExpression) {}
        return String(dbo.getClass().getName()) + ' ' + String(dbo.getName()) + ' ' + expression;
      }
    };
    var projectDirOf = function (dbo, fallback) {
      try {
        return String(dbo.getProject().getDirPath());
      } catch (_noProject) {
        return fallback;
      }
    };
    var noteIncludes = function (textValue, dir) {
      String(textValue).replace(/include\(\s*["'](js\/[^"']+)["']/g, function (whole, file) {
        var id = dir + '|' + file;
        if (!included[id]) {
          included[id] = true;
          includes.push({ dir: dir, file: file });
        }
        return whole;
      });
    };
    var add = function (dbo, dir) {
      var xml = serialize(dbo);
      parts.push(xml);
      noteIncludes(xml, dir);
    };
    var visitSequence;
    var visit = function (steps, depth, dir) {
      if (!steps || depth > 30) {
        return;
      }
      for (var i = 0; i < steps.size() && budget-- > 0; i++) {
        var step = steps.get(i);
        add(step, dir);
        var target = null;
        try {
          if (typeof step.getTargetSequence === 'function') {
            target = step.getTargetSequence();
            if (target != null) {
              visitSequence(target, projectDirOf(target, dir));
            }
          } else if (typeof step.getTargetTransaction === 'function') {
            target = step.getTargetTransaction();
            var id = target != null ? 'tx|' + String(target.getQName ? target.getQName() : step.getSourceTransaction()) : '';
            if (target != null && !seen[id]) {
              seen[id] = true;
              add(target, projectDirOf(target, dir));
            }
          }
        } catch (_noTarget) {
          parts.push('unreadable target of ' + String(step.getName()));
        }
        visit(typeof step.getSteps === 'function' ? step.getSteps() : null, depth + 1, dir);
      }
    };
    visitSequence = function (seq, dir) {
      var id = 'sq|' + String(seq.getQName ? seq.getQName() : seq.getName());
      if (seen[id] || budget-- <= 0) {
        return;
      }
      seen[id] = true;
      add(seq, dir);
      visit(seq.getAllSteps(), 0, dir);
    };
    visitSequence(sequence, String(project.getDirPath()));
    for (var k = 0; k < includes.length && k < C8O.requestable.SOURCE_MAX_OBJECTS; k++) {
      var inc = includes[k];
      try {
        var path = java.nio.file.Paths.get(inc.dir, inc.file);
        var content = String(new java.lang.String(java.nio.file.Files.readAllBytes(path), 'UTF-8'));
        parts.push(inc.file + '\n' + content);
        noteIncludes(content, inc.dir);
      } catch (_noFile) {
        parts.push(inc.file + '\n(unreadable)');
      }
    }
  } catch (_noSource) {
    return '';
  }
  return parts.join('\n');
};

// The write mark of the conversation (js/write_journal.js writeMark): '' when unknown.
C8O.requestable._writeMark = function () {
  try {
    if (typeof C8O.writeJournal === 'undefined' || typeof C8O.writeJournal.writeMark !== 'function') {
      if (typeof include === 'function') {
        include('js/write_journal.js');
      }
    }
    return C8O.writeJournal && typeof C8O.writeJournal.writeMark === 'function' ? String(C8O.writeJournal.writeMark(context)) : '';
  } catch (_noJournal) {
    return '';
  }
};

// A sequence run that failed twice on the same evaluation error of a script (a script Rhino cannot compile, a value it
// cannot convert, a Java method it cannot find), with this same code, these same values, this same authenticatedUser and
// these same before calls, and nothing written through the MCP since, is refused once before a third run; the identical
// call after the refusal runs, since what it reads may have changed where no digest sees it (js/repeated_failure.js).
C8O.requestable.guardScriptRun = function (executionPlan, project, sequence) {
  var repeated = C8O.requestable._repeatedFailure();
  if (!repeated || typeof repeated.scriptKeys !== 'function' || !project || !sequence) {
    return;
  }
  executionPlan.scriptKeys = repeated.scriptKeys(executionPlan.requestable, executionPlan.variables || {},
    C8O.requestable._sequenceSource(project, sequence),
    { authenticatedUser: executionPlan.authenticatedUser || '', before: executionPlan.before || null });
  if (!executionPlan.scriptKeys) {
    return;
  }
  executionPlan.writeMark = C8O.requestable._writeMark();
  var refused = repeated.scriptRefusal(context, executionPlan.scriptKeys, executionPlan.writeMark);
  if (!refused) {
    return;
  }
  throw new Error('Refused once, without running anything: this same call of ' + executionPlan.requestable + ' (the same code: its steps, the ' +
    'sequences and transactions they call, the js/ files included; the same values, authenticatedUser and before) already ' +
    'failed ' + refused.count + ' times in this conversation on this error: "' + refused.cause + '". As it is, it gives that ' +
    'error again. Change the code (read the step or the js/ file it names with databaseobject-tree-get or project-js-get, ' +
    'then fix it) or the values of the call. If something changed that this check cannot see (data in a database, the ' +
    'session or the signed-in user, a file changed outside the Convertigo tools), call it again exactly as it is: that ' +
    'call runs. If nothing explains the error, tell the user what fails instead of trying again.');
};

// A transaction run with the SQL and the values that the database already refused while reading them answers the same
// error: it is refused once without running, with the cause and the hints for that SQL; the identical call after it runs
// (a setting of the database may have changed how it reads the same text).
C8O.requestable.guardRepeatedRun = function (executionPlan) {
  var repeated = C8O.requestable._repeatedFailure();
  if (!repeated || executionPlan.isSequence) {
    return;
  }
  var source = C8O.requestable._transactionSource(executionPlan);
  var sql = source.sql;
  if (!sql.length) {
    return;
  }
  executionPlan.runDigest = repeated.runDigest(executionPlan.requestable, executionPlan.variables || {}, source.fingerprint);
  var refused = repeated.refusal(context, executionPlan.runDigest);
  if (!refused) {
    return;
  }
  var hints = [];
  try {
    if (typeof C8O.sqlDialect === 'undefined' && typeof include === 'function') {
      include('js/sql_dialect.js');
    }
    hints = C8O.sqlDialect.errorHints('', refused.cause, sql, executionPlan.variables || {});
  } catch (_noHints) {
    hints = [];
  }
  throw new Error('Refused once, without running anything: ' + executionPlan.requestable + ' already failed in this conversation ' +
    'with this same SQL and these same values, on "' + refused.cause + '", an error the database gives while it reads the ' +
    'statement: as it is, it fails again. Change the SQL first (databaseobject-tree-apply on the transaction), or what it is ' +
    'read with (the values, the defaults of the variables, the connector).' + (hints.length ? ' ' + hints.join(' ') : '') +
    ' If a setting of the database changed since (a SET statement run by another transaction), call it again exactly as it ' +
    'is: that call runs.');
};

// After the call, its compact answer in hand (tools_requestable_execute BuildCompactResult): an error of a sign-in run
// directly is remembered by the before guard and says not to guess; an error with the cause of the failures before it
// says how many in a row; a success clears the count. Never throws.
C8O.requestable.afterCall = function (executionPlan, result) {
  if (!executionPlan || !result || typeof result !== 'object') {
    return;
  }
  var failed = result.status === 'error' && result.error && typeof result.error === 'object';
  try {
    var guard = executionPlan.signIn === true && failed ? C8O.requestable._beforeGuard() : null;
    if (guard) {
      var name = C8O.requestable._signInName(executionPlan);
      guard.failed(context, name, executionPlan.variables || {});
      var tries = typeof guard.tries === 'function' ? guard.tries(context, name) : 0;
      result.error.hint = (result.error.hint ? result.error.hint + ' ' : '') + name + ' signs a user in and refused these values' +
        (tries ? ' (' + tries + ' of ' + guard.REQUESTABLE_TRIES + ' different values in this conversation)' : '') + '. Never guess ' +
        'or try passwords: take the test account from the project notes or project-brief, else ask the user once for one. These ' +
        'values are refused from now on in this conversation, and every try after ' + guard.REQUESTABLE_TRIES + ' different values. ' +
        'To run another sequence as a signed-in user, pass authenticatedUser.';
    }
  } catch (_ignoreSignInFailure) {}
  try {
    var repeated = C8O.requestable._repeatedFailure();
    if (!repeated) {
      return;
    }
    if (!failed) {
      repeated.recordSuccess(context, executionPlan.requestable);
      return;
    }
    var script = executionPlan.scriptKeys && typeof repeated.recordScriptFailure === 'function' ?
      repeated.recordScriptFailure(context, executionPlan.requestable, result.error, executionPlan.scriptKeys,
        executionPlan.writeMark || '') : { count: 0 };
    if (script && script.count >= repeated.SCRIPT_REFUSE_FROM - 1) {
      result.error.scriptNote = 'Failure ' + script.count + ' of ' + executionPlan.requestable + ' with this same script ' +
        'error, on this same code and these same values' + (script.compile ?
          ': the next identical call is not run, once (the one after it runs). ' :
          ': it fails again unless the data, the symbols or the session it reads changed. ') +
        'Fix the step or the js/ file the error names, or the values, first.';
    }
    var count = repeated.recordFailure(context, executionPlan.requestable, result.error, executionPlan.runDigest || null);
    if (count >= repeated.NOTE_FROM) {
      result.error.repeated = count;
      result.error.repeatedNote = 'Failure ' + count + ' in a row of ' + executionPlan.requestable + ' with this same cause in this ' +
        'conversation: calling it again as it is gives the same error. Read the hints above and change the SQL or the values ' +
        'they name before the next call; if nothing explains it, tell the user what fails instead of trying again.';
    }
  } catch (_ignoreRepeated) {}
};

// js/before_guard.js, when the engine has it (the tests of runBefore run without it).
C8O.requestable._beforeGuard = function () {
  try {
    if (typeof C8O.beforeGuard === 'undefined' && typeof include === 'function') {
      include('js/before_guard.js');
    }
  } catch (_noGuard) {}
  return typeof C8O.beforeGuard !== 'undefined' && typeof C8O.beforeGuard.refusal === 'function' ? C8O.beforeGuard : null;
};

C8O.requestable._sessionAttributeNames = function () {
  var names = {};
  try {
    var attributes = context.httpSession.getAttributeNames();
    while (attributes.hasMoreElements()) {
      names[String(attributes.nextElement())] = true;
    }
  } catch (_noSession) {}
  return names;
};

C8O.requestable.endBefore = function (executionPlan) {
  if (!executionPlan || !executionPlan.sessionAttributesBefore) {
    return;
  }
  var kept = executionPlan.sessionAttributesBefore;
  var now = C8O.requestable._sessionAttributeNames();
  var names = Object.keys(now);
  for (var i = 0; i < names.length; i++) {
    if (!kept[names[i]]) {
      try {
        context.httpSession.removeAttribute(names[i]);
      } catch (_ignoreRemove) {}
    }
  }
  executionPlan.sessionAttributesBefore = null;
};

// A transaction that is not there (one deleted earlier in the conversation) reached the engine, whose
// NullPointerException ("targetTransaction is null") said nothing of the cause (usage tests 29/10): name what is
// missing and what exists.
C8O.requestable.requireTransaction = function (executionPlan) {
  function names(list) {
    var out = [];
    for (var i = 0; list != null && i < list.size() && out.length < 40; i++) {
      out.push(String(list.get(i).getName()));
    }
    return out.join(', ');
  }
  var project = null;
  try {
    project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(executionPlan.project, false);
  } catch (_noProject) {
    project = null;
  }
  if (project == null) {
    throw new Error('There is no project named ' + executionPlan.project + ' in the workspace.');
  }
  var connector = null;
  try {
    connector = project.getConnectorByName(executionPlan.connector);
  } catch (_noConnector) {
    connector = null;
  }
  if (connector == null) {
    throw new Error('There is no connector named ' + executionPlan.connector + ' in project ' + executionPlan.project +
      '. Its connectors: ' + (names(project.getConnectorsList()) || 'none') + '.');
  }
  if (connector.getTransactionByName(executionPlan.name) == null) {
    throw new Error('There is no transaction named ' + executionPlan.name + ' in connector ' + executionPlan.connector +
      ' of project ' + executionPlan.project + '. Its transactions: ' + (names(connector.getTransactionsList()) || 'none') + '.');
  }
};

// authenticatedUser and the session the before calls opened are for this call only. They were given back in the
// result step alone: a before call or a target check that threw stopped the sequence first, and a login's user and
// role stayed in the session (review of the before change, 30/10). Given back once, whichever way the call ends.
// In the Studio, every request runs on the one copy of each project the Studio edits (Engine.objectsProvider), and a
// transaction runs on that copy, not on a clone: requestable-execute calls at once shared their transaction objects.
// An agent ran nine calls in parallel (Promise.all): all nine answered the branch of an invalid number, and the same
// calls one by one answered right (passage A-legacy, 04/12; on an engine put in Studio mode, 24 wrong answers out of 24
// in parallel; on a server, 0 out of 39, each context having its own copy of the project). In the Studio, the calls of
// requestable-execute run one at a time, from before the reset of the target until the end of its call:
// - JVM-wide, like the lock of the writes: a sequence can call the transactions of another project;
// - bounded: a call waits STUDIO_EXECUTE_WAIT_MS at most, then runs nothing and names the call that holds it;
// - a hold this thread still has when a call starts was left by a call that stopped before its release (no sequence
//   of the MCP calls requestable-execute inside requestable-execute): it is released first.
// On a server nothing changes.
var STUDIO_EXECUTE_KEY = "lib_ConvertigoMCP.studioExecute";
C8O.requestable.STUDIO_EXECUTE_WAIT_MS = 120000;
C8O.requestable.STUDIO_EXECUTE_BUSY = "studio_execute_in_progress";

C8O.requestable.studioExecuteLock = function () {
  var store = Packages.com.twinsoft.convertigo.engine.Engine.theApp.getShareServerMap();
  var lock = store.get(STUDIO_EXECUTE_KEY);
  if (lock == null) {
    lock = new Packages.org.mozilla.javascript.Synchronizer(function () {
      var existing = store.get(STUDIO_EXECUTE_KEY);
      if (existing == null) {
        existing = new java.util.concurrent.locks.ReentrantLock();
        store.set(STUDIO_EXECUTE_KEY, existing);
      }
      return existing;
    }, new java.lang.String(STUDIO_EXECUTE_KEY).intern())();
  }
  return { lock: lock, store: store };
};

C8O.requestable.beginStudioExecution = function (executionPlan) {
  if (!executionPlan || executionPlan.studioExecutionHeld === true ||
      !Packages.com.twinsoft.convertigo.engine.Engine.isStudioMode()) {
    return false;
  }
  var held = C8O.requestable.studioExecuteLock();
  var lock = held.lock;
  while (lock.getHoldCount() > 0) {
    lock.unlock();
  }
  var startedMs = Number(java.lang.System.currentTimeMillis());
  // inside a batch-call, the wait stops at the batch's deadline
  var executeWait = typeof C8O.util.batchBoundedWait === "function" ? C8O.util.batchBoundedWait(C8O.requestable.STUDIO_EXECUTE_WAIT_MS) :
    { waitMs: C8O.requestable.STUDIO_EXECUTE_WAIT_MS, cut: false };
  if (!lock.tryLock(executeWait.waitMs, java.util.concurrent.TimeUnit.MILLISECONDS)) {
    var holder = null;
    try {
      holder = JSON.parse(String(held.store.get(STUDIO_EXECUTE_KEY + ".holder") || "null"));
    } catch (_ignoreHolder) {}
    var waitedMs = Number(java.lang.System.currentTimeMillis()) - startedMs;
    var busy = new Error("Another requestable-execute call runs in this Studio" +
      (holder && holder.requestable ? " (" + holder.requestable + ", for " + Math.round((startedMs - holder.since) / 1000) + " s)" : "") +
      ": in the Studio the calls run one at a time, because they share the projects the Studio edits. Nothing ran;" +
      " call again once it ends, and run the calls of a Studio one after another, not in parallel." +
      (executeWait.cut ? " (" + C8O.util.BATCH_WAIT_CUT + " after " + Math.round(waitedMs / 1000) + " s.)" : ""));
    busy.code = C8O.requestable.STUDIO_EXECUTE_BUSY;
    busy.waitedMs = waitedMs;
    C8O.requestable.endCall(executionPlan);
    throw busy;
  }
  executionPlan.studioExecutionHeld = true;
  held.store.set(STUDIO_EXECUTE_KEY + ".holder", JSON.stringify({ requestable: executionPlan.requestable, since: startedMs }));
  return true;
};

C8O.requestable.endStudioExecution = function (executionPlan) {
  if (!executionPlan || executionPlan.studioExecutionHeld !== true) {
    return;
  }
  executionPlan.studioExecutionHeld = false;
  var held = C8O.requestable.studioExecuteLock();
  if (held.lock.getHoldCount() > 0) {
    held.store.set(STUDIO_EXECUTE_KEY + ".holder", null);
    held.lock.unlock();
  }
};

C8O.requestable.endCall = function (executionPlan) {
  C8O.requestable.endStudioExecution(executionPlan);
  if (!executionPlan || executionPlan.callEnded === true) {
    return;
  }
  executionPlan.callEnded = true;
  if (executionPlan.authenticatedUser) {
    try {
      if (executionPlan.previousAuthenticatedUser) {
        context.setAuthenticatedUser(executionPlan.previousAuthenticatedUser);
      } else {
        context.removeAuthenticatedUser();
      }
    } catch (_ignoreUser) {}
  }
  C8O.requestable.endBefore(executionPlan);
};

C8O.requestable.configureExecutor = function (executionPlan) {
  try {
    return C8O.requestable._configureExecutor(executionPlan);
  } catch (configureError) {
    C8O.requestable.endCall(executionPlan);
    throw configureError;
  }
};

C8O.requestable._configureExecutor = function (executionPlan) {
  if (Packages.com.twinsoft.convertigo.engine.Engine.logEngine) {
    Packages.com.twinsoft.convertigo.engine.Engine.logEngine.debug('[tools_requestable_execute] configuring ' + (executionPlan && executionPlan.requestable ? executionPlan.requestable : 'n/a'));
  }
  if (!executionPlan) {
    throw new Error('Execution plan is missing');
  }
  // Every reset the call would run, its before included, refused before anything runs (one place for every path)
  C8O.requestable.guardDataResets(executionPlan);
  C8O.requestable.runBefore(executionPlan);

  var EngineLog = Packages.com.twinsoft.convertigo.engine.Engine.logEngine;
  var SequenceClassName = 'com.twinsoft.convertigo.beans.steps.SequenceStep';
  var TransactionClassName = 'com.twinsoft.convertigo.beans.steps.TransactionStep';

  var seqStep = C8O.requestable._findChild(context.requestedObject, { name: 'CallSequence', className: SequenceClassName });
  var txStep = C8O.requestable._findChild(context.requestedObject, { name: 'CallTransaction', className: TransactionClassName });

  if (executionPlan.isSequence) {
    if (!seqStep) {
      throw new Error('CallSequence step not found');
    }
    // An unknown sequence gets a direct answer, and the MCP's own tools are pointed back to the tool list.
    try {
      var seqProject = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(executionPlan.project, false);
      var knownSequence = null;
      try {
        knownSequence = seqProject != null ? seqProject.getSequenceByName(executionPlan.name) : null;
      } catch (_noSuchSequence) {
        knownSequence = null;
      }
      if (seqProject != null && knownSequence == null) {
        var unknown = 'There is no sequence named ' + executionPlan.name + ' in project ' + executionPlan.project + '.';
        if (String(executionPlan.project) === 'lib_ConvertigoMCP' && String(executionPlan.requestable).indexOf('mcp_resources_read') < 0) {
          unknown += ' Convertigo MCP tools are not requestables: call the tool itself (palette-list, databaseobject-tree-get, ... as exposed by your client, for example Convertigo_palette-list). Through requestable-execute, lib_ConvertigoMCP only serves mcp_resources_read for guides.';
        }
        throw new Error(unknown);
      }
    } catch (unknownSequence) {
      if (String(unknownSequence && unknownSequence.message || '').indexOf('There is no sequence named') === 0) {
        throw unknownSequence;
      }
    }
    // A sign-in run directly: refused when its values already failed, or after REQUESTABLE_TRIES values (js/before_guard.js).
    C8O.requestable.guardSignIn(executionPlan, knownSequence);
    // A script error that came back twice on this same code is refused before a third run (js/repeated_failure.js).
    C8O.requestable.guardScriptRun(executionPlan, seqProject, knownSequence);
    seqStep.setSourceSequence(executionPlan.project + '.' + executionPlan.name);
    C8O.requestable._clearVariables(seqStep);
    C8O.requestable._addVariables(seqStep, executionPlan.variables || {});
    C8O.requestable._resetExecutionState(executionPlan, seqStep, txStep);
    if (EngineLog) {
      var seqCount = seqStep.getVariables() != null ? seqStep.getVariables().size() : 0;
      EngineLog.debug('[tools_requestable_execute] sequence vars=' + seqCount + ' target=' + executionPlan.project + '.' + executionPlan.name);
    }
    if (txStep) {
      C8O.requestable._clearVariables(txStep);
    }
    return;
  }

  // <project>.sequences.<name> (or .sq.<name>) is a sequence written like a transaction: when no
  // connector has that name but a sequence does, run the sequence and answer with its real name.
  if (executionPlan.connector && seqStep) {
    try {
      var planProject = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(executionPlan.project, false);
      var hasConnector = false;
      try {
        hasConnector = planProject != null && planProject.getConnectorByName(executionPlan.connector) != null;
      } catch (_noConnector) {
        hasConnector = false;
      }
      if (planProject != null && !hasConnector && planProject.getSequenceByName(executionPlan.name) != null) {
        executionPlan.isSequence = true;
        executionPlan.connector = null;
        executionPlan.requestable = executionPlan.project + '.' + executionPlan.name;
        return C8O.requestable._configureExecutor(executionPlan);
      }
    } catch (_ignoreSequenceAlias) {}
  }
  if (!executionPlan.connector) {
    throw new Error('connector is required for transactions');
  }
  if (!txStep) {
    throw new Error('CallTransaction step not found');
  }
  C8O.requestable.requireTransaction(executionPlan);
  txStep.setSourceTransaction(executionPlan.project + '.' + executionPlan.connector + '.' + executionPlan.name);
  C8O.requestable._clearVariables(txStep);
  C8O.requestable._addVariables(txStep, executionPlan.variables || {});
  C8O.requestable._resetExecutionState(executionPlan, seqStep, txStep);
  // The same SQL with the same values that the database already refused while reading it: refused before the call runs
  // (js/repeated_failure.js).
  C8O.requestable.guardRepeatedRun(executionPlan);
  if (executionPlan.recordSchema === true) {
    try {
      var txQName = executionPlan.project + '.cn:' + executionPlan.connector + '.tr:' + executionPlan.name;
      var txDbo = C8O.dbo.resolve(txQName);
      if (txDbo && txDbo.writeSchemaToFile) {
        txDbo.writeSchemaToFile(null);
        try {
          var txProject = txDbo.getProject ? txDbo.getProject() : null;
          if (txProject) {
            Packages.com.twinsoft.convertigo.engine.Engine.theApp.schemaManager.loadProjectSchema(String(txProject.getName()));
          }
        } catch (_ignoreSchemaReload) {}
      }
    } catch (_ignoreSchemaRecord) {}
  }
  if (EngineLog) {
    var txCount = txStep.getVariables() != null ? txStep.getVariables().size() : 0;
    EngineLog.debug('[tools_requestable_execute] transaction vars=' + txCount + ' target=' + executionPlan.project + '.' + executionPlan.connector + '.' + executionPlan.name);
  }
};

// ---- The Studio interface thread, bounded ---------------------------------------------------------------------------
//
// ConvertigoPlugin.syncExec waits for the SWT interface thread without a limit. On the Windows Studios of two customers
// (24-26/11) that thread was held (engine #1299 and #1307: an Engine Log view frozen while rows came, a viewer dialog
// behind the Studio) and mobile-builder-open waited 61-74 s, a move 67 s, a delete 154 s: past the minute after which
// the client fails the call ("The provided tool call failed [mcp_timeout]") without a word on why. A call now queues its
// work with asyncExec and waits for it timeoutMs at most (STUDIO_UI_WAIT_MS by default):
// - { ran: true, value } when the work ran (an error it threw is thrown here);
// - { ran: false, timedOut: true, waitedMs, message } when the interface thread did not take it in time. The work stays
//   queued and runs once the thread is free (a tree refresh, an editor that opens), unless runLate is false: it then
//   does nothing, for work that acts on a state the call no longer knows.
// On the interface thread itself the work runs at once (waiting there for the queue would wait for itself).
// - runMs: long work (a project reload): only its start is bounded by timeoutMs; once started, it is waited for runMs more.
// - Once a wait timed out, every call of the engine waits STUDIO_UI_RECHECK_MS only, until the interface thread takes a
//   work again or STUDIO_UI_FROZEN_KEEP_MS passed: a delete, its refresh and the reveal after it each waited the full
//   bound, past the client timeout (review 27/11).
// The wait left to a call that runs inside a batch-call. A batch stops starting calls once its time budget is spent
// (js/tools_batch_call.js), but one call of it could still wait 30 s for the write lock of the Studio, or 120 s for a
// requestable-execute in a Studio: a batch ran 66 s and the client ended it as mcp_timeout (feedback group de16fa01). The
// batch puts its deadline on the HTTP request its calls share (InternalRequester keeps it), and a lock wait stops there.
// {waitMs, cut}: waitMs is the wait asked, or the time left to the deadline (one second at least) when that is shorter.
C8O.util.BATCH_DEADLINE_ATTRIBUTE = "lib_ConvertigoMCP.batchDeadline";
C8O.util.BATCH_WAIT_CUT = "the time budget of the batch-call ended this wait";
C8O.util.batchBoundedWait = function (waitMs, requestOverride) {
  var out = { waitMs: Number(waitMs) || 0, cut: false };
  try {
    var request = requestOverride !== undefined ? requestOverride :
      (typeof context !== "undefined" && context != null ? context.httpServletRequest : null);
    var deadline = request != null ? request.getAttribute(C8O.util.BATCH_DEADLINE_ATTRIBUTE) : null;
    if (deadline != null && String(deadline).length) {
      var left = Number(String(deadline)) - Number(java.lang.System.currentTimeMillis());
      if (!isNaN(left) && left < out.waitMs) {
        out.waitMs = Math.max(1000, left);
        out.cut = true;
      }
    }
  } catch (_noDeadline) {}
  return out;
};

C8O.util.STUDIO_UI_WAIT_MS = 10000;
C8O.util.STUDIO_UI_RECHECK_MS = 1500;
C8O.util.STUDIO_UI_FROZEN_KEEP_MS = 60000;

C8O.util.studioUiFrozenMessage = function (what, waitedMs) {
  return "The Studio interface did not answer in " + Math.round(Number(waitedMs || 0) / 1000) + " s" +
    (what ? " (" + what + ")" : "") + ": it is busy or frozen, often by a dialog waiting for an answer or an Engine Log " +
    "view receiving many lines. This call did not wait longer. Look at the Studio window (answer or close its dialog, " +
    "close the Engine Log view), then call again.";
};

C8O.util.studioUiExec = function (fn, options) {
  var opts = options || {};
  var timeoutMs = Number(opts.timeoutMs);
  if (!(timeoutMs > 0)) {
    timeoutMs = C8O.util.STUDIO_UI_WAIT_MS;
  }
  var host = C8O.util.studioUiHost();
  if (host.onUiThread()) {
    return { ran: true, value: fn() };
  }
  var frozenAt = typeof host.frozenAt === "function" ? Number(host.frozenAt()) || 0 : 0;
  if (frozenAt > 0 && host.now() - frozenAt < C8O.util.STUDIO_UI_FROZEN_KEEP_MS) {
    timeoutMs = Math.min(timeoutMs, C8O.util.STUDIO_UI_RECHECK_MS);
  }
  var state = { value: undefined, error: null };
  var latch = host.latch();
  // 0 queued, 1 started, 2 dropped: without runLate the work either starts or is dropped, never both
  var gate = host.gate();
  var runLate = opts.runLate !== false;
  host.asyncExec(function () {
    try {
      // the interface thread takes work again: the next calls wait their full bound
      if (typeof host.setFrozenAt === "function") {
        host.setFrozenAt(0);
      }
      if (!gate.compareAndSet(0, 1) && !runLate) {
        return;
      }
      gate.set(1);
      state.value = fn();
    } catch (uiError) {
      state.error = uiError;
    } finally {
      latch.countDown();
    }
  });
  var startedAt = host.now();
  var finished = host.await(latch, timeoutMs);
  if (!finished) {
    var dropped = !runLate && gate.compareAndSet(0, 2);
    if (!dropped && Number(gate.get()) === 1) {
      // started: long work goes on for runMs; other work may have ended right now
      finished = host.await(latch, Number(opts.runMs) > 0 ? Number(opts.runMs) : 1);
    }
  }
  if (!finished) {
    var waitedMs = host.now() - startedAt;
    if (Number(gate.get()) !== 1 && typeof host.setFrozenAt === "function") {
      host.setFrozenAt(host.now());
    }
    return {
      ran: false,
      timedOut: true,
      waitedMs: waitedMs,
      // started: the interface thread took the work at the last moment and it is still running
      started: Number(gate.get()) === 1,
      queued: runLate && Number(gate.get()) === 0,
      dropped: dropped,
      message: C8O.util.studioUiFrozenMessage(opts.label, waitedMs)
    };
  }
  if (state.error) {
    throw state.error;
  }
  return { ran: true, value: state.value };
};

// The engine side of studioUiExec; the tests give their own.
C8O.util.studioUiHost = function () {
  if (C8O.util._studioUiHost) {
    return C8O.util._studioUiHost;
  }
  return {
    onUiThread: function () {
      try {
        return Packages.org.eclipse.swt.widgets.Display.getCurrent() != null;
      } catch (_noSwt) {
        return false;
      }
    },
    asyncExec: function (work) {
      Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin.asyncExec(new Packages.java.lang.Runnable({ run: work }));
    },
    latch: function () {
      return new java.util.concurrent.CountDownLatch(1);
    },
    gate: function () {
      return new java.util.concurrent.atomic.AtomicInteger(0);
    },
    await: function (latch, timeoutMs) {
      try {
        return latch.await(timeoutMs, java.util.concurrent.TimeUnit.MILLISECONDS) === true;
      } catch (_interrupted) {
        return false;
      }
    },
    now: function () {
      return Number(java.lang.System.currentTimeMillis());
    },
    // when a wait last timed out, for every call of the engine (0: the thread answers)
    frozenAt: function () {
      try {
        return Number(Packages.com.twinsoft.convertigo.engine.Engine.theApp.getShareServerMap().get("lib_ConvertigoMCP.studioUiFrozenAt") || 0);
      } catch (_noShare) {
        return 0;
      }
    },
    setFrozenAt: function (ms) {
      try {
        Packages.com.twinsoft.convertigo.engine.Engine.theApp.getShareServerMap().set("lib_ConvertigoMCP.studioUiFrozenAt", ms > 0 ? java.lang.Long.valueOf(ms) : null);
      } catch (_noShare) {}
    }
  };
};

// A Java call that does not use the interface thread but can still wait on the Studio (a project export on a Windows
// Studio whose disk or log view is held) runs on a thread of its own, waited for timeoutMs at most:
// - { done: true, value } when it ended in time (its error is thrown here);
// - { done: false, timedOut: true, waitedMs, thread } when it did not: it goes on and ends on its own. The caller says so
//   and keeps what depends on it (C8O.dbo.pendingSaveOf) until it ends.
// onLateError(error): told the error of work that ended after the call answered.
C8O.util.boundedCall = function (fn, timeoutMs, name, onLateError) {
  var host = C8O.util.boundedCallHost();
  var state = { value: undefined, error: null, answered: false };
  var thread = host.start(function () {
    try {
      state.value = fn();
    } catch (callError) {
      state.error = callError;
      if (state.answered && typeof onLateError === "function") {
        try {
          onLateError(callError);
        } catch (_ignoreLateError) {}
      }
    }
  }, name);
  var startedAt = host.now();
  if (!host.join(thread, timeoutMs)) {
    state.answered = true;
    return { done: false, timedOut: true, waitedMs: host.now() - startedAt, thread: thread };
  }
  if (state.error) {
    throw state.error;
  }
  return { done: true, value: state.value };
};

C8O.util.boundedCallHost = function () {
  if (C8O.util._boundedCallHost) {
    return C8O.util._boundedCallHost;
  }
  return {
    start: function (work, name) {
      // the log context of the call (its project, its nolog) goes with the work
      var logContext = null;
      try {
        var current = org.apache.log4j.MDC.getContext();
        logContext = current != null ? new java.util.HashMap(current) : null;
      } catch (_noLogContext) {
        logContext = null;
      }
      var thread = new java.lang.Thread(new java.lang.Runnable({ run: function () {
        try {
          if (logContext != null) {
            var keys = logContext.keySet().toArray();
            for (var i = 0; i < keys.length; i++) {
              org.apache.log4j.MDC.put(keys[i], logContext.get(keys[i]));
            }
          }
        } catch (_ignoreLogContext) {}
        work();
      } }), String(name || "lib_ConvertigoMCP bounded call"));
      thread.setDaemon(true);
      thread.start();
      return thread;
    },
    join: function (thread, timeoutMs) {
      try {
        thread.join(Math.max(1, Math.round(timeoutMs)));
      } catch (_interrupted) {}
      return thread.isAlive() !== true;
    },
    now: function () {
      return Number(java.lang.System.currentTimeMillis());
    }
  };
};
