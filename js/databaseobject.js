/*
 * Shared helpers for lib_ConvertigoMCP sequences.
 * These functions run in the Rhino context used by Convertigo sequences.
 */

include("js/util.js");
include("js/xmlizable.js");
include("js/rhino_loop_bindings.js");
include("js/http_path.js");

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.util = C8O.util || {};
C8O.dbo = C8O.dbo || {};
C8O.cache = C8O.cache || {};

include("js/databaseobject_persist.js");
include("js/databaseobject_studio.js");
// Classname helpers: Convertigo beans live under com.twinsoft.convertigo.beans.*
var _BEANS_PREFIX = "com.twinsoft.convertigo.beans.";

// Simple helper to test non-empty values.
function notEmpty(value) {
  return value !== null && value !== undefined && String(value).length > 0;
}
C8O.util.notEmpty = notEmpty;

C8O.util.toFqcn = C8O.util.toFqcn || function (name) {
  var text = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(name || "") : String(name || "");
  if (!text.length) {
    return text;
  }
  var hashIndex = text.indexOf("#");
  if (hashIndex !== -1) {
    var baseText = text.substring(0, hashIndex);
    var logicalId = text.substring(hashIndex + 1);
    var fqcnBase = baseText.indexOf("com.") === 0 ? baseText : _BEANS_PREFIX + baseText;
    return fqcnBase + "#" + logicalId;
  }
  return text.indexOf("com.") === 0 ? text : _BEANS_PREFIX + text;
};
C8O.util.fromFqcn = C8O.util.fromFqcn || function (name) {
  var text = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(name || "") : String(name || "");
  if (!text.length) {
    return text;
  }
  var hashIndex = text.indexOf("#");
  if (hashIndex !== -1) {
    var baseText = text.substring(0, hashIndex);
    var logicalId = text.substring(hashIndex + 1);
    var shortBase = baseText.indexOf(_BEANS_PREFIX) === 0 ? baseText.substring(_BEANS_PREFIX.length) : baseText;
    return shortBase + "#" + logicalId;
  }
  return text.indexOf(_BEANS_PREFIX) === 0 ? text.substring(_BEANS_PREFIX.length) : text;
};

C8O.dbo.parseLogicalClassToken = function (value) {
  var raw = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(value || "") : String(value || "").trim();
  var hashIndex = raw.indexOf("#");
  var baseText = hashIndex === -1 ? raw : raw.substring(0, hashIndex);
  var logicalId = hashIndex === -1 ? "" : raw.substring(hashIndex + 1);
  var baseFqcn = C8O.util.toFqcn ? C8O.util.toFqcn(baseText) : baseText;
  return {
    raw: raw,
    baseClassName: C8O.util.fromFqcn ? C8O.util.fromFqcn(baseFqcn) : baseFqcn,
    baseClassFqcn: baseFqcn,
    logicalId: logicalId,
    hasLogicalId: logicalId.length > 0
  };
};

C8O.dbo.buildLogicalClassName = function (classNameOrFqcn, logicalId) {
  var baseText = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(classNameOrFqcn || "") : String(classNameOrFqcn || "").trim();
  var shortBase = C8O.util.fromFqcn ? C8O.util.fromFqcn(baseText) : baseText;
  var idText = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(logicalId || "") : String(logicalId || "").trim();
  return idText.length ? shortBase + "#" + idText : shortBase;
};

(function () {
  function getProjectStore() {
    try {
      if (typeof context !== "undefined" && context && context.project) {
        var project = context.project;
        if (project && typeof project.get === "function" && typeof project.set === "function") {
          return project;
        }
      }
    } catch (_ignoreProjectStore) {}
    return null;
  }

  C8O.cache._getProjectStore = getProjectStore;

  C8O.cache.getProjectValue = function (key) {
    var store = getProjectStore();
    if (!store) {
      return null;
    }
    var value = store.get(key);
    return typeof value === "undefined" ? null : value;
  };

  C8O.cache.setProjectValue = function (key, value) {
    var store = getProjectStore();
    if (!store) {
      return false;
    }
    store.set(key, value);
    return true;
  };

  C8O.cache.getProjectMap = function (key) {
    var store = getProjectStore();
    if (!store) {
      return null;
    }
    var bucket = store.get(key);
    if (!bucket || typeof bucket !== "object") {
      bucket = {};
      store.set(key, bucket);
    }
    return bucket;
  };
})();


C8O.dbo.LLM_HINTS = C8O.dbo.LLM_HINTS || {};

var SINGLE_SOURCE_HINT =
  'SmartType sources must be JSON arrays of the form ["<stepPriority>", "<xpath>"]. ' +
  'The first element is the numeric priority of the step exposing the source document, ' +
  'the second element is the XPath evaluated against that step output. ' +
  'For TransactionStep or RequestableStep output, start from ./document/... (for example ./document/object/ip/text()). ' +
  'Do not reference requestable variable names or QNames directly, and never merge both values into a single string (e.g., no "123,./text()").';

var SMART_TYPE_VALUE_HINT =
  'SmartType values are JSON objects like {"mode":"PLAIN","expression":"text"}. ' +
  'Use {"mode":"JS","expression":"<javascript>"} for evaluated expressions, or {"mode":"SOURCE","sources":["<stepPriority>","<xpath>"]} to pull data from another step output.';

// NGX (MobileSmartSourceType) values do not share the sequence step SmartType format:
// _buildMobileSmartSourceType rejects mode JS and reads "value".
var NGX_SMART_TYPE_VALUE_HINT =
  'NGX SmartType values are JSON objects like {"mode":"PLAIN","value":"text"}. ' +
  'Use {"mode":"SCRIPT","value":"<expression>"} for evaluated expressions (not JS), or {"mode":"SOURCE","value":"<smart-source-json>"} for a picker source. Read convertigo://guides/ngx/smartsource.';

var MULTI_SOURCES_HINT =
  'sourcesDefinition expects an array of entries, each entry providing a label, a SmartType source (same ["<stepPriority>", "<xpath>"] structure), and an optional fallback value. ' +
  'Build it as a JSON array of objects such as { description: "optional", source: ["1234567890", "./text()"], defaultValue: "" }, source also taken as {step: "<step name>", xpath: "./text()"}. databaseobject-tree-get shows each entry as the row [description, source, defaultValue], taken as well.';

// HTTP connector hints
var HTTP_URL_HINT =
  'Set the base URL with scheme + host, no trailing slash (e.g., https://httpbin.org). Do not set it to "/" else subPath will produce //path.';
var HTTP_BASEDIR_HINT =
  'Root path (baseDir) is appended after host and before subPath. Leave empty or without trailing slash to avoid // when subPath starts with "/". Example: host=https://httpbin.org, baseDir="", subPath="/ip" -> https://httpbin.org/ip.';
var HTTP_SUBPATH_HINT =
  'SubPath must start with "/" (e.g., /ip). The final URL is base url + subPath (e.g., https://httpbin.org/ip). Avoid double slashes.';

var singleSourceClasses = [
  "com.twinsoft.convertigo.beans.variables.StepVariable",
  "com.twinsoft.convertigo.beans.steps.IfExistStep",
  "com.twinsoft.convertigo.beans.steps.IfExistThenElseStep",
  "com.twinsoft.convertigo.beans.steps.IsInStep",
  "com.twinsoft.convertigo.beans.steps.IsInThenElseStep",
  "com.twinsoft.convertigo.beans.steps.IteratorStep",
  "com.twinsoft.convertigo.beans.steps.JsonSourceStep",
  "com.twinsoft.convertigo.beans.steps.SimpleSourceStep",
  "com.twinsoft.convertigo.beans.steps.SmtpStep",
  "com.twinsoft.convertigo.beans.steps.SourceStep",
  "com.twinsoft.convertigo.beans.steps.WriteBase64Step",
  "com.twinsoft.convertigo.beans.steps.WriteCSVStep",
  "com.twinsoft.convertigo.beans.steps.WriteJSONStep",
  "com.twinsoft.convertigo.beans.steps.WriteXMLStep",
  "com.twinsoft.convertigo.beans.steps.XMLAttributeStep",
  "com.twinsoft.convertigo.beans.steps.XMLCopyStep",
  "com.twinsoft.convertigo.beans.steps.XMLCountStep",
  "com.twinsoft.convertigo.beans.steps.XMLElementStep",
  "com.twinsoft.convertigo.beans.steps.XMLSortStep",
  "com.twinsoft.convertigo.beans.steps.XMLSplitStep",
  "com.twinsoft.convertigo.beans.steps.XMLTransformStep"
];

for (var i = 0; i < singleSourceClasses.length; i++) {
  C8O.dbo.LLM_HINTS[singleSourceClasses[i] + "#sourceDefinition"] = SINGLE_SOURCE_HINT;
}

var multiSourceProperties = [
  { className: "com.twinsoft.convertigo.beans.steps.XMLConcatStep", property: "sourcesDefinition" },
  { className: "com.twinsoft.convertigo.beans.steps.XMLDateTimeStep", property: "sourcesDefinition" }
];

for (var j = 0; j < multiSourceProperties.length; j++) {
  var entry = multiSourceProperties[j];
  C8O.dbo.LLM_HINTS[entry.className + "#" + entry.property] = MULTI_SOURCES_HINT;

// HTTP hints keyed on short class names (className is shortened in outputs)
C8O.dbo.LLM_HINTS["connectors.HttpConnector#url"] = HTTP_URL_HINT;
C8O.dbo.LLM_HINTS["connectors.HttpConnector#baseDir"] = HTTP_BASEDIR_HINT;
C8O.dbo.LLM_HINTS["transactions.HttpTransaction#subPath"] = HTTP_SUBPATH_HINT;
}

C8O.dbo.getSmartTypeValueHint = function () {
  return SMART_TYPE_VALUE_HINT;
};

C8O.dbo.resolveLlmHint = function (className, propertyName, propertyEntry) {
  var classLabel = className == null ? "" : String(className);
  var propertyLabel = propertyName == null ? "" : String(propertyName);
  var key = classLabel + "#" + propertyLabel;
  if (C8O.dbo.LLM_HINTS && C8O.dbo.LLM_HINTS[key]) {
    return String(C8O.dbo.LLM_HINTS[key]);
  }
  var normalizedName = propertyLabel.toLowerCase();
  if (normalizedName === "sourcedefinition") {
    return SINGLE_SOURCE_HINT;
  }
  if (normalizedName === "sourcesdefinition") {
    return MULTI_SOURCES_HINT;
  }
  if (propertyEntry) {
    if (propertyEntry.type && String(propertyEntry.type).indexOf("MobileSmartSourceType") !== -1) {
      return NGX_SMART_TYPE_VALUE_HINT;
    }
    var kind = propertyEntry.kind || propertyEntry.valueKind || "";
    if (kind) {
      kind = String(kind).toLowerCase();
      if (kind === "smarttype") {
        return SMART_TYPE_VALUE_HINT;
      }
    }
    var typeName = propertyEntry.type ? String(propertyEntry.type).toLowerCase() : "";
    if (typeName.indexOf("smarttype") !== -1) {
      return SMART_TYPE_VALUE_HINT;
    }
  }
  return null;
};









/**
 * Returns a trimmed string representation or an empty string when null/undefined.
 */
/**
 * Ensures we have access to the current project from the context.
 */
C8O.dbo.requireProject = function (context) {
  if (!context || !context.project) {
    throw new Error("No project context available");
  }
  return context.project;
};

/**
 * Resolves a database object by QName. Throws when not found unless optional.
 */
C8O.dbo._extractProjectName = function (qname) {
  var input = C8O.util.toTrimmedString(qname);
  if (!input.length) {
    return "";
  }
  var dotIndex = input.indexOf(".");
  var colonIndex = input.indexOf(":");
  var cutIndex = -1;
  if (dotIndex === -1 && colonIndex === -1) {
    cutIndex = -1;
  } else if (dotIndex === -1) {
    cutIndex = colonIndex;
  } else if (colonIndex === -1) {
    cutIndex = dotIndex;
  } else {
    cutIndex = Math.min(dotIndex, colonIndex);
  }
  if (cutIndex <= 0) {
    return input;
  }
  return input.substring(0, cutIndex);
};

C8O.dbo._listProjectNames = function () {
  var names = [];
  try {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var javaNames = Engine.theApp.databaseObjectsManager.getAllProjectNamesList();
    if (javaNames != null) {
      for (var i = 0; i < javaNames.size(); i++) {
        names.push(String(javaNames.get(i)));
      }
    }
  } catch (_ignoreProjects) {}
  return names;
};

C8O.dbo._findExistingAncestor = function (qname) {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var manager = Engine.theApp.databaseObjectsManager;
  var candidate = C8O.util.toTrimmedString(qname);
  var seen = {};
  while (candidate.length) {
    var dot = candidate.lastIndexOf(".");
    var colon = candidate.lastIndexOf(":");
    var cut = Math.max(dot, colon);
    if (cut <= 0) {
      break;
    }
    candidate = candidate.substring(0, cut);
    if (!candidate.length || seen[candidate]) {
      continue;
    }
    seen[candidate] = true;
    try {
      var ancestor = manager.getDatabaseObjectByQName(candidate);
      if (ancestor != null) {
        return ancestor;
      }
    } catch (_ignoreAncestor) {}
  }
  return null;
};

C8O.dbo._buildResolveError = function (qname, opts, rootError) {
  var prefix = opts && opts.messagePrefix ? String(opts.messagePrefix) + ": " : "";
  var baseMessage = prefix + "Database object not found: " + qname;
  var hints = [];
  var projectName = C8O.dbo._extractProjectName(qname);
  if (projectName) {
    var knownProjects = C8O.dbo._listProjectNames();
    var hasProject = false;
    for (var i = 0; i < knownProjects.length; i++) {
      if (knownProjects[i] === projectName) {
        hasProject = true;
        break;
      }
    }
    if (!hasProject) {
      hints.push(
        "Project \"" +
          projectName +
          "\" is not loaded. Run project-list to inspect available projects or import \"" +
          projectName +
          "\" before targeting it."
      );
    }
  }
  // Suggest the exact QName of objects named like the last segment asked for: after a context
  // compaction agents rebuild QNames from memory (Project.sequences.x, x/step, x#y).
  var use = "";
  if (projectName) {
    try {
      var wanted = String(qname).split(/[.:\/#]/).pop();
      var project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(projectName, false);
      if (wanted && project) {
        var found = [];
        var stack = [project];
        var visited = 0;
        while (stack.length && visited < 20000 && found.length < 6) {
          var node = stack.pop();
          visited++;
          if (String(node.getName()) === wanted) {
            found.push(String(node.getFullQName ? node.getFullQName() : node.getQName()));
          }
          var kids = C8O.dbo.getDirectChildren(node);
          for (var k = 0; k < kids.length; k++) {
            stack.push(kids[k]);
          }
        }
        if (found.length) {
          // An agent got this answer 18 times in 5 minutes with the candidates in it, and guessed again: one object of the
          // kind asked (or one object of that name) is named as the QName to use.
          use = C8O.dbo.notFoundUse(qname, found, !stack.length && found.length < 6);
          if (use) {
            hints.push("Call again with target " + use + ".");
          }
          hints.push("Objects named \"" + wanted + "\": " + found.slice(0, 3).join(", ") + (found.length > 3 ? " and more" : "") + ".");
        }
      }
    } catch (_ignoreNameSuggestion) {}
    hints.push("QName shape: <Project>.sq:<sequence>, <Project>.cn:<connector>.tr:<transaction>, " +
      "steps under a sequence as <sequence QName>.st:<step> (nested steps without the st: prefix), " +
      "NGX objects under <Project>.Application.NgxApp with a type prefix and their name only: pg:<Page>, sp:<shared component>, " +
      "sa:<shared action>, mn:<menu>; copy QNames from databaseobject-tree-get or databaseobject-search.");
  }
  var ancestor = C8O.dbo._findExistingAncestor(qname);
  if (ancestor != null) {
    var close = C8O.dbo._childrenNamedLike(ancestor, qname);
    if (close.length) {
      hints.push("Children of the closest existing ancestor with a close name: " + close.join(", ") + ".");
    }
    var ancestorQName = "";
    try {
      ancestorQName = ancestor.getFullQName ? String(ancestor.getFullQName()) : String(ancestor);
    } catch (_ignoreQName) {
      ancestorQName = String(ancestor);
    }
    var ancestorClass = "";
    try {
      ancestorClass = ancestor.getClass ? String(ancestor.getClass().getName()) : "";
    } catch (_ignoreClass) {}
    var ancestorLabel = ancestorQName;
    if (ancestorClass && ancestorClass.length) {
      ancestorLabel += " (" + ancestorClass + ")";
    }
    hints.push(
      "Closest existing ancestor: " +
        ancestorLabel +
        ". Call databaseobject-tree-get with target=\"" +
        ancestorQName +
        "\", childrenDepth=1, properties=\"none\"."
    );
  }
  if (!hints.length) {
    hints.push('Call tool_project-list to list available roots.');
  }
  var message = baseMessage + ". " + hints.join(" ");
  var error = new Error(message);
  if (use) {
    error.use = use;
  }
  if (rootError && rootError.stack) {
    error.stack = rootError.stack;
  }
  return error;
};

// The QName to use for a QName not found, among the objects of the same name (found, complete when the whole project
// was walked): the only one of the kind asked (the type prefix of its last segment, sq: tr: pg: st:...), else the only
// one. "" when there is no single answer.
C8O.dbo.notFoundUse = function (asked, found, complete) {
  var list = (found || []).map(function (q) { return String(q); });
  // a walk cut short (a big project, or the first 6 found) gives no certain single answer
  if (complete === false || !list.length) {
    return "";
  }
  if (list.length === 1) {
    return list[0];
  }
  var kindOf = function (q) {
    var m = /^([A-Za-z]{1,4}):/.exec(String(q).split(".").pop());
    return m ? m[1] : "";
  };
  var kind = kindOf(asked);
  if (!kind) {
    return "";
  }
  var same = list.filter(function (q) { return kindOf(q) === kind; });
  return same.length === 1 ? same[0] : "";
};

// A nested step has no st: prefix (<seq>.st:ifAllowed.call_x), but agents write <seq>.st:ifAllowed.st:call_x:
// accept that spelling for the same object.
C8O.dbo._resolveNestedStepAlias = function (text) {
  var first = text.indexOf(".st:");
  if (first < 0) {
    return null;
  }
  var tail = text.substring(first + 4);
  var fixed = tail.replace(/\.st:/g, ".");
  if (fixed === tail) {
    return null;
  }
  try {
    return Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getDatabaseObjectByQName(text.substring(0, first + 4) + fixed);
  } catch (_noAlias) {
    return null;
  }
};

// A QName whose type prefixes are guessed (ct: on a nested component, pg: missing or wrong) was not found (run 9a): walk
// it by object names, segment by segment, ignoring the prefixes, and accept it only when each name is one child.
C8O.dbo._resolveByChildNames = function (text) {
  var segments = String(text).split(".");
  if (segments.length < 2) {
    return null;
  }
  try {
    var dbo = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(segments[0], false);
    for (var i = 1; dbo != null && i < segments.length; i++) {
      var name = segments[i].replace(/^[A-Za-z]{1,4}:/, "");
      var kids = C8O.dbo.getDirectChildren(dbo);
      var found = null;
      var count = 0;
      for (var k = 0; k < kids.length; k++) {
        if (String(kids[k].getName()) === name) {
          found = kids[k];
          count++;
        }
      }
      // <ClassName>_<name>, the class written before the name: accepted when that class and name select one child.
      var classed = count !== 1 ? /^([A-Za-z][A-Za-z0-9]*)_(.+)$/.exec(name) : null;
      if (classed) {
        found = null;
        count = 0;
        for (var c = 0; c < kids.length; c++) {
          if (String(kids[c].getName()) === classed[2] && String(kids[c].getClass().getSimpleName()) === classed[1]) {
            found = kids[c];
            count++;
          }
        }
      }
      dbo = count === 1 ? found : null;
    }
    return dbo;
  } catch (_noWalk) {
    return null;
  }
};

// The direct children of `parent` whose name is close to the last segment of `qname`, as QNames: the same name in another
// case, or a name the segment ends with (a colleague's agent wrote NgxApp.UISharedRegularComponent_treeTable for
// NgxApp.sp:treeTable).
C8O.dbo._childrenNamedLike = function (parent, qname) {
  var squash = function (text) { return String(text).toLowerCase().replace(/[^a-z0-9]/g, ""); };
  var wanted = squash(String(qname).split(".").pop().replace(/^[A-Za-z]{1,4}:/, ""));
  var out = [];
  if (wanted.length < 3) {
    return out;
  }
  try {
    var kids = C8O.dbo.getDirectChildren(parent);
    for (var k = 0; k < kids.length && out.length < 5; k++) {
      var name = squash(kids[k].getName());
      if (name.length >= 3 && (name === wanted || wanted.slice(-name.length) === name || name.indexOf(wanted) >= 0)) {
        out.push(String(kids[k].getFullQName ? kids[k].getFullQName() : kids[k].getQName()));
      }
    }
  } catch (_ignoreCloseChildren) {}
  return out;
};

// HSQLDB file databases of a project stay open in the Studio JVM after the project is deleted: the engine contexts
// keep their connections. A project created again with the same connector URL then reads the former tables (run 8c
// found run 7's). SHUTDOWN closes each of them; ifexists=true never creates a database that is not there.
C8O.dbo.shutdownProjectHsqldb = function (projectName) {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var out = [];
  var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(projectName, false);
  if (project == null) {
    return out;
  }
  // Databases still open in the JVM under the project folder, even with no connector naming them any more.
  var projectDir = String(new java.io.File(project.getDirPath()).getCanonicalPath());
  try {
    var uris = Packages.org.hsqldb.DatabaseManager.getDatabaseURIs();
    var it = uris.iterator();
    while (it.hasNext()) {
      var uri = String(it.next());
      var openPath = uri.replace(/^file:/, "");
      if (openPath.indexOf(projectDir) === 0) {
        out.push(C8O.dbo._shutdownHsqldb("(open in the JVM)", openPath, "SA", ""));
      }
    }
  } catch (_noDatabaseManager) {}
  var connectors = project.getConnectorsList();
  for (var i = 0; i < connectors.size(); i++) {
    var connector = connectors.get(i);
    var url = "";
    try {
      url = String(connector.getJdbcURL());
    } catch (_notSql) {
      continue;
    }
    if (url.indexOf("jdbc:hsqldb:file:") !== 0) {
      continue;
    }
    var path = url.substring("jdbc:hsqldb:file:".length).split(";")[0];
    path = String(Engine.theApp.filePropertyManager.getFilepathFromProperty(path, projectName));
    var user = "";
    var password = "";
    try { user = String(connector.getRealJdbcUserName() || ""); } catch (_noUser) {}
    try { password = String(connector.getRealJdbcUserPassword() || ""); } catch (_noPassword) {}
    var already = out.some(function (o) { return o.database === path && o.status === "closed"; });
    if (!already) {
      out.push(C8O.dbo._shutdownHsqldb(String(connector.getName()), path, user || "SA", password));
    }
  }
  return out;
};

C8O.dbo._shutdownHsqldb = function (label, path, user, password) {
  var entry = { connector: label, database: path, status: "" };
  try {
    var jdbc = java.sql.DriverManager.getConnection("jdbc:hsqldb:file:" + path + ";ifexists=true", user, password);
    try {
      var statement = jdbc.createStatement();
      statement.execute("SHUTDOWN");
      statement.close();
      entry.status = "closed";
    } finally {
      try { jdbc.close(); } catch (_closed) {}
    }
  } catch (e) {
    entry.status = /does not exist|not found/i.test(String(e)) ? "not_open" : "error: " + String(e).substring(0, 160);
  }
  return entry;
};

// A JS SmartType expression written as an object literal, {}, {a: 1}, is evaluated as a block and gives undefined:
// a JsonToXmlStep then fails with a bare NullPointerException that names no step (run 8e). Wrap it: ({}).
C8O.dbo._wrapObjectLiteral = function (mode, expression) {
  var text = String(expression);
  var trimmed = text.trim();
  if (String(mode) === "JS" && trimmed.charAt(0) === "{" && trimmed.charAt(trimmed.length - 1) === "}") {
    return "(" + trimmed + ")";
  }
  return text;
};

// When a sequence fails with "An exception occured while executing step" and no detail, the engine names no step.
// Look over its steps for the causes seen in the runs and return hints with the step QNames.
C8O.dbo.stepErrorHints = function (projectName, sequenceName) {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var hints = [];
  var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(projectName), false);
  var sequence = project ? project.getSequenceByName(String(sequenceName)) : null;
  if (sequence == null) {
    return hints;
  }
  var visit = function (dbo) {
    try {
      var descriptors = java.beans.Introspector.getBeanInfo(dbo.getClass()).getPropertyDescriptors();
      for (var i = 0; i < descriptors.length; i++) {
        var pd = descriptors[i];
        if (pd.getPropertyType() == null || String(pd.getPropertyType().getName()) !== "com.twinsoft.convertigo.beans.steps.SmartType" ||
            pd.getReadMethod() == null) {
          continue;
        }
        var value = pd.getReadMethod().invoke(dbo);
        if (value == null || String(value.getMode()) !== "JS") {
          continue;
        }
        var expr = String(value.getExpression() || "").trim();
        var where = String(dbo.getFullQName ? dbo.getFullQName() : dbo.getQName()) + " " + pd.getName();
        if (expr.charAt(0) === "{" && expr.charAt(expr.length - 1) === "}") {
          hints.push(where + ": the JS expression " + expr.substring(0, 60) + " is an object literal evaluated as a block (undefined); write (" + expr.substring(0, 40) + (expr.length > 40 ? "..." : "") + ").");
        } else if (!expr.length) {
          hints.push(where + ": empty JS expression.");
        }
      }
    } catch (_ignoreIntrospection) {}
    var kids = C8O.dbo.getDirectChildren ? C8O.dbo.getDirectChildren(dbo) : [];
    for (var k = 0; k < kids.length; k++) {
      visit(kids[k]);
    }
  };
  visit(sequence);
  // Last resort only: requestable-execute calls this when neither the error document nor the project named the step or the
  // cause (js/requestable_failure.js). Disabling steps one by one cost a customer's agent hours on existing sequences.
  hints.push("The engine named neither the failing step nor its cause. First run alone, with requestable-execute, each sequence " +
    "or transaction this sequence calls (a call that answers an error does not stop the sequence), and read project-brief for " +
    "its steps. Last resort only, as it changes the project: disable steps from the end with databaseobject-tree-apply " +
    "{properties:{isEnabled:false}} and run again, then enable them back.");
  return hints;
};

// The tools that act on a whole project refuse no name, a name the engine does not know, and the MCP server's own
// project. project-save fell back to it for an unknown name and saved it (24 YAML files rewritten), project-delete
// fell back to it for an empty name, and project-reload waited 120 s on an unknown project.
C8O.dbo.requireTargetProject = function (name, verb) {
  var text = C8O.util.toTrimmedString(name);
  if (!text.length) {
    throw new Error("project is required: the technical name of the project to " + verb + " (project-list gives them).");
  }
  var exists = false;
  try {
    exists = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.existsProject(text) === true;
  } catch (_noExists) {}
  if (!exists) {
    throw new Error("Unknown project: " + text + ". project-list gives the loaded projects.");
  }
  var own = "";
  try {
    own = typeof context !== "undefined" && context && context.project ? String(context.project.getName()) : "";
  } catch (_noContext) {}
  if (own.length && text === own) {
    throw new Error("The running MCP server project " + own + " cannot be the target of project-" + verb + ".");
  }
  return text;
};

// Plain text properties that nothing evaluates as JavaScript.
C8O.dbo._TEXT_ONLY_PROPERTIES = { sqlQuery: true, comment: true, description: true, nodeText: true, nodeName: true };

// What to do instead, for a text-only property given a JS expression.
C8O.dbo._TEXT_ONLY_HINTS = {
  nodeText: " To output a computed value, point sourceDefinition of this step to the step holding it, or use an ElementStep / AttributeStep whose expression property is the JS."
};

// The text of a JS string literal ('...' or "..."), or null when the expression is something else.
C8O.dbo._jsStringLiteralText = function (expression) {
  var m = /^\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*$/.exec(String(expression));
  if (!m) {
    return null;
  }
  try {
    return m[2] !== undefined ? JSON.parse('"' + m[2] + '"') : JSON.parse('"' + m[1].replace(/\\'/g, "'").replace(/"/g, '\\"') + '"');
  } catch (_notJsonEscapes) {
    return m[2] !== undefined ? m[2] : m[1];
  }
};

C8O.dbo.resolve = function (qname, options) {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var opts = options || {};
  var text = C8O.util.toTrimmedString(qname);
  if (!text.length) {
    throw new Error((opts.messagePrefix || "") + "QName is required");
  }
  try {
    var dbo = Engine.theApp.databaseObjectsManager.getDatabaseObjectByQName(text);
    if (dbo == null) {
      dbo = C8O.dbo._resolveNestedStepAlias(text);
    }
    if (dbo == null) {
      dbo = C8O.dbo._resolveByChildNames(text);
    }
    if (dbo == null) {
      if (opts.optional) {
        return null;
      }
      throw C8O.dbo._buildResolveError(text, opts);
    }
    return dbo;
  } catch (lookupError) {
    var aliased = C8O.dbo._resolveNestedStepAlias(text) || C8O.dbo._resolveByChildNames(text);
    if (aliased != null) {
      return aliased;
    }
    if (opts.optional) {
      return null;
    }
    if (lookupError instanceof Error) {
      throw C8O.dbo._buildResolveError(text, opts, lookupError);
    }
    throw C8O.dbo._buildResolveError(text, opts, new Error(String(lookupError)));
  }
};

/**
 * Normalize property updates from any MCP-friendly representation to
 * a key/value object accepted by applyPropertyUpdates():
 * - map: { "Color": "success" }
 * - array: [{ "name": "Color", "value": "success" }]
 * - object wrapper: { "properties": [ ... ] } or { "entries": [ ... ] }
 */
C8O.dbo._normalizePropertyUpdates = function (input, errors, label) {
  var scope = C8O.util.toTrimmedString(label || "properties");

  function pushError(message) {
    if (errors && errors.push) {
      errors.push({ name: scope, message: String(message) });
    }
  }

  function toMapFromList(list) {
    var out = {};
    for (var i = 0; i < list.length; i++) {
      var entry = list[i];
      if (!entry || !C8O.util.isPlainObject(entry)) {
        pushError("Ignoring non-object property entry at index " + i + ".");
        continue;
      }
      var entryName = C8O.util.toTrimmedString(
        entry.name != null ? entry.name :
        (entry.key != null ? entry.key : entry.property)
      );
      if (!entryName.length) {
        pushError("Ignoring property entry without name at index " + i + ".");
        continue;
      }
      var hasValue = Object.prototype.hasOwnProperty.call(entry, "value");
      var hasNewValue = Object.prototype.hasOwnProperty.call(entry, "newValue");
      if (!hasValue && !hasNewValue) {
        pushError("Ignoring property entry '" + entryName + "' without value.");
        continue;
      }
      out[entryName] = hasValue ? entry.value : entry.newValue;
    }
    return out;
  }

  if (input == null) {
    return {};
  }

  if (Array.isArray(input)) {
    return toMapFromList(input);
  }

  if (C8O.util.isPlainObject(input)) {
    var wrapperList = null;
    if (Array.isArray(input.properties)) {
      wrapperList = input.properties;
    } else if (Array.isArray(input.entries)) {
      wrapperList = input.entries;
    } else if (Array.isArray(input.updates)) {
      wrapperList = input.updates;
    }
    if (wrapperList != null) {
      return toMapFromList(wrapperList);
    }
    return input;
  }

  pushError("Properties payload must be a JSON object or an array of {name,value} entries.");
  return {};
};

/**
 * Parse and normalize property payloads.
 */
C8O.dbo.parsePropertyUpdates = function (input, errors) {
  var payload = input;

  if (payload && typeof payload.unwrap === "function") {
    try {
      payload = payload.unwrap();
    } catch (_ignoreUnwrapPayload) {}
  }

  if (typeof payload === "string") {
    var trimmed = C8O.util.toTrimmedString(payload);
    if (!trimmed.length) {
      return {};
    }
    var parsed = C8O.util.tryParseJson(trimmed, errors, "properties");
    if (parsed && typeof parsed === "string") {
      var nested = C8O.util.tryParseJson(parsed, errors, "properties");
      if (nested) {
        parsed = nested;
      }
    }
    if (!parsed) {
      if (errors && errors.push) {
        errors.push({ name: "properties", message: "Properties payload must be a JSON object or an array of {name,value} entries." });
      }
      return {};
    }
    payload = parsed;
  }

  return C8O.dbo._normalizePropertyUpdates(payload, errors, "properties");
};

C8O.dbo._getDescriptorMap = function (dbo) {
  var CachedIntrospector = Packages.com.twinsoft.convertigo.engine.util.CachedIntrospector;
  var beanInfo = CachedIntrospector.getBeanInfo(dbo.getClass());
  var descriptors = beanInfo.getPropertyDescriptors();
  var map = {};
  for (var i = 0; i < descriptors.length; i++) {
    map[descriptors[i].getName()] = descriptors[i];
  }
  return map;
};

C8O.dbo._isPageRootField = function (dbo, propertyName) {
  if (!dbo || C8O.util.toTrimmedString(propertyName).toLowerCase() !== "isroot") {
    return false;
  }
  try {
    return /\.PageComponent$/.test(String(dbo.getClass().getName()));
  } catch (_ignorePageRootClass) {
    return false;
  }
};

C8O.dbo._pageRootValue = function (dbo) {
  try {
    return dbo.isRoot === true || java.lang.Boolean.TRUE.equals(dbo.isRoot);
  } catch (_ignorePageRootRead) {
    return false;
  }
};

C8O.dbo._applyPageRootValue = function (dbo, rawValue) {
  var enabled = rawValue === true || java.lang.Boolean.TRUE.equals(rawValue) || C8O.util.toTrimmedString(rawValue).toLowerCase() === "true";
  var previous = C8O.dbo._pageRootValue(dbo);
  var application = dbo.getParent ? dbo.getParent() : null;

  if (enabled) {
    if (!application || typeof application.setRootPage !== "function") {
      throw new Error("The page does not belong to an application that can select a root page.");
    }
    application.setRootPage(dbo);
  } else if (previous) {
    throw new Error("A current root page cannot be cleared directly; set isRoot=true on its replacement page.");
  } else {
    dbo.isRoot = false;
  }

  try {
    dbo.hasChanged = true;
  } catch (_ignorePageRootDirty) {}
  try {
    if (application) {
      application.hasChanged = true;
    }
  } catch (_ignoreApplicationRootDirty) {}
  try {
    var project = dbo.getProject ? dbo.getProject() : null;
    if (project) {
      project.hasChanged = true;
    }
  } catch (_ignoreProjectRootDirty) {}

  return {
    previousValue: previous,
    newValue: enabled
  };
};

C8O.dbo._toJsArray = function (javaArrayLike) {
  var list = [];
  if (!javaArrayLike) {
    return list;
  }
  try {
    for (var i = 0; i < javaArrayLike.length; i++) {
      list.push(javaArrayLike[i]);
    }
    return list;
  } catch (_ignoreArrayLength) {}
  try {
    var iterator = javaArrayLike.iterator();
    while (iterator.hasNext()) {
      list.push(iterator.next());
    }
  } catch (_ignoreIterator) {}
  return list;
};

C8O.dbo._hasNotSetSentinel = function (ionProperty) {
  var values = [];
  try {
    values = C8O.dbo._toJsArray(ionProperty.getValues());
  } catch (_ignoreValues) {
    values = [];
  }
  for (var i = 0; i < values.length; i++) {
    var value = values[i];
    try {
      if (value === false || java.lang.Boolean.FALSE.equals(value)) {
        return true;
      }
    } catch (_ignoreBooleanFalse) {
      if (value === false) {
        return true;
      }
    }
  }
  return false;
};

C8O.dbo._getDynamicPropertyContext = function (dbo) {
  var ionBean = null;
  try {
    if (dbo && typeof dbo.getIonBean === "function") {
      ionBean = dbo.getIonBean();
    }
  } catch (_ignoreGetIonBean) {
    ionBean = null;
  }
  if (!ionBean) {
    return null;
  }

  var byLookup = {};
  var byName = {};
  var byLabel = {};
  var properties = null;
  try {
    properties = ionBean.getProperties();
  } catch (_ignoreGetProperties) {
    properties = null;
  }
  if (!properties) {
    return { ionBean: ionBean, byLookup: byLookup, byName: byName };
  }

  try {
    var iterator = properties.values().iterator();
    while (iterator.hasNext()) {
      var ionProperty = iterator.next();
      if (!ionProperty) {
        continue;
      }
      try {
        if (ionProperty.isHidden() === true) {
          continue;
        }
      } catch (_ignoreIsHidden) {}

      var dynamicName = "";
      try {
        dynamicName = String(ionProperty.getName() || "");
      } catch (_ignorePropertyName) {
        dynamicName = "";
      }
      dynamicName = C8O.util.toTrimmedString(dynamicName);
      if (!dynamicName.length) {
        continue;
      }

      var dynamicLabel = dynamicName;
      try {
        dynamicLabel = String(ionProperty.getLabel() || dynamicName);
      } catch (_ignorePropertyLabel) {
        dynamicLabel = dynamicName;
      }
      dynamicLabel = C8O.util.toTrimmedString(dynamicLabel);

      var meta = {
        name: dynamicName,
        label: dynamicLabel,
        hasNotSetSentinel: C8O.dbo._hasNotSetSentinel(ionProperty)
      };
      byName[dynamicName] = meta;
      byLookup[dynamicName.toLowerCase()] = dynamicName;
      if (dynamicLabel.length) {
        var labelKey = dynamicLabel.toLowerCase();
        byLabel[labelKey] = Object.prototype.hasOwnProperty.call(byLabel, labelKey) && byLabel[labelKey] !== dynamicName ? "" : dynamicName;
      }
    }
  } catch (_ignoreDynamicIterator) {}
  // A label names a property only when no property has that name and no other one that label: the label of Placement is
  // Position on a Tooltips, so a written Position went to Placement, with status ok.
  for (var label in byLabel) {
    if (byLabel[label].length && !Object.prototype.hasOwnProperty.call(byLookup, label)) {
      byLookup[label] = byLabel[label];
    }
  }

  return { ionBean: ionBean, byLookup: byLookup, byName: byName };
};

// An NGX property is "not set" when its value is the text "not set" (IonProperty turns it into the engine's
// Boolean false sentinel; the page then renders no attribute and beanData leaves it out). The text "false" is a
// value: plain:false renders value="false". Unsetting with false wrote the text false, so a Placeholder unset with
// null showed "false" on the page.
C8O.dbo._NGX_NOT_SET = "not set";

C8O.dbo._prepareDynamicPropertyValue = function (rawSpec, dynamicMeta) {
  var MobileSmartSourceType = Packages.com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType;
  var effectiveSpec = rawSpec;
  if (typeof effectiveSpec === "string") {
    var trimmed = C8O.util.toTrimmedString(effectiveSpec);
    if (dynamicMeta && dynamicMeta.hasNotSetSentinel && trimmed.toLowerCase() === C8O.dbo._NGX_NOT_SET) {
      effectiveSpec = null;
    }
  }
  var applyNull = (effectiveSpec === null || effectiveSpec === undefined || (effectiveSpec && effectiveSpec.__isNull === true));
  if (applyNull) {
    if (dynamicMeta && dynamicMeta.hasNotSetSentinel) {
      return C8O.dbo._buildMobileSmartSourceType({ mode: "PLAIN", value: C8O.dbo._NGX_NOT_SET });
    }
    return null;
  }
  if (effectiveSpec instanceof MobileSmartSourceType) {
    return effectiveSpec;
  }
  if (typeof effectiveSpec === "string") {
    return new MobileSmartSourceType(effectiveSpec);
  }
  return C8O.dbo._buildMobileSmartSourceType(effectiveSpec);
};

// The engine's own sentinel (Boolean false) only: the text "false" is a value (see _NGX_NOT_SET). Reading it as not
// set showed a SelectOption Value "false" as null, so yaml_mcp_delta_apply set it again on every pass (run 12 F-01).
C8O.dbo._isNotSetSentinelValue = function (value) {
  if (value === false) {
    return true;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  var rawValue = null;
  if (Object.prototype.hasOwnProperty.call(value, "value")) {
    rawValue = value.value;
  } else if (Object.prototype.hasOwnProperty.call(value, "smartValue")) {
    rawValue = value.smartValue;
  } else if (Object.prototype.hasOwnProperty.call(value, "expression")) {
    rawValue = value.expression;
  }

  return rawValue === false;
};

C8O.dbo._isClass = function (className, value) {
  if (value === null || value === undefined) {
    return false;
  }
  try {
    var cls = Packages.java.lang.Class.forName(className);
    return cls.isInstance(value);
  } catch (_ignore) {
    return false;
  }
};

C8O.dbo._isValueAssignableToType = function (propertyType, value) {
  if (value === null || value === undefined || propertyType == null) {
    return true;
  }
  try {
    return propertyType.isInstance(value);
  } catch (_ignoreAssignable) {
    try {
      var typeName = propertyType.getName ? String(propertyType.getName()) : "";
      var valueName = value.getClass ? String(value.getClass().getName()) : "";
      return typeName.length > 0 && typeName === valueName;
    } catch (_ignoreAssignableName) {
      return false;
    }
  }
};

C8O.dbo._isSmartTypeClass = function (propertyType) {
  if (propertyType == null) {
    return false;
  }
  try {
    var smartClass = Packages.java.lang.Class.forName('com.twinsoft.convertigo.beans.steps.SmartType');
    return smartClass.isAssignableFrom(propertyType);
  } catch (_ignoreSmart) {
    try {
      var className = propertyType.getName ? String(propertyType.getName()) : String(propertyType);
      return className === 'com.twinsoft.convertigo.beans.steps.SmartType';
    } catch (_ignoreName) {
      return false;
    }
  }
};

C8O.dbo._isXMLVectorClass = function (propertyType) {
  if (propertyType == null) {
    return false;
  }
  try {
    var vectorClass = Packages.java.lang.Class.forName('com.twinsoft.convertigo.beans.common.XMLVector');
    return vectorClass.isAssignableFrom(propertyType);
  } catch (_ignoreVector) {
    try {
      var className = propertyType.getName ? String(propertyType.getName()) : String(propertyType);
      return className === 'com.twinsoft.convertigo.beans.common.XMLVector';
    } catch (_ignoreName) {
      return false;
    }
  }
};

C8O.dbo._isFormatedContentClass = function (propertyType) {
  if (propertyType == null) {
    return false;
  }
  try {
    var contentClass = Packages.java.lang.Class.forName('com.twinsoft.convertigo.beans.common.FormatedContent');
    return contentClass.isAssignableFrom(propertyType);
  } catch (_ignoreContent) {
    try {
      var className = propertyType.getName ? String(propertyType.getName()) : String(propertyType);
      return className === 'com.twinsoft.convertigo.beans.common.FormatedContent';
    } catch (_ignoreName) {
      return false;
    }
  }
};

C8O.dbo._isMobileSmartSourceTypeClass = function (propertyType) {
  if (propertyType == null) {
    return false;
  }
  try {
    var mobileSmartSourceTypeClass = Packages.java.lang.Class.forName("com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType");
    return mobileSmartSourceTypeClass.isAssignableFrom(propertyType);
  } catch (_ignoreMobileSmartSourceType) {
    try {
      var className = propertyType.getName ? String(propertyType.getName()) : String(propertyType);
      return className === "com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType";
    } catch (_ignoreMobileSmartSourceTypeName) {
      return false;
    }
  }
};

C8O.dbo._normalizeMobileSmartSourceType = function (mobileSmartValue) {
  var normalized = {
    mode: "PLAIN",
    value: ""
  };
  if (mobileSmartValue === null || mobileSmartValue === undefined) {
    return normalized;
  }

  try {
    if (mobileSmartValue.getMode) {
      var mode = mobileSmartValue.getMode();
      if (mode !== null && mode !== undefined) {
        if (mode.name) {
          normalized.mode = String(mode.name());
        } else {
          normalized.mode = String(mode);
        }
      }
    }
  } catch (_ignoreMobileSmartMode) {}

  try {
    if (mobileSmartValue.getSmartValue) {
      normalized.value = String(mobileSmartValue.getSmartValue());
      return normalized;
    }
  } catch (_ignoreMobileSmartValue) {}

  try {
    normalized.value = String(mobileSmartValue);
  } catch (_ignoreMobileSmartToString) {
    normalized.value = "";
  }
  return normalized;
};

C8O.dbo._normalizeSmartType = function (smartType) {
  var result = {
    mode: String(smartType.getMode())
  };
  var SmartTypeMode = Packages.com.twinsoft.convertigo.beans.steps.SmartType.Mode;
  var mode = smartType.getMode();
  if (mode === SmartTypeMode.SOURCE) {
    var XMLVector = Packages.com.twinsoft.convertigo.beans.common.XMLVector;
    var sources = smartType.getSourceDefinition();
    var list = [];
    if (sources instanceof XMLVector) {
      for (var i = 0; i < sources.size(); i++) {
        list.push(String(sources.get(i)));
      }
    }
    result.sources = list;
  } else {
    result.expression = smartType.getExpression();
  }
  return result;
};

C8O.dbo._normalizeXMLVector = function (xmlVector) {
  var XMLVector = Packages.com.twinsoft.convertigo.beans.common.XMLVector;
  if (!(xmlVector instanceof XMLVector)) {
    return null;
  }
  var list = [];
  for (var i = 0; i < xmlVector.size(); i++) {
    var item = xmlVector.get(i);
    try {
      var NativeJavaObject = Packages.org.mozilla.javascript.NativeJavaObject;
      if (item instanceof NativeJavaObject) {
        item = item.unwrap();
      }
    } catch (_ignoreNestedVectorUnwrap) {}
    if (item instanceof XMLVector) {
      list.push(C8O.dbo._normalizeXMLVector(item));
    } else {
      list.push(String(item));
    }
  }
  return list;
};

C8O.dbo.normalizeValue = function (pd, value) {
  var NativeJavaObject = Packages.org.mozilla.javascript.NativeJavaObject;
  if (value instanceof NativeJavaObject) {
    value = value.unwrap();
  }
  if (value === null || value === undefined) {
    return null;
  }

  var propertyType = pd != null ? pd.getPropertyType() : null;
  var typeName = propertyType != null ? propertyType.getName() : (value.getClass ? value.getClass().getName() : typeof value);

  if (C8O.dbo._isMobileSmartSourceTypeClass(propertyType) ||
      C8O.dbo._isClass("com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType", value) ||
      (value != null && value.getClass && String(value.getClass().getName()) === "com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType")) {
    return C8O.dbo._normalizeMobileSmartSourceType(value);
  }

  if (C8O.dbo._isSmartTypeClass(propertyType) || C8O.dbo._isClass('com.twinsoft.convertigo.beans.steps.SmartType', value) || (value != null && value.getClass && String(value.getClass().getName()) === 'com.twinsoft.convertigo.beans.steps.SmartType')) {
    return C8O.dbo._normalizeSmartType(value);
  }

  if (C8O.dbo._isXMLVectorClass(propertyType) || C8O.dbo._isClass('com.twinsoft.convertigo.beans.common.XMLVector', value) || (value != null && value.getClass && String(value.getClass().getName()) === 'com.twinsoft.convertigo.beans.common.XMLVector')) {
    return C8O.dbo._normalizeXMLVector(value);
  }

  if (C8O.dbo._isFormatedContentClass(propertyType) || C8O.dbo._isClass('com.twinsoft.convertigo.beans.common.FormatedContent', value) || (value != null && value.getClass && String(value.getClass().getName()) === 'com.twinsoft.convertigo.beans.common.FormatedContent')) {
    try {
      return String(value.getString ? value.getString() : value);
    } catch (_ignoreContentString) {
      return String(value);
    }
  }

  if (C8O.dbo._isClass("com.twinsoft.convertigo.beans.common.FontSource", value)) {
    try {
      var font = JSON.parse(String(value.getString()));
      return Object.keys(font).length ? font : "inherits";
    } catch (_ignoreFont) {
      return String(value);
    }
  }

  if (value instanceof Packages.java.lang.Number) {
    return Number(value);
  }

  if (typeof value === 'number') {
    return value;
  }

  if (value instanceof Packages.java.lang.Boolean) {
    return Boolean(value.booleanValue());
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (value instanceof Packages.java.lang.Enum) {
    return String(value.name());
  }

  if (typeName === 'java.lang.String' || typeof value === 'string') {
    return String(value);
  }

  if (C8O.dbo._isClass('java.lang.CharSequence', value)) {
    return String(value);
  }

  if (Array.isArray(value)) {
    return value.slice();
  }

  if (value instanceof Packages.java.util.List) {
    var list = [];
    var iterator = value.iterator();
    while (iterator.hasNext()) {
      list.push(String(iterator.next()));
    }
    return list;
  }

  if (value != null && value.toString) {
    return String(value);
  }
  return null;
};

C8O.dbo._buildXMLVector = function (items) {
  var XMLVector = Packages.com.twinsoft.convertigo.beans.common.XMLVector;
  var vector = new XMLVector();
  var NativeJavaObject = Packages.org.mozilla.javascript.NativeJavaObject;
  if (items instanceof NativeJavaObject) {
    items = items.unwrap();
  }
  var isArray = Array.isArray(items);
  var isJavaList = !isArray && items instanceof Packages.java.util.List;
  var size = isArray ? items.length : (isJavaList ? items.size() : 0);
  for (var i = 0; i < size; i++) {
    var item = isArray ? items[i] : items.get(i);
    if (item instanceof NativeJavaObject) {
      item = item.unwrap();
    }
    if (Array.isArray(item) || item instanceof Packages.java.util.List) {
      vector.add(C8O.dbo._buildXMLVector(item));
    } else if (item instanceof XMLVector) {
      vector.add(item);
    } else {
      vector.add(String(item));
    }
  }
  return vector;
};

// A schema type or element, as tree-get gives it: "string{http://www.w3.org/2001/XMLSchema}", "{}" for none.
C8O.dbo._buildXmlQName = function (name, spec) {
  if (C8O.dbo._isClass("com.twinsoft.convertigo.beans.common.XmlQName", spec)) {
    return spec;
  }
  var parts = /^\s*([^{}\s]*)\s*\{([^{}]*)\}\s*$/.exec(typeof spec === "string" ? spec : "");
  if (!parts) {
    throw new Error(name + " takes <local name>{<namespace>}, for example string{http://www.w3.org/2001/XMLSchema}; {} for none.");
  }
  return new Packages.com.twinsoft.convertigo.beans.common.XmlQName(new Packages.javax.xml.namespace.QName(parts[2].trim(), parts[1]));
};

C8O.dbo._FONT_KEYS = ["fontId", "fontFamily", "fontWeight", "fontStyle", "fontSubset"];

C8O.dbo._buildFontSource = function (name, spec) {
  if (C8O.dbo._isClass("com.twinsoft.convertigo.beans.common.FontSource", spec)) {
    return spec;
  }
  var font = spec === "inherits" || spec === "" ? {} : spec;
  if (Object.prototype.toString.call(font) !== "[object Object]" || Object.keys(font).some(function (key) { return C8O.dbo._FONT_KEYS.indexOf(key) === -1; }) ||
      (Object.keys(font).length && !font.fontId)) {
    throw new Error(name + " takes \"inherits\" or a font: {\"fontId\":\"roboto\",\"fontFamily\":\"Roboto\",\"fontWeight\":\"400\",\"fontStyle\":\"normal\",\"fontSubset\":\"latin\"}.");
  }
  var source = new Packages.com.twinsoft.convertigo.beans.common.FontSource();
  source.setString(JSON.stringify(font));
  return source;
};

C8O.dbo._extractFormatedContentString = function (spec) {
  if (spec === null || spec === undefined) {
    return "";
  }

  if (typeof spec === "string") {
    var trimmed = spec.trim();
    if (trimmed.length && (trimmed.charAt(0) === '"' || trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[")) {
      try {
        var parsed = JSON.parse(trimmed);
        if (parsed !== spec) {
          return C8O.dbo._extractFormatedContentString(parsed);
        }
      } catch (_ignoreParseContent) {}
    }
    return spec;
  }

  if (typeof spec === "number" || typeof spec === "boolean") {
    return String(spec);
  }

  if (C8O.dbo._isClass('com.twinsoft.convertigo.beans.common.FormatedContent', spec)) {
    try {
      return String(spec.getString());
    } catch (_ignoreContentClass) {
      return String(spec);
    }
  }

  if (typeof spec === "object") {
    if (spec.root && spec.data !== undefined) {
      return C8O.dbo._extractFormatedContentString(spec.data);
    }
    if (spec["→"] !== undefined) {
      return String(spec["→"]);
    }
    if (spec.content !== undefined) {
      return String(spec.content);
    }
    if (spec.value !== undefined) {
      return String(spec.value);
    }
    if (spec.text !== undefined) {
      return String(spec.text);
    }
    if (spec.expression !== undefined) {
      return String(spec.expression);
    }
    if (spec.data !== undefined) {
      return C8O.dbo._extractFormatedContentString(spec.data);
    }
    var classKey = "com.twinsoft.convertigo.beans.common.FormatedContent";
    if (spec[classKey] !== undefined) {
      return C8O.dbo._extractFormatedContentString(spec[classKey]);
    }
    if (spec.xmlizable && Array.isArray(spec.xmlizable)) {
      for (var i = 0; i < spec.xmlizable.length; i++) {
        var entry = spec.xmlizable[i];
        if (entry && typeof entry === "object") {
          if (entry[classKey] !== undefined) {
            return C8O.dbo._extractFormatedContentString(entry[classKey]);
          }
          if (entry["→"] !== undefined) {
            return String(entry["→"]);
          }
        }
      }
    }
    try {
      return JSON.stringify(spec);
    } catch (_ignoreStringifyContent) {
      return String(spec);
    }
  }

  return String(spec);
};

C8O.dbo._buildFormatedContent = function (spec) {
  var FormatedContent = Packages.com.twinsoft.convertigo.beans.common.FormatedContent;
  if (spec instanceof FormatedContent) {
    return spec;
  }
  return new FormatedContent(C8O.dbo._extractFormatedContentString(spec));
};

C8O.dbo._buildSmartType = function (spec) {
  var SmartType = Packages.com.twinsoft.convertigo.beans.steps.SmartType;
  var SmartTypeMode = SmartType.Mode;
  if (spec instanceof SmartType) {
    return spec;
  }
  var smart = new SmartType();
  var modeToken = null;
  var expression = null;
  var sources = null;

  if (spec === null || spec === undefined) {
    smart.setMode(SmartTypeMode.PLAIN);
    smart.setExpression("");
    smart.pack();
    return smart;
  }

  if (typeof spec === 'string' || typeof spec === 'number' || typeof spec === 'boolean') {
    expression = String(spec);
  } else if (typeof spec === 'object') {
    if (spec.mode) {
      modeToken = String(spec.mode).toUpperCase();
    }
    if (spec.expression != null) {
      expression = String(spec.expression);
    } else if (spec.value != null) {
      expression = String(spec.value);
    } else if (spec.text != null) {
      expression = String(spec.text);
    }
    if (spec.sources != null) {
      sources = spec.sources;
    } else if (spec.source != null) {
      sources = spec.source;
    }
  }

  // Another shape was stored as an empty value with no error.
  var misnamed = expression === null && Object.keys(Object(spec)).some(function (key) {
    return ["mode", "expression", "value", "text", "source", "sources"].indexOf(key) < 0;
  });
  if ((modeToken === "SOURCE" && !Array.isArray(sources)) || (modeToken !== "SOURCE" && (misnamed || (!modeToken && expression === null)))) {
    throw new Error('A step value is {"mode":"PLAIN","expression":"<text>"}, {"mode":"JS","expression":"<javascript>"} or ' +
      '{"mode":"SOURCE","step":"<step name>","xpath":"./text()"} (the output of an earlier step of the sequence).');
  }

  var mode = SmartTypeMode.PLAIN;
  // Step SmartTypes know PLAIN, JS and SOURCE; SCRIPT is the NGX name of an evaluated expression, so it means JS here.
  // An unknown mode used to fall back to PLAIN silently, which turned an expression into a literal text.
  if (modeToken === 'SCRIPT' || modeToken === 'EXPRESSION' || modeToken === 'JAVASCRIPT') {
    modeToken = 'JS';
  }
  if (modeToken) {
    try {
      mode = SmartTypeMode.valueOf(modeToken);
    } catch (_ignoreMode) {
      throw new Error('Unknown SmartType mode "' + modeToken + '" for a step property: use PLAIN (a literal text), JS (an expression) or SOURCE (another step output).');
    }
  }
  smart.setMode(mode);

  if (mode === SmartTypeMode.SOURCE) {
    smart.setSourceDefinition(C8O.dbo._buildXMLVector(sources));
  } else {
    smart.setExpression(expression != null ? C8O.dbo._wrapObjectLiteral(mode, expression) : '');
  }
  smart.pack();
  return smart;
};

// "Unknown property", plus the real names that contain the requested one or that it contains
// (defaultValue -> value), so the caller can fix its payload in one try.
C8O.dbo._unknownPropertyReason = function (requestedLookup, descriptorMap, dynamicContext) {
  // An NGX element shows its text through a child, not a property (ion-select-option, ion-toggle, ion-button).
  if (dynamicContext && ["text", "label", "content", "innertext", "caption"].indexOf(requestedLookup) !== -1) {
    return "Unknown property: the visible text of an NGX element is a child {className: \"ngx.components.UIText\", " +
      "properties: {textValue: \"...\"}}";
  }
  var close = [];
  var names = Object.keys(descriptorMap || {}).concat(Object.keys((dynamicContext && dynamicContext.byName) || {}));
  for (var i = 0; i < names.length && close.length < 3; i++) {
    var lower = names[i].toLowerCase();
    if (lower.length >= 4 && requestedLookup.length >= 4 &&
        (requestedLookup.indexOf(lower) !== -1 || lower.indexOf(requestedLookup) !== -1)) {
      close.push(names[i]);
    }
  }
  return close.length ? "Unknown property, did you mean " + close.join(" or ") + "?" :
    "Unknown property: write one that palette-describe or databaseobject-tree-get with properties \"all\" lists for this class";
};

// Marks a nillable property (the default value of a variable, of a REST parameter) as null or as holding a value. A new
// variable starts null, and the engine saves and reads its value only once the mark is removed.
C8O.dbo._markNull = function (dbo, name, isNull) {
  if (typeof dbo.setNullProperty === "function") {
    dbo.setNullProperty(String(name), isNull ? java.lang.Boolean.TRUE : java.lang.Boolean.FALSE);
  }
};

C8O.dbo._isMarkedNull = function (pd, dbo) {
  try {
    return dbo != null && typeof dbo.isNullProperty === "function" && dbo.isNullProperty(String(pd.getName())) == true;
  } catch (_ignoreNullMark) {
    return false;
  }
};

// The value of a variable or a REST parameter, in the type the engine keeps: a text, or a list of texts when it is
// multi-valued. A JSON text stays the text it is.
C8O.dbo._prepareVariableValue = function (dbo, name, value) {
  var textOf = function (item) {
    if (item === null || item === undefined) {
      return "";
    }
    return typeof item === "object" && /^\[object (Object|Array)\]$/.test(Object.prototype.toString.call(item))
      ? JSON.stringify(item) : String(item);
  };
  if (dbo.isMultiValued() != true) {
    if (Array.isArray(value)) {
      throw new Error(name + " takes one text here, not a list. For a list, " + (typeof dbo.setMultiValued === "function" ? "set multiValued true"
        : "use the multi-valued class of this object (RequestableMultiValuedVariable, StepMultiValuedVariable, TestCaseMultiValuedVariable...)") +
        "; for a JSON text, give it as a string.");
    }
    return textOf(value);
  }
  if (typeof value === "string" && /^\s*\[/.test(value)) {
    try {
      value = JSON.parse(value);
    } catch (_notAList) {}
  }
  return C8O.dbo._buildXMLVector((Array.isArray(value) ? value : (value === "" ? [] : [value])).map(textOf));
};

// What the object holds once a value is set, against the value given: some setters do nothing (soapArray of a single
// value) or keep another value, and the call answered ok. Returns null when the value is held, else { held, unchanged }.
C8O.dbo._heldValueDiffers = function (given, held, previous) {
  var text = function (value) {
    var stable = C8O.dbo._stablePropertyValue(value === undefined ? null : value);
    return String(stable).replace(/\\r\\n|\r\n/g, function (eol) { return eol.length > 2 ? "\\n" : "\n"; });
  };
  if (text(given) === text(held)) {
    return null;
  }
  var shown = typeof held === "string" ? held : JSON.stringify(held);
  shown = String(shown);
  return { held: shown.length > 120 ? shown.substring(0, 117) + "..." : shown, unchanged: text(held) === text(previous) };
};

C8O.dbo._reportHeldValue = function (differs, entry, applied, skipped) {
  if (differs && differs.unchanged) {
    skipped.push({ name: entry.name, reason: "not written: the engine keeps " + (differs.held.length ? differs.held : "an empty value") +
      ": this value is not one it takes here, or it sets this property itself. Correct the value, else leave it out" });
    return;
  }
  if (differs) {
    entry.warnings = (entry.warnings || []).concat([{ code: "VALUE-CHANGED",
      message: "the engine stored " + (differs.held.length ? differs.held : "an empty value") + " instead of the value given." }]);
  }
  applied.push(entry);
};

// The functions of a FullSync or CouchDB design document. They are in its JSON document, which the engine does not
// declare as a property: written and read here as properties of the object.
C8O.dbo._DESIGN_FIELDS = {
  views: {
    label: "Views", item: "view", keys: ["map", "reduce"], first: "map",
    type: "JSON object: {\"<view name>\": {\"map\": \"function (doc) { emit(doc.field, null); }\", \"reduce\": \"_count\"}}, reduce optional. " +
      "Views are merged by name; null removes one",
    example: { byField: { map: "function (doc) {\n  if (doc.field) {\n    emit(doc.field, null);\n  }\n}" } }
  },
  filters: {
    label: "Filters", item: "filter",
    type: "JSON object: {\"<filter name>\": \"function (doc, req) { return true; }\"}. Merged by name; null removes one", example: {}
  },
  updates: {
    label: "Updates", item: "update function",
    type: "JSON object: {\"<name>\": \"function (doc, req) { return [doc, \\\"ok\\\"]; }\"}. Merged by name; null removes one", example: {}
  }
};

C8O.dbo._designFields = function (dbo) {
  try {
    return /\.couchdb\.DesignDocument$/.test(String(dbo.getClass().getName())) ? C8O.dbo._DESIGN_FIELDS : null;
  } catch (_noClass) {
    return null;
  }
};

C8O.dbo._readDesignField = function (dbo, field) {
  var json = dbo.getJSONObject();
  var value = json == null ? null : json.optJSONObject(field);
  return value == null ? {} : JSON.parse(String(value.toString()));
};

// The engine saves each "\t" of the JSON text as four spaces: harmless for the tab of an indentation, but the code
// split("\t") comes back as split("    "). The code is kept with escapes that mean the same.
C8O.dbo._savableDesignText = function (_key, value) {
  if (typeof value !== "string") {
    return value;
  }
  return value.replace(/\t/g, "    ").replace(/(\\+)t/g, function (_all, slashes) {
    return slashes.length % 2 ? slashes.slice(1) + "\\x09" : slashes + "\\x74";
  });
};

C8O.dbo._writeDesignField = function (dbo, field, rawValue) {
  var meta = C8O.dbo._DESIGN_FIELDS[field];
  var value = rawValue;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch (_notJson) {}
  }
  if (value === null || value === undefined) {
    value = {};
    Object.keys(C8O.dbo._readDesignField(dbo, field)).forEach(function (name) { value[name] = null; });
  }
  if (Object.prototype.toString.call(value) !== "[object Object]") {
    throw new Error(field + " takes a " + meta.type + ".");
  }
  var isFunctionText = function (text) {
    return typeof text === "string" && text.trim().length > 0;
  };
  var merged = C8O.dbo._readDesignField(dbo, field);
  Object.keys(value).forEach(function (name) {
    var given = value[name];
    if (given === null) {
      delete merged[name];
      return;
    }
    if (meta.keys) {
      given = isFunctionText(given) ? { map: given } : given;
      var known = Object.prototype.toString.call(given) === "[object Object]" && isFunctionText(given[meta.first]) &&
        Object.keys(given).every(function (key) { return meta.keys.indexOf(key) !== -1 && (isFunctionText(given[key]) || !given[key]); });
      if (!known) {
        throw new Error("the " + meta.item + " " + name + " takes {\"map\": \"function (doc) {...}\"} and an optional \"reduce\", each one the text of a function.");
      }
      merged[name] = {};
      meta.keys.forEach(function (key) {
        if (given[key]) {
          merged[name][key] = given[key];
        }
      });
      return;
    }
    if (!isFunctionText(given)) {
      throw new Error("the " + meta.item + " " + name + " takes the text of a function.");
    }
    merged[name] = given;
  });
  var JSONObject = Packages.org.codehaus.jettison.json.JSONObject;
  var json = new JSONObject(String(dbo.getJSONObject().toString()));
  if (Object.keys(merged).length) {
    json.put(field, new JSONObject(JSON.stringify(merged, C8O.dbo._savableDesignText)));
  } else {
    json.remove(field);
  }
  dbo.setJSONObject(json);
  dbo.hasChanged = true;
};

C8O.dbo._designFieldHints = function (dbo) {
  var fields = C8O.dbo._designFields(dbo);
  return Object.keys(fields || {}).map(function (name) {
    return {
      name: name, displayName: fields[name].label, description: "The " + name + " of the design document.", type: fields[name].type,
      kind: "json", hidden: false, expert: false, scriptable: false, nillable: false, readOnly: false,
      defaultValue: {}, exampleValue: Object.keys(fields[name].example).length ? fields[name].example : null
    };
  });
};

C8O.dbo.applyPropertyUpdates = function (dbo, updates) {
  var NativeJavaObject = Packages.org.mozilla.javascript.NativeJavaObject;
  var MySimpleBeanInfo = Packages.com.twinsoft.convertigo.beans.core.MySimpleBeanInfo;

  var descriptorMap = C8O.dbo._getDescriptorMap(dbo);
  var dynamicContext = C8O.dbo._getDynamicPropertyContext(dbo);
  var applied = [];
  var skipped = [];
  var errors = [];

  if (!updates || typeof updates !== "object") {
    return { applied: applied, skipped: skipped, errors: errors };
  }

  var valueBefore = C8O.dbo._variableState(dbo);
  // multiValued of a REST parameter decides the shape of its value: written first.
  var isMultiValuedName = function (name) { return /^multivalued$/i.test(name); };
  var givenNames = Object.keys(updates);
  var propertyNames = givenNames.filter(isMultiValuedName).concat(givenNames.filter(function (name) { return !isMultiValuedName(name); }));
  for (var i = 0; i < propertyNames.length; i++) {
    var requestedName = propertyNames[i];
    var requestedLookup = C8O.util.toTrimmedString(requestedName).toLowerCase();
    var rawSpec = C8O.dbo._expandStepSourceShorthand(updates[requestedName], dbo, requestedLookup);
    // A source that names no step of the sequence resolves to nothing at run time: refused before it is stored.
    if (requestedLookup === "sourcedefinition") {
      var sourceProblem = C8O.dbo._stepSourceProblem(rawSpec, dbo);
      if (sourceProblem.length) {
        errors.push({ name: requestedName, message: sourceProblem });
        continue;
      }
    } else if (requestedLookup === "sourcesdefinition" && rawSpec != null) {
      try {
        rawSpec = C8O.dbo._sourcesRows(rawSpec, dbo);
      } catch (sourcesError) {
        errors.push({ name: requestedName, message: String(sourcesError.message || sourcesError) });
        continue;
      }
    } else if (rawSpec && typeof rawSpec === "object" && !Array.isArray(rawSpec) && rawSpec.mode != null &&
        String(rawSpec.mode).toUpperCase() === "SOURCE" && Array.isArray(rawSpec.sources)) {
      // A SmartType of a sequence step in SOURCE mode reads a step the same way.
      var smartProblem = C8O.dbo._stepSourceProblem(rawSpec.sources, dbo, requestedName + " (SOURCE)");
      if (smartProblem.length) {
        errors.push({ name: requestedName, message: smartProblem });
        continue;
      }
    }
    var name = requestedName;
    var pd = descriptorMap[name];
    // "Name" is the kind of an ion-spinner, "name" the name of its object: written here, it renamed the object.
    var exactDynamic = !!(dynamicContext && dynamicContext.byName && Object.prototype.hasOwnProperty.call(dynamicContext.byName, requestedName));
    if (!pd && !exactDynamic) {
      var candidateNames = Object.keys(descriptorMap);
      for (var c = 0; c < candidateNames.length && !pd; c++) {
        var candidateName = candidateNames[c];
        var candidate = descriptorMap[candidateName];
        if (candidateName.toLowerCase() === requestedLookup) {
          name = candidateName;
          pd = candidate;
          break;
        }
      }
      var namesDynamic = !!(dynamicContext && dynamicContext.byName && dynamicContext.byLookup &&
        String(dynamicContext.byLookup[requestedLookup] || "").toLowerCase() === requestedLookup);
      var labelled = [];
      for (var l = 0; l < candidateNames.length && !pd && !namesDynamic; l++) {
        try {
          var labelCandidate = descriptorMap[candidateNames[l]];
          if (labelCandidate.getDisplayName && String(labelCandidate.getDisplayName() || "").toLowerCase() === requestedLookup) {
            labelled.push(candidateNames[l]);
          }
        } catch (_ignoreDisplayName) {}
      }
      if (labelled.length === 1) {
        name = labelled[0];
        pd = descriptorMap[name];
      }
    }

    var designFields = pd ? null : C8O.dbo._designFields(dbo);
    if (designFields) {
      if (!designFields[requestedLookup]) {
        skipped.push({ name: requestedName, reason: "Unknown property: the functions of a design document are written as views, filters and updates, for example views: " +
          JSON.stringify({ byField: { map: "function (doc) { emit(doc.field, null); }" } }) });
        continue;
      }
      try {
        var previousField = C8O.dbo._readDesignField(dbo, requestedLookup);
        C8O.dbo._writeDesignField(dbo, requestedLookup, rawSpec);
        applied.push({
          name: requestedLookup,
          previousValue: C8O.util.previewValue(previousField),
          newValue: C8O.util.previewValue(rawSpec)
        });
      } catch (designError) {
        errors.push({ name: requestedLookup, message: String(designError.message || designError) });
      }
      continue;
    }

    var dynamicMeta = null;
    if (dynamicContext && dynamicContext.byLookup && requestedLookup.length > 0) {
      var dynamicResolvedName = exactDynamic ? requestedName : dynamicContext.byLookup[requestedLookup];
      if (dynamicResolvedName) {
        dynamicMeta = dynamicContext.byName[dynamicResolvedName] || { name: dynamicResolvedName, label: dynamicResolvedName, hasNotSetSentinel: false };
      }
    }

    if (!pd && dynamicMeta != null) {
      var previousDynamicValue = null;
      try {
        previousDynamicValue = dynamicContext.ionBean.getPropertyValue(dynamicMeta.name);
        if (previousDynamicValue instanceof NativeJavaObject) {
          previousDynamicValue = previousDynamicValue.unwrap();
        }
      } catch (_ignorePrevDynamic) {}

      try {
        var preparedDynamicValue = C8O.dbo._prepareDynamicPropertyValue(C8O.dbo._expandSmartSourceShorthand(rawSpec, dbo), dynamicMeta);
        dynamicContext.ionBean.setPropertyValue(dynamicMeta.name, preparedDynamicValue);
        C8O.dbo._reportHeldValue(preparedDynamicValue === null ? null : C8O.dbo._heldValueDiffers(C8O.dbo.normalizeValue(null, preparedDynamicValue),
          C8O.dbo.normalizeValue(null, dynamicContext.ionBean.getPropertyValue(dynamicMeta.name)), C8O.dbo.normalizeValue(null, previousDynamicValue)), {
          name: dynamicMeta.name,
          previousValue: C8O.util.previewValue(previousDynamicValue),
          newValue: C8O.util.previewValue(rawSpec)
        }, applied, skipped);
      } catch (applyDynamicError) {
        errors.push({ name: dynamicMeta.name, message: String(applyDynamicError) });
      }
      continue;
    }

    if (!pd && C8O.dbo._isPageRootField(dbo, requestedName)) {
      try {
        var pageRootUpdate = C8O.dbo._applyPageRootValue(dbo, rawSpec);
        applied.push({
          name: "isRoot",
          previousValue: pageRootUpdate.previousValue,
          newValue: pageRootUpdate.newValue
        });
      } catch (pageRootError) {
        errors.push({ name: "isRoot", message: String(pageRootError) });
      }
      continue;
    }

    if (!pd) {
      skipped.push({ name: requestedName, reason: C8O.dbo._unknownPropertyReason(requestedLookup, descriptorMap, dynamicContext) });
      continue;
    }

    if (dynamicContext && C8O.util.toTrimmedString(name).toLowerCase() === "beandata") {
      skipped.push({ name: name, reason: "Internal property" });
      continue;
    }

    var setter = pd.getWriteMethod();
    if (setter == null) {
      skipped.push({ name: name, reason: "Read-only property" });
      continue;
    }

    // The engine neither saves nor shows this property under this parent (the database of a FullSync transaction).
    if (rawSpec !== null && typeof dbo.checkBlackListParentClass === "function" && dbo.checkBlackListParentClass(pd) == true) {
      skipped.push({ name: name, reason: "not written: it does not apply under a " + String(dbo.getParent().getClass().getSimpleName()) +
        (String(name) === "p_db" ? ", whose own databaseName is used" : "") + ". Leave it out" });
      continue;
    }

    var getter = pd.getReadMethod();
    var previousValue = null;
    if (getter != null) {
      try {
        previousValue = getter.invoke(dbo, null);
        if (previousValue instanceof NativeJavaObject) {
          previousValue = previousValue.unwrap();
        }
      } catch (_ignorePrev) {}
    }

    var propertyType = pd.getPropertyType();
    var nillable = java.lang.Boolean.TRUE.equals(pd.getValue(MySimpleBeanInfo.NILLABLE));
    var isVariableValue = nillable && String(name) === "value" && typeof dbo.setValueOrNull === "function" && typeof dbo.isMultiValued === "function";
    if (isVariableValue && rawSpec && typeof rawSpec === "object" && Object.keys(rawSpec).join() === "value") {
      rawSpec = rawSpec.value;
    }
    var applyNull = (rawSpec === null || rawSpec === undefined || (rawSpec && rawSpec.__isNull === true));
    var symbolBefore = C8O.dbo._symbolSource(dbo, name);

    // A plain string property (directiveExpression, condition...) given as a SmartType wrapper
    // {"mode":"SCRIPT","expression":"..."}: keep the text, the setter takes a string only.
    if (!applyNull && rawSpec && typeof rawSpec === "object" && !Array.isArray(rawSpec) && rawSpec.mode !== undefined &&
        propertyType != null && String(propertyType.getName()) === "java.lang.String") {
      var wrapped = rawSpec.expression !== undefined ? rawSpec.expression : rawSpec.value;
      if (typeof wrapped === "string") {
        // {mode:"JS", value:"'SELECT ...'"} on sqlQuery or comment stored the expression's source, quotes included,
        // with status ok (preflight checks). A string literal stands for its text; another JS expression on a text-only
        // property is refused, since nothing evaluates it there.
        var wrapMode = String(rawSpec.mode).toUpperCase();
        var literalText = C8O.dbo._jsStringLiteralText(wrapped);
        if ((wrapMode === "JS" || wrapMode === "SCRIPT") && literalText !== null) {
          wrapped = literalText;
        } else if (wrapMode === "JS" && C8O.dbo._TEXT_ONLY_PROPERTIES[String(name)]) {
          errors.push({ name: name, message: name + " is plain text, never evaluated: the JS expression would be stored as its source. Give the text itself." + (C8O.dbo._TEXT_ONLY_HINTS[String(name)] || "") });
          continue;
        }
        rawSpec = wrapped;
      }
    }

    if (!applyNull) {
      var scalarCheck = null;
      try {
        scalarCheck = C8O.dbo._checkScalarPropertyValue(pd, rawSpec, dbo);
      } catch (_ignoreScalarCheck) {}
      if (scalarCheck && scalarCheck.error) {
        errors.push({ name: name, message: scalarCheck.error });
        continue;
      }
      if (scalarCheck) {
        rawSpec = scalarCheck.value;
      }
    }

    try {
      if (applyNull) {
        if (isVariableValue) {
          dbo.setValueOrNull(null);
        } else {
          // Kept as null, another property would read null until the next load and its default value after it.
          var defaultValue = null;
          if (!nillable && getter != null) {
            var unset = C8O.dbo.instantiateClass(String(dbo.getClass().getName()));
            defaultValue = unset == null ? null : getter.invoke(unset, null);
          }
          setter.invoke(dbo, [defaultValue]);
          if (nillable) {
            C8O.dbo._markNull(dbo, name, true);
          }
        }
        C8O.dbo._restoreSymbolSource(dbo, name, null);
        applied.push({
          name: name,
          previousValue: C8O.util.previewValue(previousValue),
          newValue: defaultValue == null ? null : C8O.util.previewValue(defaultValue)
        });
        continue;
      }

      var preparedValue = isVariableValue && !(rawSpec && typeof rawSpec === "object" && (rawSpec.mode !== undefined || rawSpec.expression !== undefined))
        ? C8O.dbo._prepareVariableValue(dbo, name, rawSpec) : C8O.dbo._preparePropertyValue(pd, C8O.dbo._isMobileSmartSourceTypeClass(propertyType) ? C8O.dbo._expandSmartSourceShorthand(rawSpec, dbo) : rawSpec);
      var loopBindings = C8O.rhinoLoopBindings.prepareProperty(dbo, name, preparedValue);
      if (loopBindings && loopBindings.changes.length && String(propertyType.getName()) === "java.lang.String") {
        preparedValue = loopBindings.text;
      }
      var compiledValue = dbo.compileProperty(propertyType, name, preparedValue);
      if (compiledValue instanceof NativeJavaObject) {
        compiledValue = compiledValue.unwrap();
      }
      if (C8O.dbo._isXMLizableClass(propertyType) && preparedValue != null && !C8O.dbo._isValueAssignableToType(propertyType, compiledValue) && C8O.dbo._isValueAssignableToType(propertyType, preparedValue)) {
        compiledValue = preparedValue;
      }
      setter.invoke(dbo, [compiledValue]);

      // A step keeps the set of its SmartTypes until it is changed: rebuilt now, the set holds the SmartType just set, not
      // the one it replaced (sources, schema and project-lint read that set).
      if (String(propertyType.getName()) === "com.twinsoft.convertigo.beans.steps.SmartType" && typeof dbo.getSmartTypes === "function") {
        try {
          dbo.hasChanged = true;
          dbo.getSmartTypes();
        } catch (_ignoreSmartTypesRefresh) {}
      }

      if (nillable) {
        C8O.dbo._markNull(dbo, name, false);
      }

      var differs = null;
      if (getter != null) {
        try {
          differs = C8O.dbo._heldValueDiffers(C8O.dbo.normalizeValue(pd, compiledValue), C8O.dbo.normalizeValue(pd, getter.invoke(dbo, null)),
            C8O.dbo.normalizeValue(pd, previousValue));
        } catch (_unreadable) {}
      }

      var appliedProperty = {
        name: name,
        previousValue: C8O.util.previewValue(previousValue),
        newValue: C8O.util.previewValue(loopBindings && loopBindings.changes.length ? preparedValue : rawSpec)
      };
      if (loopBindings && loopBindings.changes.length) {
        appliedProperty.warnings = [{
          code: "JS-LOOP-CONST", message: C8O.rhinoLoopBindings.message,
          lines: loopBindings.changes.map(function (change) { return change.line; })
        }];
      }
      C8O.dbo._reportHeldValue(differs, appliedProperty, applied, skipped);
    } catch (applyError) {
      // Some setters keep the value before they refuse it: put the previous one back.
      if (getter != null && previousValue !== null) {
        try {
          setter.invoke(dbo, [previousValue]);
        } catch (_ignoreRestore) {}
      }
      C8O.dbo._restoreSymbolSource(dbo, name, symbolBefore);
      errors.push({ name: name, message: String(applyError) });
    }
  }

  C8O.dbo._refuseUnloadableValue(dbo, valueBefore, applied, errors);
  return { applied: applied, skipped: skipped, errors: errors };
};

// A property written as ${symbol} holds its resolved text, and the engine saves the source it keeps beside it.
C8O.dbo._symbolSource = function (dbo, name) {
  return typeof dbo.getCompilablePropertySourceValue === "function" ? dbo.getCompilablePropertySourceValue(String(name)) : null;
};

C8O.dbo._restoreSymbolSource = function (dbo, name, source) {
  if (typeof dbo.setCompilablePropertySourceValue !== "function") {
    return;
  }
  if (source === null || source === undefined) {
    dbo.removeCompilablePropertySourceValue(String(name));
  } else {
    dbo.setCompilablePropertySourceValue(String(name), source);
  }
};

C8O.dbo._variableState = function (dbo) {
  if (typeof dbo.getVisibility !== "function" || typeof dbo.getValueOrNull !== "function" || typeof dbo.setValueOrNull !== "function") {
    return null;
  }
  return { value: dbo.getValueOrNull(), visibility: Number(dbo.getVisibility()),
    valueSource: C8O.dbo._symbolSource(dbo, "value"), visibilitySource: C8O.dbo._symbolSource(dbo, "visibility") };
};

// The engine writes the value of a variable masked in the logs under an extra level of the project file, and a text on
// several lines there without its indentation: the file no longer reads and the whole project no longer loads (8.4.10
// and 8.5.0-beta). A value ciphered in the file (8) is on one line.
C8O.dbo._refuseUnloadableValue = function (dbo, before, applied, errors) {
  var now = before ? C8O.dbo._variableState(dbo) : null;
  if (!now || now.value === null || (now.visibility & 1) === 0 || (now.visibility & 8) !== 0 || dbo.isMultiValued() == true ||
      !/[\r\n]/.test(String(now.value))) {
    return;
  }
  dbo.setValueOrNull(before.value);
  dbo.setVisibility(before.visibility);
  C8O.dbo._restoreSymbolSource(dbo, "value", before.valueSource);
  C8O.dbo._restoreSymbolSource(dbo, "visibility", before.visibilitySource);
  for (var i = applied.length - 1; i >= 0; i--) {
    if (applied[i].name === "value" || applied[i].name === "visibility") {
      applied.splice(i, 1);
    }
  }
  errors.push({ name: "value", message: "a value on several lines and a visibility masked in the logs (" + now.visibility +
    ") cannot be saved together: the project would no longer load. Neither was written. Give the value on one line, or visibility 0, or " +
    (now.visibility | 8) + " (also ciphered in the project files)." });
};

// Number property types, with the Java parser compileProperty uses and the range of the whole ones.
C8O.dbo._NUMBER_PROPERTY_TYPES = {
  "byte": { wrapper: "Byte", parse: "parseByte", range: "-128 to 127" },
  "short": { wrapper: "Short", parse: "parseShort", range: "-32768 to 32767" },
  "int": { wrapper: "Integer", parse: "parseInt", range: "-2147483648 to 2147483647" },
  "long": { wrapper: "Long", parse: "parseLong", range: "-9223372036854775808 to 9223372036854775807" },
  "float": { wrapper: "Float", parse: "parseFloat", range: null },
  "double": { wrapper: "Double", parse: "parseDouble", range: null }
};

// compileProperty stores 0 for a number it cannot parse, the first constant for an unknown enum value and false for any
// text but "true", with no error: {"responseTimeout":"abc"} answered ok and stored 0, {"accessibility":"private"} stored
// Public. The value of a number, boolean or enum property is checked against what the engine parses. Spaces around it are
// dropped, an enum constant written in another case or as its label gives its name, and the label of an integer property
// edited with tags gives its index. A global symbol ${name} is checked on its value and kept.
// Returns { value } to set, or { error }.
C8O.dbo._checkScalarPropertyValue = function (pd, value, dbo) {
  var propertyType = pd != null ? pd.getPropertyType() : null;
  if (propertyType == null || value === null || value === undefined) {
    return { value: value };
  }
  var typeName = String(propertyType.getName());
  var numberName = null;
  for (var primitive in C8O.dbo._NUMBER_PROPERTY_TYPES) {
    if (typeName === primitive || typeName === "java.lang." + C8O.dbo._NUMBER_PROPERTY_TYPES[primitive].wrapper) {
      numberName = primitive;
    }
  }
  var numberType = numberName ? C8O.dbo._NUMBER_PROPERTY_TYPES[numberName] : null;
  var isBoolean = typeName === "boolean" || typeName === "java.lang.Boolean";
  var isEnum = false;
  if (!numberType && !isBoolean) {
    try {
      isEnum = propertyType.isEnum() == true;
    } catch (_ignoreEnum) {}
  }
  if (!numberType && !isBoolean && !isEnum) {
    return { value: value };
  }

  var name = String(pd.getName());
  var expected = numberType ? (numberType.range ? "a whole number (" + numberName + ")" : "a number (" + numberName + ")") : "true or false";
  var shape = Object.prototype.toString.call(value);
  if (shape === "[object Object]" && Object.keys(value).length === 1 && value.hasOwnProperty("value")) {
    return C8O.dbo._checkScalarPropertyValue(pd, value.value, dbo);
  }
  var constants = [];
  if (isEnum) {
    var enumConstants = propertyType.getEnumConstants();
    for (var e = 0; e < enumConstants.length; e++) {
      constants.push({ name: String(enumConstants[e].name()), label: String(enumConstants[e].toString()) });
    }
    expected = "one of " + constants.map(function (c) {
      return c.label !== c.name ? c.name + " (" + c.label + ")" : c.name;
    }).join(", ");
  }
  var refuse = function (given, detail) {
    return { error: name + " takes " + expected + (detail || "") + ", not " + given + "." };
  };
  if (shape === "[object Object]" || shape === "[object Array]") {
    return refuse(shape === "[object Array]" ? "a list" : "an object");
  }
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
    return { value: value }; // a Java value built by an internal caller, taken as it is
  }
  if (isBoolean && typeof value === "boolean") {
    return { value: value };
  }

  var text = String(value).trim();
  var given = typeof value === "string" ? JSON.stringify(text.length > 80 ? text.substring(0, 80) + "..." : text) : text;
  var compiled = text;
  if (text.indexOf("${") !== -1) {
    try {
      compiled = String(Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getCompiledValue(text));
    } catch (_undefinedSymbol) {
      return { value: text }; // an undefined global symbol: the engine reports it on the object
    }
    given += " (the value of the symbol is " + JSON.stringify(compiled) + ")";
  }
  var symbolic = compiled !== text;

  if (numberType) {
    if (typeof value !== "boolean") {
      try {
        java.lang[numberType.wrapper][numberType.parse](compiled);
        return { value: text };
      } catch (_notANumber) {}
    }
    var tags = null;
    if (numberType.range && dbo != null) {
      try {
        tags = C8O.dbo._describeAllowedValues(pd, dbo, "number");
      } catch (_ignoreTags) {}
    }
    if (tags && tags.length && tags[0].label !== undefined) {
      if (!symbolic) {
        var tagIndex = C8O.dbo._matchConstant(compiled, tags.map(function (t) { return [t.label]; }));
        if (tagIndex >= 0) {
          return { value: String(tags[tagIndex].value) };
        }
      }
      return refuse(given, ", the index of its value: " + tags.map(function (t) { return t.value + " (" + t.label + ")"; }).join(", "));
    }
    if (numberType.range && /^[+-]?\d+$/.test(compiled)) {
      return refuse(given, " from " + numberType.range);
    }
    return refuse(given);
  }

  if (isBoolean) {
    var lowered = compiled.toLowerCase();
    if (lowered === "true" || lowered === "false") {
      return { value: symbolic ? text : lowered === "true" };
    }
    return refuse(given);
  }

  for (var c = 0; c < constants.length; c++) {
    if (compiled === constants[c].name || compiled === constants[c].label) {
      return { value: symbolic ? text : constants[c].name };
    }
  }
  if (!symbolic) {
    var constantIndex = C8O.dbo._matchConstant(compiled, constants.map(function (k) { return [k.name, k.label]; }));
    if (constantIndex >= 0) {
      return { value: constants[constantIndex].name };
    }
  }
  return refuse(given);
};

// The index of the entry with a form equal to text, else of the one entry equal to it case aside; -1 for none or several.
C8O.dbo._matchConstant = function (text, forms) {
  var lowered = String(text).toLowerCase();
  var found = -1;
  for (var i = 0; i < forms.length; i++) {
    for (var f = 0; f < forms[i].length; f++) {
      if (String(forms[i][f]) === String(text)) {
        return i;
      }
      if (String(forms[i][f]).toLowerCase() === lowered) {
        found = found === -1 || found === i ? i : -2;
      }
    }
  }
  return found < 0 ? -1 : found;
};

// Tables whose rows are [name, value]: also taken as {name: value} or as rows {name, value}.
C8O.dbo._NAME_VALUE_TABLES = { httpParameters: true, envParameters: true };

// The value of a list property as the engine reads it: a list of texts or, for a table, a list of rows. An object in it
// was stored as the text "[object Object]", and a list of texts in a table fails when the object runs.
C8O.dbo._listValue = function (pd, rawSpec) {
  var name = String(pd.getName());
  var generic = "";
  try {
    generic = String(pd.getReadMethod().getGenericReturnType().toString());
  } catch (_noGetter) {}
  var isTable = /XMLVector<.*XMLVector</.test(generic);
  var ofTexts = /XMLVector<java\.lang\.String>/.test(generic);
  var isObject = function (value) { return Object.prototype.toString.call(value) === "[object Object]"; };
  var isCell = function (value) { return value === null || value === undefined || typeof value !== "object"; };
  var pairs = C8O.dbo._NAME_VALUE_TABLES[name] === true;
  var takes = isTable
    ? name + " is a table: a list of rows, each one the list of its columns, " + (pairs ? "[[\"<name>\",\"<value>\"]]" : "[[\"<column 1>\",\"<column 2>\"]]") +
      ", as databaseobject-tree-get shows it."
    : name + " takes a list" + (ofTexts ? " of texts, [\"a\",\"b\"]" : "") + ", as databaseobject-tree-get shows it.";
  if (pairs && isObject(rawSpec)) {
    rawSpec = Object.keys(rawSpec).map(function (key) { return [key, rawSpec[key]]; });
  }
  if (!Array.isArray(rawSpec)) {
    throw new Error(takes);
  }
  var cell = function (value) {
    if (Array.isArray(value) && !ofTexts) {
      return value.map(cell);
    }
    if (!isCell(value)) {
      throw new Error(takes);
    }
    return value === null || value === undefined ? "" : value;
  };
  return rawSpec.map(function (row) {
    if (pairs && isObject(row) && Object.keys(row).sort().join() === "name,value") {
      row = [row.name, row.value];
    }
    if (isTable && !Array.isArray(row)) {
      throw new Error(takes);
    }
    return isTable ? row.map(cell) : cell(row);
  });
};

// The rows of a sourcesDefinition: [description, [priority, xpath], default value]. Also taken as objects of these names.
C8O.dbo._sourcesRows = function (rawSpec, dbo) {
  var rows = rawSpec;
  if (typeof rows === "string" && rows.trim().charAt(0) === "[") {
    rows = JSON.parse(rows);
  }
  var takes = "sourcesDefinition takes a list of {\"description\":\"<text>\",\"source\":{\"step\":\"<step name>\",\"xpath\":\"./text()\"},\"defaultValue\":\"<text>\"}";
  if (!Array.isArray(rows)) {
    throw new Error(takes + ".");
  }
  return rows.map(function (row, index) {
    var where = "sourcesDefinition[" + index + "]";
    if (Object.prototype.toString.call(row) === "[object Object]") {
      var unknown = Object.keys(row).filter(function (key) { return ["description", "source", "defaultValue"].indexOf(key) < 0; });
      if (unknown.length) {
        throw new Error(where + " has " + unknown.join(", ") + ": " + takes + ".");
      }
      row = [row.description, row.source, row.defaultValue];
    }
    var source = Array.isArray(row) ? C8O.dbo._expandStepSourceShorthand(row[1] == null ? [] : row[1], dbo, "sourcedefinition") : null;
    if (!Array.isArray(source)) {
      throw new Error(where + ": " + takes + ".");
    }
    var problem = C8O.dbo._stepSourceProblem(source, dbo, where + ".source");
    if (problem.length) {
      throw new Error(problem);
    }
    return [row[0] == null ? "" : row[0], source, row[2] == null ? "" : row[2]];
  });
};

C8O.dbo._preparePropertyValue = function (pd, rawSpec) {
  if (rawSpec === null || rawSpec === undefined) {
    return null;
  }

  var propertyType = pd != null ? pd.getPropertyType() : null;
  var propertyTypeName = propertyType != null ? String(propertyType.getName()) : "";
  if (!propertyTypeName && propertyType != null && propertyType.getClass) {
    try {
      propertyTypeName = String(propertyType.getClass().getName());
    } catch (_ignoreTypeName) {}
  }

  var isNumericProperty =
    propertyTypeName === "byte" ||
    propertyTypeName === "short" ||
    propertyTypeName === "int" ||
    propertyTypeName === "long" ||
    propertyTypeName === "float" ||
    propertyTypeName === "double" ||
    propertyTypeName === "java.lang.Byte" ||
    propertyTypeName === "java.lang.Short" ||
    propertyTypeName === "java.lang.Integer" ||
    propertyTypeName === "java.lang.Long" ||
    propertyTypeName === "java.lang.Float" ||
    propertyTypeName === "java.lang.Double";

  // Rhino numbers are JS doubles. Some Convertigo properties, such as HttpConnector.port,
  // are compiled reliably from string form but can degrade when a raw JS number is passed through.
  if (isNumericProperty && typeof rawSpec === "number" && isFinite(rawSpec)) {
    return String(rawSpec);
  }

  // Allow SmartType / XMLVector values provided as JSON strings (or any stringified JSON).
  if (typeof rawSpec === "string") {
    var trimmedSpec = rawSpec.trim();
    var isStringProperty =
      propertyTypeName === "java.lang.String" ||
      propertyTypeName === "java.lang.CharSequence";
    var looksJson = trimmedSpec.length > 0 && (trimmedSpec.charAt(0) === "{" || trimmedSpec.charAt(0) === "[");
    // A plain text on a step SmartType ({key: "success"} on a JsonToXmlStep) is a PLAIN value, not JSON: it used to fail
    // with "Unexpected token" and leave the step with its default key, its own name.
    var shouldTryParse =
      !isStringProperty &&
      propertyTypeName !== "com.twinsoft.convertigo.beans.common.XmlQName" &&
      (
        (C8O.dbo._isSmartTypeClass(propertyType) && looksJson) ||
        C8O.dbo._isXMLVectorClass(propertyType) ||
        looksJson
      );
    if (shouldTryParse) {
      try {
        rawSpec = JSON.parse(trimmedSpec);
      } catch (parseValueErr) {
        // For SmartType/XMLVector we surface a clear error; otherwise keep the raw string.
        if (C8O.dbo._isSmartTypeClass(propertyType) || C8O.dbo._isXMLVectorClass(propertyType)) {
          throw new Error('Unable to parse JSON value for property "' + pd.getName() + '": ' + parseValueErr);
        }
      }
    }
  }
  if (propertyTypeName === "com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType") {
    return C8O.dbo._buildMobileSmartSourceType(rawSpec);
  }
  if (C8O.dbo._isFormatedContentClass(propertyType)) {
    return C8O.dbo._buildFormatedContent(rawSpec);
  }

  if (C8O.dbo._isSmartTypeClass(propertyType)) {
    if (typeof rawSpec === 'object' && rawSpec !== null && rawSpec.root && rawSpec.data !== undefined) {
      var specSmart = rawSpec;
      if (typeof rawSpec.data === 'string') {
        try {
          specSmart = { root: rawSpec.root, data: JSON.parse(rawSpec.data) };
        } catch (parseSmart) {
          throw new Error("Unable to parse serialized SmartType for property \"" + pd.getName() + "\": " + parseSmart);
        }
      }
      return C8O.xml.deserialize(specSmart);
    }
    return C8O.dbo._buildSmartType(rawSpec);
  }

  if (typeof rawSpec === 'object' && rawSpec !== null) {
    if (rawSpec.root && rawSpec.data !== undefined) {
      var spec = rawSpec;
      if (typeof rawSpec.data === 'string') {
        try {
          spec = { root: rawSpec.root, data: JSON.parse(rawSpec.data) };
        } catch (parseError) {
          throw new Error("Unable to parse serialized value for property \"" + pd.getName() + "\": " + parseError);
        }
      }
      try {
        return C8O.xml.deserialize(spec);
      } catch (conversionError) {
        throw new Error("Unable to deserialize property \"" + pd.getName() + "\": " + conversionError);
      }
    }

    if (rawSpec.hasOwnProperty && rawSpec.hasOwnProperty('value') && Object.keys(rawSpec).length === 1) {
      rawSpec = rawSpec.value;
    }
  }

  if (C8O.dbo._isXMLVectorClass(propertyType) && Object.prototype.toString.call(rawSpec) !== "[object JavaObject]") {
    return C8O.dbo._buildXMLVector(C8O.dbo._listValue(pd, rawSpec));
  }
  if (propertyTypeName === "com.twinsoft.convertigo.beans.common.XmlQName") {
    return C8O.dbo._buildXmlQName(String(pd.getName()), rawSpec);
  }
  if (propertyTypeName === "com.twinsoft.convertigo.beans.common.FontSource") {
    return C8O.dbo._buildFontSource(String(pd.getName()), rawSpec);
  }

  // A SmartType-shaped object on a plain property would be stored as the text "[object Object]".
  if (rawSpec !== null && typeof rawSpec === "object" && Object.prototype.toString.call(rawSpec) === "[object Object]" &&
      (rawSpec.mode !== undefined || rawSpec.expression !== undefined)) {
    var plainName = String(pd.getName());
    throw new Error('Property "' + plainName + '" is a plain text, not a SmartType: {mode, expression} would be stored as "[object Object]". Give a text.' +
      (plainName === "value"
        ? " A variable's value is sent as is. For a JavaScript expression on a StepVariable, leave value empty and set the JS variable of the same name " +
          "in a SimpleStep before the call (business-sequence-create: reads[i].vars / writes[i].vars), or give the variable a sourceDefinition."
        : ""));
  }

  return rawSpec;
};

// Short NGX SmartSource forms, expanded to the full picker JSON:
//   {"mode":"SOURCE","local":"?.results?.items"}   -> Local filter on page locals
//   {"mode":"SOURCE","global":"?.currentUser"}     -> Global filter on router.sharedObject
// Optional "prefix"/"suffix" keep their picker meaning. Anything else is returned unchanged.
// Sequence step sources by name, resolved against the owning sequence so a tree can wire a step
// to a sibling created earlier in the same call:
//   sourceDefinition: {"step":"callMe","xpath":"./document/sql_output"} -> ["<priority>", xpath]
//   SmartType {"mode":"SOURCE","step":"callMe","xpath":"..."}         -> {"mode":"SOURCE","sources":[...]}
// A step source given with the step's name where its priority goes (sourceDefinition ["CountAll", "./document"], a SmartType
// {"mode":"SOURCE","sources":["CountAll", "./document"]}), or as a one-item list ([{"step":"CountAll","xpath":"."}]), reads
// as the {"step"} form below. Measured run (18/11): a seed's summary field was stored with the step name in its SmartType
// sources, unchecked, and stayed empty; three more calls went into sources refused for naming a step.
C8O.dbo._stepSourceNameForm = function (rawSpec, propertyLookup) {
  var spec = rawSpec;
  if (typeof spec === "string") {
    var text = spec.trim();
    if (!/^[\[{]/.test(text)) {
      return rawSpec;
    }
    try {
      spec = JSON.parse(text);
    } catch (_notJson) {
      return rawSpec;
    }
  }
  var smart = !!spec && typeof spec === "object" && !Array.isArray(spec) && spec.mode != null &&
    String(spec.mode).toUpperCase() === "SOURCE" && Array.isArray(spec.sources);
  var list = smart ? spec.sources : (propertyLookup === "sourcedefinition" && Array.isArray(spec) ? spec : null);
  // one pair wrapped in a list ([["CountAll", "./document"]], [["1794...", "./document"]]): the pair itself
  if (list && list.length === 1 && Array.isArray(list[0]) && list[0].length >= 1 && list[0].length <= 2) {
    list = list[0];
    if (/^\d+$/.test(C8O.util.toTrimmedString(list[0]))) {
      var pair = [C8O.util.toTrimmedString(list[0]), list.length > 1 ? C8O.util.toTrimmedString(list[1]) : "."];
      return smart ? { mode: "SOURCE", sources: pair } : pair;
    }
  }
  if (!list || !list.length || list.length > 2) {
    return rawSpec;
  }
  var named = null;
  if (list.length === 1 && list[0] && typeof list[0] === "object" && !Array.isArray(list[0]) && list[0].step != null) {
    named = { step: list[0].step, xpath: list[0].xpath };
  } else if (typeof list[0] === "string" || list[0] instanceof String) {
    var first = C8O.util.toTrimmedString(list[0]);
    if (/^[A-Za-z_][\w-]*$/.test(first)) {
      named = { step: first, xpath: list.length > 1 ? C8O.util.toTrimmedString(list[1]) : "." };
    }
  }
  if (!named) {
    return rawSpec;
  }
  if (smart) {
    named.mode = "SOURCE";
  }
  return named;
};

C8O.dbo._expandStepSourceShorthand = function (rawSpec, dbo, propertyLookup) {
  var given = rawSpec;
  rawSpec = C8O.dbo._stepSourceNameForm(rawSpec, propertyLookup);
  var spec = rawSpec;
  if (typeof spec === "string") {
    var trimmed = spec.trim();
    if (trimmed.charAt(0) !== "{" || trimmed.indexOf("\"step\"") < 0) {
      return rawSpec;
    }
    try {
      spec = JSON.parse(trimmed);
    } catch (_notJson) {
      return rawSpec;
    }
  }
  if (!spec || typeof spec !== "object" || Array.isArray(spec) || spec.step == null) {
    return rawSpec;
  }
  var isSourceDefinition = propertyLookup === "sourcedefinition";
  var isSmartSource = spec.mode != null && String(spec.mode).toUpperCase() === "SOURCE";
  if (!isSourceDefinition && !isSmartSource) {
    return rawSpec;
  }
  var stepName = C8O.util.toTrimmedString(spec.step);
  var sequence = dbo;
  for (var guard = 0; sequence && guard < 200; guard++) {
    if (typeof sequence.getAllSteps === "function" && typeof sequence.getStep === "function") {
      break;
    }
    try {
      sequence = sequence.getParent ? sequence.getParent() : null;
    } catch (_ignoreParent) {
      sequence = null;
    }
  }
  if (!sequence || typeof sequence.getAllSteps !== "function") {
    if (given !== rawSpec) {
      return given;
    }
    throw new Error("Step source {step:\"" + stepName + "\"} only works inside a sequence.");
  }
  // Steps nested in IfStep, iterators or blocks count too: getAllSteps lists the top level only. Two steps of that name
  // (in two branches) are refused rather than one guessed.
  var found = null;
  var sameName = 0;
  var findIn = function (list, depth) {
    for (var i = 0; list && i < list.size() && depth < 50; i++) {
      var step = list.get(i);
      if (String(step.getName()) === stepName) {
        sameName++;
        found = found || step;
      }
      var children = null;
      try {
        children = typeof step.getSteps === "function" ? step.getSteps() : null;
      } catch (_ignoreChildren) {
        children = null;
      }
      if (children) {
        findIn(children, depth + 1);
      }
    }
  };
  findIn(sequence.getAllSteps(), 0);
  if (sameName > 1) {
    throw new Error(sameName + " steps are named " + stepName + " in sequence " + String(sequence.getName()) +
      ": give the priority of the one to read, [\"<priority>\", \"<xpath>\"] (databaseobject-tree-get gives the priorities).");
  }
  if (!found) {
    var known = [];
    var listNames = function (list, depth) {
      for (var i = 0; list && i < list.size() && known.length < 13 && depth < 50; i++) {
        var step = list.get(i);
        known.push(String(step.getName()));
        var children = null;
        try {
          children = typeof step.getSteps === "function" ? step.getSteps() : null;
        } catch (_ignoreChildren) {
          children = null;
        }
        if (children) {
          listNames(children, depth + 1);
        }
      }
    };
    listNames(sequence.getAllSteps(), 0);
    var isInput = false;
    try {
      var inputs = typeof sequence.getVariablesList === "function" ? sequence.getVariablesList() : null;
      for (var v = 0; inputs && v < inputs.size() && !isInput; v++) {
        isInput = String(inputs.get(v).getName()) === stepName;
      }
    } catch (_ignoreInputs) {}
    if (isInput) {
      throw new Error(stepName + " is an input variable of sequence " + String(sequence.getName()) + ", not a step: a source naming it " +
        "resolves to nothing. Source an InputVariablesStep (./" + stepName + "/text()), or set var <step variable name> = " +
        stepName + "; in a SimpleStep before the call.");
    }
    throw new Error("No step named " + stepName + " in sequence " + String(sequence.getName()) +
      (known.length ? " (its steps: " + known.slice(0, 12).join(", ") + (known.length > 12 ? ", ..." : "") + ")" : "") +
      ": create it before the step that sources it (an earlier sibling in the same tree works), or pass [\"<priority>\", \"<xpath>\"].");
  }
  var source = [String(found.priority), C8O.util.toTrimmedString(spec.xpath) || "."];
  return isSourceDefinition ? source : { mode: "SOURCE", sources: source };
};

// Why a step's sourceDefinition can never resolve, "" when it can: its first element must be the priority of a step of
// the same sequence that runs before the step reading it (or contains it). A name ("username") or the priority of a sequence variable was stored with status ok, and the step
// variable stayed empty at run time: every sign-in of an app was refused (measured runs, 17/11).
C8O.dbo._stepSourceProblem = function (rawSpec, dbo, label) {
  var what = label || "sourceDefinition";
  var spec = rawSpec;
  if (typeof spec === "string") {
    var text = spec.trim();
    if (text.charAt(0) !== "[") {
      return "";
    }
    try {
      spec = JSON.parse(text);
    } catch (_notJson) {
      return "";
    }
  }
  if (!Array.isArray(spec) || !spec.length) {
    return "";
  }
  var first = C8O.util.toTrimmedString(spec[0]);
  if (!first.length) {
    return "";
  }
  var sequence = dbo;
  for (var guard = 0; sequence && guard < 200; guard++) {
    if (typeof sequence.getAllSteps === "function" && typeof sequence.getStep === "function") {
      break;
    }
    try {
      sequence = sequence.getParent ? sequence.getParent() : null;
    } catch (_ignoreParent) {
      sequence = null;
    }
  }
  if (!sequence || typeof sequence.getAllSteps !== "function") {
    return "";
  }
  var how = " A step source is [\"<priority of a step of this sequence>\", \"<xpath>\"] or {\"step\":\"<step name>\",\"xpath\":\"<xpath>\"}. " +
    "To pass an input of the sequence to a call: source an InputVariablesStep (./<input>/text()), or set var <step variable name> = <input>; " +
    "in a SimpleStep before the call.";
  if (!/^\d+$/.test(first)) {
    return what + " starts with \"" + first + "\", which is not a step: it would resolve to nothing at run time." + how;
  }
  // Steps in run order (a parent before its children): a source must run before the step that reads it, or contain it.
  var order = [];
  var names = {};
  var visit = function (list, depth) {
    for (var i = 0; list && i < list.size() && depth < 50; i++) {
      var step = list.get(i);
      order.push(String(step.priority));
      names[String(step.priority)] = String(step.getName());
      var children = null;
      try {
        children = typeof step.getSteps === "function" ? step.getSteps() : null;
      } catch (_ignoreChildren) {
        children = null;
      }
      if (children) {
        visit(children, depth + 1);
      }
    }
  };
  visit(sequence.getAllSteps(), 0);
  var sourceIndex = order.indexOf(first);
  if (sourceIndex >= 0) {
    // The step that reads the source: this object, or the call step a variable belongs to.
    var reader = dbo;
    for (var up = 0; reader && up < 50 && order.indexOf(String(reader.priority)) < 0; up++) {
      try {
        reader = reader.getParent ? reader.getParent() : null;
      } catch (_ignoreReader) {
        reader = null;
      }
    }
    var readerIndex = reader ? order.indexOf(String(reader.priority)) : -1;
    if (readerIndex < 0 || sourceIndex < readerIndex) {
      return "";
    }
    return what + " names " + first + ", the step " + names[first] + (sourceIndex === readerIndex ? ", the step itself" :
      ", which runs after " + names[order[readerIndex]]) + ": it has no output yet when " + names[order[readerIndex]] +
      " reads it. Point it to a step before " + names[order[readerIndex]] + ", or move " + names[first] + " before it (databaseobject-move)." + how;
  }
  var variableName = "";
  try {
    var variables = typeof sequence.getVariablesList === "function" ? sequence.getVariablesList() : null;
    for (var v = 0; variables && v < variables.size() && !variableName.length; v++) {
      if (String(variables.get(v).priority) === first) {
        variableName = String(variables.get(v).getName());
      }
    }
  } catch (_ignoreVariables) {}
  return (variableName.length
    ? what + " names " + first + ", the priority of the variable " + variableName + " of " + String(sequence.getName()) + ", not of a step: it resolves to nothing."
    : what + " names " + first + ", the priority of no step of " + String(sequence.getName()) + " (a step of another sequence, or one deleted): it resolves to nothing.") + how;
};

C8O.dbo._smartSourcePath = function (path) {
  var text = C8O.util.toTrimmedString(path);
  if (!text.length) {
    throw new Error("NGX SmartSource short form needs a non-empty path, for example \"?.results\".");
  }
  if (text.indexOf("?.") === 0 || text.charAt(0) === "[") {
    return text;
  }
  return "?." + text.replace(/^\./, "").split("?.").join(".").split(".").join("?.");
};

C8O.dbo._projectNameOf = function (dbo) {
  var current = dbo;
  for (var guard = 0; current && guard < 50; guard++) {
    try {
      var project = current.getProject ? current.getProject() : null;
      if (project) {
        return String(project.getName());
      }
    } catch (_ignoreProject) {}
    try {
      current = current.getParent ? current.getParent() : null;
    } catch (_ignoreParent) {
      current = null;
    }
  }
  return "";
};

// The UIForm a control variable or element sits in, for the form short form.
C8O.dbo._enclosingForm = function (dbo) {
  var current = dbo;
  for (var guard = 0; current && guard < 50; guard++) {
    try {
      if (/\.UIForm$/.test(String(current.getClass().getName()))) {
        return current;
      }
    } catch (_ignoreClass) {}
    try {
      current = current.getParent ? current.getParent() : null;
    } catch (_ignoreParent) {
      current = null;
    }
  }
  return null;
};

C8O.dbo._expandSmartSourceShorthand = function (rawSpec, dbo) {
  var spec = rawSpec;
  if (typeof spec === "string") {
    var trimmed = spec.trim();
    if (trimmed.charAt(0) !== "{" || (trimmed.indexOf("\"local\"") < 0 && trimmed.indexOf("\"global\"") < 0 &&
      trimmed.indexOf("\"form\"") < 0)) {
      return rawSpec;
    }
    try {
      spec = JSON.parse(trimmed);
    } catch (_notJson) {
      return rawSpec;
    }
  }
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    return rawSpec;
  }
  var hasLocal = spec.local !== undefined && spec.local !== null;
  var hasGlobal = spec.global !== undefined && spec.global !== null;
  var hasForm = spec.form !== undefined && spec.form !== null && typeof spec.form !== "object";
  if (!hasLocal && !hasGlobal && !hasForm) {
    return rawSpec;
  }
  if (spec.mode && String(spec.mode).toUpperCase() !== "SOURCE") {
    throw new Error("NGX SmartSource short form (local/global/form) requires mode SOURCE. Read convertigo://guides/ngx/smartsource.");
  }
  if ((hasLocal ? 1 : 0) + (hasGlobal ? 1 : 0) + (hasForm ? 1 : 0) > 1) {
    throw new Error("NGX SmartSource short form takes one of local, global or form.");
  }
  // {mode: SOURCE, form: "isbn"}: the value of a control of the form the object sits in. The full Form source needs the
  // form's priority and identifier; an agent wrote form as a short form, got "the source resolves to an empty Angular
  // expression", then copied the full JSON by hand (usage tests 30/10).
  if (hasForm) {
    var form = C8O.dbo._enclosingForm(dbo);
    var formIdentifier = "";
    try {
      formIdentifier = form != null ? String(form.getIdentifier() || "").trim() : "";
    } catch (_ignoreIdentifier) {}
    if (form == null || !formIdentifier.length) {
      throw new Error("NGX SmartSource short form form reads a control of the form the object sits in: " +
        (form == null ? "no UIForm encloses it" : "its UIForm has no identifier") + ". Use local, or the full Form source.");
    }
    var control = String(spec.form).trim();
    return { mode: "SOURCE", value: JSON.stringify({
      filter: "Form",
      project: C8O.dbo._projectNameOf(dbo),
      input: "",
      model: {
        data: [{ priority: Number(String(form.priority)), identifier: formIdentifier }],
        path: /^[?.\[]/.test(control) ? control : "?.controls?.['" + control.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "']?.value",
        prefix: spec.prefix != null ? String(spec.prefix) : "",
        suffix: spec.suffix != null ? String(spec.suffix) : "",
        custom: "",
        useCustom: false
      }
    }) };
  }
  var source = {
    filter: hasLocal ? "Local" : "Global",
    project: C8O.dbo._projectNameOf(dbo),
    input: "",
    model: {
      data: [hasLocal ? { localObject: "local" } : { sharedObject: "router.sharedObject" }],
      path: C8O.dbo._smartSourcePath(hasLocal ? spec.local : spec.global),
      prefix: spec.prefix != null ? String(spec.prefix) : "",
      suffix: spec.suffix != null ? String(spec.suffix) : "",
      custom: "",
      useCustom: false
    }
  };
  return { mode: "SOURCE", value: JSON.stringify(source) };
};

// A smart source written with its path beside model ({"filter":"Local","model":{"data":[...]},"path":"?.data?.items"})
// reads local alone: a ForEach over it failed at run time (NG02200) and texts showed {{local}}, while tree-apply and
// project-lint passed it (PCA eval 30/10). These model keys written beside it go back into it.
C8O.dbo._SMART_SOURCE_MODEL_KEYS = ["path", "prefix", "suffix", "custom", "useCustom"];

C8O.dbo._misplacedSmartSourceKeys = function (source) {
  if (!source || typeof source !== "object" || !source.model || typeof source.model !== "object") {
    return [];
  }
  return C8O.dbo._SMART_SOURCE_MODEL_KEYS.filter(function (key) {
    var outside = source[key];
    var inside = source.model[key];
    return outside !== undefined && outside !== null && String(outside) !== "" &&
      (inside === undefined || inside === null || String(inside) === "");
  });
};

C8O.dbo._normalizeSmartSourceJson = function (text) {
  var source = null;
  try {
    source = JSON.parse(String(text));
  } catch (_notJson) {
    return text;
  }
  var misplaced = C8O.dbo._misplacedSmartSourceKeys(source);
  if (!misplaced.length) {
    return text;
  }
  misplaced.forEach(function (key) {
    source.model[key] = source[key];
    delete source[key];
  });
  return JSON.stringify(source);
};

C8O.dbo._buildMobileSmartSourceType = function (spec) {
  var MobileSmartSourceType = Packages.com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType;
  var Mode = Packages.com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType.Mode;

  if (spec instanceof MobileSmartSourceType) {
    return spec;
  }

  var modeToken = null;
  var valueToken = null;

  if (spec && typeof spec === "object") {
    if (spec.mode) {
      modeToken = String(spec.mode).trim();
    } else if (spec.type) {
      modeToken = String(spec.type).trim();
    }

    if (spec.value != null) {
      valueToken = String(spec.value);
    } else if (spec.text != null) {
      valueToken = String(spec.text);
    } else if (spec.expression != null) {
      valueToken = String(spec.expression);
    } else if (spec.smartValue != null) {
      valueToken = String(spec.smartValue);
    } else if (spec.data != null && typeof spec.data === "string") {
      valueToken = spec.data;
    }

    if (spec.source != null && valueToken == null) {
      valueToken = typeof spec.source === "string" ? spec.source : JSON.stringify(spec.source);
    }
    // A misnamed key ({"mode":"SCRIPT","script":"..."}) was stored as an empty value with no error.
    if (valueToken == null && Object.keys(spec).some(function (key) {
      return ["mode", "type", "value", "text", "expression", "smartValue", "source"].indexOf(key) < 0;
    })) {
      throw new Error('An NGX value is {"mode":"PLAIN","value":"<text>"}, {"mode":"SCRIPT","value":"<expression>"} or {"mode":"SOURCE","value":"<smart-source-json>"}.');
    }
  } else if (spec != null) {
    valueToken = String(spec);
  }

  if (!modeToken && typeof valueToken === "string") {
    var idx = valueToken.indexOf(":");
    if (idx > 0) {
      var prefix = valueToken.substring(0, idx).trim();
      if (prefix && /^(plain|script|source)$/i.test(prefix)) {
        modeToken = prefix;
        valueToken = valueToken.substring(idx + 1);
      }
    }
  }

  var mode = Mode.PLAIN;
  if (modeToken) {
    try {
      mode = Mode.valueOf(modeToken.trim().toUpperCase());
    } catch (_invalidMode) {
      throw new Error(
        "Invalid NGX SmartType mode \"" + modeToken +
        "\". Use PLAIN, SCRIPT, or SOURCE; JavaScript expressions use SCRIPT, not JS. Read convertigo://guides/ngx/smartsource."
      );
    }
  }

  var smart = new MobileSmartSourceType();
  smart.setMode(mode);
  var smartValue = valueToken != null ? valueToken : "";

  if (mode === Mode.SOURCE) {
    if (typeof smartValue === "object") {
      smartValue = JSON.stringify(smartValue);
    }
    if (smartValue == null || smartValue.length === 0) {
      smartValue = "{}";
    }
    smartValue = C8O.dbo._normalizeSmartSourceJson(smartValue);
  }
  smart.setSmartValue(smartValue);
  if (mode === Mode.SOURCE) {
    var computedSource = "";
    try {
      computedSource = String(smart.getValue());
    } catch (_sourceComputeError) {
      computedSource = "";
    }
    if (!computedSource.length) {
      throw new Error(
        "Invalid NGX SOURCE SmartType: the source resolves to an empty Angular expression. " +
        "Check the smart-source JSON or use SCRIPT with an explicit component expression such as this.local?.property. Read convertigo://guides/ngx/smartsource."
      );
    }
  }
  return smart;
};


// Normalize property aliases ("Tag name", "tag_name") to a stable lookup key.
C8O.dbo._normalizePropertyLookupKey = function (name) {
  var text = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(name || "") : String(name || "").trim();
  if (!text.length) {
    return "";
  }
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
};

C8O.dbo._coercePropertyHintString = function (rawSpec) {
  if (rawSpec === null || rawSpec === undefined) {
    return "";
  }
  if (typeof rawSpec === "string" || typeof rawSpec === "number" || typeof rawSpec === "boolean") {
    return C8O.util.toTrimmedString ? C8O.util.toTrimmedString(String(rawSpec)) : String(rawSpec).trim();
  }
  if (typeof rawSpec === "object") {
    if (rawSpec.value !== undefined) {
      return C8O.dbo._coercePropertyHintString(rawSpec.value);
    }
    if (rawSpec.expression !== undefined) {
      return C8O.dbo._coercePropertyHintString(rawSpec.expression);
    }
    if (rawSpec.text !== undefined) {
      return C8O.dbo._coercePropertyHintString(rawSpec.text);
    }
    if (rawSpec.data !== undefined) {
      return C8O.dbo._coercePropertyHintString(rawSpec.data);
    }
  }
  return "";
};

C8O.dbo._safeFullQName = function (dbo) {
  if (!dbo) {
    return "";
  }
  try {
    if (dbo.getFullQName) {
      return String(dbo.getFullQName());
    }
  } catch (_ignoreFullQName) {}
  try {
    if (dbo.getQName) {
      return String(dbo.getQName());
    }
  } catch (_ignoreQName) {}
  return "";
};

C8O.dbo._extractPropertyHint = function (updates, aliases) {
  if (!updates || typeof updates !== "object" || !aliases || !aliases.length) {
    return "";
  }
  var expected = {};
  for (var a = 0; a < aliases.length; a++) {
    var normalizedAlias = C8O.dbo._normalizePropertyLookupKey(aliases[a]);
    if (normalizedAlias.length) {
      expected[normalizedAlias] = true;
    }
  }
  var keys = Object.keys(updates);
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var normalizedKey = C8O.dbo._normalizePropertyLookupKey(key);
    if (!expected[normalizedKey]) {
      continue;
    }
    var value = C8O.dbo._coercePropertyHintString(updates[key]);
    if (value.length) {
      return value;
    }
  }
  return "";
};

C8O.dbo.hasAppliedProperty = function (appliedEntries, aliases) {
  if (!appliedEntries || !appliedEntries.length || !aliases || !aliases.length) {
    return false;
  }
  var expected = {};
  for (var a = 0; a < aliases.length; a++) {
    var normalizedAlias = C8O.dbo._normalizePropertyLookupKey(aliases[a]);
    if (normalizedAlias.length) {
      expected[normalizedAlias] = true;
    }
  }
  for (var i = 0; i < appliedEntries.length; i++) {
    var entry = appliedEntries[i];
    var normalizedName = C8O.dbo._normalizePropertyLookupKey(entry && entry.name ? entry.name : "");
    if (normalizedName.length && expected[normalizedName]) {
      return true;
    }
  }
  return false;
};

C8O.dbo._isNgxParent = function (parentDbo) {
  if (!parentDbo) {
    return false;
  }
  try {
    return parentDbo instanceof Packages.com.twinsoft.convertigo.beans.ngx.components.MobileComponent;
  } catch (_ignoreInstance) {}
  try {
    var parentClass = String(parentDbo.getClass().getName());
    return parentClass.indexOf("com.twinsoft.convertigo.beans.ngx.") === 0;
  } catch (_ignoreClassName) {
    return false;
  }
};

C8O.dbo._isNgxClassFqcn = function (className) {
  var text = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(className || "") : String(className || "").trim();
  if (!text.length) {
    return false;
  }
  return text.indexOf("com.twinsoft.convertigo.beans.ngx.") === 0;
};

C8O.dbo.getNgxComponentLogicalId = function (component, sampleDbo) {
  var candidate = sampleDbo || null;
  var className = "";
  try {
    className = candidate && candidate.getClass ? String(candidate.getClass().getName() || "") : "";
  } catch (_ignoreClass) {
    className = "";
  }

  if (className === "com.twinsoft.convertigo.beans.ngx.components.UIDynamicInvoke") {
    try {
      var sharedActionQName = String(candidate.getSharedActionQName() || "");
      if (sharedActionQName.length) {
        return sharedActionQName;
      }
    } catch (_ignoreSharedAction) {}
  }

  if (className === "com.twinsoft.convertigo.beans.ngx.components.UIUseShared") {
    try {
      var sharedComponentQName = String(candidate.getSharedComponentQName() || "");
      if (sharedComponentQName.length) {
        return sharedComponentQName;
      }
    } catch (_ignoreSharedComponent) {}
  }

  try {
    if (candidate && typeof candidate.getIonBean === "function") {
      var ionBean = candidate.getIonBean();
      if (ionBean && typeof ionBean.getName === "function") {
        var ionName = String(ionBean.getName() || "");
        if (ionName.length) {
          return ionName;
        }
      }
    }
  } catch (_ignoreIonBean) {}

  try {
    if (component && typeof component.getName === "function") {
      var componentName = String(component.getName() || "");
      if (componentName.length) {
        return componentName;
      }
    }
  } catch (_ignoreComponentName) {}

  return "";
};

C8O.dbo._collectNgxComponentManagers = function (referenceDbo) {
  var ComponentManager = Packages.com.twinsoft.convertigo.beans.ngx.components.dynamic.ComponentManager;
  var managers = [];
  var seen = {};

  function addManager(manager) {
    if (!manager) {
      return;
    }
    var key = "";
    try {
      key = manager.getTemplateProjectName ? String(manager.getTemplateProjectName() || "") : "";
    } catch (_ignoreTemplateName) {
      key = "";
    }
    if (!key.length) {
      try {
        key = String(manager.toString());
      } catch (_ignoreManagerText) {
        key = "manager-" + String(managers.length);
      }
    }
    if (seen[key]) {
      return;
    }
    seen[key] = true;
    managers.push(manager);
  }

  try {
    addManager(ComponentManager.of(referenceDbo && referenceDbo.getProject ? referenceDbo.getProject() : referenceDbo));
  } catch (_ignoreReferenceManager) {}

  try {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var ngxAppClass = Packages.com.twinsoft.convertigo.beans.ngx.components.ApplicationComponent;
    var projectNames = Engine.theApp.databaseObjectsManager.getAllProjectNamesList(true);
    for (var i = 0; i < projectNames.size(); i++) {
      var projectName = String(projectNames.get(i) || "");
      if (!projectName.length) {
        continue;
      }
      try {
        if (!Engine.theApp.databaseObjectsManager.existsProject(projectName)) {
          continue;
        }
        var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(projectName, false);
        if (!project || !project.getMobileApplication()) {
          continue;
        }
        var app = project.getMobileApplication().getApplicationComponent();
        if (!app || !(app instanceof ngxAppClass)) {
          continue;
        }
        addManager(ComponentManager.of(project));
      } catch (_ignoreProjectManager) {}
    }
  } catch (_ignoreProjectsList) {}

  try {
    addManager(ComponentManager.of(null));
  } catch (_ignoreDefaultManager) {}

  return managers;
};

C8O.dbo._ngxCreateCandidateCache = C8O.dbo._ngxCreateCandidateCache || {};
C8O.dbo._ngxCreateCatalogCache = C8O.dbo._ngxCreateCatalogCache || {};

C8O.dbo.clearNgxCreateCandidateCache = function () {
  C8O.dbo._ngxCreateCandidateCache = {};
  C8O.dbo._ngxCreateCatalogCache = {};
};

C8O.dbo._getNgxCreateContextKey = function (referenceDbo) {
  var projectName = "";
  var parentClassName = "";
  try {
    var project = referenceDbo && referenceDbo.getProject ? referenceDbo.getProject() : null;
    projectName = project && project.getName ? String(project.getName() || "") : "";
  } catch (_ignoreNgxCreateProjectName) {
    projectName = "";
  }
  try {
    parentClassName = referenceDbo && referenceDbo.getClass ? String(referenceDbo.getClass().getName() || "") : "";
  } catch (_ignoreNgxCreateParentClass) {
    parentClassName = "";
  }
  return projectName + "|" + parentClassName;
};

C8O.dbo._instantiateNgxPaletteCandidate = function (candidate) {
  if (!candidate || !candidate.manager || !candidate.component) {
    return null;
  }
  try {
    return candidate.manager.createBean(candidate.component);
  } catch (_ignoreInstantiateNgxCandidate) {
    return null;
  }
};

C8O.dbo._buildNgxCreateCatalog = function (referenceDbo, options) {
  options = options || {};
  var managers = C8O.dbo._collectNgxComponentManagers(referenceDbo);
  if (!managers || !managers.length) {
    return {};
  }

  var catalog = {};
  var dedupe = {};
  for (var m = 0; m < managers.length; m++) {
    var manager = managers[m];
    if (!manager) {
      continue;
    }
    try {
      if (typeof manager.reloadComponents === "function") {
        manager.reloadComponents();
      }
    } catch (_ignoreReloadForCatalog) {}

    var components = null;
    try {
      components = manager.getComponentsByGroup();
    } catch (_ignoreComponentsForCatalog) {
      components = null;
    }
    if (!components) {
      continue;
    }

    for (var i = 0; i < components.size(); i++) {
      var component = components.get(i);
      if (!component) {
        continue;
      }

      if (options.requireAllowedInParent === true && referenceDbo) {
        var allowed = false;
        try {
          allowed = component.isAllowedIn(referenceDbo) === true;
        } catch (_ignoreAllowedForCatalog) {
          allowed = false;
        }
        if (!allowed) {
          continue;
        }
      }

      var sampleDbo = C8O.dbo._instantiateNgxPaletteCandidate({
        manager: manager,
        component: component
      });
      if (!sampleDbo) {
        continue;
      }

      var candidateClassName = "";
      try {
        candidateClassName = String(sampleDbo.getClass().getName() || "");
      } catch (_ignoreCandidateClassNameForCatalog) {
        candidateClassName = "";
      }
      if (!candidateClassName.length) {
        continue;
      }

      var logicalId = C8O.dbo.getNgxComponentLogicalId(component, sampleDbo);
      if (!logicalId.length) {
        continue;
      }
      var logicalKey = C8O.dbo._normalizePropertyLookupKey(logicalId);
      if (!logicalKey.length) {
        continue;
      }
      var dedupeKey = candidateClassName + "#" + logicalKey;
      if (dedupe[dedupeKey]) {
        continue;
      }
      dedupe[dedupeKey] = true;

      if (!catalog[candidateClassName]) {
        catalog[candidateClassName] = [];
      }
      catalog[candidateClassName].push({
        manager: manager,
        component: component,
        baseClassFqcn: candidateClassName,
        logicalId: logicalId,
        logicalClassName: C8O.dbo.buildLogicalClassName(candidateClassName, logicalId)
      });
    }
  }
  return catalog;
};

C8O.dbo._listNgxCreateCandidatesByBaseClass = function (baseClassFqcn, referenceDbo, options) {
  options = options || {};
  var baseClass = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(baseClassFqcn || "") : String(baseClassFqcn || "").trim();
  if (!baseClass.length || !C8O.dbo._isNgxClassFqcn(baseClass)) {
    return [];
  }

  var cacheKey = "";
  var contextKey = "";
  if (options.requireAllowedInParent === true && referenceDbo) {
    contextKey = C8O.dbo._getNgxCreateContextKey(referenceDbo);
    cacheKey = contextKey + "|" + baseClass;
    if (C8O.dbo._ngxCreateCandidateCache[cacheKey]) {
      return C8O.dbo._ngxCreateCandidateCache[cacheKey];
    }
    if (C8O.dbo._ngxCreateCatalogCache[contextKey]) {
      var cachedMatches = C8O.dbo._ngxCreateCatalogCache[contextKey][baseClass] || [];
      C8O.dbo._ngxCreateCandidateCache[cacheKey] = cachedMatches;
      return cachedMatches;
    }
  }

  if (contextKey.length) {
    var catalog = C8O.dbo._buildNgxCreateCatalog(referenceDbo, options);
    C8O.dbo._ngxCreateCatalogCache[contextKey] = catalog;
    var catalogMatches = catalog[baseClass] || [];
    C8O.dbo._ngxCreateCandidateCache[cacheKey] = catalogMatches;
    return catalogMatches;
  }

  var managers = C8O.dbo._collectNgxComponentManagers(referenceDbo);
  if (!managers || !managers.length) {
    return [];
  }

  var matches = [];
  var dedupe = {};
  for (var m = 0; m < managers.length; m++) {
    var manager = managers[m];
    if (!manager) {
      continue;
    }
    try {
      if (typeof manager.reloadComponents === "function") {
        manager.reloadComponents();
      }
    } catch (_ignoreReloadForCreate) {}

    var components = null;
    try {
      components = manager.getComponentsByGroup();
    } catch (_ignoreComponentsForCreate) {
      components = null;
    }
    if (!components) {
      continue;
    }

    for (var i = 0; i < components.size(); i++) {
      var component = components.get(i);
      if (!component) {
        continue;
      }

      if (options.requireAllowedInParent === true && referenceDbo) {
        var allowed = false;
        try {
          allowed = component.isAllowedIn(referenceDbo) === true;
        } catch (_ignoreAllowedForCreate) {
          allowed = false;
        }
        if (!allowed) {
          continue;
        }
      }

      var sampleDbo = C8O.dbo._instantiateNgxPaletteCandidate({
        manager: manager,
        component: component
      });
      if (!sampleDbo) {
        continue;
      }

      var candidateClassName = "";
      try {
        candidateClassName = String(sampleDbo.getClass().getName() || "");
      } catch (_ignoreCandidateClassNameForCreate) {
        candidateClassName = "";
      }
      if (!candidateClassName.length || candidateClassName !== baseClass) {
        continue;
      }

      var logicalId = C8O.dbo.getNgxComponentLogicalId(component, sampleDbo);
      if (!logicalId.length) {
        continue;
      }
      var logicalKey = C8O.dbo._normalizePropertyLookupKey(logicalId);
      if (!logicalKey.length) {
        continue;
      }
      var dedupeKey = candidateClassName + "#" + logicalKey;
      if (dedupe[dedupeKey]) {
        continue;
      }
      dedupe[dedupeKey] = true;

      matches.push({
        manager: manager,
        component: component,
        baseClassFqcn: candidateClassName,
        logicalId: logicalId,
        logicalClassName: C8O.dbo.buildLogicalClassName(candidateClassName, logicalId)
      });
    }
  }

  if (cacheKey.length) {
    C8O.dbo._ngxCreateCandidateCache[cacheKey] = matches;
  }
  return matches;
};

C8O.dbo._findNgxCreateCandidateByLogicalClass = function (classNameWithLogicalId, referenceDbo, options) {
  options = options || {};
  var parsed = C8O.dbo.parseLogicalClassToken(classNameWithLogicalId || "");
  if (!parsed.baseClassFqcn.length || !parsed.hasLogicalId || !C8O.dbo._isNgxClassFqcn(parsed.baseClassFqcn)) {
    return null;
  }

  var candidates = C8O.dbo._listNgxCreateCandidatesByBaseClass(parsed.baseClassFqcn, referenceDbo, options);
  if (!candidates.length) {
    return null;
  }

  var targetLogicalKey = C8O.dbo._normalizePropertyLookupKey(parsed.logicalId);
  for (var i = 0; i < candidates.length; i++) {
    var logicalKey = C8O.dbo._normalizePropertyLookupKey(candidates[i].logicalId);
    if (logicalKey === targetLogicalKey) {
      return candidates[i];
    }
  }
  return null;
};

C8O.dbo._listNgxComponentsByBaseClass = function (baseClassFqcn, referenceDbo, options) {
  options = options || {};
  var baseClass = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(baseClassFqcn || "") : String(baseClassFqcn || "").trim();
  // anyBaseClass: every NGX entry, whatever its class (close names for a guessed one).
  var anyBaseClass = options.anyBaseClass === true;
  if (!anyBaseClass && (!baseClass.length || !C8O.dbo._isNgxClassFqcn(baseClass))) {
    return [];
  }

  var managers = C8O.dbo._collectNgxComponentManagers(referenceDbo);
  if (!managers || !managers.length) {
    return [];
  }

  var matches = [];
  var dedupe = {};
  for (var m = 0; m < managers.length; m++) {
    var manager = managers[m];
    if (!manager) {
      continue;
    }
    try {
      if (typeof manager.reloadComponents === "function") {
        manager.reloadComponents();
      }
    } catch (_ignoreReload) {}

    var components = null;
    try {
      components = manager.getComponentsByGroup();
    } catch (_ignoreComponents) {
      components = null;
    }
    if (!components) {
      continue;
    }

    for (var i = 0; i < components.size(); i++) {
      var component = components.get(i);
      if (!component) {
        continue;
      }

      if (options.requireAllowedInParent === true && referenceDbo) {
        var allowed = false;
        try {
          allowed = component.isAllowedIn(referenceDbo) === true;
        } catch (_ignoreAllowed) {
          allowed = false;
        }
        if (!allowed) {
          continue;
        }
      }

      var sampleDbo = null;
      try {
        sampleDbo = manager.createBean(component);
      } catch (_ignoreCreateBean) {
        sampleDbo = null;
      }
      if (!sampleDbo) {
        continue;
      }

      var candidateClassName = "";
      try {
        candidateClassName = String(sampleDbo.getClass().getName() || "");
      } catch (_ignoreCandidateClassName) {
        candidateClassName = "";
      }
      if (!candidateClassName.length || (anyBaseClass ? !C8O.dbo._isNgxClassFqcn(candidateClassName) : candidateClassName !== baseClass)) {
        continue;
      }

      var logicalId = C8O.dbo.getNgxComponentLogicalId(component, sampleDbo);
      if (!logicalId.length) {
        continue;
      }
      var logicalKey = C8O.dbo._normalizePropertyLookupKey(logicalId);
      if (!logicalKey.length) {
        continue;
      }
      var dedupeKey = candidateClassName + "#" + logicalKey;
      if (dedupe[dedupeKey]) {
        continue;
      }
      dedupe[dedupeKey] = true;

      matches.push({
        manager: manager,
        component: component,
        sampleDbo: sampleDbo,
        baseClassFqcn: candidateClassName,
        logicalId: logicalId,
        logicalClassName: C8O.dbo.buildLogicalClassName(candidateClassName, logicalId)
      });
    }
  }

  return matches;
};

C8O.dbo._formatNgxCandidates = function (candidates, maxItems) {
  if (!candidates || !candidates.length) {
    return "";
  }
  var limit = maxItems > 0 ? maxItems : 8;
  var labels = [];
  for (var i = 0; i < candidates.length && i < limit; i++) {
    var candidate = candidates[i];
    if (!candidate || !candidate.logicalClassName) {
      continue;
    }
    labels.push(String(candidate.logicalClassName));
  }
  if (candidates.length > limit) {
    labels.push("+" + String(candidates.length - limit) + " more");
  }
  return labels.join(", ");
};

// Palette names close to a guessed one (22/10: palette-describe and palette-list answered a guessed NGX name with
// nothing to try next). words: the guessed word first, then usual synonyms. candidates: [{name, keys, rank}], keys being
// the words an entry is known by (logical id, label, HTML tag, class). A key is close to the guessed word when they are
// the same once case, separators and the ion-, Ion, UI and UIDynamic prefixes are dropped (#IonButton, ion-button and
// UIButton are #Button), when one holds the other, or when they are a few typos apart; a synonym only by the first
// two. Closest first, then rank (0 for the class asked for), then the nearest length; at most maxItems names.
C8O.dbo.closePaletteNames = function (words, candidates, maxItems) {
  function comparable(text) {
    var squashed = String(text == null ? "" : text).toLowerCase().replace(/[^a-z0-9]/g, "");
    var bare = squashed.replace(/^(?:uidynamic|ion|ui)/, "");
    return bare.length >= 3 ? bare : squashed;
  }
  function editDistance(a, b) {
    var previous = [];
    for (var k = 0; k <= b.length; k++) {
      previous.push(k);
    }
    for (var i = 1; i <= a.length; i++) {
      var current = [i];
      for (var j = 1; j <= b.length; j++) {
        current.push(Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)));
      }
      previous = current;
    }
    return previous[b.length];
  }
  var wanted = [];
  for (var w = 0; w < (words || []).length; w++) {
    var word = comparable(words[w]);
    if (word.length >= 3 && wanted.indexOf(word) === -1) {
      wanted.push(word);
    }
  }
  var scored = [];
  for (var c = 0; c < (candidates || []).length && wanted.length; c++) {
    var candidate = candidates[c];
    var best = -1;
    for (var k2 = 0; k2 < (candidate.keys || []).length; k2++) {
      var key = comparable(candidate.keys[k2]);
      if (key.length < 3) {
        continue;
      }
      for (var x = 0; x < wanted.length; x++) {
        var target = wanted[x];
        var distance = key === target ? 0 : (key.indexOf(target) !== -1 || target.indexOf(key) !== -1 ? 1 : -1);
        if (distance === -1 && x === 0) {
          var typos = editDistance(target, key);
          distance = typos <= (target.length <= 4 ? 1 : Math.max(2, Math.floor(target.length / 4))) ? typos + 1 : -1;
        }
        if (distance === -1) {
          continue;
        }
        var score = (x === 0 ? distance : 10 + distance) * 1000 + (candidate.rank || 0) * 100 + Math.min(99, Math.abs(key.length - target.length));
        if (best === -1 || score < best) {
          best = score;
        }
      }
    }
    if (best !== -1) {
      scored.push({ name: candidate.name, score: best, order: c });
    }
  }
  scored.sort(function (a, b) {
    return a.score - b.score || a.order - b.order;
  });
  var out = [];
  for (var s = 0; s < scored.length && out.length < (maxItems || 6); s++) {
    if (out.indexOf(scored[s].name) === -1) {
      out.push(scored[s].name);
    }
  }
  return out;
};

// Close NGX entries, of any NGX class, for a guessed className: #Column -> #GridCol "Grid Column" (a usual synonym),
// #IonButton or ion-button -> #Button, UIDynamicElement#CallSequenceAction -> UIDynamicAction#CallSequenceAction. The
// logical id is the guessed word, or the class name when there is no '#' (ngx.components.UIButton). Entries of the
// class asked for come first at the same distance.
C8O.dbo.suggestNgxLogicalClasses = function (classNameWithLogicalId, maxItems) {
  var parsed = C8O.dbo.parseLogicalClassToken(classNameWithLogicalId || "");
  var baseSimple = String(parsed.baseClassFqcn || "").substring(String(parsed.baseClassFqcn || "").lastIndexOf(".") + 1);
  var wanted = String(parsed.hasLogicalId ? parsed.logicalId : baseSimple).toLowerCase();
  var synonyms = { table: ["grid", "list"], column: ["gridcol", "col"], row: ["gridrow"], cell: ["gridcol"],
    title: ["bartitle", "cardtitle", "heading"], text: ["textitem", "paragraph", "span"], container: ["div", "content"],
    image: ["image", "img"], link: ["button", "anchor"], section: ["div", "heading2"] };
  var entries = [];
  try {
    entries = C8O.dbo._listNgxComponentsByBaseClass("", null, { requireAllowedInParent: false, anyBaseClass: true });
  } catch (_ignoreList) {}
  var candidates = [];
  for (var i = 0; i < entries.length; i++) {
    var label = "";
    var tag = "";
    try { label = String(entries[i].component.getLabel() || ""); } catch (_ignoreLabel) {}
    try { tag = String(entries[i].component.getTag() || ""); } catch (_ignoreTag) {}
    var entryBase = String(entries[i].baseClassFqcn);
    candidates.push({
      name: C8O.util.fromFqcn(entries[i].logicalClassName) + (label.length ? " (" + label + ")" : ""),
      keys: [entries[i].logicalId, label, tag],
      rank: entryBase.substring(entryBase.lastIndexOf(".") + 1) === baseSimple ? 0 : 1
    });
  }
  return C8O.dbo.closePaletteNames([wanted].concat(synonyms[wanted] || []), candidates, maxItems || 6);
};

C8O.dbo.findNgxComponentByLogicalClass = function (classNameWithLogicalId, referenceDbo, options) {
  options = options || {};
  var parsed = C8O.dbo.parseLogicalClassToken(classNameWithLogicalId || "");
  if (!parsed.baseClassFqcn.length || !parsed.hasLogicalId || !C8O.dbo._isNgxClassFqcn(parsed.baseClassFqcn)) {
    return null;
  }

  var candidates = C8O.dbo._listNgxComponentsByBaseClass(parsed.baseClassFqcn, referenceDbo, options);
  if (!candidates.length) {
    return null;
  }

  var targetLogicalKey = C8O.dbo._normalizePropertyLookupKey(parsed.logicalId);
  for (var i = 0; i < candidates.length; i++) {
    var logicalKey = C8O.dbo._normalizePropertyLookupKey(candidates[i].logicalId);
    if (logicalKey === targetLogicalKey) {
      return candidates[i];
    }
  }
  return null;
};

// Where an NGX object belongs when it is not allowed under the given parent: page-level and
// application-level objects are the usual misplacements (a page event inside the page content).
// "UIDynamicAction#UICustomAction": the logical id names an NGX class of its own (ngx.components.UICustomAction).
C8O.dbo._ngxOwnClassForLogicalId = function (className) {
  var text = String(className || "");
  var hashIndex = text.indexOf("#");
  if (hashIndex === -1) {
    return "";
  }
  var logicalId = text.substring(hashIndex + 1);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(logicalId)) {
    return "";
  }
  try {
    Packages.java.lang.Class.forName(_BEANS_PREFIX + "ngx.components." + logicalId);
    return "ngx.components." + logicalId;
  } catch (_noOwnClass) {
    return "";
  }
};

C8O.dbo._ngxPlacementHint = function (baseClassFqcn, parentDbo) {
  var simple = String(baseClassFqcn || "").replace(/#.*$/, "");
  simple = simple.substring(simple.lastIndexOf(".") + 1);
  var parentClass = "";
  try {
    parentClass = String(parentDbo.getClass().getSimpleName());
  } catch (_ignoreParent) {}
  var place = {
    UIPageEvent: "directly under the page (target the pg:<Page> QName)",
    UIEventSubscriber: "directly under the page (target the pg:<Page> QName)",
    UIAppEvent: "directly under the application (target <Project>.Application.NgxApp)",
    PageComponent: "directly under the application (target <Project>.Application.NgxApp)"
  }[simple];
  if (place) {
    return ": " + simple + " is not allowed under " + (parentClass || "this parent") + "; it goes " + place + ".";
  }
  return parentClass ? ": not allowed under " + parentClass + "; palette-list with this target lists what it accepts." : "";
};

C8O.dbo.instantiateForCreate = function (className, parentDbo, updates) {
  var parsed = C8O.dbo.parseLogicalClassToken(className || "");
  var baseClassFqcn = parsed.baseClassFqcn;

  if (C8O.dbo._isNgxParent(parentDbo) && C8O.dbo._isNgxClassFqcn(baseClassFqcn)) {
    var candidates = C8O.dbo._listNgxCreateCandidatesByBaseClass(baseClassFqcn, parentDbo, { requireAllowedInParent: true });

    if (parsed.hasLogicalId) {
      var resolved = C8O.dbo._findNgxCreateCandidateByLogicalClass(className, parentDbo, { requireAllowedInParent: true });
      var resolvedDbo = C8O.dbo._instantiateNgxPaletteCandidate(resolved);
      if (!resolved || !resolvedDbo) {
        C8O.dbo.clearNgxCreateCandidateCache();
        candidates = C8O.dbo._listNgxCreateCandidatesByBaseClass(baseClassFqcn, parentDbo, { requireAllowedInParent: true });
        resolved = C8O.dbo._findNgxCreateCandidateByLogicalClass(className, parentDbo, { requireAllowedInParent: true });
        resolvedDbo = C8O.dbo._instantiateNgxPaletteCandidate(resolved);
      }
      if (!resolved || !resolvedDbo) {
        var hints = C8O.dbo._formatNgxCandidates(candidates, 8);
        var ownClass = C8O.dbo._ngxOwnClassForLogicalId(className);
        if (ownClass.length) {
          throw new Error("Unable to resolve NGX palette entry '" + className + "': " + ownClass +
            " is a class of its own, not a " + C8O.util.fromFqcn(baseClassFqcn) + " entry. Use className " + ownClass + ".");
        }
        if (hints.length) {
          throw new Error("Unable to resolve NGX palette entry '" + className + "' for the current parent. Candidates: " + hints);
        }
        throw new Error("Unable to resolve NGX palette entry '" + className + "' for the current parent" + C8O.dbo._ngxPlacementHint(baseClassFqcn, parentDbo));
      }
      return resolvedDbo;
    }

    if (!candidates.length) {
      throw new Error("Unable to resolve NGX palette entry '" + className + "' for the current parent" + C8O.dbo._ngxPlacementHint(baseClassFqcn, parentDbo));
    }
    if (candidates.length > 1) {
      throw new Error(
        "Ambiguous NGX palette entry '" + className + "' for the current parent. " +
        "Use className with '#<logicalId>'. Candidates: " + C8O.dbo._formatNgxCandidates(candidates, 8)
      );
    }
    var singleDbo = C8O.dbo._instantiateNgxPaletteCandidate(candidates[0]);
    if (!singleDbo) {
      C8O.dbo.clearNgxCreateCandidateCache();
      candidates = C8O.dbo._listNgxCreateCandidatesByBaseClass(baseClassFqcn, parentDbo, { requireAllowedInParent: true });
      if (!candidates.length) {
        throw new Error("Unable to resolve NGX palette entry '" + className + "' for the current parent");
      }
      singleDbo = C8O.dbo._instantiateNgxPaletteCandidate(candidates[0]);
    }
    if (!singleDbo) {
      throw new Error("Unable to instantiate NGX palette entry '" + className + "' for the current parent");
    }
    return singleDbo;
  }

  return C8O.dbo.instantiateClass(baseClassFqcn || className);
};


C8O.dbo.instantiateClass = function (className) {
  var text = C8O.util.toFqcn ? C8O.util.toFqcn(className || "") : (C8O.util.toTrimmedString ? C8O.util.toTrimmedString(className || "") : String(className || ""));
  if (!text.length) {
    return null;
  }
  try {
    var targetClass = Packages.java.lang.Class.forName(text);
    var constructor = targetClass.getDeclaredConstructor();
    constructor.setAccessible(true);
    return constructor.newInstance();
  } catch (_ignoreInstantiation) {
    return null;
  }
};

// Same-name bean classes in other packages, for an error on a class that does not exist
// (for instance core.RequestableVariable for variables.RequestableVariable).
C8O.dbo.suggestBeanClasses = function (className) {
  var text = C8O.util.toFqcn ? C8O.util.toFqcn(className || "") : String(className || "");
  var hashIndex = text.indexOf("#");
  if (hashIndex !== -1) {
    text = text.substring(0, hashIndex);
  }
  try {
    var existing = Packages.java.lang.Class.forName(text);
    // A class that exists and can be created needs no suggestion; an abstract one (core.Sequence) gets the concrete ones.
    if (!Packages.java.lang.reflect.Modifier.isAbstract(existing.getModifiers())) {
      return [];
    }
  } catch (_missing) {}
  var simpleName = text.substring(text.lastIndexOf(".") + 1);
  var packages = ["steps", "core", "variables", "sequences", "transactions", "connectors", "statements",
    "references", "common", "rest", "couchdb", "transactions.couchdb", "screenclasses", "extractionrules",
    "criteria", "scheduler", "ngx.components", "mobile.components"];
  var found = [];
  // An abstract class (core.Sequence, core.Step...) cannot be created: suggest only concrete ones, and the usual
  // concrete class for the common abstract names.
  var concrete = { Sequence: "sequences.GenericSequence" };
  var Modifier = Packages.java.lang.reflect.Modifier;
  for (var i = 0; i < packages.length && simpleName.length; i++) {
    try {
      var cls = Packages.java.lang.Class.forName(_BEANS_PREFIX + packages[i] + "." + simpleName);
      if (!Modifier.isAbstract(cls.getModifiers())) {
        found.push(packages[i] + "." + simpleName);
      }
    } catch (_notThere) {}
  }
  if (!found.length && concrete[simpleName]) {
    found.push(concrete[simpleName]);
  }
  return found;
};

C8O.dbo._isXMLizableClass = function (propertyType) {
  if (!propertyType) {
    return false;
  }
  try {
    var xmlizableClass = Packages.com.twinsoft.convertigo.beans.common.XMLizable;
    return xmlizableClass.isAssignableFrom(propertyType);
  } catch (_ignoreXmlizable) {
    try {
      var name = propertyType.getName ? String(propertyType.getName()) : String(propertyType);
      return name === "com.twinsoft.convertigo.beans.common.XMLizable";
    } catch (_ignoreNameXmlizable) {
      return false;
    }
  }
};

C8O.dbo._getBooleanDescriptorFlag = function (descriptor, key) {
  if (!descriptor || !key) {
    return false;
  }
  try {
    var value = descriptor.getValue(key);
    if (typeof value === "boolean") {
      return value;
    }
    if (value instanceof Packages.java.lang.Boolean) {
      return value.booleanValue();
    }
    if (value != null) {
      return /true/i.test(String(value));
    }
  } catch (_ignoreFlag) {}
  return false;
};

C8O.dbo._propertyKindFromType = function (propertyType) {
  if (C8O.dbo._isMobileSmartSourceTypeClass(propertyType)) {
    return "smartType";
  }
  if (C8O.dbo._isSmartTypeClass(propertyType)) {
    return "smartType";
  }
  if (C8O.dbo._isXMLVectorClass(propertyType)) {
    return "xmlVector";
  }
  if (C8O.dbo._isXMLizableClass(propertyType)) {
    return "xmlizable";
  }
  if (!propertyType) {
    return "object";
  }
  try {
    if (propertyType.isEnum && propertyType.isEnum()) {
      return "enum";
    }
  } catch (_ignoreEnum) {}
  var typeName = propertyType.getName ? String(propertyType.getName()) : String(propertyType);
  switch (typeName) {
    case "java.lang.Boolean":
    case "boolean":
      return "boolean";
    case "java.lang.Integer":
    case "java.lang.Long":
    case "java.lang.Double":
    case "java.lang.Float":
    case "int":
    case "long":
    case "double":
    case "float":
      return "number";
    case "java.lang.String":
    case "char":
    case "java.lang.CharSequence":
      return "string";
    default:
      if (typeName.indexOf("java.util.List") === 0 || typeName.indexOf("java.util.Collection") === 0) {
        return "array";
      }
      return "object";
  }
};

C8O.dbo._exampleValueForKind = function (kind, fallback) {
  if (fallback !== null && fallback !== undefined) {
    return fallback;
  }
  switch (kind) {
    case "string":
      return "";
    case "number":
      return 0;
    case "boolean":
      return false;
    case "smartType":
      return { mode: "PLAIN", expression: "" };
    case "xmlVector":
    case "array":
      return [];
    default:
      return null;
  }
};

// The experimental features of the engine (JSON native steps, JSON native properties of a sequence) follow the
// engine switch com.twinsoft.convertigo.engine.util.ExperimentalFeatures (off by default, on in an Eclipse Studio
// whose preference shows them) and the engine marker (DboBean.isExperimental, descriptor value "experimental").
// An engine without the switch or the marker hides nothing. showExperimental=true on the MCP endpoint URL (or the
// header X-Convertigo-Show-Experimental: true) shows them for its requests: the router passes _showExperimental to the
// tools that list or describe them.
C8O.dbo.isExperimentalShown = function () {
  try {
    if (typeof _showExperimental !== "undefined" && _showExperimental != null
        && String(_showExperimental).trim().toLowerCase() === "true") {
      return true;
    }
  } catch (_ignoreShowExperimental) {}
  try {
    return Packages.com.twinsoft.convertigo.engine.util.ExperimentalFeatures.isShown() == true;
  } catch (_ignoreNoSwitch) {
    return true;
  }
};

// a bean of the palette that is experimental, hidden while the switch is off
C8O.dbo.isHiddenExperimentalBean = function (bean) {
  try {
    if (!bean || typeof bean.isExperimental !== "function" || bean.isExperimental() != true) {
      return false;
    }
    return !C8O.dbo.isExperimentalShown();
  } catch (_ignoreNoMarker) {
    return false;
  }
};

// an experimental property, hidden while the switch is off and its value on the instance is off (null, false, empty):
// an existing native sequence keeps it; without instance, it is hidden
C8O.dbo.isHiddenExperimentalProperty = function (descriptor, instance) {
  try {
    if (!descriptor || typeof descriptor.getValue !== "function") {
      return false;
    }
    var flag = descriptor.getValue("experimental");
    if (flag == null || String(flag) !== "true" || C8O.dbo.isExperimentalShown()) {
      return false;
    }
    var readMethod = instance ? descriptor.getReadMethod() : null;
    if (!instance || readMethod == null) {
      return true;
    }
    var value = readMethod.invoke(instance, null);
    return value == null || String(value) === "false" || String(value) === "";
  } catch (_ignoreExperimental) {
    return false;
  }
};

// Integer properties edited with a Studio tags editor store the index of the selected tag,
// so expose {value, label} pairs; string and enum properties store the tag itself.
C8O.dbo._describeAllowedValues = function (descriptor, sampleInstance, kind) {
  var name = descriptor.getName ? String(descriptor.getName()) : "";
  var tags = null;
  try {
    if (sampleInstance && sampleInstance instanceof Packages.com.twinsoft.convertigo.beans.core.ITagsProperty) {
      tags = sampleInstance.getTagsForProperty(name);
    }
  } catch (_ignoreTagsProperty) {
    tags = null;
  }
  if (!tags) {
    try {
      var editorClass = descriptor.getPropertyEditorClass ? descriptor.getPropertyEditorClass() : null;
      var methods = editorClass ? editorClass.getMethods() : [];
      for (var i = 0; i < methods.length && !tags; i++) {
        var method = methods[i];
        if (String(method.getName()) === "getTags" && method.getParameterCount() === 1 &&
            Packages.java.lang.reflect.Modifier.isStatic(method.getModifiers())) {
          try {
            tags = method.invoke(null, Packages.java.lang.reflect.Array.newInstance(Packages.java.lang.Object, 1));
          } catch (_ignoreTagsInvoke) {
            tags = null;
          }
        }
      }
    } catch (_ignoreEditor) {
      tags = null;
    }
  }
  var values = [];
  // The tags of an enum property are its labels (pageWillEnter); the value written is the constant (onWillEnter).
  var constantOf = {};
  try {
    var enumConstants = tags && descriptor.getPropertyType().isEnum() ? descriptor.getPropertyType().getEnumConstants() : [];
    for (var k = 0; k < enumConstants.length; k++) {
      constantOf["=" + String(enumConstants[k].toString())] = String(enumConstants[k].name());
    }
  } catch (_ignoreEnumTags) {}
  if (tags && tags.length) {
    for (var t = 0; t < tags.length; t++) {
      var constantOfTag = constantOf["=" + String(tags[t])];
      if (constantOfTag && constantOfTag !== String(tags[t])) {
        values.push({ value: constantOfTag, label: String(tags[t]) });
        continue;
      }
      values.push(kind === "number" ? { value: t, label: String(tags[t]) } : { value: String(tags[t]) });
    }
    return values;
  }
  try {
    var propertyType = descriptor.getPropertyType ? descriptor.getPropertyType() : null;
    if (propertyType && propertyType.isEnum()) {
      var constants = propertyType.getEnumConstants();
      for (var c = 0; c < constants.length; c++) {
        var label = String(constants[c].toString());
        var constantName = String(constants[c].name());
        values.push(label !== constantName ? { value: constantName, label: label } : { value: constantName });
      }
    }
  } catch (_ignoreEnum) {}
  return values.length ? values : null;
};

C8O.dbo.describePropertyDescriptor = function (descriptor, sampleInstance) {
  if (!descriptor) {
    return null;
  }
  if (C8O.dbo.isHiddenExperimentalProperty(descriptor, sampleInstance)) {
    return null;
  }
  var name = descriptor.getName ? String(descriptor.getName()) : "";
  if (!name.length || name === "class") {
    return null;
  }
  var propertyType = descriptor.getPropertyType ? descriptor.getPropertyType() : null;
  var readMethod = descriptor.getReadMethod ? descriptor.getReadMethod() : null;
  var writeMethod = descriptor.getWriteMethod ? descriptor.getWriteMethod() : null;
  var defaultValue = null;
  if (sampleInstance && readMethod) {
    try {
      defaultValue = readMethod.invoke(sampleInstance, null);
    } catch (_ignoreRead) {}
  }
  var normalizedValue = C8O.dbo.normalizeValue(descriptor, defaultValue);
  var kind = C8O.dbo._propertyKindFromType(propertyType);
  var exampleValue = C8O.dbo._exampleValueForKind(kind, normalizedValue);
  if (C8O.dbo._isMarkedNull(descriptor, sampleInstance)) {
    normalizedValue = null;
  }
  var description = "";
  try {
    description = descriptor.getShortDescription ? String(descriptor.getShortDescription() || "") : "";
  } catch (_ignoreDesc) {}
  var displayName = "";
  try {
    displayName = descriptor.getDisplayName ? String(descriptor.getDisplayName() || name) : name;
  } catch (_ignoreDisplay) {
    displayName = name;
  }
  var hint = {
    name: name,
    displayName: displayName,
    description: description,
    type: propertyType && propertyType.getName ? String(propertyType.getName()) : "",
    kind: kind,
    hidden: C8O.dbo._getBooleanDescriptorFlag(descriptor, "hidden"),
    expert: C8O.dbo._getBooleanDescriptorFlag(descriptor, "expert"),
    scriptable: C8O.dbo._getBooleanDescriptorFlag(descriptor, "scriptable"),
    nillable: C8O.dbo._getBooleanDescriptorFlag(descriptor, "nillable"),
    readOnly: writeMethod == null,
    defaultValue: normalizedValue,
    exampleValue: exampleValue
  };
  var allowedValues = C8O.dbo._describeAllowedValues(descriptor, sampleInstance, kind);
  if (allowedValues) {
    hint.allowedValues = allowedValues;
  }
  return hint;
};

C8O.dbo.describeBeanProperties = function (beanInfo) {
  var list = [];
  if (!beanInfo) {
    return list;
  }
  var descriptors = [];
  try {
    descriptors = beanInfo.getPropertyDescriptors();
  } catch (_ignoreDescriptors) {
    descriptors = [];
  }
  var beanDescriptor = null;
  try {
    beanDescriptor = beanInfo.getBeanDescriptor();
  } catch (_ignoreBeanDescriptor) {}
  var sampleInstance = null;
  if (beanDescriptor != null) {
    try {
      var beanClass = beanDescriptor.getBeanClass();
      if (beanClass != null) {
        var constructor = beanClass.getDeclaredConstructor();
        constructor.setAccessible(true);
        sampleInstance = constructor.newInstance();
      }
    } catch (_ignoreInstance) {
      sampleInstance = null;
    }
  }
  for (var i = 0; i < descriptors.length; i++) {
    var hint = C8O.dbo.describePropertyDescriptor(descriptors[i], sampleInstance);
    if (hint) {
      list.push(hint);
    }
  }
  return sampleInstance ? list.concat(C8O.dbo._designFieldHints(sampleInstance)) : list;
};

C8O.dbo._buildDynamicPropertyHint = function (dynamicMeta, ionBean) {
  if (!dynamicMeta || !dynamicMeta.name) {
    return null;
  }
  var rawValue = null;
  try {
    if (ionBean && typeof ionBean.getPropertyValue === "function") {
      rawValue = ionBean.getPropertyValue(dynamicMeta.name);
    }
  } catch (_ignoreRawValue) {
    rawValue = null;
  }
  var normalizedValue = C8O.dbo.normalizeValue ? C8O.dbo.normalizeValue(null, rawValue) : rawValue;
  if (dynamicMeta.hasNotSetSentinel === true && C8O.dbo._isNotSetSentinelValue(normalizedValue)) {
    normalizedValue = null;
  }
  return {
    name: dynamicMeta.name,
    displayName: dynamicMeta.label || dynamicMeta.name,
    description: "NGX SmartType value. Use {mode:\"PLAIN\",value:\"text\"}, {mode:\"SCRIPT\",value:\"expression\"}, or {mode:\"SOURCE\",value:\"smart-source-json\"}. JavaScript expressions use SCRIPT, not JS.",
    type: "com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType",
    kind: "smartType",
    hidden: false,
    expert: false,
    scriptable: true,
    nillable: false,
    readOnly: false,
    defaultValue: normalizedValue,
    exampleValue: C8O.dbo._exampleValueForKind ? C8O.dbo._exampleValueForKind("smartType", normalizedValue) : normalizedValue
  };
};

C8O.dbo.describeDatabaseObjectProperties = function (dbo) {
  var list = [];
  if (!dbo) {
    return list;
  }

  var descriptors = [];
  try {
    var CachedIntrospector = Packages.com.twinsoft.convertigo.engine.util.CachedIntrospector;
    var beanInfo = CachedIntrospector.getBeanInfo(dbo.getClass());
    descriptors = beanInfo && beanInfo.getPropertyDescriptors ? beanInfo.getPropertyDescriptors() : [];
  } catch (_ignoreCachedIntrospector) {
    try {
      var Introspector = Packages.java.beans.Introspector;
      var fallbackInfo = Introspector.getBeanInfo(dbo.getClass());
      descriptors = fallbackInfo && fallbackInfo.getPropertyDescriptors ? fallbackInfo.getPropertyDescriptors() : [];
    } catch (_ignoreIntrospector) {
      descriptors = [];
    }
  }

  var dynamicContext = C8O.dbo._getDynamicPropertyContext(dbo);
  var consumed = {};
  for (var i = 0; i < descriptors.length; i++) {
    var hint = C8O.dbo.describePropertyDescriptor(descriptors[i], dbo);
    if (!hint) {
      continue;
    }
    var normalizedName = C8O.dbo._normalizePropertyLookupKey(hint.name);
    if (normalizedName === "beandata" && dynamicContext) {
      continue;
    }
    if (dynamicContext && dynamicContext.byLookup && normalizedName.length) {
      var resolvedName = dynamicContext.byLookup[normalizedName];
      if (resolvedName && dynamicContext.byName && dynamicContext.byName[resolvedName]) {
        var dynamicHint = C8O.dbo._buildDynamicPropertyHint(dynamicContext.byName[resolvedName], dynamicContext.ionBean);
        if (dynamicHint) {
          list.push(dynamicHint);
          consumed[C8O.dbo._normalizePropertyLookupKey(dynamicHint.name)] = true;
          continue;
        }
      }
    }
    list.push(hint);
    if (normalizedName.length) {
      consumed[normalizedName] = true;
    }
  }

  if (dynamicContext && dynamicContext.byName) {
    var dynamicNames = Object.keys(dynamicContext.byName);
    for (var j = 0; j < dynamicNames.length; j++) {
      var dynamicName = dynamicNames[j];
      var dynamicMeta = dynamicContext.byName[dynamicName];
      var key = C8O.dbo._normalizePropertyLookupKey(dynamicMeta && dynamicMeta.name ? dynamicMeta.name : dynamicName);
      if (!key.length || consumed[key]) {
        continue;
      }
      var extraHint = C8O.dbo._buildDynamicPropertyHint(dynamicMeta, dynamicContext.ionBean);
      if (!extraHint) {
        continue;
      }
      list.push(extraHint);
      consumed[key] = true;
    }
  }

  return list.concat(C8O.dbo._designFieldHints(dbo));
};

C8O.dbo.countVisibleProperties = function (dbo) {
  if (!dbo) {
    return 0;
  }
  var hints = C8O.dbo.describeDatabaseObjectProperties(dbo);
  var count = 0;
  for (var i = 0; i < hints.length; i++) {
    if (hints[i] && hints[i].hidden !== true) {
      count++;
    }
  }
  return count;
};

C8O.dbo.safeQName = function (dbo) {
  return C8O.dbo._safeQName ? C8O.dbo._safeQName(dbo) : "";
};

C8O.dbo.safeFullQName = function (dbo) {
  return C8O.dbo._safeFullQName ? C8O.dbo._safeFullQName(dbo) : "";
};

C8O.dbo.safeName = function (dbo) {
  if (!dbo) {
    return "";
  }
  try {
    if (dbo.getName) {
      return String(dbo.getName());
    }
  } catch (_ignoreName) {}
  return "";
};

C8O.dbo.safePriority = function (dbo) {
  if (!dbo) {
    return "";
  }
  try {
    if (dbo.priority !== undefined && dbo.priority !== null) {
      return String(dbo.priority);
    }
  } catch (_ignorePriority) {}
  return "";
};

C8O.dbo.getDirectChildren = function (parentDbo) {
  var result = [];
  if (!parentDbo || !parentDbo.getDatabaseObjectChildren) {
    return result;
  }
  var list = null;
  try {
    list = parentDbo.getDatabaseObjectChildren();
  } catch (_ignoreChildrenList) {
    list = null;
  }
  if (!list) {
    return result;
  }
  for (var i = 0; i < list.size(); i++) {
    var child = list.get(i);
    if (!child) {
      continue;
    }
    try {
      if (child.getParent() !== parentDbo) {
        continue;
      }
    } catch (_ignoreParentCheck) {}
    result.push(child);
  }
  return result;
};

C8O.dbo.logicalClassNameForDbo = function (dbo) {
  if (!dbo || !dbo.getClass) {
    return "";
  }
  var runtimeClass = "";
  try {
    runtimeClass = String(dbo.getClass().getName());
  } catch (_ignoreClass) {
    runtimeClass = "";
  }
  if (!runtimeClass.length) {
    return "";
  }

  var shortName = C8O.util.fromFqcn ? C8O.util.fromFqcn(runtimeClass) : runtimeClass;
  if (!C8O.dbo._isNgxClassFqcn || C8O.dbo._isNgxClassFqcn(runtimeClass) !== true) {
    return shortName;
  }

  var logicalId = "";
  try {
    if (C8O.dbo.getNgxComponentLogicalId) {
      logicalId = String(C8O.dbo.getNgxComponentLogicalId(null, dbo) || "");
    }
  } catch (_ignoreLogicalId) {
    logicalId = "";
  }
  if (!logicalId.length) {
    var simpleName = runtimeClass;
    var lastDot = runtimeClass.lastIndexOf(".");
    if (lastDot >= 0 && lastDot + 1 < runtimeClass.length) {
      simpleName = runtimeClass.substring(lastDot + 1);
    }
    logicalId = simpleName;
  }

  if (C8O.dbo.buildLogicalClassName) {
    return C8O.dbo.buildLogicalClassName(shortName, logicalId);
  }
  return shortName + "#" + logicalId;
};

C8O.dbo._stablePropertyValue = function (value) {
  if (value === null || value === undefined) {
    return "null";
  }
  var kind = typeof value;
  if (kind === "string") {
    return "s:" + value;
  }
  if (kind === "number") {
    return "n:" + String(value);
  }
  if (kind === "boolean") {
    return "b:" + String(value);
  }
  try {
    return "j:" + JSON.stringify(value);
  } catch (_ignoreStringify) {
    return "x:" + String(value);
  }
};

C8O.dbo.valuesEqual = function (left, right) {
  if (left === right) {
    return true;
  }
  return C8O.dbo._stablePropertyValue(left) === C8O.dbo._stablePropertyValue(right);
};

C8O.dbo.getDefaultPropertiesMap = function (dbo, options) {
  var includeReadOnly = options && options.includeReadOnly === true;
  var reservedKeys = { name: true, qname: true, priority: true, classname: true };
  var map = {};
  if (!dbo) {
    return map;
  }
  var hints = [];
  try {
    var CachedIntrospector = Packages.com.twinsoft.convertigo.engine.util.CachedIntrospector;
    var beanInfo = CachedIntrospector.getBeanInfo(dbo.getClass());
    hints = C8O.dbo.describeBeanProperties ? C8O.dbo.describeBeanProperties(beanInfo) : [];
  } catch (_ignoreCachedIntrospector) {
    try {
      var Introspector = Packages.java.beans.Introspector;
      var fallbackInfo = Introspector.getBeanInfo(dbo.getClass());
      hints = C8O.dbo.describeBeanProperties ? C8O.dbo.describeBeanProperties(fallbackInfo) : [];
    } catch (_ignoreIntrospector) {
      hints = [];
    }
  }

  var dynamicContext = C8O.dbo._getDynamicPropertyContext ? C8O.dbo._getDynamicPropertyContext(dbo) : null;
  for (var i = 0; i < hints.length; i++) {
    var hint = hints[i];
    if (!hint || !hint.name) {
      continue;
    }
    if (hint.hidden === true) {
      continue;
    }
    var normalizedName = C8O.dbo._normalizePropertyLookupKey ? C8O.dbo._normalizePropertyLookupKey(hint.name) : String(hint.name).toLowerCase();
    if (reservedKeys[normalizedName]) {
      continue;
    }
    if (dynamicContext && normalizedName === "beandata") {
      continue;
    }
    if (!includeReadOnly && hint.readOnly === true) {
      continue;
    }
    map[String(hint.name)] = hint.defaultValue;
  }
  if (C8O.dbo._isPageRootField(dbo, "isRoot")) {
    map.isRoot = false;
  }
  return map;
};

C8O.dbo.getCurrentPropertiesMap = function (dbo, options) {
  var NativeJavaObject = Packages.org.mozilla.javascript.NativeJavaObject;
  var includeReadOnly = options && options.includeReadOnly === true;
  var reservedKeys = { name: true, qname: true, priority: true, classname: true };
  var map = {};
  if (!dbo) {
    return map;
  }

  var descriptorMap = C8O.dbo._getDescriptorMap ? C8O.dbo._getDescriptorMap(dbo) : {};
  var dynamicContext = C8O.dbo._getDynamicPropertyContext ? C8O.dbo._getDynamicPropertyContext(dbo) : null;
  var consumedDynamic = {};

  var descriptorNames = Object.keys(descriptorMap || {});
  descriptorNames.sort();
  for (var i = 0; i < descriptorNames.length; i++) {
    var descriptorName = descriptorNames[i];
    if (!descriptorName || descriptorName === "class") {
      continue;
    }

    var pd = descriptorMap[descriptorName];
    if (!pd) {
      continue;
    }
    var getter = pd.getReadMethod ? pd.getReadMethod() : null;
    if (!getter) {
      continue;
    }
    var setter = pd.getWriteMethod ? pd.getWriteMethod() : null;
    var readOnly = setter == null;
    if (readOnly && !includeReadOnly) {
      continue;
    }

    var normalizedName = C8O.dbo._normalizePropertyLookupKey ? C8O.dbo._normalizePropertyLookupKey(descriptorName) : String(descriptorName).toLowerCase();
    if (reservedKeys[normalizedName]) {
      continue;
    }
    if (dynamicContext && normalizedName === "beandata") {
      continue;
    }

    if (dynamicContext && dynamicContext.byLookup && normalizedName.length) {
      var resolvedName = dynamicContext.byLookup[normalizedName];
      if (resolvedName && dynamicContext.byName && dynamicContext.byName[resolvedName]) {
        var dynamicMeta = dynamicContext.byName[resolvedName];
        var rawDynamic = null;
        try {
          rawDynamic = dynamicContext.ionBean.getPropertyValue(dynamicMeta.name);
          if (rawDynamic instanceof NativeJavaObject) {
            rawDynamic = rawDynamic.unwrap();
          }
        } catch (_ignoreDynamicRead) {
          rawDynamic = null;
        }
        var normalizedDynamic = C8O.dbo.normalizeValue ? C8O.dbo.normalizeValue(null, rawDynamic) : rawDynamic;
        if (dynamicMeta.hasNotSetSentinel === true && C8O.dbo._isNotSetSentinelValue(normalizedDynamic)) {
          normalizedDynamic = null;
        }
        map[String(dynamicMeta.name)] = normalizedDynamic;
        consumedDynamic[String(dynamicMeta.name)] = true;
        continue;
      }
    }

    var rawValue = null;
    try {
      rawValue = getter.invoke(dbo, null);
      if (rawValue instanceof NativeJavaObject) {
        rawValue = rawValue.unwrap();
      }
    } catch (_ignoreReadValue) {
      rawValue = null;
    }
    map[String(descriptorName)] = C8O.dbo.normalizeValue ? C8O.dbo.normalizeValue(pd, rawValue) : rawValue;
    // No default value is not an empty one: a variable without a default is undefined at run time.
    if (C8O.dbo._isMarkedNull(pd, dbo)) {
      map[String(descriptorName)] = null;
      continue;
    }
    // A property written with a global symbol reads as its resolved value: tree-get showed localhost for
    // ${app.smtp.server=localhost}, and an agent rewriting it lost the symbol (run 9a). symbolSources gives the source.
    if (options && options.symbolSources === true && typeof dbo.getCompilablePropertySourceValue === "function") {
      try {
        var symbolSource = dbo.getCompilablePropertySourceValue(String(descriptorName));
        if (symbolSource != null) {
          map[String(descriptorName)] = (symbolSource instanceof java.lang.String || typeof symbolSource === "string")
            ? String(symbolSource)
            : (C8O.dbo.normalizeValue ? C8O.dbo.normalizeValue(pd, symbolSource) : symbolSource);
        }
      } catch (_ignoreSymbolSource) {}
    }
  }

  if (dynamicContext && dynamicContext.byName) {
    var dynamicNames = Object.keys(dynamicContext.byName);
    dynamicNames.sort();
    for (var j = 0; j < dynamicNames.length; j++) {
      var dynamicName = dynamicNames[j];
      if (!dynamicName || consumedDynamic[dynamicName]) {
        continue;
      }
      var dynamicMetaExtra = dynamicContext.byName[dynamicName];
      if (!dynamicMetaExtra) {
        continue;
      }
      var rawDynamicExtra = null;
      try {
        rawDynamicExtra = dynamicContext.ionBean.getPropertyValue(dynamicMetaExtra.name);
        if (rawDynamicExtra instanceof NativeJavaObject) {
          rawDynamicExtra = rawDynamicExtra.unwrap();
        }
      } catch (_ignoreDynamicExtraRead) {
        rawDynamicExtra = null;
      }
      var normalizedExtra = C8O.dbo.normalizeValue ? C8O.dbo.normalizeValue(null, rawDynamicExtra) : rawDynamicExtra;
      if (dynamicMetaExtra.hasNotSetSentinel === true && C8O.dbo._isNotSetSentinelValue(normalizedExtra)) {
        normalizedExtra = null;
      }
      map[String(dynamicMetaExtra.name)] = normalizedExtra;
    }
  }

  if (C8O.dbo._isPageRootField(dbo, "isRoot")) {
    map.isRoot = C8O.dbo._pageRootValue(dbo);
  }
  Object.keys(C8O.dbo._designFields(dbo) || {}).forEach(function (field) {
    map[field] = C8O.dbo._readDesignField(dbo, field);
  });

  return map;
};

C8O.dbo.getCanonicalPropertiesMap = function (dbo, propertyMode, options) {
  var mode = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(propertyMode || "changed").toLowerCase() : String(propertyMode || "changed").toLowerCase();
  if (mode !== "none" && mode !== "all" && mode !== "changed") {
    mode = "changed";
  }
  if (mode === "none") {
    return {};
  }

  var current = C8O.dbo.getCurrentPropertiesMap(dbo, options);
  if (mode === "all") {
    return current;
  }

  var defaults = C8O.dbo.getDefaultPropertiesMap(dbo, options);
  var changed = {};
  var names = Object.keys(current || {});
  names.sort();
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    if (!Object.prototype.hasOwnProperty.call(defaults, name)) {
      changed[name] = current[name];
      continue;
    }
    if (!C8O.dbo.valuesEqual(current[name], defaults[name])) {
      changed[name] = current[name];
    }
  }
  return changed;
};
